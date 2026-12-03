package com.clueless.closet.controller;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.List;

import com.clueless.closet.repository.OotdCommentRepository;
import com.clueless.closet.repository.OotdPostRepository.Cursor;
import com.clueless.closet.repository.ProposalCommentRepository;
import com.clueless.closet.service.ClosetOidcUser;
import com.clueless.closet.service.ProposalCommentService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.dao.DataAccessException;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.ObjectReader;
import tools.jackson.databind.json.JsonMapper;

import static com.clueless.closet.controller.OotdPostController.PAGE_SIZE;
import static com.clueless.closet.controller.OotdPostController.badRequest;
import static com.clueless.closet.controller.OotdPostController.encodeCursor;
import static com.clueless.closet.controller.OotdPostController.id;
import static com.clueless.closet.controller.OotdPostController.parseCursor;
import static com.clueless.closet.controller.OotdPostController.response;
import static com.clueless.closet.controller.OotdPostController.user;
import static com.clueless.closet.controller.OotdPostController.validText;

@RestController
public class OotdCommentController {

    private static final String POST_COMMENTS = OotdPostController.POSTS + "/{postId}/comments";
    private static final String PROPOSAL_COMMENTS = "/api/community/proposals/{proposalId}/comments";
    private static final String COMMENT = "/api/community/comments/{commentId}";
    private static final int MAX_BODY = 100;
    private static final int MAX_JSON_BYTES = 64 * 1024;

    private final OotdCommentRepository comments;
    private final ProposalCommentRepository proposalComments;
    private final ProposalCommentService proposalWrites;
    private final ObjectReader json;

    public OotdCommentController(OotdCommentRepository comments, ProposalCommentRepository proposalComments,
            ProposalCommentService proposalWrites, JsonMapper mapper) {
        this.comments = comments;
        this.proposalComments = proposalComments;
        this.proposalWrites = proposalWrites;
        this.json = mapper.reader().with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY,
                DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    }

    @GetMapping(path = POST_COMMENTS, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Page> list(@AuthenticationPrincipal ClosetOidcUser principal, @PathVariable String postId,
            HttpServletRequest request) {
        return page(comments.list(user(principal), id(postId), parseCursor(request.getParameterValues("cursor")), PAGE_SIZE + 1)
                .orElseThrow(OotdCommentController::notFound));
    }

    @GetMapping(path = PROPOSAL_COMMENTS, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Page> listForProposal(@AuthenticationPrincipal ClosetOidcUser principal, @PathVariable String proposalId,
            HttpServletRequest request) {
        return page(proposalComments.list(user(principal), id(proposalId), parseCursor(request.getParameterValues("cursor")), PAGE_SIZE + 1)
                .orElseThrow(OotdCommentController::notFound));
    }

    private static ResponseEntity<Page> page(List<OotdCommentRepository.Comment> page) {
        boolean more = page.size() > PAGE_SIZE;
        var visible = more ? page.subList(0, PAGE_SIZE) : page;
        String next = more ? encodeCursor(new Cursor(visible.getLast().createdAt(), visible.getLast().id())) : null;
        return response(HttpStatus.OK).body(new Page(visible.stream().map(CommentView::from).toList(), next));
    }

    @PostMapping(path = POST_COMMENTS, consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Created> create(@AuthenticationPrincipal ClosetOidcUser principal, @PathVariable String postId,
            HttpServletRequest request) {
        long commentId = comments.insert(user(principal), id(postId), readBody(request))
                .orElseThrow(OotdCommentController::notFound);
        return created(commentId);
    }

    @PostMapping(path = PROPOSAL_COMMENTS, consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Created> createForProposal(@AuthenticationPrincipal ClosetOidcUser principal, @PathVariable String proposalId,
            HttpServletRequest request) {
        return created(proposalWrites.create(user(principal), id(proposalId), readBody(request)));
    }

    private static ResponseEntity<Created> created(long commentId) {
        return response(HttpStatus.CREATED).body(new Created(Long.toString(commentId)));
    }

    @PatchMapping(path = COMMENT, consumes = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Void> update(@AuthenticationPrincipal ClosetOidcUser principal, @PathVariable String commentId,
            HttpServletRequest request) {
        long viewer = user(principal);
        long target = id(commentId);
        String body = readBody(request);
        if (!comments.update(viewer, target, body)) {
            proposalWrites.mutate(viewer, target, body);
        }
        return response(HttpStatus.NO_CONTENT).build();
    }

    @DeleteMapping(COMMENT)
    public ResponseEntity<Void> delete(@AuthenticationPrincipal ClosetOidcUser principal, @PathVariable String commentId) {
        long viewer = user(principal);
        long target = id(commentId);
        if (!comments.delete(viewer, target)) {
            proposalWrites.mutate(viewer, target, null);
        }
        return response(HttpStatus.NO_CONTENT).build();
    }

    @ExceptionHandler({ResponseStatusException.class, DataAccessException.class})
    ResponseEntity<Void> failure(RuntimeException ex) {
        var status = ex instanceof ResponseStatusException r ? r.getStatusCode() : HttpStatus.SERVICE_UNAVAILABLE;
        return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).build();
    }

    private String readBody(HttpServletRequest request) {
        try {
            byte[] bytes = request.getInputStream().readNBytes(MAX_JSON_BYTES + 1);
            if (bytes.length <= MAX_JSON_BYTES) {
                var input = json.readTree(StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString());
                if (input.isObject() && input.size() == 1 && input.path("body").isString()) {
                    String body = input.get("body").stringValue();
                    if (validText(body, MAX_BODY)) {
                        return body;
                    }
                }
            }
        } catch (JacksonException | IOException ex) {
            throw badRequest();
        }
        throw badRequest();
    }

    private static ResponseStatusException notFound() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND);
    }

    public record Created(String commentId) { }

    public record Page(List<CommentView> comments, String nextCursor) { }

    public record CommentView(String commentId, String authorId, String authorNickName, String body, String createdAt,
            String updatedAt, boolean canEdit, boolean canDelete) {
        static CommentView from(OotdCommentRepository.Comment comment) {
            return new CommentView(Long.toString(comment.id()), Long.toString(comment.authorId()), comment.authorNickName(),
                    comment.body(), comment.createdAt().toString(), comment.updatedAt().toString(), comment.canEdit(), comment.canDelete());
        }
    }
}
