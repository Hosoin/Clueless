package com.clueless.closet.service;

import java.util.HashMap;

import com.clueless.closet.repository.ClosetItemRepository;
import com.clueless.closet.repository.ClosetItemRepository.TidyJob;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 확정된 옷의 AI 정리 사진을 하나씩 만든다 (확정 API는 PENDING만 남기고 바로 응답).
 * 30초마다 대기 중인 옷 하나 → 크롭을 ML 정리 API에 보냄 → 옷장 화면용 WebP를 items/{user}/tidy/에 저장 → DONE.
 * 아바타용 사진은 저장하지 않는다 (가상 피팅이 옷 사진을 직접 가공).
 * 품질 검사 실패(passed=false)면 FAILED로 두고 원래 크롭을 계속 쓴다. ML 처리량 한도(429)는 횟수를 세지 않고 다시 대기.
 * 서버가 여러 대여도 같은 옷을 두 번 처리하지 않는다 (claimTidy의 SKIP LOCKED). TIDY_WORKER_ENABLED=true일 때만 켜진다.
 */
@Component
@EnableScheduling
@ConditionalOnProperty(name = "closet.tidy.enabled", havingValue = "true")
public class ClosetTidyWorker {

    static final int MAX_ATTEMPTS = 3;
    static final long BUSY_BACKOFF_NANOS = 30_000_000_000L; // 생성 한도(429)를 받으면 30초 쉬었다가
    static final int STALE_SECONDS = 600; // 서버가 처리 중에 꺼진 RUNNING을 이 시간 뒤 다시 가져간다 (정리는 보통 20초)
    private static final Logger log = LoggerFactory.getLogger(ClosetTidyWorker.class);
    private final ClosetItemRepository items;
    private final ClosetPreviewBlobClient blobs;
    private final GarmentTidyClient ml;

    public ClosetTidyWorker(ClosetItemRepository items, ClosetPreviewBlobClient blobs, GarmentTidyClient ml) {
        this.items = items;
        this.blobs = blobs;
        this.ml = ml;
    }

    private volatile long busyUntil = System.nanoTime();

    /** 5초마다 하나 (정리 자체가 20초 안팎이라 실제로는 쉬지 않고 하나씩). 429를 받으면 30초 쉰다. */
    @Scheduled(initialDelayString = "${closet.tidy.delay-ms:5000}", fixedDelayString = "${closet.tidy.delay-ms:5000}")
    public void tick() {
        if (System.nanoTime() - busyUntil < 0) {
            return;
        }
        try {
            items.failExhaustedTidy(MAX_ATTEMPTS, STALE_SECONDS);
            items.claimTidy(MAX_ATTEMPTS, STALE_SECONDS).ifPresent(this::process);
        } catch (RuntimeException ex) {
            log.warn("tidy tick failed: {}", ex.getClass().getSimpleName()); // DB·저장소 오류. 다음 주기에 다시
        }
    }

    void process(TidyJob job) {
        var image = blobs.readPreview(job.userId(), job.imageBlob());
        if (image.isEmpty()) {
            items.finishTidy(job.id(), job.token(), false, null);
            return;
        }
        var fields = new HashMap<String, String>();
        fields.put("category", job.category());
        fields.put("subcategory", job.subcategory());
        fields.put("color", job.color());
        fields.put("sleeve", job.sleeve());
        fields.put("print", job.print());
        fields.put("photo_color", job.photoColor()); // 분석이 사진에서 고른 색. 사용자가 다른 색을 골랐으면 ML이 그 색으로 바꿔 그리고 그 색 기준으로 검사
        var result = ml.tidy(image.get().bytes(), image.get().mediaType().getSubtype(), fields);
        if (result.status() != HttpStatus.OK) {
            log.info("tidy item {} not done: {}", job.id(), result.status().value());
            boolean busy = result.status() == HttpStatus.TOO_MANY_REQUESTS;
            if (busy) {
                busyUntil = System.nanoTime() + BUSY_BACKOFF_NANOS;
            }
            items.retryTidy(job.id(), job.token(), busy);
            return;
        }
        if (!result.passed()) {
            items.finishTidy(job.id(), job.token(), false, null);
            return;
        }
        // 시도마다 다른 경로: 멈췄다가 늦게 끝난 앞 시도가 지금 시도의 사진을 덮어쓰지 못하게
        String base = "items/" + job.userId() + "/";
        String tidy = base + "tidy/" + job.id() + "-" + job.token() + ".webp";
        blobs.upload(tidy, result.display(), "image/webp");
        if (!items.finishTidy(job.id(), job.token(), true, tidy)) {
            blobs.deleteQuietly(tidy); // 이미 다른 시도가 맡음 → 내 사진은 버린다
        }
    }
}
