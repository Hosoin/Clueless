package com.clueless.closet.service;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.Test;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.core.env.MapPropertySource;
import org.springframework.scheduling.annotation.ScheduledAnnotationBeanPostProcessor;
import org.springframework.scheduling.config.CronTask;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;

class FashionTrendRefreshTest {

    @Test
    void enabledJobSchedulesDailyAndCallsSameRefreshAsAsyncStartup() throws Exception {
        var calls = new CountDownLatch(2);
        var refreshThread = new AtomicReference<Thread>();
        var trends = mock(FashionTrendService.class);
        doAnswer(call -> {
            refreshThread.set(Thread.currentThread());
            calls.countDown();
            return null;
        }).when(trends).refresh();
        try (var context = new AnnotationConfigApplicationContext()) {
            context.getEnvironment().getPropertySources().addFirst(new MapPropertySource("test",
                    java.util.Map.of("naver.shopping-insight.enabled", "true")));
            context.registerBean(FashionTrendService.class, () -> trends);
            context.register(FashionTrendRefresh.class);
            context.refresh();
            var scheduled = context.getBean(ScheduledAnnotationBeanPostProcessor.class).getScheduledTasks();
            assertThat(scheduled).singleElement().satisfies(task -> {
                var cron = (CronTask) task.getTask();
                assertThat(cron.getExpression()).isEqualTo("0 0 6 * * *");
                cron.getRunnable().run();
            });
            context.publishEvent(mock(ApplicationReadyEvent.class));
            assertThat(calls.await(5, TimeUnit.SECONDS)).isTrue();
            assertThat(refreshThread.get()).isNotSameAs(Thread.currentThread());
        }
    }
}
