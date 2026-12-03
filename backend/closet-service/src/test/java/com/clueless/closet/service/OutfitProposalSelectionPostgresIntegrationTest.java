package com.clueless.closet.service;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

import com.clueless.closet.repository.OutfitRequestRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.web.FilterChainProxy;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import static com.clueless.closet.service.OotdPostControllerIntegrationTest.memberSession;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doAnswer;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

// Same disposable loopback fixture as OutfitRequestPostgresIntegrationTest.
@EnabledIfEnvironmentVariable(named = "OUTFIT_REQUEST_TEMP_POSTGRES_PORT", matches = "[0-9]+")
@SpringBootTest(properties = {
        "spring.datasource.username=closet_test", "spring.datasource.password=", "spring.sql.init.mode=never",
        "spring.datasource.hikari.data-source-properties.sslmode=disable", "spring.datasource.hikari.data-source-properties.sslrootcert=",
        "GOOGLE_CLIENT_ID=", "GOOGLE_CLIENT_SECRET=", "AZURE_STORAGE_CONNECTION_STRING=", "closet.tidy.enabled=false"
})
class OutfitProposalSelectionPostgresIntegrationTest {
    private static final String PATH = "/api/community/outfit-requests/";
    private static final String CSRF = "X-CSRF-TOKEN";
    private static final ZoneId KST = ZoneId.of("Asia/Seoul");

    @Autowired private JdbcTemplate db;
    @MockitoSpyBean private OutfitRequestRepository requests;
    private MockMvc mvc;
    private long owner;
    private long friend;
    private long other;
    private long request;
    private long proposal;
    private long secondProposal;
    private long firstItem;
    private long secondItem;

    @DynamicPropertySource
    static void postgres(DynamicPropertyRegistry registry) {
        OutfitRequestPostgresIntegrationTest.postgres(registry);
    }

    @BeforeEach
    void setup(@Autowired WebApplicationContext context, @Autowired FilterChainProxy security) {
        assertThat(db.queryForObject("""
                SELECT current_database() = 'outfit_request_181_test' AND inet_server_addr() = inet '127.0.0.1'
                  AND current_user = 'closet_test'
                """, Boolean.class)).isTrue();
        mvc = MockMvcBuilders.webAppContextSetup(context).addFilters(security).build();
        owner = user();
        friend = user();
        other = user();
        db.update("INSERT INTO public.friend_relations(requester_id, recipient_id, status) VALUES (?, ?, 'MADE'), (?, ?, 'MADE')",
                owner, friend, other, owner);
        request = request();
        proposal = invite(request, friend);
        secondProposal = invite(request, other);
        firstItem = candidate(request, 1);
        secondItem = candidate(request, 2);
    }

    @Test
    void submitsInOrderAndPreservesFirstSubmissionAndInitialCommentOnRetryAndEdit() throws Exception {
        mvc.perform(get(PATH + request).session(memberSession(friend))).andExpect(status().isOk())
                .andExpect(jsonPath("$.proposalId").value(Long.toString(proposal)))
                .andExpect(jsonPath("$.proposalCount").value(0));
        String body = "{\"requestItemIds\":[\"%d\",\"%d\"],\"comment\":\"첫 댓글\"}".formatted(secondItem, firstItem);
        submit(friend, proposal, body).andExpect(status().isNoContent());
        var submittedAt = timestamp(proposal, "submitted_at");
        assertThat(submittedAt).isNotNull();
        assertThat(items(proposal)).containsExactly(secondItem, firstItem);
        submit(friend, proposal, body).andExpect(status().isNoContent());
        submit(friend, proposal, "{\"requestItemIds\":[%d],\"comment\":\"수정 댓글\"}".formatted(firstItem)).andExpect(status().isNoContent());
        assertThat(timestamp(proposal, "submitted_at")).isEqualTo(submittedAt);
        assertThat(items(proposal)).containsExactly(firstItem);
        assertThat(commentBodies(proposal)).containsExactly("첫 댓글");
        assertThat(db.queryForObject("SELECT author_id FROM public.community_comments WHERE proposal_id = ?", Long.class, proposal))
                .isEqualTo(friend);
        mvc.perform(get(PATH + request).session(memberSession(friend))).andExpect(status().isOk())
                .andExpect(jsonPath("$.proposalId").value(Long.toString(proposal)))
                .andExpect(jsonPath("$.proposalCount").value(1));
    }

