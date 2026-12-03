package com.clueless.closet.service;

import java.time.LocalDate;
import java.util.UUID;

import com.clueless.closet.repository.CalendarRepository;
import com.clueless.closet.repository.SavedOutfitRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class SavedOutfitService {
    private final CalendarRepository calendar;
    private final SavedOutfitRepository outfits;

    public SavedOutfitService(CalendarRepository calendar, SavedOutfitRepository outfits) {
        this.calendar = calendar;
        this.outfits = outfits;
    }

    @Transactional
    public long copyFromCalendar(long userId, LocalDate date) {
        lockUser(userId);
        long calendarId = outfits.lockActiveDate(userId, date)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        var items = outfits.lockCalendarItems(userId, calendarId);
        if (items.isEmpty() || items.stream().anyMatch(item -> !item.usable())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        return insertUnique(userId, items.stream().map(SavedOutfitRepository.CalendarItem::id).toArray(Long[]::new));
    }

    @Transactional
    public long copyFromRecommendation(long userId, UUID requestId) {
        lockUser(userId);
        boolean today = outfits.lockRecommendationIsToday(userId, requestId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        if (!today) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        var items = outfits.lockSaveableRecommendationItems(userId, requestId);
        if (items.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        return insertUnique(userId, items.toArray(Long[]::new));
    }

    @Transactional
    public void replace(long userId, long savedId, Long[] ids) {
        lockUser(userId);
        if (!calendar.lockSavedOutfit(userId, savedId) || outfits.lockReplacementItems(userId, savedId, ids).size() != ids.length) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        var matches = outfits.matchingOutfitIds(userId, ids);
        if (matches.contains(savedId)) {
            return;
        }
        if (!matches.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        outfits.replaceItems(savedId, ids);
    }

    @Transactional
    public void delete(long userId, long savedId) {
        lockUser(userId);
        if (!outfits.delete(userId, savedId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
    }

    private long insertUnique(long userId, Long[] ids) {
        if (!outfits.matchingOutfitIds(userId, ids).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        return outfits.insert(userId, ids);
    }

    private void lockUser(long userId) {
        // Serialize composition checks and writes for this member.
        if (!calendar.lockUser(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
    }
}
