package com.clueless.recommendation.service;

import java.util.Base64;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.UUID;
import java.util.concurrent.Executors;

import com.clueless.recommendation.client.OutfitMlClient;
import com.clueless.recommendation.repository.FittingRepository;
import com.clueless.recommendation.repository.FittingRepository.Claimed;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * 가상 피팅을 3초마다 CONCURRENCY장까지 동시에 만든다. 옷 사진을 정리 중이면 끝날 때까지 기다렸다가(최대 TIDY_WAIT_SECONDS) 정리 사진으로 만든다.
 * ML 피팅 전용 이미지 배포(gpt-image-25-fitting)를 쓰므로 옷 사진 정리와 생성 한도를 나누지 않는다.
 * 실패: 생성 한도(429)는 시도로 세지 않고 다시 대기 → 너무 오래 걸리면 BUSY, 그 밖은 MAX_ATTEMPTS번 뒤 GENERATION_FAILED·TIMEOUT.
 * FITTING_WORKER_ENABLED=true일 때만 켜진다.
 */
@Component
@EnableScheduling
@ConditionalOnProperty(name = "outfits.fitting.enabled", havingValue = "true")
public class FittingWorker {

    static final int MAX_ATTEMPTS = 3; // 생성 한도(429)는 세지 않음
    static final int CONCURRENCY = 4; // Azure 피팅 배포(gpt-image-25-fitting) 한도와 같게. 넘기면 429
    static final long BUSY_BACKOFF_NANOS = 20_000_000_000L; // 생성 한도(429)를 받으면 20초 쉬었다가 (한도는 1분 단위)
    static final int STALE_SECONDS = 300; // 처리 중 서버가 꺼진 RUNNING을 다시 가져간다 (생성은 보통 20초)
    static final int TIDY_WAIT_SECONDS = 300; // 옷 사진 정리를 이만큼까지 기다린다
    static final int EXPIRE_SECONDS = 600; // 이보다 오래 끝나지 않은 작업은 FAILED
    private static final Logger log = LoggerFactory.getLogger(FittingWorker.class);
    private final FittingRepository fittings;
    private final FittingBlobs blobs;
    private final OutfitMlClient ml;
    private final ObjectMapper mapper;

    public FittingWorker(FittingRepository fittings, FittingBlobs blobs, OutfitMlClient ml, ObjectMapper mapper) {
        this.fittings = fittings;
        this.blobs = blobs;
        this.ml = ml;
        this.mapper = mapper;
    }

    private volatile long busyUntil = System.nanoTime();

