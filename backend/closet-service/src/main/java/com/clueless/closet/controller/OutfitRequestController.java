package com.clueless.closet.controller;

import java.io.IOException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

import com.clueless.closet.repository.OutfitRequestRepository.RequestRow;
import com.clueless.closet.service.ClosetOidcUser;
import com.clueless.closet.service.ClosetPreviewBlobClient;
import com.clueless.closet.service.OutfitRequestService;
import com.clueless.closet.service.OutfitRequestService.Patch;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonUnwrapped;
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
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectReader;
import tools.jackson.databind.json.JsonMapper;

import static com.clueless.closet.controller.OotdPostController.badRequest;
import static com.clueless.closet.controller.OotdPostController.id;
import static com.clueless.closet.controller.OotdPostController.user;

@RestController
@CrossOrigin(origins = "http://localhost:5173", allowCredentials = "true", allowedHeaders = {"Content-Type", "X-CSRF-TOKEN"})
@RequestMapping(OutfitRequestController.PATH)
public class OutfitRequestController {
    static final String PATH = "/api/community/outfit-requests";
    private static final Set<String> CREATE_FIELDS = Set.of("title", "targetDate", "occasion", "note", "recipientIds", "closetItemIds");
    private static final Set<String> PATCH_FIELDS = Set.of("title", "targetDate", "occasion", "note", "closetItemIds");
    private static final Pattern DATE = Pattern.compile("(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}");
    private static final int MAX_JSON_BYTES = 64 * 1024;

    private final OutfitRequestService service;
    private final ObjectReader json;

    public OutfitRequestController(OutfitRequestService service, JsonMapper mapper) {
        this.service = service;
        this.json = mapper.reader().with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY,
                DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    }

    @PostMapping(consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Created> create(@AuthenticationPrincipal ClosetOidcUser principal, HttpServletRequest request) throws IOException {
        long actor = user(principal);
        var body = readBody(request, CREATE_FIELDS);
        long id = service.create(actor, title(body.path("title")), targetDate(body.path("targetDate")),
                occasion(body.path("occasion")), text(body.path("note"), 200), ids(body.path("recipientIds")), ids(body.path("closetItemIds")));
        return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore()).body(new Created(Long.toString(id)));
    }

