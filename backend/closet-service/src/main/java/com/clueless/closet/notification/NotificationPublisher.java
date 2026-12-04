package com.clueless.closet.notification;

import java.util.function.BiConsumer;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Component
public class NotificationPublisher {
    private static final Logger log = LoggerFactory.getLogger(NotificationPublisher.class);
    private static final NotificationPublisher DISABLED = new NotificationPublisher((id, event) -> { });

    private final BiConsumer<Long, NotificationEvent> submit;

    @Autowired
    public NotificationPublisher(NotificationStreams streams) {
        this(streams::offer);
    }

    private NotificationPublisher(BiConsumer<Long, NotificationEvent> submit) {
        this.submit = submit;
    }

    /** For callers that construct a service without Spring or a stream transport. */
    public static NotificationPublisher disabled() {
        return DISABLED;
    }

    public void afterCommit(long userId, NotificationEvent event) {
        if (this == DISABLED || !TransactionSynchronizationManager.isActualTransactionActive()
                || !TransactionSynchronizationManager.isSynchronizationActive()) {
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                // No network operations or database work on the transaction thread.
                try {
                    submit.accept(userId, event);
                } catch (RuntimeException failure) {
                    log.warn("Could not queue a committed SSE notification", failure);
                }
            }
        });
    }
}
