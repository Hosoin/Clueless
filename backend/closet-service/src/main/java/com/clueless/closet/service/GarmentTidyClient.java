package com.clueless.closet.service;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * ML {@code POST /v1/garments/tidy}: 크롭 사진을 AI로 정리한 옷장 화면용 WebP와 아바타용 PNG를 받는다.
 * 생성에 약 20초(Azure 처리량 한도를 넘으면 429), 응답은 base64 두 장(1MB 안팎). 확정 요청과 분리해 ClosetTidyWorker만 부른다.
 */
@Service
public class GarmentTidyClient implements AutoCloseable {

    private static final int MAX_JSON_BYTES = 8 * 1024 * 1024;
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2))
            .proxy(HttpClient.Builder.NO_PROXY).followRedirects(HttpClient.Redirect.NEVER).build();
    private final ObjectMapper mapper;
    private final URI endpoint;
    private final String key;
    private final Duration timeout;

    @Autowired
    public GarmentTidyClient(@Value("${ML_API_URL:}") String base, @Value("${ML_API_KEY:}") String key,
            ObjectMapper mapper, Environment environment) {
        this(base, key, mapper, Duration.ofSeconds(120), List.of(environment.getActiveProfiles()).equals(List.of("dev")));
    }

    GarmentTidyClient(String base, String key, ObjectMapper mapper, Duration timeout, boolean devOnly) {
        this.endpoint = GarmentAnalysisClient.endpoint(base, devOnly, "/v1/garments/tidy");
        this.key = key;
        this.mapper = mapper;
        this.timeout = timeout;
    }

    /** fields: category(필수)·subcategory·color·sleeve·print. null 값은 보내지 않는다. */
    public Result tidy(byte[] image, String subtype, Map<String, String> fields) {
        if (endpoint == null || key.isBlank() || !key.chars().allMatch(c -> c >= 33 && c <= 126)) {
            return failure(HttpStatus.SERVICE_UNAVAILABLE);
        }
        var boundary = UUID.randomUUID().toString();
        var body = new ByteArrayOutputStream();
        var parts = new LinkedHashMap<>(fields);
        parts.values().removeIf(v -> v == null || v.isBlank());
        parts.forEach((name, value) -> write(body, "--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + name
                + "\"\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n" + value + "\r\n"));
        write(body, "--" + boundary + "\r\nContent-Disposition: form-data; name=\"image\"; filename=\"image." + subtype
                + "\"\r\nContent-Type: image/" + subtype + "\r\n\r\n");
        body.writeBytes(image);
        write(body, "\r\n--" + boundary + "--\r\n");
        var request = HttpRequest.newBuilder(endpoint).timeout(timeout)
                .header("x-api-key", key)
                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .POST(HttpRequest.BodyPublishers.ofByteArray(body.toByteArray())).build();
        try {
            var response = client.send(request, HttpResponse.BodyHandlers.ofInputStream());
            try (InputStream in = response.body()) {
                if (response.statusCode() != 200) {
                    return failure(response.statusCode() == 429 ? HttpStatus.TOO_MANY_REQUESTS
                            : response.statusCode() == 503 ? HttpStatus.SERVICE_UNAVAILABLE : HttpStatus.BAD_GATEWAY);
                }
                String type = response.headers().firstValue("Content-Type").orElse("");
                byte[] bytes = in.readNBytes(MAX_JSON_BYTES + 1);
                if (bytes.length > MAX_JSON_BYTES || !MediaType.APPLICATION_JSON.equalsTypeAndSubtype(MediaType.parseMediaType(type))) {
                    return failure(HttpStatus.BAD_GATEWAY);
                }
                JsonNode json = mapper.readTree(bytes);
                var display = Base64.getDecoder().decode(json.path("image_webp_base64").asString(""));
                var avatar = Base64.getDecoder().decode(json.path("avatar_png_base64").asString(""));
                if (display.length == 0 || avatar.length == 0 || !json.path("passed").isBoolean()) {
                    return failure(HttpStatus.BAD_GATEWAY);
                }
                return new Result(HttpStatus.OK, display, avatar, json.path("passed").booleanValue());
            }
        } catch (HttpTimeoutException ex) {
            return failure(HttpStatus.GATEWAY_TIMEOUT);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return failure(HttpStatus.SERVICE_UNAVAILABLE);
        } catch (IOException | RuntimeException ex) {
            // Do not expose upstream bodies, parser diagnostics or connection details.
            return failure(HttpStatus.BAD_GATEWAY);
        }
    }

    private static void write(ByteArrayOutputStream out, String text) {
        out.writeBytes(text.getBytes(StandardCharsets.UTF_8));
    }

    private static Result failure(HttpStatus status) {
        return new Result(status, null, null, false);
    }

    /** status 200이면 display(옷장 화면용 WebP)·avatar(투명 PNG)·passed(같은 옷·같은 색인지)가 채워진다. */
    public record Result(HttpStatus status, byte[] display, byte[] avatar, boolean passed) { }

    @Override
    public void close() {
        client.shutdownNow();
    }
}
