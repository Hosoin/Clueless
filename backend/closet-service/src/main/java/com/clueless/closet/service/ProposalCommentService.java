package com.clueless.closet.service;

import com.clueless.closet.repository.ProposalCommentRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ProposalCommentService {
    private final ProposalCommentRepository comments;

    public ProposalCommentService(ProposalCommentRepository comments) {
        this.comments = comments;
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public long create(long viewer, long proposalId, String body) {
        long request = lockTarget(viewer, proposalId);
        return comments.insert(viewer, proposalId, request, body).orElseThrow(ProposalCommentService::closed);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void mutate(long viewer, long commentId, String body) {
        long proposal = comments.ownTarget(viewer, commentId).orElseThrow(ProposalCommentService::notFound);
        long request = lockTarget(viewer, proposal);
        if (!comments.lockOwnComment(viewer, proposal, commentId)) {
            throw notFound();
        }
        if (!comments.mutate(viewer, proposal, request, commentId, body)) {
            throw closed();
        }
    }

    private long lockTarget(long viewer, long proposalId) {
        long request = comments.lockRequest(proposalId).orElseThrow(ProposalCommentService::notFound);
        if (!comments.lockVisible(viewer, proposalId, request)) {
            throw notFound();
        }
        return request;
    }

    private static ResponseStatusException notFound() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND);
    }

    private static ResponseStatusException closed() {
        return new ResponseStatusException(HttpStatus.CONFLICT);
    }
}
