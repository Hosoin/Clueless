package com.clueless.closet.service;

import java.time.LocalDate;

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
        var mockups = outfits.calendarMockups(calendarId);
        if (items.isEmpty() && mockups.isEmpty() || items.stream().anyMatch(item -> !item.usable())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        return outfits.insert(userId, items.stream().map(SavedOutfitRepository.CalendarItem::id).toArray(Long[]::new),
                mockups.toArray(String[]::new));
    }

    /**
     * 추천 코디를 새 저장 코디로 (#191): 그 추천의 내 옷 + 기본 옷(목업)을 그대로. 캘린더·선택 상태·추천 횟수는 안 바꾼다.
     * 본인 추천이 아니면 404, 확정이 아닌 옷이 섞였거나 아무것도 없으면 409 (지운 옷은 그대로 저장, 사진만 안 나감).
     */
    @Transactional
    public long copyFromRecommendation(long userId, java.util.UUID requestId) {
        lockUser(userId);
        if (!outfits.lockRecommendation(userId, requestId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        var items = outfits.lockRecommendationItems(userId, requestId);
        var mockups = outfits.recommendationMockups(requestId);
        if (items.isEmpty() && mockups.isEmpty() || items.stream().anyMatch(item -> !item.usable())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        return outfits.insert(userId, items.stream().map(SavedOutfitRepository.CalendarItem::id).toArray(Long[]::new),
                mockups.toArray(String[]::new));
    }

    @Transactional
    public void replace(long userId, long savedId, Long[] ids, String[] mockups) {
        lockUser(userId);
        if (!calendar.lockSavedOutfit(userId, savedId) || outfits.lockReplacementItems(userId, savedId, ids).size() != ids.length) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        outfits.replaceItems(savedId, ids, mockups);
    }

    @Transactional
    public void delete(long userId, long savedId) {
        lockUser(userId);
        if (!outfits.delete(userId, savedId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
    }

    private void lockUser(long userId) {
        if (!calendar.lockUser(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
    }
}
