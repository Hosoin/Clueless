package com.clueless.recommendation.service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import com.clueless.recommendation.repository.FittingRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

import static org.springframework.http.HttpStatus.*;

/**
 * 가상 피팅 요청·상태 (#150 명세). 만들기는 FittingWorker가 뒤에서 한다.
 * - 같은 사용자는 동시에 한 장만: 진행 중인 작업이 있으면 그것을 돌려준다
 * - 같은 조합(마네킹·옷·칸·사진)은 저장한 사진을 바로 준다 (하루 한도에 세지 않음)
 * - 새로 만드는 것은 하루 DAILY_LIMIT장 (1장 66~77원, 옷 3벌 기준 12/2 실측)
 */
@Service
public class FittingService {

    public static final int DAILY_LIMIT = 5;
    public static final int MAX_ITEMS = 5;
    public static final Set<String> SLOTS = Set.of("top", "mid", "jacket", "outer", "bottom");
    static final int POLL_AFTER_MS = 3000;
    private final FittingRepository fittings;
    private final FittingBlobs blobs;
    private final ObjectMapper mapper;

    public FittingService(FittingRepository fittings, FittingBlobs blobs, ObjectMapper mapper) {
        this.fittings = fittings;
        this.blobs = blobs;
        this.mapper = mapper;
    }

    /** items: 옷 id(숫자 문자열 또는 "mock:…" 기본 옷) → 칸(null 가능), 요청 순서대로. avatar: "female"·"male" 또는 null(프로필 성별). */
    @Transactional
    public Status request(long userId, LinkedHashMap<String, String> items, String avatar) {
        if (!blobs.enabled()) {
            throw new ResponseStatusException(SERVICE_UNAVAILABLE, "FITTING_UNAVAILABLE");
        }
        if (!fittings.lockUser(userId)) {
            throw new ResponseStatusException(UNAUTHORIZED, "AUTH_REQUIRED");
        }
        var running = fittings.active(userId);
        if (running.isPresent()) {
            return status(running.get());
        }
        var resolved = resolve(fittings, blobs, userId, items.keySet());
        if (resolved == null) {
            throw new ResponseStatusException(NOT_FOUND, "ITEM_NOT_FOUND");
        }
        if (resolved.values().stream().anyMatch(item -> item.image() == null)) {
            throw new ResponseStatusException(UNPROCESSABLE_CONTENT, "NO_IMAGE");
        }
        // ML이 400으로 거절하는 구성은 여기서 막는다 (안 막으면 세 번 다시 시도한 뒤 GENERATION_FAILED로 보인다)
        long bottoms = resolved.values().stream().filter(item -> "하의".equals(item.category())).count();
        long dresses = resolved.values().stream().filter(item -> "원피스".equals(item.category())).count();
        var slots = items.values().stream().filter(java.util.Objects::nonNull).toList();
        if (bottoms + dresses == 0 || bottoms > 1 || dresses > 1 || Set.copyOf(slots).size() != slots.size()) {
            throw new ResponseStatusException(BAD_REQUEST, "INVALID_REQUEST"); // 하의나 원피스가 꼭 있고 각각 1벌까지, 같은 칸은 한 번만
        }
        String gender = avatar != null ? avatar : fittings.sex(userId).map(s -> "MALE".equals(s) ? "male" : "female")
                .orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, "SEX_REQUIRED"));
        var parts = new ArrayList<String>();
        var saved = new ArrayList<Map<String, Object>>();
        items.forEach((id, slot) -> {
            parts.add(id + ":" + (slot == null ? "" : slot) + ":" + resolved.get(id).image());
            var item = new LinkedHashMap<String, Object>();
            item.put("id", id);
            item.put("slot", slot);
            saved.add(item);
        });
        parts.sort(null);
        String key = cacheKey(gender + "|" + String.join(",", parts));
        String itemsJson = mapper.writeValueAsString(saved);
        var jobId = UUID.randomUUID();
        var cached = fittings.cachedImage(userId, key);
        if (cached.isEmpty() && fittings.usedToday(userId) >= DAILY_LIMIT) {
            throw new ResponseStatusException(TOO_MANY_REQUESTS, "DAILY_LIMIT_REACHED");
        }
        fittings.insert(jobId, userId, gender, itemsJson, key, cached.orElse(null));
        return fittings.find(userId, jobId).map(this::status).orElseThrow();
    }

    /**
     * 요청한 옷을 피팅에 쓸 값으로: 숫자 id는 내 확정·안 지운 옷(사진은 정리됐으면 정리 사진), "mock:…"은 기본 옷 목록.
     * 하나라도 없으면 null. 순서는 ids 그대로.
     */
    static LinkedHashMap<String, FittingRepository.Item> resolve(FittingRepository fittings, FittingBlobs blobs, long userId,
            java.util.Collection<String> ids) {
        var owned = ids.stream().filter(id -> !id.startsWith("mock:")).map(Long::parseLong).toList();
        var rows = new java.util.HashMap<String, FittingRepository.Item>();
        if (!owned.isEmpty()) {
            fittings.items(userId, owned).forEach(row -> rows.put(Long.toString(row.id()), row));
        }
        var result = new LinkedHashMap<String, FittingRepository.Item>();
        for (String id : ids) {
            var item = id.startsWith("mock:")
                    ? blobs.mockup(id).map(m -> new FittingRepository.Item(0, m.category(), m.subcategory(), m.color(), m.sleeve(), null, m.key(), null))
                    : java.util.Optional.ofNullable(rows.get(id));
            if (item.isEmpty()) {
                return null;
            }
            result.put(id, item.get());
        }
        return result;
    }

    public Status status(long userId, UUID jobId) {
        return fittings.find(userId, jobId).map(this::status)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "FITTING_NOT_FOUND"));
    }

    public byte[] image(long userId, UUID jobId) {
        var job = fittings.find(userId, jobId).filter(j -> "DONE".equals(j.status()))
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "FITTING_NOT_FOUND"));
        return blobs.readResult(job.imageBlob()).orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "FITTING_NOT_FOUND"));
    }

    private Status status(FittingRepository.Job job) {
        boolean pending = "PENDING".equals(job.status()) || "RUNNING".equals(job.status());
        String waiting = "PENDING".equals(job.status()) && fittings.waitingForTidy(job.jobId()) ? "TIDY" : null;
        return new Status(job.jobId().toString(), job.status(),
                "DONE".equals(job.status()) ? "/api/outfits/fitting/" + job.jobId() + "/image" : null,
                "FAILED".equals(job.status()) ? job.errorCode() : null, waiting, pending ? POLL_AFTER_MS : null,
                job.createdAt(), job.finishedAt());
    }

    static String cacheKey(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8))).substring(0, 32);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    /**
     * 상태 응답. waitingFor: "TIDY"면 옷 사진을 정리하는 중이라 기다리는 것 ("사진 정리 중" 안내).
     * pollAfterMs: 진행 중일 때만 (다음 확인까지 기다릴 시간).
     */
    public record Status(String jobId, String status, String imageUrl, String errorCode, String waitingFor, Integer pollAfterMs,
            OffsetDateTime createdAt, OffsetDateTime finishedAt) {
        public boolean done() {
            return "DONE".equals(status);
        }
    }
}
