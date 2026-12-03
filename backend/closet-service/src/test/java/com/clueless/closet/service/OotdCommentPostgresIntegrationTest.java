package com.clueless.closet.service;

import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.web.FilterChainProxy;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import static com.clueless.closet.service.OotdPostControllerIntegrationTest.POSTS;
import static com.clueless.closet.service.OotdPostControllerIntegrationTest.memberSession;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@EnabledIfEnvironmentVariable(named = "OOTD_TEMP_POSTGRES_PORT", matches = "[0-9]+")
@SpringBootTest(properties = {
        "spring.datasource.username=closet_test", "spring.datasource.password=", "spring.sql.init.mode=never",
        "spring.datasource.hikari.data-source-properties.sslmode=disable", "spring.datasource.hikari.data-source-properties.sslrootcert=",
        "GOOGLE_CLIENT_ID=", "GOOGLE_CLIENT_SECRET=", "AZURE_STORAGE_CONNECTION_STRING=", "ML_API_URL=", "ML_API_KEY="
})
class OotdCommentPostgresIntegrationTest {

    private static final String COMMENTS = "/api/community/comments/";
    private static final String CSRF = "X-CSRF-TOKEN";
    private static final OffsetDateTime TIME = OffsetDateTime.parse("2026-12-03T00:00:00.123456Z");

    @Autowired private JdbcTemplate db;
    @Autowired private JsonMapper json;
    @Autowired private DataSource dataSource;
    @MockitoBean private CommunityPhotoStorage storage;

    private MockMvc mvc;
    private Member owner;
    private long postId;
    private String detail;
    private String comments;

    @DynamicPropertySource
    static void postgres(DynamicPropertyRegistry registry) {
        OotdPostPostgresIntegrationTest.postgres(registry);
    }

    @BeforeAll
    static void initFixture(@Autowired DataSource dataSource) throws SQLException {
        OotdPostPostgresIntegrationTest.initFixture(dataSource);
    }

    @BeforeEach
    void setup(@Autowired WebApplicationContext context, @Autowired FilterChainProxy security) throws Exception {
        mvc = MockMvcBuilders.webAppContextSetup(context).addFilters(security).build();
        owner = member("owner");
        postId = postFor(owner);
        detail = POSTS + "/" + postId;
        comments = detail + "/comments";
    }

    @Test
    void ownerCreatesMultipleCommentsThenEditsAndSoftDeletesWithoutChangingLikes() throws Exception {
        var before = page(owner);
        assertThat(before.path("comments").size()).isZero();
        assertThat(before.path("nextCursor").isNull()).isTrue();
        noContent(write(put(detail + "/like"), owner));
        assertCount(0, 1);
        String first = create(owner, comments, "  예뻐요 😀  ");
        String second = create(owner, comments, "또 쓰기");
        assertThat(second).isNotEqualTo(first);
        var items = page(owner).path("comments");
        assertThat(items.size()).isEqualTo(2);
        var item = items.get(0);
        assertThat(item.path("commentId").stringValue()).isEqualTo(first);
        assertThat(item.path("authorId").stringValue()).isEqualTo(Long.toString(owner.id()));
        assertThat(item.path("authorNickName").stringValue()).isEqualTo("owner");
        assertThat(item.path("body").stringValue()).isEqualTo("  예뻐요 😀  ");
        assertThat(item.path("canEdit").booleanValue()).isTrue();
        assertThat(item.path("canDelete").booleanValue()).isTrue();
        var created = Instant.parse(item.path("createdAt").stringValue());
        assertThat(Instant.parse(item.path("updatedAt").stringValue())).isEqualTo(created);
        assertThat(item.path("createdAt").stringValue()).endsWith("Z");
        assertCount(2, 1);

        noContent(write(json(patch(COMMENTS + first), body("수정")), owner));
        var edited = page(owner).path("comments").get(0);
        var updated = Instant.parse(edited.path("updatedAt").stringValue());
        assertThat(updated).isAfter(created);
        assertThat(edited.path("createdAt").stringValue()).isEqualTo(item.path("createdAt").stringValue());
        assertThat(edited.path("body").stringValue()).isEqualTo("수정");
        assertCount(2, 1);
        noContent(write(delete(COMMENTS + first), owner));
        assertThat(row(first)).containsEntry("disp_yn", "N").containsEntry("body", "수정");
        assertThat(((java.sql.Timestamp) row(first).get("updated_at")).toInstant()).isAfter(updated);
        assertThat(page(owner).path("comments").findValuesAsString("commentId")).containsExactly(second);
        assertCount(1, 1);
        var hidden = row(first);
        assertCommentUnavailable(owner, first);
        assertCommentUnavailable(owner, Long.toString(Long.MAX_VALUE));
        assertThat(row(first)).isEqualTo(hidden);
        noContent(write(delete(detail + "/like"), owner));
        assertCount(1, 0);
    }

