package com.clueless.closet.service;

import java.net.URI;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.http.HttpStatus;
import org.springframework.test.util.ReflectionTestUtils;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;

class GarmentAnalysisClientPolicyTest {

    private static final String DEV_BASE = "http://172.16.0.4:8000";
    private static final String ANALYZE_PATH = "/v1/garments/analyze";
    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withInitializer(context -> {
                var sources = context.getEnvironment().getPropertySources();
                sources.remove(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME);
                sources.remove(StandardEnvironment.SYSTEM_PROPERTIES_PROPERTY_SOURCE_NAME);
            })
            .withBean(ObjectMapper.class, JsonMapper::new)
            .withUserConfiguration(GarmentAnalysisClient.class)
            .withPropertyValues("ML_API_KEY=synthetic-test-key", "ML_API_URL=" + DEV_BASE);

    @Test
    void allowsOnlyExactDevBaseWithDevAsTheOnlyActiveProfile() {
        runner.withPropertyValues("spring.profiles.active=dev").run(context ->
                assertThat(endpoint(context.getBean(GarmentAnalysisClient.class)))
                        .isEqualTo(URI.create(DEV_BASE + ANALYZE_PATH)));
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "prod", "production", "dev-no-ca", "dev,prod", "production,dev", "dev,dev-no-ca"})
    void deniesDevBaseWithoutExplicitDevOnlyActivation(String profiles) {
        runner.withPropertyValues("spring.profiles.default=dev", "spring.profiles.active=" + profiles)
                .run(context -> assertDenied(context.getBean(GarmentAnalysisClient.class)));
    }

    @ParameterizedTest
    @ValueSource(strings = {"http://172.16.0.5:8000", "http://172.16.0.4", "http://172.16.0.4:8001",
            "http://172.16.0.4:8000/", "http://172.16.0.4:8000/ml", "http://172.16.0.4:8000?x=1",
            "http://172.16.0.4:8000#fragment", "http://user@172.16.0.4:8000", "http://example.invalid:8000"})
    void deniesEveryOtherNonLoopbackHttpBaseEvenInDev(String base) {
        runner.withPropertyValues("spring.profiles.active=dev", "ML_API_URL=" + base)
                .run(context -> assertDenied(context.getBean(GarmentAnalysisClient.class)));
    }

    @ParameterizedTest
    @CsvSource({"https://example.invalid/ml/, https://example.invalid/ml", "http://localhost:8000, http://127.0.0.1:8000",
            "http://127.0.0.1:8000, http://127.0.0.1:8000", "http://[::1]:8000, http://[::1]:8000"})
    void preservesHttpsAndLoopbackInProduction(String base, String expectedBase) {
        runner.withPropertyValues("spring.profiles.active=prod", "ML_API_URL=" + base)
                .run(context -> assertThat(endpoint(context.getBean(GarmentAnalysisClient.class)))
                        .isEqualTo(URI.create(expectedBase + ANALYZE_PATH)));
    }

    private static void assertDenied(GarmentAnalysisClient client) {
        assertThat(endpoint(client)).isNull();
        assertThat(client.analyze(new byte[0], "png").status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
    }

    private static URI endpoint(GarmentAnalysisClient client) {
        return (URI) ReflectionTestUtils.getField(client, "endpoint");
    }
}
