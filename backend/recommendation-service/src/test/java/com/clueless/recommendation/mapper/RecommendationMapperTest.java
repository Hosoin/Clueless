package com.clueless.recommendation.mapper;

import java.util.List;

import com.clueless.recommendation.repository.RecommendationRepository.ClosetItem;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;

class RecommendationMapperTest {
    private final JsonMapper json = new JsonMapper();
    private final RecommendationMapper mapper = new RecommendationMapper(json);
    private final ClosetItem dress = new ClosetItem(9007199254740993L, "원피스", "원피스", null, "블랙", null,
            List.of("미니멀", "legacy"), List.of("tag"), "{\"embedding\":[1]}", true);

    @Test
    void sendsOnlyRecommendationFieldsAndPreservesBigintId() {
        var forecast = json.readTree("{\"forecasts\":[]}");
        var request = mapper.request(List.of(dress), null, List.of("미니멀", "미니멀", "legacy", "스포티"), forecast);
        assertThat(request.get("k").asInt()).isEqualTo(5);
        assertThat(request.has("include_id")).isFalse();
        assertThat(request.get("forecast")).isEqualTo(forecast);
        assertThat(request.get("style_weights").toString()).isEqualTo("{\"미니멀\":0.5,\"스포티\":0.5}");
        assertThat(request.get("items").get(0)).isEqualTo(json.readTree("""
                {"id":"9007199254740993","category":"원피스","subcategory":null,"color":"블랙",
                 "tags":["tag"],"styles":["미니멀"],"meta":{"embedding":[1]}}
                """));
        var explicit = mapper.request(List.of(dress), "캐주얼", List.of("미니멀"), null);
        assertThat(explicit.get("style").stringValue()).isEqualTo("캐주얼");
        assertThat(explicit.has("style_weights")).isFalse();
        assertThat(explicit.has("forecast")).isFalse();
    }

    @Test
    void validatesAndMapsCombinationOrNoCombination() {
        var result = mapper.match(json.readTree(ml("[\"9007199254740993\"]")), List.of(dress));
        assertThat(result.ids()).containsExactly(dress.id());
        assertThat(result.reasons()).containsExactly("날씨에 맞아요");
        assertThat(mapper.display(dress).preview_url()).isEqualTo("/api/closet/preview?id=9007199254740993");
        assertThat(mapper.match(json.readTree("{\"outfits\":[],\"model_version\":\"v1\"}"), List.of(dress))).isNull();
    }

    @Test
    void skipsOutfitsAlreadyRecommendedTodayUnlessAllWere() {
        var shirt = new ClosetItem(7, dress.name(), "상의", null, "블랙", null, java.util.List.of(), java.util.List.of(), null, false);
        var two = json.readTree("""
                {"outfits":[{"items":["9007199254740993"],"roles":{},"template":"원피스","reasons":["a"]},
                            {"items":["7"],"roles":{},"template":"원피스","reasons":["b"]}],"model_version":"v1"}""");
        var items = List.of(dress, shirt);
        assertThat(mapper.match(two, items, java.util.Set.of()).ids()).containsExactly(dress.id());
        assertThat(mapper.match(two, items, java.util.Set.of(java.util.Set.of(dress.id()))).ids()).containsExactly(7L);
        assertThat(mapper.match(two, items, java.util.Set.of(java.util.Set.of(dress.id()), java.util.Set.of(7L))).ids()).containsExactly(dress.id());
    }

    @ParameterizedTest
    @ValueSource(strings = {"[]", "[\"9\"]", "[9007199254740993]", "[\"9007199254740993\",\"9007199254740993\"]"})
    void rejectsInvalidMlIds(String ids) {
        assertThatExceptionOfType(ResponseStatusException.class)
                .isThrownBy(() -> mapper.match(json.readTree(ml(ids)), List.of(dress)))
                .satisfies(error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.BAD_GATEWAY));
    }

    private static String ml(String ids) {
        return """
                {"outfits":[{"items":%s,"roles":{},"template":"원피스","reasons":["날씨에 맞아요"]}],"model_version":"v1"}
                """.formatted(ids);
    }
}
