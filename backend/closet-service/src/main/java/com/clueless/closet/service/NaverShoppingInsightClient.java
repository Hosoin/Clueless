package com.clueless.closet.service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse.BodySubscribers;
import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Component
@ConditionalOnProperty(name = "naver.shopping-insight.enabled", havingValue = "true")
class NaverShoppingInsightClient implements AutoCloseable {

    private static final URI HUB = URI.create("https://naverapihub.apigw.ntruss.com/shopping/v1/category/keywords");
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2))
            .proxy(HttpClient.Builder.NO_PROXY).followRedirects(HttpClient.Redirect.NEVER).build();
    private final URI endpoint;
    private final Duration timeout;
    private final String clientId;
    private final String secret;
    private final ObjectMapper json;

    @Autowired
    NaverShoppingInsightClient(@Value("${naver.shopping-insight.client-id:}") String clientId,
            @Value("${naver.shopping-insight.client-secret:}") String secret, ObjectMapper json) {
        this(HUB, Duration.ofSeconds(4), clientId, secret, json);
    }

    NaverShoppingInsightClient(URI endpoint, Duration timeout, String clientId, String secret, ObjectMapper json) {
        this.endpoint = endpoint;
        this.timeout = timeout;
        this.clientId = clientId;
        this.secret = secret;
        this.json = json;
    }

    boolean hasCredentials() {
        return isHeaderValue(clientId) && isHeaderValue(secret);
    }

    private static boolean isHeaderValue(String value) {
        return !value.isEmpty() && value.chars().allMatch(c -> c >= 33 && c <= 126);
    }

    JsonNode fetch(String category, LocalDate start, LocalDate end, List<String> keywords) throws InterruptedException {
        var body = Map.of("startDate", start.toString(), "endDate", end.toString(), "timeUnit", "date", "category", category,
                "keyword", keywords.stream().map(k -> Map.of("name", k, "param", List.of(k))).toList());
        var request = HttpRequest.newBuilder(endpoint)
                .header("X-NCP-APIGW-API-KEY-ID", clientId).header("X-NCP-APIGW-API-KEY", secret)
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(json.writeValueAsBytes(body))).build();
        for (int attempt = 0; attempt < 2; attempt++) {
            var pending = http.sendAsync(request, info -> info.statusCode() == 200
                    ? GarmentAnalysisClient.boundedBody(64 * 1024) : BodySubscribers.replacing((byte[]) null));
            try {
                var response = pending.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
                int status = response.statusCode();
                if (status == 200) {
                    return json.reader(DeserializationFeature.FAIL_ON_TRAILING_TOKENS,
                            DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY).readTree(response.body());
                }
                // 인증·검증 오류와 쿼터 초과는 반복 호출하지 않는다.
                if (status < 500 || status >= 600) break;
            } catch (TimeoutException | ExecutionException e) {
                pending.cancel(true);
            } catch (InterruptedException e) {
                pending.cancel(true);
                throw e;
            }
        }
        throw new IllegalStateException("Shopping Insight request failed");
    }

    @Override
    public void close() {
        http.shutdownNow();
    }
}
