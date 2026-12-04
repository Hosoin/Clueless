package com.clueless.closet.notification;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import com.clueless.closet.service.ClosetOidcUser;
import jakarta.annotation.PreDestroy;
import jakarta.servlet.AsyncContext;
import jakarta.servlet.AsyncEvent;
import jakarta.servlet.AsyncListener;
import jakarta.servlet.http.HttpServletResponse;
import org.apache.catalina.Context;
import org.apache.catalina.Manager;
import org.apache.catalina.Session;
import org.apache.catalina.SessionEvent;
import org.apache.catalina.SessionListener;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.async.AsyncWebRequest;
import tools.jackson.databind.json.JsonMapper;

@Component
public class NotificationStreams {
    private static final Logger log = LoggerFactory.getLogger(NotificationStreams.class);
    private static final long HEARTBEAT_NANOS = TimeUnit.SECONDS.toNanos(20);
    private static final long SESSION_CHECK_NANOS = TimeUnit.SECONDS.toNanos(1);
    private static final byte[] PING = ": ping\n\n".getBytes(StandardCharsets.UTF_8);
    private static final int MAX_CONNECTIONS = 256;
    private static final int QUEUE_CAPACITY = 32;

    private final JsonMapper json = JsonMapper.builder().build();
    private final ConcurrentHashMap<Long, Set<Connection>> connections = new ConcurrentHashMap<>();
    private final Semaphore slots = new Semaphore(MAX_CONNECTIONS);
    private final ExecutorService writers = Executors.newThreadPerTaskExecutor(
            Thread.ofVirtual().name("notification-stream-", 0).factory());
    private volatile Context tomcatContext;

    public void useTomcatContext(Context context) {
        this.tomcatContext = context;
    }

    public void open(long userId, String sessionId, AsyncWebRequest request, HttpServletResponse response)
            throws IOException {
        Context context = this.tomcatContext;
        Manager manager = context == null ? null : context.getManager();
        Session session = manager == null ? null : manager.findSession(sessionId);
        if (session == null || !validSession(manager, session, sessionId, userId)) {
            response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
            return;
        }
        if (writers.isShutdown() || !slots.tryAcquire()) {
            response.setStatus(HttpServletResponse.SC_SERVICE_UNAVAILABLE);
            return;
        }

        Connection connection = null;
        AsyncContext async = null;
        try {
            // Only disable the async request lifetime limit, not Tomcat's socket write timeout.
            // Keep the connector's write timeout finite: interruption may not unblock a socket write.
            // Spring's AsyncWebRequest supplies the response wrapper that guards against recycled responses.
            request.setTimeout(0L);
            request.startAsync();
            async = request.getNativeRequest(jakarta.servlet.http.HttpServletRequest.class).getAsyncContext();
            connection = new Connection(userId, sessionId, manager, session, async);
            async.addListener(connection);
            session.addSessionListener(connection);
            Connection candidate = connection;
            connections.compute(userId, (key, current) -> {
                if (candidate.stopped.get()) {
                    return current;
                }
                Set<Connection> active = current == null ? ConcurrentHashMap.newKeySet() : current;
                active.add(candidate);
                return active;
            });
            writers.execute(connection);
        } catch (RuntimeException ex) {
            if (connection != null) {
                connection.stop();
                session.removeSessionListener(connection);
            }
            slots.release();
            if (!response.isCommitted()) {
                response.setStatus(HttpServletResponse.SC_SERVICE_UNAVAILABLE);
            }
            if (async != null) {
                finish(async);
            }
            log.debug("Could not start a notification stream", ex);
        }
    }

    /** Called after commit. No serialization or network work on the caller's thread. */
    void offer(long userId, NotificationEvent event) {
        Set<Connection> active = connections.get(userId);
        if (active != null) {
            active.forEach(connection -> connection.offer(event));
        }
    }

