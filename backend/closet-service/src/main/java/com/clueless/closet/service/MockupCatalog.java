package com.clueless.closet.service;

import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * 기본 옷(목업) 목록. 코디 추천에 섞여 오는 "mock:bottom/denim_black" 같은 id를 캘린더·저장 코디에도 그대로 쓴다.
 * 이름·종류·사진 경로는 Blob mockups/v1/manifest.json에서 처음 쓸 때 한 번 읽는다.
 */
@Component
public class MockupCatalog {

    public static final Pattern ID = Pattern.compile("mock:((top|bottom|outer|dress|layer)/[a-z][a-z_]{0,40}_(white|black))");
    private static final Map<String, String> CATEGORY = Map.of("top", "상의", "bottom", "하의", "outer", "아우터", "dress", "원피스", "layer", "덧입기");
    private final ClosetPreviewBlobClient blobs;
    private final JsonMapper json;
    static final long RETRY_NANOS = java.time.Duration.ofSeconds(30).toNanos();
    private volatile Map<String, Mockup> byId = Map.of();
    volatile long retryAt = System.nanoTime(); // 목록 읽기에 실패하면 이 시각까지 화면 조회는 다시 읽지 않는다 (장애 때 목업 수만큼 반복 호출 방지)

    public MockupCatalog(ClosetPreviewBlobClient blobs, JsonMapper json) {
        this.blobs = blobs;
        this.json = json;
    }

    public static boolean isMockId(String id) {
        return id != null && ID.matcher(id).matches();
    }

    /** 쓰기 전 확인: 목록에 있는 기본 옷만. 목록을 못 읽으면 503. */
    public boolean exists(String id) {
        if (!isMockId(id)) {
            return false;
        }
        if (load(true).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        return byId.containsKey(id);
    }

    /** 목록을 미리 읽어 둔다 (회원 잠금을 쥔 채 Blob을 읽지 않게, 잠그기 전에 부름). 목록은 바뀌지 않는 값이라 다시 확인은 필요 없음. */
    public void warm() {
        load(false);
    }

    /** 화면용: 목록을 못 읽어도 id로 종류·사진 경로를 만들어 보여 준다 (이름만 비움). */
    public Mockup describe(String id) {
        var found = isMockId(id) ? load(false).get(id) : null;
        if (found != null) {
            return found;
        }
        var m = ID.matcher(id == null ? "" : id);
        String path = m.matches() ? m.group(1) : null;
        return new Mockup(id, path == null ? null : "mockups/v1/" + path + ".webp", null,
                path == null ? null : CATEGORY.get(m.group(2)));
    }

    /** force: 쓰기 확인은 쉬는 시간과 상관없이 지금 읽어 본다 (복구되면 바로 저장되게). */
    private Map<String, Mockup> load(boolean force) {
        if (!byId.isEmpty() || !force && System.nanoTime() - retryAt < 0) {
            return byId;
        }
        try {
            Optional<byte[]> manifest = blobs.readMockupManifest();
            if (manifest.isPresent()) {
                var loaded = new HashMap<String, Mockup>();
                for (JsonNode m : json.readTree(manifest.get()).path("items")) {
                    String id = m.path("id").asString("");
                    String key = m.path("key").asString("");
                    if (isMockId(id) && ClosetPreviewBlobClient.MOCKUP_KEY.matcher(key).matches()) {
                        String color = m.path("color").asString(""), sub = m.path("subcategory").asString("");
                        loaded.put(id, new Mockup(id, key, (color + " " + sub).trim(), m.path("category").asString(null)));
                    }
                }
                byId = Map.copyOf(loaded);
            }
        } catch (RuntimeException ignored) {
            // 쉬었다가 다시 읽는다
        }
        if (byId.isEmpty()) {
            retryAt = System.nanoTime() + RETRY_NANOS;
        }
        return byId;
    }

    /** previewUrl: closet-service GET /api/closet/mockup (로그인한 누구나). */
    public record Mockup(String id, String key, String name, String category) {
        public String previewUrl() {
            return key == null ? null : "/api/closet/mockup?key=" + key;
        }
    }
}
