package com.clueless.recommendation.mapper;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.clueless.recommendation.repository.RecommendationRepository.ClosetItem;
import com.clueless.recommendation.service.RecommendationService.Item;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import static org.springframework.http.HttpStatus.BAD_GATEWAY;

@Component
public class RecommendationMapper {
    static final int CHOICES = 5;
    public static final Set<String> STYLES = Set.of("미니멀", "클래식", "스트리트", "캐주얼", "페미닌", "스포티");
    private final ObjectMapper mapper;

    public RecommendationMapper(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    public JsonNode request(List<ClosetItem> items, String style, List<String> preferredStyles, JsonNode forecast) {
        var request = mapper.createObjectNode().put("k", CHOICES); // 여러 벌 받아 오늘 이미 추천한 코디는 건너뜀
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
        return request;
    }

    public Match match(JsonNode response, List<ClosetItem> candidates) {
        return match(response, candidates, Set.of());
    }

    /** ML 코디(점수 순, 최대 CHOICES벌) 중 오늘 이미 추천한 옷 조합(seen)이 아닌 첫 코디. 모두 추천했으면 첫 코디. */
    public Match match(JsonNode response, List<ClosetItem> candidates, Set<Set<Long>> seen) {
        if (response == null || !response.path("outfits").isArray() || response.path("outfits").size() > CHOICES) {
            throw invalidMl();
        }
        String modelVersion = requiredText(response.path("model_version"));
        Match first = null;
        for (var outfit : response.path("outfits")) {
            var match = outfit(outfit, candidates, modelVersion);
            if (!seen.contains(Set.copyOf(match.ids()))) {
                return match;
            }
            first = first == null ? match : first;
        }
        return first;
    }

    private Match outfit(JsonNode outfit, List<ClosetItem> candidates, String modelVersion) {
        var items = outfit.path("items");
        if (!items.isArray() || items.isEmpty() || !outfit.path("reasons").isArray() || !outfit.path("roles").isObject()) {
            throw invalidMl();
        }
        Map<String, Long> sent = new LinkedHashMap<>();
        candidates.forEach(item -> sent.put(Long.toString(item.id()), item.id()));
        var chosen = new ArrayList<Long>();
        var matched = new HashSet<String>();
        for (var node : items) {
            String id = requiredText(node);
            if (!sent.containsKey(id) || !matched.add(id)) {
                throw invalidMl();
            }
            chosen.add(sent.get(id));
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
                Map.copyOf(roles), modelVersion);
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
                item.hasImage() ? "/api/closet/preview?id=" + id : null);
    }

    public record Match(List<Long> ids, List<String> reasons, String template, Map<String, String> roles,
            String modelVersion) { }
}
