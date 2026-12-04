package com.clueless.closet.service;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.stream.StreamSupport;

import com.clueless.closet.repository.OutfitRequestRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.web.FilterChainProxy;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

import static com.clueless.closet.service.OotdPostControllerIntegrationTest.memberSession;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.hamcrest.Matchers.allOf;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

// Apply backend/db/closet/schema.sql to a disposable loopback outfit_request_181_test DB as closet_test, then from backend/:
// OUTFIT_REQUEST_TEMP_POSTGRES_PORT=55432 ./gradlew :closet-service:test --rerun --tests '*OutfitRequestPostgresIntegrationTest'
@EnabledIfEnvironmentVariable(named = "OUTFIT_REQUEST_TEMP_POSTGRES_PORT", matches = "[0-9]+")
@SpringBootTest(properties = {
        "spring.datasource.username=closet_test", "spring.datasource.password=", "spring.sql.init.mode=never",
        "spring.datasource.hikari.data-source-properties.sslmode=disable", "spring.datasource.hikari.data-source-properties.sslrootcert=",
        "GOOGLE_CLIENT_ID=", "GOOGLE_CLIENT_SECRET=", "AZURE_STORAGE_CONNECTION_STRING=", "ML_API_URL=", "ML_API_KEY=",
        "closet.tidy.enabled=false"
})
class OutfitRequestPostgresIntegrationTest {

    private static final String PATH = "/api/community/outfit-requests";
    private static final String TEST_DB = "outfit_request_181_test";
    private static final String CSRF = "X-CSRF-TOKEN";
    private static final ZoneId KST = ZoneId.of("Asia/Seoul");

    @Autowired private JdbcTemplate db;
    @Autowired private JsonMapper json;
    @MockitoBean private ClosetPreviewBlobClient blobs;
    @MockitoSpyBean private OutfitRequestRepository requests;

    private MockMvc mvc;
    private long owner;
    private MockHttpSession member;
    private String csrf;

    @DynamicPropertySource
    static void postgres(DynamicPropertyRegistry registry) {
        int port = Integer.parseInt(System.getenv("OUTFIT_REQUEST_TEMP_POSTGRES_PORT"));
        registry.add("spring.datasource.url", () -> "jdbc:postgresql://127.0.0.1:" + port + "/" + TEST_DB);
    }

    @BeforeEach
    void setup(@Autowired WebApplicationContext context, @Autowired FilterChainProxy security) throws Exception {
        assertThat(db.queryForObject("""
                SELECT current_database() = ? AND inet_server_addr() = inet '127.0.0.1' AND current_user = 'closet_test'
                """, Boolean.class, TEST_DB)).isTrue();
        mvc = MockMvcBuilders.webAppContextSetup(context).addFilters(security).build();
        owner = user();
        member = memberSession(owner);
        csrf = mvc.perform(get("/api/auth/me").session(member)).andExpect(status().isOk())
                .andExpect(header().exists(CSRF)).andReturn().getResponse().getHeader(CSRF);
    }

