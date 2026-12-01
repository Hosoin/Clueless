package com.clueless.recommendation.repository;

import java.time.OffsetDateTime;

import com.clueless.recommendation.repository.RecommendationRepository.Day;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class RecommendationRepositoryTest {
    @Test
    void kstMidnightMovesQuotaAndSelectionWindowTogether() {
        var before = Day.of(OffsetDateTime.parse("2026-11-30T14:59:59Z"));
        var after = Day.of(OffsetDateTime.parse("2026-11-30T15:00:00Z"));
        assertThat(before.start()).isEqualTo(OffsetDateTime.parse("2026-11-30T00:00:00+09:00"));
        assertThat(before.end()).isEqualTo(after.start());
        assertThat(after.end()).isEqualTo(OffsetDateTime.parse("2026-12-02T00:00:00+09:00"));
    }
}
