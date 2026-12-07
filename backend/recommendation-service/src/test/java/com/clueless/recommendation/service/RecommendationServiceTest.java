package com.clueless.recommendation.service;

import java.time.OffsetDateTime;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

import com.clueless.recommendation.client.OutfitMlClient;
import com.clueless.recommendation.mapper.RecommendationMapper;
import com.clueless.recommendation.repository.RecommendationRepository;
import com.clueless.recommendation.repository.RecommendationRepository.ClosetItem;
import com.clueless.recommendation.repository.RecommendationRepository.Day;
import com.clueless.recommendation.service.impl.RecommendationServiceImpl;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.SimpleTransactionStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class RecommendationServiceTest {
    private static final long USER = 42;
    private static final String STYLE = "미니멀";
    private static final Day DAY = new Day(OffsetDateTime.parse("2026-11-30T02:00:00+09:00"),
            OffsetDateTime.parse("2026-11-30T00:00:00+09:00"), OffsetDateTime.parse("2026-12-01T00:00:00+09:00"));
    private static final ClosetItem DRESS = new ClosetItem(13, "검정 원피스", "원피스", null, "블랙", "#000000",
            List.of(), List.of(), null, false);
    private final RecommendationRepository store = mock(RecommendationRepository.class);
    private final OutfitMlClient ml = mock(OutfitMlClient.class);
    private final PlatformTransactionManager transactions = mock(PlatformTransactionManager.class);
    private final SimpleTransactionStatus transaction = new SimpleTransactionStatus();
    private final JsonMapper json = new JsonMapper();
    private final RecommendationService service = new RecommendationServiceImpl(store, new RecommendationMapper(json), ml, transactions);

    @BeforeEach
    void prepareClock() {
        when(store.today()).thenReturn(DAY);
    }

    @Test
    void finalQuotaCheckAndSaveRunOnlyAfterMlAndChangeRemaining() {
        validMl();
        when(store.sex(USER)).thenReturn("MALE");
        when(store.usage(USER, DAY)).thenReturn(3, 4);
        when(store.lockEligibleItems(USER, List.of(DRESS.id()))).thenReturn(List.of(DRESS));
        var result = service.recommend(USER, STYLE, () -> null);
        assertThat(result.remaining()).isZero();
        assertThat(result.items()).singleElement().satisfies(item -> assertThat(item.id()).isEqualTo("13"));

        var callOrder = inOrder(ml, transactions, store);
        callOrder.verify(ml).recommend(argThat(body -> "MALE".equals(body.path("sex").asString(null)) && STYLE.equals(body.path("style").asString(null))));
        callOrder.verify(transactions).getTransaction(any());
        callOrder.verify(store).lockUser(USER);
        callOrder.verify(store).usage(USER, DAY);
        callOrder.verify(store).todaysOutfits(USER, DAY);
        callOrder.verify(store).lockEligibleItems(USER, List.of(DRESS.id()));
        callOrder.verify(store).save(USER, DAY, result.requestId(), STYLE, List.of(DRESS.id()), java.util.Set.of(),
                "{\"order\":[\"13\"],\"reasons\":[],\"mocks\":{}}");
        callOrder.verify(transactions).commit(transaction);
    }

    @Test
    void winnerOfConcurrentRequestCanExhaustQuotaWhileMlWasRunning() {
        validMl();
        when(store.usage(USER, DAY)).thenReturn(4, 5);
        fails(HttpStatus.TOO_MANY_REQUESTS, "DAILY_LIMIT_REACHED");
        verify(transactions).rollback(transaction);
        verify(store, never()).save(anyLong(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void doesNotSaveAnItemExcludedWhileMlWasRunning() {
        validMl();
        fails(HttpStatus.CONFLICT, "CLOSET_CHANGED");
        verify(transactions).rollback(transaction);
        verify(store, never()).save(anyLong(), any(), any(), any(), any(), any(), any());
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void distinguishesRemovedOrExcludedCandidatesFromEmptyCloset(boolean visible) {
        when(store.hasVisibleCloset(USER)).thenReturn(visible);
        fails(HttpStatus.UNPROCESSABLE_CONTENT, visible ? "NO_ELIGIBLE_ITEMS" : "EMPTY_CLOSET");
        verifyNoInteractions(ml, transactions);
    }

    @Test
    void rejectsOversizedAndDuplicateInputBeforeCallingMl() {
        when(store.candidates(USER, 501)).thenReturn(Collections.nCopies(501, DRESS));
        fails(HttpStatus.UNPROCESSABLE_CONTENT, "TOO_MANY_ELIGIBLE_ITEMS");
        when(store.candidates(USER, 501)).thenReturn(List.of(DRESS, DRESS));
        fails(HttpStatus.SERVICE_UNAVAILABLE, "INVALID_CLOSET_DATA");
        verifyNoInteractions(ml, transactions);
    }

    @Test
    void noCombinationDoesNotConsumeQuota() {
        when(store.candidates(USER, 501)).thenReturn(List.of(DRESS));
        when(ml.recommend(any())).thenReturn(json.readTree("{\"outfits\":[],\"model_version\":\"v1\"}"));
        fails(HttpStatus.UNPROCESSABLE_CONTENT, "NO_COMBINATION");
        verifyNoInteractions(transactions);
    }

    @Test
    void selectionRequiresAnOwnedTodayRecommendationUnderUserLock() {
        UUID today = UUID.randomUUID();
        when(transactions.getTransaction(any())).thenReturn(transaction);
        when(store.lockUser(USER)).thenReturn(true);
        when(store.select(USER, DAY, today)).thenReturn(true);
        service.select(USER, today);
        var ordered = inOrder(store, transactions);
        ordered.verify(transactions).getTransaction(any());
        ordered.verify(store).lockUser(USER);
        ordered.verify(store).select(USER, DAY, today);
        ordered.verify(transactions).commit(transaction);
        assertThatExceptionOfType(ResponseStatusException.class)
                .isThrownBy(() -> service.select(USER, UUID.randomUUID()))
                .satisfies(error -> assertThat(error.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
    }

    @Test
    void picksTheUnseenOutfitUnderTheLockWithTheDayFixedAfterLocking() {
        var shirt = new ClosetItem(7, "셔츠", "상의", null, "화이트", null, List.of(), List.of(), null, false);
        when(store.candidates(USER, 501)).thenReturn(List.of(DRESS, shirt));
        when(store.lockUser(USER)).thenReturn(true);
        when(ml.recommend(any())).thenReturn(json.readTree("""
                {"outfits":[{"items":["%d"],"roles":{},"template":"원피스","reasons":["a"]},
                            {"items":["7"],"roles":{},"template":"상의","reasons":["b"]}],"model_version":"v1"}""".formatted(DRESS.id())));
        var nextDay = new Day(DAY.now().plusDays(1), DAY.start().plusDays(1), DAY.end().plusDays(1));
        // 첫 한도 확인은 어제, 잠근 뒤에는 오늘(자정을 넘김): 어제 본 코디가 아니라 오늘 기록으로 고르고 오늘로 저장
        when(store.today()).thenReturn(DAY, nextDay);
        when(store.usage(eq(USER), any())).thenReturn(0);
        when(store.todaysOutfits(USER, DAY)).thenReturn(java.util.Set.of(java.util.Set.of(Long.toString(DRESS.id()))));
        when(store.todaysOutfits(USER, nextDay)).thenReturn(java.util.Set.of());
        when(store.lockEligibleItems(eq(USER), any())).thenReturn(List.of(DRESS));
        var result = service.recommend(USER, null, () -> null);
        assertThat(result.items()).extracting(RecommendationService.Item::id).containsExactly(Long.toString(DRESS.id()));
        var order = inOrder(store);
        order.verify(store).lockUser(USER);
        order.verify(store).todaysOutfits(USER, nextDay);
        order.verify(store).save(eq(USER), eq(nextDay), any(), any(), eq(List.of(DRESS.id())), any(), any());
        verify(store, never()).todaysOutfits(USER, DAY);
    }

    private void validMl() {
        when(store.candidates(USER, 501)).thenReturn(List.of(DRESS));
        when(store.lockUser(USER)).thenReturn(true);
        when(transactions.getTransaction(any())).thenReturn(transaction);
        when(ml.recommend(any())).thenReturn(json.readTree("""
                {"outfits":[{"items":["13"],"roles":{},"template":"원피스","reasons":[]}],"model_version":"v1"}
                """));
    }

    private void fails(HttpStatus status, String code) {
        assertThatExceptionOfType(ResponseStatusException.class).isThrownBy(() -> service.recommend(USER, STYLE, () -> null))
                .satisfies(error -> {
                    assertThat(error.getStatusCode()).isEqualTo(status);
                    assertThat(error.getReason()).isEqualTo(code);
                });
    }
}
