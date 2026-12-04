package com.clueless.closet.service;

import java.util.HashMap;
import java.util.HashSet;
import java.util.concurrent.Executors;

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
 * 5초마다 대기 중인 옷을 4벌까지 동시에 → 크롭을 ML 정리 API에 보냄 → 옷장 화면용 WebP를 items/{user}/tidy/에 저장 → DONE.
 * 아바타용 사진은 저장하지 않는다 (가상 피팅이 옷 사진을 직접 가공).
 * 품질 검사 실패(passed=false)면 FAILED로 두고 원래 크롭을 계속 쓴다. ML 처리량 한도(429)는 횟수를 세지 않고 다시 대기.
 * 서버가 여러 대여도 같은 옷을 두 번 처리하지 않는다 (claimTidy의 SKIP LOCKED). TIDY_WORKER_ENABLED=true일 때만 켜진다.
 */
@Component
@EnableScheduling
@ConditionalOnProperty(name = "closet.tidy.enabled", havingValue = "true")
public class ClosetTidyWorker {

    static final int MAX_ATTEMPTS = 3;
    static final int CONCURRENCY = 4; // Azure 정리 배포(flare) 한도와 같게. 넘기면 429
    static final int DRAFT_KEEP_DAYS = 2; // 임시 사진 수명(1일, 저장소 규칙은 하루 한 번 돌아 늦을 수 있음)보다 넉넉히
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

    /** 5초마다 CONCURRENCY벌까지 동시에 (정리 자체가 20초 안팎이라 실제로는 쉬지 않고 4벌씩). 429를 받으면 30초 쉰다. */
    @Scheduled(initialDelayString = "${closet.tidy.delay-ms:5000}", fixedDelayString = "${closet.tidy.delay-ms:5000}")
    public void tick() {
        if (System.nanoTime() - busyUntil < 0) {
            return;
        }
        try {
            items.failExhaustedTidy(MAX_ATTEMPTS, STALE_SECONDS);
            // 닫을 때 모두 끝나길 기다린다 → 다음 주기는 이 묶음이 끝난 뒤 (동시에 CONCURRENCY벌을 넘지 않음).
            // 가져온 옷은 바로 시작한다: 다음 옷을 가져오다 DB 오류가 나도 이미 RUNNING이 된 옷은 끝까지 처리된다
            try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
                var claimed = new HashSet<Long>();
                for (int i = 0; i < CONCURRENCY && System.nanoTime() - busyUntil >= 0; i++) { // 이 주기에 429를 받았으면 더 가져가지 않음
                    var job = items.claimTidy(MAX_ATTEMPTS, STALE_SECONDS);
                    if (job.isEmpty()) {
                        break;
                    }
                    if (!claimed.add(job.get().id())) {
                        // 방금 429로 대기열에 돌아간 옷을 같은 주기에 다시 가져옴 → ML에 또 보내지 않고 돌려놓는다
                        items.retryTidy(job.get().id(), job.get().token(), true);
                        break;
                    }
                    pool.submit(() -> processSafely(job.get()));
                }
            }
        } catch (RuntimeException ex) {
            log.warn("tidy tick failed: {}", ex.getClass().getSimpleName()); // DB·저장소 오류. 다음 주기에 다시
        }
    }

    private void processSafely(TidyJob job) {
        try {
            process(job);
        } catch (RuntimeException ex) {
            log.warn("tidy item {} failed: {}", job.id(), ex.getClass().getSimpleName()); // RUNNING으로 남아 STALE_SECONDS 뒤 다시
        }
    }

    /** 확정하지 않은 임시 등록(DRAFT)은 사진이 1일 뒤 지워져 쓸 수 없다 → 한 시간마다 오래된 것을 지운다.
     * 정리 작업자와 같은 스위치(TIDY_WORKER_ENABLED=true)를 쓴다: DB마다 작업자를 켠 서버가 한 대는 있어야 지워진다 (로컬 실행은 팀 DB를 지우지 않게 꺼 둠). */
    @Scheduled(initialDelay = 60_000, fixedDelay = 3_600_000)
    public void sweepDrafts() {
        try {
            int deleted = items.deleteStaleDrafts(DRAFT_KEEP_DAYS);
            if (deleted > 0) {
                log.info("deleted {} stale drafts", deleted);
            }
        } catch (RuntimeException ex) {
            log.warn("draft sweep failed: {}", ex.getClass().getSimpleName());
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
