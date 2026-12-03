package com.clueless.closet.controller;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.Base64;
import java.util.List;
import java.util.regex.Pattern;

import com.clueless.closet.repository.OotdPostRepository;
import com.clueless.closet.repository.OotdPostRepository.Cursor;
import com.clueless.closet.service.ClosetOidcUser;
import com.clueless.closet.service.OotdPostService;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.Part;
import org.springframework.dao.DataAccessException;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.TransactionException;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.MultipartException;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.multipart.MultipartHttpServletRequest;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.util.WebUtils;

@RestController
@RequestMapping(OotdPostController.POSTS)
public class OotdPostController {

    static final String POSTS = "/api/community/posts";
    private static final Pattern ID = Pattern.compile("[1-9][0-9]{0,18}");
    static final int PAGE_SIZE = 20;
    private static final int CAPTION_MAX = 500;

    private final OotdPostRepository posts;
    private final OotdPostService service;

    public OotdPostController(OotdPostRepository posts, OotdPostService service) {
        this.posts = posts;
        this.service = service;
    }

    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Created> create(@AuthenticationPrincipal ClosetOidcUser principal, HttpServletRequest request) {
        long author = user(principal);
        var input = readForm(request);
        if (input.caption() == null || input.photo() == null) {
            throw badRequest();
        }
        return response(HttpStatus.CREATED).body(new Created(Long.toString(service.create(author, input.caption(), input.photo()))));
    }

