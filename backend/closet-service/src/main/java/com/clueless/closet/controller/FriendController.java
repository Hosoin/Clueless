package com.clueless.closet.controller;

import java.io.IOException;
import java.util.List;
import java.util.regex.Pattern;

import com.clueless.closet.service.ClosetOidcUser;
import com.clueless.closet.service.FriendService;
import com.clueless.closet.service.FriendService.RelationStatus;
import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.dao.DataAccessException;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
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
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.ObjectReader;
import tools.jackson.databind.json.JsonMapper;

@RestController
@RequestMapping("/api")
@CrossOrigin(origins = "http://localhost:5173", allowCredentials = "true", allowedHeaders = {"Content-Type", "X-CSRF-TOKEN"})
public class FriendController {

    private static final Pattern FRIEND_TAG = Pattern.compile("[A-Za-z0-9]{8}");
    private static final Pattern ID = Pattern.compile("[1-9][0-9]{0,18}");
    private static final int MAX_JSON_BYTES = 64 * 1024;

    private final FriendService friends;
    private final ObjectReader json;

    public FriendController(FriendService friends, JsonMapper mapper) {
        this.friends = friends;
        this.json = mapper.reader().with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY,
                DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    }

    @PostMapping(path = "/friends/lookup", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<LookupResponse> lookup(@AuthenticationPrincipal ClosetOidcUser principal,
            HttpServletRequest request) throws IOException {
        var lookup = friends.lookup(userId(principal), readTag(request));
        return result(HttpStatus.OK).body(new LookupResponse(lookup.nickName(), lookup.relationStatus()));
    }

    @PostMapping(path = "/friend-requests", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<?> send(@AuthenticationPrincipal ClosetOidcUser principal,
            HttpServletRequest request) throws IOException {
        var outcome = friends.send(userId(principal), readTag(request));
        if (outcome.relationId() != null) {
            return result(HttpStatus.CREATED).body(new CreatedRequest(outcome.relationId().toString()));
        }
        String message = switch (outcome.relationStatus()) {
            case OUTGOING_PENDING -> "이미 신청을 보냈어요.";
            case INCOMING_PENDING -> "상대가 이미 신청했어요.";
            case FRIENDS -> "이미 친구예요.";
            case NONE -> throw new IllegalStateException("No conflict for NONE");
        };
        return result(HttpStatus.CONFLICT).body(new RequestConflict(outcome.relationStatus(), message));
    }

    @GetMapping("/friend-requests")
    public ResponseEntity<RequestsResponse> requests(@AuthenticationPrincipal ClosetOidcUser principal,
            HttpServletRequest request) {
        long userId = userId(principal);
        var direction = request.getParameterValues("direction");
        if (direction == null || direction.length != 1) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        boolean incoming = switch (direction[0]) {
            case "incoming" -> true;
            case "outgoing" -> false;
            default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        };
        return result(HttpStatus.OK).body(new RequestsResponse(friends.requests(userId, incoming).stream()
                .map(row -> new RequestEntry(Long.toString(row.relationId()), row.nickName(),
                        row.requestedAt().toInstant().toString())).toList()));
    }

    @PatchMapping(path = "/friend-requests/{relationId}", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Void> resolve(@AuthenticationPrincipal ClosetOidcUser principal,
            @PathVariable("relationId") String relationId, HttpServletRequest request) throws IOException {
        long userId = userId(principal);
        long id = parseId(relationId);
        boolean accept = switch (readString(request, "action")) {
            case "accept" -> true;
            case "reject" -> false;
            default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        };
        friends.resolve(userId, id, accept);
        return result(HttpStatus.NO_CONTENT).build();
    }

    @DeleteMapping("/friend-requests/{relationId}")
    public ResponseEntity<Void> cancel(@AuthenticationPrincipal ClosetOidcUser principal,
            @PathVariable("relationId") String relationId) {
        friends.cancel(userId(principal), parseId(relationId));
        return result(HttpStatus.NO_CONTENT).build();
    }

    @GetMapping("/friends")
    public ResponseEntity<FriendsResponse> list(@AuthenticationPrincipal ClosetOidcUser principal) {
        return result(HttpStatus.OK).body(new FriendsResponse(friends.friends(userId(principal)).stream()
                .map(row -> new FriendEntry(Long.toString(row.friendId()), row.nickName(), row.sharedItemCount())).toList()));
    }

    @DeleteMapping("/friends/{friendId}")
    public ResponseEntity<Void> unfriend(@AuthenticationPrincipal ClosetOidcUser principal,
            @PathVariable("friendId") String friendId) {
        friends.unfriend(userId(principal), parseId(friendId));
        return result(HttpStatus.NO_CONTENT).build();
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Void> requestFailed(ResponseStatusException ex) {
        return result(ex.getStatusCode()).build();
    }

    @ExceptionHandler({JacksonException.class, IOException.class, NumberFormatException.class})
    ResponseEntity<Void> invalidInput() {
        return result(HttpStatus.BAD_REQUEST).build();
    }

    @ExceptionHandler({DataAccessException.class, TransactionException.class})
    ResponseEntity<Void> unavailable() {
        return result(HttpStatus.SERVICE_UNAVAILABLE).build();
    }

    private String readTag(HttpServletRequest request) throws IOException {
        String tag = readString(request, "friendTag");
        if (!FRIEND_TAG.matcher(tag).matches()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        return tag;
    }

    private String readString(HttpServletRequest request, String field) throws IOException {
        var bytes = request.getInputStream().readNBytes(MAX_JSON_BYTES + 1);
        if (bytes.length > MAX_JSON_BYTES) {
            throw new ResponseStatusException(HttpStatus.CONTENT_TOO_LARGE);
        }
        var body = json.readTree(bytes);
        if (body == null || !body.isObject() || body.size() != 1 || !body.path(field).isString()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        return body.path(field).stringValue();
    }

    private static long userId(ClosetOidcUser user) {
        if (user == null || user.userId() <= 0) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        return user.userId();
    }

    private static long parseId(String value) {
        if (!ID.matcher(value).matches()) {
            throw new NumberFormatException();
        }
        return Long.parseLong(value);
    }

    private static ResponseEntity.BodyBuilder result(HttpStatusCode status) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore());
    }

    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record LookupResponse(String nickName, RelationStatus relationStatus) { }
    public record CreatedRequest(String relationId) { }
    public record RequestConflict(RelationStatus relationStatus, String message) { }
    public record RequestsResponse(List<RequestEntry> requests) { }
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record RequestEntry(String relationId, String nickName, String requestedAt) { }
    public record FriendsResponse(List<FriendEntry> friends) { }
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record FriendEntry(String friendId, String nickName, long sharedItemCount) { }
}
