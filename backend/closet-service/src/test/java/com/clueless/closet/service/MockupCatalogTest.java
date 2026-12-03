package com.clueless.closet.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;
import static org.mockito.Mockito.*;

import java.nio.charset.StandardCharsets;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

/** 목업 목록(manifest)을 못 읽을 때: 화면 조회는 한 번만 시도하고 id로 만든 값을 보여 준다. 복구되면 다시 읽는다. */
class MockupCatalogTest {

    private static final String ID = "mock:bottom/denim_black";
    private static final byte[] MANIFEST = """
            {"items":[{"id":"mock:bottom/denim_black","key":"mockups/v1/bottom/denim_black.webp","color":"블랙","subcategory":"데님","category":"하의"}]}
            """.getBytes(StandardCharsets.UTF_8);
    private final ClosetPreviewBlobClient blobs = mock(ClosetPreviewBlobClient.class);
    private final MockupCatalog catalog = new MockupCatalog(blobs, new JsonMapper());

    @Test
    void failedManifestIsTriedOncePerPauseAndReadsFallBackToTheId() {
        when(blobs.readMockupManifest()).thenThrow(new IllegalStateException("storage down"));
        for (int i = 0; i < 24; i++) { // 저장 코디 12개 × 목업 2개
            assertThat(catalog.describe(ID)).isEqualTo(new MockupCatalog.Mockup(ID, "mockups/v1/bottom/denim_black.webp", null, "하의"));
        }
        verify(blobs, times(1)).readMockupManifest();

        // 쓰기 확인은 쉬는 중에도 지금 읽어 보고, 못 읽으면 503
        assertThatExceptionOfType(ResponseStatusException.class).isThrownBy(() -> catalog.exists(ID))
                .satisfies(ex -> assertThat(ex.getStatusCode().value()).isEqualTo(503));
        verify(blobs, times(2)).readMockupManifest();
    }

    @Test
    void recoversAfterThePauseAndThenKeepsTheList() {
        when(blobs.readMockupManifest()).thenReturn(Optional.empty(), Optional.of(MANIFEST));
        assertThat(catalog.describe(ID).name()).isNull();
        assertThat(catalog.describe(ID).name()).isNull(); // 쉬는 중: 다시 읽지 않는다
        verify(blobs, times(1)).readMockupManifest();

        catalog.retryAt = System.nanoTime() - 1; // 쉬는 시간이 지남
        assertThat(catalog.describe(ID)).isEqualTo(new MockupCatalog.Mockup(ID, "mockups/v1/bottom/denim_black.webp", "블랙 데님", "하의"));
        assertThat(catalog.exists(ID)).isTrue();
        assertThat(catalog.exists("mock:bottom/skirt_black")).isFalse();
        verify(blobs, times(2)).readMockupManifest(); // 읽은 뒤에는 다시 부르지 않는다
    }

    @Test
    void writeCheckReadsRightAwayEvenWhileReadsArePaused() {
        when(blobs.readMockupManifest()).thenReturn(Optional.empty(), Optional.of(MANIFEST));
        catalog.describe(ID); // 실패 → 쉬는 중
        assertThat(catalog.exists(ID)).isTrue(); // 복구됐으면 바로 저장된다
    }
}
