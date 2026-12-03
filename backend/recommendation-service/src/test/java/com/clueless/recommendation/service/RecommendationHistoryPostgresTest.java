package com.clueless.recommendation.service;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

import com.clueless.recommendation.client.OutfitMlClient;
import com.clueless.recommendation.mapper.RecommendationMapper;
import com.clueless.recommendation.repository.RecommendationRepository;
import com.clueless.recommendation.repository.RecommendationRepository.Day;
import com.clueless.recommendation.service.RecommendationService.HistoryEntry;
import com.clueless.recommendation.service.RecommendationService.Item;
import com.clueless.recommendation.service.impl.RecommendationServiceImpl;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

// Only runs against an explicitly provisioned disposable loopback database with migration 011 or fresh schema.sql.
@EnabledIfEnvironmentVariable(named = "OUTFIT_TEMP_POSTGRES_PORT", matches = "[0-9]+")
class RecommendationHistoryPostgresTest {
    private static final OffsetDateTime START = OffsetDateTime.parse("2026-12-03T00:00:00+09:00");
    private static final OffsetDateTime NOW = START.plusHours(3);
    private final DriverManagerDataSource ds = new DriverManagerDataSource(
            "jdbc:postgresql://127.0.0.1:" + System.getenv("OUTFIT_TEMP_POSTGRES_PORT") + "/be78_fresh", "closet_test", "");
    private final JdbcClient sql = JdbcClient.create(ds);
    private final RecommendationRepository store = spy(new RecommendationRepository(sql));
    private final JsonMapper json = new JsonMapper();
    private final OutfitMlClient ml = mock(OutfitMlClient.class);
    private final RecommendationService service = new RecommendationServiceImpl(store, new RecommendationMapper(json), ml,
            new DataSourceTransactionManager(ds));

    @Test
    void restoresPostItemOrderAndMockDetailsAndKeepsCountingWhenClothesDisappear() {
        doReturn(new Day(NOW, START, START.plusDays(1))).when(store).today();
        long owner = user();
        long first = item(owner, "Y", "CONFIRMED");
        long second = item(owner, "Y", "CONFIRMED");
        long removed = item(owner, "Y", "CONFIRMED");
        when(ml.recommend(any())).thenReturn(json.readTree("""
                {"outfits":[{"items":["%d","mock:bottom/denim_black","%d","%d"],"roles":{},"template":"test",
                "reasons":["추천 이유"],"mockups":[{"id":"mock:bottom/denim_black","key":"mockups/v27/bottom/denim_black.webp",
                "category":"하의","subcategory":"검정 데님","color":"검정","hex":"#012ABC"}]}],"model_version":"test"}
                """.formatted(second, first, removed)));
        var result = service.recommend(owner, "캐주얼", () -> null);
        service.select(owner, result.requestId());
        var history = service.today(owner);
        assertThat(history.limit()).isEqualTo(5);
        assertThat(history.remaining()).isEqualTo(result.remaining());
        assertThat(history.recommendations()).containsExactly(new HistoryEntry(result.requestId(),
                "2026-12-03T03:00:00+09:00", "캐주얼", true, result.reasons(), result.items()));
        assertThat(result.items()).extracting(Item::id).containsExactly(Long.toString(second), "mock:bottom/denim_black",
                Long.toString(first), Long.toString(removed));

        sql.sql("UPDATE closet_items SET disp_yn='N' WHERE id=?").param(second).update();
        sql.sql("UPDATE closet_items SET recommend_yn='N', name='수정된 이름' WHERE id=?").param(first).update();
        // The FK requires unlinking before physical deletion.
        sql.sql("DELETE FROM outfit_calendar_items WHERE closet_item_id=?").param(removed).update();
        sql.sql("DELETE FROM outfit_recs_items WHERE closet_item_id=?").param(removed).update();
        sql.sql("DELETE FROM closet_items WHERE id=?").param(removed).update();
        var visible = service.today(owner).recommendations().getFirst().items();
        assertThat(visible).hasSize(2);
        assertThat(visible.getFirst()).isEqualTo(result.items().get(1));
        assertThat(visible.getLast().name()).isEqualTo("수정된 이름");
        assertThat(visible.getLast().id()).isEqualTo(Long.toString(first));
        assertThat(service.today(owner).remaining()).isEqualTo(4);
    }

    @Test
    void kstWindowOwnerFilterAndLegacyFallbackKeepEmptyRecommendationsInQuota() {
        doReturn(new Day(NOW, START, START.plusDays(1))).when(store).today();
        long owner = user();
        long other = user();
        assertThat(service.today(owner)).isEqualTo(new RecommendationService.Today(5, 5, List.of()));
        long first = item(owner, "Y", "CONFIRMED");
        long second = item(owner, "Y", "CONFIRMED");
        long hidden = item(owner, "N", "CONFIRMED");
        long draft = item(owner, "Y", "DRAFT");
        long foreign = item(other, "Y", "CONFIRMED");
        var empty = legacy(owner, START.plusSeconds(1), "[]", hidden, draft, foreign);
        var atMidnight = legacy(owner, START, "[\"mock:outer/padding_white\"]", second, first);
        legacy(owner, START.minusNanos(1_000), "[]", first);
        legacy(owner, START.plusDays(1), "[]", first);
        legacy(other, START, "[]", foreign);
        var history = service.today(owner);
        assertThat(history.remaining()).isEqualTo(3);
        assertThat(history.recommendations()).extracting(HistoryEntry::requestId).containsExactly(atMidnight, empty);
        var legacy = history.recommendations().getFirst();
        assertThat(legacy.recommendedAt()).isEqualTo("2026-12-03T00:00:00+09:00");
        assertThat(legacy.style()).isNull();
        assertThat(legacy.selected()).isFalse();
        assertThat(legacy.reasons()).isEmpty();
        assertThat(legacy.items()).extracting(Item::id).containsExactly(Long.toString(first), Long.toString(second),
                "mock:outer/padding_white");
        assertThat(legacy.items().getLast().mock()).isTrue();
        assertThat(history.recommendations().getLast().items()).isEmpty();
        verifyNoInteractions(ml);
    }

    private long user() {
        return sql.sql("INSERT INTO user_info(auth_provider,provider_user_id) VALUES ('TEST',?) RETURNING id")
                .param(UUID.randomUUID().toString()).query(Long.class).single();
    }

    private long item(long owner, String visible, String status) {
        return sql.sql("INSERT INTO closet_items(user_id,category,color,disp_yn,status) VALUES (?,'상의','블랙',?,?) RETURNING id")
                .params(owner, visible, status).query(Long.class).single();
    }

    private UUID legacy(long owner, OffsetDateTime at, String mockups, long... items) {
        var request = UUID.randomUUID();
        sql.sql("INSERT INTO outfit_recs(request_id,user_id,recommended_at,mockups) VALUES (?,?,?,CAST(? AS jsonb))")
                .params(request, owner, at, mockups).update();
        for (long item : items) {
            sql.sql("INSERT INTO outfit_recs_items(request_id,closet_item_id) VALUES (?,?)").params(request, item).update();
        }
        return request;
    }
}
