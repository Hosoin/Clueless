package com.clueless.recommendation.controller;

import java.io.IOException;
import java.util.UUID;
import java.util.regex.Pattern;

import com.clueless.recommendation.mapper.RecommendationMapper;
import com.clueless.recommendation.service.ClosetBridge;
import com.clueless.recommendation.service.RecommendationService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.dao.DataAccessException;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.TransactionException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.ObjectReader;

import static org.springframework.http.HttpStatus.*;

@RestController
@RequestMapping("/api/outfits")
public class OutfitController {
    private static final int MAX_BODY_BYTES = 4096;
    private static final Pattern REQUEST_ID = Pattern.compile("[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}");
    private final ClosetBridge closet;
    private final RecommendationService recommendations;
    private final ObjectReader json;

    public OutfitController(ClosetBridge closet, RecommendationService recommendations, ObjectMapper mapper) {
        this.closet = closet;
        this.recommendations = recommendations;
        this.json = mapper.reader(DeserializationFeature.FAIL_ON_TRAILING_TOKENS,
                DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY);
    }

    @PostMapping(path = "/recommend", consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<RecommendationService.Result> recommend(HttpServletRequest request) throws IOException {
        long userId = closet.requireUser(request);
        var bytes = request.getInputStream().readNBytes(MAX_BODY_BYTES + 1);
        if (bytes.length > MAX_BODY_BYTES) {
            throw new ResponseStatusException(CONTENT_TOO_LARGE, "REQUEST_TOO_LARGE");
        }
        JsonNode input;
        try {
            input = json.readTree(bytes);
        } catch (JacksonException ex) {
            throw invalid();
        }
        if (input == null || !input.isObject() || input.properties().stream()
                .anyMatch(entry -> !entry.getKey().equals("location") && !entry.getKey().equals("style"))) {
            throw invalid();
        }
        var location = input.path("location");
        if (!location.isObject() || location.size() != 2) {
            throw invalid();
        }
        int nx = grid(location.path("nx"), 149);
        int ny = grid(location.path("ny"), 253);
        var styleNode = input.path("style");
        String style = null;
        if (!styleNode.isNull() && !styleNode.isMissingNode()) {
            if (!styleNode.isString() || !RecommendationMapper.STYLES.contains(styleNode.stringValue())) {
                throw invalid();
            }
            style = styleNode.stringValue();
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(recommendations.recommend(userId, style, () -> closet.forecast(nx, ny)));
    }

    @GetMapping(path = "/today", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<RecommendationService.Today> today(HttpServletRequest request) {
        long userId = closet.requireSessionUser(request);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(recommendations.today(userId));
    }

    @PutMapping("/{requestId}/selection")
    public ResponseEntity<Void> select(@PathVariable("requestId") String requestId, HttpServletRequest request) {
        long userId = closet.requireUser(request);
        if (!REQUEST_ID.matcher(requestId).matches()) {
            throw invalid();
        }
        recommendations.select(userId, UUID.fromString(requestId));
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    private static int grid(JsonNode value, int max) {
        if (!value.isIntegralNumber() || !value.canConvertToInt() || value.asInt() < 1 || value.asInt() > max) {
            throw invalid();
        }
        return value.asInt();
    }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(BAD_REQUEST, "INVALID_REQUEST");
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<ErrorBody> status(ResponseStatusException error) {
        var reason = error.getReason();
        String code = reason != null && reason.matches("[A-Z][A-Z0-9_]{1,63}") ? reason : switch (error.getStatusCode().value()) {
            case 401 -> "AUTH_REQUIRED";
            case 403 -> "FORBIDDEN";
            case 503 -> "SERVICE_UNAVAILABLE";
            default -> "REQUEST_FAILED";
        };
        return ResponseEntity.status(error.getStatusCode()).headers(error.getHeaders()).cacheControl(CacheControl.noStore())
                .body(new ErrorBody(code));
    }

    @ExceptionHandler({DataAccessException.class, TransactionException.class})
    ResponseEntity<ErrorBody> databaseError() {
        return ResponseEntity.status(SERVICE_UNAVAILABLE).cacheControl(CacheControl.noStore()).body(new ErrorBody("DB_UNAVAILABLE"));
    }

    @ExceptionHandler(IOException.class)
    ResponseEntity<ErrorBody> unreadableRequest() {
        return status(invalid());
    }

    record ErrorBody(String code) { }
}
