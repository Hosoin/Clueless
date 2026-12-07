package com.clueless.closet.service;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;

import com.clueless.closet.notification.NotificationEvent;
import com.clueless.closet.notification.NotificationPublisher;
import com.clueless.closet.repository.OutfitRequestRepository;
import com.clueless.closet.repository.OutfitRequestRepository.ItemRow;
import com.clueless.closet.repository.OutfitRequestRepository.ProposalRow;
import com.clueless.closet.repository.OutfitRequestRepository.RequestRow;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class OutfitRequestService {
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");

    private final OutfitRequestRepository requests;
    private final ClosetPreviewBlobClient blobs;
    private final NotificationPublisher notifications;

    public OutfitRequestService(OutfitRequestRepository requests, ClosetPreviewBlobClient blobs) {
        this(requests, blobs, NotificationPublisher.disabled());
    }

    @Autowired
    public OutfitRequestService(OutfitRequestRepository requests, ClosetPreviewBlobClient blobs,
            NotificationPublisher notifications) {
        this.requests = requests;
        this.blobs = blobs;
        this.notifications = notifications;
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public long create(long actor, String title, LocalDate targetDate, String occasion, String note,
            List<Long> recipients, List<Long> items) {
        if (recipients.contains(actor) || targetDate == null || targetDate.isBefore(LocalDate.now(SEOUL))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        if (!requests.lockFriends(actor, recipients) || !requests.lockItems(actor, items)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        // Recheck after lock waits in case the KST day changed.
        if (targetDate.isBefore(LocalDate.now(SEOUL))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        long requestId = requests.insert(actor, title, targetDate, occasion, note, recipients, items);
        var event = NotificationEvent.outfitRequestReceived(requestId);
        recipients.forEach(recipient -> notifications.afterCommit(recipient, event));
        return requestId;
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void patch(long actor, long id, Patch patch) {
        var current = requests.lockOwnedRequest(actor, id).orElseThrow(OutfitRequestService::notFound);
        requireOpen(current.targetDate());
        requireNewDate(patch.targetDate());
        boolean dateChanged = patch.targetDate() != null && !patch.targetDate().equals(current.targetDate());
        boolean itemsChanged = patch.items() != null && !patch.items().equals(requests.candidateIds(id));
        if (dateChanged || itemsChanged) {
            requests.lockProposals(id);
            requireOpen(current.targetDate());
            // READ COMMITTED must take a fresh snapshot after waiting on existing proposal rows.
            if (requests.hasSubmission(id)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT);
            }
        }
        if (patch.items() != null && !requests.lockItems(actor, patch.items())) {
            requireOpen(current.targetDate());
            throw notFound();
        }
        if (dateChanged && patch.items() == null) {
            // A date extension must hold candidate locks through commit, even if it crosses KST midnight.
            requests.lockExistingCandidateItems(id);
        }
        requireOpen(current.targetDate());
        requireNewDate(patch.targetDate());
        if (itemsChanged) {
            requests.replaceCandidates(id, patch.items());
            requireOpen(current.targetDate());
            requireNewDate(patch.targetDate());
        }
        if (!requests.patch(id, patch.title(), patch.targetDate(), patch.setOccasion(), patch.occasion(), patch.setNote(), patch.note())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void cancel(long actor, long id) {
        var current = requests.lockOwnedRequest(actor, id).orElseThrow(OutfitRequestService::notFound);
        requireOpen(current.targetDate());
        if (!requests.cancel(id)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void submit(long actor, long id, long proposalId, List<Long> items, String comment) {
        var request = requests.lockSubmissionRequest(id, proposalId, actor).orElseThrow(OutfitRequestService::notFound);
        var proposal = requests.lockProposal(id, proposalId).filter(row -> row.recipient() == actor)
                .orElseThrow(OutfitRequestService::notFound);
        if (!requests.lockFriends(request.owner(), List.of(actor))) {
            throw notFound();
        }
        requireOpen(request.targetDate());
        boolean changed = !proposal.submitted() || !items.equals(requests.proposalItemIds(id, proposalId));
        if (proposal.selected() && changed) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        if (!requests.lockSubmissionItems(id, items)) {
            requireOpen(request.targetDate());
            throw notFound();
        }
        if (changed) {
            requests.replaceProposalItems(id, proposalId, actor, items);
        }
        if (!proposal.submitted() && comment != null) {
            requests.insertInitialComment(id, proposalId, actor, comment);
        }
        if (!requests.markSubmitted(id, proposalId, actor)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        if (!proposal.submitted()) {
            notifications.afterCommit(request.owner(), NotificationEvent.proposalSubmitted(id, proposalId));
        }
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void select(long actor, long id, long proposalId) {
        var request = requests.lockOwnedRequest(actor, id).orElseThrow(OutfitRequestService::notFound);
        requests.lockProposals(id);
        var proposal = requests.lockProposal(id, proposalId).filter(row -> row.submitted() && row.recipient() != actor)
                .orElseThrow(OutfitRequestService::notFound);
        if (!requests.lockFriends(actor, List.of(proposal.recipient())) || requests.lockVisibleProposalItems(id, proposalId).isEmpty()) {
            throw notFound();
        }
        requireOpen(request.targetDate());
        requests.clearOtherSelection(id, proposalId);
        if (!requests.markSelected(id, proposalId, actor)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        if (!proposal.selected()) {
            notifications.afterCommit(proposal.recipient(), NotificationEvent.proposalSelected(id, proposalId));
        }
    }

    private static void requireOpen(LocalDate targetDate) {
        Instant end = deadline(targetDate);
        if (end == null || !Instant.now().isBefore(end)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
    }

    private static void requireNewDate(LocalDate targetDate) {
        if (targetDate != null && targetDate.isBefore(LocalDate.now(SEOUL))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
    }

    public List<RequestRow> list(long viewer, boolean sent) {
        return requests.list(viewer, sent);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Detail detail(long viewer, long id) {
        var request = requests.find(viewer, id).orElseThrow(OutfitRequestService::notFound);
        return new Detail(request, requests.items(id), requests.proposals(id));
    }

    public ClosetPreviewBlobClient.PreviewImage image(long viewer, long id, long itemId) {
        var image = requests.image(viewer, id, itemId).orElseThrow(OutfitRequestService::notFound);
        if (!ClosetPreviewBlobClient.isOwnedPreviewKey(image.owner(), image.imageKey())) {
            throw notFound();
        }
        return blobs.readPreview(image.owner(), image.imageKey()).orElseThrow(OutfitRequestService::notFound);
    }

    public static Instant deadline(LocalDate targetDate) {
        return targetDate == null ? null : targetDate.plusDays(1).atStartOfDay(SEOUL).toInstant();
    }

    private static ResponseStatusException notFound() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND);
    }

    public record Patch(String title, LocalDate targetDate, boolean setOccasion, String occasion,
            boolean setNote, String note, List<Long> items) { }
    public record Detail(RequestRow request, List<ItemRow> items, List<ProposalRow> proposals) { }
}
