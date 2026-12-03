package com.clueless.closet.repository;

import java.sql.Types;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;

import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class CalendarRepository {

    // Storage availability is checked by the preview endpoint, not by calendar reads.
    static final String MOCKUPS = "ARRAY(SELECT jsonb_array_elements_text(cal.mockups))";
    private static final String PREVIEW_ELIGIBLE = "item.id > 0 AND item.status = 'CONFIRMED'"
            + " AND item.disp_yn = 'Y' AND item.image_blob ~ '[^[:space:]]'";

    private final JdbcClient jdbc;

    public CalendarRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public List<DayRow> findMonth(long userId, YearMonth month) {
        return jdbc.sql("""
                SELECT DISTINCT ON (cal.outfit_date) cal.outfit_date, item.id AS preview_id, ARRAY(SELECT jsonb_array_elements_text(cal.mockups)) AS mockups
                FROM public.outfit_calendar cal
                LEFT JOIN public.outfit_calendar_items link ON link.calendar_id = cal.id
                LEFT JOIN public.closet_items item ON item.id = link.closet_item_id
                    AND item.user_id = cal.user_id AND %s
                WHERE cal.user_id = ? AND cal.disp_yn = 'Y'
                    AND cal.outfit_date >= ? AND cal.outfit_date < ?
                ORDER BY cal.outfit_date,
                    CASE item.category WHEN '상의' THEN 0 WHEN '원피스' THEN 1 ELSE 2 END,
                    item.id NULLS LAST
                """.formatted(PREVIEW_ELIGIBLE))
                .params(userId, month.atDay(1), month.plusMonths(1).atDay(1))
                .query((rs, row) -> new DayRow(rs.getObject("outfit_date", LocalDate.class),
                        rs.getObject("preview_id", Long.class), mockups(rs)))
                .list();
    }

    public List<ItemRow> findDate(long userId, LocalDate date) {
        return jdbc.sql("""
                SELECT item.id, item.name, item.category, (%s) AS has_preview
                FROM public.outfit_calendar cal
                LEFT JOIN public.outfit_calendar_items link ON link.calendar_id = cal.id
                LEFT JOIN public.closet_items item ON item.id = link.closet_item_id AND item.user_id = cal.user_id
                WHERE cal.user_id = ? AND cal.disp_yn = 'Y' AND cal.outfit_date = ?
                ORDER BY CASE WHEN item.category IN ('상의', '하의') THEN 0 ELSE 1 END, item.id
                """.formatted(PREVIEW_ELIGIBLE))
                .params(userId, date)
                .query((rs, row) -> new ItemRow(rs.getObject("id", Long.class), rs.getString("name"),
                        rs.getString("category"), rs.getBoolean("has_preview")))
                .list();
    }

    /** 그날 코디의 기본 옷(목업) id. */
    public List<String> findDateMockups(long userId, LocalDate date) {
        return jdbc.sql("SELECT " + MOCKUPS + " AS mockups FROM public.outfit_calendar cal WHERE cal.user_id = ? AND cal.outfit_date = ? AND cal.disp_yn = 'Y'")
                .params(userId, date).query((rs, row) -> mockups(rs)).optional().orElse(List.of());
    }

    public List<String> savedMockups(long savedOutfitId) {
        return jdbc.sql("SELECT " + MOCKUPS.replace("cal.", "saved.") + " AS mockups FROM public.saved_outfits saved WHERE saved.outfit_id = ?")
                .param(savedOutfitId).query((rs, row) -> mockups(rs)).optional().orElse(List.of());
    }

    static List<String> mockups(java.sql.ResultSet rs) throws java.sql.SQLException {
        var array = rs.getArray("mockups");
        return array == null ? List.of() : List.of((String[]) array.getArray());
    }

    public boolean lockUser(long userId) {
        // Same lock as recommendation selection; take it before reading or writing calendar membership.
        return jdbc.sql("SELECT id FROM public.user_info WHERE id = ? AND status = 'ACTIVE' FOR NO KEY UPDATE")
                .param(userId).query(Long.class).optional().isPresent();
    }

    public boolean lockSavedOutfit(long userId, long savedOutfitId) {
        return jdbc.sql("SELECT outfit_id FROM public.saved_outfits WHERE user_id = ? AND outfit_id = ? FOR UPDATE")
                .params(userId, savedOutfitId).query(Long.class).optional().isPresent();
    }

    public List<SavedItem> lockSavedItems(long userId, long savedOutfitId) {
        return jdbc.sql("""
                SELECT item.id, (item.id > 0 AND item.user_id = :userId AND item.status = 'CONFIRMED') AS usable
                FROM public.saved_outfit_items link
                JOIN public.closet_items item ON item.id = link.closet_item_id
                WHERE link.saved_outfit_id = :savedOutfitId
                ORDER BY item.id FOR SHARE OF link, item
                """).param("userId", userId).param("savedOutfitId", savedOutfitId)
                .query((rs, row) -> new SavedItem(rs.getLong("id"), rs.getBoolean("usable"))).list();
    }

    public List<Long> lockDirectItems(long userId, LocalDate date, Long[] ids) {
        return jdbc.sql("""
                SELECT item.id FROM public.closet_items item
                WHERE item.user_id = :userId AND item.status = 'CONFIRMED'
                    AND item.id = ANY(CAST(:ids AS bigint[]))
                    AND (item.disp_yn = 'Y' OR EXISTS (
                        SELECT 1 FROM public.outfit_calendar cal
                        JOIN public.outfit_calendar_items link ON link.calendar_id = cal.id
                        WHERE cal.user_id = :userId AND cal.outfit_date = :date AND cal.disp_yn = 'Y'
                            AND link.closet_item_id = item.id
                    ))
                ORDER BY item.id FOR SHARE OF item
                """).param("userId", userId).param("date", date).param("ids", ids, Types.ARRAY)
                .query(Long.class).list();
    }

    public void replace(long userId, LocalDate date, Long[] ids, String[] mockups) {
        long calendarId = jdbc.sql("""
                INSERT INTO public.outfit_calendar (user_id, outfit_date, disp_yn, mockups)
                VALUES (:userId, :date, 'Y', to_jsonb(CAST(:mockups AS text[])))
                ON CONFLICT (user_id, outfit_date) WHERE disp_yn = 'Y' DO UPDATE SET disp_yn = 'Y', mockups = EXCLUDED.mockups
                RETURNING id
                """).param("userId", userId).param("date", date).param("mockups", mockups, Types.ARRAY).query(Long.class).single();
        jdbc.sql("DELETE FROM public.outfit_calendar_items WHERE calendar_id = ?").param(calendarId).update();
        int inserted = jdbc.sql("""
                INSERT INTO public.outfit_calendar_items (calendar_id, closet_item_id)
                SELECT :calendarId, unnest(CAST(:ids AS bigint[]))
                """).param("calendarId", calendarId).param("ids", ids, Types.ARRAY).update();
        if (inserted != ids.length) {
            throw new DataIntegrityViolationException("Calendar items were not all persisted");
        }
    }

    public boolean hideActiveDate(long userId, LocalDate date) {
        return jdbc.sql("""
                UPDATE public.outfit_calendar SET disp_yn = 'N'
                WHERE user_id = ? AND outfit_date = ? AND disp_yn = 'Y'
                """).params(userId, date).update() == 1;
    }

    public record SavedItem(long id, boolean usable) { }

    public record DayRow(LocalDate date, Long previewId, List<String> mockups) { }

    // A left join preserves an active date even if there are no items owned by the caller.
    public record ItemRow(Long id, String name, String category, boolean hasPreview) { }
}
