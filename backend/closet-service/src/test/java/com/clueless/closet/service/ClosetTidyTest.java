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
    private static final java.util.UUID TOKEN = java.util.UUID.fromString("00000000-0000-4000-8000-000000000001");
    private static final TidyJob JOB = new TidyJob(ITEM, TOKEN, USER, KEPT, "상의", "니트", "블랙", "긴팔", "무지", "블랙");
    private static final byte[] WEBP = Base64.getDecoder().decode("UklGRhwAAABXRUJQVlA4TA8AAAAvAAAAAAcQ/Y/+ByKi/wEA");
    private static final byte[] PNG = Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=");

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
        byte[] display = WEBP;
        when(ml.tidy(any(), eq("webp"), any())).thenReturn(new GarmentTidyClient.Result(HttpStatus.OK, display, true));
        String tidy = "items/7/tidy/42-" + TOKEN + ".webp";
        when(items.finishTidy(ITEM, TOKEN, true, tidy)).thenReturn(true);

        worker.process(JOB);

        verify(ml).tidy(new byte[] {1}, "webp",
                Map.of("category", "상의", "subcategory", "니트", "color", "블랙", "sleeve", "긴팔", "print", "무지", "photo_color", "블랙"));
        verify(blobs).upload(tidy, display, "image/webp");
        verify(blobs, times(1)).upload(any(), any(), any()); // 아바타용 사진은 저장하지 않는다
        verify(items).finishTidy(ITEM, TOKEN, true, tidy);
        verify(blobs, never()).deleteQuietly(any());
    }

    @Test
    void lateAttemptThatLostItsClaimDropsItsOwnPhotosAndChangesNothing() {
        when(blobs.readPreview(USER, KEPT)).thenReturn(Optional.of(new PreviewImage(MediaType.valueOf("image/webp"), new byte[] {1})));
        when(ml.tidy(any(), any(), any())).thenReturn(new GarmentTidyClient.Result(HttpStatus.OK, WEBP, true));
        when(items.finishTidy(anyLong(), any(), anyBoolean(), any())).thenReturn(false); // 다른 서버가 다시 가져감

        worker.process(JOB);

        verify(blobs).deleteQuietly("items/7/tidy/42-" + TOKEN + ".webp");
    }

    @Test
    void failedQualityKeepsTheCropAndBusyMlRetriesWithoutUsingAnAttempt() {
        when(blobs.readPreview(USER, KEPT)).thenReturn(Optional.of(new PreviewImage(MediaType.valueOf("image/webp"), new byte[] {1})));

        when(ml.tidy(any(), any(), any())).thenReturn(new GarmentTidyClient.Result(HttpStatus.OK, WEBP, false));
        worker.process(JOB);
        verify(items).finishTidy(ITEM, TOKEN, false, null);

        when(ml.tidy(any(), any(), any())).thenReturn(new GarmentTidyClient.Result(HttpStatus.TOO_MANY_REQUESTS, null, false));
        worker.process(JOB);
        verify(items).retryTidy(ITEM, TOKEN, true);

        when(ml.tidy(any(), any(), any())).thenReturn(new GarmentTidyClient.Result(HttpStatus.BAD_GATEWAY, null, false));
        worker.process(JOB);
        verify(items).retryTidy(ITEM, TOKEN, false);
        verify(blobs, never()).upload(any(), any(), any());
    }

    @Test
    void missingCropFailsAndTickSurvivesDatabaseErrors() {
        when(blobs.readPreview(USER, KEPT)).thenReturn(Optional.empty());
        worker.process(JOB);
        verify(items).finishTidy(ITEM, TOKEN, false, null);
        verifyNoInteractions(ml);

        when(items.claimTidy(anyInt(), anyInt())).thenThrow(new org.springframework.dao.QueryTimeoutException("down"));
        worker.tick(); // 다음 주기에 다시 (예외가 스케줄러로 새지 않음)
        verify(items).failExhaustedTidy(ClosetTidyWorker.MAX_ATTEMPTS, ClosetTidyWorker.STALE_SECONDS);
    }

    @Test
    void busyMlPausesTheWorkerBeforeClaimingAgain() {
        when(items.claimTidy(anyInt(), anyInt())).thenReturn(Optional.of(JOB), Optional.empty());
        when(blobs.readPreview(USER, KEPT)).thenReturn(Optional.of(new PreviewImage(MediaType.valueOf("image/webp"), new byte[] {1})));
        when(ml.tidy(any(), any(), any())).thenReturn(new GarmentTidyClient.Result(HttpStatus.TOO_MANY_REQUESTS, null, false));
        worker.tick(); // 429 → 30초 쉼
        verify(items).retryTidy(ITEM, TOKEN, true);
        // 첫 주기에 몇 번 가져갔는지는 429가 언제 오느냐에 따라 1~2번이라 세지 않는다
        org.mockito.Mockito.clearInvocations(items);
        worker.tick(); // 쉬는 중: 새로 가져가지 않음
        verify(items, org.mockito.Mockito.never()).claimTidy(anyInt(), anyInt());
    }

    @Test
    void oneTickTidiesUpToTheGenerationLimitAtTheSameTimeAndSurvivesOneFailure() throws Exception {
        var next = new java.util.concurrent.atomic.AtomicLong(ITEM); // 대기가 한도보다 많음 (옷마다 다른 id)
        when(items.claimTidy(anyInt(), anyInt())).thenAnswer(call -> Optional.of(
                new TidyJob(next.getAndIncrement(), TOKEN, USER, KEPT, "상의", "니트", "블랙", "긴팔", "무지", "블랙")));
        when(blobs.readPreview(USER, KEPT)).thenReturn(Optional.of(new PreviewImage(MediaType.valueOf("image/webp"), new byte[] {1})));
        var together = new java.util.concurrent.CyclicBarrier(ClosetTidyWorker.CONCURRENCY);
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        when(ml.tidy(any(), any(), any())).thenAnswer(call -> {
            together.await(5, java.util.concurrent.TimeUnit.SECONDS); // 한도만큼이 동시에 와야 지나간다
            if (calls.incrementAndGet() == 1) {
                throw new IllegalStateException("one broken item");
            }
            return new GarmentTidyClient.Result(HttpStatus.OK, WEBP, false);
        });

        worker.tick();

        verify(items, times(ClosetTidyWorker.CONCURRENCY)).claimTidy(anyInt(), anyInt());
        verify(items, times(ClosetTidyWorker.CONCURRENCY - 1)).finishTidy(org.mockito.ArgumentMatchers.anyLong(),
                org.mockito.ArgumentMatchers.eq(TOKEN), org.mockito.ArgumentMatchers.eq(false), org.mockito.ArgumentMatchers.isNull());
    }

    @Test
    void anItemAlreadyClaimedIsStillTidiedWhenTheNextClaimFails() {
        when(items.claimTidy(anyInt(), anyInt())).thenReturn(Optional.of(JOB))
                .thenThrow(new org.springframework.dao.QueryTimeoutException("down"));
        when(blobs.readPreview(USER, KEPT)).thenReturn(Optional.of(new PreviewImage(MediaType.valueOf("image/webp"), new byte[] {1})));
        when(ml.tidy(any(), any(), any())).thenReturn(new GarmentTidyClient.Result(HttpStatus.OK, WEBP, false));

        worker.tick(); // 두 번째 가져오기 실패가 스케줄러로 새지 않고

        verify(items).finishTidy(ITEM, TOKEN, false, null); // 첫 옷은 RUNNING으로 묶이지 않고 끝까지 처리됨
    }

    @Test
    void anItemSentBackByA429IsNotSentToMlAgainInTheSameTick() {
        var sentBack = new java.util.concurrent.CountDownLatch(1);
        when(blobs.readPreview(USER, KEPT)).thenReturn(Optional.of(new PreviewImage(MediaType.valueOf("image/webp"), new byte[] {1})));
        var claimingAgain = new java.util.concurrent.CountDownLatch(1);
        when(ml.tidy(any(), any(), any())).thenAnswer(call -> {
            claimingAgain.await(5, java.util.concurrent.TimeUnit.SECONDS); // 429는 다음 가져오기가 시작된 뒤에 온다 (쉬는지 확인을 지난 뒤)
            return new GarmentTidyClient.Result(HttpStatus.TOO_MANY_REQUESTS, null, false);
        });
        when(items.retryTidy(ITEM, TOKEN, true)).thenAnswer(call -> {
            sentBack.countDown();
            return true;
        });
        // 대기열에 이 옷뿐: 두 번째 가져오기는 429로 돌아온 같은 옷을 받는다
        when(items.claimTidy(anyInt(), anyInt())).thenReturn(Optional.of(JOB)).thenAnswer(call -> {
            claimingAgain.countDown();
            sentBack.await(5, java.util.concurrent.TimeUnit.SECONDS);
            return Optional.of(JOB);
        });

        worker.tick();

        verify(ml, times(1)).tidy(any(), any(), any()); // 한도에 걸린 옷을 같은 주기에 또 보내지 않음
        verify(items, times(2)).claimTidy(anyInt(), anyInt()); // 그 뒤로는 더 가져가지 않음
        verify(items, times(2)).retryTidy(ITEM, TOKEN, true); // 다시 가져온 것도 횟수를 세지 않고 돌려놓음
        org.mockito.Mockito.clearInvocations(items);
        worker.tick(); // 30초 쉬는 중
        verify(items, org.mockito.Mockito.never()).claimTidy(anyInt(), anyInt());
    }

    @Test
    void draftSweepDeletesOnlyOldDraftsAndSurvivesDatabaseErrors() {
        worker.sweepDrafts();
        verify(items).deleteStaleDrafts(ClosetTidyWorker.DRAFT_KEEP_DAYS);
        when(items.deleteStaleDrafts(anyInt())).thenThrow(new org.springframework.dao.QueryTimeoutException("down"));
        worker.sweepDrafts(); // 예외가 스케줄러로 새지 않음
    }

    @Test
    void tidyClientSendsKoreanFieldsWithTheServerKeyAndDecodesBothImages() throws Exception {
        var received = new AtomicReference<String>();
        var reply = new AtomicReference<>(new Object[] {200, """
                {"image_webp_base64":"%s","avatar_png_base64":"%s","passed":true,"similarity":0.9}
                """.formatted(Base64.getEncoder().encodeToString(WEBP), Base64.getEncoder().encodeToString(PNG))});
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
            assertThat(result.display()).isEqualTo(WEBP);
            assertThat(result.passed()).isTrue();
            assertThat(received.get()).startsWith("server-key|").contains("name=\"category\"", "덧입기", "카키",
                    "name=\"image\"; filename=\"image.webp\"").doesNotContain("name=\"sleeve\"");

            reply.set(new Object[] {429, "{\"detail\":\"busy\"}"});
            assertThat(client.tidy(new byte[] {1}, "webp", Map.of("category", "상의")).status()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
            reply.set(new Object[] {200, "{\"passed\":true}"});
            assertThat(client.tidy(new byte[] {1}, "webp", Map.of("category", "상의")).status()).isEqualTo(HttpStatus.BAD_GATEWAY);
            // 이미지가 아닌 바이트는 정리 완료로 받지 않는다 (미리보기 415 방지)
            reply.set(new Object[] {200, """
                    {"image_webp_base64":"%s","avatar_png_base64":"%s","passed":true}
                    """.formatted(Base64.getEncoder().encodeToString("not an image".getBytes()), Base64.getEncoder().encodeToString(PNG))});
            assertThat(client.tidy(new byte[] {1}, "webp", Map.of("category", "상의")).status()).isEqualTo(HttpStatus.BAD_GATEWAY);
            // 아바타용 PNG는 쓰지 않으므로 없어도 정리 완료로 받는다
            reply.set(new Object[] {200, """
                    {"image_webp_base64":"%s","passed":true}
                    """.formatted(Base64.getEncoder().encodeToString(WEBP))});
            assertThat(client.tidy(new byte[] {1}, "webp", Map.of("category", "상의")).status()).isEqualTo(HttpStatus.OK);
            // 미리보기가 415로 거절할 이미지(RIFF·WEBP 머리만 있고 VP8 청크가 없는 잘린 WebP, PNG)는 정리 완료로 받지 않는다
            for (byte[] bad : new byte[][] {java.util.Arrays.copyOf(WEBP, 12), PNG}) {
                reply.set(new Object[] {200, """
                        {"image_webp_base64":"%s","passed":true}
                        """.formatted(Base64.getEncoder().encodeToString(bad))});
                assertThat(client.tidy(new byte[] {1}, "webp", Map.of("category", "상의")).status()).isEqualTo(HttpStatus.BAD_GATEWAY);
            }
            assertThat(ClosetPreviewBlobClient.servableType(java.util.Arrays.copyOf(WEBP, 12))).isNull();
        } finally {
            server.stop(0);
        }
        try (var unconfigured = new GarmentTidyClient("", "", JSON, Duration.ofSeconds(1), false)) {
            assertThat(unconfigured.tidy(new byte[] {1}, "webp", Map.of()).status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        }
    }

    @Test
    void stalledResponseBodyEndsWithinTheTimeoutSoTheWorkerMovesOn() throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/ml/v1/garments/tidy", exchange -> {
            exchange.getRequestBody().readAllBytes();
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, 0); // 헤더만 보내고
            exchange.getResponseBody().write("{\"image_webp_base64\":\"".getBytes());
            exchange.getResponseBody().flush();
            try {
                Thread.sleep(10_000); // 본문이 멈춤
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
            exchange.close();
        });
        server.start();
        try (var client = new GarmentTidyClient("http://127.0.0.1:" + server.getAddress().getPort() + "/ml", "server-key", JSON,
                Duration.ofSeconds(1), false)) {
            long start = System.nanoTime();
            var result = client.tidy(new byte[] {1}, "webp", Map.of("category", "상의"));
            assertThat(result.status()).isEqualTo(HttpStatus.GATEWAY_TIMEOUT);
            assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofSeconds(5));
        } finally {
            server.stop(0);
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
