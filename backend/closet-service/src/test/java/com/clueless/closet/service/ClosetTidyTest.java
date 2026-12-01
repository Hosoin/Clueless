package com.clueless.closet.service;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicReference;

import com.clueless.closet.repository.ClosetItemRepository;
import com.clueless.closet.repository.ClosetItemRepository.DraftValues;
import com.clueless.closet.repository.ClosetItemRepository.EditField;
import com.clueless.closet.repository.ClosetItemRepository.TidyJob;
import com.clueless.closet.service.ClosetPreviewBlobClient.PreviewImage;
import com.clueless.closet.service.impl.ClosetItemServiceImpl;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;
import static org.mockito.Mockito.*;

/** 확정 때 사진 복사 + AI 정리 사진 비동기 작업 (DB 쿼리 자체는 ClosetDraftPostgresTest). */
class ClosetTidyTest {

    private static final long USER = 7L;
    private static final long ITEM = 42L;
    private static final String DRAFT = "closet-drafts/12345678abcd40128000567890abcdef.webp";
    private static final String KEPT = "items/7/42.webp";
    private static final JsonMapper JSON = new JsonMapper();
    private static final TidyJob JOB = new TidyJob(ITEM, USER, KEPT, "상의", "니트", "블랙", "긴팔", "무지");

    private final ClosetItemRepository items = mock(ClosetItemRepository.class);
    private final ClosetPreviewBlobClient blobs = mock(ClosetPreviewBlobClient.class);
    private final GarmentTidyClient ml = mock(GarmentTidyClient.class);
    private final ClosetTidyWorker worker = new ClosetTidyWorker(items, blobs, ml);

    @Test
    void confirmCopiesTheExpiringDraftCropAndQueuesTidy() throws Exception {
        when(items.lockDraft(USER, ITEM)).thenReturn(Optional.of(new DraftValues("상의", "블랙", DRAFT)));
        when(blobs.isDraftKey(DRAFT)).thenReturn(true);
        when(blobs.promoteDraft(USER, ITEM, DRAFT)).thenReturn(Optional.of(KEPT));
        when(items.edit(eq(USER), eq(ITEM), eq(true), any())).thenReturn(true);

        new ClosetItemServiceImpl(items, blobs).confirm(USER, ITEM, JSON.readTree("{}"));

        verify(items).edit(USER, ITEM, true, Map.of(EditField.IMAGE_BLOB, KEPT, EditField.TIDY_STATUS, "PENDING"));
    }

    @Test
    void confirmWithoutAPhotoOrAfterTheDraftExpiredQueuesNothing() throws Exception {
        when(items.edit(eq(USER), eq(ITEM), eq(true), any())).thenReturn(true);
        var service = new ClosetItemServiceImpl(items, blobs);

        when(items.lockDraft(USER, ITEM)).thenReturn(Optional.of(new DraftValues("상의", "블랙", null)));
        service.confirm(USER, ITEM, JSON.readTree("{}"));
        verify(items).edit(USER, ITEM, true, Map.of());

        when(items.lockDraft(USER, ITEM)).thenReturn(Optional.of(new DraftValues("상의", "블랙", DRAFT)));
        when(blobs.isDraftKey(DRAFT)).thenReturn(true);
        when(blobs.promoteDraft(USER, ITEM, DRAFT)).thenReturn(Optional.empty());
        service.confirm(USER, ITEM, JSON.readTree("{}"));
        var edits = new java.util.EnumMap<EditField, Object>(EditField.class);
        edits.put(EditField.IMAGE_BLOB, null);
        verify(items).edit(USER, ITEM, true, edits);
    }

    @Test
    void storageFailureFailsTheConfirmBeforeTheRowChanges() {
        when(items.lockDraft(USER, ITEM)).thenReturn(Optional.of(new DraftValues("상의", "블랙", DRAFT)));
        when(blobs.isDraftKey(DRAFT)).thenReturn(true);
        when(blobs.promoteDraft(USER, ITEM, DRAFT)).thenThrow(new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE));

