package com.clueless.closet.service;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.net.URI;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.HexFormat;
import java.util.Optional;
import java.util.regex.Pattern;

import com.azure.core.http.HttpClient;
import com.azure.core.http.policy.HttpLogDetailLevel;
import com.azure.core.http.policy.HttpLogOptions;
import com.azure.core.util.BinaryData;
import com.azure.core.util.Context;
import com.azure.storage.blob.BlobContainerClient;
import com.azure.storage.blob.BlobServiceClientBuilder;
import com.azure.storage.blob.models.BlobErrorCode;
import com.azure.storage.blob.models.BlobHttpHeaders;
import com.azure.storage.blob.models.BlobRange;
import com.azure.storage.blob.models.BlobStorageException;
import com.azure.storage.blob.options.BlobDownloadStreamOptions;
import com.azure.storage.blob.options.BlobParallelUploadOptions;
import com.azure.storage.blob.sas.BlobSasPermission;
import com.azure.storage.blob.sas.BlobServiceSasSignatureValues;
import com.azure.storage.common.sas.SasProtocol;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import static org.springframework.util.StringUtils.hasText;

@Component
public class ClosetPreviewBlobClient {

    private static final int MAX_IMAGE_BYTES = 10 * 1024 * 1024;
    private static final Duration DOWNLOAD_TIMEOUT = Duration.ofSeconds(10);
    private static final Duration UPLOAD_TIMEOUT = Duration.ofSeconds(30);
    public static final Pattern MOCKUP_KEY = Pattern.compile("mockups/v[0-9]{1,3}/(top|bottom|outer|dress|layer)/([a-z][a-z_]{0,40})_(white|black)\\.webp");
    private static final Pattern KEY = Pattern.compile("[A-Za-z0-9_-][A-Za-z0-9._-]*(/[A-Za-z0-9_-][A-Za-z0-9._-]*)*");
    private static final String DRAFT_CONTAINER = "closet-drafts";
    // Deployed ML uses uuid4().hex; also accept the canonical hyphenated form without changing the key.
    private static final Pattern DRAFT_KEY = Pattern.compile(DRAFT_CONTAINER
            + "/([0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\\.webp");
    private final BlobContainerClient items;
    private final BlobContainerClient drafts;

    @Autowired
    public ClosetPreviewBlobClient(@Value("${AZURE_STORAGE_CONNECTION_STRING:}") String connectionString,
            @Value("${BLOB_CONTAINER_NAME:}") String itemContainer, @Value("${BLOB_DRAFTS_CONTAINER:}") String draftContainer) {
        this(connectionString, itemContainer, draftContainer, null);
    }

    ClosetPreviewBlobClient(String connectionString, String itemContainer, String draftContainer, HttpClient httpClient) {
        try {
            var client = hasText(connectionString) && (hasText(itemContainer) || hasText(draftContainer))
                    ? new BlobServiceClientBuilder().connectionString(connectionString).httpClient(httpClient)
                            .httpLogOptions(new HttpLogOptions().setLogLevel(HttpLogDetailLevel.NONE)).buildClient()
                    : null;
            items = client != null && hasText(itemContainer) ? client.getBlobContainerClient(itemContainer) : null;
            drafts = client != null && hasText(draftContainer) ? client.getBlobContainerClient(draftContainer) : null;
        } catch (RuntimeException ex) {
            throw new IllegalStateException("Invalid closet preview storage configuration");
        }
    }

