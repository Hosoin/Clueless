package com.clueless.closet.service;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

/** Reads complete wire frames without blocking the test thread on an unbounded HTTP body. */
final class SseWireStream implements AutoCloseable {
    private static final List<String> PING = List.of(": ping");
    private static final Duration EVENT_TIMEOUT = Duration.ofSeconds(5);
    private static final Duration QUIET_WINDOW = Duration.ofMillis(600);

    private final InputStream body;
    private final String label;
    private final LinkedBlockingQueue<Frame> frames = new LinkedBlockingQueue<>();
    private final Thread reader;
    private Frame terminal;

    SseWireStream(InputStream body, String label) {
        this.body = body;
        this.label = label;
        reader = Thread.startVirtualThread(this::readFrames);
    }

    Frame pingWithin(Duration timeout) throws InterruptedException {
        var frame = poll(System.nanoTime() + timeout.toNanos(), false);
        assertThat(frame).as("complete ping frame on %s", label).isNotNull();
        assertThat(frame.lines()).as("raw heartbeat on %s", label).isEqualTo(PING);
        return frame;
    }

    Frame event() throws InterruptedException {
        var frame = businessFrame(System.nanoTime() + EVENT_TIMEOUT.toNanos(), false);
        assertThat(frame).as("business event on %s", label).isNotNull();
        return frame;
    }

    static void assertQuiet(SseWireStream... streams) throws InterruptedException {
        long deadline = System.nanoTime() + QUIET_WINDOW.toNanos();
        // All readers run concurrently; all queues are checked across the same window.
        for (var stream : streams) {
            stream.assertNoBusinessFrame(deadline, false);
        }
    }

    static void assertEofWithoutEvents(Duration timeout, SseWireStream... streams) throws InterruptedException {
        long deadline = System.nanoTime() + timeout.toNanos();
        for (var stream : streams) {
            stream.assertNoBusinessFrame(deadline, true);
            assertThat(stream.terminal).as("clean server EOF on %s within %s", stream.label, timeout).isNotNull();
        }
    }

    private void assertNoBusinessFrame(long deadline, boolean allowEnd) throws InterruptedException {
        assertThat(businessFrame(deadline, allowEnd)).as("unexpected event on %s", label).isNull();
    }

    private Frame businessFrame(long deadline, boolean allowEnd) throws InterruptedException {
        Frame frame;
        do {
            frame = poll(deadline, allowEnd);
        } while (frame != null && frame.lines().equals(PING));
        return frame;
    }

    private Frame poll(long deadline, boolean allowEnd) throws InterruptedException {
        if (terminal == null) {
            var frame = frames.poll(Math.max(0, deadline - System.nanoTime()), TimeUnit.NANOSECONDS);
            if (frame == null || frame.lines() != null) {
                return frame;
            }
            terminal = frame;
        }
        if (!allowEnd || terminal.failure() != null) {
            throw new AssertionError("Unexpected SSE termination on " + label, terminal.failure());
        }
        return null;
    }

    private void readFrames() {
        try (var input = new BufferedReader(new InputStreamReader(body, StandardCharsets.UTF_8))) {
            var lines = new ArrayList<String>();
            for (String line; (line = input.readLine()) != null;) {
                if (!line.isEmpty()) {
                    lines.add(line);
                } else if (!lines.isEmpty()) {
                    frames.add(new Frame(List.copyOf(lines), System.nanoTime(), null));
                    lines.clear();
                }
            }
            frames.add(new Frame(null, System.nanoTime(), lines.isEmpty() ? null : new IOException("truncated SSE frame")));
        } catch (IOException error) {
            frames.add(new Frame(null, System.nanoTime(), error));
        }
    }

    @Override
    public void close() throws IOException {
        try {
            body.close();
        } finally {
            reader.interrupt();
        }
    }

    record Frame(List<String> lines, long receivedAt, IOException failure) {
        String field(String name) {
            String prefix = name + ":";
            var matches = lines.stream().filter(line -> line.startsWith(prefix)).toList();
            assertThat(matches).as("%s field in %s", name, lines).hasSize(1);
            String value = matches.getFirst().substring(prefix.length());
            return value.startsWith(" ") ? value.substring(1) : value;
        }
    }
}
