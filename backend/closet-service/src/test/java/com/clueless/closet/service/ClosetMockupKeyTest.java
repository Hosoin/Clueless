package com.clueless.closet.service;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** 목업 사진은 로그인한 누구나 읽으므로 mockups/ 아래 정해진 모양만 연다 (사용자 사진 경로로 새지 않게). */
class ClosetMockupKeyTest {
    @Test
    void onlyMockupPathsAreReadable() throws Exception {
        var client = new ClosetPreviewBlobClient("", "", "", null);
        assertThat(ClosetPreviewBlobClient.MOCKUP_KEY.matcher("mockups/v1/bottom/denim_black.webp").matches()).isTrue();
        assertThat(ClosetPreviewBlobClient.MOCKUP_KEY.matcher("mockups/v1/top/wide_pants_white.webp").matches()).isTrue();
        for (String bad : new String[] {"items/7/42.webp", "mockups/v1/../items/7/42.webp", "mockups/v1/bottom/denim_red.webp",
                "mockups/v1/manifest.json", "mockups/v1/shoes/sneaker_black.webp", null}) {
            assertThat(client.readMockup(bad)).isEmpty();
        }
    }
}
