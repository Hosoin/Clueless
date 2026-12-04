package com.clueless.closet.service;

import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.web.FilterChainProxy;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

import static com.clueless.closet.service.OotdPostControllerIntegrationTest.POSTS;
import static com.clueless.closet.service.OotdPostControllerIntegrationTest.caption;
import static com.clueless.closet.service.OotdPostControllerIntegrationTest.memberSession;
import static com.clueless.closet.service.OotdPostControllerIntegrationTest.photo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

// Apply backend/db/closet/schema.sql to the disposable loopback ootd_180_test DB as closet_test, then from backend/:
// OOTD_TEMP_POSTGRES_PORT=55432 ./gradlew :closet-service:test --rerun --tests '*OotdPostPostgresIntegrationTest'
@EnabledIfEnvironmentVariable(named = "OOTD_TEMP_POSTGRES_PORT", matches = "[0-9]+")
@SpringBootTest(properties = {
        "spring.datasource.username=closet_test", "spring.datasource.password=", "spring.sql.init.mode=never",
        "spring.datasource.hikari.data-source-properties.sslmode=disable", "spring.datasource.hikari.data-source-properties.sslrootcert=",
        "GOOGLE_CLIENT_ID=", "GOOGLE_CLIENT_SECRET=", "AZURE_STORAGE_CONNECTION_STRING=", "ML_API_URL=", "ML_API_KEY="
})
class OotdPostPostgresIntegrationTest {

    private static final String TEST_DB = "ootd_180_test";
    private static final String CSRF = "X-CSRF-TOKEN";
    private static final OffsetDateTime TIME = OffsetDateTime.parse("2026-12-03T00:00:00.123456Z");

    @Autowired private JdbcTemplate db;
    @Autowired private JsonMapper json;
    @MockitoBean private CommunityPhotoStorage storage;

    private MockMvc mvc;
    private long owner;
    private MockHttpSession member;
    private String csrf;

    @DynamicPropertySource
    static void postgres(DynamicPropertyRegistry registry) {
        int port = Integer.parseInt(System.getenv("OOTD_TEMP_POSTGRES_PORT"));
        registry.add("spring.datasource.url", () -> "jdbc:postgresql://127.0.0.1:" + port + "/" + TEST_DB);
    }

    @BeforeAll
    static void initFixture(@Autowired DataSource dataSource) throws SQLException {
        try (var connection = dataSource.getConnection(); var check = connection.prepareStatement("""
                SELECT current_database() = ? AND inet_server_addr() = inet '127.0.0.1' AND current_user = 'closet_test'
                """)) {
            check.setString(1, TEST_DB);
            try (var result = check.executeQuery()) {
                if (!result.next() || !result.getBoolean(1)) {
                    throw new IllegalStateException("OOTD fixture requires the disposable loopback " + TEST_DB + " database");
                }
            }
            connection.setAutoCommit(false);
            ScriptUtils.executeSqlScript(connection, new ClassPathResource("ootd-post-test-schema.sql"));
            connection.commit();
        }
    }

    @BeforeEach
    void setup(@Autowired WebApplicationContext context, @Autowired FilterChainProxy security) throws Exception {
        mvc = MockMvcBuilders.webAppContextSetup(context).addFilters(security).build();
        owner = user();
        member = memberSession(owner);
        csrf = csrf(member);
    }

