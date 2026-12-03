package com.clueless.closet.service;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.regex.Pattern;
import javax.imageio.ImageIO;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatExceptionOfType;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class CommunityPhotoStorageTest {
    private static final int LIMIT = 5 * 1024 * 1024;
    private static final long OWNER = 9_007_199_254_740_993L;
    private static final String UUID = "12345678-abcd-4012-8000-567890abcdef";
    private static final String GIF_KEY = OWNER + "/ootd/" + UUID + ".gif";
    private static final String CONTAINER = "/test/community-images";
    private static final byte[] SVG = bytes("<?xml version=\"1.0\"?><svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1\" height=\"1\"/>");
    private static final byte[] WEBP = Base64.getDecoder().decode("UklGRhwAAABXRUJQVlA4TA8AAAAvAAAAAAcQ/Y/+ByKi/wEA");

    private final List<Request> requests = new CopyOnWriteArrayList<>();
    private volatile Reply containerReply = new Reply(200, null, null, new byte[0]);
    private volatile Reply blobReply = new Reply(206, null, null, new byte[0]);
    private HttpServer server;
    private CommunityPhotoStorage storage;

    @BeforeEach
    void startBlob() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", this::reply);
        server.start();
        storage = new CommunityPhotoStorage("BlobEndpoint=http://127.0.0.1:" + server.getAddress().getPort()
                + "/test;AccountName=test;AccountKey=" + Base64.getEncoder().encodeToString(new byte[32]));
    }

    @AfterEach
    void stopBlob() {
        if (server != null) {
            server.stop(0);
        }
    }

    @ParameterizedTest
    @CsvSource({"jpeg,jpeg", "png,png", "webp,webp", "gif,gif", "bmp,bmp", "tiff,tiff", "svg,svg+xml"})
    void storesAndReadsDetectedFormatsWithoutTrustingFilenameOrBlobHeader(String format, String subtype) throws IOException {
        byte[] image = switch (format) {
            case "svg" -> SVG;
            case "webp" -> WEBP;
            default -> image(format);
        };
        String mime = "image/" + subtype;
        String key = storage.upload(OWNER, photo("application/octet-stream", image));
        assertThat(key).matches(OWNER + "/ootd/[a-f0-9-]{36}\\." + Pattern.quote(subtype));
        assertThat(CommunityPhotoStorage.mediaType(key).toString()).isEqualTo(mime);
        assertThat(requests).hasSize(2);
        assertThat(requests.getFirst().url()).isEqualTo(CONTAINER + "?restype=container");
        var put = requests.getLast();
        assertThat(put.method()).isEqualTo("PUT");
        assertThat(put.url()).isEqualTo(CONTAINER + "/" + key);
        assertThat(put.contentType()).isEqualTo(mime);
        assertThat(put.condition()).isEqualTo("*");
        assertThat(put.body()).isEqualTo(image);

        blobReply = new Reply(206, null, null, image);
        assertThat(storage.read(OWNER, key)).isEqualTo(image);
        assertThat(requests.getLast().range()).isEqualTo("bytes=0-" + LIMIT);
        assertThat(requests.getLast().url()).isEqualTo(CONTAINER + "/" + key);
    }

    @Test
    void rejectsEmptyNonImagesAndExplicitMimeMismatchesWithoutAzureRequests() throws IOException {
        fails(() -> storage.upload(OWNER, null), HttpStatus.BAD_REQUEST);
        fails(() -> storage.upload(OWNER, photo("image/png", new byte[0])), HttpStatus.BAD_REQUEST);
        fails(() -> storage.upload(0, photo("image/png", image("png"))), HttpStatus.BAD_REQUEST);
        for (String invalid : List.of("not an image", "<html><svg xmlns=\"http://www.w3.org/2000/svg\"/></html>",
                "<?xml version=\"1.0\"?><data/>")) {
            fails(() -> storage.upload(OWNER, photo("image/svg+xml", bytes(invalid))), HttpStatus.UNSUPPORTED_MEDIA_TYPE);
        }
        byte[] gif = image("gif");
        fails(() -> storage.upload(OWNER, photo("image/png", gif)), HttpStatus.UNSUPPORTED_MEDIA_TYPE);
        fails(() -> storage.upload(OWNER, photo("text/html", gif)), HttpStatus.UNSUPPORTED_MEDIA_TYPE);
        assertThat(requests).isEmpty();
    }

    @Test
    void appliesFiveMiBBoundaryToReportedAndActuallyStreamedLengths() throws IOException {
        byte[] exact = Arrays.copyOf(image("gif"), LIMIT);
        byte[] tooLarge = Arrays.copyOf(exact, LIMIT + 1);
        fails(() -> storage.upload(OWNER, photo("image/gif", tooLarge)), HttpStatus.CONTENT_TOO_LARGE);
        var lyingPhoto = mock(MultipartFile.class);
        when(lyingPhoto.getSize()).thenReturn(1L);
        when(lyingPhoto.getInputStream()).thenReturn(new ByteArrayInputStream(tooLarge));
        fails(() -> storage.upload(OWNER, lyingPhoto), HttpStatus.CONTENT_TOO_LARGE);
        assertThat(requests).isEmpty();

        String key = storage.upload(OWNER, photo("image/gif", exact));
        blobReply = new Reply(206, null, null, exact);
        assertThat(storage.read(OWNER, key)).isEqualTo(exact);
        blobReply = new Reply(206, null, null, tooLarge);
        fails(() -> storage.read(OWNER, key), HttpStatus.CONTENT_TOO_LARGE);
        blobReply = new Reply(200, null, null, Arrays.copyOf(tooLarge, LIMIT + 2));
        fails(() -> storage.read(OWNER, key), HttpStatus.CONTENT_TOO_LARGE);
    }

    @Test
    void invalidAndForeignKeysNeverReachAzure() {
        for (String key : Arrays.asList(null, "", "/" + GIF_KEY, "https://example.invalid/" + GIF_KEY,
                GIF_KEY + "?x=y", GIF_KEY + "#fragment", GIF_KEY + "\r\n", GIF_KEY.replace("/ootd/", "/ootd/../"),
                GIF_KEY.replace(".gif", ".%0D%0A"), GIF_KEY.replace(".gif", ".*"), "0" + GIF_KEY,
                GIF_KEY.replace(Long.toString(OWNER), "9223372036854775808"))) {
            fails(() -> storage.read(OWNER, key), HttpStatus.NOT_FOUND);
            fails(() -> CommunityPhotoStorage.mediaType(key), HttpStatus.NOT_FOUND);
            storage.discard(key);
        }
        fails(() -> storage.read(OWNER / 10, GIF_KEY), HttpStatus.NOT_FOUND);
        assertThat(requests).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"blob", "container", "ContainerNotFound"})
    void failsClosedWhenContainerIsNotPrivateOrDoesNotExist(String access) throws IOException {
        containerReply = "ContainerNotFound".equals(access) ? new Reply(404, access, null, new byte[0])
                : new Reply(200, null, access, new byte[0]);
        fails(() -> storage.upload(OWNER, photo("image/gif", image("gif"))), HttpStatus.SERVICE_UNAVAILABLE);
        fails(() -> storage.read(OWNER, GIF_KEY), HttpStatus.SERVICE_UNAVAILABLE);
        storage.discard(GIF_KEY);
        assertThat(requests).hasSize(3).allSatisfy(request -> {
            assertThat(request.method()).isEqualTo("GET");
            assertThat(request.url()).isEqualTo(CONTAINER + "?restype=container");
        });
        fails(() -> new CommunityPhotoStorage("").read(OWNER, GIF_KEY), HttpStatus.SERVICE_UNAVAILABLE);
    }

    @Test
    void mapsReadErrorsAndRejectsBlobWhoseDetectedTypeDoesNotMatchKey() throws IOException {
        blobReply = new Reply(404, "BlobNotFound", null, new byte[0]);
        fails(() -> storage.read(OWNER, GIF_KEY), HttpStatus.NOT_FOUND);
        blobReply = new Reply(403, "AuthenticationFailed", null, new byte[0]);
        fails(() -> storage.read(OWNER, GIF_KEY), HttpStatus.BAD_GATEWAY);
        blobReply = new Reply(206, null, null, SVG);
        fails(() -> storage.read(OWNER, GIF_KEY), HttpStatus.BAD_GATEWAY);
        blobReply = new Reply(206, null, null, bytes("<html>not a GIF</html>"));
        fails(() -> storage.read(OWNER, GIF_KEY), HttpStatus.BAD_GATEWAY);
    }

    @Test
    void discardTargetsOnlyCommunityKeyAndDoesNotMaskStorageFailures() {
        blobReply = new Reply(403, "AuthenticationFailed", null, new byte[0]);
        storage.discard(GIF_KEY);
        assertThat(requests.getLast().method()).isEqualTo("DELETE");
        assertThat(requests.getLast().url()).isEqualTo(CONTAINER + "/" + GIF_KEY);
    }

    private void reply(HttpExchange exchange) throws IOException {
        try (exchange) {
            var headers = exchange.getRequestHeaders();
            var method = exchange.getRequestMethod();
            var uri = exchange.getRequestURI();
            boolean isContainer = "restype=container".equals(uri.getRawQuery());
            requests.add(new Request(method, uri.getPath() + (uri.getRawQuery() == null ? "" : "?" + uri.getRawQuery()),
                    headers.getFirst("x-ms-range"), headers.getFirst("x-ms-blob-content-type"),
                    headers.getFirst("If-None-Match"), exchange.getRequestBody().readAllBytes()));
            var respHeaders = exchange.getResponseHeaders();
            if ("PUT".equals(method)) {
                exchange.sendResponseHeaders(201, -1);
                return;
            }
            var reply = isContainer ? containerReply : blobReply;
            if (reply.access() != null) {
                respHeaders.set("x-ms-blob-public-access", reply.access());
            }
            if (reply.error() != null) {
                respHeaders.set("x-ms-error-code", reply.error());
                respHeaders.set("Content-Type", "application/xml");
            }
            if ("HEAD".equals(method) || "DELETE".equals(method)) {
                exchange.sendResponseHeaders(reply.status(), -1);
                return;
            }
            var body = reply.body();
            if (reply.error() != null) {
                body = bytes("<Error><Code>" + reply.error() + "</Code><Message>upstream-secret</Message></Error>");
            } else {
                respHeaders.set("Content-Type", "text/html");
                if (reply.status() == 206) {
                    respHeaders.set("Content-Range", "bytes 0-" + (body.length - 1) + "/" + body.length);
                }
            }
            exchange.sendResponseHeaders(reply.status(), body.length);
            exchange.getResponseBody().write(body);
        }
    }

    private static void fails(org.assertj.core.api.ThrowableAssert.ThrowingCallable action, HttpStatus status) {
        assertThatExceptionOfType(ResponseStatusException.class).isThrownBy(action).satisfies(ex -> {
            assertThat(ex.getStatusCode()).isEqualTo(status);
            assertThat(ex.getCause()).isNull();
            assertThat(ex.getReason()).isNull();
        });
    }

    private static MockMultipartFile photo(String type, byte[] bytes) {
        return new MockMultipartFile("photo", "misleading.txt", type, bytes);
    }

    private static byte[] image(String format) throws IOException {
        var out = new ByteArrayOutputStream();
        assertThat(ImageIO.write(new BufferedImage(1, 1, BufferedImage.TYPE_INT_RGB), format, out)).isTrue();
        return out.toByteArray();
    }

    private static byte[] bytes(String text) {
        return text.getBytes(StandardCharsets.UTF_8);
    }

    private record Request(String method, String url, String range, String contentType, String condition, byte[] body) { }
    private record Reply(int status, String error, String access, byte[] body) { }
}
