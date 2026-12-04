package com.clueless.closet.service;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Async;
import org.springframework.scheduling.annotation.EnableAsync;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@EnableAsync
@EnableScheduling
@ConditionalOnProperty(name = "naver.shopping-insight.enabled", havingValue = "true")
class FashionTrendRefresh {

    private final FashionTrendService trends;

    FashionTrendRefresh(FashionTrendService trends) {
        this.trends = trends;
    }

    // 시작과 배치 모두 같은 갱신을 사용하며, 기동과 다른 스케줄러 작업을 막지 않는다.
    @Async
    @EventListener(ApplicationReadyEvent.class)
    @Scheduled(cron = "0 0 6 * * *", zone = FashionTrendService.ZONE)
    public void refresh() {
        trends.refresh();
    }
}
