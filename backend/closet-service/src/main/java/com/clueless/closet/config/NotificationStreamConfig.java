package com.clueless.closet.config;

import com.clueless.closet.notification.NotificationStreams;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.tomcat.TomcatContextCustomizer;
import org.springframework.context.ApplicationContext;
import org.springframework.context.ApplicationListener;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.event.ContextClosedEvent;

@Configuration(proxyBeanMethods = false)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class NotificationStreamConfig {
    @Bean
    TomcatContextCustomizer notificationSessionLookup(NotificationStreams streams) {
        return streams::useTomcatContext;
    }

    @Bean
    ApplicationListener<ContextClosedEvent> notificationStreamShutdown(ApplicationContext context,
            NotificationStreams streams) {
        return new ApplicationListener<>() {
            @Override
            public void onApplicationEvent(ContextClosedEvent event) {
                if (event.getApplicationContext() == context) {
                    // Context close events precede Boot's web server graceful-shutdown phase.
                    streams.shutdown();
                }
            }

            @Override
            public boolean supportsAsyncExecution() {
                return false;
            }
        };
    }
}
