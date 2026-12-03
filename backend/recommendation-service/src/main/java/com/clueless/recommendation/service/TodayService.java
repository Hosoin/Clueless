package com.clueless.recommendation.service;

import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.clueless.recommendation.repository.RecommendationRepository;
import com.clueless.recommendation.repository.RecommendationRepository.TodayRow;
import com.clueless.recommendation.service.RecommendationService.Item;
import com.clueless.recommendation.service.impl.RecommendationServiceImpl;
import org.springframework.stereotype.Service;

/**
 * 오늘(한국 시간) 받은 추천 다시 보기 + 남은 횟수 (#191). 읽기만 하고 횟수를 쓰지 않는다.
 * 저장하지 않는 값: reasons는 빈 배열, 옷 순서는 추천 당시 순서가 아니라 상의·하의 먼저 + 기본 옷은 뒤.
 * 지운 옷은 남기고 preview_url만 null (프론트가 "삭제된 이미지" 표시, 캘린더·저장 코디와 같은 규칙).
 */
@Service
public class TodayService {
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    private static final Map<String, String> CATEGORY = Map.of("top", "상의", "bottom", "하의", "outer", "아우터", "dress", "원피스", "layer", "덧입기");
    private final RecommendationRepository store;
    private final FittingBlobs blobs;

    public TodayService(RecommendationRepository store, FittingBlobs blobs) {
        this.store = store;
        this.blobs = blobs;
    }

    public Today today(long userId) {
        var recs = new LinkedHashMap<UUID, Rec>();
        var pending = new LinkedHashMap<UUID, List<String>>();
        for (TodayRow row : store.todaysRecs(userId, store.today())) {
            var rec = recs.computeIfAbsent(row.requestId(), id -> new Rec(id, row.recommendedAt().atZoneSameInstant(SEOUL).toOffsetDateTime(),
                    row.style(), row.selected(), List.of(), new ArrayList<>()));
            pending.putIfAbsent(row.requestId(), row.mockups());
            if (row.itemId() != null) {
                String id = Long.toString(row.itemId());
                rec.items().add(new Item(id, row.name(), row.category(), row.subcategory(), row.color(), row.hex(),
                        row.hasImage() ? "/api/closet/preview?id=" + id : null, false));
            }
        }
        var mocks = new HashMap<String, Item>(); // 같은 기본 옷은 한 번만 찾는다
        boolean[] catalogDown = {false}; // 목록을 못 읽으면 이 조회에서는 다시 읽지 않는다 (기본 옷 수만큼 반복 호출 방지)
        pending.forEach((requestId, ids) -> ids.forEach(id ->
                recs.get(requestId).items().add(mocks.computeIfAbsent(id, key -> mock(key, catalogDown)))));
        return new Today(RecommendationServiceImpl.DAILY_LIMIT, Math.max(0, RecommendationServiceImpl.DAILY_LIMIT - recs.size()),
                List.copyOf(recs.values()));
    }

    /** 기본 옷 화면용 값 (추천 응답과 같은 모양). 목록을 못 읽거나 목록에서 빠진 옷은 id로 만든 값 (이름·색 없음). */
    private Item mock(String id, boolean[] catalogDown) {
        FittingBlobs.Mockup found = null;
        if (!catalogDown[0]) {
            try {
                found = blobs.mockup(id).orElse(null);
            } catch (RuntimeException ex) {
                catalogDown[0] = true;
            }
        }
        if (found != null) {
            return new Item(id, found.color() + " " + found.subcategory(), found.category(), found.subcategory(), found.color(), found.hex(),
                    "/api/closet/mockup?key=" + found.key(), true);
        }
        String path = id.substring("mock:".length());
        return new Item(id, null, CATEGORY.get(path.substring(0, Math.max(0, path.indexOf('/')))), null, null, null,
                "/api/closet/mockup?key=mockups/v1/" + path + ".webp", true);
    }

    public record Today(int limit, int remaining, List<Rec> recommendations) { }

    public record Rec(UUID requestId, OffsetDateTime recommendedAt, String style, boolean selected, List<String> reasons, List<Item> items) { }
}
