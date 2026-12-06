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

import com.clueless.closet.service.FashionTrendService.Entry;
import com.clueless.closet.service.FashionTrendService.Status;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

@ExtendWith(OutputCaptureExtension.class)
class FashionTrendServiceTest {

    private static final String MEN = "50000169";
    private static final String WOMEN = "50000167";
    private static final LocalDate END = LocalDate.parse("2026-11-30");
    private static final LocalDate START = END.minusDays(14);
    private static final ObjectMapper JSON = new ObjectMapper();
    private final TestClock clock = new TestClock();
    private final NaverShoppingInsightClient upstream = mock(NaverShoppingInsightClient.class);
    private final FashionTrendService service = new FashionTrendService(upstream, clock);

    @BeforeEach
    void credentials() {
        when(upstream.hasCredentials()).thenReturn(true);
    }

    @Test
    void disabledAndPreparingReadsNeverContactUpstream(CapturedOutput output) {
        var disabled = new FashionTrendService(null, clock).current();
        assertThat(disabled.status()).isEqualTo(Status.DISABLED);
        assertThat(disabled.expiresAt()).isNull();
        var preparing = service.current();
        assertThat(preparing.status()).isEqualTo(Status.PREPARING);
        assertThat(preparing.expiresAt()).isNull();
        verifyNoInteractions(upstream);
        assertThat(summaries(output)).isEmpty();
    }

    @Test
    void refreshWithoutCredentialsNeverFetches(CapturedOutput output) {
        when(upstream.hasCredentials()).thenReturn(false);
        service.refresh();
        verify(upstream).hasCredentials();
        verifyNoMoreInteractions(upstream);
        assertThat(service.current().status()).isEqualTo(Status.PREPARING);
        assertThat(summaries(output)).isEmpty();
    }

    @Test
    void ranksCategoriesIndependentlyWithStableTiesAndCapsBothLists(CapturedOutput output) throws InterruptedException {
        var men = new ArrayList<String>();
        var women = new ArrayList<String>();
        var requests = new AtomicInteger();
        when(upstream.fetch(anyString(), any(), any(), anyList())).thenAnswer(call -> {
            int batch = requests.getAndIncrement();
            String category = call.getArgument(0);
            assertThat(category).isIn(MEN, WOMEN);
            LocalDate start = call.getArgument(1), end = call.getArgument(2);
            List<String> words = call.getArgument(3);
            assertThat(start).isEqualTo(START);
            assertThat(end).isEqualTo(END);
            assertThat(words).hasSizeBetween(1, 5);
            (MEN.equals(category) ? men : women).addAll(words);
            ObjectNode body = response(start, end);
            // 배치 스케일과 응답 순서를 바꿔도 동률은 후보 순서를 따른다.
            for (String word : words.reversed()) {
                double prior = batch + 5;
                series(body, word, start, prior, MEN.equals(category) ? prior * 1.5 : prior * 2);
            }
            return body;
        });
        service.refresh();
        var result = service.current();
        assertThat(result.status()).isEqualTo(Status.READY);
        assertThat(result.asOf()).isEqualTo(END);
        assertThat(result.men().asOf()).isEqualTo(END);
        assertThat(result.women().asOf()).isEqualTo(END);
        assertThat(men).hasSize(21).doesNotHaveDuplicates().doesNotContain("플리츠 스커트", "원피스", "뷔스티에");
        assertThat(women).hasSize(30).doesNotHaveDuplicates().containsAll(men).contains("플리츠 스커트", "원피스", "뷔스티에");
        assertThat(result.men().rising()).extracting(Entry::keyword).containsExactlyElementsOf(men.subList(0, 6));
        assertThat(result.women().rising()).extracting(Entry::keyword).containsExactlyElementsOf(women.subList(0, 6));
        assertThat(result.men().rising()).allSatisfy(entry -> assertThat(entry.changePercent()).isEqualByComparingTo("50"));
        assertThat(result.women().rising()).allSatisfy(entry -> assertThat(entry.changePercent()).isEqualByComparingTo("100"));
        assertThatThrownBy(() -> result.men().rising().clear()).isInstanceOf(UnsupportedOperationException.class);
        service.refresh();
        assertThat(requests.get()).isEqualTo(11);
        assertThat(summaries(output)).containsExactly(summary("men", 0, 0, 0, 0, 21, 6),
                summary("women", 0, 0, 0, 0, 30, 6));
    }

