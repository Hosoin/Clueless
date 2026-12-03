package com.clueless.recommendation.service;

import java.time.OffsetDateTime;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import com.clueless.recommendation.client.OutfitMlClient;
import com.clueless.recommendation.repository.FittingRepository;
import com.clueless.recommendation.repository.FittingRepository.Claimed;
import com.clueless.recommendation.repository.FittingRepository.Item;
import com.clueless.recommendation.repository.FittingRepository.Job;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** 가상 피팅 요청(한도·같은 코디·기본 옷)과 작업자(재시도·결과 저장). DB 쿼리는 FittingRepositoryPostgresTest. */
class FittingServiceTest {
    private static final long USER = 7;
    private static final String MOCK = "mock:bottom/denim_black";
    private static final Item TOP = new Item(42, "상의", "니트", "블랙", "긴팔", "무지", "items/7/tidy/42-a.webp", "DONE");
    private static final Item PANTS = new Item(43, "하의", "슬랙스", "블랙", null, null, "closet-drafts/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.webp", null);
    private static final FittingBlobs.Mockup DENIM = new FittingBlobs.Mockup(MOCK, "mockups/v1/bottom/denim_black.webp", "하의", "데님", "블랙", null, "#222222");
    private final JsonMapper json = new JsonMapper();
    private final FittingRepository repo = mock(FittingRepository.class);
    private final FittingBlobs blobs = mock(FittingBlobs.class);
    private final OutfitMlClient ml = mock(OutfitMlClient.class);
    private final FittingService service = new FittingService(repo, blobs, json);
    private final FittingWorker worker = new FittingWorker(repo, blobs, ml, json);

    {
        when(blobs.enabled()).thenReturn(true);
        when(repo.lockUser(USER)).thenReturn(true);
        when(repo.items(eq(USER), any())).thenAnswer(i -> List.<Item>of(TOP, PANTS).stream()
                .filter(it -> i.<List<Long>>getArgument(1).contains(it.id())).toList());
        when(blobs.mockup(MOCK)).thenReturn(Optional.of(DENIM));
        when(repo.find(eq(USER), any())).thenAnswer(i -> Optional.of(new Job(i.getArgument(1), "PENDING", null, null, OffsetDateTime.now(), null)));
    }

    private static LinkedHashMap<String, String> items(String... idSlot) {
        var map = new LinkedHashMap<String, String>();
        for (int i = 0; i < idSlot.length; i += 2) {
            map.put(idSlot[i], idSlot[i + 1]);
        }
        return map;
    }

    @Test
    void queuesWithProfileSexAndSameOutfitInAnyOrderGetsTheSameKey() {
        when(repo.sex(USER)).thenReturn(Optional.of("MALE"));
        when(repo.cachedImage(eq(USER), any())).thenReturn(Optional.empty());
        var status = service.request(USER, items("42", "top", MOCK, "bottom"), null);
        assertThat(status.status()).isEqualTo("PENDING");
        assertThat(status.pollAfterMs()).isEqualTo(3000);
        service.request(USER, items(MOCK, "bottom", "42", "top"), "male");
        var keys = org.mockito.ArgumentCaptor.forClass(String.class);
        verify(repo, times(2)).insert(any(), eq(USER), eq("male"), any(), keys.capture(), isNull());
        assertThat(keys.getAllValues().get(0)).isEqualTo(keys.getAllValues().get(1));
        // 다른 칸·다른 마네킹이면 다른 키
        service.request(USER, items("42", "mid", MOCK, "bottom"), "male");
        service.request(USER, items("42", "top", MOCK, "bottom"), "female");
        verify(repo, times(4)).insert(any(), eq(USER), any(), any(), keys.capture(), isNull());
        assertThat(new java.util.HashSet<>(keys.getAllValues().subList(2, 6))).hasSize(3); // 같은 코디 2번 + 칸 다름 + 마네킹 다름
    }