    String draftPreviewUrl(String key) {
        var match = DRAFT_KEY.matcher(key);
        if (!match.matches()) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
        }
        if (drafts == null || !DRAFT_CONTAINER.equals(drafts.getBlobContainerName())) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            var blob = drafts.getBlobClient(match.group(1) + ".webp");
            var url = URI.create(blob.getBlobUrl());
            if (!"https".equalsIgnoreCase(url.getScheme()) || url.getHost() == null || url.getRawQuery() != null
                    || url.getRawUserInfo() != null || url.getRawFragment() != null) {
                throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
            }
            var permissions = new BlobSasPermission().setReadPermission(true);
            var sas = new BlobServiceSasSignatureValues(OffsetDateTime.now(ZoneOffset.UTC).plusMinutes(5), permissions)
                    .setProtocol(SasProtocol.HTTPS_ONLY).setContentType("image/webp").setCacheControl("no-store");
            String token;
            try {
                token = blob.generateSas(sas);
            } catch (RuntimeException ex) {
                // A container SAS cannot mint narrower service SAS URLs.
                throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
            }
            var properties = blob.getPropertiesWithResponse(null, DOWNLOAD_TIMEOUT, Context.NONE).getValue();
            if (properties.getBlobSize() <= 0 || properties.getBlobSize() > MAX_IMAGE_BYTES
                    || !"image/webp".equalsIgnoreCase(properties.getContentType())) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
            }
            return url.toASCIIString() + "?" + token;
        } catch (ResponseStatusException ex) {
            throw ex;
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
        }
    }

    public static boolean isPreviewKey(long userId, String key) {
        return key != null && key.length() <= 1024 && KEY.matcher(key).matches()
                && (isItemKey(userId, key) || key.startsWith(userId + "/drafts/") || DRAFT_KEY.matcher(key).matches());
    }

    // Shared previews must be scoped to the owner; ownerless ML draft keys never qualify.
    public static boolean isOwnedPreviewKey(long userId, String key) {
        return isPreviewKey(userId, key) && !DRAFT_KEY.matcher(key).matches();
    }

    private static boolean isItemKey(long userId, String key) {
        return key.startsWith("items/" + userId + "/") || key.startsWith(userId + "/items/");
    }

    public Optional<PreviewImage> readPreview(long userId, String key) {
        if (!isPreviewKey(userId, key)) {
            return Optional.empty();
        }
        BlobContainerClient container;
        var mlKey = DRAFT_KEY.matcher(key);
        boolean mlCrop = mlKey.matches();
        if (mlCrop) {
            // This ownerless key comes only from the DB lookup for the caller's confirmed item.
            container = drafts;
            key = mlKey.group(1) + ".webp";
        } else {
            container = isItemKey(userId, key) ? items : drafts;
        }
        if (container == null || mlCrop && !DRAFT_CONTAINER.equals(container.getBlobContainerName())) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        return download(container, key).map(bytes -> new PreviewImage(imageType(bytes), bytes));
    }

    /** 추천 목업(기본 옷) 사진: 등록 의류 컨테이너의 mockups/v{n}/{종류}/{세부}_{white|black}.webp. 로그인한 누구나 읽음 (사용자 데이터 아님). */
    /** 목업 목록 (mockups/v1/manifest.json, ML ml/mockups.py와 같음). 저장소 설정이 없거나 없으면 빈 값. */
    public Optional<byte[]> readMockupManifest() {
        return items == null ? Optional.empty() : download(items, "mockups/v1/manifest.json");
    }

    public Optional<PreviewImage> readMockup(String key) {
        if (key == null || !MOCKUP_KEY.matcher(key).matches()) {
            return Optional.empty();
        }
        if (items == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        return download(items, key).map(bytes -> new PreviewImage(imageType(bytes), bytes));
    }

    public boolean isDraftKey(String key) {
        return key != null && DRAFT_KEY.matcher(key).matches();
    }

    /**
     * 확정할 때 ML 임시 크롭(closet-drafts, 1일 뒤 삭제)을 등록 의류 컨테이너의 {@code items/{user}/{item}.webp}로 복사한다.
     * 임시 크롭이 이미 지워졌으면 빈 값(사진 없이 확정). 저장소 설정·복사 실패는 503이라 확정 트랜잭션도 되돌아간다.
     */
    public Optional<String> promoteDraft(long userId, long itemId, String draftKey) {
        var match = DRAFT_KEY.matcher(draftKey);
        if (!match.matches()) {
            throw new IllegalArgumentException("Not an ML draft key");
        }
        if (items == null || drafts == null || !DRAFT_CONTAINER.equals(drafts.getBlobContainerName())) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        try {
            var bytes = download(drafts, match.group(1) + ".webp");
            if (bytes.isEmpty()) {
                return Optional.empty();
            }
            String key = "items/" + userId + "/" + itemId + ".webp";
            upload(key, bytes.get(), "image/webp");
            return Optional.of(key);
        } catch (ResponseStatusException ex) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
    }

    /** 등록 의류 컨테이너에 쓴다 (정리 사진·아바타 PNG). 키는 {@code items/{user}/…} 안이어야 미리보기로 읽힌다. */
    public void upload(String key, byte[] bytes, String contentType) {
        if (items == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        if (!key.startsWith("items/") || !KEY.matcher(key).matches() || bytes.length == 0 || bytes.length > MAX_IMAGE_BYTES) {
            throw new IllegalArgumentException("Invalid closet image upload");
        }
        try {
            var options = new BlobParallelUploadOptions(BinaryData.fromBytes(bytes))
                    .setHeaders(new BlobHttpHeaders().setContentType(contentType));
            items.getBlobClient(key).uploadWithResponse(options, UPLOAD_TIMEOUT, Context.NONE);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
        }
    }

    /** 등록 의류 컨테이너에서 지운다 (없거나 실패해도 조용히). 쓸모없어진 정리 사진 정리용. */
    public void deleteQuietly(String key) {
        if (items == null || !key.startsWith("items/") || !KEY.matcher(key).matches()) {
            return;
        }
        try {
            items.getBlobClient(key).deleteIfExists();
        } catch (RuntimeException ignored) {
            // 남은 파일은 미리보기에 쓰이지 않는다 (DB가 가리키지 않음)
        }
    }

    private Optional<byte[]> download(BlobContainerClient container, String key) {
        var buffer = new ByteArrayOutputStream();
        var limited = new OutputStream() {
            @Override
            public void write(int value) throws IOException {
                checkLimit(1);
                buffer.write(value);
            }

            @Override
            public void write(byte[] bytes, int offset, int length) throws IOException {
                checkLimit(length);
                buffer.write(bytes, offset, length);
            }

            private void checkLimit(int length) throws IOException {
                if (length > MAX_IMAGE_BYTES + 1 - buffer.size()) {
                    throw new ImageTooLargeException();
                }
            }
        };
        try {
            var options = new BlobDownloadStreamOptions().setRange(new BlobRange(0, (long) MAX_IMAGE_BYTES + 1));
            container.getBlobClient(key).downloadStreamWithResponse(limited, options, DOWNLOAD_TIMEOUT, Context.NONE);
        } catch (BlobStorageException ex) {
            if (ex.getStatusCode() == 404 && BlobErrorCode.BLOB_NOT_FOUND.equals(ex.getErrorCode())) {
                return Optional.empty();
            }
            if (ex.getStatusCode() == 416 && BlobErrorCode.INVALID_RANGE.equals(ex.getErrorCode())) {
                throw new ResponseStatusException(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
            }
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
        } catch (UncheckedIOException ex) {
            throw new ResponseStatusException(ex.getCause() instanceof ImageTooLargeException
                    ? HttpStatus.CONTENT_TOO_LARGE : HttpStatus.BAD_GATEWAY);
        } catch (RuntimeException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
        }
        if (buffer.size() > MAX_IMAGE_BYTES) {
            throw new ResponseStatusException(HttpStatus.CONTENT_TOO_LARGE);
        }
        return Optional.of(buffer.toByteArray());
    }

    /** 미리보기가 내려줄 수 있는 이미지 형식 (아니면 null). AI 정리 결과도 저장 전에 같은 기준으로 확인한다. */
    static MediaType servableType(byte[] bytes) {
        try {
            return imageType(bytes);
        } catch (ResponseStatusException ex) {
            return null;
        }
    }

    // shortcut: signatures identify raster MIME only, decode/re-encode if full file sanitization is required.
    private static MediaType imageType(byte[] bytes) {
        if (bytes.length < 16) {
            throw new ResponseStatusException(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
        }
        String signature = HexFormat.of().formatHex(bytes, 0, Math.min(bytes.length, 16));
        if (signature.startsWith("89504e470d0a1a0a0000000d49484452")) {
            return MediaType.IMAGE_PNG;
        }
        if (signature.startsWith("ffd8ff")) {
            return MediaType.IMAGE_JPEG;
        }
        if (signature.startsWith("52494646") && signature.length() == 32
                && signature.startsWith("57454250565038", 16)
                && (signature.endsWith("20") || signature.endsWith("4c") || signature.endsWith("58"))) {
            return MediaType.valueOf("image/webp");
        }
        throw new ResponseStatusException(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
    }

    private static final class ImageTooLargeException extends IOException {
    }

    public record PreviewImage(MediaType mediaType, byte[] bytes) {
    }
}