    @Test
    void strictJsonBodyEnforcesUnicodeCodePointsAndInvalidWritesPreserveState() throws Exception {
        String boundary = "😀".repeat(100);
        String id = create(owner, comments, boundary);
        assertThat(page(owner).path("comments").get(0).path("body").stringValue()).isEqualTo(boundary);
        String endpoint = COMMENTS + id;
        noContent(write(json(patch(endpoint), body("한" + "😀".repeat(99))), owner));
        var before = row(id);
        write(json(post(comments), body("\u0085")), owner).andExpect(status().isBadRequest());
        assertCount(1, 0);
        write(json(patch(endpoint), body("\u0085")), owner).andExpect(status().isBadRequest());
        assertThat(row(id)).isEqualTo(before);
        for (String bad : List.of("", "{", "[]", "null", "{}", "{\"body\":null}", "{\"body\":123}", "{\"body\":true}",
                "{\"body\":{}}", "{\"body\":[]}", body(""), body(" \t\r\n\u00a0\u3000"), body("\0no"), body(boundary + "😀"),
                "{\"body\":\"\\uD800\"}", "{\"body\":\"ok\",\"body\":\"again\"}", body("ok") + "{}",
                "{\"body\":\"ok\",\"postId\":\"1\",\"authorId\":\"1\"}",
                "{\"body\":\"ok\",\"commentId\":\"1\",\"canEdit\":true,\"canDelete\":true}")) {
            write(json(post(comments), bad), owner).andExpect(status().isBadRequest());
            write(json(patch(endpoint), bad), owner).andExpect(status().isBadRequest());
        }
        byte[] malformedUtf8 = body("!").getBytes(StandardCharsets.UTF_8);
        malformedUtf8[malformedUtf8.length - 3] = (byte) 0xc3;
        write(post(comments).contentType(MediaType.APPLICATION_JSON).content(malformedUtf8), owner).andExpect(status().isBadRequest());
        write(patch(endpoint).contentType(MediaType.APPLICATION_JSON).content(malformedUtf8), owner).andExpect(status().isBadRequest());
        write(post(comments).contentType(MediaType.TEXT_PLAIN).content("ok"), owner).andExpect(status().isUnsupportedMediaType());
        assertThat(row(id)).isEqualTo(before);
        assertCount(1, 0);
    }

    @Test
    void sessionRequiredForReadsAndEveryMutationNeedsCsrf() throws Exception {
        String id = create(owner, comments, "original");
        var before = row(id);
        mvc.perform(get(comments)).andExpect(status().isUnauthorized());
        for (var method : List.of(HttpMethod.POST, HttpMethod.PATCH, HttpMethod.DELETE)) {
            String url = method == HttpMethod.POST ? comments : COMMENTS + id;
            mvc.perform(json(request(method, url), body("no session"))).andExpect(status().isUnauthorized());
            mvc.perform(json(request(method, url), body("no session")).header(CSRF, owner.token()))
                    .andExpect(status().isUnauthorized());
            mvc.perform(json(request(method, url), body("no token")).session(owner.session())).andExpect(status().isForbidden());
            mvc.perform(json(request(method, url), body("wrong token")).session(owner.session()).header(CSRF, "wrong"))
                    .andExpect(status().isForbidden());
        }
        assertThat(row(id)).isEqualTo(before);
        assertCount(1, 0);
    }

