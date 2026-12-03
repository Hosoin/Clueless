package com.clueless.recommendation.service;

import java.io.ByteArrayOutputStream;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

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
import org.springframework.beans.factory.annotation.Value;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Component;

import static org.springframework.util.StringUtils.hasText;

/**
 * 가상 피팅용 Blob: ML이 옷 사진을 읽을 짧은 링크(SAS) 발급, 결과 사진 저장·읽기.
 * 옷 사진 경로는 closet_items의 값 그대로: "closet-drafts/{id}.webp"(임시 크롭) 또는 "items/{user}/…"(등록 의류 컨테이너).
 * 설정: AZURE_STORAGE_CONNECTION_STRING(계정 키 포함, SAS 발급에 필요), BLOB_CONTAINER_NAME, BLOB_DRAFTS_CONTAINER.
 */
@Component
public class FittingBlobs {

    static final int MAX_IMAGE_BYTES = 10 * 1024 * 1024;
    private static final Duration TIMEOUT = Duration.ofSeconds(20);
    private static final Duration LINK_LIFETIME = Duration.ofMinutes(10); // ML이 바로 읽는다 (생성 15~20초)
    private static final Pattern DRAFT = Pattern.compile("closet-drafts/([0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\\.webp");
    private static final Pattern ITEM_KEY = Pattern.compile("(items/[0-9]+/|[0-9]+/items/)[A-Za-z0-9._/-]+");
    public static final Pattern MOCK_ID = Pattern.compile("mock:(top|bottom|outer|dress|layer)/[a-z][a-z_]{0,40}_(white|black)");
    private static final Pattern MOCKUP_KEY = Pattern.compile("mockups/v[0-9]{1,3}/(top|bottom|outer|dress|layer)/[a-z][a-z_]{0,40}_(white|black)\\.webp");
    private static final String MANIFEST = "mockups/v1/manifest.json"; // ML ml/mockups.py와 같은 목록
    private final Map<String, Mockup> mockups = new ConcurrentHashMap<>();
    private final ObjectMapper mapper;
    private final BlobContainerClient items;
    private final BlobContainerClient drafts;

    public FittingBlobs(@Value("${AZURE_STORAGE_CONNECTION_STRING:}") String connection,
            @Value("${BLOB_CONTAINER_NAME:}") String itemContainer, @Value("${BLOB_DRAFTS_CONTAINER:}") String draftContainer,
            ObjectMapper mapper) {
        this.mapper = mapper;
        var client = hasText(connection) ? new BlobServiceClientBuilder().connectionString(connection)
                .httpLogOptions(new HttpLogOptions().setLogLevel(HttpLogDetailLevel.NONE)).buildClient() : null;
        this.items = client != null && hasText(itemContainer) ? client.getBlobContainerClient(itemContainer) : null;
        this.drafts = client != null && hasText(draftContainer) ? client.getBlobContainerClient(draftContainer) : null;
    }

    public boolean enabled() {
        return items != null && drafts != null;
    }

    /** 옷 사진을 ML이 읽을 10분짜리 읽기 링크. 경로 모양이 다르면 빈 값. */
    public Optional<String> readLink(String key) {
        if (key == null) {
            return Optional.empty();
        }
        BlobContainerClient container;
        String name;
        var draft = DRAFT.matcher(key);
        if (draft.matches()) {
            container = drafts;
            name = draft.group(1) + ".webp";
        } else if ((ITEM_KEY.matcher(key).matches() || MOCKUP_KEY.matcher(key).matches()) && !key.contains("..")) {
            container = items;
            name = key;
        } else {
            return Optional.empty();
        }
        if (container == null) {
            return Optional.empty();
        }
        var blob = container.getBlobClient(name);
        var sas = new BlobServiceSasSignatureValues(OffsetDateTime.now(ZoneOffset.UTC).plus(LINK_LIFETIME),
                new BlobSasPermission().setReadPermission(true)).setProtocol(SasProtocol.HTTPS_ONLY);
        return Optional.of(blob.getBlobUrl() + "?" + blob.generateSas(sas));
    }