    @Test
    void readsHistoricalPostsInBothFriendDirectionsAndRechecksPermissionOnEveryRequest() throws Exception {
        long viewer = user();
        long formerFriend = user();
        long post = post(owner);
        long reverse = post(viewer);
        String url = POSTS + "/" + post;
        String image = url + "/image";
        var friend = memberSession(viewer);
        var former = memberSession(formerFriend);
        db.update("INSERT INTO public.friend_relations(requester_id, recipient_id) VALUES (?, ?)", viewer, owner);
        mvc.perform(get(url).session(friend)).andExpect(status().isNotFound());
        mvc.perform(get(image).session(friend)).andExpect(status().isNotFound());
        mvc.perform(get(POSTS).session(friend)).andExpect(jsonPath("$.posts.length()").value(1));
        verifyNoInteractions(storage);

        db.update("UPDATE public.friend_relations SET status = 'MADE' WHERE requester_id = ? AND recipient_id = ?", viewer, owner);
        db.update("INSERT INTO public.ootd_post_likes(post_id, user_id) VALUES (?, ?), (?, ?)", post, viewer, post, formerFriend);
        db.update("INSERT INTO public.community_comments(post_id, author_id, body, disp_yn) VALUES (?, ?, 'shown', 'Y'), (?, ?, 'hidden', 'N')",
                post, formerFriend, post, viewer);
        mvc.perform(get(POSTS + "/" + reverse).session(member)).andExpect(status().isOk());
        mvc.perform(get(url).session(friend)).andExpect(status().isOk())
                .andExpect(jsonPath("$.authorId").value(Long.toString(owner)))
                .andExpect(jsonPath("$.authorNickName").value("author"))
                .andExpect(jsonPath("$.imageUrl").value(image)).andExpect(jsonPath("$.photoBlob").doesNotExist())
                .andExpect(jsonPath("$.likeCount").value(2)).andExpect(jsonPath("$.commentCount").value(1))
                .andExpect(jsonPath("$.likedByMe").value(true));
        mvc.perform(get(POSTS).session(friend)).andExpect(status().isOk()).andExpect(jsonPath("$.posts.length()").value(2))
                .andExpect(jsonPath("$.posts[1].likeCount").value(2)).andExpect(jsonPath("$.posts[1].commentCount").value(1));
        when(storage.read(owner, key(owner))).thenReturn(new byte[]{9});
        mvc.perform(get(image).session(friend)).andExpect(status().isOk()).andExpect(content().bytes(new byte[]{9}));
        mvc.perform(get(image).session(former)).andExpect(status().isNotFound());
        String friendCsrf = csrf(friend);
        mvc.perform(multipart(HttpMethod.PATCH, url).part(photo()).session(friend).header(CSRF, friendCsrf))
                .andExpect(status().isNotFound());
        mvc.perform(delete(url).session(friend).header(CSRF, friendCsrf)).andExpect(status().isNotFound());
        db.update("DELETE FROM public.friend_relations WHERE requester_id = ? AND recipient_id = ?", viewer, owner);
        mvc.perform(get(POSTS).session(friend)).andExpect(jsonPath("$.posts.length()").value(1));
        mvc.perform(get(url).session(friend)).andExpect(status().isNotFound());
        mvc.perform(get(image).session(friend)).andExpect(status().isNotFound());
        verify(storage).read(owner, key(owner));
        verify(storage, never()).upload(eq(viewer), any());
        mvc.perform(get(url).session(member)).andExpect(jsonPath("$.likeCount").value(2))
                .andExpect(jsonPath("$.commentCount").value(1)).andExpect(jsonPath("$.likedByMe").value(false));
    }