    @Test
    void friendshipAndPostVisibilityAreRecheckedAndOwnersCanModerateFormerFriends() throws Exception {
        var friend = member("friend");
        var otherFriend = member("other friend");
        var stranger = member("stranger");
        assertPostUnavailable(friend, comments);
        relate(friend, owner, "SEND");
        assertPostUnavailable(friend, comments);
        db.update("UPDATE public.friend_relations SET status = 'MADE' WHERE requester_id = ? AND recipient_id = ?", friend.id(), owner.id());
        relate(owner, otherFriend, "MADE");
        String reverse = POSTS + "/" + postFor(friend) + "/comments";
        assertThat(create(owner, reverse, "other direction")).isNotBlank();
        assertThat(create(otherFriend, comments, "other friend")).isNotBlank();
        String first = create(friend, comments, "friend comment");
        String selfDeleted = create(friend, comments, "author can delete");
        noContent(write(delete(COMMENTS + selfDeleted), friend));
        noContent(write(json(patch(COMMENTS + first), body("friend edit")), friend));
        assertThat(page(friend).path("comments").get(1).path("canEdit").booleanValue()).isTrue();
        assertThat(page(friend).path("comments").get(1).path("canDelete").booleanValue()).isTrue();
        var otherView = page(otherFriend).path("comments").get(1);
        assertThat(otherView.path("canEdit").booleanValue()).isFalse();
        assertThat(otherView.path("canDelete").booleanValue()).isFalse();
        var ownerView = page(owner).path("comments").get(1);
        assertThat(ownerView.path("canEdit").booleanValue()).isFalse();
        assertThat(ownerView.path("canDelete").booleanValue()).isTrue();
        var before = row(first);
        assertPostUnavailable(stranger, comments);
        assertCommentUnavailable(stranger, first);
        assertCommentUnavailable(otherFriend, first);
        write(json(patch(COMMENTS + first), body("must not replace")), owner).andExpect(status().isNotFound());
        assertThat(row(first)).isEqualTo(before);

        db.update("DELETE FROM public.friend_relations WHERE requester_id = ? AND recipient_id = ?", friend.id(), owner.id());
        assertPostUnavailable(friend, comments);
        assertCommentUnavailable(friend, first);
        assertThat(row(first)).isEqualTo(before);
        assertThat(page(otherFriend).path("comments").get(1).path("body").stringValue()).isEqualTo("friend edit");
        assertCount(2, 0);
        noContent(write(delete(COMMENTS + first), owner));
        assertThat(row(first)).containsEntry("disp_yn", "N");
        assertCount(1, 0);

        String last = create(owner, comments, "hidden parent");
        var retained = row(last);
        noContent(write(delete(detail), owner));
        assertPostUnavailable(owner, comments);
        assertPostUnavailable(otherFriend, comments);
        assertCommentUnavailable(owner, last);
        assertThat(row(last)).isEqualTo(retained);
        assertPostUnavailable(owner, POSTS + "/" + Long.MAX_VALUE + "/comments");
    }

    @Test
    void proposalCommentCannotBeListedCountedOrMutatedAsAnOotdComment() throws Exception {
        var friend = member("friend");
        relate(owner, friend, "MADE");
        var request = db.queryForObject("""
                INSERT INTO public.outfit_requests(requester_id, title, target_date)
                VALUES (?, 'test', DATE '2026-12-03') RETURNING request_id
                """, Long.class, owner.id());
        db.update("INSERT INTO public.outfit_proposals(proposal_id, request_id, recipient_id) OVERRIDING SYSTEM VALUE VALUES (?, ?, ?)",
                postId, request, friend.id());
        String id = Long.toString(db.queryForObject("""
                INSERT INTO public.community_comments(proposal_id, author_id, body) VALUES (?, ?, 'proposal') RETURNING comment_id
                """, Long.class, postId, owner.id()));
        var before = row(id);
        assertCommentUnavailable(owner, id);
        assertCommentUnavailable(friend, id);
        assertThat(row(id)).isEqualTo(before);
        assertThat(page(owner).path("comments").size()).isZero();
        assertCount(0, 0);
    }