    private static boolean validSession(Manager manager, Session session, String sessionId, long userId)
            throws IOException {
        // A Tomcat manager lookup does not call access()/endAccess(). In contrast,
        // HttpSession.Accessor.access() acts like a new HTTP request and refreshes the idle timer.
        if (manager.findSession(sessionId) != session || !session.isValid()) {
            return false;
        }
        int timeout = session.getMaxInactiveInterval();
        if (timeout > 0 && session.getIdleTimeInternal() >= TimeUnit.SECONDS.toMillis(timeout)) {
            return false;
        }
        try {
            Object attribute = session.getSession().getAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY);
            if (!(attribute instanceof SecurityContext security)) {
                return false;
            }
            var auth = security.getAuthentication();
            return auth != null && auth.isAuthenticated()
                    && auth.getPrincipal() instanceof ClosetOidcUser user && user.userId() == userId;
        } catch (IllegalStateException expiredDuringRead) {
            return false;
        }
    }

    private static void finish(AsyncContext async) {
        try {
            async.complete();
        } catch (IllegalStateException alreadyFinished) {
            // A timeout, disconnect or servlet shutdown already ended the async request.
        }
    }

    @PreDestroy
    public void shutdown() {
        // Reject new writers and interrupt all accepted workers, including ones racing with registration.
        // Never wait for a socket on the context-closing thread.
        writers.shutdownNow();
        connections.values().forEach(active -> active.forEach(Connection::stop));
    }

    private final class Connection implements Runnable, AsyncListener, SessionListener {
        private final long userId;
        private final String sessionId;
        private final Manager manager;
        private final Session session;
        private final AsyncContext async;
        private final ArrayBlockingQueue<NotificationEvent> queue = new ArrayBlockingQueue<>(QUEUE_CAPACITY);
        private final AtomicBoolean stopped = new AtomicBoolean();
        private volatile Thread writer;

        private Connection(long userId, String sessionId, Manager manager, Session session, AsyncContext async) {
            this.userId = userId;
            this.sessionId = sessionId;
            this.manager = manager;
            this.session = session;
            this.async = async;
        }

        private void offer(NotificationEvent event) {
            if (!stopped.get() && !queue.offer(event)) {
                // The client can reconnect and refresh; don't let a slow reader accumulate events.
                stop();
            }
        }

        private void stop() {
            if (stopped.compareAndSet(false, true)) {
                connections.computeIfPresent(userId, (key, active) -> {
                    active.remove(this);
                    return active.isEmpty() ? null : active;
                });
                Thread running = writer;
                if (running != null && running != Thread.currentThread()) {
                    running.interrupt();
                }
            }
        }

        private boolean allowed() throws IOException {
            return !writers.isShutdown() && !stopped.get()
                    && validSession(manager, session, sessionId, userId) && !stopped.get();
        }

        @Override
        public void run() {
            writer = Thread.currentThread();
            try {
                if (!allowed()) {
                    return;
                }
                OutputStream output = async.getResponse().getOutputStream();
                write(output, PING);
                long nextPing = System.nanoTime() + HEARTBEAT_NANOS;
                while (allowed()) {
                    long untilPing = nextPing - System.nanoTime();
                    if (untilPing <= 0) {
                        write(output, PING);
                        nextPing = System.nanoTime() + HEARTBEAT_NANOS;
                    } else {
                        NotificationEvent event = queue.poll(Math.min(untilPing, SESSION_CHECK_NANOS), TimeUnit.NANOSECONDS);
                        if (event != null && allowed()) {
                            String frame = "event: " + event.name() + "\ndata: " + json.writeValueAsString(event.data()) + "\n\n";
                            write(output, frame.getBytes(StandardCharsets.UTF_8));
                        }
                    }
                }
            } catch (InterruptedException | IOException disconnect) {
                // No more writes after a failed send, logout, overflow, or timeout.
            } catch (RuntimeException ex) {
                if (!stopped.get()) {
                    log.debug("Notification stream closed after an async response failure", ex);
                }
            } finally {
                stop();
                session.removeSessionListener(this);
                finish(async);
                slots.release();
            }
        }

        private void write(OutputStream output, byte[] bytes) throws IOException {
            if (!stopped.get()) {
                output.write(bytes);
                output.flush();
            }
        }

        @Override
        public void sessionEvent(SessionEvent event) {
            if (Session.SESSION_DESTROYED_EVENT.equals(event.getType()) || Session.SESSION_CHANGED_ID_EVENT.equals(event.getType())) {
                stop();
            }
        }

        @Override public void onComplete(AsyncEvent event) { stop(); }
        @Override public void onTimeout(AsyncEvent event) { stop(); }
        @Override public void onError(AsyncEvent event) { stop(); }
        @Override public void onStartAsync(AsyncEvent event) { stop(); } // This stream never redispatches.
    }
}
