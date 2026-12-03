# 오늘 추천 조회·저장 API 명세

PR: <https://github.com/Hosoin/Clueless/pull/207>

이 문서는 현재 소스의 로컬 계약이다. 조회는 recommendation-service **8082**, 저장은 closet-service **8081**로 보낸다. 배포 완료나 실제 FE 연동 검증을 의미하지 않는다. 예시 UUID·의류 ID·내용은 모두 합성이며 실제 저장 시에는 조회에서 받은 본인 추천 UUID를 사용한다. 쿠키와 토큰의 꺾쇠 값은 실행 전에 교체한다.

## 1. GET /api/outfits/today

### 요청

- URL: `http://localhost:8082/api/outfits/today`
- 본인 로그인 세션의 `JSESSIONID` 쿠키가 필요하다. 서버가 closet-service의 `/api/auth/me`로 세션을 확인한다.
- **GET에는 CSRF 토큰이 필요 없다.** 요청 본문, 날짜, `user_id`/`userId` 파라미터도 보내지 않는다. 사용자 식별은 세션으로만 한다.
- 브라우저의 교차 출처 호출에는 세션 전송을 위해 `credentials: 'include'`를 사용한다.

### 요청 전문

```http
GET /api/outfits/today HTTP/1.1
Host: localhost:8082
Accept: application/json
Cookie: JSESSIONID=<SESSION_COOKIE>

```

### 응답

성공은 `200 OK`, JSON과 `Cache-Control: no-store`다.

| 필드 | 타입 | 의미 |
|---|---|---|
| `limit` | integer | 일일 추천 한도, 현재 5 |
| `remaining` | integer | `max(0, 5 - 오늘 추천 건수)`; 보이는 옷 수가 아님 |
| `recommendations` | array | 본인의 KST 오늘 추천 목록, 없으면 `[]` |
| `recommendations[].requestId` | string(UUID) | 저장에 사용할 추천 식별자 |
| `recommendedAt` | string | KST 오프셋을 포함한 ISO 날짜·시각 |
| `style` | string 또는 null | 추천 요청에 저장된 스타일; 생략 시 적용된 선호 스타일의 별도 스냅샷은 없음 |
| `selected` | boolean | 추천 선택 여부; 저장 여부가 아님 |
| `reasons` | string[] | 저장된 추천 이유; legacy는 빈 배열 |
| `items` | array | 현재 조회 가능한 실제 의류와 목업 |
| `items[].id` | string | 실제 의류는 숫자 문자열, 목업은 `mock:…` |
| `items[].name` | string | 표시 이름 |
| `items[].category` | string | 대분류 |
| `items[].sub_category` | string 또는 null | 소분류 |
| `items[].color` | string 또는 null | 색상 이름 |
| `items[].color_hex` | string 또는 null | 색상 코드 |
| `items[].preview_url` | string 또는 null | 상대 이미지 URL; 실제 의류 이미지가 없으면 null |
| `items[].mock` | boolean | 기본 옷(목업)이면 true; 옷장 상세가 없는 항목 |

중첩 필드 표의 `recommendedAt`부터 `items`까지는 각 `recommendations[]` 내부 필드다. 이미지 상대 경로 `/api/closet/preview`·`/api/closet/mockup`은 closet-service 쪽으로 요청한다.

- DB 시계를 기준으로 **Asia/Seoul 오늘 자정 이상, 다음 자정 미만**을 조회한다. 과거 이력 조회 API는 이 계약에 없다.
- `recommendedAt` 오름차순이며 같은 시각에는 `requestId` 순이다.
- 실제 의류는 본인 소유·`CONFIRMED`·`disp_yn='Y'`인 것만 반환한다. 숨김·삭제 의류는 제외하지만 추천 행 자체나 사용 횟수는 없어지지 않는다. 따라서 추천이 있어도 `items`가 비어 있을 수 있다.
- 011 이후 신규 추천은 `history_details`로 목업을 포함한 항목 순서·목업 상세·이유를 보존한다. 실제 의류 상세는 현재 옷장 값이다.
- 011 이전 legacy 행은 실제 의류 ID 순서 뒤에 복원 가능한 v1 목업을 붙이는 대체 표시다. 원래 항목 순서·목업 상세·이유를 완전 복원할 수 없다.