    @Test
    void oldestFirstCursorUsesTimestampsThenIdsEvenAfterBoundaryDeletion() throws Exception {
        List<String> ties = new ArrayList<>();
        for (int i = 0; i < 21; i++) {
            ties.add(seed(TIME));
        }
        String earliest = seed(TIME.minusNanos(1_000));
        String latest = seed(TIME.plusNanos(1_000));
        db.update("UPDATE public.community_comments SET disp_yn = 'N' WHERE comment_id = ?", Long.parseLong(ties.get(5)));
        ties.remove(5);
        var first = page(owner);
        var expected = new ArrayList<String>();
        expected.add(earliest);
        expected.addAll(ties.subList(0, 19));
        assertThat(first.path("comments").findValuesAsString("commentId")).containsExactlyElementsOf(expected);
        String cursor = first.path("nextCursor").stringValue();
        assertThat(cursor).isNotBlank();
        noContent(write(delete(COMMENTS + ties.get(18)), owner));
        var next = read(mvc.perform(get(comments).session(owner.session()).param("cursor", cursor)).andExpect(status().isOk()).andReturn());
        assertThat(next.path("comments").findValuesAsString("commentId")).containsExactly(ties.getLast(), latest);
        assertThat(next.path("nextCursor").isNull()).isTrue();
        for (String invalid : List.of("", "!!", "x".repeat(81), cursor + "=", cursor("not-an-instant|1"), cursor(TIME.toInstant() + "|0"))) {
            mvc.perform(get(comments).session(owner.session()).param("cursor", invalid)).andExpect(status().isBadRequest());
        }
        mvc.perform(get(comments).session(owner.session()).param("cursor", cursor, cursor)).andExpect(status().isBadRequest());
        mvc.perform(get(POSTS + "/9223372036854775808/comments").session(owner.session())).andExpect(status().isBadRequest());
        write(delete(COMMENTS + "bad-id"), owner).andExpect(status().isBadRequest());
        assertCount(21, 0);
    }

    @ParameterizedTest
    @ValueSource(strings = {"POST:post", "PATCH:post", "DELETE:post", "POST:friend", "PATCH:friend", "DELETE:friend"})
    void aConcurrentPostDeletionOrFriendRevocationWinsBeforeAWaitingCommentWrite(String target) throws Exception {
        String[] values = target.split(":");
        var method = HttpMethod.valueOf(values[0]);
        boolean hidePost = values[1].equals("post");
        var friend = member("friend");
        relate(owner, friend, "MADE");
        String id = create(friend, comments, "before lock");
        var original = row(id);
        try (var writer = dataSource.getConnection(); var executor = Executors.newSingleThreadExecutor()) {
            writer.setAutoCommit(false);
            int blocker;
            try (var statement = writer.createStatement(); var result = statement.executeQuery("SELECT pg_backend_pid()")) {
                result.next();
                blocker = result.getInt(1);
            }
            var lockSql = hidePost ? "UPDATE public.ootd_posts SET disp_yn = 'N' WHERE post_id = ?"
                    : "DELETE FROM public.friend_relations WHERE requester_id = ? AND recipient_id = ?";
            try (var change = writer.prepareStatement(lockSql)) {
                change.setLong(1, hidePost ? postId : owner.id());
                if (!hidePost) {
                    change.setLong(2, friend.id());
                }
                assertThat(change.executeUpdate()).isEqualTo(1);
            }
            var attempt = executor.submit(() -> write(json(request(method, method == HttpMethod.POST ? comments : COMMENTS + id), body("not saved")), friend)
                    .andReturn().getResponse().getStatus());
            try {
                long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
                while (!waitsFor(blocker) && !attempt.isDone() && System.nanoTime() < deadline) {
                    Thread.sleep(20);
                }
                assertThat(waitsFor(blocker)).as("comment statement waits on the uncommitted visibility change").isTrue();
                writer.commit();
                assertThat(attempt.get(5, TimeUnit.SECONDS)).isEqualTo(404);
            } finally {
                writer.rollback();
            }
        }
        assertThat(row(id)).isEqualTo(original);
        assertThat(db.queryForObject("SELECT count(*) FROM public.community_comments WHERE post_id = ?", Integer.class, postId)).isEqualTo(1);
    }

    private boolean waitsFor(int blocker) {
        return db.queryForObject("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE ? = ANY(pg_blocking_pids(pid)))", Boolean.class, blocker);
    }

