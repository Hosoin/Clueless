package com.clueless.closet.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

@Service
public class FashionTrendService {

    static final String ZONE = "Asia/Seoul";
    private static final Duration TTL = Duration.ofHours(24);
    private static final int WEEK = 7;
    private static final int DAYS = WEEK * 2;
    private static final int FETCH_DAYS = DAYS + 1;
    private static final int BATCH = 5;
    private static final int LIMIT = 6;
    private static final Logger log = LoggerFactory.getLogger(FashionTrendService.class);
    // 홈 목업 키워드 11개를 먼저 재사용한다. 동률은 이 후보 순서를 따른다.
    private static final List<String> KEYWORDS = List.of(
            "오버핏 니트", "와이드 데님", "레더 재킷", "플리츠 스커트", "트렌치 코트", "뷔스티에",
            "카고 팬츠", "린넨 셔츠", "체크 셔츠", "스키니 진", "크롭 티셔츠", "니트", "카디건", "후드티", "맨투맨",
            "블라우스", "슬랙스", "원피스", "패딩", "점퍼", "청재킷", "바람막이", "린넨 원피스", "롱 스커트",
            "니트 조끼", "셔츠 원피스", "반바지", "레깅스", "트레이닝 팬츠", "반팔 티셔츠");
    private static final Set<String> WOMEN_ONLY = Set.of("플리츠 스커트", "뷔스티에", "크롭 티셔츠", "블라우스",
            "원피스", "린넨 원피스", "롱 스커트", "셔츠 원피스", "레깅스");
    private static final List<String> MEN_KEYWORDS = KEYWORDS.stream().filter(k -> !WOMEN_ONLY.contains(k)).toList();
    // https://datalab.naver.com/shoppingInsight/sKeyword.naver — 패션의류의 2분류 data-cid
    private static final String MEN_CLOTHING = "50000169";
    private static final String WOMEN_CLOTHING = "50000167";
    private static final Category EMPTY_CATEGORY = new Category(List.of(), null);

    private final NaverShoppingInsightClient upstream;
    private final Clock clock;
    private final AtomicBoolean refreshing = new AtomicBoolean();
    private final AtomicReference<Snapshot> cache = new AtomicReference<>();

    @Autowired
    FashionTrendService(Optional<NaverShoppingInsightClient> upstream) {
        this(upstream.orElse(null), Clock.system(ZoneId.of(ZONE)));
    }

    FashionTrendService(NaverShoppingInsightClient upstream, Clock clock) {
        this.upstream = upstream;
        this.clock = clock;
    }

    public Trends current() {
        if (upstream == null) return empty(Status.DISABLED, null);
        Instant now = clock.instant();
        Snapshot snapshot = snapshotAt(now);
        if (snapshot == null) return empty(Status.PREPARING, null);
        Status status = !now.isBefore(snapshot.expiresAt()) ? Status.EXPIRED
                : snapshot.targetDate().equals(yesterday(now)) ? Status.READY : Status.STALE;
        return new Trends(status, snapshot.targetDate(), snapshot.expiresAt(), snapshot.men(), snapshot.women());
    }

    private Snapshot snapshotAt(Instant now) {
        return cache.updateAndGet(snapshot -> snapshot == null || now.isBefore(snapshot.expiresAt())
                || (snapshot.men().rising().isEmpty() && snapshot.women().rising().isEmpty()) ? snapshot
                : new Snapshot(snapshot.targetDate(), snapshot.expiresAt(),
                        new Category(List.of(), snapshot.men().asOf()), new Category(List.of(), snapshot.women().asOf())));
    }

    private static Trends empty(Status status, LocalDate asOf) {
        return new Trends(status, asOf, null, EMPTY_CATEGORY, EMPTY_CATEGORY);
    }