| 상태 | 실제 처리 |
|---|---|
| 200 | 정상 조회(빈 목록 포함) |
| 401 | 세션 쿠키 누락·중복·형식 오류 또는 세션 확인에서 미인증. 컨트롤러 처리 JSON: `{"code":"AUTH_REQUIRED"}` |
| 403 | 세션 확인 upstream이 403을 반환. 컨트롤러 처리 JSON: `{"code":"FORBIDDEN"}`; GET의 CSRF 요구를 뜻하지 않음 |
| 503 | 세션 확인 연결·시간 제한·응답 검증 실패는 `{"code":"SERVICE_UNAVAILABLE"}`, DB/트랜잭션 오류는 `{"code":"DB_UNAVAILABLE"}` |

이 GET에 POST 입력 오류 상태인 400/409/413/415를 그대로 적용하지 않는다. 다른 필터·프록시가 생성하는 응답 본문까지 위 JSON으로 보장하지 않는다.

### 응답 전문

아래는 실제 의류와 목업이 섞인 **전체 필드 합성 예시**다.

```http
HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{
  "limit": 5,
  "remaining": 4,
  "recommendations": [
    {
      "requestId": "123e4567-e89b-42d3-a456-426614174000",
      "recommendedAt": "2026-12-03T09:15:00+09:00",
      "style": "캐주얼",
      "selected": false,
      "reasons": ["상의와 하의의 색상 조화를 고려했어요."],
      "items": [
        {
          "id": "901",
          "name": "합성 예시 셔츠",
          "category": "상의",
          "sub_category": "셔츠",
          "color": "화이트",
          "color_hex": "#FFFFFF",
          "preview_url": "/api/closet/preview?id=901",
          "mock": false
        },
        {
          "id": "mock:bottom/slacks_black",
          "name": "블랙 slacks",
          "category": "하의",
          "sub_category": "slacks",
          "color": "블랙",
          "color_hex": "#222222",
          "preview_url": "/api/closet/mockup?key=mockups/v1/bottom/slacks_black.webp",
          "mock": true
        }
      ]
    }
  ]
}
```

오늘 추천이 없는 경우:

```http
HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"limit":5,"remaining":5,"recommendations":[]}
```

컨트롤러에서 처리한 미인증 예시:

```http
HTTP/1.1 401 Unauthorized
Content-Type: application/json
Cache-Control: no-store

{"code":"AUTH_REQUIRED"}
```

## 2. POST /api/saved-outfits

### 요청

- URL: `http://localhost:8081/api/saved-outfits`
- 본인 로그인 세션 쿠키와 **그 세션에서 발급받은 `X-CSRF-TOKEN`**이 필요하다. `/api/auth/me` 응답의 토큰을 사용한다.
- `Content-Type: application/json`. 본문은 아래 중 **정확히 한 필드**만 가진 JSON 객체다. 두 필드 혼용, 누락, 추가 필드, 중복 JSON 키, 잘못된 JSON/후행 토큰은 허용하지 않는다.

| 필드 | 타입·검증 | 동작 |
|---|---|---|
| `requestId` | string, `8-4-4-4-12` 자리 16진수 하이픈 UUID | 본인 **KST 오늘** 추천의 현재 저장 가능한 실제 의류 복사 |
| `calendarDate` | string, 실제 존재하는 `YYYY-MM-DD` 날짜(0000년 제외) | 기존 계약 유지: 본인 활성 캘린더 날짜의 전체 구성 복사 |

`requestId`는 조회 결과의 값을 그대로 사용한다. 본인 추천이어도 오늘이 아니면 409다. `calendarDate`에는 오늘만 허용하는 제한이 없으며 해당 날짜의 활성 행(`disp_yn='Y'`)이 있어야 한다.

`requestId` 저장 대상은 본인·양수 ID·`CONFIRMED`·현재 표시 중인 실제 옷이다. 숨김·삭제 실제 의류를 제외하고 실제 옷이 한 벌 이상 남아야 저장할 수 있다. `history_details`가 있는 신규 추천은 목업 ID·이름·카테고리·검증된 Blob 키를 `saved_outfits.mockups`에 복사한다. `history_details IS NULL`인 legacy 추천도 `outfit_recs.mockups`의 ID를 today 조회와 같은 v1 규칙으로 복원하여 목업 상세 객체(ID·이름·카테고리·검증된 Blob 키)를 `saved_outfits.mockups`에 저장하며 GET 목록에 표시한다. 숨김·삭제 실제 의류가 제외됐다는 이유만으로 전체 실패하지는 않는다. 단, 스냅샷과 목업 ID 집합의 불일치 또는 목업 데이터 검증 실패는 일부 저장이 아닌 `503`이며 저장 전체를 취소한다. 반면 `calendarDate`는 기존대로 전체 구성을 복사한다. 빈 구성이거나 전체 복사가 불가능하면 409다. 이 경로의 의류 유효성은 본인·양수 ID·`CONFIRMED` 기준이며 표시 여부 필터를 새로 적용하지 않는다.