    @Test
    void shareFlagCanBeUpdatedAndReadSeparatelyFromRecommendationFlag() throws Exception {
        long item = item(owner, "CONFIRMED", "Y", "N", null);
        mvc.perform(asOwner(sharePatch(item, """
                {"shareYn":"Y"}
                """))).andExpect(status().isNoContent());
        mvc.perform(get(closetItem(item)).session(member)).andExpect(status().isOk())
                .andExpect(jsonPath("$.shareYn").value("Y")).andExpect(jsonPath("$.recommend_yn").value("Y"));
        mvc.perform(asOwner(sharePatch(item, """
                {"recommend_yn":"N","name":"renamed"}
                """))).andExpect(status().isNoContent());
        mvc.perform(get("/api/closet/items").param("recommend_yn", "N").session(member)).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].shareYn").value("Y")).andExpect(jsonPath("$.items[0].name").value("renamed"));
        mvc.perform(asOwner(sharePatch(item, """
                {"shareYn":"N","memo":"private"}
                """))).andExpect(status().isNoContent());
        mvc.perform(get(closetItem(item)).session(member)).andExpect(status().isOk())
                .andExpect(jsonPath("$.shareYn").value("N")).andExpect(jsonPath("$.recommend_yn").value("N"))
                .andExpect(jsonPath("$.memo").value("private"));
    }

    @Test
    void rejectsInvalidShareValuesAndOnlyEditsOwnedVisibleConfirmedItems() throws Exception {
        long item = item(owner, "CONFIRMED", "Y", "Y", null);
        var initial = closetFields(item);
        for (String value : List.of("null", "1", "\"y\"", "\"n\"")) {
            mvc.perform(asOwner(sharePatch(item, """
                    {"shareYn":%s,"name":"not saved"}
                    """.formatted(value)))).andExpect(status().isBadRequest());
        }
        assertThat(closetFields(item)).isEqualTo(initial);

        for (long inaccessible : List.of(item(user(), "CONFIRMED", "Y", "Y", null),
                item(owner, "DRAFT", "Y", "Y", null), item(owner, "CONFIRMED", "N", "Y", null))) {
            var before = closetFields(inaccessible);
            mvc.perform(asOwner(sharePatch(inaccessible, """
                    {"shareYn":"N"}
                    """))).andExpect(status().isNotFound());
            assertThat(closetFields(inaccessible)).isEqualTo(before);
        }
        mvc.perform(asOwner(sharePatch(Long.MAX_VALUE, """
                {"shareYn":"Y"}
                """))).andExpect(status().isNotFound());
    }

    @Test
    void activeCandidateBlocksBothDirectionsAndMixedWritesUntilAllLinksExpireOrCancel() throws Exception {
        long item = item(owner, "CONFIRMED", "Y", "Y", null);
        long expiring = seedRequest(user(), item);
        long cancelled = seedRequest(user(), item);
        db.update("""
                UPDATE public.outfit_requests SET target_date = (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date
                WHERE request_id = ?
                """, expiring);
        mvc.perform(asOwner(delete(detail(cancelled)))).andExpect(status().isNoContent());
        var initial = closetFields(item);
        mvc.perform(asOwner(sharePatch(item, """
                {"shareYn":"N","name":"not saved","recommend_yn":"N"}
                """))).andExpect(status().isConflict());
        mvc.perform(asOwner(sharePatch(item, """
                {"shareYn":"Y"}
                """))).andExpect(status().isNoContent());
        assertThat(closetFields(item)).isEqualTo(initial);
        mvc.perform(asOwner(sharePatch(item, """
                {"shareYn":"Y","name":"same-value allowed"}
                """))).andExpect(status().isNoContent());
        assertThat(closetFields(item)).containsEntry("share_yn", "Y").containsEntry("name", "same-value allowed");

        // A legacy link can still exist for an N item; it must prevent the reverse change too.
        db.update("UPDATE public.closet_items SET share_yn = 'N' WHERE id = ?", item);
        mvc.perform(asOwner(sharePatch(item, """
                {"shareYn":"Y"}
                """))).andExpect(status().isConflict());
        assertThat(closetFields(item)).containsEntry("share_yn", "N");
        closeStoredDate(expiring);
        mvc.perform(asOwner(sharePatch(item, """
                {"shareYn":"Y"}
                """))).andExpect(status().isNoContent());
        mvc.perform(asOwner(sharePatch(item, """
                {"shareYn":"N"}
                """))).andExpect(status().isNoContent());
        assertThat(closetFields(item)).containsEntry("share_yn", "N");
        assertThat(candidateIds(expiring)).containsExactly(item);
        assertThat(candidateIds(cancelled)).containsExactly(item);
    }

    @ParameterizedTest
    @CsvSource({"false,false", "false,true", "true,false", "true,true"})
    void serializesShareChangeWithRequestCreateOrCandidatePatch(boolean replace, boolean shareFirst,
            @Autowired PlatformTransactionManager manager) throws Exception {
        long friend = user();
        long item = item(owner, "CONFIRMED", "Y", "Y", null);
        long existing = item(owner, "CONFIRMED", "Y", "Y", null);
        long id = replace ? seedRequest(friend, existing) : 0;
        if (!replace) {
            relate(owner, friend, "MADE");
        }
        var requestWrite = replace ? asOwner(patchRequest(id, patchCandidates(item)))
                : write(body(LocalDate.now(KST).plusDays(10), List.of(friend), List.of(item)));
        var makePrivate = asOwner(sharePatch(item, """
                {"shareYn":"N"}
                """));

        if (shareFirst) {
            assertThat(afterFirstCommit(manager, makePrivate, 204, requestWrite)).isEqualTo(404);
            assertThat(closetFields(item)).containsEntry("share_yn", "N");
            if (replace) {
                assertThat(candidateIds(id)).containsExactly(existing);
            } else {
                assertThat(listIds(member, "sent")).isEmpty();
            }
        } else {
            assertThat(afterFirstCommit(manager, requestWrite, replace ? 204 : 201, makePrivate)).isEqualTo(409);
            assertThat(closetFields(item)).containsEntry("share_yn", "Y");
        }
    }

    @Test
    void dateOnlyExtensionAlsoHoldsCandidateLockThroughCommit(@Autowired PlatformTransactionManager manager) throws Exception {
        long item = item(owner, "CONFIRMED", "Y", "Y", null);
        long id = seedRequest(user(), item);
        var extend = asOwner(patchRequest(id, json.createObjectNode().put("targetDate", LocalDate.now(KST).plusDays(11).toString())));
        var makePrivate = asOwner(sharePatch(item, """
                {"shareYn":"N"}
                """));
        assertThat(afterFirstCommit(manager, extend, 204, makePrivate)).isEqualTo(409);
        assertThat(closetFields(item)).containsEntry("share_yn", "Y");
    }

    private int afterFirstCommit(PlatformTransactionManager manager, MockHttpServletRequestBuilder first, int firstStatus,
            MockHttpServletRequestBuilder second) throws Exception {
        try (var worker = Executors.newSingleThreadExecutor()) {
            var result = new TransactionTemplate(manager).execute(tx -> {
                int blocker = db.queryForObject("SELECT pg_backend_pid()", Integer.class);
                assertThat(httpStatus(() -> mvc.perform(first))).isEqualTo(firstStatus);
                var waiting = worker.submit(() -> httpStatus(() -> mvc.perform(second)));
                await().atMost(Duration.ofSeconds(5)).until(() -> db.queryForObject("""
                        SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
                            AND ? = ANY (pg_blocking_pids(pid)))
                        """, Boolean.class, blocker));
                return waiting;
            });
            return result.get(5, TimeUnit.SECONDS);
        }
    }

    private static int httpStatus(Callable<ResultActions> request) {
        try {
            return request.call().andReturn().getResponse().getStatus();
        } catch (Exception ex) {
            throw new AssertionError(ex);
        }
    }

    private Map<String, Object> closetFields(long id) {
        return db.queryForMap("SELECT name, recommend_yn, share_yn, updated_at FROM public.closet_items WHERE id = ?", id);
    }

    private static String closetItem(long item) {
        return "/api/closet/items/" + item;
    }

    private static MockHttpServletRequestBuilder sharePatch(long item, String body) {
        return patch(closetItem(item)).contentType(MediaType.APPLICATION_JSON).content(body);
    }

    @Test
    void createsInvitationsInBothFriendDirectionsAndReturnsCandidateOrder() throws Exception {
        long firstFriend = user();
        long secondFriend = user();
        long uninvitedFriend = user();
        relate(owner, firstFriend, "MADE");
        relate(secondFriend, owner, "MADE");
        relate(owner, uninvitedFriend, "MADE");
        long first = item(owner, "CONFIRMED", "Y", "Y", null);
        long second = item(owner, "CONFIRMED", "Y", "Y", null);
        long id = create(List.of(firstFriend, secondFriend), List.of(second, first));
        assertThat(db.queryForObject("SELECT occasion FROM public.outfit_requests WHERE request_id = ?", String.class, id)).isNull();
        assertThat(db.queryForList("""
                SELECT closet_item_id FROM public.outfit_request_items WHERE request_id = ? ORDER BY position
                """, Long.class, id)).containsExactly(second, first);
        assertThat(db.queryForList("""
                SELECT recipient_id FROM public.outfit_proposals WHERE request_id = ? AND submitted_at IS NULL AND selected_at IS NULL
                """, Long.class, id)).containsExactlyInAnyOrder(firstFriend, secondFriend);

        assertThat(listIds(member, "sent")).containsExactly(id);
        assertThat(listIds(member, "received")).isEmpty();
        for (long idOfFriend : List.of(firstFriend, secondFriend)) {
            var recipient = memberSession(idOfFriend);
            assertThat(listIds(recipient, "received")).containsExactly(id);
            assertThat(listIds(recipient, "sent")).isEmpty();
            long invitation = db.queryForObject("SELECT proposal_id FROM public.outfit_proposals WHERE request_id = ? AND recipient_id = ?",
                    Long.class, id, idOfFriend);
            mvc.perform(get(detail(id)).session(recipient)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.requestId").value(Long.toString(id)))
                    .andExpect(jsonPath("$.proposalId").value(Long.toString(invitation)))
                    .andExpect(jsonPath("$.proposalCount").value(0))
                    .andExpect(jsonPath("$.items[0].closetItemId").value(Long.toString(second)))
                    .andExpect(jsonPath("$.items[1].closetItemId").value(Long.toString(first)))
                    .andExpect(jsonPath("$.proposals.length()").value(0));
        }
        assertThat(listIds(memberSession(uninvitedFriend), "received")).isEmpty();
        mvc.perform(get(detail(id)).session(memberSession(uninvitedFriend))).andExpect(status().isNotFound());
    }

    @Test
    void rejectsMixedIneligibleOrMissingCandidatesAndRecipientsWithoutPartialWrites() throws Exception {
        long friend = user();
        long pendingFriend = user();
        long rejectedFriend = user();
        long noRelation = user();
        relate(friend, owner, "MADE");
        relate(owner, pendingFriend, "SEND");
        relate(rejectedFriend, owner, "REJECT");
        long good = item(owner, "CONFIRMED", "Y", "Y", null);
        long hidden = item(owner, "CONFIRMED", "N", "Y", null);
        long unshared = item(owner, "CONFIRMED", "Y", "N", null);
        long draft = item(owner, "DRAFT", "Y", "Y", null);
        long foreign = item(friend, "CONFIRMED", "Y", "Y", null);
        LocalDate date = LocalDate.now(KST).plusDays(10);

        for (long bad : List.of(hidden, unshared, draft, foreign, Long.MAX_VALUE, good)) {
            mvc.perform(write(body(date, List.of(friend), List.of(good, bad)))).andExpect(status().is4xxClientError());
        }
        for (long bad : List.of(owner, pendingFriend, rejectedFriend, noRelation, Long.MAX_VALUE, friend)) {
            mvc.perform(write(body(date, List.of(friend, bad), List.of(good)))).andExpect(status().is4xxClientError());
        }
        mvc.perform(write(body(date, List.of(friend), List.of()))).andExpect(status().isBadRequest());
        mvc.perform(write(body(date, List.of(), List.of(good)))).andExpect(status().isBadRequest());
        assertThat(db.queryForObject("SELECT count(*) FROM public.outfit_requests WHERE requester_id = ?", Long.class, owner)).isZero();
        assertThat(listIds(memberSession(friend), "received")).isEmpty();
    }

    @Test
    void requiresARealTargetDateAndHasNo120HourCap() throws Exception {
        long friend = user();
        relate(owner, friend, "MADE");
        long item = item(owner, "CONFIRMED", "Y", "Y", null);
        var recipients = List.of(friend);
        var items = List.of(item);
        LocalDate today = LocalDate.now(KST);
        var missing = body(null, recipients, items);
        missing.remove("targetDate");
        mvc.perform(write(missing)).andExpect(status().isBadRequest());
        mvc.perform(write(body(null, recipients, items))).andExpect(status().isBadRequest());
        mvc.perform(write(body(today.minusDays(1), recipients, items))).andExpect(status().isBadRequest());
        String text = json.writeValueAsString(body(today, recipients, items));
        mvc.perform(post(PATH).contentType(MediaType.APPLICATION_JSON).content(text)).andExpect(status().isUnauthorized());
        mvc.perform(post(PATH).contentType(MediaType.APPLICATION_JSON).content(text).session(member)).andExpect(status().isForbidden());
        assertThat(listIds(member, "sent")).isEmpty();

        LocalDate farDate = today.plusDays(45);
        long id = create(body(farDate, recipients, items).put("occasion", "여행").put("note", "편한 옷"));
        db.update("UPDATE public.outfit_requests SET created_at = now() - interval '10 days' WHERE request_id = ?", id);
        var far = response(mvc.perform(get(detail(id)).session(member)).andExpect(status().isOk()));
        assertThat(far.path("targetDate").asText()).isEqualTo(farDate.toString());
        assertThat(far.path("occasion").asText()).isEqualTo("여행");
        assertThat(far.path("note").asText()).isEqualTo("편한 옷");
        assertDeadline(far, farDate, false);

        long sameDay = create(body(today, recipients, items));
        assertDeadline(response(mvc.perform(get(detail(sameDay)).session(member)).andExpect(status().isOk())), today, false);
        db.update("UPDATE public.outfit_requests SET target_date = ? WHERE request_id = ?", today.minusDays(1), id);
        var past = response(mvc.perform(get(detail(id)).session(memberSession(friend))).andExpect(status().isOk()));
        assertDeadline(past, today.minusDays(1), true);
    }

    @Test
    void imageIsPrivateAndRechecksUninviteUnfriendCancellationAndCandidateVisibility() throws Exception {
        long friend = user();
        long otherFriend = user();
        relate(friend, owner, "MADE");
        relate(owner, otherFriend, "MADE");
        String key = "items/" + owner + "/private.webp";
        long closetItem = item(owner, "CONFIRMED", "Y", "Y", key);
        long noImage = item(owner, "CONFIRMED", "Y", "Y", null);
        long id = create(List.of(friend), List.of(closetItem, noImage));
        long another = create(List.of(friend), List.of(closetItem));
        String url = image(id, requestItem(id, closetItem));
        var recipient = memberSession(friend);
        var uninvited = memberSession(otherFriend);

        mvc.perform(get(PATH).param("box", "sent")).andExpect(status().isUnauthorized());
        mvc.perform(get(detail(id))).andExpect(status().isUnauthorized());
        mvc.perform(conditional(url)).andExpect(status().isUnauthorized());
        mvc.perform(conditional(url).session(uninvited)).andExpect(status().isNotFound());
        mvc.perform(conditional(image(id, requestItem(another, closetItem))).session(recipient)).andExpect(status().isNotFound());
        mvc.perform(get(image(id, requestItem(id, noImage))).session(recipient)).andExpect(status().isNotFound());
        verifyNoInteractions(blobs);

        byte[] bytes = {1, 2, 3};
        when(blobs.readPreview(owner, key)).thenReturn(Optional.of(new ClosetPreviewBlobClient.PreviewImage(MediaType.IMAGE_PNG, bytes)));
        mvc.perform(get(detail(id)).session(recipient)).andExpect(status().isOk())
                .andExpect(content().string(not(containsString(key))));
        mvc.perform(conditional(url).session(recipient)).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", allOf(containsString("private"), containsString("no-store"))))
                .andExpect(content().contentType(MediaType.IMAGE_PNG)).andExpect(content().bytes(bytes));

        // This read-path test drives state transitions directly; cancellation is tested separately.
        db.update("UPDATE public.closet_items SET share_yn = 'N' WHERE id = ?", closetItem);
        mvc.perform(conditional(url).session(recipient)).andExpect(status().isNotFound());
        mvc.perform(conditional(url).session(member)).andExpect(status().isNotFound());
        mvc.perform(get(detail(id)).session(recipient)).andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1));
        db.update("UPDATE public.closet_items SET share_yn = 'Y' WHERE id = ?", closetItem);

        db.update("DELETE FROM public.friend_relations WHERE requester_id = ? AND recipient_id = ?", friend, owner);
        assertThat(listIds(recipient, "received")).isEmpty();
        mvc.perform(get(detail(id)).session(recipient)).andExpect(status().isNotFound());
        mvc.perform(conditional(url).session(recipient)).andExpect(status().isNotFound());
        mvc.perform(get(detail(id)).session(member)).andExpect(status().isOk());
        relate(friend, owner, "MADE");
        db.update("UPDATE public.outfit_requests SET cancelled_at = now() WHERE request_id = ?", id);
        assertThat(listIds(member, "sent")).containsExactly(another);
        assertThat(listIds(recipient, "received")).containsExactly(another);
        for (var viewer : List.of(member, recipient)) {
            mvc.perform(get(detail(id)).session(viewer)).andExpect(status().isNotFound());
            mvc.perform(conditional(url).session(viewer)).andExpect(status().isNotFound());
        }
        verify(blobs).readPreview(owner, key);
    }

    @Test
    void patchChangesOnlyProvidedFieldsAndKeepsRetainedCandidateIdsBeforeFirstSubmission() throws Exception {
        long friend = user();
        long first = item(owner, "CONFIRMED", "Y", "Y", null);
        long removed = item(owner, "CONFIRMED", "Y", "Y", null);
        long second = item(owner, "CONFIRMED", "Y", "Y", null);
        long added = item(owner, "CONFIRMED", "Y", "Y", null);
        long id = seedRequest(friend, first, removed, second);
        long firstLink = requestItem(id, first);
        long secondLink = requestItem(id, second);
        var initial = requestFields(id);
        var invitations = proposalRows(id);

        mvc.perform(asOwner(patchRequest(id, json.createObjectNode().put("title", "새 제목"))))
                .andExpect(status().isNoContent()).andExpect(content().string(""));
        assertThat(requestFields(id)).containsEntry("title", "새 제목")
                .containsEntry("note", initial.get("note")).containsEntry("occasion", initial.get("occasion"))
                .containsEntry("target_date", initial.get("target_date"));
        assertThat(candidateIds(id)).containsExactly(first, removed, second);

        String date = LocalDate.now(KST).plusDays(18).toString();
        var replacement = patchCandidates(second, first, added).put("note", "새 메모").put("occasion", "새 상황").put("targetDate", date);
        mvc.perform(asOwner(patchRequest(id, replacement))).andExpect(status().isNoContent());
        assertThat(requestFields(id)).containsEntry("title", "새 제목").containsEntry("note", "새 메모")
                .containsEntry("occasion", "새 상황").containsEntry("target_date", date);
        assertThat(candidateIds(id)).containsExactly(second, first, added);
        assertThat(requestItem(id, first)).isEqualTo(firstLink);
        assertThat(requestItem(id, second)).isEqualTo(secondLink);
        assertThat(proposalRows(id)).isEqualTo(invitations);

        mvc.perform(asOwner(patchRequest(id, json.createObjectNode().putNull("note").putNull("occasion"))))
                .andExpect(status().isNoContent());
        assertThat(requestFields(id)).containsEntry("title", "새 제목").containsEntry("note", null)
                .containsEntry("occasion", null).containsEntry("target_date", date);
        mvc.perform(get(detail(id)).session(memberSession(friend))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].requestItemId").value(Long.toString(secondLink)))
                .andExpect(jsonPath("$.items[1].requestItemId").value(Long.toString(firstLink)))
                .andExpect(jsonPath("$.items[2].closetItemId").value(Long.toString(added)));
    }

    @Test
    void patchRejectsInvalidDateAndMixedIneligibleCandidatesWithoutUpdatingAnything() throws Exception {
        long friend = user();
        long first = item(owner, "CONFIRMED", "Y", "Y", null);
        long good = item(owner, "CONFIRMED", "Y", "Y", null);
        long foreign = item(friend, "CONFIRMED", "Y", "Y", null);
        long unshared = item(owner, "CONFIRMED", "Y", "N", null);
        long hidden = item(owner, "CONFIRMED", "N", "Y", null);
        long draft = item(owner, "DRAFT", "Y", "Y", null);
        long id = seedRequest(friend, first);
        var initial = requestFields(id);
        long firstLink = requestItem(id, first);

        for (long bad : List.of(foreign, unshared, hidden, draft, Long.MAX_VALUE)) {
            mvc.perform(asOwner(patchRequest(id, patchCandidates(good, bad).put("title", "저장되면 안 됨"))))
                    .andExpect(status().isNotFound());
        }
        for (var bad : List.of(patchCandidates(), patchCandidates(good, good), json.createObjectNode().putNull("closetItemIds"),
                json.createObjectNode().putNull("targetDate"),
                json.createObjectNode().put("targetDate", LocalDate.now(KST).minusDays(1).toString()))) {
            mvc.perform(asOwner(patchRequest(id, bad.put("title", "저장되면 안 됨")))).andExpect(status().isBadRequest());
        }
        assertThat(requestFields(id)).isEqualTo(initial);
        assertThat(candidateIds(id)).containsExactly(first);
        assertThat(requestItem(id, first)).isEqualTo(firstLink);
    }

    @Test
    void patchRejectsDateAndCandidateChangesAfterActualSubmissionButAllowsTitle() throws Exception {
        long friend = user();
        long first = item(owner, "CONFIRMED", "Y", "Y", null);
        long second = item(owner, "CONFIRMED", "Y", "Y", null);
        long id = seedRequest(friend, first);
        long link = requestItem(id, first);
        submitFixture(id, link);
        var initial = requestFields(id);
        var submitted = proposalRows(id);

        mvc.perform(asOwner(patchRequest(id, patchCandidates(second).put("title", "저장되면 안 됨"))))
                .andExpect(status().isConflict());
        mvc.perform(asOwner(patchRequest(id, json.createObjectNode().put("title", "저장되면 안 됨")
                .put("targetDate", LocalDate.now(KST).plusDays(18).toString())))).andExpect(status().isConflict());
        assertThat(requestFields(id)).isEqualTo(initial);
        assertThat(candidateIds(id)).containsExactly(first);
        assertThat(requestItem(id, first)).isEqualTo(link);

        mvc.perform(asOwner(patchRequest(id, json.createObjectNode().put("title", "수정 가능")))).andExpect(status().isNoContent());
        assertThat(requestFields(id)).containsEntry("title", "수정 가능").containsEntry("target_date", initial.get("target_date"));
        assertThat(proposalRows(id)).isEqualTo(submitted);
    }

    @Test
    void patchAndDeleteRequireLoginCsrfAndRequestOwnership() throws Exception {
        long friend = user();
        long id = seedRequest(friend, item(owner, "CONFIRMED", "Y", "Y", null));
        var title = json.createObjectNode().put("title", "저장되면 안 됨");
        var initial = requestFields(id);
        mvc.perform(patchRequest(id, title)).andExpect(status().isUnauthorized());
        mvc.perform(delete(detail(id))).andExpect(status().isUnauthorized());
        mvc.perform(patchRequest(id, title).session(member)).andExpect(status().isForbidden());
        mvc.perform(delete(detail(id)).session(member).header(CSRF, "wrong-token")).andExpect(status().isForbidden());
        for (long nonOwner : List.of(friend, user())) {
            var viewer = memberSession(nonOwner);
            String token = mvc.perform(get("/api/auth/me").session(viewer)).andExpect(status().isOk())
                    .andReturn().getResponse().getHeader(CSRF);
            mvc.perform(patchRequest(id, title).session(viewer).header(CSRF, token)).andExpect(status().isNotFound());
            mvc.perform(delete(detail(id)).session(viewer).header(CSRF, token)).andExpect(status().isNotFound());
        }
        mvc.perform(asOwner(patchRequest(Long.MAX_VALUE, title))).andExpect(status().isNotFound());
        mvc.perform(asOwner(delete(detail(Long.MAX_VALUE)))).andExpect(status().isNotFound());
        assertThat(requestFields(id)).isEqualTo(initial);
    }

    @Test
    void patchAndDeleteRejectClosedAndLegacyUndatedRequests() throws Exception {
        long friend = user();
        long id = seedRequest(friend, item(owner, "CONFIRMED", "Y", "Y", null));
        for (LocalDate date : new LocalDate[]{LocalDate.now(KST).minusDays(1), null}) {
            db.update("UPDATE public.outfit_requests SET target_date = ? WHERE request_id = ?", date, id);
            var initial = requestFields(id);
            mvc.perform(asOwner(patchRequest(id, json.createObjectNode().put("title", "저장되면 안 됨")
                    .put("targetDate", LocalDate.now(KST).plusDays(18).toString())))).andExpect(status().isConflict());
            mvc.perform(asOwner(delete(detail(id)))).andExpect(status().isConflict());
            assertThat(requestFields(id)).isEqualTo(initial);
        }
    }

    @Test
    void deletePreservesRowsButHidesTheRequestAndImageFromEveryone() throws Exception {
        long friend = user();
        long closetItem = item(owner, "CONFIRMED", "Y", "Y", "items/" + owner + "/cancel.webp");
        long id = seedRequest(friend, closetItem);
        long candidate = requestItem(id, closetItem);
        submitFixture(id, candidate);
        var submitted = proposalRows(id);
        var initial = requestFields(id);
        var recipient = memberSession(friend);
        assertThat(listIds(member, "sent")).containsExactly(id);
        assertThat(listIds(recipient, "received")).containsExactly(id);

        mvc.perform(asOwner(delete(detail(id)))).andExpect(status().isNoContent()).andExpect(content().string(""));
        var cancelled = requestFields(id);
        assertThat(cancelled.get("cancelled_at")).isNotNull();
        for (String column : List.of("title", "note", "occasion", "target_date")) {
            assertThat(cancelled).containsEntry(column, initial.get(column));
        }
        assertThat(candidateIds(id)).containsExactly(closetItem);
        assertThat(requestItem(id, closetItem)).isEqualTo(candidate);
        assertThat(proposalRows(id)).isEqualTo(submitted);
        assertThat(db.queryForList("SELECT request_item_id FROM public.outfit_proposal_items WHERE request_id = ?", Long.class, id))
                .containsExactly(candidate);
        assertThat(listIds(member, "sent")).isEmpty();
        assertThat(listIds(recipient, "received")).isEmpty();
        for (var viewer : List.of(member, recipient)) {
            mvc.perform(get(detail(id)).session(viewer)).andExpect(status().isNotFound());
            mvc.perform(conditional(image(id, candidate)).session(viewer)).andExpect(status().isNotFound());
        }
        mvc.perform(asOwner(delete(detail(id)))).andExpect(status().isNotFound());
        mvc.perform(asOwner(patchRequest(id, json.createObjectNode().put("title", "저장되면 안 됨"))))
                .andExpect(status().isNotFound());
        assertThat(requestFields(id)).isEqualTo(cancelled);
        verifyNoInteractions(blobs);
    }

    @Test
    void patchWaitingOnFirstSubmissionRechecksTheLockAfterCommit(@Autowired PlatformTransactionManager manager) throws Exception {
        long friend = user();
        long first = item(owner, "CONFIRMED", "Y", "Y", null);
        long replacement = item(owner, "CONFIRMED", "Y", "Y", null);
        long id = seedRequest(friend, first);
        long candidate = requestItem(id, first);
        try (var worker = Executors.newSingleThreadExecutor()) {
            var result = new TransactionTemplate(manager).execute(tx -> {
                db.queryForObject("SELECT request_id FROM public.outfit_requests WHERE request_id = ? FOR UPDATE", Long.class, id);
                int blocker = db.queryForObject("SELECT pg_backend_pid()", Integer.class);
                submitFixture(id, candidate);
                var waiting = worker.submit(() -> mvc.perform(asOwner(patchRequest(id, patchCandidates(replacement))))
                        .andReturn().getResponse().getStatus());
                await().atMost(Duration.ofSeconds(5)).until(() -> db.queryForObject("""
                        SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                            WHERE datname = current_database() AND ? = ANY (pg_blocking_pids(pid)))
                        """, Boolean.class, blocker));
                return waiting;
            });
            assertThat(result.get(5, TimeUnit.SECONDS)).isEqualTo(409);
        }
        assertThat(candidateIds(id)).containsExactly(first);
        assertThat(requestItem(id, first)).isEqualTo(candidate);
        assertThat(db.queryForObject("SELECT submitted_at IS NOT NULL FROM public.outfit_proposals WHERE request_id = ?", Boolean.class, id))
                .isTrue();
    }

    @Test
    void finalWriteRejectsNewlyClosedStoredDateAndRollsBackCandidateChanges() throws Exception {
        long first = item(owner, "CONFIRMED", "Y", "Y", null);
        long replacement = item(owner, "CONFIRMED", "Y", "Y", null);
        long id = seedRequest(user(), first);
        long firstLink = requestItem(id, first);
        var original = requestFields(id);
        var newDate = LocalDate.now(KST).plusDays(18);
        doAnswer(call -> {
            assertThat(candidateIds(id)).containsExactly(replacement);
            closeStoredDate(id);
            return call.callRealMethod();
        }).when(requests).patch(id, null, newDate, false, null, false, null);
        doAnswer(call -> {
            closeStoredDate(id);
            return call.callRealMethod();
        }).when(requests).cancel(id);

        mvc.perform(asOwner(patchRequest(id, patchCandidates(replacement).put("targetDate", newDate.toString()))))
                .andExpect(status().isConflict());
        assertThat(candidateIds(id)).containsExactly(first);
        assertThat(requestItem(id, first)).isEqualTo(firstLink);
        assertThat(requestFields(id)).isEqualTo(original);

        mvc.perform(asOwner(delete(detail(id)))).andExpect(status().isConflict());
        assertThat(requestFields(id)).isEqualTo(original);
    }

    @Test
    void finalPatchRejectsNewlyStaleNewDateWhileStoredDateIsOpenAndRollsBackChanges() throws Exception {
        long first = item(owner, "CONFIRMED", "Y", "Y", null);
        long removed = item(owner, "CONFIRMED", "Y", "Y", null);
        long second = item(owner, "CONFIRMED", "Y", "Y", null);
        long added = item(owner, "CONFIRMED", "Y", "Y", null);
        long id = seedRequest(user(), first, removed, second);
        var originalFields = requestFields(id);
        var originalCandidates = candidateRows(id);
        var newDate = LocalDate.now(KST).plusDays(1);
        var finalDbDate = newDate.plusDays(1);
        assertThat(LocalDate.parse((String) originalFields.get("target_date"))).isAfter(finalDbDate);
        String title = "새 제목";
        doAnswer(call -> {
            assertThat(candidateIds(id)).containsExactly(second, first, added);
            // Simulate midnight only for the final SQL, on this transaction's own connection.
            db.execute("CREATE SCHEMA patch_deadline_test");
            db.execute("""
                    CREATE FUNCTION patch_deadline_test.clock_timestamp() RETURNS timestamptz LANGUAGE sql VOLATILE
                    AS $$ SELECT TIMESTAMPTZ '%s 00:00:00+09' $$
                    """.formatted(finalDbDate));
            db.execute("SET LOCAL search_path TO patch_deadline_test, pg_catalog, public");
            var updated = call.callRealMethod();
            db.execute("DROP SCHEMA patch_deadline_test CASCADE");
            return updated;
        }).when(requests).patch(id, title, newDate, false, null, false, null);

        mvc.perform(asOwner(patchRequest(id, patchCandidates(second, first, added).put("title", title)
                        .put("targetDate", newDate.toString()))))
                .andExpect(status().isConflict());
        assertThat(candidateRows(id)).isEqualTo(originalCandidates);
        assertThat(requestFields(id)).isEqualTo(originalFields);
    }

    // Simulate expiry after the service checks by changing only this row inside the in-flight transaction.
    private void closeStoredDate(long id) {
        db.update("""
                UPDATE public.outfit_requests SET target_date = (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date - 1
                WHERE request_id = ?
                """, id);
    }

    private long seedRequest(long friend, long... items) {
        relate(owner, friend, "MADE");
        long id = db.queryForObject("""
                INSERT INTO public.outfit_requests(requester_id, title, target_date, occasion, note)
                VALUES (?, '기존 제목', ?, '기존 상황', '기존 메모') RETURNING request_id
                """, Long.class, owner, LocalDate.now(KST).plusDays(10));
        db.update("INSERT INTO public.outfit_proposals(request_id, recipient_id) VALUES (?, ?)", id, friend);
        for (int i = 0; i < items.length; i++) {
            db.update("INSERT INTO public.outfit_request_items(request_id, closet_item_id, position) VALUES (?, ?, ?)", id, items[i], i + 1);
        }
        return id;
    }

    private void submitFixture(long id, long candidate) {
        long proposal = db.queryForObject("""
                UPDATE public.outfit_proposals SET submitted_at = now() WHERE request_id = ? RETURNING proposal_id
                """, Long.class, id);
        db.update("INSERT INTO public.outfit_proposal_items(request_id, proposal_id, request_item_id, position) VALUES (?, ?, ?, 1)",
                id, proposal, candidate);
    }

    private Map<String, Object> requestFields(long id) {
        return db.queryForMap("""
                SELECT title, note, occasion, target_date::text AS target_date, updated_at, cancelled_at
                FROM public.outfit_requests WHERE request_id = ?
                """, id);
    }

    private List<Long> candidateIds(long id) {
        return db.queryForList("SELECT closet_item_id FROM public.outfit_request_items WHERE request_id = ? ORDER BY position", Long.class, id);
    }

    private List<Map<String, Object>> candidateRows(long id) {
        return db.queryForList("""
                SELECT request_item_id, closet_item_id, position
                FROM public.outfit_request_items WHERE request_id = ? ORDER BY position
                """, id);
    }

    private List<Map<String, Object>> proposalRows(long id) {
        return db.queryForList("SELECT * FROM public.outfit_proposals WHERE request_id = ? ORDER BY proposal_id", id);
    }

    private ObjectNode patchCandidates(long... items) {
        var body = json.createObjectNode();
        var candidates = body.putArray("closetItemIds");
        for (long item : items) {
            candidates.add(Long.toString(item));
        }
        return body;
    }

    private MockHttpServletRequestBuilder patchRequest(long id, JsonNode body) {
        return patch(detail(id)).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
    }

    private MockHttpServletRequestBuilder asOwner(MockHttpServletRequestBuilder write) {
        return write.session(member).header(CSRF, csrf);
    }

    private static void assertDeadline(JsonNode request, LocalDate date, boolean closed) {
        assertThat(Instant.parse(request.path("deadlineAt").asText())).isEqualTo(date.plusDays(1).atStartOfDay(KST).toInstant());
        assertThat(request.path("closed").isBoolean()).isTrue();
        assertThat(request.path("closed").asBoolean()).isEqualTo(closed);
    }

    private List<Long> listIds(MockHttpSession viewer, String box) throws Exception {
        var result = response(mvc.perform(get(PATH).param("box", box).session(viewer)).andExpect(status().isOk()));
        var requests = result.path("requests");
        assertThat(requests.isArray()).isTrue();
        return StreamSupport.stream(requests.spliterator(), false).map(node -> Long.parseLong(node.path("requestId").asText())).toList();
    }

    private long create(List<Long> people, List<Long> items) throws Exception {
        return create(body(LocalDate.now(KST).plusDays(10), people, items));
    }

    private long create(JsonNode body) throws Exception {
        return Long.parseLong(response(mvc.perform(write(body)).andExpect(status().isCreated())).path("requestId").asText());
    }

    private ObjectNode body(LocalDate date, List<Long> people, List<Long> items) {
        var body = json.createObjectNode().put("title", "코디 부탁").put("targetDate", date == null ? null : date.toString());
        var recipients = body.putArray("recipientIds");
        var candidates = body.putArray("closetItemIds");
        people.forEach(id -> recipients.add(Long.toString(id)));
        items.forEach(id -> candidates.add(Long.toString(id)));
        return body;
    }

    private MockHttpServletRequestBuilder write(JsonNode body) {
        return post(PATH).session(member).header(CSRF, csrf)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
    }

    private static MockHttpServletRequestBuilder conditional(String url) {
        return get(url).header("If-None-Match", "*").header("If-Modified-Since", "Thu, 31 Dec 2099 00:00:00 GMT");
    }

    private JsonNode response(ResultActions result) throws Exception {
        return json.readTree(result.andReturn().getResponse().getContentAsByteArray());
    }

    private long user() {
        return db.queryForObject("""
                INSERT INTO public.user_info(auth_provider, provider_user_id, nick_name)
                VALUES ('GOOGLE', ?, 'member') RETURNING id
                """, Long.class, UUID.randomUUID().toString());
    }

    private void relate(long from, long to, String status) {
        db.update("INSERT INTO public.friend_relations(requester_id, recipient_id, status) VALUES (?, ?, ?)", from, to, status);
    }

    private long item(long owner, String status, String visible, String shared, String key) {
        return db.queryForObject("""
                INSERT INTO public.closet_items(user_id, name, category, color, status, disp_yn, share_yn, image_blob)
                VALUES (?, 'shirt', 'TOP', 'black', ?, ?, ?, ?) RETURNING id
                """, Long.class, owner, status, visible, shared, key);
    }

    private long requestItem(long id, long item) {
        return db.queryForObject("SELECT request_item_id FROM public.outfit_request_items WHERE request_id = ? AND closet_item_id = ?",
                Long.class, id, item);
    }

    private static String detail(long id) {
        return PATH + "/" + id;
    }

    private static String image(long id, long requestItem) {
        return detail(id) + "/items/" + requestItem + "/image";
    }
}