    @Test
    void cachedOutfitIsDoneEvenAfterTheDailyLimit() {
        when(repo.cachedImage(eq(USER), any())).thenReturn(Optional.of("fittings/7/old.webp"));
        when(repo.usedToday(USER)).thenReturn(5);
        service.request(USER, items("42", null, "43", null), "female");
        verify(repo).insert(any(), eq(USER), eq("female"), any(), any(), eq("fittings/7/old.webp"));

        when(repo.cachedImage(eq(USER), any())).thenReturn(Optional.empty());
        fails(() -> service.request(USER, items("42", null, "43", null), "female"), HttpStatus.TOO_MANY_REQUESTS, "DAILY_LIMIT_REACHED");
    }

    @Test
    void runningJobIsReturnedInsteadOfANewOne() {
        var running = new Job(UUID.randomUUID(), "RUNNING", null, null, OffsetDateTime.now(), null);
        when(repo.active(USER)).thenReturn(Optional.of(running));
        assertThat(service.request(USER, items("42", null, "43", null), "female").jobId()).isEqualTo(running.jobId().toString());
        verify(repo, never()).insert(any(), anyLong(), any(), any(), any(), any());
    }

    @Test
    void rejectsMissingClothesPhotosBottomsAndSex() {
        fails(() -> service.request(USER, items("99", null, "43", null), "female"), HttpStatus.NOT_FOUND, "ITEM_NOT_FOUND");
        fails(() -> service.request(USER, items("42", null, "mock:bottom/skirt_black", null), "female"), HttpStatus.NOT_FOUND, "ITEM_NOT_FOUND");
        fails(() -> service.request(USER, items("42", null), "female"), HttpStatus.BAD_REQUEST, "INVALID_REQUEST"); // 하의·원피스 없음
        fails(() -> service.request(USER, items("43", null, MOCK, null), "female"), HttpStatus.BAD_REQUEST, "INVALID_REQUEST"); // 하의 2벌
        fails(() -> service.request(USER, items("42", "top", "43", "top"), "female"), HttpStatus.BAD_REQUEST, "INVALID_REQUEST"); // 같은 칸 두 번
        verify(repo, never()).insert(any(), anyLong(), any(), any(), any(), any());
        when(repo.sex(USER)).thenReturn(Optional.empty());
        fails(() -> service.request(USER, items("42", null, "43", null), null), HttpStatus.BAD_REQUEST, "SEX_REQUIRED");
        when(repo.items(eq(USER), any())).thenReturn(List.of(TOP, new Item(43, "하의", null, null, null, null, null, null)));
        fails(() -> service.request(USER, items("42", null, "43", null), "female"), HttpStatus.UNPROCESSABLE_CONTENT, "NO_IMAGE");
        when(blobs.enabled()).thenReturn(false);
        fails(() -> service.request(USER, items("42", null, "43", null), "female"), HttpStatus.SERVICE_UNAVAILABLE, "FITTING_UNAVAILABLE");
    }

    // ---- 작업자

    private static final UUID JOB_ID = UUID.fromString("00000000-0000-4000-8000-000000000010");
    private static final UUID TOKEN = UUID.fromString("00000000-0000-4000-8000-000000000011");
    private static final String ITEMS = "[{\"id\":\"42\",\"slot\":\"top\"},{\"id\":\"" + MOCK + "\",\"slot\":\"bottom\"}]";

    private static Claimed job(int attempts) {
        return new Claimed(JOB_ID, TOKEN, attempts, USER, "male", ITEMS);
    }