### 요청 전문

추천 저장:

```http
POST /api/saved-outfits HTTP/1.1
Host: localhost:8081
Accept: application/json
Content-Type: application/json
Cookie: JSESSIONID=<SESSION_COOKIE>
X-CSRF-TOKEN: <SAME_SESSION_CSRF_TOKEN>

{"requestId":"123e4567-e89b-42d3-a456-426614174000"}
```

기존 캘린더 저장(별도 요청이며 위 본문과 합치지 않는다):

```http
POST /api/saved-outfits HTTP/1.1
Host: localhost:8081
Accept: application/json
Content-Type: application/json
Cookie: JSESSIONID=<SESSION_COOKIE>
X-CSRF-TOKEN: <SAME_SESSION_CSRF_TOKEN>

{"calendarDate":"2026-12-02"}
```

### 응답

| 상태 | 조건·본문 계약 |
|---|---|
| 201 | 새 저장 생성. `{"savedOutfitId":"42"}`처럼 **문자열 ID** 반환 |
| 400 | 필드 수·이름·타입, UUID/날짜 형식·실재 날짜, JSON 파싱 오류 등. 컨트롤러 반환은 빈 본문 |
| 401 | 인증이 없거나 유효한 본인 principal/활성 사용자를 확인하지 못함. 컨트롤러 반환은 빈 본문; 필터 응답은 별도 |
| 403 | CSRF 누락·불일치 등 보안 필터 거부. 필터 생성 본문 형식은 여기서 단정하지 않음 |
| 404 | 본인 추천이 없거나(타인 추천 UUID 포함), 본인 활성 캘린더 날짜가 없음. 컨트롤러 반환은 빈 본문 |
| 409 | 오늘이 아닌 본인 추천, 추천에 저장 가능한 실제 옷이 0벌, 캘린더 빈 구성/전체 복사 불가, 또는 기존 저장과 전체 구성 중복. **빈 본문** |
| 413 | 컨트롤러가 읽은 JSON 본문이 64 KiB(65,536 bytes) 초과. 컨트롤러 반환은 빈 본문 |
| 415 | JSON이 아닌 Content-Type 등 `consumes` 조건 불일치. MVC 처리 응답이며 본문 형식은 고정하지 않음 |
| 503 | DB/트랜잭션 오류, 목업 스냅샷과 ID 집합 불일치 또는 목업 데이터 검증 실패. 일부 저장하지 않으며 컨트롤러 반환은 빈 본문 |

보안 필터가 컨트롤러보다 먼저 동작하므로 로그인과 CSRF가 모두 없으면 입력 검증/401보다 403이 먼저 나올 수 있다. 상태별 예시를 재현할 때 먼저 정상 세션과 CSRF를 갖춘다. **POST 409에 `OUTFIT_ALREADY_SAVED` 코드나 `{code}` JSON은 없다.** 빈 본문만으로 중복·지난 날짜·유효 의류 없음의 상세 원인을 구분할 수 없다.

중복은 **같은 회원의 실제 저장되는 전체 `closet_item_id` 집합과 목업 ID 집합**으로 판단한다. 순서는 무관하며 일부 옷만 겹치는 것은 허용한다. `requestId` 재요청, `calendarDate` 재요청, 두 경로 간 교차 요청에도 적용한다. 두 집합이 모두 같을 때만 중복이다. 실제 의류 집합이 같아도 목업 ID 집합이 다르면 별도 저장할 수 있다. 목업의 이름·카테고리·이미지 키 차이는 중복 판정 기준이 아니다.

성공 시 `saved_outfits`에 새 행을 넣고 **DB가 `outfit_id`를 자동 발급**한다. 이 ID를 문자열 `savedOutfitId`로 반환하며, `saved_outfit_items.saved_outfit_id`가 이를 참조하고 각 `closet_item_id`와 연결된다. 내부 PK `id`나 추천 UUID를 저장 코디 ID로 사용하지 않는다. 추천 출처는 저장하지 않는다.

저장은 **캘린더 배정·추천 `selected` 상태를 변경하지 않는다**. 선택/재선택과 저장은 별개이며 기존 저장 코디도 바꾸지 않는다. 필요하면 반환 ID를 별도 캘린더 배정 API에 사용한다.

### 응답 전문

```http
HTTP/1.1 201 Created
Content-Type: application/json
Cache-Control: no-store

{"savedOutfitId":"42"}
```

