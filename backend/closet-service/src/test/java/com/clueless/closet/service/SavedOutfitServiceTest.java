package com.clueless.closet.service;

import static org.assertj.core.api.Assertions.assertThatExceptionOfType;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.*;

import java.time.LocalDate;
import java.util.Optional;

import com.clueless.closet.mapper.SavedOutfitMockups;
import com.clueless.closet.repository.CalendarRepository;
import com.clueless.closet.repository.SavedOutfitRepository;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

/** 캘린더 → 저장 코디: 기본 옷 목록(Blob)은 회원 잠금을 잡기 전에 읽는다. */
class SavedOutfitServiceTest {

    private final CalendarRepository calendar = mock(CalendarRepository.class);
    private final SavedOutfitRepository outfits = mock(SavedOutfitRepository.class);
    private final MockupCatalog catalog = mock(MockupCatalog.class);
    private final SavedOutfitService service = new SavedOutfitService(calendar, outfits, mock(SavedOutfitMockups.class), catalog);

    @Test
    void mockupListIsReadBeforeTheMemberLock() {
        when(calendar.lockUser(7)).thenReturn(true);
        when(outfits.lockActiveDate(anyLong(), org.mockito.ArgumentMatchers.any())).thenReturn(Optional.empty());

        assertThatExceptionOfType(ResponseStatusException.class).isThrownBy(() -> service.copyFromCalendar(7, LocalDate.of(2024, 2, 29)));

        var order = inOrder(catalog, calendar);
        order.verify(catalog).warm();
        order.verify(calendar).lockUser(7);
    }
}
