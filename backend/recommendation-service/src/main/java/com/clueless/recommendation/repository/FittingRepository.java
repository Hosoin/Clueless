package com.clueless.recommendation.repository;

import java.sql.Types;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** 가상 피팅 작업 (public.outfit_fittings, 마이그레이션 014). items의 id는 문자열 (옷 id 숫자 또는 "mock:…"). */
@Repository
public class FittingRepository {

    private final JdbcClient jdbc;

    public FittingRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** 사용자 행을 잠가 같은 사용자의 요청을 차례로 (진행 중 확인·하루 한도가 겹치지 않게). 없거나 비활성이면 false. */
    public boolean lockUser(long userId) {
        return jdbc.sql("SELECT id FROM public.user_info WHERE id = ? AND status = 'ACTIVE' FOR NO KEY UPDATE")
                .param(userId).query(Long.class).optional().isPresent();
    }

    public Optional<String> sex(long userId) {
        return jdbc.sql("SELECT sex FROM public.user_info WHERE id = ?").param(userId).query(String.class).optional()
                .filter(s -> s != null);
    }

    /** 내 확정·안 지운 옷 (피팅에 쓸 값). 사진은 정리가 끝났으면 정리 사진, 아니면 원래 크롭. */
    public List<Item> items(long userId, List<Long> ids) {
        return jdbc.sql("""
                SELECT id, category, subcategory, color, meta_json -> 'sleeve' ->> 'name' AS sleeve, meta_json -> 'print' ->> 'name' AS print,
                       CASE WHEN tidy_status = 'DONE' AND NULLIF(btrim(tidy_blob), '') IS NOT NULL THEN tidy_blob
                            ELSE NULLIF(btrim(image_blob), '') END AS image, tidy_status
                FROM public.closet_items
                WHERE user_id = :userId AND id IN (:ids) AND status = 'CONFIRMED' AND disp_yn = 'Y'
                """)
                .param("userId", userId).param("ids", ids)
                .query((rs, row) -> new Item(rs.getLong("id"), rs.getString("category"), rs.getString("subcategory"), rs.getString("color"),
                        rs.getString("sleeve"), rs.getString("print"), rs.getString("image"), rs.getString("tidy_status")))
                .list();
    }

    public Optional<Job> active(long userId) {
        return jdbc.sql(SELECT + " WHERE f.user_id = ? AND f.status IN ('PENDING', 'RUNNING') ORDER BY f.created_at DESC LIMIT 1")
                .param(userId).query(FittingRepository::job).optional();
    }

    public Optional<Job> find(long userId, UUID jobId) {
        return jdbc.sql(SELECT + " WHERE f.user_id = ? AND f.job_id = ?").params(userId, jobId).query(FittingRepository::job).optional();
    }

    /** 오늘(서울) 새로 만든 피팅 수: 저장한 사진을 다시 쓴 것·실패한 것은 세지 않는다. */
    public int usedToday(long userId) {
        return jdbc.sql("""
                SELECT count(*) FROM public.outfit_fittings
                WHERE user_id = ? AND NOT cached AND status <> 'FAILED'
                  AND created_at >= (date_trunc('day', clock_timestamp() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul')
                """).param(userId).query(Integer.class).single();
    }

    /**
     * 같은 조합으로 만들어 색 검사를 통과한 사진. 단 ML 프롬프트 버전이 가장 최근에 새로 만든 사진의 버전과 같을 때만
     * (ML 프롬프트가 바뀌면 그다음부터 같은 코디도 다시 만든다).
     */
    public Optional<String> cachedImage(long userId, String cacheKey) {
        return jdbc.sql("""
                SELECT f.image_blob FROM public.outfit_fittings f
                WHERE f.user_id = ? AND f.cache_key = ? AND f.status = 'DONE' AND f.passed AND f.image_blob IS NOT NULL
                  AND f.prompt_version IS NOT DISTINCT FROM (
                      SELECT l.prompt_version FROM public.outfit_fittings l
                      WHERE l.status = 'DONE' AND NOT l.cached ORDER BY l.finished_at DESC LIMIT 1)
                ORDER BY f.finished_at DESC LIMIT 1
                """).params(userId, cacheKey).query(String.class).optional();
    }

    public void insert(UUID jobId, long userId, String avatar, String itemsJson, String cacheKey, String cachedImage) {
        jdbc.sql("""
                INSERT INTO public.outfit_fittings (job_id, user_id, avatar, items, cache_key, cached, status, image_blob, passed, finished_at)
                VALUES (:id, :userId, :avatar, CAST(:items AS jsonb), :key, :cached,
                        CASE WHEN :cached THEN 'DONE' ELSE 'PENDING' END, :image,
                        CASE WHEN :cached THEN true END, CASE WHEN :cached THEN clock_timestamp() END)
                """)
                .param("id", jobId).param("userId", userId).param("avatar", avatar).param("items", itemsJson).param("key", cacheKey)
                .param("cached", cachedImage != null).param("image", cachedImage, Types.VARCHAR)
                .update();
    }