    /** 닫을 때 모두 끝나길 기다린다 → 다음 주기는 이 묶음이 끝난 뒤 (동시에 CONCURRENCY장을 넘지 않음). */
    @Scheduled(initialDelayString = "${outfits.fitting.delay-ms:3000}", fixedDelayString = "${outfits.fitting.delay-ms:3000}")
    public void tick() {
        if (System.nanoTime() - busyUntil < 0) {
            return;
        }
        try {
            fittings.failExpired(MAX_ATTEMPTS, STALE_SECONDS, EXPIRE_SECONDS);
            // 가져온 작업은 바로 시작한다: 다음 작업을 가져오다 DB 오류가 나도 이미 RUNNING이 된 작업은 끝까지 처리된다
            try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
                var claimed = new HashSet<UUID>();
                for (int i = 0; i < CONCURRENCY && System.nanoTime() - busyUntil >= 0; i++) { // 이 주기에 429를 받았으면 더 가져가지 않음
                    var job = fittings.claim(MAX_ATTEMPTS, STALE_SECONDS, TIDY_WAIT_SECONDS);
                    if (job.isEmpty()) {
                        break;
                    }
                    if (!claimed.add(job.get().jobId())) {
                        // 방금 429로 대기열에 돌아간 작업을 같은 주기에 다시 가져옴 → ML에 또 보내지 않고 돌려놓는다
                        fittings.retry(job.get().jobId(), job.get().token(), true, "BUSY");
                        break;
                    }
                    pool.submit(() -> processSafely(job.get()));
                }
            }
        } catch (RuntimeException ex) {
            log.warn("fitting tick failed: {}", ex.getClass().getSimpleName()); // 다음 주기에 다시
        }
    }

    private void processSafely(Claimed job) {
        try {
            process(job);
        } catch (RuntimeException ex) {
            log.warn("fitting {} failed: {}", job.jobId(), ex.getClass().getSimpleName()); // RUNNING으로 남아 STALE_SECONDS 뒤 다시
        }
    }

    void process(Claimed job) {
        var slots = new LinkedHashMap<String, String>();
        var roles = new LinkedHashMap<String, String>();
        for (JsonNode item : mapper.readTree(job.itemsJson())) {
            slots.put(item.path("id").asString(), item.path("slot").isString() ? item.path("slot").stringValue() : null);
            roles.put(item.path("id").asString(), item.path("role").isString() ? item.path("role").stringValue() : null);
        }
        var rows = FittingService.resolve(fittings, blobs, job.userId(), slots.keySet());
        if (rows == null || rows.values().stream().anyMatch(r -> r.image() == null)) {
            fittings.finish(job.jobId(), job.token(), false, "GENERATION_FAILED", null, null, null); // 그사이 옷을 지웠음
            return;
        }
        var payload = mapper.createObjectNode().put("avatar", job.avatar());
        var array = payload.putArray("items");
        for (var entry : rows.entrySet()) {
            var row = entry.getValue();
            var link = blobs.readLink(row.image());
            if (link.isEmpty()) {
                fittings.finish(job.jobId(), job.token(), false, "GENERATION_FAILED", null, null, null);
                return;
            }
            var item = array.addObject().put("id", entry.getKey()).put("category", row.category())
                    .put("image_url", link.get());
            put(item, "slot", slots.get(entry.getKey()));
            put(item, "role", roles.get(entry.getKey()));
            put(item, "subcategory", row.subcategory());
            put(item, "color", row.color());
            put(item, "sleeve", row.sleeve());
            put(item, "print", row.print());
        }
        try {
            var result = ml.fitting(payload);
            byte[] webp = Base64.getDecoder().decode(result.path("image_webp_base64").asString(""));
            if (!FittingBlobs.isWebp(webp) || webp.length > FittingBlobs.MAX_IMAGE_BYTES) {
                throw new ResponseStatusException(org.springframework.http.HttpStatus.BAD_GATEWAY, "ML_BAD_RESPONSE");
            }
            String key = blobs.saveResult(job.userId(), job.jobId().toString(), job.token().toString(), webp);
            String promptVersion = result.path("prompt_version").isString() ? result.path("prompt_version").stringValue() : null;
            if (!fittings.finish(job.jobId(), job.token(), true, null, key, result.path("passed").asBoolean(false), promptVersion)) {
                blobs.deleteQuietly(key); // 이미 다른 시도가 맡았거나 끝냄 → 내 사진은 버린다 (DB의 사진은 그대로)
            }
        } catch (ResponseStatusException ex) {
            String reason = ex.getReason() == null ? "" : ex.getReason();
            boolean busy = "ML_BUSY".equals(reason);
            String code = busy ? "BUSY" : "ML_TIMEOUT".equals(reason) ? "TIMEOUT" : "GENERATION_FAILED";
            log.info("fitting {} not done: {}", job.jobId(), reason);
            boolean rejected = "ML_REJECTED".equals(reason); // ML 400: 다시 해도 같으므로 바로 실패
            if (busy) {
                busyUntil = System.nanoTime() + BUSY_BACKOFF_NANOS;
            }
            if (busy || !rejected && job.attempts() < MAX_ATTEMPTS) {
                fittings.retry(job.jobId(), job.token(), busy, code);
            } else {
                fittings.finish(job.jobId(), job.token(), false, code, null, null, null);
            }
        } catch (IllegalArgumentException ex) { // base64 오류
            fittings.finish(job.jobId(), job.token(), false, "GENERATION_FAILED", null, null, null);
        }
    }

    private static void put(tools.jackson.databind.node.ObjectNode node, String key, String value) {
        if (value != null && !value.isBlank()) {
            node.put(key, value);
        }
    }
}
