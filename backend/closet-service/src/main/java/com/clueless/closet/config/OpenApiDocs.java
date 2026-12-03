package com.clueless.closet.config;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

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
                        값을 바꾸는 요청(POST·PUT·PATCH·DELETE)은 `X-CSRF-TOKEN` 헤더가 필요하다:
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
                    본인 세션의 사용자 정보. 신규 회원에게는 영문 대문자·소문자·숫자를 각각 하나 이상 포함하는 8자리 `friendTag`를 발급한다.
                    기존 코드는 유지하며 미발급 회원의 `friendTag`는 null이다.
                    응답 헤더 `X-CSRF-TOKEN`을 POST·PATCH·DELETE 요청에 그대로 붙인다.""", false)
                    .responses(responses(
                            ok("사용자 정보 (userName·nickName·email은 null 가능)", """
                                    {"id":"5000000000","userName":null,"nickName":"반짝이는여우9016","email":null,"preferredStyles":["미니멀"],"friendTag":"Ab12Cd34"}""")
                                    .addHeaderObject("X-CSRF-TOKEN", new Header().description("값 바꾸는 요청에 붙일 토큰").schema(new StringSchema())),
                            plain("401", "로그인 안 됨")));
            doc(api, "/api/auth/me", PathItem.HttpMethod.PATCH, "프로필 수정 (성별 필수)", """
                    `sex`(`MALE`·`FEMALE`)는 **항상 필수**, 나머지는 보낸 칸만 바꾼다. `nickName` 2~12자(앞뒤 공백 제거),
                    `preferredStyles` 0~3개(미니멀·클래식·스트리트·캐주얼·페미닌·스포티, 중복 없이). 다른 칸이 있으면 400.""", true)
                    .requestBody(json("""
                            {"sex":"FEMALE","nickName":"옷잘알","preferredStyles":["미니멀","캐주얼"]}"""))
                    .responses(responses(plain("204", "수정됨"), plain("400", "형식·값 오류"), plain("401", "로그인 안 됨"),
                            plain("403", "CSRF 없음·틀림"), plain("413", "본문이 너무 큼"), plain("503", "DB 오류")));
            doc(api, "/api/auth/logout", PathItem.HttpMethod.POST, "로그아웃", """
                    클루리스 세션을 폐기한다 (Google 세션은 유지). GET은 로그아웃하지 않는다.""", true)
                    .responses(responses(plain("204", "로그아웃됨"), plain("403", "CSRF 없음·틀림 (로그아웃 안 됨)")));

            String friendTagExample = """
                    {"friendTag":"Ab12Cd34"}""";
            String friendTagInput = "`friendTag`는 `[A-Za-z0-9]{8}` 형식이며 대소문자를 구분한다. 기존 대문자·숫자 코드도 사용할 수 있다.";
            doc(api, "/api/friends/lookup", PathItem.HttpMethod.POST, "친구 코드로 상대 확인", friendTagInput + "\n" + """
                    조회만 하며 신청하지 않는다.
                    `relationStatus`: `NONE`, `OUTGOING_PENDING`, `INCOMING_PENDING`, `FRIENDS`. 거절 이력은 `NONE`.""", true)
                    .requestBody(json(friendTagExample))
                    .responses(responses(ok("닉네임과 현재 관계", """
                                    {"nickName":"별이","relationStatus":"NONE"}"""),
                            plain("400", "잘못된 친구 코드"), plain("401", "로그인 필요"), plain("403", "CSRF 토큰 누락 또는 불일치"),
                            plain("404", "상대를 찾을 수 없음"), plain("413", "본문 64 KiB 초과"), plain("503", "DB 오류")));
            doc(api, "/api/friend-requests", PathItem.HttpMethod.POST, "친구 신청 및 재신청", friendTagInput + "\n" + """
                    조회 결과 대신 현재 관계를 확인한다. 대기 중이거나 이미 친구면 409. 자동으로 수락하지 않는다.
                    거절 후에는 바로 재신청할 수 있으며, 재신청에는 새 `relationId`가 발급된다.
                    이전 `relationId`로 수락·거절·취소하면 404를 반환한다.""", true)
                    .requestBody(json(friendTagExample))
                    .responses(responses(ok("201 신청 완료", """
                                    {"relationId":"5000000001"}"""), ok("409 이미 대기 중이거나 친구", """
                                    {"relationStatus":"INCOMING_PENDING","message":"상대가 이미 신청했어요."}"""),
                            plain("400", "잘못된 입력 또는 자기 신청"), plain("401", "로그인 필요"),
                            plain("403", "CSRF 토큰 누락 또는 불일치"), plain("404", "상대를 찾을 수 없음"),
                            plain("413", "본문 64 KiB 초과"), plain("503", "DB 오류")));
            doc(api, "/api/friend-requests", PathItem.HttpMethod.GET, "받은/보낸 친구 요청함", "내 대기 요청만 최근 신청 순으로 조회한다.", false)
                    .parameters(List.of(query("direction", "incoming: 받은 요청 / outgoing: 보낸 요청", "incoming").required(true)))
                    .responses(responses(ok("요청 목록", """
                                    {"requests":[{"relationId":"5000000001","nickName":"별이","requestedAt":"2026-12-03T00:00:00Z"}]}"""),
                            plain("400", "잘못된 direction"), plain("401", "로그인 필요"), plain("503", "DB 오류")));
            doc(api, "/api/friend-requests/{relationId}", PathItem.HttpMethod.PATCH, "친구 신청 수락 또는 거절",
                    "받은 사람만 대기 중인 신청에 `accept` 또는 `reject`를 적용한다.", true)
                    .requestBody(json("""
                            {"action":"accept"}"""))
                    .responses(friendWriteResponses("처리 완료").addApiResponse("413", new ApiResponse().description("본문 64 KiB 초과")));
            doc(api, "/api/friend-requests/{relationId}", PathItem.HttpMethod.DELETE, "친구 신청 취소",
                    "보낸 사람만 대기 중인 신청을 취소한다.", true)
                    .responses(friendWriteResponses("취소 완료"));
            doc(api, "/api/friends", PathItem.HttpMethod.GET, "친구 목록", "현재 친구의 회원 ID, 닉네임, 공개한 옷 수를 조회한다.", false)
                    .responses(responses(ok("친구 목록", """
                                    {"friends":[{"friendId":"9007199254740993","nickName":"별이","sharedItemCount":2}]}"""),
                            plain("401", "로그인 필요"), plain("503", "DB 오류")));
            doc(api, "/api/friends/{friendId}", PathItem.HttpMethod.DELETE, "친구 해제",
                    "요청 ID가 아닌 상대 회원 ID를 사용한다. 친구 관계 당사자만 해제할 수 있다.", true)
                    .responses(friendWriteResponses("해제 완료"));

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

            doc(api, "/api/closet/items", PathItem.HttpMethod.GET, "내 옷장 목록 및 정렬", """
                    본인의 확정(`CONFIRMED`)·안 지운 옷만. 조건은 AND, 전체는 파라미터 생략. CSRF 필요 없음.
                    `sort` 생략은 최근 넣은 순. 모든 동률은 최근 등록순(`created_at DESC, id DESC`).
                    `most_worn`은 상세 `wearCount`와 같은 본인의 활성 캘린더 최종 구성에서 KST 오늘까지의 서로 다른 착용일 수 내림차순(미착용 마지막).
                    `most_worn` 사용 시 응답 필드·형식 변경 없음.""", false)
                    .parameters(List.of(
                            query("category", "상의·덧입기·하의·아우터·원피스", "상의"),
                            query("color", "앱 18색 이름 (HEX 아님)", "블랙"),
                            query("recommend_yn", "Y 추천 포함 / N 추천 제외. 생략하면 둘 다", "N"),
                            query("sort", "recently_worn 최근 입은 순(미착용 끝) / least_recently_worn 오래 안 입은 순(미착용 처음) / "
                                    + "most_worn 자주 입은 순(미착용 끝) / most_recommended 추천 많은 순. 빈 값·다른 값·중복은 400", "recently_worn")))
                    .responses(responses(ok("목록 (0건도 200)", """
                                    {"total_count":1,"items":[{"id":"5000000001","name":"블랙 티셔츠","preview_url":"/api/closet/preview?id=5000000001"}]}"""),
                            plain("400", "잘못된 필터"), plain("401", "로그인 안 됨"), plain("503", "DB 오류")));
            doc(api, "/api/closet/items/{id}", PathItem.HttpMethod.GET, "옷 상세", """
                    본인의 확정·안 지운 옷만 (아니면 404). `preview_url`은 이미지가 없으면 null.
                    `wearCount`: 캘린더에 이 옷이 들어간 서로 다른 날 수 (서울 기준 오늘까지), 없으면 0.""", false)
                    .responses(responses(ok("상세", """
                                    {"id":"5000000001","name":"블랙 티셔츠","category":"상의","sub_category":"티셔츠","color":"블랙",
                                     "color_hex":"#1E2235","styles":["미니멀"],"tags":[],"memo":null,"recommend_yn":"Y",
                                     "preview_url":"/api/closet/preview?id=5000000001","wearCount":3}"""),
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
                    """ + fields, true)
                    .requestBody(json("""
                            {"name":"블랙 긴팔 니트","category":"상의","sub_category":"니트","color":"블랙","styles":["미니멀"],"tags":[],"memo":""}"""))
                    .responses(writeResponses());
            doc(api, "/api/closet/preview", PathItem.HttpMethod.GET, "옷 사진", """
                    본인의 확정 옷 사진 (JPEG·PNG·WebP 바이트). `<img src>`로 쓴다.""", false)
                    .parameters(List.of(query("id", "옷 id", "5000000001").required(true)))
                    .responses(responses(
                            new ApiResponse().description("이미지").content(new Content()
                                    .addMediaType("image/webp", new MediaType().schema(new BinarySchema()))
                                    .addMediaType("image/png", new MediaType().schema(new BinarySchema()))
                                    .addMediaType("image/jpeg", new MediaType().schema(new BinarySchema()))),
                            plain("400", "잘못된 id"), plain("401", "로그인 안 됨"), plain("404", "옷·이미지 없음"), plain("503", "저장소 오류")));
            doc(api, "/api/closet/mockup", PathItem.HttpMethod.GET, "기본 옷(목업) 사진", """
                    코디 추천에 섞인 기본 옷 사진 (투명 배경 WebP). 추천 응답 목업 옷의 `preview_url`에 그대로 들어 있다. 로그인한 누구나.""", false)
                    .parameters(List.of(query("key", "목업 경로", "mockups/v1/bottom/denim_black.webp").required(true)))
                    .responses(responses(
                            new ApiResponse().description("이미지").content(new Content()
                                    .addMediaType("image/webp", new MediaType().schema(new BinarySchema()))),
                            plain("400", "잘못된 key"), plain("401", "로그인 안 됨"), plain("404", "없음"), plain("503", "저장소 오류")));
            String day = """
                    `date`는 `YYYY-MM-DD`. 서울 기준 오늘까지는 `WORN`(입은 코디), 내일부터는 `PLANNED`(입을 코디).""";
            doc(api, "/api/calendar", PathItem.HttpMethod.GET, "캘린더 한 달", """
                    `month`(`YYYY-MM`) 필수. 코디가 있는 날만, 날마다 대표 사진 1장.""", false)
                    .parameters(List.of(query("month", "YYYY-MM", "2026-12").required(true)))
                    .responses(responses(ok("한 달", """
                                    {"month":"2026-12","days":[{"date":"2026-12-01","status":"WORN","previewUrl":"/api/closet/preview?id=42"},
                                     {"date":"2026-12-05","status":"PLANNED","previewUrl":null}]}"""),
                            plain("400", "month 없음·형식 오류"), plain("401", "로그인 안 됨"), plain("503", "DB 오류")));
            doc(api, "/api/calendar/{date}", PathItem.HttpMethod.GET, "캘린더 하루 (옷 목록)", day, false)
                    .responses(responses(ok("그날 코디", """
                                    {"date":"2026-12-01","status":"WORN","items":[{"id":"42","name":"블랙 니트","category":"상의",
                                     "previewUrl":"/api/closet/preview?id=42"}]}"""),
                            plain("400", "날짜 형식 오류"), plain("401", "로그인 안 됨"), plain("404", "그날 코디 없음"), plain("503", "DB 오류")));
            doc(api, "/api/calendar/{date}", PathItem.HttpMethod.PUT, "캘린더 하루 넣기·바꾸기", day + """

                    본문은 둘 중 **하나만**: `closetItemIds`(내 옷 id 목록, 중복 없이 1개 이상) 또는 `savedOutfitId`(저장 코디를 그날로 복사).
                    그날 코디가 있으면 통째로 바꾼다.""", true)
                    .requestBody(new RequestBody().required(true).content(new Content().addMediaType("application/json",
                            new MediaType().schema(new ObjectSchema()).examples(named("옷 고르기", """
                                    {"closetItemIds":["42","51"]}""", "저장 코디로", """
                                    {"savedOutfitId":"15"}""")))))
                    .responses(responses(plain("204", "저장됨"), plain("400", "형식 오류·두 칸을 같이 보냄"), plain("401", "로그인 안 됨"),
                            plain("403", "CSRF 없음·틀림"), plain("404", "없거나 남의 옷·저장 코디"), plain("409", "쓸 수 없는 옷이 섞임 (지운 옷 등)"),
                            plain("413", "본문 64 KiB 초과"), plain("503", "DB 오류")));
            doc(api, "/api/calendar/{date}", PathItem.HttpMethod.DELETE, "캘린더 하루 지우기", day + " 숨김 처리 (기록 보존).", true)
                    .responses(responses(plain("204", "지워짐"), plain("400", "날짜 형식 오류"), plain("401", "로그인 안 됨"),
                            plain("403", "CSRF 없음·틀림"), plain("404", "그날 코디 없음"), plain("503", "DB 오류")));
            doc(api, "/api/saved-outfits", PathItem.HttpMethod.GET, "저장 코디 목록", "내 저장 코디 전체. 내 옷(`mock: false`) 다음에 저장된 목업(`mock: true`)을 표시한다.", false)
                    .responses(responses(ok("목록", """
                                    {"outfits":[{"savedOutfitId":"15","savedAt":"2026-12-01T12:10:00Z","items":[
                                      {"id":"42","name":"블랙 니트","category":"상의","previewUrl":"/api/closet/preview?id=42","mock":false},
                                      {"id":"mock:bottom/denim_black","name":"블랙 데님","category":"하의",
                                       "previewUrl":"/api/closet/mockup?key=mockups/v1/bottom/denim_black.webp","mock":true}]}]}"""),
                            plain("401", "로그인 안 됨"), plain("503", "DB 오류")));
            doc(api, "/api/saved-outfits", PathItem.HttpMethod.POST, "캘린더 또는 추천 코디 저장", """
                    본문은 둘 중 **하나만**: `calendarDate`(`YYYY-MM-DD`)는 캘린더 코디를 복사한다.
                    `requestId`(UUID)는 한국 시간 기준 오늘 받은 내 추천에서 현재 표시 중인 내 확정 옷과 목업 스냅샷을 저장한다.
                    내 옷이 1벌 이상 필요하다. 스냅샷이 없는 이전 추천은 목업 ID로 v1 규칙에 따라 목업 상세를 복원해 함께 저장한다.
                    스냅샷과 목업 ID 집합이 다르거나 목업 데이터가 유효하지 않으면 아무것도 저장하지 않고 503을 반환한다.
                    추천 선택 여부와 캘린더는 바꾸지 않는다.
                    내 옷 ID 집합과 목업 ID 집합이 둘 다 기존 저장과 같으면 순서와 무관하게 409 (캘린더 복사는 목업 없음).""", true)
                    .requestBody(new RequestBody().required(true).content(new Content().addMediaType("application/json",
                            new MediaType().schema(new ObjectSchema()
                                    .addOneOfItem(new ObjectSchema().addProperty("calendarDate", new StringSchema().format("date"))
                                            .addRequiredItem("calendarDate").additionalProperties(false))
                                    .addOneOfItem(new ObjectSchema().addProperty("requestId", new StringSchema().format("uuid"))
                                            .addRequiredItem("requestId").additionalProperties(false)))
                                    .examples(named("캘린더 코디", """
                                            {"calendarDate":"2026-12-01"}""", "오늘 추천 코디", """
                                            {"requestId":"123e4567-e89b-42d3-a456-426614174000"}""")))))
                    .responses(responses(new ApiResponse().description("201 저장됨").content(new Content().addMediaType("application/json",
                                    new MediaType().schema(new ObjectSchema().addProperty("savedOutfitId", new StringSchema())
                                            .addRequiredItem("savedOutfitId")).example(parse("{\"savedOutfitId\":\"16\"}")))),
                            plain("400", "누락·형식 오류·두 칸을 같이 보냄"), plain("401", "로그인 안 됨"), plain("403", "CSRF 없음·틀림"),
                            plain("404", "그날 코디 없음 또는 없거나 남의 추천"),
                            plain("409", "동일한 구성의 내 저장 코디가 있거나 캘린더에 쓸 수 없는 옷이 섞였거나 오늘 추천이 아니거나 저장할 내 옷이 없음"),
                            plain("413", "본문 64 KiB 초과"), plain("503", "DB 오류 또는 목업 스냅샷 불일치·데이터 검증 실패")));
            doc(api, "/api/saved-outfits/{id}", PathItem.HttpMethod.PUT, "저장 코디 옷 바꾸기", """
                    `closetItemIds`(내 옷 id 목록, 중복 없이 1개 이상)로 내 옷만 교체한다 (다른 칸은 400). 기존 목업은 유지한다.
                    내 옷 ID 집합이 지금과 같으면 변경 없이 204. 교체 후 내 옷 ID 집합과 목업 ID 집합이 다른 저장 코디와 모두 같으면 409.""", true)
                    .requestBody(json("""
                            {"closetItemIds":["42","77"]}"""))
                    .responses(responses(plain("204", "바뀌었거나 구성 변경 없음"), plain("400", "형식 오류"), plain("401", "로그인 안 됨"),
                            plain("403", "CSRF 없음·틀림"), plain("404", "없거나 남의 저장 코디·옷"), plain("409", "동일한 구성의 다른 내 저장 코디가 있음"),
                            plain("503", "DB 오류")));
            doc(api, "/api/saved-outfits/{id}", PathItem.HttpMethod.DELETE, "저장 코디 삭제", "옷장·캘린더 기록은 그대로.", true)
                    .responses(responses(plain("204", "지워짐"), plain("400", "잘못된 id"), plain("401", "로그인 안 됨"),
                            plain("403", "CSRF 없음·틀림"), plain("404", "없거나 남의 저장 코디"), plain("503", "DB 오류")));
            String posts = "/api/community/posts";
            String post = posts + "/{postId}";
            String image = post + "/image";
            String postExample = """
                    {"postId":"42","authorId":"5000000000","authorNickName":"반짝이는여우","caption":"오늘의 코디",
                     "createdAt":"2026-12-03T00:00:00Z","updatedAt":"2026-12-03T00:00:00Z",
                     "imageUrl":"/api/community/posts/42/image","likeCount":2,"commentCount":1,"likedByMe":false}""";
            String uploadFields = """
                    `photo`는 서버가 이미지로 판별할 수 있는 파일 1장(5 MiB 이하), `caption`은 UTF-8 본문(공백만 불가, Unicode 코드 포인트 500개 이하).
                    중복·기타 multipart 칸은 허용하지 않는다.""";
            doc(api, posts, PathItem.HttpMethod.POST, "OOTD 게시글 작성", "`photo`와 `caption` 모두 필수. " + uploadFields, true)
                    .requestBody(ootdForm(true))
                    .responses(responses(ok("201 작성됨", """
                                    {"postId":"42"}"""),
                            plain("400", "multipart 오류"), plain("401", "로그인 안 됨"), plain("403", "CSRF 없음·틀림"),
                            plain("413", "사진 크기 초과"), plain("415", "multipart 또는 사진 형식 오류"),
                            plain("502", "저장소 응답 오류"), plain("503", "DB·저장소 사용 불가")));
            doc(api, posts, PathItem.HttpMethod.GET, "OOTD 피드", """
                    본인과 현재 수락된 친구의 표시 중인 글을 최신 작성순(동률은 게시글 ID 내림차순)으로 최대 20건씩 보여준다.
                    다음 페이지는 응답의 `nextCursor`를 그대로 보내고, `null`이면 마지막 페이지다.""", false)
                    .parameters(List.of(query("cursor", "첫 페이지는 생략. 다음 페이지는 직전 응답의 nextCursor", null)))
                    .responses(responses(ok("피드", "{\"posts\":[" + postExample + "],\"nextCursor\":null}"),
                            plain("400", "잘못된 커서"), plain("401", "로그인 안 됨"), plain("503", "DB 오류")));
            doc(api, post, PathItem.HttpMethod.GET, "OOTD 게시글 상세", """
                    본인 또는 현재 수락된 친구의 표시 중인 글만 조회한다. `imageUrl`은 로그인 세션이 필요한 상대 경로다.""", false)
                    .responses(responses(ok("게시글", postExample), plain("400", "잘못된 게시글 ID"),
                            plain("401", "로그인 안 됨"), plain("404", "없거나 열람할 수 없는 글"), plain("503", "DB 오류")));
            doc(api, image, PathItem.HttpMethod.GET, "OOTD 게시글 비공개 사진", """
                    글과 같은 열람 권한을 확인한 뒤 보관된 형식의 이미지 바이트를 반환한다. Blob 주소로 리디렉션하지 않는다.
                    응답에 `Cache-Control: no-store, private`, CSP `sandbox; default-src 'none'`, `X-Content-Type-Options: nosniff`를 적용한다.""", false)
                    .responses(responses(new ApiResponse().description("이미지")
                                    .content(new Content().addMediaType("image/*", new MediaType().schema(new BinarySchema()))),
                            plain("400", "잘못된 게시글 ID"), plain("401", "로그인 안 됨"), plain("404", "글·사진 없음 또는 열람 권한 없음"),
                            plain("413", "보관된 사진 크기 초과"), plain("502", "저장소 응답 오류"), plain("503", "DB·저장소 사용 불가")));
            doc(api, post, PathItem.HttpMethod.PATCH, "OOTD 게시글 부분 수정", """
                    작성자만 수정할 수 있다. `caption`, `photo` 중 하나 이상을 보내면 보낸 칸만 수정한다.
                    사진 교체가 실패하면 기존 글과 사진을 유지한다.
                    """ + uploadFields, true)
                    .requestBody(ootdForm(false))
                    .responses(responses(plain("204", "수정됨"), plain("400", "게시글 ID·multipart 오류"), plain("401", "로그인 안 됨"),
                            plain("403", "CSRF 없음·틀림"), plain("404", "없거나 작성자가 아닌 글"), plain("413", "사진 크기 초과"),
                            plain("415", "multipart 또는 사진 형식 오류"), plain("502", "저장소 응답 오류"), plain("503", "DB·저장소 사용 불가")));
            doc(api, post, PathItem.HttpMethod.DELETE, "OOTD 게시글 논리 삭제", """
                    작성자만 표시 중인 글을 숨길 수 있다. 삭제하면 글·사진은 더 이상 조회할 수 없다. 실제 사진 파일은 지우지 않는다.""", true)
                    .responses(responses(plain("204", "숨김"), plain("400", "잘못된 게시글 ID"), plain("401", "로그인 안 됨"),
                            plain("403", "CSRF 없음·틀림"), plain("404", "없거나 작성자가 아닌 글"), plain("503", "DB 오류")));
            String like = post + "/like";
            String likeAccess = """
                    본인 또는 현재 수락된 친구의 표시 중인 글만. 요청 본문 없음. 성공 응답은 `Cache-Control: no-store`.
                    친구가 해제되어도 기존 좋아요는 집계에 남지만, 해제된 친구는 취소할 수 없다.
                    """;
            for (var method : List.of(PathItem.HttpMethod.PUT, PathItem.HttpMethod.DELETE)) {
                boolean add = method == PathItem.HttpMethod.PUT;
                doc(api, like, method, add ? "OOTD 게시글 좋아요 등록" : "OOTD 게시글 좋아요 취소",
                        likeAccess + (add ? "이미 등록해도 성공한다." : "등록한 좋아요가 없어도 성공한다."), true)
                        .responses(responses(plain("204", add ? "좋아요 등록됨" : "좋아요 취소됨"),
                                plain("400", "잘못된 게시글 ID"), plain("401", "로그인 안 됨"), plain("403", "CSRF 없음·틀림"),
                                plain("404", "없거나 열람할 수 없는 글"), plain("503", "DB 오류")));
            }
            String postComments = post + "/comments";
            String comment = "/api/community/comments/{commentId}";
            String commentAccess = "본인 또는 현재 수락된 친구의 표시 중인 OOTD 글만 접근할 수 있다.";
            String commentBody = "`body`만 허용. 공백만 또는 NUL 불가, Unicode 코드 포인트 100개 이하.";
            String commentExample = """
                    {"commentId":"72","authorId":"5000000000","authorNickName":"반짝이는여우","body":"잘 어울려요!",
                     "createdAt":"2026-12-03T00:00:00Z","updatedAt":"2026-12-03T00:00:00Z","canEdit":true,"canDelete":true}""";
            doc(api, postComments, PathItem.HttpMethod.GET, "OOTD 댓글 목록", commentAccess + " " + """
                    오래된 작성순(동률은 댓글 ID 오름차순)으로 최대 20건을 반환한다. `nextCursor`가 `null`이면 마지막 페이지다.
                    친구 관계가 해제되어도 기존 댓글은 표시·집계에 남는다. `canEdit`, `canDelete`는 현재 로그인 기준이다.""", false)
                    .addParametersItem(query("cursor", "첫 페이지는 생략. 다음 페이지는 직전 응답의 nextCursor", null))
                    .responses(responses(ok("댓글 목록", "{\"comments\":[" + commentExample + "],\"nextCursor\":null}"),
                            plain("400", "잘못된 게시글 ID·커서"), plain("401", "로그인 안 됨"),
                            plain("404", "없거나 열람할 수 없는 글"), plain("503", "DB 오류")));
            doc(api, postComments, PathItem.HttpMethod.POST, "OOTD 댓글 작성", commentAccess + " 같은 글에 여러 번 쓸 수 있다. " + commentBody, true)
                    .requestBody(ootdCommentBody())
                    .responses(responses(ok("201 작성됨", """
                                    {"commentId":"72"}"""),
                            plain("400", "잘못된 게시글 ID·본문"), plain("401", "로그인 안 됨"), plain("403", "CSRF 없음·틀림"),
                            plain("404", "없거나 열람할 수 없는 글"), plain("415", "JSON이 아닌 요청"), plain("503", "DB 오류")));
            doc(api, comment, PathItem.HttpMethod.PATCH, "OOTD 댓글 수정", commentAccess + " 댓글 작성자만 수정할 수 있다. " + commentBody, true)
                    .requestBody(ootdCommentBody())
                    .responses(responses(plain("204", "수정됨"), plain("400", "잘못된 댓글 ID·본문"), plain("401", "로그인 안 됨"),
                            plain("403", "CSRF 없음·틀림"), plain("404", "없거나 수정할 수 없는 OOTD 댓글"),
                            plain("415", "JSON이 아닌 요청"), plain("503", "DB 오류")));
            doc(api, comment, PathItem.HttpMethod.DELETE, "OOTD 댓글 논리 삭제", commentAccess + " " + """
                    댓글 작성자 또는 글 작성자가 숨길 수 있다. 숨긴 댓글은 목록·집계에서 제외된다.""", true)
                    .responses(responses(plain("204", "숨김"), plain("400", "잘못된 댓글 ID"), plain("401", "로그인 안 됨"),
                            plain("403", "CSRF 없음·틀림"), plain("404", "없거나 삭제할 수 없는 OOTD 댓글"), plain("503", "DB 오류")));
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

    private static RequestBody ootdForm(boolean create) {
        var schema = new ObjectSchema().addProperty("photo", new BinarySchema()).addProperty("caption", new StringSchema());
        if (create) {
            schema.addRequiredItem("photo").addRequiredItem("caption");
        } else {
            schema.setMinProperties(1);
        }
        schema.setAdditionalProperties(false);
        return new RequestBody().required(true).content(new Content().addMediaType("multipart/form-data",
                new MediaType().schema(schema)));
    }

    private static RequestBody ootdCommentBody() {
        var schema = new ObjectSchema().addProperty("body", new StringSchema().minLength(1).maxLength(100)).addRequiredItem("body");
        schema.setAdditionalProperties(false);
        return new RequestBody().required(true).content(new Content().addMediaType("application/json",
                new MediaType().schema(schema).example(parse("""
                        {"body":"잘 어울려요!"}"""))));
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

    private static Map<String, io.swagger.v3.oas.models.examples.Example> named(String n1, String e1, String n2, String e2) {
        var named = new LinkedHashMap<String, io.swagger.v3.oas.models.examples.Example>();
        named.put(n1, new io.swagger.v3.oas.models.examples.Example().value(parse(e1)));
        named.put(n2, new io.swagger.v3.oas.models.examples.Example().value(parse(e2)));
        return named;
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

    private static ApiResponses friendWriteResponses(String success) {
        return responses(plain("204", success), plain("400", "잘못된 입력"), plain("401", "로그인 필요"),
                plain("403", "CSRF 토큰 누락 또는 불일치"), plain("404", "처리할 수 있는 관계를 찾을 수 없음"),
                plain("503", "DB 오류"));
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
