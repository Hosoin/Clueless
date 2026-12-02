package com.clueless.closet.service;

import java.util.HashMap;

import com.clueless.closet.repository.ClosetItemRepository;
import com.clueless.closet.repository.ClosetItemRepository.KeepImage;
import com.clueless.closet.repository.ClosetItemRepository.TidyJob;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 확정된 옷의 AI 정리 사진을 하나씩 만든다 (확정 API는 PENDING만 남기고 바로 응답, 사진은 옮기지 않음).
 * 30초마다 대기 중인 옷 하나 → 임시 크롭(closet-drafts)을 ML 정리 API에 보냄 → 옷장 화면용 WebP만 items/{user}/tidy/에 저장 → DONE.
 * 정리가 끝내 안 되면(품질 검사 실패·3번 실패) 그때만 원본 크롭을 items/{user}/{item}.webp로 옮겨 사진이 사라지지 않게 한다.
 * 크롭이 곧 지워질 때(만든 지 20시간)까지 정리 사진이 없어도 원본을 옮겨 둔다. ML 처리량 한도(429)는 횟수를 세지 않고 다시 대기.
 * 아바타용 사진은 저장하지 않는다 (가상 피팅이 옷 사진을 직접 가공).
 * 서버가 여러 대여도 같은 옷을 두 번 처리하지 않는다 (claimTidy의 SKIP LOCKED). TIDY_WORKER_ENABLED=true일 때만 켜진다.
 */
@Component
@EnableScheduling
@ConditionalOnProperty(name = "closet.tidy.enabled", havingValue = "true")
public class ClosetTidyWorker {

    static final int MAX_ATTEMPTS = 3;
    static final int STALE_SECONDS = 600; // 서버가 처리 중에 꺼진 RUNNING을 이 시간 뒤 다시 가져간다 (정리는 보통 20초)
    static final int KEEP_AFTER_HOURS = 20; // 임시 크롭은 만든 지 1일 뒤 지워진다 → 그 전에 정리 사진이 없으면 원본을 옮겨 둔다
    private static final Logger log = LoggerFactory.getLogger(ClosetTidyWorker.class);
    private final ClosetItemRepository items;
    private final ClosetPreviewBlobClient blobs;
    private final GarmentTidyClient ml;

    public ClosetTidyWorker(ClosetItemRepository items, ClosetPreviewBlobClient blobs, GarmentTidyClient ml) {
        this.items = items;
        this.blobs = blobs;
        this.ml = ml;
    }

    @Scheduled(initialDelayString = "${closet.tidy.delay-ms:30000}", fixedDelayString = "${closet.tidy.delay-ms:30000}")
    public void tick() {
        try {
            items.failExhaustedTidy(MAX_ATTEMPTS, STALE_SECONDS).forEach(this::keepOriginal);
            items.findExpiringDrafts(KEEP_AFTER_HOURS, 20).forEach(this::keepOriginal);
            items.claimTidy(MAX_ATTEMPTS, STALE_SECONDS).ifPresent(this::process);
        } catch (RuntimeException ex) {
            log.warn("tidy tick failed: {}", ex.getClass().getSimpleName()); // DB·저장소 오류. 다음 주기에 다시
        }
    }

    void process(TidyJob job) {
        var image = blobs.readPreview(job.userId(), job.imageBlob());
        if (image.isEmpty()) {
            items.finishTidy(job.id(), job.token(), false, null); // 크롭이 이미 없음 → 남길 것도 없음
            return;
        }
        var fields = new HashMap<String, String>();
        fields.put("category", job.category());
        fields.put("subcategory", job.subcategory());
        fields.put("color", job.color());
        fields.put("sleeve", job.sleeve());
        fields.put("print", job.print());
        var result = ml.tidy(image.get().bytes(), image.get().mediaType().getSubtype(), fields);
        if (result.status() != HttpStatus.OK) {
            log.info("tidy item {} not done: {}", job.id(), result.status().value());
            boolean busy = result.status() == HttpStatus.TOO_MANY_REQUESTS;
            if (!busy && job.attempts() >= MAX_ATTEMPTS) { // 마지막 시도도 실패 → 원본 크롭을 남긴다
                items.finishTidy(job.id(), job.token(), false, null);
                keepOriginal(job.id(), job.userId(), job.imageBlob());
            } else {
                items.retryTidy(job.id(), job.token(), busy);
            }
            return;
        }
        if (!result.passed()) { // 품질 검사 실패 (다른 옷·색이 바뀜) → 정리 사진 없이 원본 크롭을 남긴다
            items.finishTidy(job.id(), job.token(), false, null);
            keepOriginal(job.id(), job.userId(), job.imageBlob());
            return;
        }
        // 시도마다 다른 경로: 멈췄다가 늦게 끝난 앞 시도가 지금 시도의 사진을 덮어쓰지 못하게
        String tidy = "items/" + job.userId() + "/tidy/" + job.id() + "-" + job.token() + ".webp";
        blobs.upload(tidy, result.display(), "image/webp");
        if (!items.finishTidy(job.id(), job.token(), true, tidy)) {
            blobs.deleteQuietly(tidy); // 이미 다른 시도가 맡음 → 내 사진은 버린다
        }
    }

    private void keepOriginal(KeepImage item) {
        keepOriginal(item.id(), item.userId(), item.imageBlob());
    }

    /** 임시 크롭(closet-drafts)이면 items/{user}/{item}.webp로 옮기고 경로를 바꾼다. 이미 옮겼거나 크롭이 없으면 그대로. */
    void keepOriginal(long itemId, long userId, String imageBlob) {
        if (!blobs.isDraftKey(imageBlob)) {
            return;
        }
        try {
            blobs.promoteDraft(userId, itemId, imageBlob).ifPresent(key -> items.replaceImageBlob(itemId, imageBlob, key));
        } catch (RuntimeException ex) {
            log.warn("keep original failed for item {}: {}", itemId, ex.getClass().getSimpleName()); // 다음 주기에 다시 (만료 전이면)
        }
    }
}
