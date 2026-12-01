package com.clueless.recommendation.service;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import com.clueless.recommendation.client.OutfitMlClient;
import com.clueless.recommendation.mapper.RecommendationMapper;
import com.clueless.recommendation.repository.RecommendationRepository;
import com.clueless.recommendation.repository.RecommendationRepository.Day;
import com.clueless.recommendation.service.impl.RecommendationServiceImpl;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

// Only runs against an explicitly provisioned disposable loopback database with schema.sql applied.
@EnabledIfEnvironmentVariable(named = "OUTFIT_TEMP_POSTGRES_PORT", matches = "[0-9]+")
class RecommendationSelectionPostgresTest {
    private static final Day TODAY = new Day(OffsetDateTime.parse("2026-11-30T15:30:00Z"),
            OffsetDateTime.parse("2026-12-01T00:00:00+09:00"), OffsetDateTime.parse("2026-12-02T00:00:00+09:00"));
    private static final LocalDate KST_DATE = LocalDate.of(2026, 12, 1);
    private static final LocalDate YESTERDAY = KST_DATE.minusDays(1);
    private final DriverManagerDataSource ds = new DriverManagerDataSource(
            "jdbc:postgresql://127.0.0.1:" + System.getenv("OUTFIT_TEMP_POSTGRES_PORT") + "/be78_fresh", "closet_test", "");
    private final JdbcClient sql = JdbcClient.create(ds);
    private final OutfitMlClient ml = mock(OutfitMlClient.class);
    private final RecommendationService service = new RecommendationServiceImpl(new RecommendationRepository(sql) {
        @Override
        public Day today() {
            return TODAY;
        }
    }, new RecommendationMapper(new JsonMapper()), ml, new DataSourceTransactionManager(ds));

    @Test
    void selectsLegacyRowReplacesOnlyActiveTodayAndReusesTheExactOriginalOnly() {
        long owner = user(), other = user();
        long top = item(owner), bottom = item(owner), coat = item(owner);
        var a = recommendation(owner, TODAY.start(), "Y", bottom, top);
        var b = recommendation(owner, TODAY.now(), "N", coat, bottom);
        var yesterday = recommendation(owner, TODAY.start().minusSeconds(1), "Y", coat);
        long pastCalendar = calendar(owner, YESTERDAY, "Y", coat);
        long hiddenCalendar = calendar(owner, KST_DATE, "N", coat);
        long otherCalendar = calendar(other, KST_DATE, "Y");
        long editedSubset = saved(owner, a, top);
        long editedSuperset = saved(owner, a, top, bottom, coat);
        long otherSource = saved(owner, b, top, bottom);
        long otherOwner = saved(other, a, top, bottom);
        sql.sql("UPDATE closet_items SET disp_yn='N' WHERE id=?").param(top).update();
        sql.sql("UPDATE closet_items SET recommend_yn='N' WHERE id=?").param(bottom).update();

        service.select(owner, a);
        long active = activeCalendar(owner);
        long originalA = savedIds(owner, a).stream().filter(id -> id != editedSubset && id != editedSuperset)
                .findFirst().orElseThrow();
        assertThat(calendarItems(active)).containsExactlyInAnyOrder(top, bottom);
        assertThat(savedItems(originalA)).containsExactlyInAnyOrder(top, bottom);

        service.select(owner, b);
        assertThat(selectedToday(owner)).containsExactly(b);
        assertThat(activeCalendar(owner)).isEqualTo(active);
        assertThat(calendarItems(active)).containsExactlyInAnyOrder(bottom, coat);
        long originalB = savedIds(owner, b).stream().filter(id -> id != otherSource).findFirst().orElseThrow();
        assertThat(savedItems(originalB)).containsExactlyInAnyOrder(bottom, coat);

        service.select(owner, a);
        service.select(owner, a);
        assertThat(selectedToday(owner)).containsExactly(a);
        assertThat(activeCalendar(owner)).isEqualTo(active);
        assertThat(calendarItems(active)).containsExactlyInAnyOrder(top, bottom);
        assertThat(savedIds(owner, a)).containsExactlyInAnyOrder(originalA, editedSubset, editedSuperset);
        assertThat(savedIds(owner, b)).containsExactlyInAnyOrder(originalB, otherSource);
        assertThat(savedIds(other, a)).containsExactly(otherOwner);
        assertThat(savedItems(editedSubset)).containsExactly(top);
        assertThat(savedItems(editedSuperset)).containsExactlyInAnyOrder(top, bottom, coat);
        assertThat(savedItems(otherSource)).containsExactlyInAnyOrder(top, bottom);
        assertThat(savedItems(otherOwner)).containsExactlyInAnyOrder(top, bottom);
        assertThat(sql.sql("SELECT selected_yn FROM outfit_recs WHERE request_id=?").param(yesterday)
                .query(String.class).single()).isEqualTo("Y");
        assertThat(calendarItems(pastCalendar)).containsExactly(coat);
        assertThat(calendarItems(hiddenCalendar)).containsExactly(coat);
        assertThat(calendarItems(otherCalendar)).isEmpty();
        assertThat(sql.sql("SELECT id FROM outfit_calendar WHERE user_id=?").param(owner).query(Long.class).list())
                .containsExactlyInAnyOrder(active, pastCalendar, hiddenCalendar);
        verifyNoInteractions(ml);
    }

