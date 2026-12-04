package com.clueless.closet.service;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Stream;

import com.clueless.closet.service.FashionTrendService.Entry;
import com.clueless.closet.service.FashionTrendService.Status;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

class FashionTrendServiceTest {

    private static final LocalDate END = LocalDate.parse("2026-11-30");
    private static final LocalDate START = END.minusDays(13);
    private static final ObjectMapper JSON = new ObjectMapper();
    private final TestClock clock = new TestClock();
    private final NaverShoppingInsightClient upstream = mock(NaverShoppingInsightClient.class);
    private final FashionTrendService service = new FashionTrendService(upstream, clock);

    @BeforeEach
    void credentials() {
        when(upstream.hasCredentials()).thenReturn(true);
    }

    @Test
    void disabledAndPreparingReadsNeverContactUpstream() {
        var disabled = new FashionTrendService(null, clock).current();
        assertThat(disabled.status()).isEqualTo(Status.DISABLED);
        assertThat(disabled.expiresAt()).isNull();
        var preparing = service.current();
        assertThat(preparing.status()).isEqualTo(Status.PREPARING);
        assertThat(preparing.expiresAt()).isNull();
        verifyNoInteractions(upstream);
    }

    @Test
    void refreshWithoutCredentialsNeverFetches() {
        when(upstream.hasCredentials()).thenReturn(false);
        service.refresh();
        verify(upstream).hasCredentials();
        verifyNoMoreInteractions(upstream);
        assertThat(service.current().status()).isEqualTo(Status.PREPARING);
    }

    @Test
    void ranksWithinKeywordAcrossSixBatchesWithStableTiesAndCapsBothLists() throws InterruptedException {
        var candidates = new ArrayList<String>();
        var requests = new AtomicInteger();
        when(upstream.fetch(any(), any(), anyList())).thenAnswer(call -> {
            int batch = requests.getAndIncrement();
            LocalDate start = call.getArgument(0), end = call.getArgument(1);
            List<String> words = call.getArgument(2);
            assertThat(start).isEqualTo(START);
            assertThat(end).isEqualTo(END);
            assertThat(words).hasSize(5);
            candidates.addAll(words);
            ObjectNode body = response(start, end);
            // 제공자 응답의 순서를 뒤집고 배치마다 스케일을 바꿔도 동률은 후보 순서 그대로다.
            for (String word : words.reversed()) {
                double prior = batch + 5;
                series(body, word, start, prior, batch % 2 == 0 ? prior * 1.5 : prior * .5);
            }
            return body;
        });
        service.refresh();
        var result = service.current();
        assertThat(result.status()).isEqualTo(Status.READY);
        assertThat(result.asOf()).isEqualTo(END);
        assertThat(candidates).hasSize(30).doesNotHaveDuplicates();
        assertThat(result.falling()).extracting(Entry::keyword)
                .containsExactlyElementsOf(Stream.concat(candidates.subList(5, 10).stream(), candidates.subList(15, 16).stream()).toList());
        assertThat(result.rising()).extracting(Entry::keyword)
                .containsExactlyElementsOf(Stream.concat(candidates.subList(0, 5).stream(), candidates.subList(10, 11).stream()).toList());
        assertThat(result.rising()).allSatisfy(entry -> assertThat(entry.changePercent()).isEqualByComparingTo("50"));
        assertThat(result.falling()).allSatisfy(entry -> assertThat(entry.changePercent()).isEqualByComparingTo("-50"));
        assertThatThrownBy(() -> result.rising().clear()).isInstanceOf(UnsupportedOperationException.class);
        service.refresh();
        assertThat(requests.get()).isEqualTo(6);
    }

    @Test
    void missingDayAndZeroBaselineAreExcludedButObservedZeroAndFlatSeriesAreHandled() throws InterruptedException {
        var requests = new AtomicInteger();
        var first = new ArrayList<String>();
        when(upstream.fetch(any(), any(), anyList())).thenAnswer(call -> {
            LocalDate start = call.getArgument(0);
            ObjectNode body = response(start, call.getArgument(1));
            List<String> words = call.getArgument(2);
            if (requests.getAndIncrement() == 0) {
                first.addAll(words);
                series(body, words.get(0), start, 0, 10);
                series(body, words.get(1), start, 10, 0);
                series(body, words.get(2), start, 10, 20).remove(13);
                series(body, words.get(3), start, 10, 10);
                series(body, words.get(4), start, 10, 20);
            } else {
                words.forEach(word -> series(body, word, start, 10, 10));
            }
            return body;
        });
        service.refresh();
        var result = service.current();
        assertThat(result.status()).isEqualTo(Status.READY);
        assertThat(result.rising()).singleElement().satisfies(entry -> {
            assertThat(entry.keyword()).isEqualTo(first.get(4));
            assertThat(entry.changePercent()).isEqualByComparingTo("100");
        });
        assertThat(result.falling()).singleElement().satisfies(entry -> {
            assertThat(entry.keyword()).isEqualTo(first.get(1));
            assertThat(entry.changePercent()).isEqualByComparingTo("-100");
        });
    }

