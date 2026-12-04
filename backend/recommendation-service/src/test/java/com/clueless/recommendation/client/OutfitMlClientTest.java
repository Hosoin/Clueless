package com.clueless.recommendation.client;

import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;

class OutfitMlClientTest {
    private static final String DEV = "http://172.16.0.4:8000";
    private static final String PATH = "/v1/outfits/recommend";
    private final JsonMapper json = new JsonMapper();

    @Test
    void permitsOnlyTheExactDevExceptionAlongsideHttpsAndLoopback() {
        assertThat(OutfitMlClient.endpoint(DEV, new String[]{"dev"})).isEqualTo(URI.create(DEV + PATH));
        assertThat(OutfitMlClient.endpoint(DEV, new String[]{})).isNull();
        assertThat(OutfitMlClient.endpoint(DEV, new String[]{"dev", "prod"})).isNull();
        assertThat(OutfitMlClient.endpoint(DEV, new String[]{"dev-no-ca"})).isNull();
        assertThat(OutfitMlClient.endpoint("https://ml.example.test/base/", new String[]{"prod"}))
                .isEqualTo(URI.create("https://ml.example.test/base" + PATH));
        assertThat(OutfitMlClient.endpoint("http://localhost:8123", new String[]{}))
                .isEqualTo(URI.create("http://127.0.0.1:8123" + PATH));
        assertThat(OutfitMlClient.endpoint("http://[::1]:8123", new String[]{}))
                .isEqualTo(URI.create("http://[::1]:8123" + PATH));
    }

    @ParameterizedTest
    @ValueSource(strings = {DEV + "/", DEV + "/ml", DEV + "?q=x", DEV + "#q", " " + DEV, "http://172.16.0.4:8001",
            "http://172.16.0.5:8000", "https://user@ml.example.test", "http://localhost.example.test:8000"})
    void deniesOtherPlaintextOrAmbiguousEndpoints(String base) {
        assertThat(OutfitMlClient.endpoint(base, new String[]{"dev"})).isNull();
    }

    @Test
    void sendsApiKeyAndJsonAndDoesNotFollowRedirects() throws Exception {
        var postedKey = new AtomicReference<String>();
        var postedJson = new AtomicReference<String>();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(PATH, exchange -> {
            try (exchange) {
                postedKey.set(exchange.getRequestHeaders().getFirst("X-API-Key"));
                postedJson.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
                exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
                byte[] response = "{\"outfits\":[]}".getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(200, response.length);
                exchange.getResponseBody().write(response);
            }
        });
        server.createContext("/redirect" + PATH, exchange -> {
            try (exchange) {
                exchange.getResponseHeaders().set("Location", PATH);
                exchange.sendResponseHeaders(307, -1);
            }
        });
        server.start();
        String base = "http://127.0.0.1:" + server.getAddress().getPort();
        try (var redirect = client(base + "/redirect", Duration.ofSeconds(2)); var direct = client(base, Duration.ofSeconds(2))) {
            assertThatExceptionOfType(ResponseStatusException.class).isThrownBy(() -> redirect.recommend(json.createObjectNode()))
                    .satisfies(error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.BAD_GATEWAY));
            assertThat(postedKey.get()).isNull();
            assertThat(direct.recommend(json.createObjectNode().put("k", 1)).get("outfits").isArray()).isTrue();
            assertThat(postedKey.get()).isEqualTo("synthetic-key");
            assertThat(postedJson.get()).isEqualTo("{\"k\":1}");
        } finally {
            server.stop(0);
        }
    }

    @Test
    void timeoutIncludesStalledResponseBody() throws Exception {
        var release = new CountDownLatch(1);
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(PATH, exchange -> {
            try (exchange) {
                exchange.getRequestBody().readAllBytes();
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, 0);
                exchange.getResponseBody().write('{');
                exchange.getResponseBody().flush();
                release.await(5, TimeUnit.SECONDS);
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
            }
        });
        server.start();
        var client = client("http://127.0.0.1:" + server.getAddress().getPort(), Duration.ofMillis(700));
        try {
            assertThatExceptionOfType(ResponseStatusException.class).isThrownBy(() -> client.recommend(json.createObjectNode()))
                    .satisfies(error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.GATEWAY_TIMEOUT));
        } finally {
            release.countDown();
            client.close();
            server.stop(0);
        }
    }

    private OutfitMlClient client(String base, Duration timeout) {
        return new OutfitMlClient(base, "synthetic-key", new String[]{}, json, timeout);
    }
}
