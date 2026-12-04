package com.clueless.recommendation.controller;

import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.UUID;
import java.util.regex.Pattern;

import com.clueless.recommendation.service.ClosetBridge;
import com.clueless.recommendation.service.FittingBlobs;
import com.clueless.recommendation.service.FittingService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.ObjectReader;

import static org.springframework.http.HttpStatus.*;

/** 가상 피팅 (#150): 요청 → jobId → 3초마다 상태 확인 → DONE이면 사진. 로그인 쿠키 + X-CSRF-TOKEN. */
@RestController
@RequestMapping("/api/outfits/fitting")
public class FittingController {

    private static final int MAX_BODY_BYTES = 4096;
    private static final Pattern ID = Pattern.compile("[1-9][0-9]{0,18}");
    private static final Pattern JOB_ID = Pattern.compile("[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}");
    private final ClosetBridge closet;
    private final FittingService fittings;
    private final ObjectReader json;

    public FittingController(ClosetBridge closet, FittingService fittings, ObjectMapper mapper) {
        this.closet = closet;
        this.fittings = fittings;
        this.json = mapper.reader(DeserializationFeature.FAIL_ON_TRAILING_TOKENS, DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY);
    }

    /**
     * {"items":[{"id":"42","slot":"top","role":"겉"},…], "avatar":"female"|"male"(선택)}. role: 추천 응답 roles 값(이너·겉, 선택). 같은 코디를 전에 만들었으면 200 DONE, 아니면 202.
     */
    @PostMapping(consumes = MediaType.APPLICATION_JSON_VALUE, produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<FittingService.Status> request(HttpServletRequest request) throws IOException {
        long userId = closet.requireUser(request);
        var bytes = request.getInputStream().readNBytes(MAX_BODY_BYTES + 1);
        if (bytes.length > MAX_BODY_BYTES) {
            throw new ResponseStatusException(CONTENT_TOO_LARGE, "REQUEST_TOO_LARGE");
        }
        JsonNode input;
        try {
            input = json.readTree(bytes);
        } catch (JacksonException ex) {
            throw OutfitController.invalid();
        }
        if (input == null || !input.isObject() || input.properties().stream()
                .anyMatch(e -> !e.getKey().equals("items") && !e.getKey().equals("avatar"))) {
            throw OutfitController.invalid();
        }
        String avatar = null;
        var avatarNode = input.path("avatar");
        if (!avatarNode.isMissingNode() && !avatarNode.isNull()) {
            if (!avatarNode.isString() || !(avatarNode.stringValue().equals("female") || avatarNode.stringValue().equals("male"))) {
                throw OutfitController.invalid();
            }
            avatar = avatarNode.stringValue();
        }
        var itemsNode = input.path("items");
        if (!itemsNode.isArray() || itemsNode.isEmpty() || itemsNode.size() > FittingService.MAX_ITEMS) {
            throw OutfitController.invalid();
        }
        var items = new LinkedHashMap<String, FittingService.Spec>();
        for (var item : itemsNode) {
            if (!item.isObject() || item.properties().stream().anyMatch(e -> !FittingService.ITEM_KEYS.contains(e.getKey()))) {
                throw OutfitController.invalid();
            }
            String id = id(item.path("id"));
            var slotNode = item.path("slot");
            String slot = null;
            if (!slotNode.isMissingNode() && !slotNode.isNull()) {
                if (!slotNode.isString() || !FittingService.SLOTS.contains(slotNode.stringValue())) {
                    throw OutfitController.invalid();
                }
                slot = slotNode.stringValue();
            }
            if (items.containsKey(id)) {
                throw OutfitController.invalid(); // 같은 옷 두 번
            }
            var roleNode = item.path("role");
            String role = null;
            if (!roleNode.isMissingNode() && !roleNode.isNull()) {
                if (!roleNode.isString() || !FittingService.ROLES.contains(roleNode.stringValue())) {
                    throw OutfitController.invalid();
                }
                role = roleNode.stringValue();
            }
            items.put(id, new FittingService.Spec(slot, role));
        }
        var status = fittings.request(userId, items, avatar);
        return ResponseEntity.status(status.done() ? OK : ACCEPTED).cacheControl(CacheControl.noStore()).body(status);
    }

    @GetMapping(path = "/{jobId}", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<FittingService.Status> status(@PathVariable("jobId") String jobId, HttpServletRequest request) {
        long userId = closet.requireSessionUser(request); // 읽기라 CSRF 없이 세션만 (FE는 GET에 CSRF를 안 붙임)
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(fittings.status(userId, jobId(jobId)));
    }

    @GetMapping(path = "/{jobId}/image")
    public ResponseEntity<byte[]> image(@PathVariable("jobId") String jobId, HttpServletRequest request) {
        long userId = closet.requireSessionUser(request); // <img src>는 헤더를 못 보내므로 세션만
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(MediaType.valueOf("image/webp"))
                .header("X-Content-Type-Options", "nosniff").body(fittings.image(userId, jobId(jobId)));
    }

    /** 옷 id(숫자·숫자 문자열) 또는 기본 옷 id("mock:bottom/denim_black"). 숫자는 "42" 모양으로 맞춘다. */
    private static String id(JsonNode node) {
        if (node.isIntegralNumber() && node.canConvertToLong() && node.longValue() > 0) {
            return Long.toString(node.longValue());
        }
        if (node.isString() && ID.matcher(node.stringValue()).matches()) {
            return Long.toString(Long.parseLong(node.stringValue()));
        }
        if (node.isString() && FittingBlobs.MOCK_ID.matcher(node.stringValue()).matches()) {
            return node.stringValue();
        }
        throw OutfitController.invalid();
    }

    private static UUID jobId(String value) {
        if (!JOB_ID.matcher(value).matches()) {
            throw new ResponseStatusException(NOT_FOUND, "FITTING_NOT_FOUND");
        }
        return UUID.fromString(value);
    }
}