    /** 결과 사진 저장 (등록 의류 컨테이너의 fittings/{user}/{job}-{token}.webp). 시도마다 경로가 달라 늦게 끝난 앞 시도가 덮어쓰지 못한다. */
    public String saveResult(long userId, String jobId, String token, byte[] webp) {
        String key = "fittings/" + userId + "/" + jobId + "-" + token + ".webp";
        var options = new BlobParallelUploadOptions(BinaryData.fromBytes(webp)).setHeaders(new BlobHttpHeaders().setContentType("image/webp"));
        items.getBlobClient(key).uploadWithResponse(options, TIMEOUT, Context.NONE);
        return key;
    }

    /** 쓰이지 않게 된 결과 사진을 지운다 (없거나 실패해도 조용히). */
    public void deleteQuietly(String key) {
        if (items == null || key == null || !key.startsWith("fittings/")) {
            return;
        }
        try {
            items.getBlobClient(key).deleteIfExists();
        } catch (RuntimeException ignored) {
            // DB가 가리키지 않는 파일이라 화면에 쓰이지 않는다
        }
    }

    /** 결과 사진 읽기 (없으면 빈 값). 10MB를 넘으면 오류. */
    public Optional<byte[]> readResult(String key) {
        if (items == null || key == null || !key.startsWith("fittings/")) {
            return Optional.empty();
        }
        var out = new ByteArrayOutputStream();
        try {
            items.getBlobClient(key).downloadStreamWithResponse(out,
                    new BlobDownloadStreamOptions().setRange(new BlobRange(0, (long) MAX_IMAGE_BYTES + 1)), TIMEOUT, Context.NONE);
        } catch (BlobStorageException ex) {
            if (ex.getStatusCode() == 404 && BlobErrorCode.BLOB_NOT_FOUND.equals(ex.getErrorCode())) {
                return Optional.empty();
            }
            throw ex;
        }
        if (out.size() > MAX_IMAGE_BYTES) {
            throw new IllegalStateException("Fitting image exceeds limit");
        }
        return Optional.of(out.toByteArray());
    }

    /** 기본 옷(목업) 정보. 처음 찾을 때 manifest.json을 한 번 읽어 둔다 (없거나 못 읽으면 빈 값). */
    public Optional<Mockup> mockup(String id) {
        if (id == null || !MOCK_ID.matcher(id).matches() || items == null) {
            return Optional.empty();
        }
        if (mockups.isEmpty()) {
            var out = new ByteArrayOutputStream();
            items.getBlobClient(MANIFEST).downloadStreamWithResponse(out,
                    new BlobDownloadStreamOptions().setRange(new BlobRange(0, 1024L * 1024)), TIMEOUT, Context.NONE);
            for (JsonNode m : mapper.readTree(out.toByteArray()).path("items")) {
                String key = m.path("key").asString("");
                if (MOCK_ID.matcher(m.path("id").asString("")).matches() && MOCKUP_KEY.matcher(key).matches()) {
                    mockups.put(m.path("id").asString(), new Mockup(m.path("id").asString(), key, m.path("category").asString(null),
                            m.path("subcategory").asString(null), m.path("color").asString(null), m.path("sleeve").asString(null), m.path("hex").asString(null)));
                }
            }
        }
        return Optional.ofNullable(mockups.get(id));
    }

    public record Mockup(String id, String key, String category, String subcategory, String color, String sleeve, String hex) { }

    static boolean isWebp(byte[] b) {
        return b != null && b.length > 16 && b[0] == 'R' && b[1] == 'I' && b[2] == 'F' && b[3] == 'F'
                && b[8] == 'W' && b[9] == 'E' && b[10] == 'B' && b[11] == 'P' && b[12] == 'V' && b[13] == 'P' && b[14] == '8';
    }
}
