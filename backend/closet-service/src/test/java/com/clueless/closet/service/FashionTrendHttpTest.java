package com.clueless.closet.service;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.concurrent.atomic.AtomicInteger;

import com.clueless.closet.ClosetServiceApplication;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.HttpStatus;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

import static com.clueless.closet.service.FashionTrendServiceTest.response;
import static com.clueless.closet.service.FashionTrendServiceTest.series;
import static com.clueless.closet.service.FashionTrendServiceTest.summaries;
import static com.clueless.closet.service.FashionTrendServiceTest.summary;
import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(classes = {ClosetServiceApplication.class, FashionTrendHttpTest.MockHub.class},
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
            "server.address=127.0.0.1", "spring.config.location=classpath:/application.yml",
            "spring.datasource.url=jdbc:postgresql://127.0.0.1:1/fashion_test",
            "spring.datasource.username=fashion_test", "spring.datasource.password=synthetic", "DB_CA_CERT=unused",
            "GOOGLE_CLIENT_ID=", "GOOGLE_CLIENT_SECRET=", "KMA_SERVICE_KEY=", "ML_API_URL=", "ML_API_KEY=",
            "AZURE_STORAGE_CONNECTION_STRING=", "closet.tidy.enabled=false", "naver.shopping-insight.enabled=false"
        })
@ExtendWith(OutputCaptureExtension.class)
class FashionTrendHttpTest {

    @LocalServerPort private int port;
    @Autowired private FashionTrendService trends;
    @Autowired private ObjectMapper json;
    @Autowired private MockHub hub;

    private static final LocalDate TARGET = LocalDate.parse("2026-11-30");
    private static final LocalDate YESTERDAY = TARGET.minusDays(1);

    enum Scenario {
        ONE_FALLBACK, LATEST_BOTH, LATEST_FLAT, BOTH_INSUFFICIENT, PARTIAL, ZERO_PRIOR, NO_RECOVERY, FALLBACK_FLAT, MIXED
    }

    @ParameterizedTest
    @EnumSource(Scenario.class)
    @DirtiesContext
    void returnsSnapshotWithoutLoggingOrFetchingOnGet(Scenario scenario, CapturedOutput output) {
        hub.scenario = scenario;
        var http = RestClient.create("http://127.0.0.1:" + port);
        assertThat(get(http).path("status").stringValue()).isEqualTo("PREPARING");
        assertThat(hub.hits.get()).isZero();
        assertThat(summaries(output)).isEmpty();

        trends.refresh();
        assertThat(hub.hits.get()).isEqualTo(11);
        var body = get(http);
        assertThat(body.path("status").stringValue()).isEqualTo("READY");
        assertThat(body.path("asOf").stringValue()).isEqualTo(TARGET.toString());
        assertThat(body.path("expiresAt").stringValue()).isEqualTo("2026-12-01T21:00:00Z");
        var men = body.path("men");
        var women = body.path("women");
        switch (scenario) {
            case ONE_FALLBACK -> {
                assertCategory(men, YESTERDAY, 6, "오버핏 니트", "85.71");
                assertCategory(women, TARGET, 6, "오버핏 니트", "100");
                assertThat(summaries(output)).containsExactly(
                        summary(TARGET, "men", 21, 0, 0, 0, 0, 6, YESTERDAY, 21, 21),
                        summary(TARGET, "women", 0, 0, 0, 0, 30, 6));
            }
            case LATEST_BOTH -> {
                assertCategory(men, TARGET, 6, "오버핏 니트", "100");
                assertCategory(women, TARGET, 6, "오버핏 니트", "100");
            }
            case LATEST_FLAT -> {
                assertCategory(men, TARGET, 0, null, null);
                assertCategory(women, TARGET, 0, null, null);
                assertThat(summaries(output)).containsExactly(summary(TARGET, "men", 0, 0, 0, 21, 0, 0),
                        summary(TARGET, "women", 0, 0, 0, 30, 0, 0));
            }
            case BOTH_INSUFFICIENT -> {
                assertCategory(men, null, 0, null, null);
                assertCategory(women, null, 0, null, null);
                assertThat(summaries(output)).containsExactly(summary(TARGET, "men", 21, 0, 0, 0, 0, 0),
                        summary(TARGET, "women", 0, 30, 0, 0, 0, 0));
            }
            case PARTIAL -> {
                // 목표일의 유일한 유효 후보는 보합이고, 다른 후보들은 전날에 양수라도 배제한다.
                assertCategory(men, TARGET, 0, null, null);
                assertCategory(women, TARGET, 0, null, null);
                assertThat(summaries(output)).containsExactly(summary(TARGET, "men", 20, 0, 0, 1, 0, 0),
                        summary(TARGET, "women", 29, 0, 0, 1, 0, 0));
            }
            case ZERO_PRIOR, NO_RECOVERY -> {
                assertCategory(men, null, 0, null, null);
                assertCategory(women, null, 0, null, null);
                int missing = scenario == Scenario.NO_RECOVERY ? 1 : 0;
                assertThat(summaries(output)).containsExactly(summary(TARGET, "men", missing, 0, 21 - missing, 0, 0, 0),
                        summary(TARGET, "women", missing, 0, 30 - missing, 0, 0, 0));
            }
            case FALLBACK_FLAT -> {
                assertCategory(men, YESTERDAY, 0, null, null);
                assertCategory(women, YESTERDAY, 0, null, null);
                assertThat(summaries(output)).containsExactly(summary(TARGET, "men", 21, 0, 0, 0, 0, 0, YESTERDAY, 21, 0),
                        summary(TARGET, "women", 30, 0, 0, 0, 0, 0, YESTERDAY, 30, 0));
            }
            case MIXED -> {
                assertCategory(men, TARGET, 6, "린넨 셔츠", "100");
                assertCategory(women, TARGET, 6, "뷔스티에", "100");
                assertThat(summaries(output)).containsExactly(summary(TARGET, "men", 1, 2, 1, 1, 16, 6),
                        summary(TARGET, "women", 1, 2, 1, 1, 25, 6));
            }
        }
        trends.refresh();
        assertThat(hub.hits.get()).isEqualTo(11);
        assertThat(summaries(output)).hasSize(2);

        if (scenario == Scenario.ONE_FALLBACK) {
            hub.clock.now = Instant.parse("2026-12-01T15:00:00Z");
            trends.refresh();
            assertThat(hub.hits.get()).isEqualTo(22);
            assertThat(get(http)).isEqualTo(((ObjectNode) body).put("status", "STALE"));
            assertThat(hub.hits.get()).isEqualTo(22);
            assertThat(summaries(output)).hasSize(2);
        }
    }