    @PatchMapping(path = "/{requestId}", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Void> patch(@AuthenticationPrincipal ClosetOidcUser principal, @PathVariable String requestId,
            HttpServletRequest request) throws IOException {
        long actor = user(principal);
        long requestKey = id(requestId);
        var body = readBody(request, PATCH_FIELDS);
        service.patch(actor, requestKey, new Patch(
                body.has("title") ? title(body.path("title")) : null,
                body.has("targetDate") ? targetDate(body.path("targetDate")) : null,
                body.has("occasion"), occasion(body.path("occasion")), body.has("note"), text(body.path("note"), 200),
                body.has("closetItemIds") ? ids(body.path("closetItemIds")) : null));
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @DeleteMapping("/{requestId}")
    public ResponseEntity<Void> cancel(@AuthenticationPrincipal ClosetOidcUser principal, @PathVariable String requestId) {
        service.cancel(user(principal), id(requestId));
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @PutMapping(path = "/{requestId}/proposals/{proposalId}", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Void> submit(@AuthenticationPrincipal ClosetOidcUser principal, @PathVariable String requestId,
            @PathVariable String proposalId, HttpServletRequest request) throws IOException {
        long actor = user(principal);
        var body = readBody(request, Set.of("requestItemIds", "comment"));
        String comment = text(body.path("comment"), 100);
        if (body.has("comment") && (comment == null || !OotdPostController.validText(comment, 100))) {
            throw badRequest();
        }
        service.submit(actor, id(requestId), id(proposalId), ids(body.path("requestItemIds")), comment);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @PutMapping(path = "/{requestId}/selection", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Void> select(@AuthenticationPrincipal ClosetOidcUser principal, @PathVariable String requestId,
            HttpServletRequest request) throws IOException {
        long actor = user(principal);
        var body = readBody(request, Set.of("proposalId"));
        service.select(actor, id(requestId), positiveId(body.path("proposalId")));
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @GetMapping(produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Inbox> list(@AuthenticationPrincipal ClosetOidcUser principal, HttpServletRequest request) {
        long viewer = user(principal);
        var box = request.getParameterValues("box");
        if (box == null || box.length != 1) {
            throw badRequest();
        }
        boolean sent = switch (box[0]) {
            case "sent" -> true;
            case "received" -> false;
            default -> throw badRequest();
        };
        var rows = service.list(viewer, sent);
        var now = Instant.now();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(new Inbox(rows.stream().map(row -> Summary.from(row, now)).toList()));
    }

    @GetMapping(path = "/{requestId}", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Detail> detail(@AuthenticationPrincipal ClosetOidcUser principal, @PathVariable String requestId) {
        var detail = service.detail(user(principal), id(requestId));
        var row = detail.request();
        var items = detail.items().stream().map(item -> new Candidate(Long.toString(item.id()), Long.toString(item.closetItemId()),
                item.position(), item.name(), item.category(), ClosetPreviewBlobClient.isOwnedPreviewKey(row.owner(), item.imageKey())
                        ? PATH + "/" + row.id() + "/items/" + item.id() + "/image" : null)).toList();
        var proposals = detail.proposals().stream().map(proposal -> new Proposal(Long.toString(proposal.id()),
                Long.toString(proposal.recipient()), proposal.nickName(), string(proposal.submittedAt()), string(proposal.selectedAt()),
                proposal.itemIds().stream().map(Object::toString).toList())).toList();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new Detail(Summary.from(row, Instant.now()), items, proposals));
    }

    @GetMapping("/{requestId}/items/{requestItemId}/image")
    public ResponseEntity<byte[]> image(@AuthenticationPrincipal ClosetOidcUser principal, @PathVariable String requestId,
            @PathVariable String requestItemId) {
        var image = service.image(user(principal), id(requestId), id(requestItemId));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore().cachePrivate())
                .header("Content-Security-Policy", "sandbox; default-src 'none'")
                .header("X-Content-Type-Options", "nosniff")
                .contentType(image.mediaType()).body(image.bytes());
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Void> failure(ResponseStatusException ex) {
        return ResponseEntity.status(ex.getStatusCode()).cacheControl(CacheControl.noStore()).build();
    }

    @ExceptionHandler({JacksonException.class, DateTimeParseException.class, IOException.class})
    ResponseEntity<Void> invalidInput() {
        return failure(badRequest());
    }

    @ExceptionHandler({DataAccessException.class, TransactionException.class})
    ResponseEntity<Void> unavailable() {
        return failure(new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE));
    }

    private JsonNode readBody(HttpServletRequest request, Set<String> fields) throws IOException {
        var bytes = request.getInputStream().readNBytes(MAX_JSON_BYTES + 1);
        if (bytes.length > MAX_JSON_BYTES) {
            throw new ResponseStatusException(HttpStatus.CONTENT_TOO_LARGE);
        }
        var body = json.readTree(bytes);
        if (body == null || !body.isObject() || body.isEmpty() || !fields.containsAll(body.propertyNames())) {
            throw badRequest();
        }
        return body;
    }

    private static String title(JsonNode node) {
        String title = text(node, 100);
        if (title == null || !OotdPostController.validText(title, 100)) {
            throw badRequest();
        }
        return title;
    }

    private static LocalDate targetDate(JsonNode node) {
        String date = text(node, 10);
        if (date == null || !DATE.matcher(date).matches()) {
            throw badRequest();
        }
        return LocalDate.parse(date);
    }

    private static String occasion(JsonNode node) {
        String occasion = text(node, MAX_JSON_BYTES);
        if (occasion != null && !OotdPostController.validText(occasion, MAX_JSON_BYTES)) {
            throw badRequest();
        }
        return occasion;
    }

    private static String text(JsonNode node, int limit) {
        if (node.isMissingNode() || node.isNull()) {
            return null;
        }
        if (!node.isString()) {
            throw badRequest();
        }
        String value = node.stringValue();
        if (value.codePointCount(0, value.length()) > limit
                || value.codePoints().anyMatch(cp -> cp == 0 || cp >= 0xD800 && cp <= 0xDFFF)) {
            throw badRequest();
        }
        return value;
    }

    private static List<Long> ids(JsonNode node) {
        if (!node.isArray() || node.isEmpty()) {
            throw badRequest();
        }
        var result = new LinkedHashSet<Long>();
        for (var value : node) {
            if (!result.add(positiveId(value))) {
                throw badRequest();
            }
        }
        return List.copyOf(result);
    }

    private static long positiveId(JsonNode value) {
        if (value.isIntegralNumber() && value.canConvertToLong() && value.longValue() > 0) {
            return value.longValue();
        }
        if (value.isString()) {
            return id(value.stringValue());
        }
        throw badRequest();
    }

    private static String string(Object value) {
        return value == null ? null : value.toString();
    }

    public record Created(String requestId) { }
    public record Inbox(List<Summary> requests) { }
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record Summary(String requestId, String requesterId, String requesterNickName, String title, String targetDate,
            String occasion, String note, String createdAt, String updatedAt, String deadlineAt, boolean closed, long proposalCount,
            String selectedProposalId, String proposalId) {
        static Summary from(RequestRow row, Instant now) {
            Instant deadline = OutfitRequestService.deadline(row.targetDate());
            return new Summary(Long.toString(row.id()), Long.toString(row.owner()), row.nickName(), row.title(), string(row.targetDate()),
                    row.occasion(), row.note(), string(row.createdAt()), string(row.updatedAt()), string(deadline),
                    deadline == null || !now.isBefore(deadline), row.proposalCount(),
                    string(row.selectedProposalId()), string(row.invitationProposalId()));
        }
    }
    public record Detail(@JsonUnwrapped Summary request, List<Candidate> items, List<Proposal> proposals) { }
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record Candidate(String requestItemId, String closetItemId, int position, String name, String category, String imageUrl) { }
    public record Proposal(String proposalId, String recipientId, String recipientNickName, String submittedAt,
            String selectedAt, List<String> requestItemIds) { }
}