    private void assertCount(int commentsCount, int likeCount) throws Exception {
        mvc.perform(get(detail).session(owner.session())).andExpect(status().isOk())
                .andExpect(jsonPath("$.commentCount").value(commentsCount)).andExpect(jsonPath("$.likeCount").value(likeCount));
        var feed = read(mvc.perform(get(POSTS).session(owner.session())).andExpect(status().isOk()).andReturn());
        var post = feed.path("posts").valueStream()
                .filter(item -> Long.toString(postId).equals(item.path("postId").stringValue())).findFirst().orElseThrow();
        assertThat(post.path("commentCount").intValue()).isEqualTo(commentsCount);
        assertThat(post.path("likeCount").intValue()).isEqualTo(likeCount);
    }

    private JsonNode page(Member member) throws Exception {
        return read(mvc.perform(get(comments).session(member.session())).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store")).andReturn());
    }

    private String create(Member member, String url, String text) throws Exception {
        var response = read(write(json(post(url), body(text)), member).andExpect(status().isCreated())
                .andExpect(header().string("Cache-Control", "no-store")).andReturn());
        assertThat(response.propertyNames()).containsExactly("commentId");
        assertThat(response.path("commentId").isString()).isTrue();
        return response.path("commentId").stringValue();
    }

    private void assertPostUnavailable(Member viewer, String url) throws Exception {
        mvc.perform(get(url).session(viewer.session())).andExpect(status().isNotFound());
        write(json(post(url), body("not saved")), viewer).andExpect(status().isNotFound());
    }

    private void assertCommentUnavailable(Member viewer, String id) throws Exception {
        write(json(patch(COMMENTS + id), body("not saved")), viewer).andExpect(status().isNotFound())
                .andExpect(header().string("Cache-Control", containsString("no-store")));
        write(delete(COMMENTS + id), viewer).andExpect(status().isNotFound());
    }

    private static void noContent(ResultActions actions) throws Exception {
        actions.andExpect(status().isNoContent()).andExpect(header().string("Cache-Control", "no-store")).andExpect(content().string(""));
    }

    private JsonNode read(MvcResult result) throws Exception {
        return json.readTree(result.getResponse().getContentAsByteArray());
    }

    private ResultActions write(MockHttpServletRequestBuilder request, Member member) throws Exception {
        return mvc.perform(request.session(member.session()).header(CSRF, member.token()));
    }

    private static MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, String text) {
        return request.contentType(MediaType.APPLICATION_JSON).content(text);
    }

    private String body(String text) {
        return json.writeValueAsString(Map.of("body", text));
    }

    private static String cursor(String text) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(text.getBytes(StandardCharsets.US_ASCII));
    }

    private Member member(String nickname) throws Exception {
        long id = db.queryForObject("INSERT INTO public.user_info(auth_provider, provider_user_id, nick_name) VALUES ('test', ?, ?) RETURNING id",
                Long.class, UUID.randomUUID().toString(), nickname);
        var session = memberSession(id);
        String token = mvc.perform(get("/api/auth/me").session(session)).andExpect(status().isOk())
                .andReturn().getResponse().getHeader(CSRF);
        return new Member(id, session, token);
    }

    private long postFor(Member member) {
        return db.queryForObject("INSERT INTO public.ootd_posts(author_id, photo_blob, caption) VALUES (?, 'fixture', 'test') RETURNING post_id",
                Long.class, member.id());
    }

    private void relate(Member requester, Member recipient, String status) {
        db.update("INSERT INTO public.friend_relations(requester_id, recipient_id, status) VALUES (?, ?, ?)", requester.id(), recipient.id(), status);
    }

    private String seed(OffsetDateTime time) {
        return Long.toString(db.queryForObject("""
                INSERT INTO public.community_comments(post_id, author_id, body, created_at) VALUES (?, ?, 'seed', ?) RETURNING comment_id
                """, Long.class, postId, owner.id(), time));
    }

    private Map<String, Object> row(String id) {
        return db.queryForMap("SELECT * FROM public.community_comments WHERE comment_id = ?", Long.parseLong(id));
    }

    private record Member(long id, MockHttpSession session, String token) { }
}