    private JsonNode get(RestClient http) {
        var result = http.get().uri("/api/fashion/trends").retrieve().toEntity(String.class);
        assertThat(result.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(result.getHeaders().getCacheControl()).isEqualTo("no-store");
        System.out.println("Loopback fashion GET " + hub.scenario + " " + result.getStatusCode() + ": " + result.getBody());
        return json.readTree(result.getBody());
    }

    private static void assertCategory(JsonNode category, LocalDate asOf, int size, String keyword, String change) {
        assertThat(category.has("asOf")).isTrue();
        assertThat(category.path("asOf").stringValue()).isEqualTo(asOf == null ? null : asOf.toString());
        assertThat(category.path("rising").isArray()).isTrue();
        assertThat(category.path("rising").size()).isEqualTo(size);
        if (size > 0) {
            assertThat(category.path("rising").path(0).path("keyword").stringValue()).isEqualTo(keyword);
            assertThat(category.path("rising").path(0).path("changePercent").decimalValue()).isEqualByComparingTo(change);
        }
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class MockHub implements AutoCloseable {
        private final AtomicInteger hits = new AtomicInteger();
        private final FashionTrendServiceTest.TestClock clock = new FashionTrendServiceTest.TestClock();
        private volatile Scenario scenario;

        @Bean
        @Primary
        FashionTrendService trendsWithClock(NaverShoppingInsightClient client) {
            return new FashionTrendService(client, clock);
        }
        private HttpServer server;

        @Bean
        NaverShoppingInsightClient loopbackShoppingInsight(ObjectMapper json) throws IOException {
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/shopping/v1/category/keywords", exchange -> {
                try (exchange) {
                    int batch = hits.getAndIncrement();
                    var request = json.readTree(exchange.getRequestBody());
                    var start = LocalDate.parse(request.path("startDate").stringValue());
                    var end = LocalDate.parse(request.path("endDate").stringValue());
                    if (!start.equals(end.minusDays(14)) || !"date".equals(request.path("timeUnit").stringValue())) {
                        exchange.sendResponseHeaders(400, -1);
                        return;
                    }
                    boolean men = "50000169".equals(request.path("category").stringValue());
                    var reply = response(start, end);
                    boolean firstBatch = batch % 11 == 0 || batch % 11 == 5;
                    int index = 0;
                    for (var keyword : request.path("keyword")) {
                        String word = keyword.path("name").stringValue();
                        int sample = firstBatch ? index++ : -1;
                        switch (scenario) {
                            case ONE_FALLBACK -> {
                                var days = series(reply, word, start, 10, end.equals(TARGET) ? 20 : 30);
                                if (men) days.remove(14);
                                // 목표일 창에 포함되지 않는 추가 날짜의 오류도 무시하지 않는다.
                                if (!men && !end.equals(TARGET) && batch == 21) ((ObjectNode) days.get(0)).put("ratio", 101);
                            }
                            case LATEST_BOTH -> series(reply, word, start, 10, 20);
                            case LATEST_FLAT -> ((ObjectNode) series(reply, word, start, 10, 10).get(0)).put("ratio", 1);
                            case BOTH_INSUFFICIENT -> {
                                var days = series(reply, word, start, 10, 20);
                                if (men) { days.remove(14); days.remove(0); }
                                else days.removeAll();
                            }
                            case PARTIAL -> {
                                var days = series(reply, word, start, 10, sample == 0 ? 10 : 20);
                                if (sample != 0) days.remove(14);
                            }
                            case ZERO_PRIOR, NO_RECOVERY -> {
                                var days = series(reply, word, start, 0, 20);
                                if (scenario == Scenario.NO_RECOVERY && sample == 0) days.remove(14);
                                else ((ObjectNode) days.get(0)).put("ratio", 10); // T-1에서는 분모가 생기지만 결측이 원인은 아니다.
                            }
                            case FALLBACK_FLAT -> series(reply, word, start, 10, 10).remove(14);
                            case MIXED -> {
                                var days = series(reply, word, start, sample == 3 ? 0 : 10, sample == 4 ? 10 : 20);
                                if (sample == 0 || sample == 2) days.remove(14);
                                if (sample == 1 || sample == 2) days.remove(6);
                            }
                        }
                    }
                    byte[] body = json.writeValueAsBytes(reply);
                    exchange.sendResponseHeaders(200, body.length);
                    exchange.getResponseBody().write(body);
                }
            });
            server.start();
            var endpoint = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/shopping/v1/category/keywords");
            return new NaverShoppingInsightClient(endpoint, Duration.ofSeconds(3), "fake-id", "fake-secret", json);
        }

        @Override public void close() {
            if (server != null) server.stop(0);
        }
    }
}
