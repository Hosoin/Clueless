package com.clueless.closet.repository;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class FriendRepository {

    private static final String PAIR = """
            LEAST(r.requester_id, r.recipient_id) = LEAST(:userId, :otherId)
            AND GREATEST(r.requester_id, r.recipient_id) = GREATEST(:userId, :otherId)
            """;

    private final JdbcClient jdbc;

    public FriendRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<Target> findByTag(String friendTag) {
        return jdbc.sql("SELECT id, nick_name FROM public.user_info WHERE friend_tag = :tag")
                .param("tag", friendTag)
                .query((rs, row) -> new Target(rs.getLong("id"), rs.getString("nick_name")))
                .optional();
    }

    public Optional<Relation> findRelation(long userId, long otherId) {
        return jdbc.sql("""
                SELECT r.requester_id, r.status FROM public.friend_relations r WHERE
                """ + PAIR)
                .param("userId", userId).param("otherId", otherId)
                .query((rs, row) -> new Relation(rs.getLong("requester_id"), State.valueOf(rs.getString("status"))))
                .optional();
    }

    public Optional<Long> send(long requesterId, long recipientId) {
        // The unique expression index arbitrates both directions, including concurrent first requests.
        // Reuse only a rejected row, assigning a fresh ID so stale actions cannot target the new request.
        return jdbc.sql("""
                INSERT INTO public.friend_relations AS r (requester_id, recipient_id, status, created_at, updated_at)
                VALUES (:requester, :recipient, 'SEND', statement_timestamp(), statement_timestamp())
                ON CONFLICT ((LEAST(requester_id, recipient_id)), (GREATEST(requester_id, recipient_id)))
                DO UPDATE SET relation_id = DEFAULT,
                    requester_id = EXCLUDED.requester_id, recipient_id = EXCLUDED.recipient_id,
                    status = 'SEND', created_at = statement_timestamp(), updated_at = statement_timestamp()
                WHERE r.status = 'REJECT'
                RETURNING relation_id
                """)
                .param("requester", requesterId).param("recipient", recipientId)
                .query(Long.class).optional();
    }

    public List<PendingRequest> findPending(long userId, boolean incoming) {
        return jdbc.sql("""
                SELECT r.relation_id, u.nick_name, r.created_at
                FROM public.friend_relations r
                JOIN public.user_info u ON u.id = %s
                WHERE %s = :userId AND r.status = 'SEND'
                ORDER BY r.created_at DESC, r.relation_id DESC
                """.formatted(incoming ? "r.requester_id" : "r.recipient_id",
                        incoming ? "r.recipient_id" : "r.requester_id"))
                .param("userId", userId)
                .query((rs, row) -> new PendingRequest(rs.getLong("relation_id"), rs.getString("nick_name"),
                        rs.getObject("created_at", OffsetDateTime.class))).list();
    }

    public Optional<Long> accept(long recipientId, long relationId) {
        return jdbc.sql("""
                UPDATE public.friend_relations SET status = 'MADE', updated_at = statement_timestamp()
                WHERE relation_id = :relationId AND recipient_id = :recipientId AND status = 'SEND'
                RETURNING requester_id
                """)
                .param("relationId", relationId).param("recipientId", recipientId).query(Long.class).optional();
    }

    public boolean reject(long recipientId, long relationId) {
        return jdbc.sql("""
                UPDATE public.friend_relations SET status = 'REJECT', updated_at = statement_timestamp()
                WHERE relation_id = :relationId AND recipient_id = :recipientId AND status = 'SEND'
                """)
                .param("relationId", relationId).param("recipientId", recipientId).update() == 1;
    }

    public boolean cancel(long requesterId, long relationId) {
        return jdbc.sql("""
                DELETE FROM public.friend_relations
                WHERE relation_id = :relationId AND requester_id = :requesterId AND status = 'SEND'
                """)
                .param("relationId", relationId).param("requesterId", requesterId).update() == 1;
    }

    public List<Friend> findFriends(long userId) {
        return jdbc.sql("""
                SELECT u.id, u.nick_name, (
                    SELECT count(*) FROM public.closet_items c
                    WHERE c.user_id = u.id AND c.share_yn = 'Y' AND c.status = 'CONFIRMED' AND c.disp_yn = 'Y'
                ) AS shared_item_count
                FROM public.friend_relations r
                JOIN public.user_info u ON u.id = CASE WHEN r.requester_id = :userId THEN r.recipient_id ELSE r.requester_id END
                WHERE r.status = 'MADE' AND (r.requester_id = :userId OR r.recipient_id = :userId)
                ORDER BY u.id
                """)
                .param("userId", userId)
                .query((rs, row) -> new Friend(rs.getLong("id"), rs.getString("nick_name"),
                        rs.getLong("shared_item_count"))).list();
    }

    public boolean unfriend(long userId, long friendId) {
        return jdbc.sql("DELETE FROM public.friend_relations r WHERE r.status = 'MADE' AND " + PAIR)
                .param("userId", userId).param("otherId", friendId).update() == 1;
    }

    public enum State { SEND, MADE, REJECT }

    public record Target(long id, String nickName) { }

    public record Relation(long requesterId, State state) { }

    public record PendingRequest(long relationId, String nickName, OffsetDateTime requestedAt) { }

    public record Friend(long friendId, String nickName, long sharedItemCount) { }
}
