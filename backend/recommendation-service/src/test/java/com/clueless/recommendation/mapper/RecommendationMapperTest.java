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
        assertThat(mapper.match(two, items, java.util.Set.of(java.util.Set.of("9007199254740993"))).ids()).containsExactly(7L);
        assertThat(mapper.match(two, items, java.util.Set.of(java.util.Set.of("9007199254740993"), java.util.Set.of("7"))).ids()).containsExactly(dress.id());
    }

    @Test
    void prefersTheOutfitThatSharesFewestClothesWithTodaysRecommendations() {
        var item = new java.util.function.LongFunction<ClosetItem>() {
            public ClosetItem apply(long id) {
                return new ClosetItem(id, dress.name(), id < 20 ? "상의" : "하의", null, "블랙", null, java.util.List.of(), java.util.List.of(), null, false);
            }
        };
        var items = List.of(item.apply(1), item.apply(2), item.apply(21), item.apply(22), item.apply(23));
        // 점수 순: 상의1+하의22 (상의가 오늘 나옴), 상의2+하의21 (하의가 오늘 나옴), 상의2+하의23 (둘 다 처음)
        var ranked = json.readTree("""
                {"outfits":[{"items":["1","22"],"roles":{},"template":"상의+하의","reasons":["a"]},
                            {"items":["2","21"],"roles":{},"template":"상의+하의","reasons":["b"]},
                            {"items":["2","23"],"roles":{},"template":"상의+하의","reasons":["c"]}],"model_version":"v1"}
                """);
        var today = java.util.Set.of(java.util.Set.of("1", "21"));
        assertThat(mapper.match(ranked, items, today).ids()).containsExactly(2L, 23L); // 안 겹치는 코디가 있으면 점수가 낮아도 그것
        // 다 겹치면 덜 겹치는 것 중 점수 순 (예전처럼 첫 코디)
        assertThat(mapper.match(ranked, items, java.util.Set.of(java.util.Set.of("1", "21"), java.util.Set.of("2", "23"))).ids())
                .containsExactly(1L, 22L);
    }

    @Test
    void mapsMockupsAndSkipsMockOnlyOutfits() {
        var shirt = new ClosetItem(7, "흰 셔츠", "상의", "셔츠", "화이트", null, List.of(), List.of(), null, true);
        var response = json.readTree("""
                {"outfits":[
                  {"items":["mock:top/knit_black","mock:bottom/denim_black"],"roles":{},"template":"상의+하의","reasons":["a"],
                   "mockups":[{"id":"mock:top/knit_black","key":"mockups/v1/top/knit_black.webp","category":"상의","subcategory":"니트","color":"블랙","hex":"#222222"},
                              {"id":"mock:bottom/denim_black","key":"mockups/v1/bottom/denim_black.webp","category":"하의","subcategory":"데님","color":"블랙","hex":"#222222"}]},
                  {"items":["7","mock:bottom/denim_black"],"roles":{},"template":"상의+하의","reasons":["b"],
                   "mockups":[{"id":"mock:bottom/denim_black","key":"mockups/v1/bottom/denim_black.webp","category":"하의","subcategory":"데님","color":"블랙","hex":"#222222"}]}],
                 "model_version":"v1"}""");
        var match = mapper.match(response, List.of(shirt), java.util.Set.of());
        assertThat(match.ids()).containsExactly(7L); // 목업만 있는 첫 코디는 건너뜀
        assertThat(match.order()).containsExactly("7", "mock:bottom/denim_black");
        var mock = match.mocks().get("mock:bottom/denim_black");
        assertThat(mock.mock()).isTrue();
        assertThat(mock.name()).isEqualTo("블랙 데님");
        assertThat(mock.preview_url()).isEqualTo("/api/closet/mockup?key=mockups/v1/bottom/denim_black.webp");
        assertThat(mapper.match(response, List.of(shirt), java.util.Set.of(java.util.Set.of("7", "mock:bottom/denim_black"))).ids())
                .containsExactly(7L); // 다 보여 줬으면 사용자 옷이 든 첫 코디
        // 응답에 없는 목업 id, 경로가 다른 목업은 거절
        for (String bad : new String[] {
                "{\"outfits\":[{\"items\":[\"7\",\"mock:bottom/denim_black\"],\"roles\":{},\"template\":\"t\",\"reasons\":[]}],\"model_version\":\"v1\"}",
                "{\"outfits\":[{\"items\":[\"7\",\"mock:bottom/denim_black\"],\"roles\":{},\"template\":\"t\",\"reasons\":[],\"mockups\":[{\"id\":\"mock:bottom/denim_black\",\"key\":\"mockups/v1/top/knit_black.webp\",\"category\":\"하의\",\"subcategory\":\"데님\",\"color\":\"블랙\",\"hex\":\"#222222\"}]}],\"model_version\":\"v1\"}"}) {
            assertThatExceptionOfType(ResponseStatusException.class).isThrownBy(() -> mapper.match(json.readTree(bad), List.of(shirt)));
        }
        assertThat(mapper.request(List.of(shirt), null, List.of(), null).get("fill_mockups").asBoolean()).isTrue();
        // 스타일을 고른 요청에도 프로필 성별을 보내고, 없으면 칸을 뺀다
        assertThat(mapper.request(List.of(shirt), "페미닌", List.of(), null, "MALE").get("sex").stringValue()).isEqualTo("MALE");
        assertThat(mapper.request(List.of(shirt), "페미닌", List.of(), null, null).has("sex")).isFalse();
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
