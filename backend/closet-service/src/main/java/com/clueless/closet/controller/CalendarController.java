package com.clueless.closet.controller;

import java.io.IOException;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

import com.clueless.closet.repository.CalendarRepository;
import com.clueless.closet.service.CalendarService;
import com.clueless.closet.service.ClosetOidcUser;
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
@RequestMapping("/api/calendar")
public class CalendarController {

    private static final Pattern MONTH = Pattern.compile("(?!0000)[0-9]{4}-[0-9]{2}");
    private static final Pattern DATE = Pattern.compile(MONTH.pattern() + "-[0-9]{2}");
    private static final Pattern ID = Pattern.compile("[1-9][0-9]{0,18}");
    private static final int MAX_JSON_BYTES = 64 * 1024;
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");

    private final CalendarRepository calendar;
    private final CalendarService writes;
    private final MockupCatalog mockups;
    private final ObjectReader json;

    public CalendarController(CalendarRepository calendar, CalendarService writes, MockupCatalog mockups, JsonMapper mapper) {
        this.calendar = calendar;
        this.writes = writes;
        this.mockups = mockups;
        this.json = mapper.reader().with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY,
                DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    }

    @GetMapping(produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<CalendarMonth> month(@AuthenticationPrincipal ClosetOidcUser principal,
            HttpServletRequest request) {
        if (principal == null || principal.userId() <= 0) {
            return result(HttpStatus.UNAUTHORIZED).build();
        }
        String[] values = request.getParameterValues("month");
        if (values == null || values.length != 1 || !MONTH.matcher(values[0]).matches()) {
            return result(HttpStatus.BAD_REQUEST).build();
        }
        try {
            var month = YearMonth.parse(values[0]);
            var today = LocalDate.now(SEOUL);
            var days = calendar.findMonth(principal.userId(), month).stream()
                    .map(row -> new CalendarDay(row.date().toString(), status(row.date(), today),
                            row.previewId() != null || row.mockups().isEmpty() ? previewUrl(row.previewId())
                                    : mockups.describe(row.mockups().get(0)).previewUrl())) // 내 옷 사진이 없으면 기본 옷 사진
                    .toList();
            return result(HttpStatus.OK).body(new CalendarMonth(month.toString(), days));
        } catch (DateTimeParseException ex) {
            return result(HttpStatus.BAD_REQUEST).build();
        } catch (DataAccessException ex) {
            return result(HttpStatus.SERVICE_UNAVAILABLE).build();
        }
    }

    @GetMapping(path = "/{date}", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<CalendarDate> date(@AuthenticationPrincipal ClosetOidcUser principal,
            @PathVariable("date") String value) {
        if (principal == null || principal.userId() <= 0) {
            return result(HttpStatus.UNAUTHORIZED).build();
        }
        if (!DATE.matcher(value).matches()) {
            return result(HttpStatus.BAD_REQUEST).build();
        }
        try {
            var date = LocalDate.parse(value);
            var today = LocalDate.now(SEOUL);
            var rows = calendar.findDate(principal.userId(), date);
            if (rows.isEmpty()) {
                return result(HttpStatus.NOT_FOUND).build();
            }
            var items = new java.util.ArrayList<>(rows.stream().filter(row -> row.id() != null)
                    .map(row -> new CalendarItem(row.id().toString(), row.name(), row.category(),
                            previewUrl(row.hasPreview() ? row.id() : null), null))
                    .toList());
            for (String id : rows.get(0).mockups()) {
                var mock = mockups.describe(id);
                items.add(new CalendarItem(id, mock.name(), mock.category(), mock.previewUrl(), true));
            }
            return result(HttpStatus.OK).body(new CalendarDate(date.toString(), status(date, today), items));
        } catch (DateTimeParseException ex) {
            return result(HttpStatus.BAD_REQUEST).build();
        } catch (DataAccessException ex) {
            return result(HttpStatus.SERVICE_UNAVAILABLE).build();
        }
    }

    @PutMapping(path = "/{date}", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Void> replace(@AuthenticationPrincipal ClosetOidcUser principal,
            @PathVariable("date") String value, HttpServletRequest request) {
        if (principal == null || principal.userId() <= 0) {
            return result(HttpStatus.UNAUTHORIZED).build();
        }
        if (!DATE.matcher(value).matches()) {
            return result(HttpStatus.BAD_REQUEST).build();
        }
        try {
            var date = LocalDate.parse(value);
            var body = request.getInputStream().readNBytes(MAX_JSON_BYTES + 1);
            if (body.length > MAX_JSON_BYTES) {
                return result(HttpStatus.CONTENT_TOO_LARGE).build();
            }
            var input = json.readTree(body);
            if (input == null || !input.isObject() || input.size() != 1) {
                return result(HttpStatus.BAD_REQUEST).build();
            }
            var saved = input.get("savedOutfitId");
            if (saved != null) {
                writes.replaceFromSaved(principal.userId(), date, positiveId(saved));
            } else {
                var items = input.get("closetItemIds");
                if (items == null || !items.isArray() || items.isEmpty()) {
                    return result(HttpStatus.BAD_REQUEST).build();
                }
                Set<Long> ids = new HashSet<>();
                Set<String> mocks = new java.util.LinkedHashSet<>();
                for (var item : items) {
                    if (item.isString() && MockupCatalog.isMockId(item.stringValue())) { // 기본 옷(목업)
                        if (!mocks.add(item.stringValue())) {
                            return result(HttpStatus.BAD_REQUEST).build();
                        }
                    } else if (!ids.add(positiveId(item))) {
                        return result(HttpStatus.BAD_REQUEST).build();
                    }
                }
                for (String mock : mocks) { // 형식·중복 검사(400)를 다 끝낸 뒤에 있는 옷인지 본다(404)
                    if (!mockups.exists(mock)) {
                        return result(HttpStatus.NOT_FOUND).build();
                    }
                }
                writes.replaceFromItems(principal.userId(), date, ids.toArray(Long[]::new), mocks.toArray(String[]::new));
            }
            return result(HttpStatus.NO_CONTENT).build();
        } catch (DateTimeParseException | NumberFormatException | JacksonException | IOException ex) {
            return result(HttpStatus.BAD_REQUEST).build();
        } catch (DataAccessException | TransactionException ex) {
            return result(HttpStatus.SERVICE_UNAVAILABLE).build();
        } catch (ResponseStatusException ex) {
            return result(HttpStatus.valueOf(ex.getStatusCode().value())).build();
        }
    }

    @DeleteMapping("/{date}")
    public ResponseEntity<Void> delete(@AuthenticationPrincipal ClosetOidcUser principal,
            @PathVariable("date") String value) {
        if (principal == null || principal.userId() <= 0) {
            return result(HttpStatus.UNAUTHORIZED).build();
        }
        if (!DATE.matcher(value).matches()) {
            return result(HttpStatus.BAD_REQUEST).build();
        }
        try {
            writes.delete(principal.userId(), LocalDate.parse(value));
            return result(HttpStatus.NO_CONTENT).build();
        } catch (DateTimeParseException ex) {
            return result(HttpStatus.BAD_REQUEST).build();
        } catch (DataAccessException | TransactionException ex) {
            return result(HttpStatus.SERVICE_UNAVAILABLE).build();
        } catch (ResponseStatusException ex) {
            return result(HttpStatus.valueOf(ex.getStatusCode().value())).build();
        }
    }

    private static long positiveId(JsonNode node) {
        if (node.isIntegralNumber() && node.canConvertToLong() && node.longValue() > 0) {
            return node.longValue();
        }
        if (node.isString() && ID.matcher(node.stringValue()).matches()) {
            return Long.parseLong(node.stringValue());
        }
        throw new NumberFormatException();
    }

    private static String status(LocalDate date, LocalDate today) {
        return date.isAfter(today) ? "PLANNED" : "WORN";
    }

    private static String previewUrl(Long id) {
        return id == null ? null : "/api/closet/preview?id=" + id;
    }

    private static ResponseEntity.BodyBuilder result(HttpStatus status) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore());
    }

    public record CalendarMonth(String month, List<CalendarDay> days) { }

    public record CalendarDay(String date, String status, String previewUrl) { }

    public record CalendarDate(String date, String status, List<CalendarItem> items) { }

    /** mock: 기본 옷(목업)이면 true, 내 옷이면 응답에 없음. */
    public record CalendarItem(String id, String name, String category, String previewUrl,
            @JsonInclude(JsonInclude.Include.NON_NULL) Boolean mock) { }
}