    /**
     * 처리할 작업 하나를 RUNNING으로 가져간다 (SKIP LOCKED, 시도마다 새 token).
     * 옷 사진을 아직 정리 중이면(PENDING·RUNNING) 기다린다. 단 요청한 지 tidyWaitSeconds가 지나면 원래 크롭으로 진행.
     */
    public Optional<Claimed> claim(int maxAttempts, int staleSeconds, int tidyWaitSeconds) {
        return jdbc.sql("""
                UPDATE public.outfit_fittings
                SET status = 'RUNNING', attempts = attempts + 1, started_at = clock_timestamp(), token = gen_random_uuid()
                WHERE job_id = (
                    SELECT j.job_id FROM public.outfit_fittings j
                    WHERE j.attempts < :max
                      AND (j.status = 'PENDING' OR j.status = 'RUNNING' AND j.started_at < clock_timestamp() - make_interval(secs => :stale))
                      AND (j.created_at < clock_timestamp() - make_interval(secs => :wait) OR NOT EXISTS (
                            SELECT 1 FROM jsonb_array_elements(j.items) e
                            JOIN public.closet_items c ON c.id = CASE WHEN e ->> 'id' ~ '^[0-9]{1,18}$' THEN (e ->> 'id')::bigint END
                            WHERE c.tidy_status IN ('PENDING', 'RUNNING')))
                    ORDER BY j.created_at LIMIT 1
                    FOR UPDATE OF j SKIP LOCKED)
                RETURNING job_id, token, attempts, user_id, avatar, items::text AS items
                """)
                .param("max", maxAttempts).param("stale", staleSeconds).param("wait", tidyWaitSeconds)
                .query((rs, row) -> new Claimed(rs.getObject("job_id", UUID.class), rs.getObject("token", UUID.class), rs.getInt("attempts"),
                        rs.getLong("user_id"), rs.getString("avatar"), rs.getString("items")))
                .optional();
    }

    /** 결과를 쓴다. 지금 시도(token)가 아니면 아무것도 바꾸지 않고 false. */
    public boolean finish(UUID jobId, UUID token, boolean done, String errorCode, String imageBlob, Boolean passed, String promptVersion) {
        return jdbc.sql("""
                UPDATE public.outfit_fittings
                SET status = :status, error_code = :error, image_blob = :image, passed = :passed, prompt_version = :version,
                    finished_at = clock_timestamp(), token = NULL
                WHERE job_id = :id AND status = 'RUNNING' AND token = :token
                """)
                .param("status", done ? "DONE" : "FAILED").param("error", errorCode, Types.VARCHAR).param("image", imageBlob, Types.VARCHAR)
                .param("passed", passed, Types.BOOLEAN).param("version", promptVersion, Types.VARCHAR).param("id", jobId).param("token", token)
                .update() == 1;
    }

    /** 다시 대기. refund면 이번 시도를 세지 않는다 (생성 한도 429). 마지막 오류를 남겨 두었다가 끝내 실패하면 그 코드로. */
    public boolean retry(UUID jobId, UUID token, boolean refund, String errorCode) {
        return jdbc.sql("""
                UPDATE public.outfit_fittings
                SET status = 'PENDING', token = NULL, error_code = :error,
                    attempts = CASE WHEN :refund THEN greatest(attempts - 1, 0) ELSE attempts END
                WHERE job_id = :id AND status = 'RUNNING' AND token = :token
                """)
                .param("error", errorCode).param("refund", refund).param("id", jobId).param("token", token)
                .update() == 1;
    }

    /** 시도를 다 썼거나 너무 오래 기다린 작업은 FAILED (마지막 오류 코드, 없으면 기본). */
    public int failExpired(int maxAttempts, int staleSeconds, int expireSeconds) {
        return jdbc.sql("""
                UPDATE public.outfit_fittings
                SET status = 'FAILED', finished_at = clock_timestamp(), token = NULL,
                    error_code = COALESCE(error_code, CASE WHEN attempts >= :max THEN 'GENERATION_FAILED' ELSE 'TIMEOUT' END)
                WHERE (status = 'PENDING' OR status = 'RUNNING' AND started_at < clock_timestamp() - make_interval(secs => :stale))
                  AND (attempts >= :max OR created_at < clock_timestamp() - make_interval(secs => :expire))
                """)
                .param("max", maxAttempts).param("stale", staleSeconds).param("expire", expireSeconds)
                .update();
    }

    /** 이 작업의 옷 중 아직 정리 중인 것이 있는지 (상태 응답의 waitingFor). */
    public boolean waitingForTidy(UUID jobId) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM public.outfit_fittings j, jsonb_array_elements(j.items) e
                               JOIN public.closet_items c ON c.id = CASE WHEN e ->> 'id' ~ '^[0-9]{1,18}$' THEN (e ->> 'id')::bigint END
                               WHERE j.job_id = ? AND c.tidy_status IN ('PENDING', 'RUNNING'))
                """).param(jobId).query(Boolean.class).single();
    }

    private static final String SELECT = """
            SELECT f.job_id, f.status, f.error_code, f.image_blob, f.created_at, f.finished_at FROM public.outfit_fittings f""";

    private static Job job(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
        return new Job(rs.getObject("job_id", UUID.class), rs.getString("status"), rs.getString("error_code"), rs.getString("image_blob"),
                rs.getObject("created_at", OffsetDateTime.class), rs.getObject("finished_at", OffsetDateTime.class));
    }

    public record Item(long id, String category, String subcategory, String color, String sleeve, String print, String image,
            String tidyStatus) { }

    public record Job(UUID jobId, String status, String errorCode, String imageBlob, OffsetDateTime createdAt, OffsetDateTime finishedAt) { }

    public record Claimed(UUID jobId, UUID token, int attempts, long userId, String avatar, String itemsJson) { }
}