    @GetMapping(produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Feed> list(@AuthenticationPrincipal ClosetOidcUser principal, HttpServletRequest request) {
        long viewer = user(principal);
        var page = posts.list(viewer, parseCursor(request.getParameterValues("cursor")), PAGE_SIZE + 1);
        boolean more = page.size() > PAGE_SIZE;
        var visible = more ? page.subList(0, PAGE_SIZE) : page;
        String next = more ? encodeCursor(new Cursor(visible.getLast().createdAt(), visible.getLast().id())) : null;
        return response(HttpStatus.OK).body(new Feed(visible.stream().map(PostView::from).toList(), next));
    }

    @GetMapping(path = "/{postId}", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<PostView> detail(@AuthenticationPrincipal ClosetOidcUser principal, @PathVariable String postId) {
        var post = posts.find(user(principal), id(postId))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        return response(HttpStatus.OK).body(PostView.from(post));
    }

    @GetMapping("/{postId}/image")
    public ResponseEntity<byte[]> image(@AuthenticationPrincipal ClosetOidcUser principal, @PathVariable String postId) {
        var image = service.image(user(principal), id(postId));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore().cachePrivate())
                .header("Content-Security-Policy", "sandbox; default-src 'none'")
                .header("X-Content-Type-Options", "nosniff")
                .contentType(image.mediaType()).body(image.bytes());
    }

    @PatchMapping(path = "/{postId}", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<Void> update(@AuthenticationPrincipal ClosetOidcUser principal, @PathVariable String postId,
            HttpServletRequest request) {
        long author = user(principal);
        long id = id(postId);
        var input = readForm(request);
        service.update(author, id, input.caption(), input.photo());
        return response(HttpStatus.NO_CONTENT).build();
    }

    @DeleteMapping("/{postId}")
    public ResponseEntity<Void> delete(@AuthenticationPrincipal ClosetOidcUser principal, @PathVariable String postId) {
        service.delete(user(principal), id(postId));
        return response(HttpStatus.NO_CONTENT).build();
    }

    @PutMapping("/{postId}/like")
    public ResponseEntity<Void> like(@AuthenticationPrincipal ClosetOidcUser principal, @PathVariable String postId) {
        service.like(user(principal), id(postId));
        return response(HttpStatus.NO_CONTENT).build();
    }

    @DeleteMapping("/{postId}/like")
    public ResponseEntity<Void> unlike(@AuthenticationPrincipal ClosetOidcUser principal, @PathVariable String postId) {
        service.unlike(user(principal), id(postId));
        return response(HttpStatus.NO_CONTENT).build();
    }

    @ExceptionHandler({ResponseStatusException.class, DataAccessException.class, TransactionException.class, MultipartException.class})
    ResponseEntity<Void> failure(RuntimeException ex) {
        if (ex instanceof ResponseStatusException status) {
            return ResponseEntity.status(status.getStatusCode()).cacheControl(CacheControl.noStore()).build();
        }
        if (ex instanceof MaxUploadSizeExceededException) {
            return response(HttpStatus.CONTENT_TOO_LARGE).build();
        }
        return response(ex instanceof MultipartException ? HttpStatus.BAD_REQUEST : HttpStatus.SERVICE_UNAVAILABLE).build();
    }

    private static Form readForm(HttpServletRequest request) {
        try {
            var parts = request.getParts();
            if (parts.isEmpty() || parts.size() > 2) {
                throw badRequest();
            }
            String caption = null;
            MultipartFile photo = null;
            for (Part part : parts) {
                if ("caption".equals(part.getName()) && part.getSubmittedFileName() == null && caption == null) {
                    if (part.getSize() > CAPTION_MAX * 4) {
                        throw badRequest();
                    }
                    try (var stream = part.getInputStream()) {
                        caption = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(stream.readAllBytes())).toString();
                    }
                    if (!validText(caption, CAPTION_MAX)) {
                        throw badRequest();
                    }
                } else if ("photo".equals(part.getName()) && part.getSubmittedFileName() != null && photo == null) {
                    var multipart = WebUtils.getNativeRequest(request, MultipartHttpServletRequest.class);
                    photo = multipart == null ? null : multipart.getFile("photo");
                    if (photo == null || photo.isEmpty() || part.getSubmittedFileName().isBlank()) {
                        throw badRequest();
                    }
                } else {
                    throw badRequest();
                }
            }
            return new Form(caption, photo);
        } catch (IllegalStateException ex) {
            throw new ResponseStatusException(HttpStatus.CONTENT_TOO_LARGE);
        } catch (IOException | ServletException ex) {
            throw badRequest();
        }
    }

    static boolean validText(String text, int maxCodePoints) {
        return text.codePointCount(0, text.length()) <= maxCodePoints
                && text.codePoints().noneMatch(cp -> cp == 0 || cp >= 0xD800 && cp <= 0xDFFF)
                && !text.codePoints().allMatch(cp -> cp == 0x0085 || Character.isWhitespace(cp) || Character.isSpaceChar(cp));
    }

    static long user(ClosetOidcUser principal) {
        if (principal == null || principal.userId() <= 0) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
        return principal.userId();
    }

    static long id(String value) {
        if (ID.matcher(value).matches()) {
            try {
                return Long.parseLong(value);
            } catch (NumberFormatException ignored) {
                // Outside the bigint range.
            }
        }
        throw badRequest();
    }

    static Cursor parseCursor(String[] values) {
        if (values == null) {
            return null;
        }
        if (values.length != 1 || values[0].length() > 80) {
            throw badRequest();
        }
        try {
            var fields = new String(Base64.getUrlDecoder().decode(values[0]), StandardCharsets.US_ASCII).split("\\|", -1);
            if (fields.length == 2) {
                var time = Instant.parse(fields[0]);
                var cursor = new Cursor(time, id(fields[1]));
                if (time.getEpochSecond() >= -62135596800L && time.getEpochSecond() < 253402300800L
                        && encodeCursor(cursor).equals(values[0])) {
                    return cursor;
                }
            }
        } catch (IllegalArgumentException | DateTimeParseException ignored) {
            // Invalid cursor encoding or timestamp.
        }
        throw badRequest();
    }

    static String encodeCursor(Cursor cursor) {
        var text = cursor.createdAt() + "|" + cursor.id();
        return Base64.getUrlEncoder().withoutPadding().encodeToString(text.getBytes(StandardCharsets.US_ASCII));
    }

    static ResponseStatusException badRequest() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST);
    }

    static ResponseEntity.BodyBuilder response(HttpStatus status) {
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore());
    }

    private record Form(String caption, MultipartFile photo) { }

    public record Created(String postId) { }

    public record Feed(List<PostView> posts, String nextCursor) { }

    public record PostView(String postId, String authorId, String authorNickName, String caption, String createdAt,
            String updatedAt, String imageUrl, long likeCount, long commentCount, boolean likedByMe) {
        static PostView from(OotdPostRepository.Post post) {
            return new PostView(Long.toString(post.id()), Long.toString(post.authorId()), post.authorNickName(),
                    post.caption(), post.createdAt().toString(), post.updatedAt().toString(), POSTS + "/" + post.id() + "/image",
                    post.likeCount(), post.commentCount(), post.likedByMe());
        }
    }
}
