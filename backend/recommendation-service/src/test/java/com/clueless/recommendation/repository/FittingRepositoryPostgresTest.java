package com.clueless.recommendation.repository;

import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import static org.assertj.core.api.Assertions.assertThat;

// Only runs against an explicitly provisioned disposable loopback database with schema.sql applied.
@EnabledIfEnvironmentVariable(named = "OUTFIT_TEMP_POSTGRES_PORT", matches = "[0-9]+")
class FittingRepositoryPostgresTest {
    private final JdbcClient sql = JdbcClient.create(new DriverManagerDataSource(
            "jdbc:postgresql://127.0.0.1:" + System.getenv("OUTFIT_TEMP_POSTGRES_PORT") + "/be78_fresh", "closet_test", ""));
    private final FittingRepository repo = new FittingRepository(sql);

    @Test
    void jobWaitsForTidyThenRunsWithTokenRetriesAndFinishes() {
        long user = sql.sql("INSERT INTO user_info(auth_provider,provider_user_id,sex) VALUES ('TEST',?,'MALE') RETURNING id")
                .param(UUID.randomUUID().toString()).query(Long.class).single();
        long top = item(user, "상의", "PENDING");
        long pants = item(user, "하의", "NONE");
        assertThat(repo.lockUser(user)).isTrue();
        assertThat(repo.sex(user)).contains("MALE");
        assertThat(repo.items(user, java.util.List.of(top, pants))).hasSize(2);
        assertThat(repo.items(user + 1, java.util.List.of(top))).isEmpty(); // 남의 옷

        var job = UUID.randomUUID();
        repo.insert(job, user, "male", "[{\"id\":\"" + top + "\",\"slot\":\"top\"},{\"id\":\"mock:bottom/denim_black\",\"slot\":null}]", "k1", null);
        assertThat(repo.active(user)).map(FittingRepository.Job::status).contains("PENDING");
        assertThat(repo.usedToday(user)).isEqualTo(1);
        // 상의를 정리 중이면 기다림 (목업 id가 섞여도 쿼리가 깨지지 않음)
        assertThat(repo.waitingForTidy(job)).isTrue();
        assertThat(repo.claim(3, 300, 300)).isEmpty();
        // 오래 기다렸으면(대기 0초) 원래 사진으로 진행
        var first = repo.claim(3, 300, 0).orElseThrow();
        assertThat(first.jobId()).isEqualTo(job);
        assertThat(first.attempts()).isEqualTo(1);
        assertThat(repo.claim(3, 300, 0)).isEmpty(); // 이미 RUNNING
        // 생성 한도(429): 시도를 세지 않고 다시 대기
        assertThat(repo.retry(job, first.token(), true, "BUSY")).isTrue();
        sql.sql("UPDATE closet_items SET tidy_status = 'DONE' WHERE id = ?").param(top).update();
        assertThat(repo.waitingForTidy(job)).isFalse();
        var second = repo.claim(3, 300, 300).orElseThrow();
        assertThat(second.attempts()).isEqualTo(1);
        assertThat(repo.finish(job, first.token(), true, null, "fittings/x.webp", true, "f3")).isFalse(); // 늦게 끝난 앞 시도
        assertThat(repo.finish(job, second.token(), true, null, "fittings/" + user + "/" + job + ".webp", true, "f3")).isTrue();
        assertThat(repo.find(user, job)).map(FittingRepository.Job::status).contains("DONE");
        assertThat(repo.find(user + 1, job)).isEmpty();
        assertThat(repo.active(user)).isEmpty();
        assertThat(repo.cachedImage(user, "k1")).contains("fittings/" + user + "/" + job + ".webp");
        assertThat(repo.cachedImage(user + 1, "k1")).isEmpty();

        // ML 프롬프트가 바뀌어(가장 최근에 새로 만든 사진이 f4) 예전 버전(f3) 사진은 다시 쓰지 않음
        var newer = UUID.randomUUID();
        repo.insert(newer, user, "male", "[]", "k-other", null);
        sql.sql("UPDATE public.outfit_fittings SET status = 'DONE', passed = true, image_blob = 'fittings/n.webp', prompt_version = 'f4', finished_at = clock_timestamp() + interval '1 second' WHERE job_id = ?").param(newer).update();
        assertThat(repo.cachedImage(user, "k1")).isEmpty();
        assertThat(repo.cachedImage(user, "k-other")).contains("fittings/n.webp");
        sql.sql("UPDATE public.outfit_fittings SET prompt_version = 'f4' WHERE job_id = ?").param(job).update();

        // 같은 코디를 저장 사진으로 → DONE, 한도에 안 셈
        var again = UUID.randomUUID();
        repo.insert(again, user, "male", "[]", "k1", "fittings/" + user + "/" + job + ".webp");
        assertThat(repo.find(user, again)).map(FittingRepository.Job::status).contains("DONE");
        assertThat(repo.usedToday(user)).isEqualTo(2);

        // 시도를 다 쓴 작업은 FAILED(마지막 오류), 실패는 한도에 안 셈
        var failing = UUID.randomUUID();
        repo.insert(failing, user, "male", "[{\"id\":\"" + pants + "\"}]", "k2", null);
        sql.sql("UPDATE public.outfit_fittings SET attempts = 3, error_code = 'TIMEOUT' WHERE job_id = ?").param(failing).update();
        assertThat(repo.failExpired(3, 300, 600)).isEqualTo(1);
        assertThat(repo.find(user, failing)).map(FittingRepository.Job::errorCode).contains("TIMEOUT");
        assertThat(repo.usedToday(user)).isEqualTo(2);
    }

    private long item(long user, String category, String tidy) {
        return sql.sql("INSERT INTO closet_items(user_id,category,color,status,image_blob,tidy_status) VALUES (?,?,'블랙','CONFIRMED','items/1/a.webp',?) RETURNING id")
                .params(user, category, tidy).query(Long.class).single();
    }
}
