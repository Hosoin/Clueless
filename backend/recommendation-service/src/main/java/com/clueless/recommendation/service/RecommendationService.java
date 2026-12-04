package com.clueless.recommendation.service;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;

import tools.jackson.databind.JsonNode;

public interface RecommendationService {
    Result recommend(long userId, String style, Supplier<JsonNode> forecast);

    Today today(long userId);

    void select(long userId, UUID requestId);

    record Today(int limit, int remaining, List<HistoryEntry> recommendations) { }

    record HistoryEntry(UUID requestId, String recommendedAt, String style, boolean selected,
            List<String> reasons, List<Item> items) { }

    record Result(UUID requestId, List<Item> items, List<String> reasons, int remaining, String template,
            Map<String, String> roles, String modelVersion) { }

    /** mock: 기본 옷(목업)이면 true. id가 "mock:…"이고 옷장 상세가 없다 (preview_url은 /api/closet/mockup). */
    record Item(String id, String name, String category, String sub_category, String color, String color_hex,
            String preview_url, boolean mock) { }
}