    @Test
    void forbidsWrongSlotForeignOrHiddenItemsAndCancelledOrUnfriendedViewer() throws Exception {
        long foreignCandidate = candidate(request(), 1);
        String url = PATH + request + "/proposals/" + proposal;
        mvc.perform(jsonPut(url, body(firstItem))).andExpect(status().isUnauthorized());
        mvc.perform(jsonPut(url, body(firstItem)).session(memberSession(friend))).andExpect(status().isForbidden());
        submit(other, proposal, body(firstItem)).andExpect(status().isNotFound());
        submit(owner, proposal, body(firstItem)).andExpect(status().isNotFound());
        submit(friend, proposal, body(foreignCandidate)).andExpect(status().isNotFound());
        submit(friend, proposal, "{\"requestItemIds\":[%d,\"%d\"]}".formatted(firstItem, firstItem)).andExpect(status().isBadRequest());
        submit(friend, proposal, "{\"requestItemIds\":[],\"comment\":\"empty\"}").andExpect(status().isBadRequest());
        hide(firstItem);
        submit(friend, proposal, body(firstItem)).andExpect(status().isNotFound());
        db.update("DELETE FROM public.friend_relations WHERE requester_id = ? AND recipient_id = ?", owner, friend);
        submit(friend, proposal, body(secondItem)).andExpect(status().isNotFound());
        db.update("UPDATE public.outfit_requests SET cancelled_at = clock_timestamp() WHERE request_id = ?", request);
        submit(other, secondProposal, body(secondItem)).andExpect(status().isNotFound());
        assertThat(timestamp(proposal, "submitted_at")).isNull();
        assertThat(commentBodies(proposal)).isEmpty();
    }

    @Test
    void selectsOnlyVisibleSubmissionsAndAtomicallyReplacesSelectionWithoutChangingCalendar() throws Exception {
        long foreignProposal = invite(request(), friend);
        select(owner, proposal).andExpect(status().isNotFound());
        select(owner, foreignProposal).andExpect(status().isNotFound());
        submit(friend, proposal, body(firstItem)).andExpect(status().isNoContent());
        submit(other, secondProposal, "{\"requestItemIds\":[%d,%d]}".formatted(firstItem, secondItem)).andExpect(status().isNoContent());
        select(friend, proposal).andExpect(status().isNotFound());
        select(owner, proposal).andExpect(status().isNoContent());
        var firstSelectedAt = timestamp(proposal, "selected_at");
        select(owner, proposal).andExpect(status().isNoContent());
        assertThat(timestamp(proposal, "selected_at")).isEqualTo(firstSelectedAt).isNotNull();
        submit(friend, proposal, body(firstItem)).andExpect(status().isNoContent());
        submit(friend, proposal, body(secondItem)).andExpect(status().isConflict());
        hide(firstItem);
        select(owner, proposal).andExpect(status().isNotFound());
        select(owner, secondProposal).andExpect(status().isNoContent());
        assertThat(timestamp(proposal, "selected_at")).isNull();
        assertThat(timestamp(secondProposal, "selected_at")).isNotNull();
        select(owner, secondProposal).andExpect(status().isNoContent());
        db.update("DELETE FROM public.friend_relations WHERE requester_id = ? AND recipient_id = ?", other, owner);
        select(owner, secondProposal).andExpect(status().isNotFound());
        assertThat(timestamp(secondProposal, "selected_at")).isNotNull();
        assertThat(db.queryForObject("SELECT count(*) FROM public.outfit_calendar WHERE user_id = ?", Long.class, owner)).isZero();
    }

