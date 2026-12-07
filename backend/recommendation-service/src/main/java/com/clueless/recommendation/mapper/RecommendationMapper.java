package com.clueless.recommendation.mapper;

import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import com.clueless.recommendation.repository.RecommendationRepository.ClosetItem;
import com.clueless.recommendation.repository.RecommendationRepository.HistoryRow;
import com.clueless.recommendation.service.RecommendationService.HistoryEntry;
import com.clueless.recommendation.service.RecommendationService.Item;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import static org.springframework.http.HttpStatus.BAD_GATEWAY;

@Component
public class RecommendationMapper {
    static final int CHOICES = 5;
    private static final Pattern MOCK_ID = Pattern.compile("mock:((top|bottom|outer|dress|layer)/([a-z][a-z_]{0,40})_(white|black))");
    private static final Pattern MOCK_KEY = Pattern.compile("mockups/v[0-9]{1,3}/(.+)\\.webp");
    private static final Pattern HEX = Pattern.compile("#[0-9A-Fa-f]{6}");
    private static final Set<String> CATEGORIES = Set.of("상의", "덧입기", "하의", "아우터", "원피스");
    public static final Set<String> STYLES = Set.of("미니멀", "클래식", "스트리트", "캐주얼", "페미닌", "스포티");
    private final ObjectMapper mapper;

