package com.clueless.closet.service;

import java.nio.charset.StandardCharsets;
import java.util.List;

import com.azure.storage.blob.BlobServiceClientBuilder;
import com.azure.storage.blob.models.PublicAccessType;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.server.ResponseStatusException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;

// Opt in only with a disposable Azurite instance on loopback, never a real account.
@EnabledIfEnvironmentVariable(named = "CLOSET_AZURITE_BLOB_PORT", matches = "[0-9]+")
class CommunityPhotoAzuriteTest {
    @Test
    void roundTripsPrivateImageAndRejectsPublicAccess() {
        // Azurite's published development account key (not a secret).
        String connection = "DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;"
                + "AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==;"
                + "BlobEndpoint=http://127.0.0.1:" + System.getenv("CLOSET_AZURITE_BLOB_PORT") + "/devstoreaccount1;";
        var container = new BlobServiceClientBuilder().connectionString(connection).buildClient()
                .getBlobContainerClient("community-images");
        var storage = new CommunityPhotoStorage(connection);
        byte[] svg = "<svg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/>".getBytes(StandardCharsets.UTF_8);
        var photo = new MockMultipartFile("photo", "untrusted.bin", "image/svg+xml", svg);

        fails(() -> storage.upload(7, photo), HttpStatus.SERVICE_UNAVAILABLE);
        assertThat(container.exists()).isFalse();
        container.create();
        try {
            assertThat(container.getProperties().getBlobPublicAccess()).isNull();
            String key = storage.upload(7, photo);
            assertThat(key).startsWith("7/ootd/").endsWith(".svg+xml");
            var blob = container.getBlobClient(key);
            assertThat(blob.getProperties().getContentType()).isEqualTo("image/svg+xml");
            assertThat(storage.read(7, key)).isEqualTo(svg);
            fails(() -> storage.read(8, key), HttpStatus.NOT_FOUND);

            container.setAccessPolicy(PublicAccessType.BLOB, List.of());
            fails(() -> storage.read(7, key), HttpStatus.SERVICE_UNAVAILABLE);
            fails(() -> storage.upload(7, photo), HttpStatus.SERVICE_UNAVAILABLE);
            storage.discard(key);
            assertThat(blob.exists()).isTrue();

            container.setAccessPolicy(null, List.of());
            storage.discard(key);
            assertThat(blob.exists()).isFalse();
            fails(() -> storage.read(7, key), HttpStatus.NOT_FOUND);
        } finally {
            container.delete();
        }
    }

    private static void fails(Runnable action, HttpStatus status) {
        assertThatExceptionOfType(ResponseStatusException.class).isThrownBy(action::run)
                .satisfies(ex -> assertThat(ex.getStatusCode()).isEqualTo(status));
    }
}
