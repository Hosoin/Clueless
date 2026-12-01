package com.clueless.recommendation.service;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;

import tools.jackson.databind.JsonNode;

public interface RecommendationService {
    Result recommend(long userId, String style, Supplier<JsonNode> forecast);

    void select(long userId, UUID requestId);

    record Result(UUID requestId, List<Item> items, List<String> reasons, int remaining, String template,
            Map<String, String> roles, String modelVersion) { }

    record Item(String id, String name, String category, String sub_category, String color, String color_hex,
            String preview_url) { }
}
