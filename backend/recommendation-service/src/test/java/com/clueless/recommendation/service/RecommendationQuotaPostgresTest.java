package com.clueless.recommendation.service;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import com.clueless.recommendation.client.OutfitMlClient;
import com.clueless.recommendation.mapper.RecommendationMapper;
import com.clueless.recommendation.repository.RecommendationRepository;
import com.clueless.recommendation.service.impl.RecommendationServiceImpl;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

// Only runs against an explicitly provisioned disposable loopback database with schema.sql applied.
@EnabledIfEnvironmentVariable(named = "OUTFIT_TEMP_POSTGRES_PORT", matches = "[0-9]+")
class RecommendationQuotaPostgresTest {
    @Test
    void concurrentSavesRespectDailyLimitAndSelectionIsOwnerScopedAndIdempotent() throws Exception {
        var ds = new DriverManagerDataSource("jdbc:postgresql://127.0.0.1:" + System.getenv("OUTFIT_TEMP_POSTGRES_PORT") + "/be78_fresh", "closet_test", "");
        var sql = JdbcClient.create(ds);
        long owner = user(sql), other = user(sql);
        long item = sql.sql("INSERT INTO closet_items(user_id,category,color,status) VALUES (?,'원피스','블랙','CONFIRMED') RETURNING id").param(owner).query(Long.class).single();
        var json = new JsonMapper();
        try (var ml = mock(OutfitMlClient.class)) {
            when(ml.recommend(any())).thenReturn(json.readTree("{\"outfits\":[{\"items\":[\"" + item + "\"],\"roles\":{},\"template\":\"원피스\",\"score\":1,\"reasons\":[\"테스트\"]}],\"model_version\":\"test\"}"));
            var service = new RecommendationServiceImpl(new RecommendationRepository(sql), new RecommendationMapper(json), ml, new DataSourceTransactionManager(ds));
            Callable<Integer> attempt = () -> {
                try { return service.recommend(owner, null, () -> null).remaining(); }
                catch (ResponseStatusException e) { if (e.getStatusCode().value() != 429) throw e; return -1; }
            };
            try (var pool = Executors.newFixedThreadPool(6)) {
                var jobs = pool.invokeAll(java.util.Collections.nCopies(6, attempt), 20, TimeUnit.SECONDS);
                var counts = new java.util.ArrayList<Integer>(); for (var job : jobs) counts.add(job.get());
                assertThat(counts).containsExactlyInAnyOrder(-1, 0, 1, 2, 3, 4);
            }
            List<UUID> ids = sql.sql("SELECT request_id FROM outfit_recs WHERE user_id=?").param(owner).query(UUID.class).list();
            assertThat(ids).hasSize(5);
            assertThat(sql.sql("SELECT count(*) FROM outfit_recs_items WHERE closet_item_id=?").param(item).query(Integer.class).single()).isEqualTo(5);
            service.select(owner, ids.get(0)); service.select(owner, ids.get(1)); service.select(owner, ids.get(1));
            assertThat(sql.sql("SELECT request_id FROM outfit_recs WHERE user_id=? AND selected_yn='Y'").param(owner).query(UUID.class).list()).containsExactly(ids.get(1));
            assertThatThrownBy(() -> service.select(other, ids.get(1))).isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
            assertThat(sql.sql("SELECT outfit_id FROM saved_outfits WHERE user_id IN (?, ?)")
                    .params(owner, other).query(Long.class).list()).isEmpty();
            assertThat(sql.sql("SELECT count(*) FROM outfit_recs WHERE user_id=?")
                    .param(owner).query(Integer.class).single()).isEqualTo(5);
        }
    }

    @Test
    void concurrentRequestsOfOneUserGetDifferentOutfits() throws Exception {
        var ds = new DriverManagerDataSource("jdbc:postgresql://127.0.0.1:" + System.getenv("OUTFIT_TEMP_POSTGRES_PORT") + "/be78_fresh", "closet_test", "");
        var sql = JdbcClient.create(ds);
        long owner = user(sql);
        sql.sql("UPDATE user_info SET sex = 'MALE' WHERE id = ?").param(owner).update();
        assertThat(new RecommendationRepository(sql).sex(owner)).isEqualTo("MALE");
        long a = sql.sql("INSERT INTO closet_items(user_id,category,color,status) VALUES (?,'원피스','블랙','CONFIRMED') RETURNING id").param(owner).query(Long.class).single();
        long b = sql.sql("INSERT INTO closet_items(user_id,category,color,status) VALUES (?,'원피스','화이트','CONFIRMED') RETURNING id").param(owner).query(Long.class).single();
        var json = new JsonMapper();
        try (var ml = mock(OutfitMlClient.class)) {
            var start = new java.util.concurrent.CountDownLatch(2);
            when(ml.recommend(any())).thenAnswer(i -> { // 두 요청이 모두 ML 응답을 받은 뒤에 저장하러 가게
                start.countDown();
                start.await(10, TimeUnit.SECONDS);
                return json.readTree("{\"outfits\":[{\"items\":[\"" + a + "\"],\"roles\":{},\"template\":\"원피스\",\"reasons\":[\"a\"]},"
                        + "{\"items\":[\"" + b + "\"],\"roles\":{},\"template\":\"원피스\",\"reasons\":[\"b\"]}],\"model_version\":\"test\"}");
            });
            var service = new RecommendationServiceImpl(new RecommendationRepository(sql), new RecommendationMapper(json), ml, new DataSourceTransactionManager(ds));
            Callable<String> attempt = () -> service.recommend(owner, null, () -> null).items().get(0).id();
            try (var pool = Executors.newFixedThreadPool(2)) {
                var jobs = pool.invokeAll(List.of(attempt, attempt), 20, TimeUnit.SECONDS);
                assertThat(List.of(jobs.get(0).get(), jobs.get(1).get())).containsExactlyInAnyOrder(Long.toString(a), Long.toString(b));
            }
        }
    }

    private long user(JdbcClient jdbc) {
        return jdbc.sql("INSERT INTO user_info(auth_provider,provider_user_id) VALUES ('TEST',?) RETURNING id").param(UUID.randomUUID().toString()).query(Long.class).single();
    }
}
