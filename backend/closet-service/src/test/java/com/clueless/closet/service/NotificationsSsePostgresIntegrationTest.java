package com.clueless.closet.service;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;

import jakarta.servlet.DispatcherType;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpFilter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextImpl;
import org.springframework.security.oauth2.core.oidc.OidcIdToken;
import org.springframework.security.oauth2.core.oidc.user.DefaultOidcUser;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import static com.clueless.closet.service.SseWireStream.assertEofWithoutEvents;
import static com.clueless.closet.service.SseWireStream.assertQuiet;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

// Apply backend/db/closet/schema.sql to the disposable PostgreSQL 17 loopback fixture before running.
@EnabledIfEnvironmentVariable(named = "CLOSET_SSE_TEMP_POSTGRES_PORT", matches = "[0-9]+")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "server.address=127.0.0.1", "server.servlet.session.cookie.name=JSESSIONID",
        "spring.datasource.username=closet_test", "spring.datasource.password=", "spring.sql.init.mode=never",
        "spring.datasource.hikari.data-source-properties.sslmode=disable", "spring.datasource.hikari.data-source-properties.sslrootcert=",
        "closet.security.google.client-id=", "closet.security.google.client-secret=", "closet.tidy.enabled=false",
        "naver.shopping-insight.enabled=false", "springdoc.api-docs.enabled=false", "springdoc.swagger-ui.enabled=false",
        "AZURE_STORAGE_CONNECTION_STRING=", "ML_API_URL=", "ML_API_KEY=", "KMA_SERVICE_KEY="
})
@Import(NotificationsSsePostgresIntegrationTest.HarnessConfiguration.class)
@Timeout(65)
class NotificationsSsePostgresIntegrationTest {
    private static final String STREAM = "/api/notifications/stream";
    private static final String ME = "/api/auth/me";
    private static final String FRIEND_REQUESTS = "/api/friend-requests";
    private static final String INCOMING = FRIEND_REQUESTS + "?direction=incoming";
    private static final String OUTFITS = "/api/community/outfit-requests";
    private static final String FIXTURE_SESSION = "/__sse-test/session";
    private static final String FIXTURE_SHORTEN = "/__sse-test/shorten-session";
    private static final String FIXTURE_GATE = "X-Sse-Test-Transaction";
    private static final String CSRF = "X-CSRF-TOKEN";
    private static final Duration FIRST_PING_TIMEOUT = Duration.ofSeconds(4);

    @LocalServerPort private int port;
    @Autowired private JdbcTemplate db;
    @Autowired private JsonMapper json;
    @Autowired private TransactionGates gates;
    private HttpClient client;

    @DynamicPropertySource
    static void postgres(DynamicPropertyRegistry registry) {
        int port = Integer.parseInt(System.getenv("CLOSET_SSE_TEMP_POSTGRES_PORT"));
        if (port < 1 || port > 65535) {
            throw new IllegalArgumentException("Invalid CLOSET_SSE_TEMP_POSTGRES_PORT");
        }
        String url = "jdbc:postgresql://127.0.0.1:" + port + "/closet_sse_test?sslmode=disable&gssEncMode=disable&connectTimeout=3";
        registry.add("spring.datasource.url", () -> url);
        registry.add("spring.datasource.hikari.jdbc-url", () -> url);
    }

