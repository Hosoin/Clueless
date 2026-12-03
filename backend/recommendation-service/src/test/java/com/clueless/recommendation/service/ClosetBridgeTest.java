package com.clueless.recommendation.service;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import com.sun.net.httpserver.HttpServer;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ClosetBridgeTest {
    private static final String SESSION = "test-session-42";
    private static final String CSRF = "test-masked-token";
    private final AtomicReference<Reply> reply = new AtomicReference<>();
    private final AtomicReference<Received> received = new AtomicReference<>();
    private final AtomicInteger redirected = new AtomicInteger();
    private HttpServer closet;
    private ClosetBridge bridge;

    @BeforeEach
    void startCloset() throws IOException {
        closet = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        closet.createContext("/", exchange -> {
            try (exchange) {
                received.set(new Received(exchange.getRequestMethod(), exchange.getRequestURI().toString(),
                        exchange.getRequestHeaders(), exchange.getRequestBody().readAllBytes()));
                var response = reply.get();
                exchange.getResponseHeaders().set("Content-Type", response.type());
                exchange.getResponseHeaders().set("Set-Cookie", "JSESSIONID=do-not-reuse");
                exchange.getResponseHeaders().set("X-CSRF-TOKEN", "do-not-reuse");
                if (response.status() == 307) {
                    exchange.getResponseHeaders().set("Location", "/redirected");
                }
                byte[] body = response.body().getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(response.status(), body.length);
                exchange.getResponseBody().write(body);
            }
        });
        closet.createContext("/redirected", exchange -> {
            try (exchange) {
                redirected.incrementAndGet();
                exchange.sendResponseHeaders(204, -1);
            }
        });
        closet.start();
        bridge = new ClosetBridge("http://localhost:" + closet.getAddress().getPort(), new JsonMapper());
    }

    @AfterEach
    void close() {
        bridge.close();
        closet.stop(0);
    }

    @Test
    void verificationForwardsOnlySessionAndCsrfToFixedPathAndReadsExactLong() {
        respond(200, "{\"id\":\"9007199254740993\"}");
        var request = request(CSRF);
        request.addHeader("Authorization", "Bearer not-forwarded");
        request.addHeader("Origin", "https://browser.invalid");
        request.addHeader("X-Forwarded-Host", "attacker.invalid");
        request.setContent("not-forwarded".getBytes(StandardCharsets.UTF_8));

        assertThat(bridge.requireUser(request)).isEqualTo(9_007_199_254_740_993L);
        var call = received.get();
        assertThat(call.method()).isEqualTo("POST");
        assertThat(call.uri()).isEqualTo("/api/internal/session/verify");
        assertThat(call.headers().get("Cookie")).containsExactly("JSESSIONID=" + SESSION);
        assertThat(call.headers().get("X-CSRF-TOKEN")).containsExactly(CSRF);
        assertThat(call.headers()).doesNotContainKeys("Authorization", "Origin", "X-Forwarded-Host");
        assertThat(call.body()).isEmpty();
    }

    @Test
    void getSessionChecksOnlyCookieWithExistingAuthMeAndRejectsStaleSession() {
        respond(200, "{\"id\":\"42\",\"email\":null,\"preferredStyles\":[\"캐주얼\"]}");
        var request = request(null);
        assertThat(bridge.requireSessionUser(request)).isEqualTo(42L);
        request.addHeader("X-CSRF-TOKEN", "not forwarded");
        assertThat(bridge.requireSessionUser(request)).isEqualTo(42L);
        var call = received.get();
        assertThat(call.method()).isEqualTo("GET");
        assertThat(call.uri()).isEqualTo("/api/auth/me");
        assertThat(call.headers().get("Cookie")).containsExactly("JSESSIONID=" + SESSION);
        assertThat(call.headers()).doesNotContainKey("X-CSRF-TOKEN");
        respond(401, "private profile");
        assertThatThrownBy(() -> bridge.requireSessionUser(request)).isInstanceOfSatisfying(ResponseStatusException.class,
                error -> assertThat(error.getStatusCode().value()).isEqualTo(401));
    }

    @Test
    void rejectsMissingAndAmbiguousCredentialsWithoutSendingAnything() {
        var missingCookie = new MockHttpServletRequest();
        missingCookie.addHeader("X-CSRF-TOKEN", CSRF);
        status(missingCookie, 401);
        var ambiguousCookie = request(CSRF);
        ambiguousCookie.setCookies(new Cookie("JSESSIONID", SESSION), new Cookie("JSESSIONID", SESSION));
        status(ambiguousCookie, 401);
        var invalidCookie = request(CSRF);
        invalidCookie.setCookies(new Cookie("JSESSIONID", "good; other=bad"));
        status(invalidCookie, 401);
        var withOnlyUrlSession = new MockHttpServletRequest();
        withOnlyUrlSession.setRequestedSessionId(SESSION);
        withOnlyUrlSession.setRequestedSessionIdFromURL(true);
        status(withOnlyUrlSession, 401);
        var missingCsrf = request(null);
        missingCsrf.setParameter("_csrf", CSRF);
        status(missingCsrf, 403);
        var multipleCsrf = request(CSRF);
        multipleCsrf.addHeader("X-CSRF-TOKEN", CSRF);
        status(multipleCsrf, 403);
        status(request("invalid, merged"), 403);
        assertThat(received.get()).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "{\"id\":\"0\"}", "{\"id\":123}", "{\"id\":\"9223372036854775808\"}",
            "{\"id\":\"42\",\"id\":\"43\"}", "{\"id\":\"42\"} null", "not-json"})
    void failsClosedOnInvalidSuccessfulBody(String body) {
        respond(200, body);
        status(request(CSRF), 503);
    }

    @Test
    void failsClosedOnUpstreamDenialsErrorsAndRedirectsWithoutExposingTheirDetails() {
        for (int code : new int[] {401, 403, 404, 503, 307}) {
            respond(code, "synthetic-private-diagnostics");
            status(request(CSRF), code == 401 || code == 403 ? code : 503);
        }
        reply.set(new Reply(200, "text/html", "{\"id\":\"42\"}"));
        status(request(CSRF), 503);
        respond(200, "{\"id\":\"42\",\"extra\":\"" + "x".repeat(2048) + "\"}");
        status(request(CSRF), 503);
        assertThat(redirected).hasValue(0);
    }

    @Test
    void weatherNeverInheritsCredentialsAndIsNullOnUnavailableOrInvalidResponse() {
        respond(200, "{\"id\":\"42\"}");
        bridge.requireUser(request(CSRF));
        respond(200, "{\"forecasts\":[]}");
        assertThat(bridge.forecast(60, 127)).isEqualTo(new JsonMapper().readTree("{\"forecasts\":[]}"));
        var call = received.get();
        assertThat(call.method()).isEqualTo("GET");
        assertThat(call.uri()).isEqualTo("/api/weather?nx=60&ny=127");
        assertThat(call.headers()).doesNotContainKeys("Cookie", "Authorization", "X-CSRF-TOKEN");
        for (int code : new int[] {503, 307, 200}) {
            respond(code, "not-json");
            assertThat(bridge.forecast(60, 127)).isNull();
        }
        assertThat(redirected).hasValue(0);
        closet.stop(0);
        status(request(CSRF), 503);
        assertThat(bridge.forecast(60, 127)).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "http://example.invalid", "http://10.0.0.1", "http://127.0.0.2",
            "http://localhost.attacker.invalid", "http://local!host", "http://127.1", "http://localhost:",
            "https://user:password@example.invalid", "https://example.invalid/closet", "https://example.invalid?query=x",
            "https://example.invalid#frag", "https://example.invalid:65536", "//example.invalid"})
    void rejectsUntrustedOriginsWithSanitizedDiagnostic(String origin) {
        assertThatThrownBy(() -> new ClosetBridge(origin, new JsonMapper()))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("CLOSET_API_BASE_URL must be an HTTPS origin or a local loopback HTTP origin");
    }

    @Test
    void acceptsConfiguredHttpsOriginWithoutMakingAnExternalRequest() {
        try (var trusted = new ClosetBridge("https://example.invalid:8443/", new JsonMapper())) {
            assertThat(trusted).isNotNull();
        }
    }

    private void respond(int status, String body) {
        reply.set(new Reply(status, "application/json", body));
    }

    private void status(MockHttpServletRequest request, int expected) {
        assertThatThrownBy(() -> bridge.requireUser(request))
                .isInstanceOfSatisfying(ResponseStatusException.class, error -> {
                    assertThat(error.getStatusCode().value()).isEqualTo(expected);
                    assertThat(error.getReason()).isNull();
                    assertThat(error.getCause()).isNull();
                    assertThat(error.getHeaders().isEmpty()).isTrue();
                });
    }

    private static MockHttpServletRequest request(String csrf) {
        var request = new MockHttpServletRequest();
        request.setCookies(new Cookie("JSESSIONID", SESSION), new Cookie("other", "not-forwarded"));
        if (csrf != null) {
            request.addHeader("X-CSRF-TOKEN", csrf);
        }
        return request;
    }

    private record Reply(int status, String type, String body) { }
    private record Received(String method, String uri, com.sun.net.httpserver.Headers headers, byte[] body) { }
}
