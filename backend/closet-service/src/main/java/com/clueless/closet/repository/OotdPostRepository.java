package com.clueless.closet.repository;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;

import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class OotdPostRepository {

    static final String VISIBILITY = """
            p.disp_yn = 'Y' AND (p.author_id = :viewer OR EXISTS (
                SELECT 1 FROM public.friend_relations f
                WHERE f.status = 'MADE'
                    AND LEAST(f.requester_id, f.recipient_id) = LEAST(p.author_id, CAST(:viewer AS bigint))
                    AND GREATEST(f.requester_id, f.recipient_id) = GREATEST(p.author_id, CAST(:viewer AS bigint))
                %s
            ))
            """;
    static final String VISIBLE = VISIBILITY.formatted("");
    // Keep the post and accepted friendship from being hidden or revoked until the write finishes.
    private static final String LIKE_TARGET = "WITH target AS (SELECT p.post_id FROM public.ootd_posts p WHERE p.post_id = :id AND "
            + VISIBILITY.formatted("FOR SHARE OF f") + "FOR SHARE OF p), changed AS (\n";
    private static final String SELECT_POST = """
            SELECT p.post_id, p.author_id, u.nick_name, p.caption, p.created_at, p.updated_at,
                (SELECT count(*) FROM public.ootd_post_likes l WHERE l.post_id = p.post_id) AS like_count,
                EXISTS (SELECT 1 FROM public.ootd_post_likes l WHERE l.post_id = p.post_id AND l.user_id = :viewer)
                    AS liked_by_me,
                (SELECT count(*) FROM public.community_comments c WHERE c.post_id = p.post_id AND c.disp_yn = 'Y')
                    AS comment_count
            FROM public.ootd_posts p JOIN public.user_info u ON u.id = p.author_id
            WHERE
            """;
    private static final RowMapper<Post> POST = (rs, row) -> new Post(rs.getLong("post_id"), rs.getLong("author_id"),
            rs.getString("nick_name"), rs.getString("caption"), rs.getObject("created_at", OffsetDateTime.class).toInstant(),
            rs.getObject("updated_at", OffsetDateTime.class).toInstant(), rs.getLong("like_count"),
            rs.getLong("comment_count"), rs.getBoolean("liked_by_me"));

    private final JdbcClient jdbc;

    public OotdPostRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public List<Post> list(long viewer, Cursor cursor, int limit) {
        var query = jdbc.sql(SELECT_POST + VISIBLE
                + (cursor == null ? "" : "AND (p.created_at, p.post_id) < (:beforeTime, :beforeId)\n")
                + "ORDER BY p.created_at DESC, p.post_id DESC LIMIT :limit")
                .param("viewer", viewer).param("limit", limit);
        if (cursor != null) {
            query.param("beforeTime", cursor.createdAt().atOffset(ZoneOffset.UTC)).param("beforeId", cursor.id());
        }
        return query.query(POST).list();
    }

    public Optional<Post> find(long viewer, long id) {
        return jdbc.sql(SELECT_POST + VISIBLE + "AND p.post_id = :id")
                .param("viewer", viewer).param("id", id).query(POST).optional();
    }

    public Optional<Photo> findPhoto(long viewer, long id) {
        return jdbc.sql("SELECT p.author_id, p.photo_blob FROM public.ootd_posts p WHERE " + VISIBLE
                        + "AND p.post_id = :id")
                .param("viewer", viewer).param("id", id)
                .query((rs, row) -> new Photo(rs.getLong("author_id"), rs.getString("photo_blob"))).optional();
    }

    public boolean like(long viewer, long id) {
        return mutateLike(viewer, id, """
                INSERT INTO public.ootd_post_likes (post_id, user_id) SELECT post_id, :viewer FROM target
                ON CONFLICT (post_id, user_id) DO NOTHING
                """);
    }

    public boolean unlike(long viewer, long id) {
        return mutateLike(viewer, id, """
                DELETE FROM public.ootd_post_likes l USING target t WHERE l.post_id = t.post_id AND l.user_id = :viewer
                """);
    }

    private boolean mutateLike(long viewer, long id, String mutation) {
        // Success means the target was visible, even if no like row changed.
        return jdbc.sql(LIKE_TARGET + mutation + ") SELECT EXISTS (SELECT 1 FROM target)")
                .param("viewer", viewer).param("id", id).query(Boolean.class).single();
    }

    public long insert(long author, String caption, String key) {
        return jdbc.sql("INSERT INTO public.ootd_posts (author_id, caption, photo_blob) VALUES (?, ?, ?) RETURNING post_id")
                .params(author, caption, key).query(Long.class).single();
    }

    public boolean ownsVisible(long author, long id) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM public.ootd_posts WHERE author_id = ? AND post_id = ? AND disp_yn = 'Y')")
                .params(author, id).query(Boolean.class).single();
    }

    public boolean update(long author, long id, String caption, String key) {
        return jdbc.sql("""
                UPDATE public.ootd_posts SET caption = COALESCE(?, caption), photo_blob = COALESCE(?, photo_blob),
                    updated_at = clock_timestamp()
                WHERE author_id = ? AND post_id = ? AND disp_yn = 'Y'
                """).param(caption).param(key).param(author).param(id).update() == 1;
    }

    public boolean delete(long author, long id) {
        return jdbc.sql("""
                UPDATE public.ootd_posts SET disp_yn = 'N', updated_at = clock_timestamp()
                WHERE author_id = ? AND post_id = ? AND disp_yn = 'Y'
                """).params(author, id).update() == 1;
    }

    public record Cursor(Instant createdAt, long id) { }

    public record Photo(long authorId, String key) { }

    public record Post(long id, long authorId, String authorNickName, String caption, Instant createdAt, Instant updatedAt,
            long likeCount, long commentCount, boolean likedByMe) { }
}
