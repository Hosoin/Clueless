package com.clueless.closet.notification;

import java.util.Map;

/** A v1 invalidation signal. All identifiers on the wire are strings. */
public final class NotificationEvent {
    private final String name;
    private final Map<String, String> data;

    private NotificationEvent(String name, Map<String, String> data) {
        this.name = name;
        this.data = data;
    }

    public static NotificationEvent friendRequest(long relationId) {
        return new NotificationEvent("friend-request", Map.of("relationId", Long.toString(relationId)));
    }

    public static NotificationEvent friendAccepted(long friendId) {
        return new NotificationEvent("friend-accepted", Map.of("friendId", Long.toString(friendId)));
    }

    public static NotificationEvent outfitRequestReceived(long requestId) {
        return new NotificationEvent("outfit-request-received", Map.of("requestId", Long.toString(requestId)));
    }

    public static NotificationEvent proposalSubmitted(long requestId, long proposalId) {
        return proposalEvent("proposal-submitted", requestId, proposalId);
    }

    public static NotificationEvent proposalSelected(long requestId, long proposalId) {
        return proposalEvent("proposal-selected", requestId, proposalId);
    }

    private static NotificationEvent proposalEvent(String name, long requestId, long proposalId) {
        return new NotificationEvent(name,
                Map.of("requestId", Long.toString(requestId), "proposalId", Long.toString(proposalId)));
    }

    public String name() {
        return name;
    }

    public Map<String, String> data() {
        return data;
    }
}
