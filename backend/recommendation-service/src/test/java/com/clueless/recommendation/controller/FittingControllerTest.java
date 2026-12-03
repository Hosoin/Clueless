package com.clueless.recommendation.controller;

import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.UUID;

import com.clueless.recommendation.service.ClosetBridge;
import com.clueless.recommendation.service.FittingService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import tools.jackson.databind.json.JsonMapper;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class FittingControllerTest {
    private static final UUID JOB = UUID.fromString("123e4567-e89b-42d3-a456-426614174000");
    private final ClosetBridge closet = mock(ClosetBridge.class);
    private final FittingService fittings = mock(FittingService.class);
    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new FittingController(closet, fittings, new JsonMapper()))
            .setControllerAdvice(new OutfitErrors()).build();

    {
        when(closet.requireUser(any())).thenReturn(42L);
        when(closet.requireSessionUser(any())).thenReturn(42L);
    }

    @Test
    void acceptsOwnAndDefaultClothesAndAnswers202OrCached200() throws Exception {
        var pending = new FittingService.Status(JOB.toString(), "PENDING", null, null, null, 3000, OffsetDateTime.now(), null);
        when(fittings.request(eq(42L), any(), any())).thenReturn(pending);
        mvc.perform(post("/api/outfits/fitting").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"items\":[{\"id\":\"42\",\"slot\":\"top\",\"role\":\"겉\"},{\"id\":\"mock:bottom/denim_black\"}],\"avatar\":\"male\"}"))
                .andExpect(status().isAccepted()).andExpect(jsonPath("$.status").value("PENDING")).andExpect(jsonPath("$.pollAfterMs").value(3000));
        var expected = new LinkedHashMap<String, FittingService.Spec>();
        expected.put("42", new FittingService.Spec("top", "겉"));
        expected.put("mock:bottom/denim_black", new FittingService.Spec(null, null));
        verify(fittings).request(42L, expected, "male");

        var done = new FittingService.Status(JOB.toString(), "DONE", "/api/outfits/fitting/" + JOB + "/image", null, null, null, null, null);
        when(fittings.request(eq(42L), any(), isNull())).thenReturn(done);
        mvc.perform(post("/api/outfits/fitting").contentType(MediaType.APPLICATION_JSON).content("{\"items\":[{\"id\":7}]}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.imageUrl").value("/api/outfits/fitting/" + JOB + "/image"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "{\"items\":[]}", "{\"items\":[{\"id\":\"0\"}]}", "{\"items\":[{\"id\":\"mock:shoes/sneaker_black\"}]}",
            "{\"items\":[{\"id\":\"1\"},{\"id\":\"1\"}]}", "{\"items\":[{\"id\":\"1\",\"slot\":\"hat\"}]}", "{\"items\":[{\"id\":\"1\"}],\"avatar\":\"kid\"}",
            "{\"items\":[{\"id\":\"1\"}],\"x\":1}", "{\"items\":[{\"id\":\"1\",\"color\":\"red\"}]}", "{\"items\":[{\"id\":\"1\",\"role\":\"안\"}]}", "{\"items\":[{\"id\":\"1\",\"role\":1}]}",
            "{\"items\":[{\"id\":1},{\"id\":2},{\"id\":3},{\"id\":4},{\"id\":5},{\"id\":6}]}"})
    void rejectsInvalidBodiesBeforeService(String body) throws Exception {
        mvc.perform(post("/api/outfits/fitting").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        verifyNoInteractions(fittings);
    }

    @Test
    void statusAndImage() throws Exception {
        when(fittings.status(42L, JOB)).thenReturn(new FittingService.Status(JOB.toString(), "FAILED", null, "BUSY", null, null, null, null));
        mvc.perform(get("/api/outfits/fitting/" + JOB)).andExpect(status().isOk()).andExpect(jsonPath("$.errorCode").value("BUSY"));
        when(fittings.image(42L, JOB)).thenReturn(new byte[] {1, 2});
        mvc.perform(get("/api/outfits/fitting/" + JOB + "/image")).andExpect(status().isOk())
                .andExpect(content().contentType("image/webp")).andExpect(header().string("Cache-Control", "no-store"));
        mvc.perform(get("/api/outfits/fitting/not-a-uuid")).andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("FITTING_NOT_FOUND"));
    }

    @Test
    void readsUseTheSessionOnlySoImgTagsAndPlainFetchWork() throws Exception {
        when(fittings.status(42L, JOB)).thenReturn(new FittingService.Status(JOB.toString(), "DONE", "/x", null, null, null, null, null));
        when(fittings.image(42L, JOB)).thenReturn(new byte[] {1});
        mvc.perform(get("/api/outfits/fitting/" + JOB)).andExpect(status().isOk());
        mvc.perform(get("/api/outfits/fitting/" + JOB + "/image")).andExpect(status().isOk());
        verify(closet, times(2)).requireSessionUser(any()); // GET 두 곳은 세션만
        verify(closet, never()).requireUser(any());          // CSRF 확인(requireUser)은 요청(POST)에만
    }
}
