package com.clueless.closet.service;

import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import com.clueless.closet.repository.FriendRepository;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import static com.clueless.closet.service.FriendService.RelationStatus.FRIENDS;
import static com.clueless.closet.service.FriendService.RelationStatus.INCOMING_PENDING;
import static com.clueless.closet.service.FriendService.RelationStatus.NONE;
import static com.clueless.closet.service.FriendService.RelationStatus.OUTGOING_PENDING;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.awaitility.Awaitility.await;

// Use only a fresh, empty, disposable database on a loopback PostgreSQL cluster.
@EnabledIfEnvironmentVariable(named = "CLOSET_FRIEND_TEMP_POSTGRES_PORT", matches = "[0-9]+")
class FriendPostgresIntegrationTest {

    private static JdbcTemplate db;
    private static FriendService service;
    private static TransactionTemplate transactions;

    @BeforeAll
    static void createFixture() {
        int port = Integer.parseInt(System.getenv("CLOSET_FRIEND_TEMP_POSTGRES_PORT"));
        var source = new DriverManagerDataSource("jdbc:postgresql://127.0.0.1:" + port
                + "/closet_friends_test?sslmode=disable", "closet_test", "");
        db = new JdbcTemplate(source);
        service = new FriendService(new FriendRepository(JdbcClient.create(db)));
        transactions = new TransactionTemplate(new DataSourceTransactionManager(source));
        transactions.executeWithoutResult(tx -> db.execute("""
                CREATE TABLE public.user_info (
                    id bigint PRIMARY KEY, nick_name text, email text,
                    friend_tag text UNIQUE CHECK (friend_tag ~ '^[A-Za-z0-9]{8}$')
                );
                CREATE TABLE public.friend_relations (
                    relation_id bigint GENERATED ALWAYS AS IDENTITY (START WITH 9007199254740993) PRIMARY KEY,
                    requester_id bigint NOT NULL REFERENCES public.user_info(id),
                    recipient_id bigint NOT NULL REFERENCES public.user_info(id),
                    status text NOT NULL CHECK (status IN ('SEND', 'MADE', 'REJECT')),
                    created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
                    CHECK (requester_id <> recipient_id)
                );
                CREATE UNIQUE INDEX friend_relations_pair ON public.friend_relations
                    ((LEAST(requester_id, recipient_id)), (GREATEST(requester_id, recipient_id)));
                CREATE TABLE public.closet_items (
                    user_id bigint NOT NULL REFERENCES public.user_info(id), status text NOT NULL,
                    disp_yn char(1) NOT NULL DEFAULT 'Y' CHECK (disp_yn IN ('Y', 'N')),
                    share_yn char(1) NOT NULL DEFAULT 'N' CHECK (share_yn IN ('Y', 'N'))
                );
                """));
    }

