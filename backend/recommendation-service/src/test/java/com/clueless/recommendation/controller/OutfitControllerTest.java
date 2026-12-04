package com.clueless.recommendation.controller;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;

import com.clueless.recommendation.service.ClosetBridge;
import com.clueless.recommendation.service.RecommendationService;
import com.clueless.recommendation.service.RecommendationService.Result;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class OutfitControllerTest {
    private static final UUID REQUEST_ID = UUID.fromString("ab398179-84d1-484f-afc3-58da0d34e519");
    private final ClosetBridge closet = mock(ClosetBridge.class);
    private final RecommendationService recommendations = mock(RecommendationService.class);
    private final JsonMapper json = new JsonMapper();
    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new OutfitController(closet, recommendations, json))
            .setControllerAdvice(new OutfitErrors()).build();

    @Test
    void returnsPrivateFeResponseAndForwardsForecastUsingRequestedGrid() throws Exception {
        var forecast = json.readTree("{\"forecasts\":[]}");
        when(closet.requireUser(any())).thenReturn(42L);
        when(closet.forecast(60, 127)).thenReturn(forecast);
        when(recommendations.recommend(eq(42L), isNull(), any())).thenAnswer(call -> {
            Supplier<JsonNode> fetch = call.getArgument(2);
            assertThat(fetch.get()).isEqualTo(forecast);
            return new Result(REQUEST_ID, List.of(), List.of("근거"), 4, "원피스", Map.of(), "v1");
        });
        mvc.perform(post("/api/outfits/recommend").contentType(MediaType.APPLICATION_JSON)
                .content("{\"location\":{\"nx\":60,\"ny\":127},\"style\":null}"))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.requestId").value(REQUEST_ID.toString()))
                .andExpect(jsonPath("$.reasons[0]").value("근거"))
                .andExpect(jsonPath("$.remaining").value(4));
    }

    @ParameterizedTest
    @ValueSource(strings = {"{\"location\":{\"nx\":\"60\",\"ny\":127}}", "{\"location\":{\"nx\":60,\"ny\":254}}",
            "{\"location\":{\"nx\":60,\"nx\":59,\"ny\":127}}", "{\"location\":{\"nx\":60,\"ny\":127},\"style\":\"unknown\"}"})
    void rejectsInvalidLocationOrStyleBeforeService(String body) throws Exception {
        when(closet.requireUser(any())).thenReturn(42L);
        mvc.perform(post("/api/outfits/recommend").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        verifyNoInteractions(recommendations);
    }

    @Test
    void todayUsesAuthenticatedUserAndReturnsTheHistoryContract() throws Exception {
        when(closet.requireSessionUser(any())).thenReturn(42L);
        var item = new RecommendationService.Item("42", "니트", "상의", "니트", "블랙", null, null, false);
        var entry = new RecommendationService.HistoryEntry(REQUEST_ID, "2026-12-03T09:30:00+09:00", null, true,
                List.of(), List.of(item));
        when(recommendations.today(42L)).thenReturn(new RecommendationService.Today(5, 4, List.of(entry)));
        mvc.perform(get("/api/outfits/today").param("userId", "123"))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(content().json("""
                        {"limit":5,"remaining":4,"recommendations":[{
                            "requestId":"ab398179-84d1-484f-afc3-58da0d34e519","recommendedAt":"2026-12-03T09:30:00+09:00",
                            "style":null,"selected":true,"reasons":[],"items":[{"id":"42","name":"니트","category":"상의",
                            "sub_category":"니트","color":"블랙","color_hex":null,"preview_url":null,"mock":false}]}]}""",
                        org.springframework.test.json.JsonCompareMode.STRICT));
        verify(recommendations).today(42L);
        verifyNoMoreInteractions(recommendations);
    }

    @Test
    void unauthorizedTodayRequestDoesNotReadHistory() throws Exception {
        when(closet.requireSessionUser(any())).thenThrow(new ResponseStatusException(HttpStatus.UNAUTHORIZED));
        mvc.perform(get("/api/outfits/today")).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"));
        verifyNoInteractions(recommendations);
    }

    @Test
    void selectionUsesAuthenticatedUserAndRejectsShortUuid() throws Exception {
        when(closet.requireUser(any())).thenReturn(42L);
        mvc.perform(put("/api/outfits/" + REQUEST_ID + "/selection"))
                .andExpect(status().isNoContent()).andExpect(header().string("Cache-Control", "no-store"));
        mvc.perform(put("/api/outfits/1-2-3-4-5/selection")).andExpect(status().isBadRequest());
        verify(recommendations).select(42L, REQUEST_ID);
        verifyNoMoreInteractions(recommendations);
    }

    @Test
    void failedSelectionWritesReturnOnlyTheDatabaseErrorCode() throws Exception {
        when(closet.requireUser(any())).thenReturn(42L);
        doThrow(new DataIntegrityViolationException("internal details")).when(recommendations).select(42L, REQUEST_ID);
        mvc.perform(put("/api/outfits/" + REQUEST_ID + "/selection"))
                .andExpect(status().isServiceUnavailable()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.code").value("DB_UNAVAILABLE"));
    }

    @Test
    void authFailurePreventsSelection() throws Exception {
        when(closet.requireUser(any())).thenThrow(new ResponseStatusException(HttpStatus.FORBIDDEN));
        mvc.perform(put("/api/outfits/" + REQUEST_ID + "/selection")).andExpect(status().isForbidden());
        verifyNoInteractions(recommendations);
    }
}
