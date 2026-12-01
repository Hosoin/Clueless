package com.clueless.recommendation.client;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse.BodySubscriber;
import java.net.http.HttpResponse.BodySubscribers;
import java.net.http.HttpTimeoutException;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Flow.Subscription;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.ObjectReader;

import static org.springframework.http.HttpStatus.*;

@Component
public class OutfitMlClient implements AutoCloseable {
    private static final String DEV_HTTP_BASE = "http://172.16.0.4:8000";
    private static final Set<String> LOOPBACK = Set.of("localhost", "127.0.0.1", "[::1]");
    private static final int MAX_RESPONSE_BYTES = 64 * 1024;

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2))
            .proxy(HttpClient.Builder.NO_PROXY).followRedirects(HttpClient.Redirect.NEVER).build();
    private final ObjectMapper mapper;
    private final ObjectReader json;
    private final URI endpoint;
    private final String apiKey;
    private final Duration timeout;

    @Autowired
    public OutfitMlClient(@Value("${ML_API_URL:}") String base, @Value("${ML_API_KEY:}") String apiKey,
            Environment environment, ObjectMapper mapper) {
        this(base, apiKey, environment.getActiveProfiles(), mapper, Duration.ofSeconds(10));
    }

    OutfitMlClient(String base, String apiKey, String[] profiles, ObjectMapper mapper, Duration timeout) {
        this.endpoint = endpoint(base, profiles);
        this.apiKey = apiKey;
        this.timeout = timeout;
        this.mapper = mapper;
        this.json = mapper.reader(DeserializationFeature.FAIL_ON_TRAILING_TOKENS,
                DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY);
    }

    public JsonNode recommend(JsonNode payload) {
        if (endpoint == null || apiKey.isEmpty() || !apiKey.chars().allMatch(c -> c >= 33 && c <= 126)) {
            throw new ResponseStatusException(SERVICE_UNAVAILABLE, "ML_UNAVAILABLE");
        }
        var request = HttpRequest.newBuilder(endpoint).timeout(timeout)
                .header("X-API-Key", apiKey)
                .header("Content-Type", MediaType.APPLICATION_JSON_VALUE)
                .header("Accept", MediaType.APPLICATION_JSON_VALUE)
                .POST(HttpRequest.BodyPublishers.ofByteArray(mapper.writeValueAsBytes(payload))).build();
        // The HttpRequest timeout alone may not cover a response body that stalls after headers.
        var pending = http.sendAsync(request, info -> {
            if (info.statusCode() != 200 || !isJson(info.headers().firstValue("Content-Type").orElse(""))) {
                return BodySubscribers.replacing((byte[]) null);
            }
            return boundedBody();
        });
        try {
            var response = pending.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
            if (response.statusCode() == 429 || response.statusCode() == 503) {
                throw new ResponseStatusException(SERVICE_UNAVAILABLE, "ML_UNAVAILABLE");
            }
            if (response.statusCode() == 200 && response.body() != null) {
                return json.readTree(response.body());
            }
        } catch (TimeoutException ex) {
            pending.cancel(true);
            throw new ResponseStatusException(GATEWAY_TIMEOUT, "ML_TIMEOUT");
        } catch (InterruptedException ex) {
            pending.cancel(true);
            Thread.currentThread().interrupt();
        } catch (ExecutionException ex) {
            if (ex.getCause() instanceof HttpTimeoutException) {
                throw new ResponseStatusException(GATEWAY_TIMEOUT, "ML_TIMEOUT");
            }
        } catch (JacksonException ignored) {
            // Never return upstream content or credentials in an error.
        }
        throw new ResponseStatusException(BAD_GATEWAY, "ML_BAD_RESPONSE");
    }

    private static BodySubscriber<byte[]> boundedBody() {
        var delegate = BodySubscribers.ofByteArray();
        return new BodySubscriber<>() {
            private int remaining = MAX_RESPONSE_BYTES;
            private Subscription subscription;

            @Override
            public void onSubscribe(Subscription value) {
                subscription = value;
                delegate.onSubscribe(value);
            }

            @Override
            public void onNext(List<ByteBuffer> buffers) {
                for (var buffer : buffers) {
                    remaining -= buffer.remaining();
                    if (remaining < 0) {
                        subscription.cancel();
                        delegate.onError(new IOException("ML response exceeds limit"));
                        return;
                    }
                }
                delegate.onNext(buffers);
            }

            @Override
            public void onError(Throwable error) {
                delegate.onError(error);
            }

            @Override
            public void onComplete() {
                delegate.onComplete();
            }

            @Override
            public CompletionStage<byte[]> getBody() {
                return delegate.getBody();
            }
        };
    }

    private static boolean isJson(String type) {
        try {
            return MediaType.APPLICATION_JSON.equalsTypeAndSubtype(MediaType.parseMediaType(type));
        } catch (IllegalArgumentException ex) {
            return false;
        }
    }

    static URI endpoint(String base, String[] profiles) {
        try {
            var uri = URI.create(base.strip());
            if (uri.getHost() == null || uri.getRawUserInfo() != null || uri.getRawQuery() != null
                    || uri.getRawFragment() != null || uri.getPort() == 0 || uri.getPort() > 65535) {
                return null;
            }
            String host = uri.getHost().toLowerCase(Locale.ROOT);
            boolean https = "https".equalsIgnoreCase(uri.getScheme());
            boolean loopbackHttp = "http".equalsIgnoreCase(uri.getScheme()) && LOOPBACK.contains(host);
            boolean exactDevHost = profiles.length == 1 && "dev".equals(profiles[0]) && DEV_HTTP_BASE.equals(base);
            if (!https && !loopbackHttp && !exactDevHost) {
                return null;
            }
            String safeBase = uri.toASCIIString();
            if (!https && host.equals("localhost")) {
                safeBase = "http://127.0.0.1" + (uri.getPort() == -1 ? "" : ":" + uri.getPort()) + uri.getRawPath();
            }
            return URI.create(safeBase.replaceFirst("/+$", "") + "/v1/outfits/recommend");
        } catch (IllegalArgumentException ex) {
            return null;
        }
    }

    @Override
    public void close() {
        http.shutdownNow();
    }
}
