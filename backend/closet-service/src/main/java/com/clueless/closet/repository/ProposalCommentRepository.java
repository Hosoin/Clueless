package com.clueless.closet.repository;

import java.util.List;
import java.util.Optional;

import com.clueless.closet.repository.OotdCommentRepository.Comment;
import com.clueless.closet.repository.OotdPostRepository.Cursor;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import static com.clueless.closet.repository.OotdCommentRepository.pageJoin;
import static com.clueless.closet.repository.OotdCommentRepository.readPage;

@Repository
public class ProposalCommentRepository {
    private static final String TARGET = """
            FROM public.outfit_proposals p JOIN public.outfit_requests req USING (request_id)
            """;
    private static final String FRIEND_PAIR = """
            (LEAST(f.requester_id, f.recipient_id) = LEAST(req.requester_id, %1$s)
             AND GREATEST(f.requester_id, f.recipient_id) = GREATEST(req.requester_id, %1$s))
            """;
    // The proposer always needs a current friendship; a different invited viewer needs a second one.
    private static final String VISIBLE = """
            p.proposal_id = :id AND req.cancelled_at IS NULL AND p.submitted_at IS NOT NULL
            AND (req.requester_id = :viewer OR EXISTS (
                SELECT 1 FROM public.outfit_proposals invitation
                WHERE invitation.request_id = req.request_id AND invitation.recipient_id = :viewer
            ))
            AND (SELECT count(*) FROM (
                SELECT f.relation_id FROM public.friend_relations f WHERE f.status = 'MADE' AND (
            """ + FRIEND_PAIR.formatted("p.recipient_id") + " OR " + FRIEND_PAIR.formatted(":viewer") + """
                ) ORDER BY f.relation_id %s
            ) friends) = CASE WHEN :viewer IN (req.requester_id, p.recipient_id) THEN 1 ELSE 2 END
            AND EXISTS (
                SELECT 1 FROM public.outfit_proposal_items chosen
                JOIN public.outfit_request_items candidate USING (request_id, request_item_id)
                JOIN public.closet_items item ON item.id = candidate.closet_item_id
                WHERE chosen.request_id = req.request_id AND chosen.proposal_id = p.proposal_id
                    AND item.user_id = req.requester_id AND item.status = 'CONFIRMED'
                    AND item.disp_yn = 'Y' AND item.share_yn = 'Y'
                %s
            )
            """;
    private static final String OPEN = "req.target_date >= (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date";
    private static final String OWN_COMMENT = "c.comment_id = :comment AND c.author_id = :viewer AND c.disp_yn = 'Y'";

    private final JdbcClient jdbc;

    public ProposalCommentRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<List<Comment>> list(long viewer, long proposalId, Cursor cursor, int limit) {
        return readPage(jdbc.sql("SELECT page.*, " + OPEN + " AS writable, false AS can_moderate " + TARGET
                + pageJoin("c.proposal_id = p.proposal_id AND c.disp_yn = 'Y'", cursor)
                + "WHERE " + VISIBLE.formatted("", "") + "ORDER BY page.created_at, page.comment_id"),
                viewer, proposalId, cursor, limit);
    }

    public Optional<Long> ownTarget(long viewer, long commentId) {
        return jdbc.sql("SELECT proposal_id FROM public.community_comments c WHERE c.proposal_id IS NOT NULL AND " + OWN_COMMENT)
                .param("viewer", viewer).param("comment", commentId).query(Long.class).optional();
    }

    // Serialize with request and proposal writes before taking a fresh visibility snapshot.
    public Optional<Long> lockRequest(long proposalId) {
        return jdbc.sql("SELECT req.request_id " + TARGET + """
                WHERE p.proposal_id = :id AND req.cancelled_at IS NULL FOR NO KEY UPDATE OF req
                """).param("id", proposalId).query(Long.class).optional();
    }

    public boolean lockVisible(long viewer, long proposalId, long requestId) {
        return jdbc.sql("SELECT p.proposal_id " + TARGET + "WHERE req.request_id = :request AND "
                + VISIBLE.formatted("FOR SHARE OF f", "FOR SHARE OF item") + "FOR SHARE OF p")
                .param("viewer", viewer).param("id", proposalId).param("request", requestId).query(Long.class).optional().isPresent();
    }

    public boolean lockOwnComment(long viewer, long proposalId, long commentId) {
        return jdbc.sql("SELECT c.comment_id FROM public.community_comments c WHERE c.proposal_id = :id AND " + OWN_COMMENT
                + " FOR UPDATE OF c")
                .param("viewer", viewer).param("id", proposalId).param("comment", commentId).query(Long.class).optional().isPresent();
    }

    public Optional<Long> insert(long viewer, long proposalId, long requestId, String body) {
        return jdbc.sql("""
                INSERT INTO public.community_comments (proposal_id, author_id, body, created_at, updated_at)
                SELECT :id, :viewer, :body, statement_timestamp(), statement_timestamp()
                FROM public.outfit_requests req WHERE req.request_id = :request AND
                """ + OPEN + " RETURNING comment_id")
                .param("viewer", viewer).param("id", proposalId).param("request", requestId).param("body", body)
                .query(Long.class).optional();
    }

    public boolean mutate(long viewer, long proposalId, long requestId, long commentId, String body) {
        var statement = jdbc.sql("UPDATE public.community_comments c SET " + (body == null ? "disp_yn = 'N'" : "body = :body") + """
                , updated_at = clock_timestamp() FROM public.outfit_requests req
                WHERE req.request_id = :request AND c.proposal_id = :id AND
                """ + OWN_COMMENT + " AND " + OPEN)
                .param("viewer", viewer).param("id", proposalId).param("request", requestId).param("comment", commentId);
        return (body == null ? statement : statement.param("body", body)).update() == 1;
    }
}
