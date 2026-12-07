package com.clueless.closet.service;

import java.time.LocalDate;
import java.util.UUID;

import com.clueless.closet.mapper.SavedOutfitMockups;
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
    private final SavedOutfitMockups mockups;

    public SavedOutfitService(CalendarRepository calendar, SavedOutfitRepository outfits, SavedOutfitMockups mockups) {
        this.calendar = calendar;
        this.outfits = outfits;
        this.mockups = mockups;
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
        return insertUnique(userId, items.stream().map(SavedOutfitRepository.CalendarItem::id).toArray(Long[]::new), "[]");
    }

    @Transactional
    public long copyFromRecommendation(long userId, UUID requestId) {
        lockUser(userId);
        var recommendation = outfits.lockRecommendation(userId, requestId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        if (!recommendation.today()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        var items = outfits.lockSaveableRecommendationItems(userId, requestId);
        if (items.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        return insertUnique(userId, items.toArray(Long[]::new),
                mockups.snapshot(recommendation.historyDetails(), recommendation.mockups()));
    }

    @Transactional
    public void replace(long userId, long savedId, Long[] ids) {
        lockUser(userId);
        var savedMockups = outfits.lockSavedMockups(userId, savedId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        if (outfits.lockReplacementItems(userId, savedId, ids).size() != ids.length) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        var matches = outfits.matchingOutfitIds(userId, ids, savedMockups);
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

    private long insertUnique(long userId, Long[] ids, String mockups) {
        if (!outfits.matchingOutfitIds(userId, ids, mockups).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        return outfits.insert(userId, ids, mockups);
    }

    private void lockUser(long userId) {
        // Serialize composition checks and writes for this member.
        if (!calendar.lockUser(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
    }
}