    public RecommendationMapper(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    public JsonNode request(List<ClosetItem> items, String style, List<String> preferredStyles, JsonNode forecast) {
        return request(items, style, preferredStyles, forecast, null);
    }

    /** sex: 프로필 성별(MALE·FEMALE). 목업 채우기에만 쓰임 (MALE이면 스커트·원피스 등 목업 제외), 없으면 보내지 않음. */
    public JsonNode request(List<ClosetItem> items, String style, List<String> preferredStyles, JsonNode forecast, String sex) {
        var request = mapper.createObjectNode().put("k", CHOICES).put("fill_mockups", true); // 여러 벌 받아 오늘 보여 준 코디는 건너뜀, 옷이 부족하면 기본 옷(목업)으로 채움
        var candidates = request.putArray("items");
        for (var item : items) {
            var candidate = candidates.addObject().put("id", Long.toString(item.id())).put("category", item.category())
                    .put("subcategory", item.subcategory()).put("color", item.color());
            candidate.set("tags", mapper.valueToTree(item.tags()));
            candidate.set("styles", mapper.valueToTree(item.styles().stream().filter(STYLES::contains).distinct().toList()));
            if (item.metadata() != null) {
                var meta = mapper.readTree(item.metadata());
                if (meta.isObject()) {
                    candidate.set("meta", meta);
                }
            }
        }
        if (style != null) {
            request.put("style", style);
        } else {
            var styles = preferredStyles.stream().filter(STYLES::contains).distinct().toList();
            if (!styles.isEmpty()) {
                var weights = request.putObject("style_weights");
                styles.forEach(value -> weights.put(value, 1.0 / styles.size()));
            }
        }
        if (forecast != null && forecast.isObject()) {
            request.set("forecast", forecast);
        }
        if ("MALE".equals(sex) || "FEMALE".equals(sex)) {
            request.put("sex", sex);
        }
        return request;
    }

    public Match match(JsonNode response, List<ClosetItem> candidates) {
        return match(response, candidates, Set.of());
    }

    /**
     * ML 코디(점수 순, 최대 CHOICES벌) 중 오늘 이미 추천한 조합(seen: 사용자 옷 id + 목업 id)이 아닌 코디에서,
     * 오늘 추천에 나온 옷과 가장 덜 겹치는 것 (같으면 점수 순). 모두 추천했으면 첫 코디.
     * 예전에는 조합만 달라도 첫 코디를 골라, 점수 높은 옷 한 벌이 하루 5번 중 여러 번 나왔다.
     * 사용자 옷이 한 벌도 없는 코디(목업만)는 건너뛴다 (추천 기록·캘린더는 사용자 옷으로 남기므로).
     */
    public Match match(JsonNode response, List<ClosetItem> candidates, Set<Set<String>> seen) {
        if (response == null || !response.path("outfits").isArray() || response.path("outfits").size() > CHOICES) {
            throw invalidMl();
        }
        String modelVersion = requiredText(response.path("model_version"));
        var worn = new HashSet<String>();
        seen.forEach(worn::addAll);
        Match first = null;
        Match best = null;
        long bestOverlap = Long.MAX_VALUE;
        for (var outfit : response.path("outfits")) {
            var match = outfit(outfit, candidates, modelVersion);
            if (match.ids().isEmpty()) {
                continue;
            }
            first = first == null ? match : first;
            long overlap = match.order().stream().filter(worn::contains).count();
            if (!seen.contains(Set.copyOf(match.order())) && overlap < bestOverlap) {
                best = match;
                bestOverlap = overlap;
            }
        }
        return best == null ? first : best;
    }

    private Match outfit(JsonNode outfit, List<ClosetItem> candidates, String modelVersion) {
        var items = outfit.path("items");
        if (!items.isArray() || items.isEmpty() || !outfit.path("reasons").isArray() || !outfit.path("roles").isObject()) {
            throw invalidMl();
        }
        Map<String, Long> sent = new LinkedHashMap<>();
        candidates.forEach(item -> sent.put(Long.toString(item.id()), item.id()));
        var offered = mockups(outfit.path("mockups"));
        var chosen = new ArrayList<Long>();
        var order = new ArrayList<String>();
        var mocks = new LinkedHashMap<String, Item>();
        var matched = new HashSet<String>();
        for (var node : items) {
            String id = requiredText(node);
            if (!matched.add(id)) {
                throw invalidMl();
            }
            if (offered.containsKey(id)) {
                mocks.put(id, offered.get(id));
            } else if (sent.containsKey(id)) {
                chosen.add(sent.get(id));
            } else {
                throw invalidMl();
            }
            order.add(id);
        }
        var reasons = new ArrayList<String>();
        outfit.path("reasons").forEach(reason -> reasons.add(requiredText(reason)));
        Map<String, String> roles = new LinkedHashMap<>();
        outfit.path("roles").properties().forEach(field -> {
            String role = requiredText(field.getValue());
            if (!matched.contains(field.getKey()) || !("이너".equals(role) || "겉".equals(role))) {
                throw invalidMl();
            }
            roles.put(field.getKey(), role);
        });
        return new Match(List.copyOf(chosen), List.copyOf(reasons), requiredText(outfit.path("template")),
                Map.copyOf(roles), modelVersion, List.copyOf(order), Map.copyOf(mocks));
    }

    /** 코디의 mockups (없으면 빈 값). id·경로·종류·색 모양이 틀리면 ML 응답 오류. */
    private static Map<String, Item> mockups(JsonNode node) {
        var result = new LinkedHashMap<String, Item>();
        if (node.isMissingNode() || node.isNull()) {
            return result;
        }
        if (!node.isArray()) {
            throw invalidMl();
        }
        for (var mock : node) {
            String id = requiredText(mock.path("id"));
            var idMatch = MOCK_ID.matcher(id);
            var key = MOCK_KEY.matcher(requiredText(mock.path("key")));
            String category = requiredText(mock.path("category"));
            String hex = requiredText(mock.path("hex"));
            if (!idMatch.matches() || !key.matches() || !key.group(1).equals(idMatch.group(1)) || !CATEGORIES.contains(category)
                    || !HEX.matcher(hex).matches() || result.containsKey(id)) {
                throw invalidMl();
            }
            String subcategory = requiredText(mock.path("subcategory"));
            String color = requiredText(mock.path("color"));
            result.put(id, new Item(id, color + " " + subcategory, category, subcategory, color, hex,
                    "/api/closet/mockup?key=" + key.group(), true));
        }
        return result;
    }

    private static String requiredText(JsonNode node) {
        if (!node.isString() || node.stringValue().isBlank()) {
            throw invalidMl();
        }
        return node.stringValue();
    }

    private static ResponseStatusException invalidMl() {
        return new ResponseStatusException(BAD_GATEWAY, "ML_BAD_RESPONSE");
    }

    public Item display(ClosetItem item) {
        var id = Long.toString(item.id());
        return new Item(id, item.name(), item.category(), item.subcategory(), item.color(), item.hex(),
                item.hasImage() ? "/api/closet/preview?id=" + id : null, false);
    }

    public String historyDetails(Match match) {
        return mapper.writeValueAsString(new HistoryDetails(match.order(), match.reasons(), match.mocks()));
    }

    public HistoryEntry history(HistoryRow row) {
        List<Item> items;
        List<String> reasons = List.of();
        try {
            if (row.details() == null) {
                // shortcut: legacy rows have only item IDs; use closet ID order then v1 mock IDs unless an original snapshot exists.
                items = new ArrayList<>(row.items().stream().map(this::display).toList());
                for (var node : mapper.readTree(row.mockups())) {
                    var mock = legacyMock(node.asString());
                    if (mock != null) {
                        items.add(mock);
                    }
                }
            } else {
                var details = mapper.readValue(row.details(), HistoryDetails.class);
                var visible = row.items().stream().map(this::display).collect(Collectors.toMap(Item::id, item -> item));
                visible.putAll(details.mocks());
                items = details.order().stream().filter(visible::containsKey).map(visible::get).toList();
                reasons = details.reasons();
            }
        } catch (JacksonException ex) {
            throw new DataIntegrityViolationException("Invalid stored recommendation history", ex);
        }
        return new HistoryEntry(row.requestId(), row.recommendedAt().format(DateTimeFormatter.ISO_OFFSET_DATE_TIME),
                row.style(), row.selected(), reasons, items);
    }

    private static Item legacyMock(String id) {
        var match = MOCK_ID.matcher(id);
        if (!match.matches()) {
            return null;
        }
        String category = switch (match.group(2)) {
            case "top" -> "상의";
            case "bottom" -> "하의";
            case "outer" -> "아우터";
            case "dress" -> "원피스";
            default -> "덧입기";
        };
        String subcategory = match.group(3).replace('_', ' ');
        boolean white = "white".equals(match.group(4));
        String color = white ? "화이트" : "블랙";
        return new Item(id, color + " " + subcategory, category, subcategory, color, white ? "#FFFDF7" : "#222222",
                "/api/closet/mockup?key=mockups/v1/" + match.group(1) + ".webp", true);
    }

    private record HistoryDetails(List<String> order, List<String> reasons, Map<String, Item> mocks) { }

    /** ids: 사용자 옷 (저장·잠금용), order: ML 순서대로 사용자 옷 id + 목업 id, mocks: 목업 id → 화면용 값. */
    public record Match(List<Long> ids, List<String> reasons, String template, Map<String, String> roles,
            String modelVersion, List<String> order, Map<String, Item> mocks) { }
}
