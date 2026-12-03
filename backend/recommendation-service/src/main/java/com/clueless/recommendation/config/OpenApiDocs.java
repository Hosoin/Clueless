package com.clueless.recommendation.config;

import java.util.LinkedHashMap;

import io.swagger.v3.core.util.Json;
import io.swagger.v3.oas.models.Components;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.Operation;
import io.swagger.v3.oas.models.PathItem;
import io.swagger.v3.oas.models.examples.Example;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.media.Content;
import io.swagger.v3.oas.models.media.MediaType;
import io.swagger.v3.oas.models.media.ObjectSchema;
import io.swagger.v3.oas.models.parameters.RequestBody;
import io.swagger.v3.oas.models.responses.ApiResponse;
import io.swagger.v3.oas.models.responses.ApiResponses;
import io.swagger.v3.oas.models.security.SecurityRequirement;
import io.swagger.v3.oas.models.security.SecurityScheme;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Swagger(OpenAPI) 문서. 컨트롤러가 요청 본문을 직접 읽어 springdoc이 형식을 모르므로 예시·오류 코드를 여기 한 곳에 적는다.
 * 계약의 근거는 backend/docs/OUTFIT_API.md. SWAGGER_ENABLED=true일 때만 /swagger/outfits/ui.html 에 열린다.
 */
@Configuration(proxyBeanMethods = false)
public class OpenApiDocs {

    private static final String SESSION = "session";
    private static final String CSRF = "csrf";

    @Bean
    OpenAPI outfitsOpenApi() {
        return new OpenAPI()
                .info(new Info().title("Clueless 코디 추천 API (recommendation-service)").version("dev").description("""
                        옷장 서비스와 같은 로그인 쿠키(`JSESSIONID`)가 필요하다. `X-CSRF-TOKEN` 헤더는 쓰기 요청에만 필요하다.
                        토큰은 옷장 서비스 `GET /api/auth/me` 응답 헤더에서 받아 오른쪽 위 **Authorize**의 `csrf`에 넣는다.
                        오류 본문은 `{"code":"..."}`. 응답 키는 camelCase·snake_case가 섞여 있으니 그대로 쓴다 (OUTFIT_API.md)."""))
                .components(new Components()
                        .addSecuritySchemes(SESSION, new SecurityScheme().type(SecurityScheme.Type.APIKEY)
                                .in(SecurityScheme.In.COOKIE).name("JSESSIONID"))
                        .addSecuritySchemes(CSRF, new SecurityScheme().type(SecurityScheme.Type.APIKEY)
                                .in(SecurityScheme.In.HEADER).name("X-CSRF-TOKEN").description("옷장 서비스 GET /api/auth/me 응답 헤더 값")));
    }