    void refresh() {
        if (upstream == null || !refreshing.compareAndSet(false, true)) return;
        try {
            Instant now = clock.instant();
            LocalDate targetDate = yesterday(now);
            Snapshot previous = snapshotAt(now);
            if (previous != null && previous.targetDate().equals(targetDate) && now.isBefore(previous.expiresAt())) return;
            if (!upstream.hasCredentials()) {
                log.warn("Fashion trends refresh skipped: missing or invalid Shopping Insight credentials");
                return;
            }
            LocalDate start = targetDate.minusDays(FETCH_DAYS - 1);
            Ranking men = rising(MEN_CLOTHING, MEN_KEYWORDS, start, targetDate);
            Ranking women = rising(WOMEN_CLOTHING, KEYWORDS, start, targetDate);
            cache.set(new Snapshot(targetDate, clock.instant().plus(TTL), men.category(), women.category()));
            men.logSummary(targetDate, "men");
            women.logSummary(targetDate, "women");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (RuntimeException e) {
            // 예외 메시지·원인에는 상위 API 본문이나 요청 정보가 있을 수 있다.
            log.warn("Fashion trends refresh failed; retaining any unexpired snapshot");
        } finally {
            refreshing.set(false);
        }
    }

    private LocalDate yesterday(Instant now) {
        return now.atZone(clock.getZone()).toLocalDate().minusDays(1);
    }

    private Ranking rising(String category, List<String> keywords, LocalDate start, LocalDate targetDate)
            throws InterruptedException {
        var series = new HashMap<String, BigDecimal[]>();
        for (int i = 0; i < keywords.size(); i += BATCH) {
            List<String> batch = keywords.subList(i, Math.min(i + BATCH, keywords.size()));
            readBatch(upstream.fetch(category, start, targetDate, batch), start, targetDate, batch, series);
        }
        Window target = compare(keywords, series, 1);
        Window selected = target;
        LocalDate asOf = target.comparable() > 0 ? targetDate : null;
        if (asOf == null && target.missingAsOfOnly > 0) {
            Window previous = compare(keywords, series, 0);
            if (previous.recoveredLatestMissing) {
                selected = previous;
                asOf = targetDate.minusDays(1);
            }
        }
        var entries = selected.positive.stream().sorted(Comparator.comparing(Entry::changePercent).reversed()).limit(LIMIT).toList();
        return new Ranking(new Category(entries, asOf), target, selected);
    }

    private static void readBatch(JsonNode body, LocalDate start, LocalDate end, List<String> batch,
            Map<String, BigDecimal[]> series) {
        if (body == null || !start.toString().equals(body.path("startDate").stringValue(null))
                || !end.toString().equals(body.path("endDate").stringValue(null)) || !"date".equals(body.path("timeUnit").stringValue(null))
                || !body.path("results").isArray()) throw invalidResponse();
        for (JsonNode result : body.path("results")) {
            String name = result.path("title").stringValue(null);
            JsonNode keyword = result.path("keyword");
            JsonNode data = result.path("data");
            // HUB의 keyword 메타데이터는 요청 검색어와 일치하지 않을 수 있으므로 그룹명(title)으로 응답을 식별한다.
            if (name == null || !batch.contains(name) || !keyword.isArray() || keyword.size() != 1
                    || !data.isArray() || series.containsKey(name)) throw invalidResponse();
            series.put(name, readRatios(data, start));
        }
        if (!series.keySet().containsAll(batch)) throw invalidResponse();
    }

    private static BigDecimal[] readRatios(JsonNode data, LocalDate start) {
        var ratios = new BigDecimal[FETCH_DAYS];
        for (JsonNode day : data) {
            String period = day.path("period").stringValue(null);
            if (period == null) throw invalidResponse();
            LocalDate date = LocalDate.parse(period);
            long index = ChronoUnit.DAYS.between(start, date);
            JsonNode ratio = day.path("ratio");
            if (index < 0 || index >= FETCH_DAYS || !date.toString().equals(period) || ratios[(int) index] != null
                    || !ratio.isNumber() || !Double.isFinite(ratio.doubleValue())
                    || ratio.doubleValue() < 0 || ratio.doubleValue() > 100) throw invalidResponse();
            ratios[(int) index] = ratio.decimalValue();
        }
        return ratios;
    }

    private static Window compare(List<String> keywords, Map<String, BigDecimal[]> series, int offset) {
        var window = new Window();
        for (String name : keywords) {
            BigDecimal[] ratios = series.get(name);
            BigDecimal change = changePercent(ratios, offset, window);
            if (change == null) continue;
            if (change.signum() > 0) window.positive.add(new Entry(name, change));
            else window.nonPositive++;
            // 최신일이 없었던 후보 자체가 비교 가능해져야 이전 날짜를 채택한다.
            if (ratios[FETCH_DAYS - 1] == null) window.recoveredLatestMissing = true;
        }
        return window;
    }

    private static BigDecimal changePercent(BigDecimal[] ratios, int offset, Window window) {
        int missing = 0;
        var sums = new BigDecimal[] {BigDecimal.ZERO, BigDecimal.ZERO};
        for (int i = 0; i < DAYS; i++) {
            BigDecimal ratio = ratios[offset + i];
            if (ratio == null) missing++;
            else sums[i / WEEK] = sums[i / WEEK].add(ratio);
        }
        // 누락은 실제 0과 다르다. 직전 주 합이 0이어도 결측부터 분류한다.
        if (missing > 0) {
            if (missing == 1 && ratios[offset + DAYS - 1] == null) window.missingAsOfOnly++;
            else window.missingOtherDates++;
            return null;
        }
        if (sums[0].signum() == 0) {
            window.zeroPriorWeek++;
            return null;
        }
        // 두 주 모두 7일이고 동일 요청의 스케일을 쓰므로 평균의 증감률은 합계의 증감률과 같다.
        return sums[1].subtract(sums[0]).movePointRight(2).divide(sums[0], 2, RoundingMode.HALF_UP);
    }

    private static IllegalArgumentException invalidResponse() {
        return new IllegalArgumentException("Invalid Shopping Insight response");
    }

    private static final class Window {
        private int missingAsOfOnly, missingOtherDates, zeroPriorWeek, nonPositive;
        private final List<Entry> positive = new ArrayList<>();
        private boolean recoveredLatestMissing;

        private int comparable() {
            return nonPositive + positive.size();
        }
    }

    private record Ranking(Category category, Window target, Window selected) {
        private void logSummary(LocalDate targetDate, String categoryName) {
            log.info("Fashion trends refreshed: asOf={} category={} missingAsOfOnly={} missingOtherDates={} "
                    + "zeroPriorWeek={} nonPositive={} positiveBeforeLimit={} returned={} "
                    + "selectedAsOf={} selectedComparable={} selectedPositiveBeforeLimit={}",
                    targetDate, categoryName, target.missingAsOfOnly, target.missingOtherDates, target.zeroPriorWeek,
                    target.nonPositive, target.positive.size(), category.rising().size(), category.asOf(),
                    selected.comparable(), selected.positive.size());
        }
    }

    private record Snapshot(LocalDate targetDate, Instant expiresAt, Category men, Category women) { }
    public record Trends(Status status, LocalDate asOf, Instant expiresAt, Category men, Category women) { }
    public record Category(List<Entry> rising, LocalDate asOf) { }
    public record Entry(String keyword, BigDecimal changePercent) { }
    public enum Status { DISABLED, PREPARING, READY, STALE, EXPIRED }
}
