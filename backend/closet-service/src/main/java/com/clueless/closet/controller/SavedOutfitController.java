package com.clueless.closet.controller;

import java.io.IOException;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

import com.clueless.closet.repository.SavedOutfitRepository;
import com.clueless.closet.service.ClosetOidcUser;
import com.clueless.closet.service.ClosetPreviewBlobClient;
import com.clueless.closet.service.SavedOutfitService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.dao.DataAccessException;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.TransactionException;
import org.springframework.web.bind.annotation.CrossOrigin;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import com.clueless.closet.service.MockupCatalog;
import com.fasterxml.jackson.annotation.JsonInclude;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectReader;
import tools.jackson.databind.json.JsonMapper;

@RestController
@CrossOrigin(origins = "http://localhost:5173", allowCredentials = "true", allowedHeaders = {"Content-Type", "X-CSRF-TOKEN"})
@RequestMapping("/api/saved-outfits")
public class SavedOutfitController {

    private static final Pattern DATE = Pattern.compile("(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}");
    private static final Pattern ID = Pattern.compile("[1-9][0-9]{0,18}");
    private static final Pattern UUID_TEXT = Pattern.compile("[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}");
    private static final int MAX_JSON_BYTES = 64 * 1024;

    private final SavedOutfitRepository outfits;
    private final SavedOutfitService writes;
    private final MockupCatalog mockups;
    private final ObjectReader json;

    public SavedOutfitController(SavedOutfitRepository outfits, SavedOutfitService writes, MockupCatalog mockups, JsonMapper mapper) {
        this.outfits = outfits;
        this.writes = writes;
        this.mockups = mockups;
        this.json = mapper.reader().with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY,
                DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    }