    @Test
    void likeAndUnlikeAreIdempotentAndReadsCountOnlyTheTargetPost() throws Exception {
        long otherPost = post(owner);
        long target = post(owner);
        String detail = POSTS + "/" + target;
        String like = detail + "/like";
        var before = row(target);
        for (int attempt = 0; attempt < 2; attempt++) {
            mvc.perform(put(like).session(member).header(CSRF, csrf)).andExpect(status().isNoContent())
                    .andExpect(header().string("Cache-Control", "no-store")).andExpect(content().string(""));
        }
        mvc.perform(get(detail).session(member)).andExpect(status().isOk())
                .andExpect(jsonPath("$.likeCount").value(1)).andExpect(jsonPath("$.likedByMe").value(true))
                .andExpect(jsonPath("$.likes").doesNotExist());
        mvc.perform(get(POSTS).session(member)).andExpect(status().isOk())
                .andExpect(jsonPath("$.posts[0].postId").value(Long.toString(target)))
                .andExpect(jsonPath("$.posts[0].likeCount").value(1)).andExpect(jsonPath("$.posts[0].likedByMe").value(true))
                .andExpect(jsonPath("$.posts[1].postId").value(Long.toString(otherPost)))
                .andExpect(jsonPath("$.posts[1].likeCount").value(0)).andExpect(jsonPath("$.posts[1].likedByMe").value(false));
        for (int attempt = 0; attempt < 2; attempt++) {
            mvc.perform(delete(like).session(member).header(CSRF, csrf)).andExpect(status().isNoContent())
                    .andExpect(header().string("Cache-Control", "no-store")).andExpect(content().string(""));
        }
        mvc.perform(get(detail).session(member)).andExpect(status().isOk())
                .andExpect(jsonPath("$.likeCount").value(0)).andExpect(jsonPath("$.likedByMe").value(false));
        mvc.perform(get(POSTS).session(member)).andExpect(status().isOk())
                .andExpect(jsonPath("$.posts[0].likeCount").value(0)).andExpect(jsonPath("$.posts[0].likedByMe").value(false));
        assertThat(row(target)).isEqualTo(before);
        verifyNoInteractions(storage);
    }

    @Test
    void likesRequireAnAcceptedFriendshipInEitherDirectionAndSurviveRevocation() throws Exception {
        long friendId = user();
        var friend = memberSession(friendId);
        String friendCsrf = csrf(friend);
        long target = post(owner);
        String detail = POSTS + "/" + target;
        String like = detail + "/like";
        String reverse = POSTS + "/" + post(friendId) + "/like";
        for (var method : List.of(HttpMethod.PUT, HttpMethod.DELETE)) {
            mvc.perform(request(method, like).session(friend).header(CSRF, friendCsrf)).andExpect(status().isNotFound());
            mvc.perform(request(method, POSTS + "/" + Long.MAX_VALUE + "/like").session(member).header(CSRF, csrf))
                    .andExpect(status().isNotFound());
        }
        db.update("INSERT INTO public.friend_relations(requester_id, recipient_id) VALUES (?, ?)", friendId, owner);
        for (var method : List.of(HttpMethod.PUT, HttpMethod.DELETE)) {
            mvc.perform(request(method, like).session(friend).header(CSRF, friendCsrf)).andExpect(status().isNotFound());
        }
        db.update("UPDATE public.friend_relations SET status = 'MADE' WHERE requester_id = ? AND recipient_id = ?", friendId, owner);
        mvc.perform(put(like).session(friend).header(CSRF, friendCsrf)).andExpect(status().isNoContent());
        mvc.perform(put(reverse).session(member).header(CSRF, csrf)).andExpect(status().isNoContent());
        mvc.perform(delete(reverse).session(member).header(CSRF, csrf)).andExpect(status().isNoContent());
        mvc.perform(delete(like).session(member).header(CSRF, csrf)).andExpect(status().isNoContent());
        mvc.perform(get(detail).session(friend)).andExpect(jsonPath("$.likeCount").value(1))
                .andExpect(jsonPath("$.likedByMe").value(true));
        mvc.perform(get(detail).session(member)).andExpect(jsonPath("$.likeCount").value(1))
                .andExpect(jsonPath("$.likedByMe").value(false));

        db.update("UPDATE public.friend_relations SET status = 'REJECT' WHERE requester_id = ? AND recipient_id = ?", friendId, owner);
        for (var method : List.of(HttpMethod.PUT, HttpMethod.DELETE)) {
            mvc.perform(request(method, like).session(friend).header(CSRF, friendCsrf)).andExpect(status().isNotFound());
        }
        db.update("DELETE FROM public.friend_relations WHERE requester_id = ? AND recipient_id = ?", friendId, owner);
        for (var method : List.of(HttpMethod.PUT, HttpMethod.DELETE)) {
            mvc.perform(request(method, like).session(friend).header(CSRF, friendCsrf)).andExpect(status().isNotFound());
        }
        mvc.perform(get(detail).session(member)).andExpect(jsonPath("$.likeCount").value(1))
                .andExpect(jsonPath("$.likedByMe").value(false));
        mvc.perform(get(POSTS).session(member)).andExpect(jsonPath("$.posts[0].likeCount").value(1));
        mvc.perform(delete(detail).session(member).header(CSRF, csrf)).andExpect(status().isNoContent());
        for (var method : List.of(HttpMethod.PUT, HttpMethod.DELETE)) {
            mvc.perform(request(method, like).session(member).header(CSRF, csrf)).andExpect(status().isNotFound());
        }
        assertThat(likeCount(target)).isEqualTo(1);
    }

