package com.clueless.closet.repository;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class OutfitRequestRepository {
    private static final String SEOUL_TODAY = "(clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date";
    private static final String SHARED_ITEM = "c.user_id = req.requester_id AND c.status = 'CONFIRMED' AND c.disp_yn = 'Y' AND c.share_yn = 'Y'";
    private static final String CURRENT_FRIEND = """
            EXISTS (SELECT 1 FROM public.friend_relations f WHERE f.status = 'MADE'
                AND LEAST(f.requester_id, f.recipient_id) = LEAST(req.requester_id, %1$s)
                AND GREATEST(f.requester_id, f.recipient_id) = GREATEST(req.requester_id, %1$s))
            """;
    private static final String INVITED_FRIEND = "me.proposal_id IS NOT NULL AND " + CURRENT_FRIEND.formatted("me.recipient_id");
    private static final String CAN_READ = "(req.requester_id = :viewer OR (" + INVITED_FRIEND + "))";
    private static final String MY_INVITATION = """
            LEFT JOIN public.outfit_proposals me ON me.request_id = req.request_id AND me.recipient_id = :viewer
            """;
    private static final String CANDIDATES = """
            JOIN public.outfit_request_items ri ON ri.request_id = req.request_id
            JOIN public.closet_items c ON c.id = ri.closet_item_id AND
            """ + SHARED_ITEM + "\n";
    private static final String IMAGE_KEY = """
            CASE WHEN c.tidy_status = 'DONE' AND NULLIF(btrim(c.tidy_blob), '') IS NOT NULL
                 THEN c.tidy_blob ELSE c.image_blob END AS image_key
            """;
    private static final String VISIBLE_PROPOSALS = """
            FROM public.outfit_proposals p
            WHERE p.request_id = req.request_id AND p.submitted_at IS NOT NULL AND
            """ + CURRENT_FRIEND.formatted("p.recipient_id") + """
            AND EXISTS (
                SELECT 1 FROM public.outfit_proposal_items pi
                """ + CANDIDATES + """
                WHERE pi.request_id = p.request_id AND pi.proposal_id = p.proposal_id AND pi.request_item_id = ri.request_item_id
            )
            """;
    private static final String READ_REQUESTS = """
            SELECT req.request_id, req.requester_id, u.nick_name, req.title, req.target_date, req.occasion, req.note,
                   req.created_at, req.updated_at, visible.proposal_count, visible.selected_proposal_id,
                   me.proposal_id AS invitation_proposal_id, me.submitted_at IS NOT NULL AS viewer_submitted
            FROM public.outfit_requests req
            JOIN public.user_info u ON u.id = req.requester_id
            """ + MY_INVITATION + """
            CROSS JOIN LATERAL (
                SELECT count(*) AS proposal_count, max(p.proposal_id) FILTER (WHERE p.selected_at IS NOT NULL) AS selected_proposal_id
                """ + VISIBLE_PROPOSALS + """
            ) visible
            WHERE req.cancelled_at IS NULL AND
            """;

    private final JdbcClient jdbc;

    public OutfitRequestRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public boolean lockFriends(long owner, List<Long> ids) {
        return jdbc.sql("""
                SELECT relation_id FROM public.friend_relations
                WHERE status = 'MADE' AND ((requester_id = :owner AND recipient_id IN (:ids))
                    OR (recipient_id = :owner AND requester_id IN (:ids)))
                ORDER BY relation_id FOR SHARE
                """)
                .param("owner", owner).param("ids", ids).query(Long.class).list().size() == ids.size();
    }

    public boolean lockItems(long owner, List<Long> ids) {
        return jdbc.sql("""
                SELECT id FROM public.closet_items
                WHERE user_id = :owner AND id IN (:ids) AND status = 'CONFIRMED' AND disp_yn = 'Y' AND share_yn = 'Y'
                ORDER BY id FOR SHARE
                """)
                .param("owner", owner).param("ids", ids).query(Long.class).list().size() == ids.size();
    }

    public long insert(long owner, String title, LocalDate targetDate, String occasion, String note,
            List<Long> recipients, List<Long> items) {
        long id = jdbc.sql("""
                INSERT INTO public.outfit_requests (requester_id, title, target_date, occasion, note)
                VALUES (:owner, :title, :targetDate, :occasion, :note) RETURNING request_id
                """)
                .param("owner", owner).param("title", title).param("targetDate", targetDate)
                .param("occasion", occasion).param("note", note).query(Long.class).single();
        jdbc.sql("""
                INSERT INTO public.outfit_request_items (request_id, closet_item_id, position)
                SELECT :id, item_id, position FROM unnest(ARRAY[:items]::bigint[]) WITH ORDINALITY AS items(item_id, position)
                """)
                .param("id", id).param("items", items).update();
        jdbc.sql("""
                INSERT INTO public.outfit_proposals (request_id, recipient_id)
                SELECT :id, recipient_id FROM unnest(ARRAY[:recipients]::bigint[]) AS recipients(recipient_id)
                """)
                .param("id", id).param("recipients", recipients).update();
        return id;
    }

    // Other writers (including proposal submission) must take the parent lock before any proposal row lock.
    public Optional<EditableRequest> lockOwnedRequest(long owner, long id) {
        return jdbc.sql("""
                SELECT target_date FROM public.outfit_requests
                WHERE request_id = :id AND requester_id = :owner AND cancelled_at IS NULL
                FOR NO KEY UPDATE
                """)
                .param("owner", owner).param("id", id)
                .query((rs, row) -> new EditableRequest(rs.getObject("target_date", LocalDate.class))).optional();
    }

    public Optional<SubmissionRequest> lockSubmissionRequest(long id, long proposalId, long actor) {
        return jdbc.sql("""
                SELECT req.requester_id, req.target_date FROM public.outfit_requests req
                WHERE req.request_id = :id AND req.cancelled_at IS NULL AND req.requester_id <> :actor
                  AND EXISTS (SELECT 1 FROM public.outfit_proposals p WHERE p.request_id = req.request_id
                              AND p.proposal_id = :proposalId AND p.recipient_id = :actor)
                FOR NO KEY UPDATE OF req
                """).param("id", id).param("proposalId", proposalId).param("actor", actor)
                .query((rs, row) -> new SubmissionRequest(rs.getLong("requester_id"), rs.getObject("target_date", LocalDate.class))).optional();
    }

    public Optional<ProposalWrite> lockProposal(long id, long proposalId) {
        return jdbc.sql("""
                SELECT recipient_id, submitted_at IS NOT NULL AS submitted, selected_at IS NOT NULL AS selected
                FROM public.outfit_proposals WHERE request_id = :id AND proposal_id = :proposalId FOR UPDATE
                """).param("id", id).param("proposalId", proposalId)
                .query((rs, row) -> new ProposalWrite(rs.getLong("recipient_id"), rs.getBoolean("submitted"), rs.getBoolean("selected"))).optional();
    }

    public void lockProposals(long id) {
        jdbc.sql("""
                SELECT proposal_id FROM public.outfit_proposals WHERE request_id = :id ORDER BY proposal_id FOR UPDATE
                """).param("id", id).query(Long.class).list();
    }

    public boolean hasSubmission(long id) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM public.outfit_proposals WHERE request_id = :id AND submitted_at IS NOT NULL)
                """).param("id", id).query(Boolean.class).single();
    }

    public void lockExistingCandidateItems(long id) {
        jdbc.sql("""
                SELECT c.id FROM public.outfit_request_items ri
                JOIN public.closet_items c ON c.id = ri.closet_item_id
                WHERE ri.request_id = :id ORDER BY c.id FOR SHARE OF c
                """).param("id", id).query(Long.class).list();
    }

    public List<Long> candidateIds(long id) {
        return jdbc.sql("""
                SELECT closet_item_id FROM public.outfit_request_items WHERE request_id = :id ORDER BY position
                """).param("id", id).query(Long.class).list();
    }

    public void replaceCandidates(long id, List<Long> items) {
        jdbc.sql("""
                DELETE FROM public.outfit_request_items WHERE request_id = :id AND closet_item_id NOT IN (:items)
                """).param("id", id).param("items", items).update();
        // Immediate unique positions cannot be swapped in place; move retained rows out of the target range first.
        jdbc.sql("""
                WITH retained AS (
                    SELECT request_item_id, row_number() OVER (ORDER BY position) AS n
                    FROM public.outfit_request_items WHERE request_id = :id
                ), free AS (
                    SELECT pos, row_number() OVER (ORDER BY pos) AS n
                    FROM generate_series(:size + 1, :size * 3) AS slots(pos)
                    WHERE NOT EXISTS (SELECT 1 FROM public.outfit_request_items ri WHERE ri.request_id = :id AND ri.position = pos)
                )
                UPDATE public.outfit_request_items ri SET position = free.pos
                FROM retained JOIN free USING (n)
                WHERE ri.request_item_id = retained.request_item_id
                """).param("id", id).param("size", items.size()).update();
        jdbc.sql("""
                INSERT INTO public.outfit_request_items (request_id, closet_item_id, position)
                SELECT :id, item_id, position FROM unnest(ARRAY[:items]::bigint[]) WITH ORDINALITY AS items(item_id, position)
                ON CONFLICT (request_id, closet_item_id) DO UPDATE SET position = EXCLUDED.position
                """).param("id", id).param("items", items).update();
    }

    // Called with the parent already locked; use the old row's date and the wall clock after lock waits.
    private static final String OPEN_WRITE = "WHERE request_id = :id AND target_date >= " + SEOUL_TODAY;

    public boolean patch(long id, String title, LocalDate targetDate, boolean setOccasion, String occasion, boolean setNote, String note) {
        return jdbc.sql("""
                WITH write_day AS MATERIALIZED (SELECT %s AS seoul_date)
                UPDATE public.outfit_requests SET title = COALESCE(:title, title), target_date = COALESCE(:targetDate, target_date),
                    occasion = CASE WHEN :setOccasion THEN :occasion ELSE occasion END,
                    note = CASE WHEN :setNote THEN :note ELSE note END, updated_at = statement_timestamp()
                FROM write_day
                WHERE request_id = :id AND target_date >= write_day.seoul_date
                    AND COALESCE(:targetDate, target_date) >= write_day.seoul_date
                """.formatted(SEOUL_TODAY)).param("id", id).param("title", title).param("targetDate", targetDate)
                .param("setOccasion", setOccasion).param("occasion", occasion).param("setNote", setNote).param("note", note).update() == 1;
    }

    public boolean cancel(long id) {
        return jdbc.sql("""
                UPDATE public.outfit_requests SET cancelled_at = statement_timestamp(), updated_at = statement_timestamp()
                """ + OPEN_WRITE).param("id", id).update() == 1;
    }

    public List<Long> lockVisibleProposalItems(long id, long proposalId) {
        return jdbc.sql("""
                SELECT ri.request_item_id FROM public.outfit_requests req
                """ + CANDIDATES + """
                JOIN public.outfit_proposal_items pi ON pi.request_id = ri.request_id AND pi.request_item_id = ri.request_item_id
                WHERE req.request_id = :id AND pi.proposal_id = :proposalId ORDER BY c.id FOR SHARE OF c
                """).param("id", id).param("proposalId", proposalId).query(Long.class).list();
    }

    public boolean lockSubmissionItems(long id, List<Long> items) {
        return jdbc.sql("""
                SELECT ri.request_item_id FROM public.outfit_requests req
                """ + CANDIDATES + """
                WHERE req.request_id = :id AND ri.request_item_id IN (:items) ORDER BY c.id FOR SHARE OF c
                """).param("id", id).param("items", items).query(Long.class).list().size() == items.size();
    }

    public List<Long> proposalItemIds(long id, long proposalId) {
        return jdbc.sql("""
                SELECT request_item_id FROM public.outfit_proposal_items WHERE request_id = :id AND proposal_id = :proposalId
                ORDER BY position
                """).param("id", id).param("proposalId", proposalId).query(Long.class).list();
    }

    public void replaceProposalItems(long id, long proposalId, long actor, List<Long> items) {
        jdbc.sql("""
                DELETE FROM public.outfit_proposal_items pi USING public.outfit_proposals p
                WHERE pi.request_id = :id AND pi.proposal_id = :proposalId
                  AND p.request_id = pi.request_id AND p.proposal_id = pi.proposal_id AND p.recipient_id = :actor
                """).param("id", id).param("proposalId", proposalId).param("actor", actor).update();
        jdbc.sql("""
                INSERT INTO public.outfit_proposal_items (request_id, proposal_id, request_item_id, position)
                SELECT req.request_id, p.proposal_id, ri.request_item_id, items.position
                FROM public.outfit_requests req
                """ + CANDIDATES + """
                JOIN public.outfit_proposals p ON p.request_id = req.request_id
                JOIN unnest(ARRAY[:items]::bigint[]) WITH ORDINALITY AS items(item_id, position) ON items.item_id = ri.request_item_id
                WHERE req.request_id = :id AND p.proposal_id = :proposalId AND p.recipient_id = :actor
                """).param("id", id).param("proposalId", proposalId).param("actor", actor).param("items", items).update();
    }

    public void insertInitialComment(long id, long proposalId, long actor, String comment) {
        jdbc.sql("""
                INSERT INTO public.community_comments (proposal_id, author_id, body)
                SELECT proposal_id, recipient_id, :comment FROM public.outfit_proposals
                WHERE request_id = :id AND proposal_id = :proposalId AND recipient_id = :actor AND submitted_at IS NULL
                """).param("id", id).param("proposalId", proposalId).param("actor", actor).param("comment", comment).update();
    }

    public boolean markSubmitted(long id, long proposalId, long actor) {
        return jdbc.sql("""
                WITH write_time AS MATERIALIZED (SELECT clock_timestamp() AS at)
                UPDATE public.outfit_proposals p SET submitted_at = COALESCE(p.submitted_at, write_time.at)
                FROM public.outfit_requests req CROSS JOIN write_time
                WHERE req.request_id = :id AND req.cancelled_at IS NULL AND p.request_id = req.request_id
                  AND p.proposal_id = :proposalId AND p.recipient_id = :actor
                  AND req.target_date >= (write_time.at AT TIME ZONE 'Asia/Seoul')::date
                """).param("id", id).param("proposalId", proposalId).param("actor", actor).update() == 1;
    }

    public void clearOtherSelection(long id, long proposalId) {
        jdbc.sql("""
                UPDATE public.outfit_proposals SET selected_at = NULL
                WHERE request_id = :id AND proposal_id <> :proposalId AND selected_at IS NOT NULL
                """).param("id", id).param("proposalId", proposalId).update();
    }

    public boolean markSelected(long id, long proposalId, long actor) {
        return jdbc.sql("""
                WITH write_time AS MATERIALIZED (SELECT clock_timestamp() AS at)
                UPDATE public.outfit_proposals p SET selected_at = COALESCE(p.selected_at, write_time.at)
                FROM public.outfit_requests req CROSS JOIN write_time
                WHERE req.request_id = :id AND req.requester_id = :actor AND req.cancelled_at IS NULL
                  AND p.request_id = req.request_id AND p.proposal_id = :proposalId AND p.submitted_at IS NOT NULL
                  AND req.target_date >= (write_time.at AT TIME ZONE 'Asia/Seoul')::date
                """).param("id", id).param("proposalId", proposalId).param("actor", actor).update() == 1;
    }

    public List<RequestRow> list(long viewer, boolean sent) {
        return jdbc.sql(READ_REQUESTS + (sent ? "req.requester_id = :viewer" : INVITED_FRIEND)
                + " ORDER BY req.created_at DESC, req.request_id DESC")
                .param("viewer", viewer).query((rs, row) -> requestRow(rs, false)).list();
    }

    public Optional<RequestRow> find(long viewer, long id) {
        return jdbc.sql(READ_REQUESTS + "req.request_id = :id AND " + CAN_READ)
                .param("viewer", viewer).param("id", id).query((rs, row) -> requestRow(rs, true)).optional();
    }

    // Called only after find() in the same read snapshot.
    public List<ItemRow> items(long id) {
        return jdbc.sql("""
                SELECT ri.request_item_id, ri.position, c.id AS closet_item_id, c.name, c.category,
                """ + IMAGE_KEY + " FROM public.outfit_requests req " + CANDIDATES + """
                WHERE req.request_id = :id ORDER BY ri.position
                """)
                .param("id", id).query((rs, row) -> new ItemRow(rs.getLong("request_item_id"), rs.getLong("closet_item_id"),
                        rs.getInt("position"), rs.getString("name"), rs.getString("category"), rs.getString("image_key"))).list();
    }

    public List<ProposalRow> proposals(long id) {
        return jdbc.sql("""
                SELECT p.proposal_id, p.recipient_id, u.nick_name, p.submitted_at, p.selected_at,
                       ARRAY(SELECT ri.request_item_id FROM public.outfit_proposal_items pi
                """ + CANDIDATES + """
                       WHERE pi.request_id = p.request_id AND pi.proposal_id = p.proposal_id AND pi.request_item_id = ri.request_item_id
                       ORDER BY pi.position) AS item_ids
                FROM public.outfit_requests req
                CROSS JOIN LATERAL (SELECT p.*
                """ + VISIBLE_PROPOSALS + """
                ) p
                JOIN public.user_info u ON u.id = p.recipient_id
                WHERE req.request_id = :id ORDER BY p.submitted_at, p.proposal_id
                """)
                .param("id", id).query((rs, row) -> new ProposalRow(rs.getLong("proposal_id"), rs.getLong("recipient_id"),
                        rs.getString("nick_name"), instant(rs, "submitted_at"), instant(rs, "selected_at"),
                        List.of((Long[]) rs.getArray("item_ids").getArray()))).list();
    }

    public Optional<ImageRow> image(long viewer, long id, long itemId) {
        return jdbc.sql("SELECT req.requester_id, " + IMAGE_KEY + " FROM public.outfit_requests req " + MY_INVITATION + CANDIDATES + """
                WHERE req.cancelled_at IS NULL AND req.request_id = :id AND ri.request_item_id = :itemId AND
                """ + CAN_READ)
                .param("viewer", viewer).param("id", id).param("itemId", itemId)
                .query((rs, row) -> new ImageRow(rs.getLong("requester_id"), rs.getString("image_key"))).optional();
    }

    private static RequestRow requestRow(ResultSet rs, boolean includeSubmittedSlot) throws SQLException {
        return new RequestRow(rs.getLong("request_id"), rs.getLong("requester_id"), rs.getString("nick_name"),
                rs.getString("title"), rs.getObject("target_date", LocalDate.class), rs.getString("occasion"), rs.getString("note"),
                instant(rs, "created_at"), instant(rs, "updated_at"), rs.getLong("proposal_count"),
                rs.getObject("selected_proposal_id", Long.class), includeSubmittedSlot || !rs.getBoolean("viewer_submitted")
                        ? rs.getObject("invitation_proposal_id", Long.class) : null);
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        var value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }

    public record RequestRow(long id, long owner, String nickName, String title, LocalDate targetDate, String occasion, String note,
            Instant createdAt, Instant updatedAt, long proposalCount, Long selectedProposalId, Long invitationProposalId) { }
    public record EditableRequest(LocalDate targetDate) { }
    public record SubmissionRequest(long owner, LocalDate targetDate) { }
    public record ProposalWrite(long recipient, boolean submitted, boolean selected) { }
    public record ItemRow(long id, long closetItemId, int position, String name, String category, String imageKey) { }
    public record ProposalRow(long id, long recipient, String nickName, Instant submittedAt, Instant selectedAt, List<Long> itemIds) { }
    public record ImageRow(long owner, String imageKey) { }
}
