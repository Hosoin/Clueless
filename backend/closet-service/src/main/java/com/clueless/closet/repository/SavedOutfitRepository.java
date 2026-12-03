package com.clueless.closet.repository;

import java.sql.Types;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class SavedOutfitRepository {

    private final JdbcClient jdbc;

    public SavedOutfitRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public List<SavedOutfitRow> findAll(long userId) {
        return jdbc.sql("""
                SELECT saved.outfit_id, saved.saved_at, saved.mockups, item.id AS item_id, item.name, item.category,
                    CASE WHEN item.disp_yn = 'Y' THEN item.image_blob END AS preview_key
                FROM public.saved_outfits saved
                LEFT JOIN public.saved_outfit_items link ON link.saved_outfit_id = saved.outfit_id
                LEFT JOIN public.closet_items item ON item.id = link.closet_item_id
                    AND item.user_id = saved.user_id AND item.status = 'CONFIRMED'
                WHERE saved.user_id = ?
                ORDER BY saved.saved_at DESC, saved.outfit_id DESC,
                    CASE WHEN item.category IN ('상의', '하의') THEN 0 ELSE 1 END, item.id ASC
                """).param(userId)
                .query((rs, row) -> new SavedOutfitRow(rs.getLong("outfit_id"),
                        rs.getObject("saved_at", OffsetDateTime.class).toInstant(), rs.getObject("item_id", Long.class),
                        rs.getString("name"), rs.getString("category"), rs.getString("preview_key"),
                        rs.getString("mockups")))
                .list();
    }

    public Optional<Long> lockActiveDate(long userId, LocalDate date) {
        return jdbc.sql("""
                SELECT id FROM public.outfit_calendar
                WHERE user_id = ? AND outfit_date = ? AND disp_yn = 'Y' FOR UPDATE
                """).params(userId, date).query(Long.class).optional();
    }

    public List<CalendarItem> lockCalendarItems(long userId, long calendarId) {
        // Read every link; filtering unusable items here would permit a partial copy.
        return jdbc.sql("""
                SELECT item.id, (item.id > 0 AND item.user_id = :userId AND item.status = 'CONFIRMED') AS usable
                FROM public.outfit_calendar_items link
                JOIN public.closet_items item ON item.id = link.closet_item_id
                WHERE link.calendar_id = :calendarId
                ORDER BY item.id FOR SHARE OF link, item
                """).param("userId", userId).param("calendarId", calendarId)
                .query((rs, row) -> new CalendarItem(rs.getLong("id"), rs.getBoolean("usable"))).list();
    }

    public Optional<Recommendation> lockRecommendation(long userId, UUID requestId) {
        return jdbc.sql("""
                SELECT (recommended_at AT TIME ZONE 'Asia/Seoul')::date =
                       (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date AS today, history_details, mockups
                FROM public.outfit_recs WHERE user_id = ? AND request_id = ? FOR SHARE
                """).params(userId, requestId)
                .query((rs, row) -> new Recommendation(rs.getBoolean("today"), rs.getString("history_details"),
                        rs.getString("mockups")))
                .optional();
    }

    public List<Long> lockSaveableRecommendationItems(long userId, UUID requestId) {
        // shortcut: links have no positions; record item ordinals in both tables to preserve ML order.
        return jdbc.sql("""
                SELECT item.id FROM public.outfit_recs_items link
                JOIN public.closet_items item ON item.id = link.closet_item_id
                WHERE link.request_id = :requestId AND item.user_id = :userId AND item.id > 0
                    AND item.status = 'CONFIRMED' AND item.disp_yn = 'Y'
                ORDER BY item.id FOR SHARE OF link, item
                """).param("requestId", requestId).param("userId", userId).query(Long.class).list();
    }

    public List<Long> lockReplacementItems(long userId, long savedId, Long[] ids) {
        return jdbc.sql("""
                SELECT item.id FROM public.closet_items item
                WHERE item.user_id = :userId AND item.status = 'CONFIRMED'
                    AND item.id = ANY(CAST(:ids AS bigint[]))
                    AND (item.disp_yn = 'Y' OR EXISTS (
                        SELECT 1 FROM public.saved_outfit_items link
                        WHERE link.saved_outfit_id = :savedId AND link.closet_item_id = item.id
                        FOR SHARE OF link
                    ))
                ORDER BY item.id FOR SHARE OF item
                """).param("userId", userId).param("savedId", savedId).param("ids", ids, Types.ARRAY)
                .query(Long.class).list();
    }

    /** 캘린더 코디의 기본 옷(목업) id 목록 (014). */
    public List<String> calendarMockupIds(long calendarId) {
        return jdbc.sql("SELECT ARRAY(SELECT jsonb_array_elements_text(cal.mockups)) AS mockups FROM public.outfit_calendar cal WHERE cal.id = ?")
                .param(calendarId).query((rs, row) -> CalendarRepository.mockups(rs)).optional().orElse(List.of());
    }

    public Optional<String> lockSavedMockups(long userId, long savedId) {
        return jdbc.sql("SELECT mockups FROM public.saved_outfits WHERE user_id = ? AND outfit_id = ? FOR UPDATE")
                .params(userId, savedId).query(String.class).optional();
    }

    public List<Long> matchingOutfitIds(long userId, Long[] ids, String mockups) {
        return jdbc.sql("""
                WITH expected AS (SELECT jsonb_path_query_array(CAST(:mockups AS jsonb), '$[*].id') AS mock_ids)
                SELECT saved.outfit_id FROM public.saved_outfits saved
                JOIN public.saved_outfit_items link ON link.saved_outfit_id = saved.outfit_id
                CROSS JOIN expected
                WHERE saved.user_id = :userId
                    AND jsonb_path_query_array(saved.mockups, '$[*].id') @> expected.mock_ids
                    AND jsonb_path_query_array(saved.mockups, '$[*].id') <@ expected.mock_ids
                GROUP BY saved.outfit_id
                HAVING count(*) = cardinality(CAST(:ids AS bigint[]))
                    AND bool_and(link.closet_item_id = ANY(CAST(:ids AS bigint[])))
                """).param("userId", userId).param("ids", ids, Types.ARRAY).param("mockups", mockups)
                .query(Long.class).list();
    }

    public long insert(long userId, Long[] ids, String mockups) {
        long savedId = jdbc.sql("""
                INSERT INTO public.saved_outfits (user_id, mockups) VALUES (?, CAST(? AS jsonb)) RETURNING outfit_id
                """).params(userId, mockups).query(Long.class).single();
        insertItems(savedId, ids);
        return savedId;
    }

    public void replaceItems(long savedId, Long[] ids) {
        jdbc.sql("DELETE FROM public.saved_outfit_items WHERE saved_outfit_id = ?").param(savedId).update();
        insertItems(savedId, ids);
    }

    public boolean delete(long userId, long savedId) {
        return jdbc.sql("DELETE FROM public.saved_outfits WHERE user_id = ? AND outfit_id = ?")
                .params(userId, savedId).update() == 1;
    }

    private void insertItems(long savedId, Long[] ids) {
        int inserted = jdbc.sql("""
                INSERT INTO public.saved_outfit_items (saved_outfit_id, closet_item_id)
                SELECT :savedId, unnest(CAST(:ids AS bigint[]))
                """).param("savedId", savedId).param("ids", ids, Types.ARRAY).update();
        if (inserted != ids.length) {
            throw new DataIntegrityViolationException("Saved outfit items were not all persisted");
        }
    }

    public record CalendarItem(long id, boolean usable) { }

    public record Recommendation(boolean today, String historyDetails, String mockups) { }

    public record SavedOutfitRow(long savedId, Instant savedAt, Long itemId, String name, String category,
            String previewKey, String mockups) { }
}
