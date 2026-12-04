package com.clueless.recommendation.repository;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class RecommendationRepository {
    private static final String ELIGIBLE = """
            SELECT id, name, category, subcategory, color, color_hex, styles, tags, meta_json,
                   NULLIF(btrim(image_blob), '') IS NOT NULL AS has_image
            FROM public.closet_items
            WHERE user_id = :userId AND status = 'CONFIRMED' AND disp_yn = 'Y' AND recommend_yn = 'Y'
            """;

    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    private static final String IN_DAY = "r.user_id = :userId AND r.recommended_at >= :start AND r.recommended_at < :end";

    private final JdbcClient jdbc;

    public RecommendationRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public Day today() {
        return Day.of(jdbc.sql("SELECT clock_timestamp()").query(OffsetDateTime.class).single());
    }

    public boolean lockUser(long userId) {
        return jdbc.sql("SELECT id FROM public.user_info WHERE id = ? AND status = 'ACTIVE' FOR NO KEY UPDATE")
                .param(userId).query(Long.class).optional().isPresent();
    }

    /** 프로필 성별 (MALE·FEMALE, 없으면 null). */
    public String sex(long userId) {
        return jdbc.sql("SELECT sex FROM public.user_info WHERE id = ? AND status = 'ACTIVE'")
                .param(userId).query(String.class).optional().orElse(null);
    }

    public List<String> preferredStyles(long userId) {
        return jdbc.sql("SELECT preferred_styles FROM public.user_info WHERE id = ? AND status = 'ACTIVE'")
                .param(userId).query((rs, n) -> labels(rs, "preferred_styles")).optional().orElse(List.of());
    }

    public List<ClosetItem> candidates(long userId, int limit) {
        return jdbc.sql(ELIGIBLE + " ORDER BY created_at DESC, id DESC LIMIT :limit")
                .param("userId", userId).param("limit", limit).query(RecommendationRepository::item).list();
    }

    public boolean hasVisibleCloset(long userId) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM public.closet_items
                               WHERE user_id = ? AND status = 'CONFIRMED' AND disp_yn = 'Y')
                """).param(userId).query(Boolean.class).single();
    }

    public List<ClosetItem> lockEligibleItems(long userId, Collection<Long> ids) {
        return jdbc.sql(ELIGIBLE + " AND id IN (:ids) ORDER BY id FOR SHARE")
                .param("userId", userId).param("ids", ids).query(RecommendationRepository::item).list();
    }

    public int usage(long userId, Day day) {
        return inDay("SELECT count(*) FROM public.outfit_recs r WHERE " + IN_DAY, userId, day)
                .query(Integer.class).single();
    }

    public List<HistoryRow> history(long userId, Day day) {
        return inDay("""
                SELECT r.request_id, r.recommended_at, r.style, r.selected_yn, r.history_details, r.mockups,
                       c.id, c.name, c.category, c.subcategory, c.color, c.color_hex, c.styles, c.tags, c.meta_json,
                       NULLIF(btrim(c.image_blob), '') IS NOT NULL AS has_image
                FROM public.outfit_recs r
                LEFT JOIN public.outfit_recs_items i ON i.request_id = r.request_id
                LEFT JOIN public.closet_items c ON c.id = i.closet_item_id AND c.user_id = r.user_id
                     AND c.status = 'CONFIRMED' AND c.disp_yn = 'Y'
                WHERE """ + " " + IN_DAY + " ORDER BY r.recommended_at, r.request_id, c.id", userId, day)
                .query(rs -> {
                    List<HistoryRow> rows = new ArrayList<>();
                    while (rs.next()) {
                        var id = rs.getObject("request_id", UUID.class);
                        if (rows.isEmpty() || !rows.getLast().requestId().equals(id)) {
                            rows.add(new HistoryRow(id, rs.getObject("recommended_at", OffsetDateTime.class)
                                    .atZoneSameInstant(SEOUL).toOffsetDateTime(), rs.getString("style"),
                                    "Y".equals(rs.getString("selected_yn")), rs.getString("history_details"),
                                    rs.getString("mockups"), new ArrayList<>()));
                        }
                        if (rs.getObject("id") != null) {
                            rows.getLast().items().add(item(rs, 0));
                        }
                    }
                    return rows;
                });
    }

    /** 오늘 추천한 코디들의 조합 (사용자 옷 id + 목업 id). */
    public Set<Set<String>> todaysOutfits(long userId, Day day) {
        return Set.copyOf(inDay("""
                SELECT array_to_string(array(
                         SELECT i.closet_item_id::text FROM public.outfit_recs_items i WHERE i.request_id = r.request_id
                         UNION ALL SELECT jsonb_array_elements_text(r.mockups)), ',')
                FROM public.outfit_recs r
                """ + " WHERE " + IN_DAY, userId, day)
                .query((rs, row) -> Set.of(rs.getString(1).split(","))).list());
    }

    public void save(long userId, Day day, UUID requestId, String style, Collection<Long> ids,
            Collection<String> mockups, String historyDetails) {
        jdbc.sql("""
                INSERT INTO public.outfit_recs (request_id, user_id, style, recommended_at, mockups, history_details)
                VALUES (:requestId, :userId, :style, :at, to_jsonb(CAST(:mockups AS text[])), CAST(:details AS jsonb))""")
                .param("requestId", requestId).param("userId", userId).param("style", style, Types.VARCHAR)
                .param("at", day.now()).param("mockups", mockups.toArray(String[]::new)).param("details", historyDetails).update();
        int inserted = jdbc.sql("""
                INSERT INTO public.outfit_recs_items (request_id, closet_item_id)
                SELECT :requestId, id FROM public.closet_items WHERE id IN (:ids)
                """).param("requestId", requestId).param("ids", ids).update();
        if (inserted != ids.size()) {
            throw new DataIntegrityViolationException("Recommendation items were not all persisted");
        }
    }

    public boolean select(long userId, Day day, UUID requestId) {
        var target = inDay("SELECT selected_yn FROM public.outfit_recs r WHERE " + IN_DAY
                + " AND request_id = :requestId FOR UPDATE", userId, day)
                .param("requestId", requestId).query(String.class).optional();
        if (target.isEmpty()) {
            return false;
        }
        var ids = selectionItems(userId, requestId);
        inDay("UPDATE public.outfit_recs r SET selected_yn = 'N' WHERE " + IN_DAY
                + " AND selected_yn = 'Y' AND request_id <> :requestId", userId, day)
                .param("requestId", requestId).update();
        if ("N".equals(target.get())) {
            inDay("UPDATE public.outfit_recs r SET selected_yn = 'Y' WHERE " + IN_DAY + " AND request_id = :requestId", userId, day)
                    .param("requestId", requestId).update();
        }
        replaceCalendar(userId, day, ids, requestId);
        return true;
    }

    private Long[] selectionItems(long userId, UUID requestId) {
        // Selection copies the original membership, including clothes since hidden or excluded.
        Long[] ids = jdbc.sql("""
                SELECT c.id, c.user_id
                FROM public.outfit_recs_items r JOIN public.closet_items c ON c.id = r.closet_item_id
                WHERE r.request_id = :requestId ORDER BY c.id FOR SHARE OF r, c
                """).param("requestId", requestId).query((rs, n) -> {
                    if (rs.getLong("user_id") != userId) {
                        throw new DataIntegrityViolationException("Recommendation contains a foreign closet item");
                    }
                    return rs.getLong("id");
                }).list().toArray(Long[]::new);
        if (ids.length == 0) {
            throw new DataIntegrityViolationException("Recommendation contains no closet items");
        }
        return ids;
    }

    /** 오늘 캘린더를 이 추천의 사용자 옷 + 기본 옷(목업, outfit_recs.mockups)으로 바꾼다. */
    private void replaceCalendar(long userId, Day day, Long[] ids, UUID requestId) {
        long calendarId = jdbc.sql("""
                INSERT INTO public.outfit_calendar (user_id, outfit_date, disp_yn, mockups)
                VALUES (:userId, :date, 'Y', (SELECT mockups FROM public.outfit_recs WHERE request_id = :requestId))
                ON CONFLICT (user_id, outfit_date) WHERE disp_yn = 'Y' DO UPDATE SET disp_yn = 'Y', mockups = EXCLUDED.mockups
                RETURNING id
                """).param("userId", userId).param("date", day.start().toLocalDate()).param("requestId", requestId)
                .query(Long.class).single();
        jdbc.sql("DELETE FROM public.outfit_calendar_items WHERE calendar_id = ?").param(calendarId).update();
        jdbc.sql("""
                INSERT INTO public.outfit_calendar_items (calendar_id, closet_item_id)
                SELECT :calendarId, unnest(:ids)
                """).param("calendarId", calendarId).param("ids", ids, Types.ARRAY).update();
    }

    private JdbcClient.StatementSpec inDay(String sql, long userId, Day day) {
        return jdbc.sql(sql).param("userId", userId).param("start", day.start()).param("end", day.end());
    }

    public record Day(OffsetDateTime now, OffsetDateTime start, OffsetDateTime end) {
        static Day of(OffsetDateTime now) {
            var day = now.atZoneSameInstant(SEOUL).toLocalDate();
            return new Day(now, day.atStartOfDay(SEOUL).toOffsetDateTime(),
                    day.plusDays(1).atStartOfDay(SEOUL).toOffsetDateTime());
        }
    }

    private static ClosetItem item(ResultSet rs, int row) throws SQLException {
        return new ClosetItem(rs.getLong("id"), rs.getString("name"), rs.getString("category"), rs.getString("subcategory"),
                rs.getString("color"), rs.getString("color_hex"), labels(rs, "styles"), labels(rs, "tags"),
                rs.getString("meta_json"), rs.getBoolean("has_image"));
    }

    private static List<String> labels(ResultSet rs, String column) throws SQLException {
        var array = rs.getArray(column);
        try {
            return Arrays.stream((String[]) array.getArray()).filter(Objects::nonNull).toList();
        } finally {
            array.free();
        }
    }

    public record HistoryRow(UUID requestId, OffsetDateTime recommendedAt, String style, boolean selected,
            String details, String mockups, List<ClosetItem> items) { }

    public record ClosetItem(long id, String name, String category, String subcategory, String color, String hex,
            List<String> styles, List<String> tags, String metadata, boolean hasImage) { }
}
