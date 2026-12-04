package com.clueless.closet.service;

import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.support.PropertySourcesPlaceholderConfigurer;
import org.springframework.core.env.StandardEnvironment;
import tools.jackson.databind.ObjectMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class NaverShoppingInsightClientTest {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final LocalDate START = LocalDate.parse("2026-11-17");
    private static final LocalDate END = START.plusDays(13);
    private static final String PATH = "/shopping/v1/category/keywords";

    @Test
    void bindsClientIdAndClientSecretFromExternalYaml(@TempDir Path temp) throws Exception {
        Path yaml = Files.writeString(temp.resolve("application-local.yml"), """
                naver:
                  shopping-insight:
                    client-id: synthetic-id
                    client-secret: synthetic-secret
                """);
        clientContext().withPropertyValues("spring.config.additional-location=" + yaml.toUri())
                .run(context -> assertThat(context.getBean(NaverShoppingInsightClient.class).hasCredentials()).isTrue());
    }

    @Test
    void bindsClientIdAndClientSecretFromBootRunEnvImport(@TempDir Path temp) throws Exception {
        Path dotenv = Files.writeString(temp.resolve(".env"), """
                NAVER_CLIENT_ID=synthetic-id
                NAVER_CLIENT_SECRET=synthetic-secret
                """);
        clientContext().withPropertyValues("spring.config.import=optional:" + dotenv.toUri() + "[.properties]")
                .run(context -> {
                    var env = context.getEnvironment();
                    assertThat(env.getProperty("naver.shopping-insight.client-id")).isEqualTo("synthetic-id");
                    assertThat(env.getProperty("naver.shopping-insight.client-secret")).isEqualTo("synthetic-secret");
                    assertThat(context.getBean(NaverShoppingInsightClient.class).hasCredentials()).isTrue();
                });
    }

    @Test
    void hasNoCredentialsWhenEnvAndExternalYamlAreAbsent() {
        clientContext().run(context ->
                assertThat(context.getBean(NaverShoppingInsightClient.class).hasCredentials()).isFalse());
    }

    private ApplicationContextRunner clientContext() {
        return new ApplicationContextRunner()
                .withInitializer(context -> {
                    var sources = context.getEnvironment().getPropertySources();
                    sources.remove(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME);
                    sources.remove(StandardEnvironment.SYSTEM_PROPERTIES_PROPERTY_SOURCE_NAME);
                    new ConfigDataApplicationContextInitializer().initialize(context);
                })
                .withPropertyValues("spring.config.location=classpath:/application.yml")
                .withBean(PropertySourcesPlaceholderConfigurer.class)
                .withBean(ObjectMapper.class, () -> JSON)
                .withUserConfiguration(NaverShoppingInsightClient.class);
    }

    @Test
    void postsOfficialHeadersAndPayloadAndRetriesOneServerError() throws Exception {
        var hits = new AtomicInteger();
        var request = new AtomicReference<String>();
        var requestHeaders = new AtomicReference<List<String>>();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(PATH, exchange -> {
            try (exchange) {
                var headers = exchange.getRequestHeaders();
                requestHeaders.set(List.of(exchange.getRequestMethod(), headers.getFirst("X-NCP-APIGW-API-KEY-ID"),
                        headers.getFirst("X-NCP-APIGW-API-KEY"), headers.getFirst("Content-Type")));
                request.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
                if (hits.incrementAndGet() == 1) {
                    exchange.sendResponseHeaders(503, -1);
                } else {
                    byte[] body = "{\"results\":[]}".getBytes(StandardCharsets.UTF_8);
                    exchange.sendResponseHeaders(200, body.length);
                    exchange.getResponseBody().write(body);
                }
            }
        });
        server.start();
        try (var client = client(server, Duration.ofSeconds(3))) {
            assertThat(client.fetch("50000169", START, END, List.of("니트", "카디건")).path("results").isArray()).isTrue();
            assertThat(hits.get()).isEqualTo(2);
            assertThat(requestHeaders.get()).containsExactly("POST", "fake-id", "fake-secret", "application/json");
            assertThat(JSON.readTree(request.get())).isEqualTo(JSON.readTree("""
                    {"startDate":"2026-11-17","endDate":"2026-11-30","timeUnit":"date","category":"50000169",
                    "keyword":[{"name":"니트","param":["니트"]},{"name":"카디건","param":["카디건"]}]}
                    """));
        } finally {
            server.stop(0);
        }
    }

    @ParameterizedTest
    @ValueSource(ints = {302, 401, 429, 500})
    void limitsRetriesAndDoesNotFollowRedirects(int status) throws Exception {
        var hits = new AtomicInteger();
        var redirected = new AtomicInteger();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(PATH, exchange -> {
            try (exchange) {
                hits.incrementAndGet();
                exchange.getRequestBody().readAllBytes();
                exchange.getResponseHeaders().set("Location", "/redirected");
                exchange.sendResponseHeaders(status, -1);
            }
        });
        server.createContext("/redirected", exchange -> { redirected.incrementAndGet(); exchange.close(); });
        server.start();
        try (var client = client(server, Duration.ofSeconds(3))) {
            assertThatThrownBy(() -> client.fetch("50000169", START, END, List.of("니트")))
                    .isInstanceOf(IllegalStateException.class).hasMessage("Shopping Insight request failed");
            assertThat(hits.get()).isEqualTo(status == 500 ? 2 : 1);
            assertThat(redirected.get()).isZero();
        } finally {
            server.stop(0);
        }
    }

    @Test
    void timeoutIncludesAStalledResponseBody() throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var headersSent = new CountDownLatch(2);
        var release = new CountDownLatch(1);
        var mockExecutor = Executors.newVirtualThreadPerTaskExecutor();
        server.setExecutor(mockExecutor);
        server.createContext(PATH, exchange -> {
            try (exchange) {
                exchange.getRequestBody().readAllBytes();
                exchange.sendResponseHeaders(200, 80);
                headersSent.countDown();
                release.await(5, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });
        server.start();
        try (var client = client(server, Duration.ofMillis(500))) {
            assertThatThrownBy(() -> client.fetch("50000169", START, END, List.of("니트"))).isInstanceOf(IllegalStateException.class);
            assertThat(headersSent.getCount()).isZero();
        } finally {
            release.countDown();
            server.stop(0);
            mockExecutor.close();
        }
    }

    private static NaverShoppingInsightClient client(HttpServer server, Duration timeout) {
        URI loopback = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + PATH);
        return new NaverShoppingInsightClient(loopback, timeout, "fake-id", "fake-secret", JSON);
    }
}
