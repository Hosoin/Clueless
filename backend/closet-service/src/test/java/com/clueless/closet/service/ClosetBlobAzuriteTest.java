package com.clueless.closet.service;

import java.util.Base64;

import com.azure.storage.blob.BlobServiceClientBuilder;
import com.azure.core.util.BinaryData;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.http.MediaType;

import static org.assertj.core.api.Assertions.assertThat;

// Opt in only with a throwaway Azurite emulator on loopback (docker run -p 127.0.0.1:<port>:10000 azurite), never a real account.
@EnabledIfEnvironmentVariable(named = "CLOSET_AZURITE_BLOB_PORT", matches = "[0-9]+")
class ClosetBlobAzuriteTest {

    private static final byte[] WEBP = Base64.getDecoder().decode("UklGRhwAAABXRUJQVlA4TA8AAAAvAAAAAAcQ/Y/+ByKi/wEA");
    private static final byte[] PNG = Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=");

    @Test
    void confirmCopyAndTidyUploadsAreReadableOnlyUnderTheOwner() {
        // Azurite's published development account key (not a secret).
        String connection = "DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;"
                + "AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==;"
                + "BlobEndpoint=http://127.0.0.1:" + System.getenv("CLOSET_AZURITE_BLOB_PORT") + "/devstoreaccount1;";
        var service = new BlobServiceClientBuilder().connectionString(connection).buildClient();
        var drafts = service.getBlobContainerClient("closet-drafts");
        drafts.createIfNotExists();
        service.getBlobContainerClient("closet-images").createIfNotExists();
        String id = "12345678abcd40128000567890abcdef";
        drafts.getBlobClient(id + ".webp").upload(BinaryData.fromBytes(WEBP), true);

        var blobs = new ClosetPreviewBlobClient(connection, "closet-images", "closet-drafts", null);
        assertThat(blobs.promoteDraft(7, 42, "closet-drafts/" + id + ".webp")).contains("items/7/42.webp");
        assertThat(blobs.promoteDraft(7, 43, "closet-drafts/ffffffffffffffffffffffffffffffff.webp")).isEmpty();
        assertThat(blobs.readPreview(7, "items/7/42.webp").orElseThrow().bytes()).isEqualTo(WEBP);
        assertThat(blobs.readPreview(8, "items/7/42.webp")).isEmpty();

        blobs.upload("items/7/avatar/42.png", PNG, "image/png");
        var avatar = blobs.readPreview(7, "items/7/avatar/42.png").orElseThrow();
        assertThat(avatar.mediaType()).isEqualTo(MediaType.IMAGE_PNG);
        assertThat(service.getBlobContainerClient("closet-images").getBlobClient("items/7/avatar/42.png")
                .getProperties().getContentType()).isEqualTo("image/png");
    }
}