    @GetMapping(produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<SavedOutfits> list(@AuthenticationPrincipal ClosetOidcUser principal) {
        if (principal == null || principal.userId() <= 0) {
            return result(HttpStatus.UNAUTHORIZED).build();
        }
        long userId = principal.userId();
        try {
            var byId = new LinkedHashMap<Long, SavedOutfit>();
            var mocksOf = new LinkedHashMap<Long, java.util.List<String>>();
            for (var row : outfits.findAll(userId)) {
                var outfit = byId.computeIfAbsent(row.savedId(), id ->
                        new SavedOutfit(id.toString(), row.savedAt().toString(), new ArrayList<>()));
                mocksOf.putIfAbsent(row.savedId(), row.mockups());
                if (row.itemId() != null) {
                    String previewUrl = row.itemId() > 0 && ClosetPreviewBlobClient.isPreviewKey(userId, row.previewKey())
                            ? "/api/closet/preview?id=" + row.itemId() : null;
                    outfit.items().add(new SavedOutfitItem(row.itemId().toString(), row.name(), row.category(), previewUrl, null));
                }
            }
            mocksOf.forEach((savedId, ids) -> ids.forEach(id -> {  // 기본 옷(목업)은 내 옷 뒤에
                var mock = mockups.describe(id);
                byId.get(savedId).items().add(new SavedOutfitItem(id, mock.name(), mock.category(), mock.previewUrl(), true));
            }));
            return result(HttpStatus.OK).body(new SavedOutfits(List.copyOf(byId.values())));
        } catch (DataAccessException ex) {
            return result(HttpStatus.SERVICE_UNAVAILABLE).build();
        }
    }

    @PostMapping(consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<CreatedOutfit> create(@AuthenticationPrincipal ClosetOidcUser principal,
            HttpServletRequest request) {
        if (principal == null || principal.userId() <= 0) {
            return result(HttpStatus.UNAUTHORIZED).build();
        }
        try {
            // {"calendarDate":"YYYY-MM-DD"} 또는 {"requestId":"추천 UUID"} 중 정확히 하나
            var input = readObject(request);
            long id;
            if (input.has("calendarDate")) {
                var date = input.get("calendarDate");
                if (!date.isString() || !DATE.matcher(date.stringValue()).matches()) {
                    return result(HttpStatus.BAD_REQUEST).build();
                }
                id = writes.copyFromCalendar(principal.userId(), LocalDate.parse(date.stringValue()));
            } else if (input.has("requestId")) {
                var requestId = input.get("requestId");
                if (!requestId.isString() || !UUID_TEXT.matcher(requestId.stringValue()).matches()) {
                    return result(HttpStatus.BAD_REQUEST).build();
                }
                id = writes.copyFromRecommendation(principal.userId(), java.util.UUID.fromString(requestId.stringValue()));
            } else {
                return result(HttpStatus.BAD_REQUEST).build();
            }
            return result(HttpStatus.CREATED).body(new CreatedOutfit(Long.toString(id)));
        } catch (DateTimeParseException | IllegalArgumentException | JacksonException | IOException ex) {
            return result(HttpStatus.BAD_REQUEST).build();
        } catch (DataAccessException | TransactionException ex) {
            return result(HttpStatus.SERVICE_UNAVAILABLE).build();
        } catch (ResponseStatusException ex) {
            return result(HttpStatus.valueOf(ex.getStatusCode().value())).build();
        }
    }

    @PutMapping(path = "/{id}", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Void> replace(@AuthenticationPrincipal ClosetOidcUser principal,
            @PathVariable("id") String value, HttpServletRequest request) {
        if (principal == null || principal.userId() <= 0) {
            return result(HttpStatus.UNAUTHORIZED).build();
        }
        try {
            long id = positiveId(value);
            var items = readField(request, "closetItemIds");
            if (!items.isArray() || items.isEmpty()) {
                return result(HttpStatus.BAD_REQUEST).build();
            }
            Set<Long> ids = new HashSet<>();
            Set<String> mocks = new java.util.LinkedHashSet<>();
            for (var item : items) {
                if (item.isString() && MockupCatalog.isMockId(item.stringValue())) { // 기본 옷(목업)
                    if (!mocks.add(item.stringValue())) {
                        return result(HttpStatus.BAD_REQUEST).build();
                    }
                    continue;
                }
                long itemId = item.isIntegralNumber() && item.canConvertToLong() ? item.longValue()
                        : positiveId(item.isString() ? item.stringValue() : "");
                if (itemId <= 0 || !ids.add(itemId)) {
                    return result(HttpStatus.BAD_REQUEST).build();
                }
            }
            for (String mock : mocks) { // 형식·중복 검사(400)를 다 끝낸 뒤에 있는 옷인지 본다(404)
                if (!mockups.exists(mock)) {
                    return result(HttpStatus.NOT_FOUND).build();
                }
            }
            writes.replace(principal.userId(), id, ids.toArray(Long[]::new), mocks.toArray(String[]::new));
            return result(HttpStatus.NO_CONTENT).build();
        } catch (NumberFormatException | JacksonException | IOException ex) {
            return result(HttpStatus.BAD_REQUEST).build();
        } catch (DataAccessException | TransactionException ex) {
            return result(HttpStatus.SERVICE_UNAVAILABLE).build();
        } catch (ResponseStatusException ex) {
            return result(HttpStatus.valueOf(ex.getStatusCode().value())).build();
        }
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@AuthenticationPrincipal ClosetOidcUser principal,
            @PathVariable("id") String value) {
        if (principal == null || principal.userId() <= 0) {
            return result(HttpStatus.UNAUTHORIZED).build();
        }
        try {
            writes.delete(principal.userId(), positiveId(value));
            return result(HttpStatus.NO_CONTENT).build();
        } catch (NumberFormatException ex) {
            return result(HttpStatus.BAD_REQUEST).build();
        } catch (DataAccessException | TransactionException ex) {
            return result(HttpStatus.SERVICE_UNAVAILABLE).build();
        } catch (ResponseStatusException ex) {
            return result(HttpStatus.valueOf(ex.getStatusCode().value())).build();
        }
    }

    private JsonNode readObject(HttpServletRequest request) throws IOException {
        var body = request.getInputStream().readNBytes(MAX_JSON_BYTES + 1);
        if (body.length > MAX_JSON_BYTES) {
            throw new ResponseStatusException(HttpStatus.CONTENT_TOO_LARGE);
        }
        var input = json.readTree(body);
        if (input == null || !input.isObject() || input.size() != 1) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        return input;
    }

    private JsonNode readField(HttpServletRequest request, String field) throws IOException {
        var body = request.getInputStream().readNBytes(MAX_JSON_BYTES + 1);
        if (body.length > MAX_JSON_BYTES) {
            throw new ResponseStatusException(HttpStatus.CONTENT_TOO_LARGE);
        }
        var input = json.readTree(body);
        if (input == null || !input.isObject() || input.size() != 1 || !input.has(field)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        return input.get(field);
    }

    private static long positiveId(String value) {
        if (!ID.matcher(value).matches()) {
            throw new NumberFormatException();
        }
        return Long.parseLong(value);
    }

    private static ResponseEntity.BodyBuilder result(HttpStatus status) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore());
    }

    public record CreatedOutfit(String savedOutfitId) { }

    public record SavedOutfits(List<SavedOutfit> outfits) { }

    public record SavedOutfit(String savedOutfitId, String savedAt, List<SavedOutfitItem> items) { }

    /** mock: 기본 옷(목업)이면 true, 내 옷이면 응답에 없음. */
    public record SavedOutfitItem(String id, String name, String category, String previewUrl,
            @JsonInclude(JsonInclude.Include.NON_NULL) Boolean mock) { }
}