    @Test
    void lookupRejectAndReverseRetryPreservePrivacyAndReuseTheRowWithNewTimestamp() {
        long a = member(1);
        long b = member(2);
        long third = member(3);
        var first = service.lookup(a, tag(b));
        assertThat(first).isEqualTo(new FriendService.Lookup("member-2", NONE));
        assertThat(relationCount(a)).isZero();
        assertThat(service.requests(a, false)).isEmpty();
        assertThat(service.requests(b, true)).isEmpty();

        long relation = send(a, b).relationId();
        assertThat(service.lookup(a, tag(b)).relationStatus()).isEqualTo(OUTGOING_PENDING);
        assertThat(service.lookup(b, tag(a)).relationStatus()).isEqualTo(INCOMING_PENDING);
        assertThat(service.requests(a, false)).singleElement().satisfies(request -> {
            assertThat(request.relationId()).isEqualTo(relation);
            assertThat(request.nickName()).isEqualTo("member-2");
        });
        assertThat(service.requests(b, true)).singleElement().satisfies(request ->
                assertThat(request.nickName()).isEqualTo("member-1"));
        assertThat(service.requests(a, true)).isEmpty();
        assertThat(service.requests(third, true)).isEmpty();
        missing(() -> service.resolve(a, relation, true));
        missing(() -> service.resolve(third, relation, false));
        missing(() -> service.cancel(third, relation));
        missing(() -> service.cancel(b, relation));
        missing(() -> service.unfriend(a, b));

        db.update("UPDATE public.friend_relations SET created_at = ?, updated_at = ? WHERE relation_id = ?",
                OffsetDateTime.parse("2001-01-01T00:00:00Z"), OffsetDateTime.parse("2001-01-01T00:00:00Z"), relation);
        service.resolve(b, relation, false);
        assertThat(service.requests(a, false)).isEmpty();
        assertThat(service.requests(b, true)).isEmpty();
        assertThat(service.lookup(a, tag(b))).isEqualTo(first);
        assertThat(db.queryForObject("SELECT updated_at > created_at FROM public.friend_relations WHERE relation_id = ?",
                Boolean.class, relation)).isTrue();
        var retry = send(b, a);
        assertThat(retry.relationStatus()).isEqualTo(OUTGOING_PENDING);
        assertThat(retry.relationId()).isNotNull().isNotEqualTo(relation);
        assertThat(relationCount(a)).isEqualTo(1);
        assertThat(service.requests(a, true)).singleElement().satisfies(request -> {
            assertThat(request.relationId()).isEqualTo(retry.relationId());
            assertThat(request.nickName()).isEqualTo("member-2");
            assertThat(request.requestedAt()).isAfter(OffsetDateTime.parse("2001-01-01T00:00:00Z"));
        });
        missing(() -> service.resolve(b, retry.relationId(), true));
        service.cancel(b, retry.relationId());
        assertThat(relationCount(a)).isZero();
    }

    @Test
    void sameDirectionRetryCannotBeResolvedOrCancelledWithTheOldId() {
        long a = member(6);
        long b = member(7);
        long oldId = send(a, b).relationId();
        service.resolve(b, oldId, false);

        var retry = send(a, b);
        assertThat(retry.relationStatus()).isEqualTo(OUTGOING_PENDING);
        assertThat(retry.relationId()).isNotNull().isNotEqualTo(oldId);
        long currentId = retry.relationId();
        var incoming = service.requests(b, true);
        var outgoing = service.requests(a, false);
        assertThat(incoming).singleElement().satisfies(request -> assertThat(request.relationId()).isEqualTo(currentId));
        assertThat(outgoing).singleElement().satisfies(request -> assertThat(request.relationId()).isEqualTo(currentId));

        missing(() -> service.resolve(b, oldId, true));
        missing(() -> service.resolve(b, oldId, false));
        missing(() -> service.cancel(a, oldId));
        assertThat(service.requests(b, true)).isEqualTo(incoming);
        assertThat(service.requests(a, false)).isEqualTo(outgoing);
        assertThat(relationCount(a)).isEqualTo(1);
        assertThat(db.queryForObject("SELECT status FROM public.friend_relations WHERE relation_id = ?",
                String.class, currentId)).isEqualTo("SEND");

        service.resolve(b, currentId, true);
        assertThat(service.lookup(a, tag(b)).relationStatus()).isEqualTo(FRIENDS);
        assertThat(service.requests(b, true)).isEmpty();
        assertThat(relationCount(a)).isEqualTo(1);
    }

    @Test
    void mixedCaseTagsUseExactDatabaseEquality() {
        long a = member(4);
        long b = member(5);
        db.update("UPDATE public.user_info SET friend_tag = ? WHERE id = ?", "FrND0005", b);

        assertThat(service.lookup(a, "FrND0005")).isEqualTo(new FriendService.Lookup("member-5", NONE));
        missing(() -> service.lookup(a, tag(b)));
    }