    @Test
    void deadlineGuardRollsBackItemsInitialCommentAndPreviousSelection() throws Exception {
        doAnswer(call -> { closeStoredDate(); return call.callRealMethod(); }).when(requests).markSubmitted(request, proposal, friend);
        submit(friend, proposal, "{\"requestItemIds\":[%d],\"comment\":\"rollback\"}".formatted(firstItem)).andExpect(status().isConflict());
        assertThat(timestamp(proposal, "submitted_at")).isNull();
        assertThat(items(proposal)).isEmpty();
        assertThat(commentBodies(proposal)).isEmpty();
        submit(other, secondProposal, body(secondItem)).andExpect(status().isNoContent());
        select(owner, secondProposal).andExpect(status().isNoContent());
        db.update("UPDATE public.outfit_proposals SET submitted_at = clock_timestamp() WHERE proposal_id = ?", proposal);
        db.update("INSERT INTO public.outfit_proposal_items(request_id, proposal_id, request_item_id, position) VALUES (?, ?, ?, 1)",
                request, proposal, firstItem);
        doAnswer(call -> { closeStoredDate(); return call.callRealMethod(); }).when(requests).markSelected(request, proposal, owner);
        select(owner, proposal).andExpect(status().isConflict());
        assertThat(timestamp(secondProposal, "selected_at")).isNotNull();
        assertThat(timestamp(proposal, "selected_at")).isNull();
        db.update("UPDATE public.outfit_requests SET target_date = NULL WHERE request_id = ?", request);
        submit(other, secondProposal, body(secondItem)).andExpect(status().isConflict());
        select(owner, secondProposal).andExpect(status().isConflict());
    }

    private void closeStoredDate() {
        db.update("UPDATE public.outfit_requests SET target_date = (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date - 1 WHERE request_id = ?", request);
    }

    private long user() {
        return db.queryForObject("INSERT INTO public.user_info(auth_provider, provider_user_id, nick_name) VALUES ('GOOGLE', ?, 'member') RETURNING id",
                Long.class, UUID.randomUUID().toString());
    }

    private long request() {
        return db.queryForObject("INSERT INTO public.outfit_requests(requester_id, title, target_date) VALUES (?, 'request', ?) RETURNING request_id",
                Long.class, owner, LocalDate.now(KST).plusDays(10));
    }

    private long invite(long requestId, long recipient) {
        return db.queryForObject("INSERT INTO public.outfit_proposals(request_id, recipient_id) VALUES (?, ?) RETURNING proposal_id",
                Long.class, requestId, recipient);
    }

    private long candidate(long requestId, int position) {
        long closetItem = db.queryForObject("""
                INSERT INTO public.closet_items(user_id, name, category, color, status, disp_yn, share_yn)
                VALUES (?, 'shirt', 'TOP', 'black', 'CONFIRMED', 'Y', 'Y') RETURNING id
                """, Long.class, owner);
        return db.queryForObject("INSERT INTO public.outfit_request_items(request_id, closet_item_id, position) VALUES (?, ?, ?) RETURNING request_item_id",
                Long.class, requestId, closetItem, position);
    }

    private void hide(long item) {
        db.update("UPDATE public.closet_items SET share_yn = 'N' WHERE id = (SELECT closet_item_id FROM public.outfit_request_items WHERE request_item_id = ?)", item);
    }

    private List<Long> items(long proposalId) {
        return db.queryForList("SELECT request_item_id FROM public.outfit_proposal_items WHERE proposal_id = ? ORDER BY position", Long.class, proposalId);
    }

    private List<String> commentBodies(long proposalId) {
        return db.queryForList("SELECT body FROM public.community_comments WHERE proposal_id = ?", String.class, proposalId);
    }

    private OffsetDateTime timestamp(long proposalId, String column) {
        return db.queryForObject("SELECT " + column + " FROM public.outfit_proposals WHERE proposal_id = ?", OffsetDateTime.class, proposalId);
    }

    private static String body(long item) {
        return "{\"requestItemIds\":[\"%d\"]}".formatted(item);
    }

    private static MockHttpServletRequestBuilder jsonPut(String path, String body) {
        return put(path).contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private ResultActions submit(long actor, long proposalId, String body) throws Exception {
        return write(actor, PATH + request + "/proposals/" + proposalId, body);
    }

    private ResultActions select(long actor, long proposalId) throws Exception {
        return write(actor, PATH + request + "/selection", "{\"proposalId\":\"%d\"}".formatted(proposalId));
    }

    private ResultActions write(long actor, String path, String body) throws Exception {
        var session = memberSession(actor);
        String csrf = mvc.perform(get("/api/auth/me").session(session)).andExpect(status().isOk())
                .andReturn().getResponse().getHeader(CSRF);
        return mvc.perform(jsonPut(path, body).session(session).header(CSRF, csrf));
    }
}
