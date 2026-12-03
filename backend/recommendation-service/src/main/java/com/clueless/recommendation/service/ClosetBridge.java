package com.clueless.recommendation.service;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Flow;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Pattern;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.ObjectReader;

import static org.springframework.http.HttpStatus.*;

@Service
public class ClosetBridge implements AutoCloseable {
    private static final String SESSION_COOKIE = "JSESSIONID";
    private static final String CSRF_HEADER = "X-CSRF-TOKEN";
    private static final Pattern SESSION = Pattern.compile("[A-Za-z0-9._~-]{1,256}");
    private static final Pattern CSRF = Pattern.compile("[A-Za-z0-9_-]{1,256}={0,2}");
    private static final Pattern USER_ID = Pattern.compile("[1-9][0-9]{0,18}");
    private static final Set<String> LOOPBACK = Set.of("127.0.0.1", "[::1]");
    private static final Duration AUTH_TIMEOUT = Duration.ofSeconds(3);
    private static final Duration WEATHER_TIMEOUT = Duration.ofSeconds(5);

    private final URI base;
    private final ObjectReader json;
    private final HttpClient client;

    public ClosetBridge(@Value("${CLOSET_API_BASE_URL:http://127.0.0.1:8081}") String base, ObjectMapper mapper) {
        this.base = trustedOrigin(base);
        this.json = mapper.reader(DeserializationFeature.FAIL_ON_TRAILING_TOKENS,
                DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY);
        this.client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2))
                .proxy(HttpClient.Builder.NO_PROXY).followRedirects(HttpClient.Redirect.NEVER).build();
    }

    public long requireUser(HttpServletRequest request) {
        String session = session(request);
        var values = request.getHeaders(CSRF_HEADER);
        String csrf = values != null && values.hasMoreElements() ? values.nextElement() : null;
        if (csrf == null || values.hasMoreElements() || !CSRF.matcher(csrf).matches()) {
            throw failure(FORBIDDEN);
        }
        return verifiedUser(at("/api/internal/session/verify")
                .header("Cookie", SESSION_COOKIE + "=" + session)
                .header(CSRF_HEADER, csrf).POST(HttpRequest.BodyPublishers.noBody()).build(), 1024);
    }

    public long requireSessionUser(HttpServletRequest request) {
        return verifiedUser(at("/api/auth/me").header("Cookie", SESSION_COOKIE + "=" + session(request))
                .GET().build(), 8192);
    }

    private long verifiedUser(HttpRequest verify, int limit) {
        try {
            var response = send(verify, AUTH_TIMEOUT, limit);
            switch (response.statusCode()) {
                case 401 -> throw failure(UNAUTHORIZED);
                case 403 -> throw failure(FORBIDDEN);
                case 200 -> {
                    var node = readObject(response);
                    var id = node == null ? null : node.path("id");
                    if (id != null && id.isString() && USER_ID.matcher(id.stringValue()).matches()) {
                        return Long.parseLong(id.stringValue());
                    }
                }
                default -> { }
            }
        } catch (IOException | JacksonException | IllegalArgumentException ignored) {
            // Upstream diagnostics and response data must not reach the caller.
        }
        throw failure(SERVICE_UNAVAILABLE);
    }

    public JsonNode forecast(int nx, int ny) {
        try {
            var response = send(at("/api/weather?nx=" + nx + "&ny=" + ny).GET().build(), WEATHER_TIMEOUT, 1024 * 1024);
            return response.statusCode() == 200 ? readObject(response) : null;
        } catch (IOException | JacksonException | IllegalArgumentException ignored) {
            return null;
        }
    }

    private JsonNode readObject(HttpResponse<byte[]> response) {
        var mediaTypes = response.headers().allValues("Content-Type");
        if (mediaTypes.size() != 1 || !MediaType.APPLICATION_JSON.equalsTypeAndSubtype(MediaType.parseMediaType(mediaTypes.getFirst()))) {
            return null;
        }
        var value = json.readTree(response.body());
        return value == null || !value.isObject() ? null : value;
    }

    private HttpRequest.Builder at(String path) {
        return HttpRequest.newBuilder(base.resolve(path)).header("Accept", "application/json");
    }

    private HttpResponse<byte[]> send(HttpRequest request, Duration timeout, int limit) throws IOException {
        var pending = client.sendAsync(request, info -> info.statusCode() == 200
                ? HttpResponse.BodySubscribers.fromSubscriber(new LimitedBody(limit), body -> body.output.toByteArray())
                : HttpResponse.BodySubscribers.replacing(null));
        try {
            // In JDK 21 the request timeout alone does not bound body reads.
            return pending.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
        } catch (TimeoutException | InterruptedException ex) {
            pending.cancel(true);
            if (ex instanceof InterruptedException) {
                Thread.currentThread().interrupt();
            }
            throw new IOException();
        } catch (ExecutionException ex) {
            throw new IOException();
        }
    }

    private static String session(HttpServletRequest request) {
        String value = null;
        var cookies = request.getCookies();
        if (cookies != null) {
            for (var cookie : cookies) {
                if (SESSION_COOKIE.equals(cookie.getName())) {
                    if (value != null || cookie.getValue() == null || !SESSION.matcher(cookie.getValue()).matches()) {
                        throw failure(UNAUTHORIZED);
                    }
                    value = cookie.getValue();
                }
            }
        }
        if (value == null) {
            throw failure(UNAUTHORIZED);
        }
        return value;
    }

    private static URI trustedOrigin(String config) {
        try {
            var uri = URI.create(config);
            String host = uri.getHost();
            int port = uri.getPort();
            if (host != null && (port == -1 || port > 0 && port <= 65535)
                    && uri.getRawAuthority().equalsIgnoreCase(host + (port == -1 ? "" : ":" + port))
                    && (uri.getRawPath().isEmpty() || uri.getRawPath().equals("/"))
                    && uri.getRawQuery() == null && uri.getRawFragment() == null) {
                if ("https".equalsIgnoreCase(uri.getScheme())) {
                    return uri;
                }
                if ("http".equalsIgnoreCase(uri.getScheme())) {
                    if (LOOPBACK.contains(host)) {
                        return uri;
                    }
                    if ("localhost".equalsIgnoreCase(host)) {
                        // Never resolve a plaintext destination through DNS.
                        return URI.create("http://127.0.0.1" + (port == -1 ? "" : ":" + port));
                    }
                }
            }
        } catch (IllegalArgumentException ignored) { }
        throw new IllegalArgumentException("CLOSET_API_BASE_URL must be an HTTPS origin or a local loopback HTTP origin");
    }

    private static ResponseStatusException failure(HttpStatus status) {
        return new ResponseStatusException(status);
    }

    @Override
    public void close() {
        client.shutdownNow();
    }

    private static final class LimitedBody implements Flow.Subscriber<List<ByteBuffer>> {
        private final ByteArrayOutputStream output = new ByteArrayOutputStream();
        private final int limit;
        private Flow.Subscription subscription;

        private LimitedBody(int limit) {
            this.limit = limit;
        }

        @Override
        public void onSubscribe(Flow.Subscription subscription) {
            this.subscription = subscription;
            subscription.request(1);
        }

        @Override
        public void onNext(List<ByteBuffer> buffers) {
            for (var buffer : buffers) {
                if (buffer.remaining() > limit - output.size()) {
                    throw new IllegalArgumentException("Response exceeds limit");
                }
                byte[] bytes = new byte[buffer.remaining()];
                buffer.get(bytes);
                output.writeBytes(bytes);
            }
            subscription.request(1);
        }

        @Override public void onError(Throwable error) { }
        @Override public void onComplete() { }
    }
}
