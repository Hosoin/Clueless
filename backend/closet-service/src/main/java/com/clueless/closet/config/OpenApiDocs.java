package com.clueless.closet.config;

import java.util.LinkedHashMap;
import java.util.List;

import com.clueless.closet.service.ClosetOidcUser;
import io.swagger.v3.core.util.Json;
import io.swagger.v3.oas.models.Components;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.Operation;
import io.swagger.v3.oas.models.PathItem;
import io.swagger.v3.oas.models.headers.Header;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.media.BinarySchema;
import io.swagger.v3.oas.models.media.Content;
import io.swagger.v3.oas.models.media.MediaType;
import io.swagger.v3.oas.models.media.ObjectSchema;
import io.swagger.v3.oas.models.media.StringSchema;
import io.swagger.v3.oas.models.parameters.Parameter;
import io.swagger.v3.oas.models.parameters.RequestBody;
import io.swagger.v3.oas.models.responses.ApiResponse;
import io.swagger.v3.oas.models.responses.ApiResponses;
import io.swagger.v3.oas.models.security.SecurityRequirement;
import io.swagger.v3.oas.models.security.SecurityScheme;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springdoc.core.utils.SpringDocUtils;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.web.csrf.CsrfToken;

/**
 * Swagger(OpenAPI) 문서. 컨트롤러가 보안 때문에 요청 본문을 HttpServletRequest에서 직접 읽어 springdoc이 형식을 알 수 없으므로,
 * 요청·응답 예시와 오류 코드를 여기 한 곳에 적는다 (컨트롤러는 건드리지 않음). 계약의 근거는 backend/README.md.
 * SWAGGER_ENABLED=true일 때만 /swagger/closet/ui.html 에 열린다.
 */
@Configuration(proxyBeanMethods = false)
public class OpenApiDocs {

    static {
        // 로그인 사용자·CSRF 토큰은 서버가 넣는 값이라 문서의 입력 칸에서 뺀다
        SpringDocUtils.getConfig().addRequestWrapperToIgnore(CsrfToken.class, ClosetOidcUser.class);
    }

    static final String CSRF = "csrf";

    @Bean
    OpenAPI closetOpenApi() {
        return new OpenAPI()
                .info(new Info().title("Clueless 옷장 API (closet-service)").version("dev").description("""
                        로그인은 Google 세션 쿠키(`JSESSIONID`). 같은 주소에서 `/oauth2/authorization/google`로 로그인한 뒤 이 화면을 열면 쿠키가 같이 간다.
                        값을 바꾸는 요청(POST·PATCH·DELETE)은 `X-CSRF-TOKEN` 헤더가 필요하다:
                        `GET /api/auth/me` 응답 헤더 `X-CSRF-TOKEN` 값을 오른쪽 위 **Authorize**의 `csrf`에 넣는다.
                        id는 모두 문자열(bigint). 응답은 `Cache-Control: no-store`.
                        코디 추천 API는 추천 서비스 문서(`/swagger/outfits/ui.html`)."""))
                .components(new Components().addSecuritySchemes(CSRF, new SecurityScheme().type(SecurityScheme.Type.APIKEY)
                        .in(SecurityScheme.In.HEADER).name("X-CSRF-TOKEN")
                        .description("GET /api/auth/me 응답 헤더 X-CSRF-TOKEN 값")));
    }

