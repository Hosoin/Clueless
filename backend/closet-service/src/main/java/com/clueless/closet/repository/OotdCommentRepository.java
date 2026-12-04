package com.clueless.closet.repository;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import com.clueless.closet.repository.OotdPostRepository.Cursor;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import static com.clueless.closet.repository.OotdPostRepository.VISIBILITY;
import static com.clueless.closet.repository.OotdPostRepository.VISIBLE;

@Repository
public class OotdCommentRepository {

    // Check and hold the same post and friendship rows as likes until the mutation finishes.
    private static final String LOCKED_POST = "SELECT p.post_id, p.author_id FROM public.ootd_posts p WHERE "
            + VISIBILITY.formatted("FOR SHARE OF f");
    private static final String ACTIVE_COMMENT = "c.proposal_id IS NULL AND c.disp_yn = 'Y'";

    private final JdbcClient jdbc;

    public OotdCommentRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<List<Comment>> list(long viewer, long postId, Cursor cursor, int limit) {
        return readPage(jdbc.sql("""
                SELECT page.*, true AS writable, p.author_id = :viewer AS can_moderate
                FROM public.ootd_posts p
                """ + pageJoin("c.post_id = p.post_id AND " + ACTIVE_COMMENT, cursor)
                + "WHERE p.post_id = :id AND " + VISIBLE + "ORDER BY page.created_at, page.comment_id"),
                viewer, postId, cursor, limit);
    }

    static String pageJoin(String match, Cursor cursor) {
        return """
                LEFT JOIN LATERAL (
                    SELECT c.comment_id, c.author_id, u.nick_name, c.body, c.created_at, c.updated_at
                    FROM public.community_comments c JOIN public.user_info u ON u.id = c.author_id
                    WHERE
                """ + match + "\n"
                + (cursor == null ? "" : "AND (c.created_at, c.comment_id) > (:afterTime, :afterId)\n")
                + """
                    ORDER BY c.created_at, c.comment_id LIMIT :limit
                ) page ON true
                """;
    }

    static Optional<List<Comment>> readPage(JdbcClient.StatementSpec query, long viewer, long targetId, Cursor cursor, int limit) {
        query.param("viewer", viewer).param("id", targetId).param("limit", limit);
        if (cursor != null) {
            query.param("afterTime", cursor.createdAt().atOffset(ZoneOffset.UTC)).param("afterId", cursor.id());
        }
        return query.query(rs -> {
            if (!rs.next()) {
                return Optional.empty();
            }
            List<Comment> comments = new ArrayList<>();
            do {
                long id = rs.getLong("comment_id");
                if (!rs.wasNull()) {
                    long author = rs.getLong("author_id");
                    boolean writable = rs.getBoolean("writable");
                    comments.add(new Comment(id, author, rs.getString("nick_name"), rs.getString("body"),
                            rs.getObject("created_at", OffsetDateTime.class).toInstant(),
                            rs.getObject("updated_at", OffsetDateTime.class).toInstant(), writable && author == viewer,
                            writable && (author == viewer || rs.getBoolean("can_moderate"))));
                }
            } while (rs.next());
            return Optional.of(comments);
        });
    }

    public Optional<Long> insert(long viewer, long postId, String body) {
        return jdbc.sql("""
                INSERT INTO public.community_comments (post_id, author_id, body)
                SELECT post_id, :viewer, :body FROM (
                """ + LOCKED_POST + "AND p.post_id = :id FOR SHARE OF p) target RETURNING comment_id")
                .param("viewer", viewer).param("id", postId).param("body", body).query(Long.class).optional();
    }

    public boolean update(long viewer, long commentId, String body) {
        return mutate(viewer, commentId, "body = :body", "c.author_id = :viewer").param("body", body).update() == 1;
    }

    public boolean delete(long viewer, long commentId) {
        return mutate(viewer, commentId, "disp_yn = 'N'", "(c.author_id = :viewer OR target.author_id = :viewer)").update() == 1;
    }

    private JdbcClient.StatementSpec mutate(long viewer, long commentId, String set, String permission) {
        return jdbc.sql("WITH target AS (" + LOCKED_POST + """
                AND p.post_id = (SELECT c.post_id FROM public.community_comments c WHERE c.comment_id = :id AND
                """ + ACTIVE_COMMENT + ") FOR SHARE OF p)\n"
                + "UPDATE public.community_comments c SET " + set + ", updated_at = clock_timestamp() FROM target\n"
                + "WHERE c.comment_id = :id AND c.post_id = target.post_id AND " + ACTIVE_COMMENT + " AND " + permission)
                .param("viewer", viewer).param("id", commentId);
    }

    public record Comment(long id, long authorId, String authorNickName, String body, Instant createdAt, Instant updatedAt,
            boolean canEdit, boolean canDelete) { }
}