        assertThatExceptionOfType(ResponseStatusException.class)
                .isThrownBy(() -> new ClosetItemServiceImpl(items, blobs).confirm(USER, ITEM, JSON.readTree("{}")))
                .satisfies(ex -> assertThat(ex.getStatusCode().value()).isEqualTo(503));
        verify(items, never()).edit(anyLong(), anyLong(), anyBoolean(), any());
    }

    @Test
    void realBlobClientRecognisesOnlyMlDraftKeys() {
        var client = new ClosetPreviewBlobClient("", "", "", null);
        assertThat(client.isDraftKey(DRAFT)).isTrue();
        assertThat(client.isDraftKey(KEPT)).isFalse();
        assertThat(client.isDraftKey(null)).isFalse();
        assertThatExceptionOfType(ResponseStatusException.class).isThrownBy(() -> client.promoteDraft(USER, ITEM, DRAFT));
    }

    @Test
    void passedTidyIsStoredUnderTheOwnerAndBecomesDone() {
        when(blobs.readPreview(USER, KEPT)).thenReturn(Optional.of(new PreviewImage(MediaType.valueOf("image/webp"), new byte[] {1})));
        byte[] display = {2};
        byte[] avatar = {3};
        when(ml.tidy(any(), eq("webp"), any())).thenReturn(new GarmentTidyClient.Result(HttpStatus.OK, display, avatar, true));

        worker.process(JOB);

        verify(ml).tidy(new byte[] {1}, "webp",
                Map.of("category", "상의", "subcategory", "니트", "color", "블랙", "sleeve", "긴팔", "print", "무지"));
        verify(blobs).upload("items/7/tidy/42.webp", display, "image/webp");
        verify(blobs).upload("items/7/avatar/42.png", avatar, "image/png");
        verify(items).finishTidy(ITEM, true, "items/7/tidy/42.webp", "items/7/avatar/42.png");
    }

    @Test
    void failedQualityKeepsTheCropAndBusyMlRetriesWithoutUsingAnAttempt() {
        when(blobs.readPreview(USER, KEPT)).thenReturn(Optional.of(new PreviewImage(MediaType.valueOf("image/webp"), new byte[] {1})));

        when(ml.tidy(any(), any(), any())).thenReturn(new GarmentTidyClient.Result(HttpStatus.OK, new byte[] {2}, new byte[] {3}, false));
        worker.process(JOB);
        verify(items).finishTidy(ITEM, false, null, null);

        when(ml.tidy(any(), any(), any())).thenReturn(new GarmentTidyClient.Result(HttpStatus.TOO_MANY_REQUESTS, null, null, false));
        worker.process(JOB);
        verify(items).retryTidy(ITEM, true);

        when(ml.tidy(any(), any(), any())).thenReturn(new GarmentTidyClient.Result(HttpStatus.BAD_GATEWAY, null, null, false));
        worker.process(JOB);
        verify(items).retryTidy(ITEM, false);
        verify(blobs, never()).upload(any(), any(), any());
    }

    @Test
    void missingCropFailsAndTickSurvivesDatabaseErrors() {
        when(blobs.readPreview(USER, KEPT)).thenReturn(Optional.empty());
        worker.process(JOB);
        verify(items).finishTidy(ITEM, false, null, null);
        verifyNoInteractions(ml);

        when(items.claimTidy(anyInt(), anyInt())).thenThrow(new org.springframework.dao.QueryTimeoutException("down"));
        worker.tick(); // 다음 주기에 다시 (예외가 스케줄러로 새지 않음)
        verify(items).failExhaustedTidy(ClosetTidyWorker.MAX_ATTEMPTS, ClosetTidyWorker.STALE_SECONDS);
    }

    @Test
    void tidyClientSendsKoreanFieldsWithTheServerKeyAndDecodesBothImages() throws Exception {
        var received = new AtomicReference<String>();
        var reply = new AtomicReference<>(new Object[] {200, """
                {"image_webp_base64":"%s","avatar_png_base64":"%s","passed":true,"similarity":0.9}
                """.formatted(Base64.getEncoder().encodeToString(new byte[] {9}), Base64.getEncoder().encodeToString(new byte[] {8}))});
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/ml/v1/garments/tidy", exchange -> {
            try (exchange) {
                received.set(exchange.getRequestHeaders().getFirst("x-api-key") + "|"
                        + new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
                var bytes = ((String) reply.get()[1]).getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders((int) reply.get()[0], bytes.length);
                exchange.getResponseBody().write(bytes);
            } catch (IOException ex) {
                throw new IllegalStateException(ex);
            }
        });
        server.start();
        String base = "http://127.0.0.1:" + server.getAddress().getPort() + "/ml";
        try (var client = new GarmentTidyClient(base, "server-key", JSON, Duration.ofSeconds(5), false)) {
            var fields = new java.util.HashMap<String, String>(Map.of("category", "덧입기", "color", "카키"));
            fields.put("sleeve", null);
            var result = client.tidy(new byte[] {1, 2}, "webp", fields);
            assertThat(result.status()).isEqualTo(HttpStatus.OK);
            assertThat(result.display()).containsExactly(9);
            assertThat(result.avatar()).containsExactly(8);
            assertThat(result.passed()).isTrue();
            assertThat(received.get()).startsWith("server-key|").contains("name=\"category\"", "덧입기", "카키",
                    "name=\"image\"; filename=\"image.webp\"").doesNotContain("name=\"sleeve\"");

            reply.set(new Object[] {429, "{\"detail\":\"busy\"}"});
            assertThat(client.tidy(new byte[] {1}, "webp", Map.of("category", "상의")).status()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
            reply.set(new Object[] {200, "{\"passed\":true}"});
            assertThat(client.tidy(new byte[] {1}, "webp", Map.of("category", "상의")).status()).isEqualTo(HttpStatus.BAD_GATEWAY);
        } finally {
            server.stop(0);
        }
        try (var unconfigured = new GarmentTidyClient("", "", JSON, Duration.ofSeconds(1), false)) {
            assertThat(unconfigured.tidy(new byte[] {1}, "webp", Map.of()).status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        }
    }

    @Test
    void draftUsesTheMlColorSwatchBeforeMatchingColorNames() throws Exception {
        var analysis = (ObjectNode) JSON.readTree("""
                {"retake":false,"category":{"name":"상의"},"crop_blob":"%s",
                 "color_name":{"name":"네이비","hex":"#1e2a44"},"colors":[{"name":"블랙","rgb":[0,0,0]}]}
                """.formatted(DRAFT));
        try (var analyzer = mock(GarmentAnalysisClient.class)) {
            when(analyzer.analyze(any(), any())).thenReturn(new GarmentAnalysisClient.Result(HttpStatus.OK, analysis, null));
            when(blobs.draftPreviewUrl(DRAFT)).thenReturn("https://blob.invalid/x");
            when(items.insertDraft(anyLong(), any(), any(), any(), any(), any(), any(), any(), any())).thenReturn(1L);
            var draft = (ClosetDraftService.Draft) new ClosetDraftService(analyzer, blobs, items).analyze(USER, new byte[] {1}, "png");
            assertThat(draft.hex()).isEqualTo("#1E2A44");
        }
        assertThat(List.of(EditField.values())).contains(EditField.IMAGE_BLOB, EditField.TIDY_STATUS);
    }
}