    @Bean
    OpenApiCustomizer closetOperations() {
        return api -> {
            api.getPaths().addPathItem("/api/auth/logout", new PathItem().post(new Operation().addTagsItem("auth-controller")));
            doc(api, "/api/auth/me", PathItem.HttpMethod.GET, "내 정보 + CSRF 토큰", """
                    본인 세션의 사용자 정보. 응답 헤더 `X-CSRF-TOKEN`을 값 바꾸는 요청에 그대로 붙인다.""", false)
                    .responses(responses(
                            ok("사용자 정보 (userName·nickName·email은 null 가능)", """
                                    {"id":"5000000000","userName":null,"nickName":"반짝이는여우9016","email":null,"preferredStyles":["미니멀"]}""")
                                    .addHeaderObject("X-CSRF-TOKEN", new Header().description("값 바꾸는 요청에 붙일 토큰").schema(new StringSchema())),
                            plain("401", "로그인 안 됨")));
            doc(api, "/api/auth/me", PathItem.HttpMethod.PATCH, "닉네임·선호 스타일 수정", """
                    보낸 칸만 바꾼다. `nickName` 2~12자(앞뒤 공백 제거), `preferredStyles` 0~3개
                    (미니멀·클래식·스트리트·캐주얼·페미닌·스포티, 중복 없이). 다른 칸이나 빈 객체는 400.""", true)
                    .requestBody(json("""
                            {"nickName":"옷잘알","preferredStyles":["미니멀","캐주얼"]}"""))
                    .responses(responses(plain("204", "수정됨"), plain("400", "형식·값 오류"), plain("401", "로그인 안 됨"),
                            plain("403", "CSRF 없음·틀림"), plain("413", "본문이 너무 큼"), plain("503", "DB 오류")));
            doc(api, "/api/auth/logout", PathItem.HttpMethod.POST, "로그아웃", """
                    클루리스 세션을 폐기한다 (Google 세션은 유지). GET은 로그아웃하지 않는다.""", true)
                    .responses(responses(plain("204", "로그아웃됨"), plain("403", "CSRF 없음·틀림 (로그아웃 안 됨)")));

            for (String path : new String[] {"/api/closet/analyze", "/api/closet/items/analyze"}) {
                doc(api, path, PathItem.HttpMethod.POST, "옷 사진 분석 → 확인 카드 제안값 (DRAFT 저장)", """
                        `multipart/form-data`의 `image` 하나 (JPEG·PNG·WebP, 10 MiB 이하). 다시 찍기면 저장하지 않고 이유만 준다.
                        `retake_reason`: `worn` 사람이 입고 찍음 / `small` 옷이 너무 작음 / `bg_fail` 배경과 옷 구분 실패 / `null` 이유 모름.
                        `previewImg`는 5분짜리 읽기 전용 주소라 저장하지 않는다. 확정은 `POST /api/closet/items/{id}/confirm`.""", true)
                        .requestBody(new RequestBody().required(true).content(new Content().addMediaType("multipart/form-data",
                                new MediaType().schema(new ObjectSchema().addProperty("image", new BinarySchema())
                                        .addRequiredItem("image")))))
                        .responses(responses(
                                ok("분석 결과 (DRAFT 저장) 또는 다시 찍기", """
                                        {"id":"5000000031","previewImg":"https://…/closet-drafts/….webp?sv=…","category":"상의",
                                         "sub_category":"니트","color":"블랙","hex":"#1E2235","styles":["미니멀"],"name":"블랙 긴팔 니트","retake":false}""")
                                        .content(examples("""
                                                {"id":"5000000031","previewImg":"https://…/closet-drafts/….webp?sv=…","category":"상의",
                                                 "sub_category":"니트","color":"블랙","hex":"#1E2235","styles":["미니멀"],"name":"블랙 긴팔 니트","retake":false}""",
                                                """
                                                {"retake":true,"retake_reason":"worn"}""")),
                                plain("400", "multipart 오류"), plain("401", "로그인 안 됨"), plain("403", "CSRF 없음·틀림"),
                                plain("413", "10 MiB 초과"), plain("415", "지원하지 않는 형식"), plain("422", "ML이 읽지 못한 이미지"),
                                plain("502", "ML 응답 이상"), plain("503", "ML·저장소 사용 불가"), plain("504", "ML 시간 초과")));
            }

            doc(api, "/api/closet/items", PathItem.HttpMethod.GET, "내 옷장 목록 (최신순)", """
                    본인의 확정(`CONFIRMED`)·안 지운 옷만. 조건은 AND, 전체는 파라미터 생략. CSRF 필요 없음.""", false)
                    .parameters(List.of(
                            query("category", "상의·덧입기·하의·아우터·원피스", "상의"),
                            query("color", "앱 18색 이름 (HEX 아님)", "블랙"),
                            query("recommend_yn", "Y 추천 포함 / N 추천 제외. 생략하면 둘 다", "N")))
                    .responses(responses(ok("목록 (0건도 200)", """
                                    {"total_count":1,"items":[{"id":"5000000001","name":"블랙 티셔츠","preview_url":"/api/closet/preview?id=5000000001"}]}"""),
                            plain("400", "잘못된 필터"), plain("401", "로그인 안 됨"), plain("503", "DB 오류")));
            doc(api, "/api/closet/items/{id}", PathItem.HttpMethod.GET, "옷 상세", """
                    본인의 확정·안 지운 옷만 (아니면 404). `preview_url`은 이미지가 없으면 null.""", false)
                    .responses(responses(ok("상세", """
                                    {"id":"5000000001","name":"블랙 티셔츠","category":"상의","sub_category":"티셔츠","color":"블랙",
                                     "color_hex":"#1E2235","styles":["미니멀"],"tags":[],"memo":null,"recommend_yn":"Y",
                                     "preview_url":"/api/closet/preview?id=5000000001"}"""),
                            plain("400", "잘못된 id"), plain("401", "로그인 안 됨"), plain("404", "없거나 남의 옷·DRAFT·지운 옷"), plain("503", "DB 오류")));
            String fields = """
                    칸: `name`(50자 이하), `category`(상의·덧입기·하의·아우터·원피스), `sub_category`, `color`, `styles`·`tags`(문자열 배열),
                    `memo`, `hex`(#RRGGBB). 생략한 칸은 유지, `sub_category`·`hex`는 null, 목록은 [], 메모는 ""로 지운다. 본문 64 KiB 이하.""";
            doc(api, "/api/closet/items/{id}", PathItem.HttpMethod.PATCH, "옷 수정 (보낸 칸만)", fields + """

                    PATCH에서만 `recommend_yn`("Y"/"N")도 바꿀 수 있다. `{}`는 바꾸지 않고 확인만.""", true)
                    .requestBody(json("""
                            {"name":"출근용 블랙 니트","memo":"드라이","recommend_yn":"N"}"""))
                    .responses(writeResponses());
            doc(api, "/api/closet/items/{id}", PathItem.HttpMethod.DELETE, "옷 삭제 (숨김)", """
                    본인의 확정·안 지운 옷을 숨긴다 (`disp_yn='N'`, 실제로 지우지 않음). 다시 지우면 404.""", true)
                    .responses(responses(plain("204", "숨김"), plain("401", "로그인 안 됨"), plain("403", "CSRF 없음·틀림"),
                            plain("404", "없거나 남의 옷"), plain("503", "DB 오류")));
            doc(api, "/api/closet/items/{id}/confirm", PathItem.HttpMethod.POST, "분석한 옷 확정 (옷장에 넣기)", """
                    본인의 DRAFT를 확정한다. `{}`면 분석 값 그대로, 분석에서 색을 못 골랐으면 `color` 필수.
                    """ + fields + """

                    확정하면 임시 사진을 옷장 사진으로 옮기고 AI 사진 정리를 예약한다 (끝나면 미리보기가 정리 사진으로 바뀜).""", true)
                    .requestBody(json("""
                            {"name":"블랙 긴팔 니트","category":"상의","sub_category":"니트","color":"블랙","styles":["미니멀"],"tags":[],"memo":""}"""))
                    .responses(writeResponses());
            doc(api, "/api/closet/preview", PathItem.HttpMethod.GET, "옷 사진", """
                    본인의 확정 옷 사진 (JPEG·PNG·WebP 바이트). AI 정리가 끝났으면 정리 사진. `<img src>`로 쓴다.""", false)
                    .parameters(List.of(query("id", "옷 id", "5000000001").required(true)))
                    .responses(responses(
                            new ApiResponse().description("이미지").content(new Content()
                                    .addMediaType("image/webp", new MediaType().schema(new BinarySchema()))
                                    .addMediaType("image/png", new MediaType().schema(new BinarySchema()))
                                    .addMediaType("image/jpeg", new MediaType().schema(new BinarySchema()))),
                            plain("400", "잘못된 id"), plain("401", "로그인 안 됨"), plain("404", "옷·이미지 없음"), plain("503", "저장소 오류")));
            doc(api, "/api/weather", PathItem.HttpMethod.GET, "날씨 (기상청 단기예보)", """
                    로그인 없이 부른다. 위도·경도가 아니라 기상청 격자(nx 1~149, ny 1~253).""", false);
        };
    }

