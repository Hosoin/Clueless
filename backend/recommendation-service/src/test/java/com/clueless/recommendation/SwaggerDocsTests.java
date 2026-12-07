package com.clueless.recommendation;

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
        "SWAGGER_ENABLED=true"
})
class SwaggerDocsTests {

    @LocalServerPort
    private int port;

    @Test
    void documentsEveryApiWithSummaryAndHidesInternalPaths() {
        var client = RestClient.create("http://localhost:" + port);
        var docs = new JsonMapper().readTree(client.get().uri("/swagger/outfits/api-docs").retrieve().body(String.class));
        for (String path : new String[] {"/api/outfits/recommend", "/api/outfits/today", "/api/outfits/{requestId}/selection"}) {
            assertThat(docs.path("paths").has(path)).as(path).isTrue();
        }
        docs.path("paths").properties().forEach(p -> p.getValue().properties().forEach(op ->
                assertThat(op.getValue().path("summary").isString()).as(op.getKey() + " " + p.getKey()).isTrue()));
        var today = docs.path("paths").path("/api/outfits/today").path("get");
        assertThat(today.path("security").path(0).propertyNames()).containsExactly("session");
        assertThat(today.path("responses").propertyNames()).containsExactly("200", "401", "503");
        assertThat(docs.path("paths").path("/api/outfits/recommend").path("post").path("security").path(0).propertyNames())
                .containsExactlyInAnyOrder("session", "csrf");
        assertThat(docs.path("paths").has("/api/internal/session/verify")).isFalse();
        assertThat(client.get().uri("/swagger/outfits/swagger-ui/index.html").retrieve().toBodilessEntity().getStatusCode().value()).isEqualTo(200);
    }
}
