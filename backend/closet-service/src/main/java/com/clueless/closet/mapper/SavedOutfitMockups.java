package com.clueless.closet.mapper;

import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;

import com.clueless.closet.service.ClosetPreviewBlobClient;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

@Component
public class SavedOutfitMockups {
    private static final String ID_PREFIX = "mock:";
    private static final String PREVIEW_PREFIX = "/api/closet/mockup?key=";
    private final JsonMapper json;

    public SavedOutfitMockups(JsonMapper json) {
        this.json = json;
    }

    public String snapshot(String historyDetails, String mockupIds) {
        try {
            var ids = json.readTree(mockupIds);
            if (!ids.isArray()) {
                throw invalid();
            }
            var expected = new LinkedHashSet<String>();
            for (var node : ids) {
                String id = node.stringValue();
                if (id == null || !expected.add(id)) {
                    throw invalid();
                }
            }
            if (historyDetails == null) {
                return json.writeValueAsString(expected.stream().map(SavedOutfitMockups::legacyMock).toList());
            }
            // Recommendation history keeps the display URL; saved outfits only keep its validated blob key.
            var details = json.readTree(historyDetails);
            var order = details.path("order");
            var mocks = details.path("mocks");
            if (!order.isArray() || !mocks.isObject()) {
                throw invalid();
            }
            var snapshots = new LinkedHashMap<String, Mockup>();
            for (var node : order) {
                String id = node.stringValue();
                if (id == null) {
                    throw invalid();
                }
                var mock = mocks.get(id);
                if (mock == null) {
                    if (id.startsWith(ID_PREFIX)) {
                        throw invalid();
                    }
                    continue;
                }
                String preview = mock.path("preview_url").stringValue();
                if (!id.equals(mock.path("id").stringValue()) || !mock.path("mock").isBoolean()
                        || !mock.path("mock").booleanValue() || preview == null || !preview.startsWith(PREVIEW_PREFIX)) {
                    throw invalid();
                }
                var snapshot = new Mockup(id, preview.substring(PREVIEW_PREFIX.length()),
                        mock.path("name").stringValue(), mock.path("category").stringValue());
                if (snapshots.putIfAbsent(id, snapshot) != null) {
                    throw invalid();
                }
            }
            if (snapshots.size() != mocks.size() || !snapshots.keySet().equals(expected)) {
                throw invalid();
            }
            return json.writeValueAsString(snapshots.values());
        } catch (JacksonException ex) {
            throw new DataIntegrityViolationException("Invalid recommendation mockup snapshot", ex);
        }
    }

    // Match RecommendationMapper's legacy v1 display fallback without depending on that service.
    private static Mockup legacyMock(String id) {
        if (!id.startsWith(ID_PREFIX)) {
            throw invalid();
        }
        String key = "mockups/v1/" + id.substring(ID_PREFIX.length()) + ".webp";
        var match = ClosetPreviewBlobClient.MOCKUP_KEY.matcher(key);
        if (!match.matches()) {
            throw invalid();
        }
        String category = switch (match.group(1)) {
            case "top" -> "상의";
            case "bottom" -> "하의";
            case "outer" -> "아우터";
            case "dress" -> "원피스";
            default -> "덧입기";
        };
        String color = "white".equals(match.group(3)) ? "화이트" : "블랙";
        return new Mockup(id, key, color + " " + match.group(2).replace('_', ' '), category);
    }

    /**
     * 캘린더의 기본 옷 id 목록 → 저장 코디 스냅샷 (#186). 이름·종류는 목업 목록(manifest)에서, 목록을 못 읽으면 id로 만든 기본값.
     */
    public String fromIds(List<String> ids, com.clueless.closet.service.MockupCatalog catalog) {
        try {
            var out = new java.util.ArrayList<Mockup>();
            for (String id : new LinkedHashSet<>(ids)) {
                var found = catalog.describe(id);
                out.add(found.name() != null && found.category() != null && found.key() != null
                        ? new Mockup(id, found.key(), found.name(), found.category()) : legacyMock(id));
            }
            return json.writeValueAsString(out);
        } catch (JacksonException ex) {
            throw new DataIntegrityViolationException("Invalid calendar mockup ids", ex);
        }
    }

    public List<Mockup> read(String snapshot) {
        try {
            List<Mockup> mocks = json.readerForListOf(Mockup.class).readValue(snapshot);
            if (mocks == null || mocks.stream().anyMatch(Objects::isNull)) {
                throw invalid();
            }
            return mocks;
        } catch (JacksonException ex) {
            throw new DataIntegrityViolationException("Invalid saved mockup snapshot", ex);
        }
    }

    private static DataIntegrityViolationException invalid() {
        return new DataIntegrityViolationException("Invalid mockup snapshot");
    }

    public record Mockup(String id, String key, String name, String category) {
        public Mockup {
            if (key == null || !ClosetPreviewBlobClient.MOCKUP_KEY.matcher(key).matches()
                    || id == null || !id.startsWith(ID_PREFIX)
                    || !key.split("/", 3)[2].equals(id.substring(ID_PREFIX.length()) + ".webp")
                    || name == null || name.isBlank() || category == null || category.isBlank()) {
                throw invalid();
            }
        }

        public String previewUrl() {
            return PREVIEW_PREFIX + key;
        }
    }
}
