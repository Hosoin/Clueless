package com.clueless.closet;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;

/** SWAGGER_ENABLED=true면 문서가 만들어지고, 문서에 적은 API 경로가 실제와 맞는다 (경로가 바뀌면 문서 생성이 실패해 여기서 걸림). */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "spring.datasource.url=jdbc:postgresql://localhost:1/binding_test",
        "spring.datasource.username=binding_test", "spring.datasource.password=synthetic",
        "DB_CA_CERT=synthetic CA.pem",
        "GOOGLE_CLIENT_ID=", "GOOGLE_CLIENT_SECRET=",
        "SWAGGER_ENABLED=true"
})
class SwaggerDocsTests {

    @LocalServerPort
    private int port;

    @Test
    void documentsEveryApiWithSummaryAndHidesInternalPaths() {
        var client = RestClient.create("http://localhost:" + port);
        var docs = new JsonMapper().readTree(client.get().uri("/swagger/closet/api-docs").retrieve().body(String.class));
        for (String path : new String[] {"/api/closet/items/{id}/confirm", "/api/closet/analyze", "/api/auth/logout", "/api/calendar", "/api/calendar/{date}", "/api/saved-outfits", "/api/saved-outfits/{id}"}) {
            assertThat(docs.path("paths").has(path)).as(path).isTrue();
        }
        docs.path("paths").properties().forEach(p -> p.getValue().properties().forEach(op ->
                assertThat(op.getValue().path("summary").isString()).as(op.getKey() + " " + p.getKey()).isTrue()));
        var paths = docs.path("paths");
        for (String[] route : new String[][] {{"/api/friends/lookup", "post"}, {"/api/friend-requests", "post"},
                {"/api/friend-requests/{relationId}", "patch"}, {"/api/friend-requests/{relationId}", "delete"},
                {"/api/friends/{friendId}", "delete"}}) {
            assertThat(paths.path(route[0]).path(route[1]).path("security").get(0).has("csrf")).isTrue();
        }
        assertThat(paths.path("/api/friend-requests").path("get").path("parameters").get(0).path("required").asBoolean()).isTrue();
        assertThat(paths.path("/api/friends").has("get")).isTrue();
        assertThat(paths.has("/api/internal/session/verify")).isFalse();
        var save = docs.at("/paths/~1api~1saved-outfits/post");
        var inputs = save.at("/requestBody/content/application~1json/schema/oneOf");
        assertThat(inputs.size()).isEqualTo(2);
        assertThat(inputs.get(0).at("/required/0").asString()).isEqualTo("calendarDate");
        assertThat(inputs.get(1).at("/required/0").asString()).isEqualTo("requestId");
        assertThat(inputs.get(1).at("/properties/requestId/format").asString()).isEqualTo("uuid");
        assertThat(inputs.get(0).at("/additionalProperties").asBoolean(true)).isFalse();
        assertThat(inputs.get(1).at("/additionalProperties").asBoolean(true)).isFalse();
        assertThat(save.at("/responses/201/content/application~1json/schema/properties/savedOutfitId/type").asString())
                .isEqualTo("string");
        assertThat(save.at("/security/0").has("csrf")).isTrue();
        assertThat(save.at("/responses/409/description").asString()).contains("동일한 구성");
        var replace = docs.at("/paths/~1api~1saved-outfits~1{id}/put");
        assertThat(replace.at("/responses/409/description").asString()).contains("동일한 구성");
        assertThat(replace.at("/responses/204/description").asString()).contains("구성 변경 없음");
        assertThat(client.get().uri("/swagger/closet/swagger-ui/index.html").retrieve().toBodilessEntity().getStatusCode().value()).isEqualTo(200);
    }
}