중복 등 409(아래 헤더 뒤에 JSON 없이 본문 종료):

```http
HTTP/1.1 409 Conflict
Cache-Control: no-store

```

> 목업 저장 최신 로컬 계약: `requestId` POST는 `history_details`가 있는 신규 추천의 목업 스냅샷도 복사한다. legacy(`history_details IS NULL`)도 `outfit_recs.mockups`의 ID를 today 조회와 같은 v1 규칙으로 복원해 목업 상세 객체(ID·이름·카테고리·검증된 Blob 키)를 `saved_outfits.mockups`에 저장하고 GET 목록에 표시한다. 스냅샷과 목업 ID 집합이 불일치하거나 목업 데이터 검증에 실패하면 일부만 저장하지 않고 `503`으로 전체 요청을 실패시킨다. 실제 의류 1벌 이상 제약은 유지한다. `calendarDate` POST는 실제 의류만 복사한다. 중복은 실제 의류 ID 집합과 목업 ID 집합이 **모두** 같은 경우이며 순서는 무관하다. PUT은 실제 의류 구성만 전체 교체하고 기존 목업을 보존하며, 보존된 목업까지 포함해 중복을 판정한다. 캘린더 배정·조회는 실제 의류만 다룬다. 기존 저장 코디의 목업은 복원/backfill하지 않는다.
>
> `GET /api/saved-outfits`의 `items`는 실제 의류(`mock: false`) 다음에 저장한 목업(`mock: true`, `id: "mock:…"`)을 반환한다. 이미지 키는 camelCase `previewUrl`이며 today 응답의 snake_case `preview_url`과 구분한다. 목업 URL은 `/api/closet/mockup?key=…`이고 실제 의류 URL은 `/api/closet/preview?id=…`(또는 null)이다.
>
> **실행 전 DB:** 기존 DB는 011 적용 상태를 확인하고 `012_saved_outfits_mockups.sql`을 **목업 저장 코드 실행 전에 한 번** 적용한다(`saved_outfits.mockups jsonb NOT NULL DEFAULT '[]'`). 사용자에게서 적용 완료 보고를 받았으나 이번 작업에서 실제 DB 구조·적용 여부는 확인하지 않았다. legacy 목업 복원 보완 자체에는 추가 SQL이 필요 없다. fresh DB는 최신 `schema.sql`만 사용하며 이미 적용한 migration은 재실행하지 않는다.

## 실행 전 DB 준비와 확인 범위

- 기존 DB는 **010까지 적용됐는지 확인한 뒤** `backend/db/closet/migrations/011_outfit_recs_history_details.sql`을 수동으로 한 번 적용한다. 011은 `outfit_recs.history_details jsonb`를 추가하며 기존 행을 완전한 이력으로 복원하지 않는다.
- fresh DB에는 최신 `backend/db/closet/schema.sql`만 적용한다. fresh schema에 migration을 중복 적용하거나 이미 적용한 011을 재실행하지 않는다. Spring은 이 SQL을 자동 적용하지 않는다.
- 이 문서는 소스 대조로 작성했다. 이 문서 작성 작업에서 DB 적용, API 실호출, 자동 테스트, 개발서버 배포·실제 FE 연동은 수행하지 않았다. 따라서 테스트 완료나 운영 반영을 주장하지 않는다.

### 소스 근거

경로는 `backend/` 기준이다.

- `recommendation-service/src/main/java/com/clueless/recommendation/controller/OutfitController.java`: GET 인증 호출·응답·오류 `{code}` 처리.
- 같은 서비스의 `service/ClosetBridge.java`, `service/RecommendationService.java`, `service/impl/RecommendationServiceImpl.java`: 세션 검증, 응답 record, 일일 한도/잔여 횟수.
- 같은 서비스의 `repository/RecommendationRepository.java`, `mapper/RecommendationMapper.java`: KST 경계·정렬·현재 의류 필터·목업/legacy 복원.
- `closet-service/src/main/java/com/clueless/closet/controller/SavedOutfitController.java`: 배타 입력 검증·본문 제한·201 및 빈 오류 본문.
- 같은 서비스의 `service/SavedOutfitService.java`, `repository/SavedOutfitRepository.java`: 소유권·오늘 제한·전체 집합 중복·저장 관계.
- 같은 서비스의 `config/SecurityConfig.java`: 인증/CSRF 필터 경계.
- `db/closet/schema.sql`, `db/closet/migrations/011_outfit_recs_history_details.sql`, `README.md`: fresh/기존 DB 준비.
