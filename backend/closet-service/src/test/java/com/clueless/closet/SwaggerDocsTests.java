package com.clueless.closet;

import java.util.List;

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
        var stream = paths.path("/api/notifications/stream").path("get");
        assertThat(stream.at("/responses/200/content").has("text/event-stream")).isTrue();
        assertThat(stream.path("responses").has("401")).isTrue();
        assertThat(stream.path("responses").has("503")).isTrue();
        for (String[] route : new String[][] {{"/api/friends/lookup", "post"}, {"/api/friend-requests", "post"},
                {"/api/friend-requests/{relationId}", "patch"}, {"/api/friend-requests/{relationId}", "delete"},
                {"/api/friends/{friendId}", "delete"}}) {
            assertThat(paths.path(route[0]).path(route[1]).path("security").get(0).has("csrf")).isTrue();
        }
        assertThat(paths.path("/api/friend-requests").path("get").path("parameters").get(0).path("required").asBoolean()).isTrue();
        assertThat(paths.path("/api/friends").has("get")).isTrue();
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
        var feed = paths.path("/api/community/posts");
        var post = paths.path("/api/community/posts/{postId}");
        assertThat(feed.path("get").path("parameters").path(0).path("name").stringValue()).isEqualTo("cursor");
        assertThat(post.has("get")).isTrue();
        assertThat(paths.path("/api/community/posts/{postId}/image").path("get").path("responses")
                .path("200").path("content").has("image/*")).isTrue();
        var create = feed.path("post");
        var update = post.path("patch");
        for (var write : List.of(create, update, post.path("delete"))) {
            assertThat(write.path("security").path(0).has("csrf")).isTrue();
        }
        assertThat(create.path("responses").has("201")).isTrue();
        var createForm = create.path("requestBody").path("content").path("multipart/form-data").path("schema");
        assertThat(createForm.path("properties").path("photo").path("format").stringValue()).isEqualTo("binary");
        assertThat(createForm.path("required").size()).isEqualTo(2);
        var updateForm = update.path("requestBody").path("content").path("multipart/form-data").path("schema");
        assertThat(updateForm.path("minProperties").intValue()).isEqualTo(1);
        assertThat(updateForm.has("required")).isFalse();
        var like = paths.path("/api/community/posts/{postId}/like");
        for (var method : List.of("put", "delete")) {
            var write = like.path(method);
            assertThat(write.has("requestBody")).isFalse();
            assertThat(write.path("security").path(0).has("csrf")).isTrue();
            assertThat(write.path("parameters").size()).isEqualTo(1);
            assertThat(write.path("parameters").path(0).path("name").stringValue()).isEqualTo("postId");
            assertThat(write.path("responses").propertyNames()).containsExactlyInAnyOrder("204", "400", "401", "403", "404", "503");
            assertThat(write.path("responses").path("204").has("content")).isFalse();
        }
        var postComments = paths.path("/api/community/posts/{postId}/comments");
        var comment = paths.path("/api/community/comments/{commentId}");
        var list = postComments.path("get");
        assertThat(list.path("parameters").findValuesAsString("name")).containsExactlyInAnyOrder("postId", "cursor");
        assertThat(list.has("security")).isFalse();
        assertThat(list.path("responses").propertyNames()).containsExactlyInAnyOrder("200", "400", "401", "404", "503");
        var page = list.path("responses").path("200").path("content").path("application/json").path("example");
        assertThat(page.path("comments").path(0).propertyNames()).containsExactlyInAnyOrder(
                "commentId", "authorId", "authorNickName", "body", "createdAt", "updatedAt", "canEdit", "canDelete");
        assertThat(page.path("nextCursor").isNull()).isTrue();
        for (var write : List.of(postComments.path("post"), comment.path("patch"), comment.path("delete"))) {
            assertThat(write.path("security").path(0).has("csrf")).isTrue();
            assertThat(write.path("parameters").size()).isEqualTo(1);
            assertThat(write.path("responses").propertyNames()).contains("400", "401", "403", "404", "503");
        }
        for (var write : List.of(postComments.path("post"), comment.path("patch"))) {
            var body = write.path("requestBody").path("content").path("application/json").path("schema");
            assertThat(body.path("required").path(0).stringValue()).isEqualTo("body");
            assertThat(body.path("properties").path("body").path("maxLength").intValue()).isEqualTo(100);
            assertThat(body.path("additionalProperties").booleanValue()).isFalse();
            assertThat(write.path("responses").has("415")).isTrue();
        }
        assertThat(postComments.path("post").path("responses").path("201").path("content").path("application/json")
                .path("example").path("commentId").isString()).isTrue();
        for (var write : List.of(comment.path("patch"), comment.path("delete"))) {
            assertThat(write.path("responses").path("204").isObject()).isTrue();
            assertThat(write.path("responses").path("204").has("content")).isFalse();
        }
        assertThat(comment.path("delete").has("requestBody")).isFalse();
        assertThat(paths.has("/api/internal/session/verify")).isFalse();
        assertThat(client.get().uri("/swagger/closet/swagger-ui/index.html").retrieve().toBodilessEntity().getStatusCode().value()).isEqualTo(200);
    }
}