    @Test
    void rejectsForeignPastAndInvalidRecommendationsWithoutPersistingAnything() {
        long owner = user(), other = user();
        long owned = item(owner), foreign = item(other);
        var original = recommendation(owner, TODAY.now(), "Y", owned);
        var past = recommendation(owner, TODAY.start().minusSeconds(1), "N", owned);
        var mixed = recommendation(owner, TODAY.now(), "N", owned, foreign);
        var empty = recommendation(owner, TODAY.now(), "N");

        for (var unavailable : List.of(past, UUID.randomUUID(), recommendation(other, TODAY.now(), "N", foreign))) {
            assertThatThrownBy(() -> service.select(owner, unavailable)).isInstanceOfSatisfying(ResponseStatusException.class,
                    e -> {
                        assertThat(e.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
                        assertThat(e.getReason()).isEqualTo("RECOMMENDATION_NOT_FOUND");
                    });
        }
        for (var invalid : List.of(mixed, empty)) {
            assertThatThrownBy(() -> service.select(owner, invalid)).isInstanceOf(DataIntegrityViolationException.class);
        }
        assertThat(selectedToday(owner)).containsExactly(original);
        assertThat(selectedToday(other)).isEmpty();
        assertThat(sql.sql("SELECT id FROM outfit_calendar WHERE user_id IN (?, ?)")
                .params(owner, other).query(Long.class).list()).isEmpty();
        assertThat(sql.sql("SELECT id FROM saved_outfits WHERE user_id IN (?, ?)")
                .params(owner, other).query(Long.class).list()).isEmpty();
    }

    @Test
    void rollsBackSelectionAndCalendarReplacementWhenSavingOriginalFails() {
        long owner = user();
        long first = item(owner), rejected = item(owner);
        var a = recommendation(owner, TODAY.now(), "N", first);
        var b = recommendation(owner, TODAY.now(), "N", rejected);
        service.select(owner, a);
        long active = activeCalendar(owner);
        String constraint = "reject_selection_item_" + rejected;
        sql.sql("ALTER TABLE saved_outfit_items ADD CONSTRAINT " + constraint
                + " CHECK (closet_item_id <> " + rejected + ")").update();
        try {
            assertThatThrownBy(() -> service.select(owner, b))
                    .isInstanceOf(DataIntegrityViolationException.class).hasStackTraceContaining(constraint);
        } finally {
            sql.sql("ALTER TABLE saved_outfit_items DROP CONSTRAINT " + constraint).update();
        }
        assertThat(selectedToday(owner)).containsExactly(a);
        assertThat(activeCalendar(owner)).isEqualTo(active);
        assertThat(calendarItems(active)).containsExactly(first);
        assertThat(savedIds(owner, b)).isEmpty();
    }

    @Test
    void simultaneousSelectionsDoNotDuplicateOriginalsOrSplitTheActiveCalendar() throws Exception {
        long owner = user();
        long top = item(owner), bottom = item(owner), coat = item(owner);
        var a = recommendation(owner, TODAY.now(), "N", top, bottom);
        var b = recommendation(owner, TODAY.now(), "N", bottom, coat);
        var start = new CyclicBarrier(6);
        try (var pool = Executors.newFixedThreadPool(6)) {
            List<Callable<Void>> selections = List.of(a, a, a, b, b, b).stream().<Callable<Void>>map(id -> () -> {
                start.await(10, TimeUnit.SECONDS);
                service.select(owner, id);
                return null;
            }).toList();
            for (var result : pool.invokeAll(selections, 20, TimeUnit.SECONDS)) {
                result.get();
            }
        }
        var selected = selectedToday(owner);
        assertThat(selected).hasSize(1);
        assertThat(calendarItems(activeCalendar(owner))).containsExactlyInAnyOrderElementsOf(
                selected.contains(a) ? List.of(top, bottom) : List.of(bottom, coat));
        assertThat(savedItems(savedIds(owner, a).getFirst())).containsExactlyInAnyOrder(top, bottom);
        assertThat(savedItems(savedIds(owner, b).getFirst())).containsExactlyInAnyOrder(bottom, coat);
        assertThat(savedIds(owner, a)).hasSize(1);
        assertThat(savedIds(owner, b)).hasSize(1);
    }

    private long user() {
        return sql.sql("INSERT INTO user_info(auth_provider,provider_user_id) VALUES ('TEST',?) RETURNING id")
                .param(UUID.randomUUID().toString()).query(Long.class).single();
    }

    private long item(long owner) {
        return sql.sql("INSERT INTO closet_items(user_id,category,color,status) VALUES (?,'상의','블랙','CONFIRMED') RETURNING id")
                .param(owner).query(Long.class).single();
    }

    private UUID recommendation(long owner, OffsetDateTime at, String selected, long... items) {
        UUID id = UUID.randomUUID();
        sql.sql("INSERT INTO outfit_recs(request_id,user_id,recommended_at,selected_yn) VALUES (?,?,?,?)")
                .params(id, owner, at, selected).update();
        for (long item : items) {
            sql.sql("INSERT INTO outfit_recs_items(request_id,closet_item_id) VALUES (?,?)").params(id, item).update();
        }
        return id;
    }

    private long calendar(long owner, LocalDate date, String visible, long... items) {
        long id = sql.sql("INSERT INTO outfit_calendar(user_id,outfit_date,disp_yn) VALUES (?,?,?) RETURNING id")
                .params(owner, date, visible).query(Long.class).single();
        for (long item : items) {
            sql.sql("INSERT INTO outfit_calendar_items(calendar_id,closet_item_id) VALUES (?,?)").params(id, item).update();
        }
        return id;
    }

    private long saved(long owner, UUID source, long... items) {
        long id = sql.sql("INSERT INTO saved_outfits(user_id,source_request_id) VALUES (?,?) RETURNING id")
                .params(owner, source).query(Long.class).single();
        for (long item : items) {
            sql.sql("INSERT INTO saved_outfit_items(saved_outfit_id,closet_item_id) VALUES (?,?)").params(id, item).update();
        }
        return id;
    }

    private List<UUID> selectedToday(long owner) {
        return sql.sql("SELECT request_id FROM outfit_recs WHERE user_id=? AND selected_yn='Y' AND recommended_at >= ? AND recommended_at < ?")
                .params(owner, TODAY.start(), TODAY.end()).query(UUID.class).list();
    }

    private long activeCalendar(long owner) {
        return sql.sql("SELECT id FROM outfit_calendar WHERE user_id=? AND outfit_date=? AND disp_yn='Y'")
                .params(owner, KST_DATE).query(Long.class).single();
    }

    private List<Long> calendarItems(long id) {
        return sql.sql("SELECT closet_item_id FROM outfit_calendar_items WHERE calendar_id=?").param(id).query(Long.class).list();
    }

    private List<Long> savedIds(long owner, UUID source) {
        return sql.sql("SELECT id FROM saved_outfits WHERE user_id=? AND source_request_id=?")
                .params(owner, source).query(Long.class).list();
    }

    private List<Long> savedItems(long id) {
        return sql.sql("SELECT closet_item_id FROM saved_outfit_items WHERE saved_outfit_id=?").param(id).query(Long.class).list();
    }
}