    @Bean
    OpenApiCustomizer outfitOperations() {
        return api -> {
            doc(api, "/api/outfits/recommend", PathItem.HttpMethod.POST, "오늘 코디 추천 (1벌, 하루 5번)", """
                    내 옷장(확정·안 지움·추천 포함 옷)에서 코디 1벌을 추천하고 저장한다. 날씨는 서버가 `location`(기상청 격자)으로 받는다.
                    `style` 생략·null이면 내 선호 스타일, 그것도 없으면 스타일 조건 없이. 본문 4096바이트 이하, 다른 키는 400.
                    `remaining`: 이번 추천 뒤 오늘 남은 횟수 (서울 자정 기준).
                    한 번에 1벌: ML 점수 순 5벌 중 **오늘 이미 보여 준 코디를 뺀** 첫 코디 (탭·`style`마다 그 순위로, 다 봤으면 1순위).
                    옷이 적으면 빈 칸을 기본 옷으로 채운 코디가 나올 수 있다: `items[].mock: true`, `id`는 `mock:…`, `preview_url`은 `/api/closet/mockup?key=…`.""")
                    .requestBody(new RequestBody().required(true).content(new Content().addMediaType("application/json",
                            new MediaType().schema(new ObjectSchema()).example(parse("""
                                    {"location":{"nx":60,"ny":127},"style":"캐주얼"}""")))))
                    .responses(responses(
                            ok("추천 결과 (설명용 예시)", """
                                    {"requestId":"123e4567-e89b-42d3-a456-426614174000",
                                     "items":[{"id":"42","name":"블랙 니트","category":"상의","sub_category":"니트","color":"블랙",
                                               "color_hex":"#1E2235","preview_url":"/api/closet/preview?id=42","mock":false},
                                              {"id":"mock:bottom/denim_black","name":"블랙 데님","category":"하의","sub_category":"데님","color":"블랙",
                                               "color_hex":"#222222","preview_url":"/api/closet/mockup?key=mockups/v1/bottom/denim_black.webp","mock":true}],
                                     "reasons":["체감 4°C라 따뜻한 겉옷을 넣었어요."],"remaining":4,"template":"top+bottom+outer",
                                     "roles":{"42":"이너"},"modelVersion":"garment4_mlp_real"}"""),
                            err("400", "잘못된 본문·격자·스타일", "INVALID_REQUEST"),
                            err("401", "로그인 안 됨", "AUTH_REQUIRED"),
                            err("403", "CSRF 없음·틀림", "FORBIDDEN"),
                            err("409", "추천 중에 고른 옷이 추천 대상에서 빠짐 → 옷장 새로고침 뒤 다시", "CLOSET_CHANGED"),
                            err("413", "본문 4096바이트 초과", "REQUEST_TOO_LARGE"),
                            errs("422", "추천할 수 없음", "EMPTY_CLOSET", "NO_ELIGIBLE_ITEMS", "TOO_MANY_ELIGIBLE_ITEMS", "NO_COMBINATION"),
                            err("429", "오늘 5번 다 씀", "DAILY_LIMIT_REACHED"),
                            err("502", "ML 응답 이상", "ML_BAD_RESPONSE"),
                            errs("503", "ML·DB 사용 불가", "ML_UNAVAILABLE", "DB_UNAVAILABLE", "INVALID_CLOSET_DATA")));
            doc(api, "/api/outfits/today", PathItem.HttpMethod.GET, "오늘 추천 목록과 잔여 횟수", """
                    같은 로그인 세션 쿠키만 필요하다. KST 오늘 본인 추천을 추천 시각 오름차순으로 조회한다.
                    `selected`는 선택 여부(boolean), `style`은 요청 스타일(미지정 시 null), `reasons`는 미저장 시 빈 배열이다.
                    `items`는 추천 응답과 같은 형식이다. 숨김·삭제 의류는 빠지지만 추천과 사용한 횟수는 남는다.
                    011 이전 추천은 옷 ID 순서 뒤에 목업 ID를 붙인다 (원래 순서·목업 상세 복원 불가).""")
                    .responses(responses(
                            ok("오늘 추천", """
                                    {"limit":5,"remaining":4,"recommendations":[{
                                      "requestId":"123e4567-e89b-42d3-a456-426614174000",
                                      "recommendedAt":"2026-12-03T09:30:00+09:00","style":null,"selected":false,
                                      "reasons":[],"items":[{"id":"42","name":"블랙 니트","category":"상의","sub_category":"니트",
                                        "color":"블랙","color_hex":"#1E2235","preview_url":"/api/closet/preview?id=42","mock":false}]}]}"""),
                            err("401", "로그인 안 됨", "AUTH_REQUIRED"),
                            errs("503", "인증 서비스·DB 사용 불가", "SERVICE_UNAVAILABLE", "DB_UNAVAILABLE")));
            doc(api, "/api/outfits/{requestId}/selection", PathItem.HttpMethod.PUT, "오늘 코디로 선택", """
                    본인의 **서울 기준 오늘** 추천만 고를 수 있다. 오늘의 다른 선택은 해제되고, 오늘 캘린더가 이 코디로 바뀐다. 본문 없음.""")
                    .responses(responses(
                            new ApiResponse().description("204 선택됨 (본문 없음)"),
                            err("400", "requestId가 UUID가 아님", "INVALID_REQUEST"),
                            err("401", "로그인 안 됨", "AUTH_REQUIRED"),
                            err("403", "CSRF 없음·틀림", "FORBIDDEN"),
                            err("404", "없거나 남의 추천·오늘 추천이 아님", "RECOMMENDATION_NOT_FOUND"),
                            err("503", "DB 사용 불가", "DB_UNAVAILABLE")));
            doc(api, "/api/outfits/fitting", PathItem.HttpMethod.POST, "가상 피팅 요청 (하루 5장)", """
                    코디 옷을 마네킹에 입힌 사진을 만든다(15~20초, 뒤에서 처리). `jobId`를 받아 `pollAfterMs`마다 상태를 확인한다 (앱은 2분까지).
                    `items`: 1~5벌, `id`(내 확정 옷) + `slot`(추천 응답의 칸, 선택). 하의나 원피스가 꼭 있어야 한다.
                    `avatar`: `female`·`male`, 생략하면 프로필 성별. 옷 사진을 정리 중이면 끝날 때까지 기다린다(최대 5분, 상태의 `waitingFor: "TIDY"`).
                    같은 코디(마네킹·옷·칸·사진)를 전에 만들었으면 바로 **200 DONE** (한도에 안 셈). 진행 중인 작업이 있으면 새로 만들지 않고 그 작업을 돌려준다.""")
                    .requestBody(new RequestBody().required(true).content(new Content().addMediaType("application/json",
                            new MediaType().schema(new ObjectSchema()).example(parse("""
                                    {"items":[{"id":"42","slot":"top"},{"id":"57","slot":"bottom"}],"avatar":"female"}""")))))
                    .responses(responses(
                            ok("같은 코디를 전에 만듦 → 바로 완료", """
                                    {"jobId":"123e4567-e89b-42d3-a456-426614174000","status":"DONE",
                                     "imageUrl":"/api/outfits/fitting/123e4567-e89b-42d3-a456-426614174000/image"}"""),
                            new ApiResponse().description("202 만들기 시작 (또는 진행 중인 작업)").content(new Content().addMediaType("application/json",
                                    new MediaType().schema(new ObjectSchema()).example(parse("""
                                            {"jobId":"123e4567-e89b-42d3-a456-426614174000","status":"PENDING","pollAfterMs":3000}""")))),
                            errs("400", "잘못된 본문 (하의·원피스 없음 포함) / 프로필 성별 없음", "INVALID_REQUEST", "SEX_REQUIRED"),
                            err("401", "로그인 안 됨", "AUTH_REQUIRED"),
                            err("403", "CSRF 없음·틀림", "FORBIDDEN"),
                            err("404", "없거나 남의 옷", "ITEM_NOT_FOUND"),
                            err("422", "사진 없는 옷", "NO_IMAGE"),
                            err("429", "오늘 5장 다 씀 (서울 자정 기준)", "DAILY_LIMIT_REACHED"),
                            errs("503", "피팅 설정 없음·DB 사용 불가", "FITTING_UNAVAILABLE", "DB_UNAVAILABLE")));
            doc(api, "/api/outfits/fitting/{jobId}", PathItem.HttpMethod.GET, "가상 피팅 상태", """
                    `status`: PENDING(대기·사진 정리 기다림) → RUNNING(만드는 중) → DONE(`imageUrl`) / FAILED(`errorCode`).
                    `errorCode`: `GENERATION_FAILED`(만들기 실패), `TIMEOUT`(너무 오래 걸림), `BUSY`(생성 한도로 계속 밀림). 실패는 하루 한도에 안 셈.
                    로그인 쿠키만 필요, **CSRF 헤더 불필요** (읽기).""")
                    .responses(responses(
                            ok("상태", """
                                    {"jobId":"123e4567-e89b-42d3-a456-426614174000","status":"PENDING","waitingFor":"TIDY","pollAfterMs":3000,
                                     "createdAt":"2026-12-02T15:00:00+09:00"}"""),
                            err("401", "로그인 안 됨", "AUTH_REQUIRED"),
                            err("404", "없거나 남의 작업", "FITTING_NOT_FOUND")));
            doc(api, "/api/outfits/fitting/{jobId}/image", PathItem.HttpMethod.GET, "가상 피팅 사진", """
                    DONE인 작업의 사진 (세로 1024×1536 WebP). `<img src>`에 그대로 쓰면 된다 (로그인 쿠키만, **CSRF 헤더 불필요**).""")
                    .responses(responses(
                            new ApiResponse().description("200 image/webp"),
                            err("401", "로그인 안 됨", "AUTH_REQUIRED"),
                            err("404", "없거나 남의 작업·아직 안 끝남", "FITTING_NOT_FOUND")));
        };
    }

