package com.clueless.recommendation.controller;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

import com.clueless.recommendation.service.ClosetBridge;
import com.clueless.recommendation.service.RecommendationService.Item;
import com.clueless.recommendation.service.TodayService;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.test.json.JsonCompareMode;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.server.ResponseStatusException;

class TodayControllerTest {
    private final ClosetBridge closet = mock(ClosetBridge.class);
    private final TodayService today = mock(TodayService.class);
    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new TodayController(closet, today))
            .setControllerAdvice(new OutfitErrors()).build();

    @Test
    void returnsTodaysRecommendationsInTheShapeTheFrontendAskedFor() throws Exception {
        var id = UUID.fromString("ab398179-84d1-484f-afc3-58da0d34e519");
        when(closet.requireUser(any())).thenReturn(42L);
        when(today.today(42L)).thenReturn(new TodayService.Today(5, 4, List.of(new TodayService.Rec(id,
                OffsetDateTime.parse("2026-12-03T13:28:09+09:00"), null, false, List.of(),
                List.of(new Item("42", "흰 셔츠", "상의", "셔츠", "화이트", "#FFFFFF", "/api/closet/preview?id=42", false))))));

        mvc.perform(get("/api/outfits/today")).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(content().json("""
                        {"limit":5,"remaining":4,"recommendations":[{"requestId":"ab398179-84d1-484f-afc3-58da0d34e519",
                          "recommendedAt":"2026-12-03T13:28:09+09:00","style":null,"selected":false,"reasons":[],
                          "items":[{"id":"42","name":"흰 셔츠","category":"상의","sub_category":"셔츠","color":"화이트",
                            "color_hex":"#FFFFFF","preview_url":"/api/closet/preview?id=42","mock":false}]}]}
                        """, JsonCompareMode.STRICT));
    }

    @Test
    void needsALoginAndNeverReadsRecommendationsWithoutOne() throws Exception {
        when(closet.requireUser(any())).thenThrow(new ResponseStatusException(HttpStatus.UNAUTHORIZED));
        mvc.perform(get("/api/outfits/today")).andExpect(status().isUnauthorized())
                .andExpect(content().json("{\"code\":\"AUTH_REQUIRED\"}"));
        verifyNoInteractions(today);
    }
}
