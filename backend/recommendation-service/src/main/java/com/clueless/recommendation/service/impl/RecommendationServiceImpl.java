package com.clueless.recommendation.service.impl;

import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.stream.Collectors;

import com.clueless.recommendation.client.OutfitMlClient;
import com.clueless.recommendation.mapper.RecommendationMapper;
import com.clueless.recommendation.repository.RecommendationRepository;
import com.clueless.recommendation.repository.RecommendationRepository.ClosetItem;
import com.clueless.recommendation.service.RecommendationService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

import static org.springframework.http.HttpStatus.*;

@Service
public class RecommendationServiceImpl implements RecommendationService {
    private static final int DAILY_LIMIT = 5;
    private static final int ML_ITEM_LIMIT = 500;
    private final RecommendationRepository store;
    private final RecommendationMapper mapper;
    private final OutfitMlClient ml;
    private final TransactionTemplate write;

    public RecommendationServiceImpl(RecommendationRepository store, RecommendationMapper mapper, OutfitMlClient ml,
            PlatformTransactionManager transactions) {
        this.store = store;
        this.mapper = mapper;
        this.ml = ml;
        this.write = new TransactionTemplate(transactions);
        this.write.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    @Override
    public Result recommend(long userId, String style, Supplier<JsonNode> forecast) {
        checkLimit(store.usage(userId, store.today()));
        var candidates = store.candidates(userId, ML_ITEM_LIMIT + 1);
        if (candidates.isEmpty()) {
            throw new ResponseStatusException(UNPROCESSABLE_CONTENT,
                    store.hasVisibleCloset(userId) ? "NO_ELIGIBLE_ITEMS" : "EMPTY_CLOSET");
        }
        if (candidates.size() > ML_ITEM_LIMIT) {
            throw new ResponseStatusException(UNPROCESSABLE_CONTENT, "TOO_MANY_ELIGIBLE_ITEMS");
        }
        var seen = new HashSet<Long>();
        if (candidates.stream().anyMatch(item -> item.id() <= 0 || !seen.add(item.id()))) {
            throw new ResponseStatusException(SERVICE_UNAVAILABLE, "INVALID_CLOSET_DATA");
        }
        var preferences = style == null ? store.preferredStyles(userId) : List.<String>of();
        var response = ml.recommend(mapper.request(candidates, style, preferences, forecast.get(), store.sex(userId)));
        if (mapper.match(response, candidates) == null) { // 응답 검사 + 코디 없음은 잠그기 전에 (한도 안 씀)
            throw new ResponseStatusException(UNPROCESSABLE_CONTENT, "NO_COMBINATION");
        }

        // No user or item locks while the forecast/ML requests are in flight.
        return write.execute(status -> {
            lockUser(userId);
            // 잠근 뒤 날짜를 한 번 정하고 그 날짜로 한도·오늘 본 코디·저장 (동시 요청이 같은 코디를 고르거나 자정을 넘겨 섞이지 않게)
            var day = store.today();
            int usage = store.usage(userId, day);
            checkLimit(usage);
            var match = mapper.match(response, candidates, store.todaysOutfits(userId, day));
            var current = store.lockEligibleItems(userId, match.ids()).stream()
                    .collect(Collectors.toMap(ClosetItem::id, item -> item));
            if (!current.keySet().containsAll(match.ids())) {
                throw new ResponseStatusException(CONFLICT, "CLOSET_CHANGED");
            }
            var requestId = UUID.randomUUID();
            store.save(userId, day, requestId, style, match.ids(), match.mocks().keySet(), mapper.historyDetails(match));
            return new Result(requestId, match.order().stream()
                    .map(id -> match.mocks().containsKey(id) ? match.mocks().get(id) : mapper.display(current.get(Long.parseLong(id)))).toList(),
                    match.reasons(), DAILY_LIMIT - usage - 1, match.template(), match.roles(), match.modelVersion());
        });
    }

    @Override
    public Today today(long userId) {
        var entries = store.history(userId, store.today()).stream().map(mapper::history).toList();
        return new Today(DAILY_LIMIT, Math.max(0, DAILY_LIMIT - entries.size()), entries);
    }

    @Override
    public void select(long userId, UUID requestId) {
        write.executeWithoutResult(status -> {
            lockUser(userId);
            if (!store.select(userId, store.today(), requestId)) {
                throw new ResponseStatusException(NOT_FOUND, "RECOMMENDATION_NOT_FOUND");
            }
        });
    }

    private void lockUser(long userId) {
        if (!store.lockUser(userId)) {
            throw new ResponseStatusException(UNAUTHORIZED, "AUTH_REQUIRED");
        }
    }

    private static void checkLimit(int usage) {
        if (usage >= DAILY_LIMIT) {
            throw new ResponseStatusException(TOO_MANY_REQUESTS, "DAILY_LIMIT_REACHED");
        }
    }
}
