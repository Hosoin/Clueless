package com.clueless.closet.service;

import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;

import com.clueless.closet.repository.ProposalCommentRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.web.FilterChainProxy;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import static com.clueless.closet.service.OotdPostControllerIntegrationTest.memberSession;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.Mockito.doAnswer;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

// Load db/closet/schema.sql in a disposable loopback proposal_comment_181_test DB owned by closet_test.
@EnabledIfEnvironmentVariable(named = "PROPOSAL_COMMENT_TEMP_POSTGRES_PORT", matches = "[0-9]+")
@SpringBootTest(properties = {
        "spring.datasource.username=closet_test", "spring.datasource.password=", "spring.sql.init.mode=never",
        "spring.datasource.hikari.data-source-properties.sslmode=disable", "spring.datasource.hikari.data-source-properties.sslrootcert=",
        "GOOGLE_CLIENT_ID=", "GOOGLE_CLIENT_SECRET=", "AZURE_STORAGE_CONNECTION_STRING=", "ML_API_URL=", "ML_API_KEY=",
        "closet.tidy.enabled=false"
})
class ProposalCommentPostgresIntegrationTest {
    private static final String TEST_DB = "proposal_comment_181_test";
    private static final String CSRF = "X-CSRF-TOKEN";
    private static final String COMMENTS = "/api/community/comments/";
    private static final String KST_TODAY = "(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date";

    @Autowired private JdbcTemplate db;
    @Autowired private JsonMapper json;
    @Autowired private DataSource dataSource;
    @MockitoSpyBean private ProposalCommentRepository repository;

    private MockMvc mvc;
    private Member owner;
    private Member proposer;
    private Member invitee;
    private long requestId;
    private long proposalId;
    private long invitationId;
    private long closetItemId;
    private String endpoint;

    @DynamicPropertySource
    static void postgres(DynamicPropertyRegistry registry) {
        int port = Integer.parseInt(System.getenv("PROPOSAL_COMMENT_TEMP_POSTGRES_PORT"));
        registry.add("spring.datasource.url", () -> "jdbc:postgresql://127.0.0.1:" + port + "/" + TEST_DB);
    }

    @BeforeEach
    void setup(@Autowired WebApplicationContext context, @Autowired FilterChainProxy security) throws Exception {
        assertThat(db.queryForObject("""
                SELECT current_database() = ? AND inet_server_addr() = inet '127.0.0.1' AND current_user = 'closet_test'
                """, Boolean.class, TEST_DB)).isTrue();
        mvc = MockMvcBuilders.webAppContextSetup(context).addFilters(security).build();
        owner = member("owner");
        proposer = member("proposer");
        invitee = member("invitee");
        friend(owner, proposer);
        friend(invitee, owner);
        requestId = db.queryForObject("INSERT INTO public.outfit_requests(requester_id, title, target_date) VALUES (?, 'fixture', "
                + KST_TODAY + " + 1) RETURNING request_id", Long.class, owner.id());
        proposalId = db.queryForObject("""
                INSERT INTO public.outfit_proposals(request_id, recipient_id, submitted_at) VALUES (?, ?, now()) RETURNING proposal_id
                """, Long.class, requestId, proposer.id());
        invitationId = db.queryForObject("INSERT INTO public.outfit_proposals(request_id, recipient_id) VALUES (?, ?) RETURNING proposal_id",
                Long.class, requestId, invitee.id());
        closetItemId = db.queryForObject("""
                INSERT INTO public.closet_items(user_id, category, color, status, share_yn)
                VALUES (?, 'top', 'black', 'CONFIRMED', 'Y') RETURNING id
                """, Long.class, owner.id());
        long candidate = db.queryForObject("""
                INSERT INTO public.outfit_request_items(request_id, closet_item_id, position) VALUES (?, ?, 1) RETURNING request_item_id
                """, Long.class, requestId, closetItemId);
        db.update("INSERT INTO public.outfit_proposal_items(proposal_id, request_item_id, request_id, position) VALUES (?, ?, ?, 1)",
                proposalId, candidate, requestId);
        endpoint = path(proposalId);
    }

