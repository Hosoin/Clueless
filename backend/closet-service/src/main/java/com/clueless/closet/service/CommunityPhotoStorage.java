package com.clueless.closet.service;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.time.Duration;
import java.util.UUID;
import java.util.regex.Matcher;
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
import com.azure.storage.blob.models.BlobRequestConditions;
import com.azure.storage.blob.models.BlobStorageException;
import com.azure.storage.blob.options.BlobDownloadStreamOptions;
import com.azure.storage.blob.options.BlobParallelUploadOptions;
import org.apache.tika.io.TikaInputStream;
import org.apache.tika.metadata.Metadata;
import org.apache.tika.mime.MimeTypes;
import org.apache.tika.parser.ParseContext;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import static org.springframework.util.StringUtils.hasText;

@Component
public class CommunityPhotoStorage {
    private static final String CONTAINER = "community-images";
    private static final int MAX_BYTES = 5 * 1024 * 1024;
    private static final Duration READ_TIMEOUT = Duration.ofSeconds(10);
    private static final Duration WRITE_TIMEOUT = Duration.ofSeconds(30);
    private static final String SUBTYPE = "[a-z0-9][a-z0-9._+-]{0,126}";
    private static final Pattern IMAGE_SUBTYPE = Pattern.compile(SUBTYPE);
    private static final Pattern KEY = Pattern.compile("([1-9][0-9]{0,18})/ootd/"
            + "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.(" + SUBTYPE + ")");
    private static final MimeTypes TYPES = MimeTypes.getDefaultMimeTypes();

    private final BlobContainerClient container;

    @Autowired
    public CommunityPhotoStorage(@Value("${AZURE_STORAGE_CONNECTION_STRING:}") String connectionString) {
        this.container = configuredContainer(connectionString);
    }

    private static BlobContainerClient configuredContainer(String connectionString) {
        try {
            return hasText(connectionString) ? new BlobServiceClientBuilder().connectionString(connectionString)
                    .httpLogOptions(new HttpLogOptions().setLogLevel(HttpLogDetailLevel.NONE))
                    .buildClient().getBlobContainerClient(CONTAINER) : null;
        } catch (RuntimeException ex) {
            // A broken optional community configuration must not fail startup for other APIs.
            return null;
        }
    }

    public String upload(long userId, MultipartFile photo) {
        if (userId <= 0 || photo == null || photo.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        if (photo.getSize() > MAX_BYTES) {
            throw new ResponseStatusException(HttpStatus.CONTENT_TOO_LARGE);
        }
        byte[] bytes;
        try (var input = photo.getInputStream()) {
            bytes = input.readNBytes(MAX_BYTES + 1);
        } catch (IOException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        if (bytes.length > MAX_BYTES) {
            throw new ResponseStatusException(HttpStatus.CONTENT_TOO_LARGE);
        }
        if (bytes.length == 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        }
        MediaType type = detectImage(bytes);
        if (type == null || !matchesDeclaredType(type, photo.getContentType())) {
            throw new ResponseStatusException(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
        }
        String key = userId + "/ootd/" + UUID.randomUUID() + "." + type.getSubtype();
        try {
            var options = new BlobParallelUploadOptions(BinaryData.fromBytes(bytes))
                    .setHeaders(new BlobHttpHeaders().setContentType(type.toString()))
                    .setRequestConditions(new BlobRequestConditions().setIfNoneMatch("*"));
            privateContainer().getBlobClient(key).uploadWithResponse(options, WRITE_TIMEOUT, Context.NONE);
            return key;
        } catch (RuntimeException ex) {
            throw storageError(ex);
        }
    }

    public byte[] read(long ownerId, String key) {
        MediaType type = mediaType(key);
        if (!key.startsWith(ownerId + "/")) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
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
                if (length > MAX_BYTES - buffer.size()) {
                    throw new ImageTooLargeException();
                }
            }
        };
        try {
            var options = new BlobDownloadStreamOptions().setRange(new BlobRange(0, (long) MAX_BYTES + 1));
            privateContainer().getBlobClient(key).downloadStreamWithResponse(limited, options, READ_TIMEOUT, Context.NONE);
        } catch (RuntimeException ex) {
            if (ex instanceof UncheckedIOException io && io.getCause() instanceof ImageTooLargeException) {
                throw new ResponseStatusException(HttpStatus.CONTENT_TOO_LARGE);
            }
            if (ex instanceof BlobStorageException blob && blob.getStatusCode() == 404
                    && BlobErrorCode.BLOB_NOT_FOUND.equals(blob.getErrorCode())) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND);
            }
            throw storageError(ex);
        }
        byte[] bytes = buffer.toByteArray();
        if (!type.equals(detectImage(bytes))) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
        }
        return bytes;
    }

    public void discard(String key) {
        if (keyMatch(key) == null) {
            return;
        }
        try {
            privateContainer().getBlobClient(key).deleteIfExistsWithResponse(null, null, READ_TIMEOUT, Context.NONE);
        } catch (RuntimeException ignored) {
            // Best effort for a blob the database no longer references.
        }
    }

    public static MediaType mediaType(String key) {
        Matcher match = keyMatch(key);
        if (match == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        return new MediaType("image", match.group(2));
    }

    private static Matcher keyMatch(String key) {
        if (key != null) {
            var match = KEY.matcher(key);
            if (match.matches()) {
                try {
                    Long.parseLong(match.group(1));
                    return match;
                } catch (NumberFormatException ignored) {
                    // Blob keys can only use IDs the database can store.
                }
            }
        }
        return null;
    }

    private BlobContainerClient privateContainer() {
        if (container == null || container.getPropertiesWithResponse(null, READ_TIMEOUT, Context.NONE)
                .getValue().getBlobPublicAccess() != null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        return container;
    }

    private static ResponseStatusException storageError(RuntimeException ex) {
        if (ex instanceof ResponseStatusException status) {
            return status;
        }
        if (ex instanceof BlobStorageException blob && BlobErrorCode.CONTAINER_NOT_FOUND.equals(blob.getErrorCode())) {
            return new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        return new ResponseStatusException(HttpStatus.BAD_GATEWAY);
    }

    private static final class ImageTooLargeException extends IOException {
    }

    // shortcut: identify MIME only; add per-format decoding when full payload validation is required.
    private static MediaType detectImage(byte[] bytes) {
        try (var input = TikaInputStream.get(bytes)) {
            var context = new ParseContext();
            var type = TYPES.detect(input, Metadata.newInstance(context), context);
            return "image".equals(type.getType()) && IMAGE_SUBTYPE.matcher(type.getSubtype()).matches()
                    ? new MediaType("image", type.getSubtype()) : null;
        } catch (IOException ex) {
            return null;
        }
    }

    private static boolean matchesDeclaredType(MediaType type, String declared) {
        if (!hasText(declared)) {
            return true;
        }
        var claimed = org.apache.tika.mime.MediaType.parse(declared);
        if (claimed == null) {
            return false;
        }
        if (org.apache.tika.mime.MediaType.OCTET_STREAM.equals(claimed.getBaseType())) {
            return true;
        }
        var detected = org.apache.tika.mime.MediaType.parse(type.toString());
        return detected.equals(TYPES.getMediaTypeRegistry().normalize(claimed.getBaseType()));
    }
}