    @BeforeEach
    void verifyFixture() {
        // PostgreSQL may see a bridge address inside the container, even though JDBC can only dial loopback.
        assertThat(db.queryForObject("""
                SELECT current_database() = 'closet_sse_test' AND current_user = 'closet_test'
                    AND current_setting('server_version_num')::int BETWEEN 170000 AND 179999
                    AND to_regclass('public.friend_relations') IS NOT NULL
                    AND to_regclass('public.outfit_proposals') IS NOT NULL
                """, Boolean.class)).as("disposable PostgreSQL 17 fixture with closet schema").isTrue();
        client = HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY).version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(Duration.ofSeconds(3)).build();
    }

    @AfterEach
    void closeClient() {
        if (client != null) {
            client.shutdownNow();
        }
    }

    @Test
    void authenticatesCookieAndFlushesImmediateAndPeriodicPing() throws Exception {
        rejectedStream(null);
        assertThat(headStreamReply(null).statusCode()).as("HEAD without a session cookie").isEqualTo(401);
        var user = user();
        var session = login(user);
        var head = headStreamReply(session);
        assertThat(head.statusCode()).as("HEAD with an authenticated session cookie").isEqualTo(405);
        assertThat(head.headers().allValues("Allow")).containsExactly("GET");

        long started = System.nanoTime();
        try (var stream = connect(session, "heartbeat")) {
            var first = stream.pingWithin(FIRST_PING_TIMEOUT);
            assertThat(Duration.ofNanos(first.receivedAt() - started)).isLessThan(FIRST_PING_TIMEOUT);
            var second = stream.pingWithin(Duration.ofSeconds(31));
            var interval = Duration.ofNanos(second.receivedAt() - first.receivedAt());
            assertThat(interval).isBetween(Duration.ofSeconds(15), Duration.ofSeconds(30));
            System.out.printf("SSE loopback ping: first=%d ms, interval=%d ms%n",
                    Duration.ofNanos(first.receivedAt() - started).toMillis(), interval.toMillis());
        }
    }

    @Test
    void sendsFreshRelationIdOnReverseRequestAndAcceptorUserIdOnlyToOriginalRequester() throws Exception {
        var a = login(user());
        var b = login(user());
        var outsider = login(user());
        try (var sa = open(a, "A"); var sb = open(b, "B"); var so = open(outsider, "outsider")) {
            String original = sendFriendRequest(a, b);
            expectEvent(sb, "friend-request", Map.of("relationId", original));
            assertThat(stringId(read(b, INCOMING).path("requests").get(0), "relationId")).isEqualTo(original);
            assertQuiet(sa, sb, so);

            write(a, "POST", FRIEND_REQUESTS, tag(b), 409);
            resolve(outsider, original, "accept", 404);
            resolve(b, original, "reject", 204);
            assertThat(read(b, INCOMING).path("requests")).isEmpty();
            assertQuiet(sa, sb, so);

            String reverse = sendFriendRequest(b, a);
            assertThat(reverse).isNotEqualTo(original);
            expectEvent(sa, "friend-request", Map.of("relationId", reverse));
            assertThat(stringId(read(a, INCOMING).path("requests").get(0), "relationId")).isEqualTo(reverse);
            resolve(a, original, "accept", 404);
            assertQuiet(sb, so);

            resolve(a, reverse, "accept", 204);
            expectEvent(sb, "friend-accepted", Map.of("friendId", a.user().id()));
            assertThat(stringId(read(b, "/api/friends").path("friends").get(0), "friendId")).isEqualTo(a.user().id());
            assertThat(read(a, INCOMING).path("requests")).isEmpty();
            resolve(a, reverse, "accept", 404);
            assertQuiet(sa, sb, so);
        }
    }

    @Test
    void notifiesAllInviteesThenOnlyFirstSubmissionsAndEachChangedSelection() throws Exception {
        var owner = login(user());
        var a = login(user());
        var b = login(user());
        var uninvited = login(user());
        for (var friend : new Session[]{a, b, uninvited}) {
            db.update("INSERT INTO public.friend_relations(requester_id, recipient_id, status) VALUES (?, ?, 'MADE')",
                    Long.parseLong(owner.user().id()), Long.parseLong(friend.user().id()));
        }
        String first = sharedItem(owner);
        String second = sharedItem(owner);
        try (var sw = open(owner, "owner"); var sa = open(a, "invitee A");
             var sb = open(b, "invitee B"); var su = open(uninvited, "uninvited friend")) {
            String request = stringId(json.readTree(write(owner, "POST", OUTFITS, """
                    {"title":"SSE outfit","targetDate":"%s","recipientIds":["%s","%s"],"closetItemIds":["%s","%s"]}
                    """.formatted(LocalDate.now(ZoneId.of("Asia/Seoul")).plusDays(3), a.user().id(), b.user().id(), first, second), 201).body()),
                    "requestId");
            for (var stream : new SseWireStream[]{sa, sb}) {
                expectEvent(stream, "outfit-request-received", Map.of("requestId", request));
            }
            for (var invitee : new Session[]{a, b}) {
                assertThat(stringId(read(invitee, OUTFITS + "?box=received").path("requests").get(0), "requestId"))
                        .isEqualTo(request);
            }
            assertThat(read(uninvited, OUTFITS + "?box=received").path("requests")).isEmpty();
            assertQuiet(sw, sa, sb, su);

            String detail = OUTFITS + "/" + request;
            var aDetail = read(a, detail);
            String pa = stringId(aDetail, "proposalId");
            String pb = stringId(read(b, detail), "proposalId");
            String item1 = stringId(aDetail.path("items").get(0), "requestItemId");
            String item2 = stringId(aDetail.path("items").get(1), "requestItemId");
            var aPayload = Map.of("requestId", request, "proposalId", pa);
            var bPayload = Map.of("requestId", request, "proposalId", pb);
            write(uninvited, "PUT", detail + "/proposals/" + pa, itemBody(item1), 404);
            submit(a, detail, pa, item1);
            expectEvent(sw, "proposal-submitted", aPayload);
            assertThat(read(owner, detail).path("proposalCount").intValue()).isEqualTo(1);
            assertQuiet(sw, sa, sb, su);

            submit(a, detail, pa, item1); // exact retry
            String submissionPath = detail + "/proposals/" + pa;
            write(a, "PUT", submissionPath, "{\"requestItemIds\":[\"%s\",\"%s\"]}".formatted(item1, item2), 204);
            write(a, "PUT", submissionPath, "{\"requestItemIds\":[\"%s\",\"%s\"]}".formatted(item2, item1), 204);
            var edited = read(owner, detail).path("proposals").get(0);
            assertThat(stringId(edited, "proposalId")).isEqualTo(pa);
            assertThat(edited.path("requestItemIds")).isEqualTo(json.valueToTree(java.util.List.of(item2, item1)));
            assertQuiet(sw, sa, sb, su);

            submit(b, detail, pb, item1);
            expectEvent(sw, "proposal-submitted", bPayload);
            assertThat(read(owner, detail).path("proposalCount").intValue()).isEqualTo(2);
            assertQuiet(sw, sa, sb, su);

            select(owner, detail, pa);
            expectEvent(sa, "proposal-selected", aPayload);
            assertSelected(owner, detail, pa);
            select(owner, detail, pa); // no new event for the current selection
            assertQuiet(sw, sa, sb, su);

            select(owner, detail, pb);
            expectEvent(sb, "proposal-selected", bPayload);
            assertSelected(owner, detail, pb);
            assertQuiet(sw, sa, sb, su);

            select(owner, detail, pa);
            expectEvent(sa, "proposal-selected", aPayload);
            assertSelected(owner, detail, pa);
            assertQuiet(sw, sa, sb, su);
        }
    }

    @Test
    void deliversToAllActiveConnectionsForTheRecipientAcrossSessions() throws Exception {
        var recipient = user();
        var first = login(recipient);
        var second = login(recipient);
        var sender = login(user());
        try (var a = open(first, "first device"); var b = open(second, "second device");
             var c = open(second, "second device extra tab"); var s = open(sender, "sender")) {
            String relation = sendFriendRequest(sender, first);
            var expected = Map.of("relationId", relation);
            for (var stream : new SseWireStream[]{a, b, c}) {
                expectEvent(stream, "friend-request", expected);
            }
            assertQuiet(a, b, c, s);
        }
    }

    @Test
    void waitsForActualCommitAndNeverPublishesRolledBackRequest() throws Exception {
        var sender = login(user());
        var recipient = login(user());
        try (var stream = open(recipient, "transaction recipient")) {
            for (boolean rollback : new boolean[]{true, false}) {
                String key = UUID.randomUUID().toString();
                var gate = new TransactionGate(rollback);
                gates.pending.put(key, gate);
                var response = client.sendAsync(request(FRIEND_REQUESTS, sender)
                        .header(FIXTURE_GATE, key).header(CSRF, sender.csrf()).header("Content-Type", "application/json")
                        .POST(HttpRequest.BodyPublishers.ofString(tag(recipient))).build(), HttpResponse.BodyHandlers.ofString());
                try {
                    assertThat(gate.staged.get(8, TimeUnit.SECONDS).status())
                            .as("write returned before fixture commits").isEqualTo(201);
                    assertThat(read(recipient, INCOMING).path("requests")).isEmpty();
                    assertQuiet(stream);
                } finally {
                    gate.release.countDown();
                    gates.pending.remove(key);
                }
                var result = response.get(8, TimeUnit.SECONDS);
                assertThat(result.statusCode()).isEqualTo(201);
                String relation = stringId(json.readTree(result.body()), "relationId");
                if (rollback) {
                    assertThat(read(recipient, INCOMING).path("requests")).isEmpty();
                } else {
                    expectEvent(stream, "friend-request", Map.of("relationId", relation));
                    assertThat(stringId(read(recipient, INCOMING).path("requests").get(0), "relationId")).isEqualTo(relation);
                }
                assertQuiet(stream);
            }
        }
    }

    @Test
    void acceptAndCancelRacePublishesOnlyWhenAcceptWins() throws Exception {
        for (boolean acceptWins : new boolean[]{true, false}) {
            var requester = login(user());
            var recipient = login(user());
            try (var senderStream = open(requester, "racing requester"); var recipientStream = open(recipient, "racing recipient")) {
                String relation = sendFriendRequest(requester, recipient);
                expectEvent(recipientStream, "friend-request", Map.of("relationId", relation));
                String path = FRIEND_REQUESTS + "/" + relation;
                String accept = "{\"action\":\"accept\"}";
                String key = UUID.randomUUID().toString();
                var gate = new TransactionGate(false);
                gates.pending.put(key, gate);
                var winner = client.sendAsync(raceRequest(acceptWins ? recipient : requester, path,
                        acceptWins ? accept : null).header(FIXTURE_GATE, key).build(), HttpResponse.BodyHandlers.discarding());
                CompletableFuture<HttpResponse<Void>> loser;
                try {
                    var staged = gate.staged.get(8, TimeUnit.SECONDS);
                    assertThat(staged.status()).isEqualTo(204);
                    loser = client.sendAsync(raceRequest(acceptWins ? requester : recipient, path,
                            acceptWins ? null : accept).build(), HttpResponse.BodyHandlers.discarding());
                    // Prove the losing HTTP request overlaps the winner in PostgreSQL, not just in the client.
                    await().atMost(Duration.ofSeconds(5)).until(() -> db.queryForObject("""
                            SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                                WHERE datname = current_database() AND ? = ANY(pg_blocking_pids(pid)))
                            """, Boolean.class, staged.backendPid()));
                    assertQuiet(senderStream, recipientStream);
                } finally {
                    gate.release.countDown();
                    gates.pending.remove(key);
                }
                assertThat(winner.get(8, TimeUnit.SECONDS).statusCode()).isEqualTo(204);
                assertThat(loser.get(8, TimeUnit.SECONDS).statusCode()).isEqualTo(404);
                if (acceptWins) {
                    expectEvent(senderStream, "friend-accepted", Map.of("friendId", recipient.user().id()));
                    assertThat(stringId(read(requester, "/api/friends").path("friends").get(0), "friendId"))
                            .isEqualTo(recipient.user().id());
                } else {
                    assertThat(read(requester, "/api/friends").path("friends")).isEmpty();
                }
                assertThat(read(recipient, INCOMING).path("requests")).isEmpty();
                assertQuiet(senderStream, recipientStream);
            }
        }
    }

    private HttpRequest.Builder raceRequest(Session actor, String path, String accept) {
        var builder = request(path, actor).header(CSRF, actor.csrf());
        return accept == null ? builder.DELETE() : builder.header("Content-Type", "application/json")
                .method("PATCH", HttpRequest.BodyPublishers.ofString(accept));
    }

    @Test
    void logoutAndIdleExpiryDoNotLeakToOldStreamsAndReconnectUsesExistingGet() throws Exception {
        var user = user();
        var loggedOut = login(user);
        var idle = login(user);
        var sender = login(user());
        try (var old = open(loggedOut, "logged-out session"); var expired = open(idle, "expiring session")) {
            write(loggedOut, "POST", "/api/auth/logout", null, 204);
            rejectedStream(loggedOut);

            assertThat(client.send(request(FIXTURE_SHORTEN, idle).GET().build(), HttpResponse.BodyHandlers.discarding())
                    .statusCode()).isEqualTo(204);
            Thread.sleep(Duration.ofMillis(1_500)); // idle expiration without using the expiring session again

            String whileDisconnected = sendFriendRequest(sender, loggedOut);
            // A push after invalidation must not leak, and both server responses must end cleanly.
            // Allow a full heartbeat window, without depending on the production worker's cleanup strategy.
            assertEofWithoutEvents(Duration.ofSeconds(35), old, expired);
            rejectedStream(idle);
            var active = login(user);
            try (var live = open(active, "new session after reconnect")) {
                assertQuiet(live); // notifications are not replayed; the existing GET supplies latest state
                assertThat(stringId(read(active, INCOMING).path("requests").get(0), "relationId")).isEqualTo(whileDisconnected);
                String newRequest = sendFriendRequest(login(user()), active);
                expectEvent(live, "friend-request", Map.of("relationId", newRequest));
                assertQuiet(live);
            }
        }
    }

    private User user() {
        String key = UUID.randomUUID().toString();
        // Distinct from relation IDs and outside JavaScript's safe integer range.
        long id = 9_007_199_254_740_993L + ThreadLocalRandom.current().nextLong(1L << 40);
        String tag = key.substring(0, 8);
        db.update("""
                INSERT INTO public.user_info(id, auth_provider, provider_user_id, nick_name, friend_tag)
                OVERRIDING SYSTEM VALUE VALUES (?, 'GOOGLE', ?, 'sse fixture', ?)
                """, id, key, tag);
        return new User(Long.toString(id), tag);
    }

    private String sharedItem(Session owner) {
        return db.queryForObject("""
                INSERT INTO public.closet_items(user_id, name, category, color, status, disp_yn, share_yn)
                VALUES (?, 'shirt', 'TOP', 'black', 'CONFIRMED', 'Y', 'Y') RETURNING id
                """, Long.class, Long.parseLong(owner.user().id())).toString();
    }

    private Session login(User user) throws Exception {
        var fixture = client.send(request(FIXTURE_SESSION, null).header("X-Sse-Test-User", user.id()).GET().build(),
                HttpResponse.BodyHandlers.discarding());
        assertThat(fixture.statusCode()).isEqualTo(204);
        String cookie = fixture.headers().firstValue("Set-Cookie").orElseThrow().split(";", 2)[0];
        assertThat(cookie).startsWith("JSESSIONID=");
        var me = client.send(request(ME, new Session(user, cookie, null)).GET().build(), HttpResponse.BodyHandlers.ofString());
        assertThat(me.statusCode()).isEqualTo(200);
        assertThat(stringId(json.readTree(me.body()), "id")).isEqualTo(user.id());
        String csrf = me.headers().firstValue(CSRF).orElseThrow();
        assertThat(csrf).isNotBlank();
        return new Session(user, cookie, csrf);
    }

    private void rejectedStream(Session session) throws Exception {
        var response = streamReply(session);
        try (var ignored = response.body()) {
            assertThat(response.statusCode()).isEqualTo(401);
        }
    }

    private SseWireStream open(Session session, String label) throws Exception {
        var stream = connect(session, label);
        try {
            stream.pingWithin(FIRST_PING_TIMEOUT);
            return stream;
        } catch (InterruptedException | AssertionError failure) {
            stream.close();
            throw failure;
        }
    }

    private SseWireStream connect(Session session, String label) throws Exception {
        var response = streamReply(session);
        try {
            assertThat(response.statusCode()).isEqualTo(200);
            var type = MediaType.parseMediaType(response.headers().firstValue("Content-Type").orElseThrow());
            assertThat(type.isCompatibleWith(MediaType.TEXT_EVENT_STREAM)).isTrue();
            assertThat(response.headers().allValues("Cache-Control")).anyMatch(value -> value.contains("no-store"));
            return new SseWireStream(response.body(), label);
        } catch (RuntimeException | AssertionError failure) {
            response.body().close();
            throw failure;
        }
    }

    private HttpResponse<Void> headStreamReply(Session session) throws IOException, InterruptedException {
        return client.send(request(STREAM, session).header("Accept", "text/event-stream")
                        .method("HEAD", HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.discarding());
    }

    private HttpResponse<InputStream> streamReply(Session session) throws IOException, InterruptedException {
        return client.send(request(STREAM, session).header("Accept", "text/event-stream").GET().build(),
                HttpResponse.BodyHandlers.ofInputStream());
    }

    private void expectEvent(SseWireStream stream, String event, Map<String, String> payload) throws InterruptedException {
        var frame = stream.event();
        assertThat(frame.lines()).as("only event and data fields (no id/retry/private fields)").hasSize(2);
        assertThat(frame.field("event")).isEqualTo(event);
        assertThat(json.readTree(frame.field("data"))).isEqualTo(json.valueToTree(payload));
    }

    private HttpRequest.Builder request(String path, Session session) {
        var builder = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path)).timeout(Duration.ofSeconds(12));
        if (session != null) {
            builder.header("Cookie", session.cookie());
        }
        return builder;
    }

    private JsonNode read(Session session, String path) throws Exception {
        var response = client.send(request(path, session).GET().build(), HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).as("GET %s", path).isEqualTo(200);
        return json.readTree(response.body());
    }

    private HttpResponse<String> write(Session session, String method, String path, String body, int status) throws Exception {
        var builder = request(path, session).header(CSRF, session.csrf());
        if (body != null) {
            builder.header("Content-Type", "application/json");
        }
        var response = client.send(builder.method(method, body == null ? HttpRequest.BodyPublishers.noBody()
                : HttpRequest.BodyPublishers.ofString(body)).build(), HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).as("%s %s", method, path).isEqualTo(status);
        return response;
    }

    private String sendFriendRequest(Session sender, Session recipient) throws Exception {
        return stringId(json.readTree(write(sender, "POST", FRIEND_REQUESTS, tag(recipient), 201).body()), "relationId");
    }

    private void resolve(Session actor, String relation, String action, int status) throws Exception {
        write(actor, "PATCH", FRIEND_REQUESTS + "/" + relation, "{\"action\":\"" + action + "\"}", status);
    }

    private void submit(Session actor, String detail, String proposal, String item) throws Exception {
        write(actor, "PUT", detail + "/proposals/" + proposal, itemBody(item), 204);
    }

    private void select(Session owner, String detail, String proposal) throws Exception {
        write(owner, "PUT", detail + "/selection", "{\"proposalId\":\"" + proposal + "\"}", 204);
    }

    private void assertSelected(Session owner, String detail, String proposal) throws Exception {
        assertThat(stringId(read(owner, detail), "selectedProposalId")).isEqualTo(proposal);
    }

    private static String itemBody(String item) {
        return "{\"requestItemIds\":[\"" + item + "\"]}";
    }

    private static String tag(Session recipient) {
        return "{\"friendTag\":\"" + recipient.user().tag() + "\"}";
    }

    private static String stringId(JsonNode json, String name) {
        assertThat(json).as("object containing %s", name).isNotNull();
        var value = json.path(name);
        assertThat(value.isString()).as("%s must be a string in %s", name, json).isTrue();
        return value.stringValue();
    }

    private record User(String id, String tag) { }
    private record Session(User user, String cookie, String csrf) { }
    private record StagedWrite(int status, int backendPid) { }

    private static final class TransactionGate {
        private final boolean rollback;
        private final CompletableFuture<StagedWrite> staged = new CompletableFuture<>();
        private final CountDownLatch release = new CountDownLatch(1);

        private TransactionGate(boolean rollback) {
            this.rollback = rollback;
        }
    }

    private static final class TransactionGates {
        private final Map<String, TransactionGate> pending = new ConcurrentHashMap<>();
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class HarnessConfiguration {
        @Bean
        TransactionGates transactionGates() {
            return new TransactionGates();
        }

        @Bean
        FilterRegistrationBean<HttpFilter> sseFixtureFilter(PlatformTransactionManager manager, JdbcTemplate db,
                TransactionGates gates) {
            var transaction = new TransactionTemplate(manager);
            var filter = new HttpFilter() {
                @Override
                protected void doFilter(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                        throws IOException, ServletException {
                    String path = request.getRequestURI();
                    if (FIXTURE_SESSION.equals(path)) {
                        long id = Long.parseLong(request.getHeader("X-Sse-Test-User"));
                        var now = Instant.now();
                        var claims = new OidcIdToken("synthetic", now, now.plusSeconds(300), Map.of("sub", "sse-test-" + id));
                        var user = new ClosetOidcUser(new DefaultOidcUser(AuthorityUtils.NO_AUTHORITIES, claims), id, false);
                        var context = new SecurityContextImpl(UsernamePasswordAuthenticationToken.authenticated(
                                user, null, AuthorityUtils.NO_AUTHORITIES));
                        request.getSession().setAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY, context);
                        response.setStatus(204);
                        return;
                    }
                    if (FIXTURE_SHORTEN.equals(path)) {
                        var session = request.getSession(false);
                        if (session == null) {
                            response.setStatus(401);
                            return;
                        }
                        session.setMaxInactiveInterval(1);
                        response.setStatus(204);
                        return;
                    }
                    String key = request.getHeader(FIXTURE_GATE);
                    if (key != null && (FRIEND_REQUESTS.equals(path) || path.startsWith(FRIEND_REQUESTS + "/"))) {
                        var gate = gates.pending.get(key);
                        if (gate == null) {
                            throw new IllegalStateException("Missing test transaction gate");
                        }
                        transaction.executeWithoutResult(status -> {
                            try {
                                int backendPid = db.queryForObject("SELECT pg_backend_pid()", Integer.class);
                                chain.doFilter(request, response);
                                gate.staged.complete(new StagedWrite(response.getStatus(), backendPid));
                                if (!gate.release.await(10, TimeUnit.SECONDS)) {
                                    throw new IllegalStateException("Timed out waiting to end test transaction");
                                }
                                if (gate.rollback) {
                                    status.setRollbackOnly();
                                }
                            } catch (IOException | ServletException | InterruptedException failure) {
                                gate.staged.completeExceptionally(failure);
                                if (failure instanceof InterruptedException) {
                                    Thread.currentThread().interrupt();
                                }
                                throw new IllegalStateException("Failed test transaction", failure);
                            }
                        });
                        return;
                    }
                    chain.doFilter(request, response);
                }
            };
            var registration = new FilterRegistrationBean<HttpFilter>(filter);
            registration.setOrder(-200); // fixture wraps the real filters and MVC; normal requests pass through unchanged
            registration.setAsyncSupported(true);
            registration.setDispatcherTypes(DispatcherType.REQUEST);
            registration.addUrlPatterns(FIXTURE_SESSION, FIXTURE_SHORTEN, FRIEND_REQUESTS, FRIEND_REQUESTS + "/*");
            return registration;
        }
    }
}
