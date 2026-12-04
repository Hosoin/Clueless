package com.clueless.closet.service;

import java.util.List;

import com.clueless.closet.notification.NotificationEvent;
import com.clueless.closet.notification.NotificationPublisher;
import com.clueless.closet.repository.FriendRepository;
import com.clueless.closet.repository.FriendRepository.Friend;
import com.clueless.closet.repository.FriendRepository.PendingRequest;
import com.clueless.closet.repository.FriendRepository.Target;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class FriendService {

    private final FriendRepository friends;
    private final NotificationPublisher notifications;

    public FriendService(FriendRepository friends) {
        this(friends, NotificationPublisher.disabled());
    }

    @Autowired
    public FriendService(FriendRepository friends, NotificationPublisher notifications) {
        this.friends = friends;
        this.notifications = notifications;
    }

    public Lookup lookup(long userId, String friendTag) {
        var target = findTarget(friendTag);
        return new Lookup(target.nickName(), relationStatus(userId, target.id()));
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public SendResult send(long userId, String friendTag) {
        var target = findTarget(friendTag);
        if (userId == target.id()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        var inserted = friends.send(userId, target.id());
        if (inserted.isPresent()) {
            long relationId = inserted.get();
            notifications.afterCommit(target.id(), NotificationEvent.friendRequest(relationId));
            return new SendResult(relationId, RelationStatus.OUTGOING_PENDING);
        }
        // A fresh snapshot sees a concurrent winner; the upsert holds the pair row lock until commit.
        var status = relationStatus(userId, target.id());
        if (status == RelationStatus.NONE) {
            throw new EmptyResultDataAccessException(1);
        }
        return new SendResult(null, status);
    }

    public List<PendingRequest> requests(long userId, boolean incoming) {
        return friends.findPending(userId, incoming);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void resolve(long userId, long relationId, boolean accept) {
        if (accept) {
            long requester = friends.accept(userId, relationId)
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
            notifications.afterCommit(requester, NotificationEvent.friendAccepted(userId));
        } else {
            requireFound(friends.reject(userId, relationId));
        }
    }

    public void cancel(long userId, long relationId) {
        requireFound(friends.cancel(userId, relationId));
    }

    public List<Friend> friends(long userId) {
        return friends.findFriends(userId);
    }

    public void unfriend(long userId, long friendId) {
        requireFound(friends.unfriend(userId, friendId));
    }

    private Target findTarget(String friendTag) {
        return friends.findByTag(friendTag).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
    }

    private RelationStatus relationStatus(long userId, long otherId) {
        return friends.findRelation(userId, otherId).map(relation -> switch (relation.state()) {
            case SEND -> relation.requesterId() == userId ? RelationStatus.OUTGOING_PENDING : RelationStatus.INCOMING_PENDING;
            case MADE -> RelationStatus.FRIENDS;
            case REJECT -> RelationStatus.NONE;
        }).orElse(RelationStatus.NONE);
    }

    private static void requireFound(boolean found) {
        // Wrong role, state, and unrelated or nonexistent IDs are indistinguishable to the caller.
        if (!found) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
    }

    public enum RelationStatus {
        NONE, OUTGOING_PENDING, INCOMING_PENDING, FRIENDS
    }

    public record Lookup(String nickName, RelationStatus relationStatus) { }

    public record SendResult(Long relationId, RelationStatus relationStatus) { }
}