    // ---- 작은 도우미 ----

    private static Operation doc(OpenAPI api, String path, PathItem.HttpMethod method, String summary, String description, boolean write) {
        var item = api.getPaths().get(path);
        Operation op = item == null ? null : item.readOperationsMap().get(method);
        if (op == null) {
            throw new IllegalStateException("문서에 적은 API가 없음: " + method + " " + path); // 경로가 바뀌면 시작할 때 바로 알게
        }
        op.summary(summary).description(description.strip());
        if (op.getParameters() != null) {
            op.getParameters().removeIf(p -> "csrfToken".equals(p.getName()));
        }
        if (write) {
            op.addSecurityItem(new SecurityRequirement().addList(CSRF));
        }
        return op;
    }

    private static Parameter query(String name, String description, String example) {
        return new Parameter().in("query").name(name).description(description).example(example).schema(new StringSchema());
    }

    private static RequestBody json(String example) {
        return new RequestBody().required(true).content(new Content().addMediaType("application/json",
                new MediaType().schema(new ObjectSchema()).example(parse(example))));
    }

    private static ApiResponse ok(String description, String example) {
        return new ApiResponse().description(description).content(new Content().addMediaType("application/json",
                new MediaType().schema(new ObjectSchema()).example(parse(example))));
    }

    private static Content examples(String... examples) {
        var mt = new MediaType().schema(new ObjectSchema());
        var named = new LinkedHashMap<String, io.swagger.v3.oas.models.examples.Example>();
        for (int i = 0; i < examples.length; i++) {
            named.put(i == 0 ? "분석 결과" : "다시 찍기", new io.swagger.v3.oas.models.examples.Example().value(parse(examples[i])));
        }
        return new Content().addMediaType("application/json", mt.examples(named));
    }

    private static ApiResponse plain(String code, String description) {
        return new ApiResponse().description(code + " " + description);
    }

    private static ApiResponses responses(ApiResponse... list) {
        var out = new ApiResponses();
        for (var r : list) {
            String desc = r.getDescription();
            String code = desc.matches("^\\d{3} .*") ? desc.substring(0, 3) : "200";
            if (desc.matches("^\\d{3} .*")) {
                r.description(desc.substring(4));
            }
            out.addApiResponse(code, r);
        }
        return out;
    }

    private static ApiResponses writeResponses() {
        return responses(plain("204", "저장됨 (본문 없음)"), plain("400", "잘못된 id·칸·값"), plain("401", "로그인 안 됨"),
                plain("403", "CSRF 없음·틀림"), plain("404", "없거나 남의 옷·상태가 맞지 않음"), plain("413", "본문 64 KiB 초과"),
                plain("503", "DB·저장소 오류"));
    }

    private static Object parse(String json) {
        try {
            return Json.mapper().readValue(json, Object.class);
        } catch (Exception ex) {
            throw new IllegalStateException("문서 예시 JSON 오류", ex);
        }
    }

}
