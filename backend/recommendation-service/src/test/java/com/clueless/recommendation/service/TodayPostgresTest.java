package com.clueless.recommendation.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import com.clueless.recommendation.repository.RecommendationRepository;
import com.clueless.recommendation.repository.RecommendationRepository.Day;
import com.clueless.recommendation.service.RecommendationService.Item;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

// Only runs against an explicitly provisioned disposable loopback database with schema.sql applied.
@EnabledIfEnvironmentVariable(named = "OUTFIT_TEMP_POSTGRES_PORT", matches = "[0-9]+")
class TodayPostgresTest {
    private static final Day TODAY = new Day(OffsetDateTime.parse("2026-11-30T15:30:00Z"),
            OffsetDateTime.parse("2026-12-01T00:00:00+09:00"), OffsetDateTime.parse("2026-12-02T00:00:00+09:00"));
    private static final String DENIM = "mock:bottom/denim_black", GONE = "mock:top/removed_white";
    private final JdbcClient sql = JdbcClient.create(new DriverManagerDataSource(
            "jdbc:postgresql://127.0.0.1:" + System.getenv("OUTFIT_TEMP_POSTGRES_PORT") + "/be78_fresh", "closet_test", ""));
    private final FittingBlobs blobs = mock(FittingBlobs.class);
    private final TodayService service = new TodayService(new RecommendationRepository(sql) {
        @Override
        public Day today() {
            return TODAY;
        }
    }, blobs);

    @Test
    void listsOnlyMyRecommendationsOfTodayInOrderWithDeletedClothesKeptWithoutPhoto() {
        long owner = user(), other = user();
        long shirt = item(owner, "상의", "셔츠", "a.webp"), pants = item(owner, "하의", "슬랙스", "b.webp"), coat = item(owner, "아우터", "코트", "c.webp");
        var first = rec(owner, TODAY.start(), "N", "미니멀", List.of(), coat, pants, shirt);
        var second = rec(owner, TODAY.now(), "Y", null, List.of(DENIM, GONE), shirt);
        var mockOnly = rec(owner, TODAY.end().minusSeconds(1), "N", null, List.of(DENIM));
        rec(owner, TODAY.start().minusSeconds(1), "N", null, List.of(), shirt); // 어제
        rec(owner, TODAY.end(), "N", null, List.of(), shirt); // 내일
        rec(other, TODAY.now(), "N", null, List.of(), item(other, "상의", "셔츠", "d.webp"));
        sql.sql("UPDATE closet_items SET disp_yn = 'N' WHERE id = ?").param(shirt).update(); // 추천받은 뒤 지움
        when(blobs.mockup(DENIM)).thenReturn(Optional.of(
                new FittingBlobs.Mockup(DENIM, "mockups/v1/bottom/denim_black.webp", "하의", "데님", "블랙", null, "#222222")));
        when(blobs.mockup(GONE)).thenReturn(Optional.empty());

        var today = service.today(owner);

        var denim = new Item(DENIM, "블랙 데님", "하의", "데님", "블랙", "#222222", "/api/closet/mockup?key=mockups/v1/bottom/denim_black.webp", true);
        assertThat(today.limit()).isEqualTo(5);
        assertThat(today.remaining()).isEqualTo(2);
        assertThat(today.recommendations()).extracting(TodayService.Rec::requestId).containsExactly(first, second, mockOnly);
        var a = today.recommendations().get(0);
        assertThat(a.recommendedAt()).hasToString("2026-12-01T00:00+09:00");
        assertThat(a.style()).isEqualTo("미니멀");
        assertThat(a.selected()).isFalse();
        assertThat(a.reasons()).isEmpty();
        assertThat(a.items()).containsExactly( // 상의·하의 먼저, 지운 셔츠는 사진만 없음
                new Item(Long.toString(shirt), "셔츠", "상의", "셔츠", "블랙", "#000000", null, false),
                new Item(Long.toString(pants), "슬랙스", "하의", "슬랙스", "블랙", "#000000", "/api/closet/preview?id=" + pants, false),
                new Item(Long.toString(coat), "코트", "아우터", "코트", "블랙", "#000000", "/api/closet/preview?id=" + coat, false));
        var b = today.recommendations().get(1);
        assertThat(b.selected()).isTrue();
        assertThat(b.items()).extracting(Item::id).containsExactly(Long.toString(shirt), DENIM, GONE);
        assertThat(b.items().get(1)).isEqualTo(denim);
        assertThat(b.items().get(2)).isEqualTo( // 목록에서 빠진 기본 옷: id로 만든 값
                new Item(GONE, null, "상의", null, null, null, "/api/closet/mockup?key=mockups/v1/top/removed_white.webp", true));
        assertThat(today.recommendations().get(2).items()).containsExactly(denim);
        verify(blobs, times(1)).mockup(DENIM); // 같은 기본 옷은 한 번만 찾는다

        assertThat(service.today(user())).isEqualTo(new TodayService.Today(5, 5, List.of()));
    }

    @Test
    void brokenMockupListIsTriedOncePerReadAndFallsBackToTheId() {
        long owner = user();
        rec(owner, TODAY.now(), "N", null, List.of(DENIM, "mock:top/shirt_white", "mock:outer/coat_black"));
        when(blobs.mockup(any())).thenThrow(new IllegalStateException("storage down"));

        var items = service.today(owner).recommendations().get(0).items();

        assertThat(items).extracting(Item::category).containsExactly("하의", "상의", "아우터");
        assertThat(items).allSatisfy(item -> assertThat(item.mock()).isTrue());
        verify(blobs, times(1)).mockup(any());
    }

    private long user() {
        return sql.sql("INSERT INTO user_info(auth_provider,provider_user_id) VALUES ('TEST',?) RETURNING id")
                .param(UUID.randomUUID().toString()).query(Long.class).single();
    }

    private long item(long owner, String category, String name, String blob) {
        return sql.sql("""
                INSERT INTO closet_items(user_id,name,category,subcategory,color,color_hex,image_blob,status)
                VALUES (?,?,?,?,'블랙','#000000',?,'CONFIRMED') RETURNING id""")
                .params(owner, name, category, name, blob).query(Long.class).single();
    }

    private UUID rec(long owner, OffsetDateTime at, String selected, String style, List<String> mockups, long... items) {
        UUID id = UUID.randomUUID();
        sql.sql("INSERT INTO outfit_recs(request_id,user_id,recommended_at,selected_yn,style,mockups) VALUES (?,?,?,?,?,to_jsonb(?::text[]))")
                .params(id, owner, at, selected, style, mockups.toArray(String[]::new)).update();
        for (long item : items) {
            sql.sql("INSERT INTO outfit_recs_items(request_id,closet_item_id) VALUES (?,?)").params(id, item).update();
        }
        return id;
    }
}
