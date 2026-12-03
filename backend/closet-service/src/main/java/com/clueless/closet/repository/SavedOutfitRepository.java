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
                SELECT saved.outfit_id, saved.saved_at, item.id AS item_id, item.name, item.category,
                    ARRAY(SELECT jsonb_array_elements_text(saved.mockups)) AS mockups,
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
                        rs.getString("name"), rs.getString("category"), rs.getString("preview_key"), CalendarRepository.mockups(rs)))
                .list();
    }

    public Optional<Long> lockActiveDate(long userId, LocalDate date) {
        return jdbc.sql("""
                SELECT id FROM public.outfit_calendar
                WHERE user_id = ? AND outfit_date = ? AND disp_yn = 'Y' FOR UPDATE
                """).params(userId, date).query(Long.class).optional();
    }

    public List<String> calendarMockups(long calendarId) {
        return jdbc.sql("SELECT ARRAY(SELECT jsonb_array_elements_text(cal.mockups)) AS mockups FROM public.outfit_calendar cal WHERE cal.id = ?")
                .param(calendarId).query((rs, row) -> CalendarRepository.mockups(rs)).optional().orElse(List.of());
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

    public Optional<Boolean> lockRecommendationIsToday(long userId, UUID requestId) {
        return jdbc.sql("""
                SELECT (recommended_at AT TIME ZONE 'Asia/Seoul')::date =
                       (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date
                FROM public.outfit_recs WHERE user_id = ? AND request_id = ? FOR SHARE
                """).params(userId, requestId).query(Boolean.class).optional();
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

    /**
     * 내 옷 구성과 기본 옷(목업) 구성이 **둘 다** 같은 저장 코디 (같은 코디 중복 저장 방지, #207 + #186).
     * 내 옷이 같아도 기본 옷이 다르면 다른 코디, 기본 옷만 있는 코디도 비교한다 (LEFT JOIN).
     */
    public List<Long> matchingOutfitIds(long userId, Long[] ids, String[] mockups) {
        return jdbc.sql("""
                SELECT saved.outfit_id FROM public.saved_outfits saved
                LEFT JOIN public.saved_outfit_items link ON link.saved_outfit_id = saved.outfit_id
                WHERE saved.user_id = :userId
                    AND saved.mockups @> to_jsonb(CAST(:mockups AS text[]))
                    AND to_jsonb(CAST(:mockups AS text[])) @> saved.mockups
                GROUP BY saved.outfit_id
                HAVING count(link.closet_item_id) = cardinality(CAST(:ids AS bigint[]))
                    AND coalesce(bool_and(link.closet_item_id = ANY(CAST(:ids AS bigint[]))) FILTER (WHERE link.closet_item_id IS NOT NULL), true)
                """).param("userId", userId).param("ids", ids, Types.ARRAY).param("mockups", mockups, Types.ARRAY)
                .query(Long.class).list();
    }

    public long insert(long userId, Long[] ids, String[] mockups) {
        long savedId = jdbc.sql("INSERT INTO public.saved_outfits (user_id, mockups) VALUES (:userId, to_jsonb(CAST(:mockups AS text[]))) RETURNING outfit_id")
                .param("userId", userId).param("mockups", mockups, Types.ARRAY).query(Long.class).single();
        insertItems(savedId, ids);
        return savedId;
    }

    public void replaceItems(long savedId, Long[] ids, String[] mockups) {
        jdbc.sql("UPDATE public.saved_outfits SET mockups = to_jsonb(CAST(:mockups AS text[])) WHERE outfit_id = :savedId")
                .param("mockups", mockups, Types.ARRAY).param("savedId", savedId).update();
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

    public record SavedOutfitRow(long savedId, Instant savedAt, Long itemId, String name, String category,
            String previewKey, List<String> mockups) { }
}