    @Test
    void invitedFriendCanReadCreateEditAndSoftDeleteOnlyTheirOwnComments() throws Exception {
        assertThat(page(owner, endpoint).path("comments").size()).isZero();
        String comment = create(invitee, "  안녕하세요 😀  ");
        JsonNode audience = page(owner, endpoint).path("comments").get(0);
        assertThat(audience.path("commentId").stringValue()).isEqualTo(comment);
        assertThat(audience.path("authorId").stringValue()).isEqualTo(Long.toString(invitee.id()));
        assertThat(audience.path("authorNickName").stringValue()).isEqualTo("invitee");
        assertThat(audience.path("body").stringValue()).isEqualTo("  안녕하세요 😀  ");
        assertThat(audience.path("canEdit").booleanValue()).isFalse();
        assertThat(audience.path("canDelete").booleanValue()).isFalse();
        assertUnavailable(owner, comment);
        assertUnavailable(proposer, comment);
        JsonNode own = page(invitee, endpoint).path("comments").get(0);
        assertThat(own.path("canEdit").booleanValue()).isTrue();
        assertThat(own.path("canDelete").booleanValue()).isTrue();
        noContent(write(json(patch(COMMENTS + comment), "수정"), invitee));
        assertThat(page(proposer, endpoint).path("comments").get(0).path("body").stringValue()).isEqualTo("수정");
        noContent(write(delete(COMMENTS + comment), invitee));
        assertThat(commentRow(comment)).containsEntry("disp_yn", "N").containsEntry("body", "수정");
        assertThat(page(owner, endpoint).path("comments").size()).isZero();
        assertUnavailable(invitee, comment);
    }