    @Test
    void missingDayAndZeroBaselineAreExcludedButObservedZeroAndFlatSeriesAreHandled(CapturedOutput output)
            throws InterruptedException {
        var requests = new AtomicInteger();
        var first = new ArrayList<String>();
        when(upstream.fetch(anyString(), any(), any(), anyList())).thenAnswer(call -> {
            LocalDate start = call.getArgument(1);
            ObjectNode body = response(start, call.getArgument(2));
            List<String> words = call.getArgument(3);
            switch (requests.getAndIncrement()) {
                case 0 -> {
                    first.addAll(words);
                    series(body, words.get(0), start, 0, 10);
                    series(body, words.get(1), start, 10, 0);
                    series(body, words.get(2), start, 0, 20).remove(14);
                    series(body, words.get(3), start, 100, 100);
                    series(body, words.get(4), start, 10, 20);
                }
                case 1 -> {
                    series(body, words.get(0), start, 10, 20).remove(6);
                    var missingBoth = series(body, words.get(1), start, 0, 20);
                    missingBoth.remove(14);
                    missingBoth.remove(6);
                    series(body, words.get(2), start, 99, 99.004); // +0.004...% rounds to 0.00%
                    series(body, words.get(3), start, 10, 10);
                    series(body, words.get(4), start, 10, 10);
                }
                default -> words.forEach(word -> series(body, word, start, 10, 10));
            }
            return body;
        });
        service.refresh();
        var result = service.current();
        assertThat(result.status()).isEqualTo(Status.READY);
        assertThat(result.men().rising()).singleElement().satisfies(entry -> {
            assertThat(entry.keyword()).isEqualTo(first.get(4));
            assertThat(entry.changePercent()).isEqualByComparingTo("100");
        });
        assertThat(result.women().rising()).isEmpty();
        assertThat(summaries(output)).containsExactly(summary("men", 1, 2, 1, 16, 1, 1),
                summary("women", 0, 0, 0, 30, 0, 0));
    }