    @Test
    void workerSendsOwnAndDefaultClothesAndStoresTheResult() {
        when(blobs.readLink(any())).thenAnswer(i -> Optional.of("https://blob/" + i.getArgument(0) + "?sas"));
        byte[] webp = Base64.getDecoder().decode("UklGRhwAAABXRUJQVlA4TA8AAAAvAAAAAAcQ/Y/+ByKi/wEA");
        when(ml.fitting(any())).thenReturn(json.readTree("{\"image_webp_base64\":\"" + Base64.getEncoder().encodeToString(webp) + "\",\"passed\":true}"));
        String key = "fittings/7/" + JOB_ID + "-" + TOKEN + ".webp";
        when(blobs.saveResult(USER, JOB_ID.toString(), TOKEN.toString(), webp)).thenReturn(key);
        when(repo.finish(JOB_ID, TOKEN, true, null, key, true)).thenReturn(true);

        worker.process(job(1));

        var sent = org.mockito.ArgumentCaptor.forClass(JsonNode.class);
        verify(ml).fitting(sent.capture());
        assertThat(sent.getValue().toString()).isEqualTo(json.readTree("""
                {"avatar":"male","items":[
                  {"id":"42","category":"상의","image_url":"https://blob/items/7/tidy/42-a.webp?sas","slot":"top","subcategory":"니트","color":"블랙","sleeve":"긴팔","print":"무지"},
                  {"id":"mock:bottom/denim_black","category":"하의","image_url":"https://blob/mockups/v1/bottom/denim_black.webp?sas","slot":"bottom","subcategory":"데님","color":"블랙"}]}
                """).toString());
        verify(repo).finish(JOB_ID, TOKEN, true, null, key, true);
        verify(blobs, never()).deleteQuietly(any());
    }

    @Test
    void lateAttemptKeepsTheNewerResultAndDropsItsOwnImage() {
        when(blobs.readLink(any())).thenReturn(Optional.of("https://blob/x?sas"));
        byte[] webp = Base64.getDecoder().decode("UklGRhwAAABXRUJQVlA4TA8AAAAvAAAAAAcQ/Y/+ByKi/wEA");
        when(ml.fitting(any())).thenReturn(json.readTree("{\"image_webp_base64\":\"" + Base64.getEncoder().encodeToString(webp) + "\",\"passed\":true}"));
        var old = UUID.fromString("00000000-0000-4000-8000-000000000099");
        String oldKey = "fittings/7/" + JOB_ID + "-" + old + ".webp";
        when(blobs.saveResult(USER, JOB_ID.toString(), old.toString(), webp)).thenReturn(oldKey);
        when(repo.finish(eq(JOB_ID), eq(old), anyBoolean(), any(), any(), any())).thenReturn(false); // 새 시도가 이미 끝냄

        worker.process(new Claimed(JOB_ID, old, 1, USER, "male", ITEMS));

        verify(blobs).deleteQuietly(oldKey); // 늦게 온 앞 시도는 자기 경로에만 쓰고 지움 → 새 시도의 사진(다른 경로)은 그대로
        verify(blobs, never()).deleteQuietly(argThat(k -> !k.equals(oldKey)));
    }

    @Test
    void busyRetriesWithoutCountingAndOtherErrorsFailOnTheThirdAttempt() {
        when(blobs.readLink(any())).thenReturn(Optional.of("https://blob/x?sas"));
        when(ml.fitting(any())).thenThrow(new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "ML_BUSY"));
        worker.process(job(FittingWorker.MAX_ATTEMPTS));
        verify(repo).retry(JOB_ID, TOKEN, true, "BUSY");

        reset(ml);
        when(ml.fitting(any())).thenThrow(new ResponseStatusException(HttpStatus.GATEWAY_TIMEOUT, "ML_TIMEOUT"));
        worker.process(job(2));
        verify(repo).retry(JOB_ID, TOKEN, false, "TIMEOUT");
        worker.process(job(3));
        verify(repo).finish(JOB_ID, TOKEN, false, "TIMEOUT", null, null);
        assertThat(FittingWorker.MAX_ATTEMPTS).isEqualTo(3);
    }

    @Test
    void deletedClothesFailTheJobWithoutCallingMl() {
        when(repo.items(eq(USER), any())).thenReturn(List.of());
        worker.process(job(1));
        verify(repo).finish(JOB_ID, TOKEN, false, "GENERATION_FAILED", null, null);
        verifyNoInteractions(ml);
    }

    private static void fails(Runnable call, HttpStatus status, String code) {
        assertThatExceptionOfType(ResponseStatusException.class).isThrownBy(call::run)
                .satisfies(e -> assertThat(e.getStatusCode()).isEqualTo(status)).satisfies(e -> assertThat(e.getReason()).isEqualTo(code));
    }
}