    @Test
    void onlyAcceptedFriendsAreListedAndOnlyTheirVisibleSharedItemsCount() {
        long a = member(11);
        long b = member(12);
        long third = member(13);
        long relation = send(a, b).relationId();
        assertThat(service.friends(a)).isEmpty();
        assertThat(service.friends(b)).isEmpty();
        service.resolve(b, relation, true);
        assertThat(service.lookup(a, tag(b)).relationStatus()).isEqualTo(FRIENDS);
        item(b, "CONFIRMED", "Y", "Y");
        item(b, "CONFIRMED", "Y", "Y");
        item(b, "CONFIRMED", "Y", "N");
        item(b, "CONFIRMED", "N", "Y");
        item(b, "DRAFT", "Y", "Y");
        item(third, "CONFIRMED", "Y", "Y");
        assertThat(service.friends(a)).containsExactly(new FriendRepository.Friend(b, "member-12", 2));
        assertThat(service.friends(b)).containsExactly(new FriendRepository.Friend(a, "member-11", 0));
        assertThat(service.friends(third)).isEmpty();
        missing(() -> service.cancel(a, relation));
        missing(() -> service.unfriend(a, relation));
        missing(() -> service.unfriend(third, b));
        service.unfriend(b, a);
        assertThat(service.friends(a)).isEmpty();
        assertThat(service.friends(b)).isEmpty();
    }

    @Test
    void concurrentOppositeSendsProduceOneRowAndTheLoserSeesIncomingPending() throws Exception {
        long a = member(21);
        long b = member(22);
        try (var executor = Executors.newSingleThreadExecutor()) {
            var blocked = transactions.execute(tx -> {
                assertThat(service.send(a, tag(b)).relationId()).isNotNull();
                return awaitBlocked(executor.submit(() -> send(b, a)), "INSERT INTO public.friend_relations%");
            });
            assertThat(blocked.get(5, TimeUnit.SECONDS)).isEqualTo(new FriendService.SendResult(null, INCOMING_PENDING));
        }
        assertThat(relationCount(a)).isEqualTo(1);
        assertThat(service.requests(a, false)).hasSize(1);
        assertThat(service.requests(b, true)).hasSize(1);
        assertThat(service.friends(a)).isEmpty();
    }

    @Test
    void cancellationWaitingForAcceptanceCannotDeleteTheMadeRow() throws Exception {
        long a = member(31);
        long b = member(32);
        long relation = send(a, b).relationId();
        try (var executor = Executors.newSingleThreadExecutor()) {
            var blocked = transactions.execute(tx -> {
                service.resolve(b, relation, true);
                return awaitBlocked(executor.submit((Callable<Void>) () -> {
                    missing(() -> service.cancel(a, relation));
                    return null;
                }), "DELETE FROM public.friend_relations%");
            });
            blocked.get(5, TimeUnit.SECONDS);
        }
        assertThat(relationCount(a)).isEqualTo(1);
        assertThat(service.friends(a)).containsExactly(new FriendRepository.Friend(b, "member-32", 0));
    }

    private static FriendService.SendResult send(long from, long to) {
        return transactions.execute(tx -> service.send(from, tag(to)));
    }

    private static long member(int id) {
        db.update("INSERT INTO public.user_info (id, nick_name, email, friend_tag) VALUES (?, ?, ?, ?)",
                id, "member-" + id, "private@example.invalid", tag(id));
        return id;
    }

    private static String tag(long id) {
        return "FRND%04d".formatted(id);
    }

    private static long relationCount(long id) {
        return db.queryForObject("SELECT count(*) FROM public.friend_relations WHERE requester_id = ? OR recipient_id = ?",
                Long.class, id, id);
    }

    private static void item(long userId, String status, String visible, String shared) {
        db.update("INSERT INTO public.closet_items (user_id, status, disp_yn, share_yn) VALUES (?, ?, ?, ?)",
                userId, status, visible, shared);
    }

    private static <T> Future<T> awaitBlocked(Future<T> future, String query) {
        await().atMost(Duration.ofSeconds(5)).until(() -> Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
                    AND wait_event_type = 'Lock' AND query LIKE ?)
                """, Boolean.class, query)));
        return future;
    }

    private static void missing(Runnable attempt) {
        assertThatThrownBy(attempt::run).isInstanceOfSatisfying(ResponseStatusException.class,
                failure -> assertThat(failure.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
    }
}
