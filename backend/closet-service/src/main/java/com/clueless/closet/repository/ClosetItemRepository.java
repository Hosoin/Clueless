package com.clueless.closet.repository;

import java.sql.Types;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class ClosetItemRepository {

    private static final String WEAR_COUNT = "COUNT(DISTINCT cal.outfit_date)";
    private static final String WORN_DATES = """
            FROM public.outfit_calendar cal
            JOIN public.outfit_calendar_items link ON link.calendar_id = cal.id
            WHERE cal.user_id = :userId AND cal.disp_yn = 'Y'
                AND cal.outfit_date <= CAST(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Seoul' AS date)
            """;

    private final JdbcClient jdbc;

    public ClosetItemRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public long insertDraft(long userId, String name, String category, String subcategory, String color, String hex,
            List<String> styles, String metadata, String crop) {
        return jdbc.sql("""
                INSERT INTO public.closet_items (user_id, name, category, subcategory, color, color_hex,
                                                 styles, meta_json, image_blob, status)
                VALUES (:userId, :name, :category, :subcategory, :color, :hex,
                        CAST(:styles AS text[]), CAST(:metadata AS jsonb), :crop, 'DRAFT')
                RETURNING id
                """)
                .param("userId", userId).param("name", name).param("category", category)
                .param("subcategory", subcategory, Types.VARCHAR).param("color", color).param("hex", hex, Types.VARCHAR)
                .param("styles", styles.toArray(String[]::new), Types.ARRAY)
                .param("metadata", metadata).param("crop", crop)
                .query(Long.class).single();
    }

    public Optional<DraftValues> lockDraft(long userId, long itemId) {
        return jdbc.sql("""
                SELECT category, color, image_blob FROM public.closet_items
                WHERE user_id = ? AND id = ? AND status = 'DRAFT' AND disp_yn = 'Y'
                FOR UPDATE
                """)
                .params(userId, itemId)
                .query((rs, row) -> new DraftValues(rs.getString("category"), rs.getString("color"), rs.getString("image_blob")))
                .optional();
    }

    // Conflicts with #181's FOR SHARE; check candidates in the next READ COMMITTED statement.
    public Optional<String> lockShareYn(long userId, long itemId) {
        return jdbc.sql("""
                SELECT share_yn FROM public.closet_items
                WHERE user_id = ? AND id = ? AND status = 'CONFIRMED' AND disp_yn = 'Y'
                FOR NO KEY UPDATE
                """)
                .params(userId, itemId).query(String.class).optional();
    }

    public boolean hasActiveOutfitRequest(long itemId) {
        return jdbc.sql("""
                SELECT EXISTS (
                    SELECT 1 FROM public.outfit_request_items candidate
                    JOIN public.outfit_requests req ON req.request_id = candidate.request_id
                    WHERE candidate.closet_item_id = ? AND req.cancelled_at IS NULL
                      AND req.target_date >= (statement_timestamp() AT TIME ZONE 'Asia/Seoul')::date
                )
                """)
                .param(itemId).query(Boolean.class).single();
    }

    public boolean edit(long userId, long itemId, boolean confirm, Map<EditField, Object> edits) {
        var params = Map.of("userId", userId, "id", itemId, "status", confirm ? "DRAFT" : "CONFIRMED");
        String where = " WHERE user_id = :userId AND id = :id AND status = :status AND disp_yn = 'Y'";
        if (!confirm && edits.isEmpty()) {
            return jdbc.sql("SELECT id FROM public.closet_items" + where).params(params).query(Long.class).optional().isPresent();
        }

        var assignments = new ArrayList<String>();
        assignments.add("updated_at = clock_timestamp()");
        if (confirm) {
            assignments.add("status = 'CONFIRMED'");
        }
        for (var field : edits.keySet()) {
            String column = field.column();
            assignments.add(column + " = :" + column);
        }
        var statement = jdbc.sql("UPDATE public.closet_items SET " + String.join(", ", assignments) + where).params(params);
        edits.forEach((field, value) -> statement.param(field.column(), value, field.sqlType()));
        return statement.update() == 1;
    }

    public enum EditField {
        NAME, CATEGORY, SUBCATEGORY, COLOR, STYLES, TAGS, MEMO, COLOR_HEX, RECOMMEND_YN, SHARE_YN,
        // 확정 때 서비스가 정하는 값 (요청 본문으로는 받지 않는다)
        IMAGE_BLOB, TIDY_STATUS;

        private int sqlType() {
            return this == STYLES || this == TAGS ? Types.ARRAY : Types.VARCHAR;
        }

        private String column() {
            return name().toLowerCase(Locale.ROOT);
        }
    }

    public record DraftValues(String category, String color, String imageBlob) { }

    public enum ListOrder { NEWEST, RECENTLY_WORN, LEAST_RECENTLY_WORN, MOST_WORN, MOST_RECOMMENDED }

    public List<ListValues> findList(long userId, String category, List<String> colorLabels, String recommendYn,
            ListOrder order) {
        String history = switch (order) {
            case NEWEST -> "";
            case RECENTLY_WORN, LEAST_RECENTLY_WORN, MOST_WORN -> """
                    LEFT JOIN (
                        SELECT link.closet_item_id, %s
                        %s
                        GROUP BY link.closet_item_id
                    ) worn ON worn.closet_item_id = item.id
                    """.formatted(
                            order == ListOrder.MOST_WORN ? WEAR_COUNT + " AS wear_count" : "MAX(cal.outfit_date) AS last_worn",
                            WORN_DATES);
            case MOST_RECOMMENDED -> """
                    LEFT JOIN (
                        SELECT link.closet_item_id, COUNT(DISTINCT rec.request_id) AS recommendation_count
                        FROM public.outfit_recs rec
                        JOIN public.outfit_recs_items link ON link.request_id = rec.request_id
                        WHERE rec.user_id = :userId
                        GROUP BY link.closet_item_id
                    ) recommendations ON recommendations.closet_item_id = item.id
                    """;
        };
        String sql = """
                SELECT item.id, item.name, item.share_yn, item.tidy_status, NULLIF(btrim(item.image_blob), '') IS NOT NULL AS has_image
                FROM public.closet_items item
                %s
                WHERE item.user_id = :userId AND item.status = 'CONFIRMED' AND item.disp_yn = 'Y'
                """.formatted(history);
        var params = new HashMap<String, Object>();
        params.put("userId", userId);
        if (category != null) {
            sql += " AND item.category = :category";
            params.put("category", category);
        }
        if (!colorLabels.isEmpty()) {
            // Match legacy aliases without changing stored colors, swatches, or metadata.
            sql += " AND btrim(item.color) IN (:colorLabels)";
            params.put("colorLabels", colorLabels);
        }
        if (recommendYn != null) {
            sql += " AND item.recommend_yn = :recommendYn";
            params.put("recommendYn", recommendYn);
        }
        String primaryOrder = switch (order) {
            case NEWEST -> "";
            case RECENTLY_WORN -> "worn.last_worn DESC NULLS LAST, ";
            case LEAST_RECENTLY_WORN -> "worn.last_worn ASC NULLS FIRST, ";
            case MOST_WORN -> "COALESCE(worn.wear_count, 0) DESC, ";
            case MOST_RECOMMENDED -> "COALESCE(recommendations.recommendation_count, 0) DESC, ";
        };
        return jdbc.sql(sql + " ORDER BY " + primaryOrder + "item.created_at DESC, item.id DESC").params(params)
                .query((rs, row) -> new ListValues(rs.getLong("id"), rs.getString("name"), rs.getBoolean("has_image"),
                        rs.getString("share_yn"), rs.getString("tidy_status")))
                .list();
    }

    public record ListValues(long id, String name, boolean hasImage, String shareYn, String tidyStatus) { }

    public Optional<DetailValues> findDetail(long userId, long itemId) {
        return jdbc.sql("""
                SELECT item.id, item.name, item.category, item.subcategory, item.color, item.color_hex,
                       item.styles, item.tags, item.memo, item.recommend_yn, item.share_yn, item.tidy_status,
                       NULLIF(btrim(item.image_blob), '') IS NOT NULL AS has_image,
                       (SELECT %s
                        %s
                            AND link.closet_item_id = item.id) AS wear_count
                FROM public.closet_items item
                WHERE item.user_id = :userId AND item.id = :id AND item.status = 'CONFIRMED' AND item.disp_yn = 'Y'
                """.formatted(WEAR_COUNT, WORN_DATES))
                .param("userId", userId).param("id", itemId)
                .query((rs, row) -> new DetailValues(rs.getLong("id"), rs.getString("name"), rs.getString("category"),
                        rs.getString("subcategory"), rs.getString("color"), rs.getString("color_hex"),
                        (String[]) rs.getArray("styles").getArray(), (String[]) rs.getArray("tags").getArray(),
                        rs.getString("memo"), rs.getString("recommend_yn"), rs.getString("share_yn"),
                        rs.getBoolean("has_image"), rs.getLong("wear_count"), rs.getString("tidy_status")))
                .optional();
    }

    public boolean hide(long userId, long itemId) {
        return jdbc.sql("""
                UPDATE public.closet_items SET disp_yn = 'N', updated_at = clock_timestamp(),
                    -- 지운 옷은 정리 작업자가 가져가지 않으므로 대기 표시를 내린다 (안 내리면 PENDING이 영원히 남는다)
                    tidy_status = CASE WHEN tidy_status IN ('PENDING', 'RUNNING') THEN 'NONE' ELSE tidy_status END
                WHERE user_id = ? AND id = ? AND status = 'CONFIRMED' AND disp_yn = 'Y'
                """)
                .params(userId, itemId)
                .update() == 1;
    }

    public record DetailValues(long id, String name, String category, String subcategory, String color, String colorHex,
            String[] styles, String[] tags, String memo, String recommendYn, String shareYn, boolean hasImage, long wearCount,
            String tidyStatus) { }

    /** 옷장 화면 사진: AI 정리가 끝났으면 정리 사진, 아니면 원래 크롭. */
    public Optional<String> findImageBlob(long userId, long itemId) {
        return jdbc.sql("""
                SELECT CASE WHEN tidy_status = 'DONE' AND NULLIF(btrim(tidy_blob), '') IS NOT NULL THEN tidy_blob ELSE image_blob END
                FROM public.closet_items
                WHERE user_id = ? AND id = ? AND status = 'CONFIRMED' AND disp_yn = 'Y'
                """)
                .params(userId, itemId)
                .query(String.class)
                .optional();
    }

    /** 대기 중인 정리 작업 하나를 RUNNING으로 가져간다. 여러 서버가 같은 행을 잡지 않게 SKIP LOCKED, 오래 멈춘 RUNNING은 다시 가져간다. */
    public Optional<TidyJob> claimTidy(int maxAttempts, int staleSeconds) {
        return jdbc.sql("""
                UPDATE public.closet_items
                SET tidy_status = 'RUNNING', tidy_attempts = tidy_attempts + 1, tidy_at = clock_timestamp(), tidy_token = gen_random_uuid()
                WHERE id = (
                    SELECT id FROM public.closet_items
                    WHERE status = 'CONFIRMED' AND disp_yn = 'Y' AND tidy_attempts < :max
                      AND (tidy_status = 'PENDING'
                           OR tidy_status = 'RUNNING' AND tidy_at < clock_timestamp() - make_interval(secs => :stale))
                    ORDER BY tidy_at NULLS FIRST, id
                    LIMIT 1
                    FOR UPDATE SKIP LOCKED)
                RETURNING id, tidy_token, user_id, image_blob, category, subcategory, color,
                          meta_json -> 'sleeve' ->> 'name' AS sleeve, meta_json -> 'print' ->> 'name' AS print,
                          meta_json -> 'color_name' ->> 'name' AS photo_color
                """)
                .param("max", maxAttempts).param("stale", staleSeconds)
                .query((rs, row) -> new TidyJob(rs.getLong("id"), rs.getObject("tidy_token", UUID.class), rs.getLong("user_id"), rs.getString("image_blob"),
                        rs.getString("category"), rs.getString("subcategory"), rs.getString("color"),
                        rs.getString("sleeve"), rs.getString("print"), rs.getString("photo_color")))
                .optional();
    }

    /** 시도 횟수를 다 쓴 대기·멈춘 작업은 FAILED (원래 크롭을 계속 쓴다). */
    public int failExhaustedTidy(int maxAttempts, int staleSeconds) {
        return jdbc.sql("""
                UPDATE public.closet_items SET tidy_status = 'FAILED', tidy_at = clock_timestamp()
                WHERE tidy_attempts >= :max
                  AND (tidy_status = 'PENDING'
                       OR tidy_status = 'RUNNING' AND tidy_at < clock_timestamp() - make_interval(secs => :stale))
                """)
                .param("max", maxAttempts).param("stale", staleSeconds)
                .update();
    }

    /** 다시 대기열 뒤로. refund면 이번 시도를 횟수에서 뺀다 (ML 처리량 한도 429처럼 옷 탓이 아닌 경우). 지금 시도(token)일 때만. */
    public boolean retryTidy(long itemId, UUID token, boolean refund) {
        return jdbc.sql("""
                UPDATE public.closet_items
                SET tidy_status = 'PENDING', tidy_at = clock_timestamp(), tidy_token = NULL,
                    tidy_attempts = CASE WHEN :refund THEN greatest(tidy_attempts - 1, 0) ELSE tidy_attempts END
                WHERE id = :id AND tidy_status = 'RUNNING' AND tidy_token = :token
                """)
                .param("refund", refund).param("id", itemId).param("token", token)
                .update() == 1;
    }

    /** 결과를 쓴다. 지금 시도(token)가 아니면(멈춰서 다른 서버가 다시 가져감) 아무것도 바꾸지 않고 false. */
    public boolean finishTidy(long itemId, UUID token, boolean done, String tidyBlob) {
        return jdbc.sql("""
                UPDATE public.closet_items
                SET tidy_status = :status, tidy_blob = :tidy, tidy_at = clock_timestamp(), tidy_token = NULL
                WHERE id = :id AND tidy_status = 'RUNNING' AND tidy_token = :token
                """)
                .param("status", done ? "DONE" : "FAILED").param("tidy", tidyBlob, Types.VARCHAR)
                .param("id", itemId).param("token", token)
                .update() == 1;
    }

    /** 확정하지 않고 days일 넘게 남은 임시 등록을 지운다 (캘린더·코디는 확정된 옷만 가리키므로 걸리는 행이 없다). */
    public int deleteStaleDrafts(int days) {
        return jdbc.sql("DELETE FROM public.closet_items WHERE status = 'DRAFT' AND created_at < clock_timestamp() - make_interval(days => ?)")
                .param(days).update();
    }

    public record TidyJob(long id, UUID token, long userId, String imageBlob, String category, String subcategory, String color,
            String sleeve, String print, String photoColor) { }
}
