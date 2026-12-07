package com.clueless.closet.service;

import java.time.LocalDate;

import com.clueless.closet.repository.CalendarRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class CalendarService {
    private final CalendarRepository calendar;

    public CalendarService(CalendarRepository calendar) {
        this.calendar = calendar;
    }

    @Transactional
    public void replaceFromSaved(long userId, LocalDate date, long savedOutfitId) {
        lockUser(userId);
        if (!calendar.lockSavedOutfit(userId, savedOutfitId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        var items = calendar.lockSavedItems(userId, savedOutfitId);
        var mockups = calendar.savedMockups(savedOutfitId);
        if (items.isEmpty() && mockups.isEmpty() || items.stream().anyMatch(item -> !item.usable())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT);
        }
        calendar.replace(userId, date, items.stream().map(CalendarRepository.SavedItem::id).toArray(Long[]::new),
                mockups.toArray(String[]::new));
    }

    @Transactional
    /** ids: 내 옷, mockups: 기본 옷(목업) id (확인된 것). 둘 중 하나는 있어야 함(컨트롤러가 확인). */
    public void replaceFromItems(long userId, LocalDate date, Long[] ids, String[] mockups) {
        lockUser(userId);
        if (calendar.lockDirectItems(userId, date, ids).size() != ids.length) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        calendar.replace(userId, date, ids, mockups);
    }

    @Transactional
    public void delete(long userId, LocalDate date) {
        lockUser(userId);
        if (!calendar.hideActiveDate(userId, date)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
    }

    private void lockUser(long userId) {
        if (!calendar.lockUser(userId)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        }
    }
}