    @Test
    void usesRequestedTitleWhenHubKeywordMetadataDoesNotEchoTheSearchTerm() throws InterruptedException {
        var first = new ArrayList<String>();
        when(upstream.fetch(anyString(), any(), any(), anyList())).thenAnswer(call -> {
            LocalDate start = call.getArgument(1);
            ObjectNode body = response(start, call.getArgument(2));
            List<String> words = call.getArgument(3);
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
        assertThat(result.men().rising()).extracting(Entry::keyword).containsExactly(first.get(0), first.get(2), first.get(3), first.get(4));
        assertThat(result.men().rising()).allSatisfy(entry -> assertThat(entry.changePercent()).isEqualByComparingTo("100"));
        assertThat(result.women().rising()).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {MEN, WOMEN, "both"})
    void validButIncomparableSeriesAreEmptyWithoutDiscardingOtherCategory(String empty, CapturedOutput output)
            throws InterruptedException {
        when(upstream.fetch(anyString(), any(), any(), anyList())).thenAnswer(call -> {
            String category = call.getArgument(0);
            LocalDate start = call.getArgument(1);
            ObjectNode body = response(start, call.getArgument(2));
            List<String> words = call.getArgument(3);
            boolean noComparable = category.equals(empty) || "both".equals(empty);
            for (String word : words) {
                var data = series(body, word, start, noComparable && MEN.equals(category) ? 0 : 10, 20);
                if (noComparable && WOMEN.equals(category)) {
                    data.remove(14);
                    data.remove(0); // 목표일만 결측이지만 전날 구간에는 필요한 첫날도 없다.
                }
            }
            return body;
        });
        service.refresh();
        var result = service.current();
        assertThat(result.status()).isEqualTo(Status.READY);
        assertThat(result.asOf()).isEqualTo(END);
        assertThat(result.expiresAt()).isEqualTo(clock.instant().plusSeconds(86400));
        assertThat(result.men().asOf()).isEqualTo(WOMEN.equals(empty) ? END : null);
        assertThat(result.women().asOf()).isEqualTo(MEN.equals(empty) ? END : null);
        assertThat(result.men().rising()).hasSize(WOMEN.equals(empty) ? 6 : 0)
                .allSatisfy(entry -> assertThat(entry.changePercent()).isEqualByComparingTo("100"));
        assertThat(result.women().rising()).hasSize(MEN.equals(empty) ? 6 : 0)
                .allSatisfy(entry -> assertThat(entry.changePercent()).isEqualByComparingTo("100"));
        assertThat(summaries(output)).containsExactly(
                WOMEN.equals(empty) ? summary("men", 0, 0, 0, 0, 21, 6) : summary("men", 0, 0, 21, 0, 0, 0),
                MEN.equals(empty) ? summary("women", 0, 0, 0, 0, 30, 6) : summary("women", 30, 0, 0, 0, 0, 0));
    }

    @ParameterizedTest
    @ValueSource(strings = {"outside", "duplicate", "bad-date", "ratio", "wrong-title", "duplicate-title", "missing-result",
            "keyword-shape", "keyword-cardinality", "window"})
    void badRefreshKeepsLastSnapshotUntilExpiry(String failure, CapturedOutput output) throws InterruptedException {
        var requests = new AtomicInteger();
        when(upstream.fetch(anyString(), any(), any(), anyList())).thenAnswer(call -> {
            requests.incrementAndGet();
            LocalDate start = call.getArgument(1), end = call.getArgument(2);
            ObjectNode body = response(start, end);
            List<String> words = call.getArgument(3);
            words.forEach(word -> series(body, word, start, 10, end.equals(END) ? 20 : 30));
            if (!end.equals(END) && WOMEN.equals(call.getArgument(0))) {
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
        assertThat(requests.get()).isEqualTo(11);
        clock.now = Instant.parse("2026-12-01T15:00:00Z"); // 서울 자정
        service.refresh();
        assertThat(requests.get()).isEqualTo(17); // 초기 11회 + 남성 5회 + 실패한 첫 여성 배치
        var stale = service.current();
        assertThat(stale.status()).isEqualTo(Status.STALE);
        assertThat(stale.asOf()).isEqualTo(ready.asOf());
        assertThat(stale.expiresAt()).isEqualTo(expiresAt);
        assertThat(stale.men()).isEqualTo(ready.men());
        assertThat(stale.women()).isEqualTo(ready.women());
        clock.now = expiresAt.minusMillis(1);
        assertThat(service.current().status()).isEqualTo(Status.STALE);
        clock.now = expiresAt;
        var expired = service.current();
        assertThat(expired.status()).isEqualTo(Status.EXPIRED);
        assertThat(expired.asOf()).isEqualTo(END);
        assertThat(expired.expiresAt()).isEqualTo(expiresAt);
        assertThat(expired.men().asOf()).isEqualTo(ready.men().asOf());
        assertThat(expired.women().asOf()).isEqualTo(ready.women().asOf());
        assertThat(expired.men().rising()).isEmpty();
        assertThat(expired.women().rising()).isEmpty();
        assertThat(summaries(output)).containsExactly(summary("men", 0, 0, 0, 0, 21, 6),
                summary("women", 0, 0, 0, 0, 30, 6));
    }

    @Test
    void concurrentRefreshIsSkippedWhileReadsRemainNonBlocking() throws Exception {
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var requests = new AtomicInteger();
        when(upstream.fetch(anyString(), any(), any(), anyList())).thenAnswer(call -> {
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

    static List<String> summaries(CapturedOutput output) {
        String prefix = "Fashion trends refreshed: ";
        return output.getAll().lines().filter(line -> line.contains(prefix))
                .map(line -> line.substring(line.indexOf(prefix) + prefix.length())).toList();
    }

    private static String summary(String category, int asOfOnly, int otherDates, int zeroPrior, int nonPositive, int positive, int returned) {
        return summary(END, category, asOfOnly, otherDates, zeroPrior, nonPositive, positive, returned);
    }

    static String summary(LocalDate target, String category, int asOfOnly, int otherDates, int zeroPrior, int nonPositive,
            int positive, int returned) {
        int comparable = nonPositive + positive;
        return summary(target, category, asOfOnly, otherDates, zeroPrior, nonPositive, positive, returned,
                comparable == 0 ? null : target, comparable, positive);
    }

    static String summary(LocalDate target, String category, int asOfOnly, int otherDates, int zeroPrior, int nonPositive,
            int positive, int returned, LocalDate selected, int selectedComparable, int selectedPositive) {
        return ("asOf=%s category=%s missingAsOfOnly=%d missingOtherDates=%d zeroPriorWeek=%d nonPositive=%d "
                + "positiveBeforeLimit=%d returned=%d selectedAsOf=%s selectedComparable=%d selectedPositiveBeforeLimit=%d")
                .formatted(target, category, asOfOnly, otherDates, zeroPrior, nonPositive, positive, returned,
                        selected, selectedComparable, selectedPositive);
    }

    static ObjectNode response(LocalDate start, LocalDate end) {
        var body = JSON.createObjectNode().put("startDate", start.toString()).put("endDate", end.toString()).put("timeUnit", "date");
        body.putArray("results");
        return body;
    }

    static ArrayNode series(ObjectNode body, String word, LocalDate start, double prior, double recent) {
        ObjectNode result = ((ArrayNode) body.path("results")).addObject().put("title", word);
        result.putArray("keyword").add(word);
        var days = result.putArray("data");
        for (int d = 0; d < 15; d++) days.addObject().put("period", start.plusDays(d).toString()).put("ratio", d < 8 ? prior : recent);
        return days;
    }

    static class TestClock extends Clock {
        volatile Instant now = Instant.parse("2026-11-30T21:00:00Z");
        @Override public Instant instant() { return now; }
        @Override public ZoneId getZone() { return ZoneId.of("Asia/Seoul"); }
        @Override public Clock withZone(ZoneId zone) { return Clock.fixed(now, zone); }
    }
}
