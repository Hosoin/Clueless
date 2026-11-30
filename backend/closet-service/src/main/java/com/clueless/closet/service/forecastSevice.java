package com.clueless.closet.service;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.ObjectReader;

@Service
public class forecastSevice {

    private static final String API_ENDPOINT = "https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst";
    private static final ZoneId KOREA_ZONE = ZoneId.of("Asia/Seoul");
    private static final DateTimeFormatter BASE_DATE_FORMAT = DateTimeFormatter.BASIC_ISO_DATE;
    private static final DateTimeFormatter BASE_TIME_FORMAT = DateTimeFormatter.ofPattern("HHmm");
    private static final DateTimeFormatter FORECAST_TIME_FORMAT = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ssXXX");
    private static final int ROWS_PER_PAGE = 1000;
    private static final int MAX_PAGES = 10;
    private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(10);
    private static final Duration CACHE_TTL = Duration.ofMinutes(10);
    

    private final HttpClient client = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(3))
            .followRedirects(HttpClient.Redirect.NEVER)
            .build();
    private final ObjectReader json;
    private final String serviceKey;
    private final Map<String, CachedForecast> cache = new ConcurrentHashMap<>();

    public forecastSevice(@Value(
        // "${KMA_SERVICE_KEY:}"
        /*임시 하드코딩*/
        "6bd2e18a6877f2b38911e86d3114e40c44aa21324e769348aeddf69e87773fc1"
    ) String serviceKey, ObjectMapper mapper) {
        this.serviceKey = serviceKey;
        this.json = mapper.reader();
    }

    public ForecastResponse getForecast(int nx, int ny) {
        if (serviceKey.isBlank()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Weather service is not configured");
        }

        BaseTime baseTime = latestBaseTime();
        String cacheKey = nx + ":" + ny + ":" + baseTime.date().format(BASE_DATE_FORMAT) + ":" + baseTime.time();
        Instant now = Instant.now();
        cache.entrySet().removeIf(entry -> !now.isBefore(entry.getValue().expiresAt()));
        CachedForecast cached = cache.get(cacheKey);
        if (cached != null) {
            if (now.isBefore(cached.expiresAt())) {
                return cached.response();
            }
            cache.remove(cacheKey, cached);
        }

        ForecastResponse response = requestForecast(nx, ny, baseTime);
        cache.put(cacheKey, new CachedForecast(response, Instant.now().plus(CACHE_TTL)));
        return response;
    }

    private ForecastResponse requestForecast(int nx, int ny, BaseTime baseTime) {
        TreeMap<LocalDateTime, ForecastValues> grouped = new TreeMap<>();
        int totalCount = -1;

        for (int page = 1; page <= MAX_PAGES; page++) {
            JsonNode root = requestPage(nx, ny, baseTime, page);
            JsonNode response = root.path("response");
            JsonNode header = response.path("header");
            if (!"00".equals(header.path("resultCode").asText())) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Weather provider returned an error");
            }

            JsonNode body = response.path("body");
            int pageTotal = body.path("totalCount").asInt(-1);
            if (pageTotal < 0) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Weather provider returned an invalid response");
            }
            if (totalCount < 0) {
                totalCount = pageTotal;
            } else if (pageTotal != totalCount) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Weather provider response changed during pagination");
            }
            if (totalCount == 0) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No forecast data is available");
            }

            JsonNode itemNode = body.path("items").path("item");
            int itemCount;
            if (itemNode.isArray()) {
                itemCount = itemNode.size();
                itemNode.forEach(item -> addItem(grouped, item));
            } else if (itemNode.isObject()) {
                itemCount = 1;
                addItem(grouped, itemNode);
            } else {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Weather provider returned an invalid response");
            }

            int expectedCount = Math.min(ROWS_PER_PAGE, totalCount - (page - 1) * ROWS_PER_PAGE);
            if (itemCount != expectedCount) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Weather provider returned incomplete forecast data");
            }
            if (page * ROWS_PER_PAGE >= totalCount) {
                return toResponse(nx, ny, baseTime, grouped);
            }
        }
        throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Weather forecast response exceeds the page limit");
    }

    private JsonNode requestPage(int nx, int ny, BaseTime baseTime, int page) {
        String query = "serviceKey=" + encode(serviceKey)
                + "&dataType=JSON"
                + "&numOfRows=" + ROWS_PER_PAGE
                + "&pageNo=" + page
                + "&base_date=" + baseTime.date().format(BASE_DATE_FORMAT)
                + "&base_time=" + baseTime.time()
                + "&nx=" + nx
                + "&ny=" + ny;
        HttpRequest request = HttpRequest.newBuilder(URI.create(API_ENDPOINT + "?" + query))
                .timeout(REQUEST_TIMEOUT)
                .header("Accept", "application/json")
                .GET()
                .build();
        try {
            HttpResponse<byte[]> response = client.send(request, HttpResponse.BodyHandlers.ofByteArray());
            if (response.statusCode() != 200) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Weather provider request failed");
            }
            return json.readTree(response.body());
        } catch (java.net.http.HttpTimeoutException ex) {
            throw new ResponseStatusException(HttpStatus.GATEWAY_TIMEOUT, "Weather provider request timed out");
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Weather provider request was interrupted");
        } catch (IOException | tools.jackson.core.JacksonException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Weather provider returned an unreadable response");
        }
    }

    private static void addItem(TreeMap<LocalDateTime, ForecastValues> grouped, JsonNode item) {
        try {
            LocalDateTime forecastAt = LocalDateTime.parse(
                    item.path("fcstDate").asText() + item.path("fcstTime").asText(),
                    DateTimeFormatter.ofPattern("yyyyMMddHHmm"));
            String value = item.path("fcstValue").asText();
            ForecastValues forecast = grouped.computeIfAbsent(forecastAt, ignored -> new ForecastValues());
            switch (item.path("category").asText()) {
                case "TMP" -> forecast.temperature = decimal(value);
                case "POP" -> forecast.precipitationProbability = integer(value);
                case "PTY" -> forecast.precipitationType = integer(value);
                case "SKY" -> forecast.sky = integer(value);
                case "REH" -> forecast.humidity = integer(value);
                case "WSD" -> forecast.windSpeed = decimal(value);
                default -> { }
            }
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Weather provider returned invalid forecast data");
        }
    }

    private static ForecastResponse toResponse(int nx, int ny, BaseTime baseTime,
            TreeMap<LocalDateTime, ForecastValues> grouped) {
        List<Forecast> forecasts = new ArrayList<>(grouped.size());
        grouped.forEach((time, values) -> forecasts.add(new Forecast(
                time.atZone(KOREA_ZONE).format(FORECAST_TIME_FORMAT),
                values.temperature,
                values.precipitationProbability,
                values.precipitationType,
                values.sky,
                values.humidity,
                values.windSpeed)));
        return new ForecastResponse(nx, ny, baseTime.date().format(BASE_DATE_FORMAT), baseTime.time(),
                KOREA_ZONE.getId(), forecasts);
    }

    private static BaseTime latestBaseTime() {
        LocalDateTime availableAt = LocalDateTime.now(KOREA_ZONE).minusMinutes(15);
        int[] hours = {2, 5, 8, 11, 14, 17, 20, 23};
        for (int i = hours.length - 1; i >= 0; i--) {
            int hour = hours[i];
            if (availableAt.getHour() > hour || availableAt.getHour() == hour && availableAt.getMinute() >= 0) {
                return new BaseTime(availableAt.toLocalDate(), "%02d00".formatted(hour));
            }
        }
        return new BaseTime(availableAt.toLocalDate().minusDays(1), "2300");
    }

    private static Double decimal(String value) {
        return value.isBlank() || "-".equals(value) ? null : Double.valueOf(value);
    }

    private static Integer integer(String value) {
        return value.isBlank() || "-".equals(value) ? null : Integer.valueOf(value);
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    private record BaseTime(LocalDate date, String time) { }

    private record CachedForecast(ForecastResponse response, Instant expiresAt) { }

    private static final class ForecastValues {
        private Double temperature;
        private Integer precipitationProbability;
        private Integer precipitationType;
        private Integer sky;
        private Integer humidity;
        private Double windSpeed;
    }

    public record ForecastResponse(int nx, int ny, String baseDate, String baseTime, String timezone,
            List<Forecast> forecasts) { }

    public record Forecast(String forecastAt, Double temperature, Integer precipitationProbability,
            Integer precipitationType, Integer sky, Integer humidity, Double windSpeed) { }
}