    @Test
    void usesRequestedTitleWhenHubKeywordMetadataDoesNotEchoTheSearchTerm() throws InterruptedException {
        var first = new ArrayList<String>();
        when(upstream.fetch(any(), any(), anyList())).thenAnswer(call -> {
            LocalDate start = call.getArgument(0);
            ObjectNode body = response(start, call.getArgument(1));
            List<String> words = call.getArgument(2);
            boolean firstBatch = first.isEmpty();
            if (firstBatch) first.addAll(words);
            for (String word : words.reversed()) {
                var data = series(body, word, start, 20, firstBatch ? 40 : 20);
                if (firstBatch && word.equals(first.get(1))) data.remove(6);
            }
            body.path("results").forEach(result -> ((ArrayNode) result.path("keyword")).set(0, "synthetic-metadata"));
            return body;
        });
        service.refresh();
        var result = service.current();
        assertThat(result.status()).isEqualTo(Status.READY);
        assertThat(result.asOf()).isEqualTo(END);
        assertThat(result.rising()).extracting(Entry::keyword).containsExactly(first.get(0), first.get(2), first.get(3), first.get(4));
        assertThat(result.rising()).allSatisfy(entry -> assertThat(entry.changePercent()).isEqualByComparingTo("100"));
        assertThat(result.falling()).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"outside", "duplicate", "bad-date", "ratio", "wrong-title", "duplicate-title", "missing-result",
            "keyword-shape", "keyword-cardinality", "window", "incomplete"})
    void badRefreshKeepsLastSnapshotUntilExpiry(String failure) throws InterruptedException {
        when(upstream.fetch(any(), any(), anyList())).thenAnswer(call -> {
            LocalDate start = call.getArgument(0), end = call.getArgument(1);
            ObjectNode body = response(start, end);
            List<String> words = call.getArgument(2);
            words.forEach(word -> series(body, word, start, 10, 20));
            if (!end.equals(END)) {
                var results = (ArrayNode) body.path("results");
                var result = (ObjectNode) results.get(0);
                var day = (ObjectNode) result.path("data").get(0);
                switch (failure) {
                    case "outside" -> day.put("period", start.minusDays(1).toString());
                    case "duplicate" -> day.put("period", start.plusDays(1).toString());
                    case "bad-date" -> day.put("period", "2026-11-31");
                    case "ratio" -> day.put("ratio", 101);
                    case "wrong-title" -> result.put("title", "unexpected");
                    case "duplicate-title" -> result.put("title", words.get(1));
                    case "missing-result" -> results.remove(0);
                    case "keyword-shape" -> result.put("keyword", "synthetic-metadata");
                    case "keyword-cardinality" -> result.putArray("keyword").add("one").add("two");
                    case "window" -> body.put("timeUnit", "week");
                    case "incomplete" -> results.forEach(value -> ((ArrayNode) value.path("data")).remove(13));
                    default -> throw new AssertionError(failure);
                }
            }
            return body;
        });
        service.refresh();
        var ready = service.current();
        assertThat(ready.status()).isEqualTo(Status.READY);
        var expiresAt = Instant.parse("2026-12-01T21:00:00Z");
        assertThat(ready.expiresAt()).isEqualTo(expiresAt);
        clock.now = Instant.parse("2026-12-01T15:00:00Z"); // 서울 자정
        service.refresh();
        var stale = service.current();
        assertThat(stale.status()).isEqualTo(Status.STALE);
        assertThat(stale.asOf()).isEqualTo(ready.asOf());
        assertThat(stale.expiresAt()).isEqualTo(expiresAt);
        assertThat(stale.rising()).isEqualTo(ready.rising());
        clock.now = expiresAt.minusMillis(1);
        assertThat(service.current().status()).isEqualTo(Status.STALE);
        clock.now = expiresAt;
        var expired = service.current();
        assertThat(expired.status()).isEqualTo(Status.EXPIRED);
        assertThat(expired.asOf()).isEqualTo(END);
        assertThat(expired.expiresAt()).isEqualTo(expiresAt);
        assertThat(expired.rising()).isEmpty();
        assertThat(expired.falling()).isEmpty();
    }

    @Test
    void concurrentRefreshIsSkippedWhileReadsRemainNonBlocking() throws Exception {
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var requests = new AtomicInteger();
        when(upstream.fetch(any(), any(), anyList())).thenAnswer(call -> {
            requests.incrementAndGet();
            entered.countDown();
            if (!release.await(5, TimeUnit.SECONDS)) throw new AssertionError("refresh not released");
            throw new IllegalStateException("mock failure");
        });
        try (var executor = Executors.newSingleThreadExecutor()) {
            var first = executor.submit(service::refresh);
            try {
                assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();
                assertThat(service.current().status()).isEqualTo(Status.PREPARING);
                service.refresh();
                assertThat(requests.get()).isEqualTo(1);
            } finally {
                release.countDown();
            }
            first.get(5, TimeUnit.SECONDS);
        }
        service.refresh();
        assertThat(requests.get()).isEqualTo(2);
    }

    private static ObjectNode response(LocalDate start, LocalDate end) {
        var body = JSON.createObjectNode().put("startDate", start.toString()).put("endDate", end.toString()).put("timeUnit", "date");
        body.putArray("results");
        return body;
    }

    private static ArrayNode series(ObjectNode body, String word, LocalDate start, double prior, double recent) {
        ObjectNode result = ((ArrayNode) body.path("results")).addObject().put("title", word);
        result.putArray("keyword").add(word);
        var days = result.putArray("data");
        for (int d = 0; d < 14; d++) days.addObject().put("period", start.plusDays(d).toString()).put("ratio", d < 7 ? prior : recent);
        return days;
    }

    private static class TestClock extends Clock {
        private Instant now = Instant.parse("2026-11-30T21:00:00Z");
        @Override public Instant instant() { return now; }
        @Override public ZoneId getZone() { return ZoneId.of("Asia/Seoul"); }
        @Override public Clock withZone(ZoneId zone) { return Clock.fixed(now, zone); }
    }
}