    @Test
    void concurrentPutsSucceedAndLeaveOneLike() throws Exception {
        long target = post(owner);
        String like = POSTS + "/" + target + "/like";
        var second = memberSession(owner);
        String secondCsrf = csrf(second);
        var start = new CyclicBarrier(2);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(() -> {
                start.await(5, TimeUnit.SECONDS);
                return mvc.perform(put(like).session(member).header(CSRF, csrf)).andReturn().getResponse().getStatus();
            });
            var next = executor.submit(() -> {
                start.await(5, TimeUnit.SECONDS);
                return mvc.perform(put(like).session(second).header(CSRF, secondCsrf)).andReturn().getResponse().getStatus();
            });
            assertThat(first.get(10, TimeUnit.SECONDS)).isEqualTo(204);
            assertThat(next.get(10, TimeUnit.SECONDS)).isEqualTo(204);
        }
        assertThat(likeCount(target)).isEqualTo(1);
    }

    @Test
    void cursorUsesTimestampAndIdAndDoesNotNeedItsBoundaryRow() throws Exception {
        long oldest = post(owner);
        db.update("UPDATE public.ootd_posts SET created_at = ? WHERE post_id = ?", TIME.minusDays(1), oldest);
        long tie = post(owner);
        long boundary = post(owner);
        long newest = 0;
        for (int i = 0; i < 19; i++) {
            newest = post(owner);
        }
        String first = mvc.perform(get(POSTS).session(member)).andExpect(status().isOk())
                .andExpect(jsonPath("$.posts.length()").value(20))
                .andExpect(jsonPath("$.posts[0].postId").value(Long.toString(newest)))
                .andExpect(jsonPath("$.posts[19].postId").value(Long.toString(boundary)))
                .andReturn().getResponse().getContentAsString();
        String cursor = json.readTree(first).get("nextCursor").stringValue();
        db.update("UPDATE public.ootd_posts SET disp_yn = 'N' WHERE post_id = ?", boundary);
        post(owner);
        mvc.perform(get(POSTS).session(member).param("cursor", cursor)).andExpect(status().isOk())
                .andExpect(jsonPath("$.posts.length()").value(2))
                .andExpect(jsonPath("$.posts[0].postId").value(Long.toString(tie)))
                .andExpect(jsonPath("$.posts[1].postId").value(Long.toString(oldest)))
                .andExpect(jsonPath("$.nextCursor").isEmpty());
        verifyNoInteractions(storage);
    }

    @Test
    void rollsBackRejectedWritesAndOnlyDiscardsNewUnreferencedPhotos() throws Exception {
        String first = key(owner);
        String candidate = owner + "/ootd/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.png";
        when(storage.upload(eq(owner), any())).thenThrow(new ResponseStatusException(HttpStatus.BAD_GATEWAY))
                .thenReturn(" ").thenReturn(first).thenThrow(new ResponseStatusException(HttpStatus.BAD_GATEWAY))
                .thenReturn(" ").thenReturn(candidate);
        mvc.perform(multipart(POSTS).part(caption("network failure"), photo()).session(member).header(CSRF, csrf))
                .andExpect(status().isBadGateway());
        assertThat(rowCount()).isZero();

        // Force a database rejection for a synthetic upload that returned an invalid key.
        mvc.perform(multipart(POSTS).part(caption("reject insert"), photo()).session(member).header(CSRF, csrf))
                .andExpect(status().isServiceUnavailable());
        assertThat(rowCount()).isZero();
        String body = mvc.perform(multipart(POSTS).part(caption("old caption"), photo()).session(member).header(CSRF, csrf))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        long post = Long.parseLong(json.readTree(body).get("postId").stringValue());
        String url = POSTS + "/" + post;
        when(storage.read(owner, first)).thenReturn(new byte[]{1});
        var original = row(post);
        mvc.perform(multipart(HttpMethod.PATCH, url).part(caption("do not save"), photo()).session(member).header(CSRF, csrf))
                .andExpect(status().isBadGateway());
        assertThat(row(post)).isEqualTo(original);
        mvc.perform(multipart(HttpMethod.PATCH, url).part(caption("rolled back"), photo()).session(member).header(CSRF, csrf))
                .andExpect(status().isServiceUnavailable());
        assertThat(row(post)).isEqualTo(original);
        verify(storage, times(2)).discard(" ");
        mvc.perform(get(url + "/image").session(member)).andExpect(status().isOk()).andExpect(content().bytes(new byte[]{1}));
        mvc.perform(multipart(HttpMethod.PATCH, url).part(photo()).session(member).header(CSRF, csrf)).andExpect(status().isNoContent());
        assertThat(row(post)).containsEntry("photo_blob", candidate).containsEntry("caption", "old caption");
        assertThat(updated(post)).isAfter((Timestamp) original.get("updated_at"));
        mvc.perform(multipart(HttpMethod.PATCH, url).part(caption("new caption")).session(member).header(CSRF, csrf))
                .andExpect(status().isNoContent());
        assertThat(row(post)).containsEntry("photo_blob", candidate).containsEntry("caption", "new caption");
        var beforeDelete = updated(post);
        mvc.perform(delete(url).session(member).header(CSRF, csrf)).andExpect(status().isNoContent());
        assertThat(row(post)).containsEntry("disp_yn", "N").containsEntry("photo_blob", candidate);
        assertThat(updated(post)).isAfter(beforeDelete);
        mvc.perform(get(url).session(member)).andExpect(status().isNotFound());
        mvc.perform(get(url + "/image").session(member)).andExpect(status().isNotFound());
        mvc.perform(delete(url).session(member).header(CSRF, csrf)).andExpect(status().isNotFound());
        mvc.perform(multipart(HttpMethod.PATCH, url).part(caption("hidden")).session(member).header(CSRF, csrf))
                .andExpect(status().isNotFound());
        verify(storage, never()).discard(first);
        verify(storage, never()).discard(candidate);
    }

    private Timestamp updated(long post) {
        return db.queryForObject("SELECT updated_at FROM public.ootd_posts WHERE post_id = ?", Timestamp.class, post);
    }

    private Map<String, Object> row(long post) {
        return db.queryForMap("SELECT * FROM public.ootd_posts WHERE post_id = ?", post);
    }

    private int likeCount(long post) {
        return db.queryForObject("SELECT count(*) FROM public.ootd_post_likes WHERE post_id = ?", Integer.class, post);
    }

    private int rowCount() {
        return db.queryForObject("SELECT count(*) FROM public.ootd_posts WHERE author_id = ?", Integer.class, owner);
    }

    private String csrf(MockHttpSession session) throws Exception {
        return mvc.perform(get("/api/auth/me").session(session)).andExpect(status().isOk())
                .andReturn().getResponse().getHeader(CSRF);
    }

    private long user() {
        return db.queryForObject("INSERT INTO public.user_info(auth_provider, provider_user_id, nick_name) VALUES ('test', ?, 'author') RETURNING id",
                Long.class, UUID.randomUUID().toString());
    }

    private long post(long author) {
        return db.queryForObject("INSERT INTO public.ootd_posts(author_id, photo_blob, caption, created_at) VALUES (?, ?, 'seed', ?) RETURNING post_id",
                Long.class, author, key(author), TIME);
    }

    private static String key(long author) {
        return author + "/ootd/aaaaaaaa-bbbb-4ccc-8ddd-111111111111.png";
    }
}