    private static Operation doc(OpenAPI api, String path, PathItem.HttpMethod method, String summary, String description) {
        var item = api.getPaths().get(path);
        Operation op = item == null ? null : item.readOperationsMap().get(method);
        if (op == null) {
            throw new IllegalStateException("문서에 적은 API가 없음: " + method + " " + path);
        }
        var security = new SecurityRequirement().addList(SESSION);
        if (method != PathItem.HttpMethod.GET) {
            security.addList(CSRF);
        }
        return op.summary(summary).description(description.strip()).addSecurityItem(security);
    }

    private static ApiResponse ok(String description, String example) {
        return new ApiResponse().description("200 " + description).content(new Content().addMediaType("application/json",
                new MediaType().schema(new ObjectSchema()).example(parse(example))));
    }

    private static ApiResponse err(String code, String description, String errorCode) {
        return errs(code, description, errorCode);
    }

    private static ApiResponse errs(String code, String description, String... codes) {
        var named = new LinkedHashMap<String, Example>();
        for (String c : codes) {
            named.put(c, new Example().value(parse("{\"code\":\"" + c + "\"}")));
        }
        return new ApiResponse().description(code + " " + description).content(new Content().addMediaType("application/json",
                new MediaType().schema(new ObjectSchema()).examples(named)));
    }

    private static ApiResponses responses(ApiResponse... list) {
        var out = new ApiResponses();
        for (var r : list) {
            String desc = r.getDescription();
            out.addApiResponse(desc.substring(0, 3), r.description(desc.substring(4)));
        }
        return out;
    }

    private static Object parse(String json) {
        try {
            return Json.mapper().readValue(json, Object.class);
        } catch (Exception ex) {
            throw new IllegalStateException("문서 예시 JSON 오류", ex);
        }
    }
}