    @Test
    void unsubmittedUninvitedCancelledAndInvisibleProposalsAreNotFound() throws Exception {
        Member uninvited = member("uninvited");
        friend(owner, uninvited);
        assertInaccessible(uninvited, endpoint);
        assertInaccessible(owner, path(invitationId));
        assertInaccessible(owner, path(Long.MAX_VALUE));
        String mine = create(owner, "owner");
        String theirs = create(invitee, "invitee");
        db.update("UPDATE public.closet_items SET share_yn = 'N' WHERE id = ?", closetItemId);
        assertInaccessible(owner, endpoint);
        assertUnavailable(owner, mine);
        db.update("UPDATE public.closet_items SET share_yn = 'Y' WHERE id = ?", closetItemId);
        db.update("DELETE FROM public.friend_relations WHERE requester_id = ? AND recipient_id = ?", invitee.id(), owner.id());
        assertInaccessible(invitee, endpoint);
        assertUnavailable(invitee, theirs);
        assertThat(page(owner, endpoint).path("comments").size()).isEqualTo(2);
        db.update("DELETE FROM public.friend_relations WHERE requester_id = ? AND recipient_id = ?", owner.id(), proposer.id());
        assertInaccessible(owner, endpoint);
        assertUnavailable(owner, mine);
        friend(owner, proposer);
        db.update("UPDATE public.outfit_requests SET cancelled_at = now() WHERE request_id = ?", requestId);
        assertInaccessible(owner, endpoint);
        assertInaccessible(proposer, endpoint);
        assertUnavailable(owner, mine);
        assertThat(commentRow(mine)).containsEntry("disp_yn", "Y").containsEntry("body", "owner");
        assertThat(commentRow(theirs)).containsEntry("disp_yn", "Y").containsEntry("body", "invitee");
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void elapsedKstDateAndLegacyNullAreReadOnly(boolean legacy) throws Exception {
        String id = create(owner, "kept");
        var before = commentRow(id);
        db.update("UPDATE public.outfit_requests SET target_date = " + (legacy ? "NULL" : KST_TODAY + " - 1")
                + " WHERE request_id = ?", requestId);
        JsonNode read = page(owner, endpoint).path("comments").get(0);
        assertThat(read.path("commentId").stringValue()).isEqualTo(id);
        assertThat(read.path("canEdit").booleanValue()).isFalse();
        assertThat(read.path("canDelete").booleanValue()).isFalse();
        writesConflict(id);
        assertUnavailable(proposer, id);
        assertThat(commentRow(id)).isEqualTo(before);
        assertThat(page(owner, endpoint).path("comments").size()).isEqualTo(1);
    }

    @Test
    void finalSqlRechecksDeadlineAfterAllRowLocks() throws Exception {
        String id = create(owner, "kept");
        var before = commentRow(id);
        // Simulate crossing KST midnight after visibility has been locked, inside the same transaction.
        doAnswer(call -> {
            var visible = call.callRealMethod();
            db.update("UPDATE public.outfit_requests SET target_date = " + KST_TODAY + " - 1 WHERE request_id = ?", requestId);
            return visible;
        }).when(repository).lockVisible(owner.id(), proposalId, requestId);
        writesConflict(id);
        assertThat(commentRow(id)).isEqualTo(before);
        assertThat(page(owner, endpoint).path("comments").size()).isEqualTo(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"POST:parent", "PATCH:viewer", "DELETE:proposer", "POST:item"})
    void rechecksVisibilityAfterConcurrentRevocation(String scenario) throws Exception {
        String id = create(invitee, "kept");
        var before = commentRow(id);
        try (var blocker = dataSource.getConnection(); var worker = Executors.newSingleThreadExecutor()) {
            blocker.setAutoCommit(false);
            int pid;
            try (var statement = blocker.createStatement(); var result = statement.executeQuery("SELECT pg_backend_pid()")) {
                result.next();
                pid = result.getInt(1);
            }
            try (var statement = blocker.createStatement()) {
                String sql = switch (scenario) {
                    case "POST:parent" -> "UPDATE public.outfit_requests SET cancelled_at = now() WHERE request_id = " + requestId;
                    case "PATCH:viewer" -> "UPDATE public.friend_relations SET status = 'REJECT' WHERE requester_id = " + invitee.id();
                    case "DELETE:proposer" -> "DELETE FROM public.friend_relations WHERE recipient_id = " + proposer.id();
                    case "POST:item" -> "UPDATE public.closet_items SET disp_yn = 'N' WHERE id = " + closetItemId;
                    default -> throw new AssertionError(scenario);
                };
                assertThat(statement.executeUpdate(sql)).isEqualTo(1);
            }
            var result = worker.submit(() -> write(scenario.startsWith("PATCH") ? json(patch(COMMENTS + id), "not saved")
                    : scenario.startsWith("DELETE") ? delete(COMMENTS + id) : json(post(endpoint), "not saved"), invitee)
                    .andReturn().getResponse().getStatus());
            try {
                await().atMost(Duration.ofSeconds(5)).until(() -> db.queryForObject("""
                        SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE ? = ANY(pg_blocking_pids(pid)))
                        """, Boolean.class, pid));
                blocker.commit();
                assertThat(result.get(5, TimeUnit.SECONDS)).isEqualTo(404);
            } finally {
                blocker.rollback();
            }
        }
        assertThat(commentRow(id)).isEqualTo(before);
        assertThat(db.queryForObject("SELECT count(*) FROM public.community_comments WHERE proposal_id = ?", Integer.class, proposalId))
                .isEqualTo(1);
    }

    @Test
    void strictSharedBodyAndCursorContractsAndCsrf() throws Exception {
        db.update("UPDATE public.outfit_requests SET target_date = " + KST_TODAY + " WHERE request_id = ?", requestId);
        String boundary = "😀".repeat(100);
        String first = create(owner, boundary);
        assertThat(page(owner, endpoint).path("comments").get(0).path("body").stringValue()).isEqualTo(boundary);
        for (String invalid : new String[] {" \t\u00a0\u3000", boundary + "😀"}) {
            write(json(post(endpoint), invalid), owner).andExpect(status().isBadRequest());
            write(json(patch(COMMENTS + first), invalid), owner).andExpect(status().isBadRequest());
        }
        mvc.perform(get(endpoint)).andExpect(status().isUnauthorized());
        mvc.perform(json(post(endpoint), "no session")).andExpect(status().isUnauthorized());
        mvc.perform(json(post(endpoint), "no csrf").session(owner.session())).andExpect(status().isForbidden());
        var time = OffsetDateTime.parse("2026-12-03T00:00:00Z");
        db.update("UPDATE public.community_comments SET created_at = ? WHERE comment_id = ?", time, Long.parseLong(first));
        db.update("""
                INSERT INTO public.community_comments(proposal_id, author_id, body, created_at)
                SELECT ?, ?, 'same timestamp', ? FROM generate_series(1, 20)
                """, proposalId, proposer.id(), time);
        var page = page(owner, endpoint);
        assertThat(page.path("comments").size()).isEqualTo(20);
        assertThat(page.path("comments").get(0).path("commentId").stringValue()).isEqualTo(first);
        String cursor = page.path("nextCursor").stringValue();
        String boundaryId = page.path("comments").get(19).path("commentId").stringValue();
        noContent(write(delete(COMMENTS + boundaryId), proposer));
        var next = page(owner, endpoint + "?cursor=" + cursor);
        assertThat(next.path("comments").size()).isEqualTo(1);
        assertThat(next.path("nextCursor").isNull()).isTrue();
        assertThat(Long.parseLong(next.path("comments").get(0).path("commentId").stringValue())).isGreaterThan(Long.parseLong(boundaryId));
        mvc.perform(get(endpoint).param("cursor", cursor, cursor).session(owner.session())).andExpect(status().isBadRequest());
    }

    private void writesConflict(String id) throws Exception {
        write(json(post(endpoint), "not saved"), owner).andExpect(status().isConflict())
                .andExpect(header().string("Cache-Control", "no-store"));
        write(json(patch(COMMENTS + id), "not saved"), owner).andExpect(status().isConflict());
        write(delete(COMMENTS + id), owner).andExpect(status().isConflict());
    }

    private void assertInaccessible(Member member, String path) throws Exception {
        mvc.perform(get(path).session(member.session())).andExpect(status().isNotFound());
        write(json(post(path), "not saved"), member).andExpect(status().isNotFound());
    }

    private void assertUnavailable(Member member, String id) throws Exception {
        write(json(patch(COMMENTS + id), "not saved"), member).andExpect(status().isNotFound());
        write(delete(COMMENTS + id), member).andExpect(status().isNotFound());
    }

    private Member member(String nickName) throws Exception {
        long id = db.queryForObject("INSERT INTO public.user_info(auth_provider, provider_user_id, nick_name) VALUES ('test', ?, ?) RETURNING id",
                Long.class, UUID.randomUUID().toString(), nickName);
        var session = memberSession(id);
        String token = mvc.perform(get("/api/auth/me").session(session)).andExpect(status().isOk())
                .andExpect(header().exists(CSRF)).andReturn().getResponse().getHeader(CSRF);
        return new Member(id, session, token);
    }

    private void friend(Member from, Member to) {
        db.update("INSERT INTO public.friend_relations(requester_id, recipient_id, status) VALUES (?, ?, 'MADE')", from.id(), to.id());
    }

    private static String path(long id) {
        return "/api/community/proposals/" + id + "/comments";
    }

    private JsonNode page(Member viewer, String path) throws Exception {
        return json.readTree(mvc.perform(get(path).session(viewer.session())).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store")).andReturn().getResponse().getContentAsByteArray());
    }

    private String create(Member author, String text) throws Exception {
        var result = json.readTree(write(json(post(endpoint), text), author).andExpect(status().isCreated())
                .andExpect(header().string("Cache-Control", "no-store")).andReturn().getResponse().getContentAsByteArray());
        assertThat(result.propertyNames()).containsExactly("commentId");
        assertThat(result.path("commentId").isString()).isTrue();
        return result.path("commentId").stringValue();
    }

    private ResultActions write(MockHttpServletRequestBuilder request, Member member) throws Exception {
        return mvc.perform(request.session(member.session()).header(CSRF, member.token()));
    }

    private MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, String text) {
        return request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of("body", text)));
    }

    private static void noContent(ResultActions result) throws Exception {
        result.andExpect(status().isNoContent()).andExpect(header().string("Cache-Control", "no-store")).andExpect(content().string(""));
    }

    private Map<String, Object> commentRow(String id) {
        return db.queryForMap("SELECT * FROM public.community_comments WHERE comment_id = ?", Long.parseLong(id));
    }

    private record Member(long id, MockHttpSession session, String token) { }
}
