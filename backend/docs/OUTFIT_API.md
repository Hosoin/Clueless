# 코디 추천 API — FE 연동 및 배포 확인표

기준: 2026-12-01 작업 중 소스 스냅샷 및 #108 선택 저장 계약. 대상은 `recommendation-service`(기본 포트 8082)다. 이 문서는 코드상 계약을 설명하며 빌드·테스트 통과, DB 반영, 실제 배포 또는 FE E2E 완료를 뜻하지 않는다. 병렬 구현 중이므로 통합 시 아래 근거 파일과 다시 대조한다.

## 1. 인증 및 공통 호출

- 추천 API는 `closet-service`에서 발급한 `JSESSIONID` 쿠키가 필요하다. 추천·선택 쓰기에는 동일 세션의 `X-CSRF-TOKEN` 요청 헤더도 필요하며 추천 이력 GET에는 CSRF가 필요하지 않다. 사용자 ID·Google 토큰을 본문이나 Bearer 헤더로 보내지 않는다.
- 로그인과 토큰 획득은 [AUTH_API.md](AUTH_API.md)의 `GET /api/auth/me` 계약을 따른다. FE는 쿠키를 직접 읽지 말고 `credentials: 'include'`로 호출한다.
- 추천 서비스의 `ClosetBridge`는 쿠키 중 `JSESSIONID`와 CSRF 헤더만 `POST /api/internal/session/verify`로 전달하고, 응답의 문자열 `id`를 내부 사용자 ID로 사용한다. 인증 확인은 본문·UUID 검증보다 먼저 수행한다.
- `CLOSET_API_BASE_URL`의 세션 검증 경로가 실제 배포된 closet-service에 존재하고 같은 세션을 검증하는지 별도 확인해야 한다. 두 서버가 같은 DB를 사용한다는 사실만으로 로그인 세션이 공유되는 것은 아니다.
- 컨트롤러 성공 응답과 아래 처리된 오류에는 `Cache-Control: no-store`를 설정한다. 프레임워크·프록시 단계의 오류까지 동일한 JSON 형식을 보장하지 않는다.

권장 FE 연결 형태는 동일 origin 프록시에서 `/api/outfits/**`를 8082로, 인증·옷장·날씨 경로를 closet-service로 라우팅하는 것이다. 이는 배포 제안이며 프록시·CORS·쿠키 경로·HTTPS 적용 완료를 의미하지 않는다. 다른 origin을 쓰는 경우 credential CORS와 쿠키 정책을 실제 브라우저에서 검증한다.

## 2. 추천 요청

`POST /api/outfits/recommend` · `Content-Type: application/json`

```json
{
  "location": { "nx": 60, "ny": 127 },
  "style": "캐주얼"
}
```

| 필드 | 계약 |
|---|---|
| `location` | 필수 객체. `nx`, `ny` 두 키만 허용 |
| `location.nx` | JSON 정수 1~149. 문자열·소수·null 불가 |
| `location.ny` | JSON 정수 1~253. 위·경도가 아닌 기상청 격자 좌표 |
| `style` | 선택. `미니멀`, `클래식`, `스트리트`, `캐주얼`, `페미닌`, `스포티` 중 정확히 하나 |

`style` 생략 또는 null이면 저장된 선호 스타일 중 허용된 값을 중복 제거하여 균등 가중치로 ML에 전달한다. 선호 스타일도 없으면 스타일 제약을 보내지 않는다. 빈 문자열은 허용하지 않는다. 최상위의 다른 키, 중복 JSON 키, 뒤에 붙은 추가 JSON, 객체가 아닌 본문은 거절한다. 본문 한도는 4096바이트다.

**한 번에 1벌, 탭마다 다음 순위 (#174, 12/3 배포):** 서버는 ML에 점수 순 5벌(`k=5`)을 받아, **오늘(서울) 이미 보여 준 코디를 뺀 첫 코디 1벌**을 준다. 탭(`style`)마다 그 스타일 순위로 고른다. 예: 추천 → 미니멀 → 추천 → 스트릿 → 미니멀 = 추천 1순위, 미니멀 1순위, 추천 2순위, 스트릿 1순위, 미니멀 2순위 (탭이 달라도 같은 코디는 다시 안 나옴). 그 탭 순위를 다 봤으면 1순위를 다시 준다. 오늘 받은 코디 다시 보기는 FE가 기기(localStorage)에 저장해 보여 준다(서버 조회 API 없음).

**기본 옷(목업) 채우기 (#174 + ML #164):** 옷이 적어 그 탭에서 새 코디가 5벌 안 나오면, 빈 칸을 기본 옷(화이트·블랙)으로 채운 코디가 뒤에 붙는다. 사용자 옷이 1벌 이상 든 코디만 준다. 프로필 `sex`가 `MALE`이면 스커트·원피스·블라우스·레깅스 기본 옷은 넣지 않는다.

서버는 본인 소유의 `CONFIRMED`·`disp_yn='Y'`·`recommend_yn='Y'` 옷만 후보로 사용한다. 후보 한도는 500개이며 초과 시 일부만 잘라 추천하지 않고 422를 반환한다. 날씨는 서버가 closet-service의 `/api/weather?nx=…&ny=…`로 조회한다. 날씨 실패·비정상 응답은 `forecast` 생략으로 처리하여 추천을 계속 시도한다. 따라서 성공 응답만으로 날씨 반영 성공을 판단할 수 없다.

### 성공 — 200 JSON

아래 값은 설명용 예시이며 실제 ML 결과나 성능 증거가 아니다.

```json
{
  "requestId": "123e4567-e89b-42d3-a456-426614174000",
  "items": [
    {
      "id": "42",
      "name": "흰 티셔츠",
      "category": "상의",
      "sub_category": "티셔츠",
      "color": "화이트",
      "color_hex": "#FFFFFF",
      "preview_url": "/api/closet/preview?id=42",
      "mock": false
    },
    {
      "id": "mock:bottom/denim_black",
      "name": "블랙 데님",
      "category": "하의",
      "sub_category": "데님",
      "color": "블랙",
      "color_hex": "#222222",
      "preview_url": "/api/closet/mockup?key=mockups/v1/bottom/denim_black.webp",
      "mock": true
    }
  ],
  "reasons": ["추천 사유 예시"],
  "remaining": 4,
  "template": "ML이 반환한 템플릿",
  "roles": { "42": "이너" },
  "modelVersion": "ML이 반환한 버전"
}
```

- 키는 위처럼 camelCase와 snake_case가 혼용된다. `subCategory`, `previewUrl`로 임의 변환하지 않는다.
- `requestId`: 저장된 추천 UUID. 선택 요청에 그대로 사용한다.
- `items[].mock`: `true`면 **기본 옷(목업)**. `id`가 `mock:…`이고 옷장에 없으므로 FE는 "기본 옷" 표시, 눌러도 옷장 상세로 가지 않게 한다. 사진은 `preview_url`(closet-service `GET /api/closet/mockup`, 로그인한 누구나) 그대로. 가상 피팅에는 `id` 그대로 보낼 수 있다(§3-1). 오늘 코디 선택·캘린더에는 사용자 옷만 기록된다.
- `items`: 선택된 옷 표시 정보. `id`는 문자열로 유지한다. `name`, `sub_category`, `color_hex`는 DB상 null 가능. `preview_url`은 이미지가 없으면 null이며 있으면 상대 경로이므로 closet-service로 라우팅해야 한다. 이미지·분석 원문은 응답에 넣지 않는다.
- `reasons`: ML 설명 문자열 배열(빈 배열 가능). `template`, `modelVersion`: ML의 비어 있지 않은 문자열. 고정 enum으로 취급하지 않는다.
- `roles`: 옷 ID → `이너` 또는 `겉`인 객체. 모든 item에 반드시 역할이 있다는 보장은 없다.
- `remaining`: 이번 성공 저장 후 남은 일일 추천 횟수. 일일 한도 5회, DB 시각 기준 `Asia/Seoul` 자정부터 다음 자정 전까지 계산한다.
- 날씨·ML 호출 후 저장 트랜잭션에서 회원·선택 옷·한도를 재확인한다. 실패한 추천은 이 서비스의 저장 경로에서 횟수를 소비하지 않는다. 성공 응답을 잃고 POST를 재시도하면 새 추천과 횟수 소비가 발생할 수 있다(멱등 키 미제공).

## 3. 추천 선택

`PUT /api/outfits/{requestId}/selection` · 본문 불필요 · 동일 쿠키·CSRF 헤더 필요.

- 성공: `204 No Content`. JSON 파싱하지 않는다.
- 본인의 **서울 기준 오늘** 추천만 선택할 수 있다. 타인·과거 날짜·존재하지 않는 UUID는 모두 `404 RECOMMENDATION_NOT_FOUND`다.
- #108의 선택 저장 계약: 오늘의 기존 선택을 N으로 바꾸고 대상만 Y로 갱신하는 처리, **KST 오늘의 활성 캘린더 및 구성 교체**만 하나의 트랜잭션으로 처리한다. 하나라도 실패하면 모두 롤백하며 부분 성공을 반환하지 않는다. 과거 날짜의 선택·캘린더는 변경하지 않는다.
- 활성 캘린더는 본인·KST 오늘·`disp_yn='Y'`인 기록이다. 없으면 생성하고, 있으면 해당 기록의 옷 구성을 선택한 추천의 구성으로 교체한다.
- 선택·재선택은 `saved_outfits`와 `saved_outfit_items`를 생성·수정·삭제하지 않는다. 기존 저장 행은 그대로 유지하며, 삭제되거나 편집된 저장 코디를 재선택으로 복구하지 않는다. 저장 목록에 추가하려면 명시적으로 `POST /api/saved-outfits`를 호출한다.
- 과거 선택 이력을 저장 목록으로 자동 backfill하지 않는다. **저장한 코디를 오늘 입기·다른 날에 배정하기** 또는 **그날의 옷 구성만 수정하기**에는 이 선택 API 대신 `closet-service`의 `PUT /api/calendar/{date}`를 사용한다([요청 예시](FE_API_HANDOFF.md#13-캘린더-등록전체-교체-미배포-로컬-계약)). 이 경로는 원본 추천의 선택 상태를 바꾸거나 코디를 자동 저장하지 않는다.
- 선택은 추천 횟수를 추가 소비하지 않는다. UUID 경로는 표준 8-4-4-4-12 형태의 16진수(대소문자 허용)여야 한다.
- `GET /api/outfits/today`는 본인의 KST 오늘 추천을 조회한다. 응답 필드는 `limit`, `remaining`, `recommendations`이며 추천은 `recommendedAt` 오름차순이다. KST 자정 이상·다음 자정 미만을 경계로 하며 숨김·삭제 의류는 결과에서 제외한다. 과거 이력 조회는 이 계약에 포함하지 않는다. 011 이전 기존 row는 원래 항목 순서·목업 상세를 완전 복원할 수 없다. 011 적용 후 신규 추천은 목업을 포함한 항목 순서와 상세를 보존한다. 선택 해제 API는 제공하지 않는다. 저장 코디 목록은 별도 `closet-service`(8081)의 미배포 로컬 계약인 `GET /api/saved-outfits`로 조회한다([FE 연동 요약 §15](FE_API_HANDOFF.md#15-저장-코디-목록-조회-미배포-로컬-계약)). 본인 세션 쿠키가 필요하며 CSRF·날짜·본문·`user_id`는 불필요하다. 응답의 `savedOutfitId`로 `PUT /api/calendar/{date}`에 배정할 수 있다. 저장 코디 쓰기도 closet-service의 미배포 로컬 계약을 따른다([FE 연동 요약 §16](FE_API_HANDOFF.md#16-저장-코디-생성전체-교체삭제-미배포-로컬-계약)). `POST /api/saved-outfits`는 `{"requestId":"123e4567-e89b-42d3-a456-426614174000"}`로 본인 추천을 저장할 수 있고 기존 `{"calendarDate":"2026-12-02"}` 계약도 유지한다. 두 필드 중 정확히 하나만 보내며 혼용·누락·잘못된 UUID는 `400`, 본인 추천/활성 날짜 없음은 `404`다. `requestId`는 현재 표시 중인 본인 확정 옷과 추천의 목업 상세(신규 스냅샷 또는 legacy v1 복원값)을 복사하며 실제 의류가 한 벌 이상이고 기존 저장과 전체 구성이 다르면 `201`, 하나도 없으면 `409`다. 숨김·삭제 실제 의류 제외나 유효한 목업 혼재만으로 전체 실패하지는 않는다. 단, 목업 스냅샷과 ID 집합 불일치 또는 목업 데이터 검증 실패는 일부 저장하지 않고 `503`으로 전체 취소한다. `calendarDate`는 기존대로 활성 날짜의 전체 구성을 복사하며 빈 구성이나 전체 복사 불가는 `409`다. 같은 회원의 실제 저장되는 전체 `closet_item_id` 집합과 목업 ID 집합이 기존 저장과 순서 무관하게 같으면 `409`다(`calendarDate`·`requestId` 각각 및 교차 요청 포함). 일부 의류만 겹치는 구성은 허용하며, 중복이 아닌 새 저장은 `201`·`{"savedOutfitId":"42"}`를 반환한다. 캘린더·추천 선택 상태는 바꾸지 않는다. 추천 출처는 저장하지 않는다. `PUT /api/saved-outfits/{id}`는 `{"closetItemIds":["3","4"]}`로 기존 저장 구성만 전체 교체하고 ID·`savedAt`을 유지한다. 다른 저장 코디와 실제 의류·목업 ID 집합이 모두 같으면 `409`, 자기 현재 구성 그대로는 `204`다. 본인의 숨긴 확정 의류는 해당 저장에 이미 있던 것만 유지할 수 있다. `DELETE /api/saved-outfits/{id}`는 본문 없이 저장 코디와 구성만 물리 삭제하며 재삭제는 `404`다. PUT·DELETE 성공은 `204`·빈 본문이다. POST·PUT은 지정 필드만 있는 JSON으로 요청하며 입력 오류 `400`·크기 초과 `413`·지원하지 않는 Content-Type `415`를 구분한다. 모든 쓰기는 본인 세션과 같은 세션의 CSRF 토큰이 필요하다. DELETE 후 캘린더 조회와 다른 저장 코디·의류 유지 확인 절차는 §16을 따른다. 같은 추천을 재선택해도 저장 목록은 바뀌지 않으며 삭제한 저장 코디도 복구되지 않는다. 개발서버·실제 FE 쓰기 연동은 미검증이다. 캘린더 조회는 별도 `closet-service`(8081)의 로컬 계약인 `GET /api/calendar?month=YYYY-MM`, `GET /api/calendar/{date}`를 따른다([FE 연동 요약 §12](FE_API_HANDOFF.md#12-캘린더-조회-미배포-로컬-계약)). 세션 쿠키가 필요하고 GET에는 CSRF가 필요하지 않다. 별도 배포·FE 상태 복원 검증은 수행하지 않았다.

## 3-1. 가상 피팅 (PR #179, 머지·배포 전)

추천 코디를 마네킹에 입힌 사진. 1장 15~20초라 **요청 → 작업 번호 → 3초마다 상태 확인 → 사진** 방식이다. 같은 쿠키·CSRF 헤더(POST만 CSRF).

### `POST /api/outfits/fitting`
```json
{ "items": [ { "id": "42", "slot": "top" }, { "id": "mock:bottom/denim_black", "slot": "bottom" } ], "avatar": "female" }
```
| 필드 | 계약 |
|---|---|
| `items` | 필수 1~5벌, 같은 옷 두 번 불가. **하의나 원피스가 꼭 있어야** 함 |
| `items[].id` | 내 확정 옷 id(문자열·정수) 또는 추천 응답의 기본 옷 id(`mock:…`) |
| `items[].slot` | 선택. `top`·`mid`·`jacket`·`outer`·`bottom` (추천 화면 칸) → 겹쳐 입는 순서 |
| `items[].role` | 선택. `이너`·`겉` — 추천 응답 `roles[옷 id]` 그대로 (니트 위 걸친 셔츠, 원피스 안 티셔츠처럼 종류만으로 안 나뉘는 겹쳐 입기). 그 밖의 값은 400. 홈에서 직접 고른 코디는 빼도 됨 |
| `avatar` | 선택. `female`·`male`. 생략하면 프로필 `sex` |

- `202` `{"jobId":"…","status":"PENDING","pollAfterMs":3000}`
- **구성 조건** (ML과 같은 기준, 어기면 `400 INVALID_REQUEST`): 하의나 원피스가 꼭 있고 각각 1벌까지, 상의는 2벌(이너+겉)까지, 덧입기·아우터끼리 같은 칸 금지, 같은 옷 두 번 금지. 상의끼리 같은 칸은 허용, 하의·원피스의 칸은 안 봄
- `200` 같은 코디(마네킹·옷·칸·역할·사진, ML 프롬프트 버전도 같음)를 전에 만들었으면 바로 `{"jobId":"…","status":"DONE","imageUrl":"/api/outfits/fitting/{jobId}/image"}` (한도에 안 셈)
- 만드는 중인 작업이 있으면 새로 만들지 않고 그 작업을 돌려준다 (사용자당 동시에 1개)
- 하루 **5장** (서울 자정 기준, 같은 코디 재사용·실패는 안 셈)

### `GET /api/outfits/fitting/{jobId}`
```json
{ "jobId": "…", "status": "PENDING", "waitingFor": "TIDY", "pollAfterMs": 3000, "createdAt": "2026-12-03T11:20:00+09:00" }
```
| status | 뜻 | FE |
|---|---|---|
| `PENDING` | 대기. `waitingFor: "TIDY"`면 옷 사진 AI 정리가 끝나길 기다리는 중 (최대 5분, 정리 사진으로 입힘) | "사진 정리 중이에요" / "만드는 중이에요" |
| `RUNNING` | 만드는 중 | "만드는 중이에요" |
| `DONE` | `imageUrl` | 사진 표시 |
| `FAILED` | `errorCode`: `GENERATION_FAILED`(만들기 실패), `TIMEOUT`(너무 오래 걸림), `BUSY`(요청이 많아 밀림) | 실패 안내, 다시 시도 |

- `pollAfterMs`(3초)마다 확인, **2분** 넘으면 FE에서 멈춤. 화면을 다시 열면 `jobId`로 이어서 확인 가능
- `finishedAt`은 끝난 뒤에만

### `GET /api/outfits/fitting/{jobId}/image`
`200` WebP 세로 1024×1536, `<img src>`로 사용. 끝나기 전·남의 작업이면 `404 FITTING_NOT_FOUND`.

### 피팅 오류
| HTTP | 코드 | 상황 |
|---|---|---|
| 400 | `INVALID_REQUEST` | 본문 형식·벌 수·칸·`avatar` 값, 하의·원피스 없음 |
| 400 | `SEX_REQUIRED` | `avatar` 생략 + 프로필 성별 없음 |
| 404 | `ITEM_NOT_FOUND` | 없거나 남의 옷·확정 전·없는 기본 옷 |
| 404 | `FITTING_NOT_FOUND` | 없거나 남의 작업 |
| 422 | `NO_IMAGE` | 사진 없는 옷 |
| 429 | `DAILY_LIMIT_REACHED` | 오늘 5장 다 씀 |
| 503 | `FITTING_UNAVAILABLE` | 서버 피팅 설정(저장소) 없음 |

401·403·413·503 `DB_UNAVAILABLE`은 아래 공통 계약과 같다.

## 4. 오류 계약

컨트롤러에서 처리한 오류 본문은 `{"code":"EMPTY_CLOSET"}` 형태다. FE는 HTTP 상태와 `code`를 함께 분기하고 upstream 응답 원문에 의존하지 않는다.

| HTTP | 실제 코드 | 발생 조건 및 FE 처리 방향 |
|---|---|---|
| 400 | `INVALID_REQUEST` | 잘못된 JSON·필드·격자·스타일·UUID 또는 요청 읽기 실패. 입력 수정 |
| 401 | `AUTH_REQUIRED` | 쿠키 없음·중복·형식 오류, 세션 검증 401, 저장 시 ACTIVE 회원 없음. 로그인 확인 |
| 403 | `FORBIDDEN` | CSRF 없음·중복·형식 오류 또는 세션 검증 403. 같은 세션의 토큰 재확인 |
| 404 | `RECOMMENDATION_NOT_FOUND` | 선택 대상이 본인의 오늘 추천이 아님 |
| 409 | `CLOSET_CHANGED` | ML 처리 중 선택 옷이 추천 가능 상태에서 이탈. 옷장 갱신 후 재시도 |
| 413 | `REQUEST_TOO_LARGE` | 추천 요청 본문이 4096바이트 초과 |
| 422 | `EMPTY_CLOSET` | 추천 후보가 없고, 본인 소유 CONFIRMED·표시 Y인 옷도 없음. 옷 등록/확정 안내 |
| 422 | `NO_ELIGIBLE_ITEMS` | CONFIRMED·표시 Y인 옷은 있지만 추천 Y 후보가 없음. 추천 허용 설정 안내 |
| 422 | `TOO_MANY_ELIGIBLE_ITEMS` | 추천 후보 500개 초과. 추천 허용 후보 수 조정 |
| 422 | `NO_COMBINATION` | 유효한 ML 응답의 outfits가 빈 배열. 조합 가능한 옷/스타일 변경 안내 |
| 429 | `DAILY_LIMIT_REACHED` | 오늘 저장된 추천이 이미 5개. 다음 서울 날짜에 재시도 |
| 502 | `ML_BAD_RESPONSE` | ML 비정상 상태/JSON/구조·잘못된 옷 ID·중복 ID·크기 초과 또는 통신 실패 등 |
| 503 | `ML_UNAVAILABLE` | ML URL/키 사용 불가 또는 ML 응답 429/503 |
| 503 | `DB_UNAVAILABLE` | 컨트롤러가 처리하는 DataAccessException/TransactionException |
| 503 | `INVALID_CLOSET_DATA` | 후보 ID가 양수가 아니거나 중복 |
| 503 | `SERVICE_UNAVAILABLE` | 세션 검증 서버 통신 실패·잘못된 응답 등 |
| 504 | `ML_TIMEOUT` | ML 요청/응답 전체 대기 제한 초과 |

인증 검증을 먼저 하므로 잘못된 본문도 미인증이면 400 대신 401/403 등이 먼저 반환될 수 있다. Content-Type 불일치(예: 415), 메서드 오류 및 프록시 오류는 위 전용 handler 밖에서 발생할 수 있어 동일 `code` JSON을 전제하지 않는다.

> 목업 저장 최신 로컬 계약: `requestId` POST는 `history_details`가 있는 신규 추천의 목업 스냅샷도 복사한다. legacy(`history_details IS NULL`)도 `outfit_recs.mockups`의 ID를 today 조회와 같은 v1 규칙으로 복원해 목업 상세 객체(ID·이름·카테고리·검증된 Blob 키)를 `saved_outfits.mockups`에 저장하고 GET 목록에 표시한다. 스냅샷과 목업 ID 집합이 불일치하거나 목업 데이터 검증에 실패하면 일부만 저장하지 않고 `503`으로 전체 요청을 실패시킨다. 실제 의류 1벌 이상 제약은 유지한다. `calendarDate` POST는 실제 의류와 그 날짜의 기본 옷(#186, 저장 코디 스냅샷으로)을 복사한다. **내 옷이 한 벌도 없는 날짜(기본 옷만)는 저장 코디로 옮길 수 없어 `409`** — 의도된 동작이며, 저장 버튼을 막는 화면 처리는 프론트 담당이다(12/3 결정). 중복은 실제 의류 ID 집합과 목업 ID 집합이 **모두** 같은 경우이며 순서는 무관하다. PUT은 실제 의류 구성만 전체 교체하고 기존 목업을 보존하며, 보존된 목업까지 포함해 중복을 판정한다. 캘린더 배정·조회는 기본 옷도 함께 다룬다(#186, `outfit_calendar.mockups`, 015). 기존 저장 코디의 목업은 복원/backfill하지 않는다.
>
> `GET /api/saved-outfits`의 `items`는 실제 의류(`mock: false`) 다음에 저장한 목업(`mock: true`, `id: "mock:…"`)을 반환한다. 이미지 키는 camelCase `previewUrl`이며 today 응답의 snake_case `preview_url`과 구분한다. 목업 URL은 `/api/closet/mockup?key=…`이고 실제 의류 URL은 `/api/closet/preview?id=…`(또는 null)이다.
>
> **실행 전 DB:** 기존 DB는 011 적용 상태를 확인하고 `012_saved_outfits_mockups.sql`을 **목업 저장 코드 실행 전에 한 번** 적용한다(`saved_outfits.mockups jsonb NOT NULL DEFAULT '[]'`). 사용자에게서 적용 완료 보고를 받았으나 이번 작업에서 실제 DB 구조·적용 여부는 확인하지 않았다. legacy 목업 복원 보완 자체에는 추가 SQL이 필요 없다. fresh DB는 최신 `schema.sql`만 사용하며 이미 적용한 migration은 재실행하지 않는다.

## 5. DB 계약 및 반영 주의

근거: `db/closet/schema.sql`, `migrations/005_outfit_recs.sql`, `006_outfit_recs_selected_yn.sql`, `007_saved_outfits_and_calendar.sql`, `008_saved_outfit_id.sql`. 추천 이력 상세는 `011_outfit_recs_history_details.sql`의 `history_details`를 사용한다. Postman 실행 전 기존 DB는 010 적용을 확인한 뒤 로컬 DB에 011을 수동으로 한 번 적용한다. fresh DB는 최신 `schema.sql`만 사용한다. 이미 적용한 migration 재실행 및 fresh schema에 migration 중복 적용은 금지하며 실제 DB 반영 여부는 별도 확인한다.

| 테이블 | 사용 내용 |
|---|---|
| `public.user_info` | ACTIVE 회원 확인·동시 요청 직렬화를 위한 행 잠금, `preferred_styles` 읽기 |
| `public.closet_items` | 본인 추천 후보 조회, 선택된 옷 저장 직전 재확인 및 행 잠금 |
| `public.outfit_recs` | UUID PK `request_id`, FK `user_id`, nullable `style`, timestamptz `recommended_at`, `selected_yn`(Y/N, 기본 N) |
| `public.outfit_recs_items` | `request_id`+`closet_item_id` 복합 PK, 각 추천/옷 테이블 FK |
| `public.saved_outfits` | 내부 identity PK `id`, 별도 자동 생성 UNIQUE bigint `outfit_id`(외부 `savedOutfitId` 문자열), FK `user_id`, `saved_at`(timestamptz, 기본 now()), `mockups`(jsonb, 기본 `[]`, NOT NULL; 012) |
| `public.saved_outfit_items` | `saved_outfit_id`+`closet_item_id` 복합 PK, `saved_outfit_id`는 `saved_outfits.outfit_id` 참조, 저장 코디 삭제 CASCADE·옷 삭제 RESTRICT |
| `public.outfit_calendar` | identity PK `id`, FK `user_id`, `outfit_date`(date), `disp_yn`(Y/N, 기본 Y). 활성 기록에만 `(user_id, outfit_date)` 유니크 인덱스 |
| `public.outfit_calendar_items` | `calendar_id`+`closet_item_id` 복합 PK, 캘린더 삭제 CASCADE·옷 삭제 RESTRICT |

추천 생성 시 추천 ID·회원·요청 스타일·시각·선택 여부와 옷 연결을 저장하며, 011 이후 신규 row는 `history_details`에 목업을 포함한 항목 순서·상세를 보존한다. #108 선택 시에는 `selected_yn`과 KST 오늘 캘린더 및 그 옷 연결만 갱신한다. 저장 코디 신규 생성은 명시적 `POST /api/saved-outfits`에서만 수행하며 `calendarDate`는 기존 캘린더 전체 구성 복사 계약을 유지한다. `requestId`는 추천 중 현재 표시 중인 본인 확정 옷과 추천의 목업 상세(신규 스냅샷 또는 legacy v1 복원값)을 복사하며 실제 의류가 한 벌 이상이면 `201`, 없으면 `409`다. 숨김·삭제 실제 의류 제외나 유효한 목업 혼재만으로 전체 실패하지는 않는다. 단, 목업 스냅샷과 ID 집합 불일치 또는 목업 데이터 검증 실패는 일부 저장하지 않고 `503`으로 전체 취소한다. `source_request_id`는 제거되어 추천 출처를 저장·보존하지 않는다. 기존 저장 구성은 선택·재선택으로 바꾸지 않는다. 목록 정렬은 `saved_at DESC, outfit_id DESC`이며 내부 PK `id`를 외부 API 식별자로 사용하지 않는다. 011 이전 기존 row에는 원래 항목 순서·목업 상세가 없어 완전 복원할 수 없다. `style` 생략 시 적용한 선호 스타일도 별도 스냅샷으로 저장하지 않는다.

신규 DB에만 전체 `schema.sql`을 사용한다. 기존 DB는 실제 구조와 이력을 먼저 확인한다. 005는 추천 두 테이블이 없는 DB용이며, 파일 주석상 dev DB에는 기존 테이블이 있어 구조를 확인하고 006부터 적용하도록 되어 있다. 이는 현 DB 조회 결과가 아니다. 006은 `selected_yn`을 한 번 추가하는 SQL로 반복 실행용이 아니다. 기존 추천은 기본 N이 된다. `spring.sql.init.mode=never`이므로 앱 시작이 migration 실행을 대신하지 않는다.

007은 저장 코디·캘린더 4개 테이블과 활성 캘린더 유니크 인덱스를 추가한다. `IF NOT EXISTS`는 수동 생성된 기존 객체의 정의까지 검증하거나 보정하지 않는다. 적용 전 실제 컬럼·PK·FK·CHECK·부분 유니크 인덱스를 007과 대조하고, 차이가 있으면 별도 정합화 절차를 확인한다. 이 문서 작업에서는 개발 DB 조회·적용을 수행하지 않았다.

### 008 전환 절차 (empty-only, 실행 전 필수 확인)

- **신규 설치:** 최신 `schema.sql`만 사용한다. 신규 스키마에 007·008을 다시 적용하지 않는다.
- **기존 DB:** 007 적용 상태와 실제 카탈로그(컬럼·기본값/identity·PK·UNIQUE·FK·인덱스)를 대조한 뒤에만 `008_saved_outfit_id.sql`을 한 번 적용한다. 008은 007 다음의 **empty-only migration**이며 데이터 이관 도구가 아니다.
- **쓰기 중단:** 신구 앱/DB 스키마는 호환되지 않는다. 관련 앱·배치의 쓰기를 중단하고 진행 중 트랜잭션을 정리한 다음, 백업과 복구 가능성을 확인한다. 적용 계정의 DDL 소유권/롤과 앱 실행 롤의 테이블·새 시퀀스 권한을 확인한다.
- **비어 있지 않으면 중단:** `saved_outfits` 또는 `saved_outfit_items`에 데이터가 있으면 적용을 중단한다. 통과를 위해 임의 DELETE/TRUNCATE하거나 스키마를 재생성하지 않는다. 별도 데이터 이관·승인 계획이 필요하다.
- **적용 후 검증:** 내부 `id` PK와 별도 자동 생성 UNIQUE bigint `outfit_id`, 구성 FK의 `outfit_id` 참조, `source_request_id` 제거, 목록 정렬 및 실제 앱 롤의 INSERT/시퀀스 사용 권한을 확인한다. 기존 클라이언트의 savedOutfitId 캐시를 무효화하고 새 목록을 조회한 뒤 신규 앱과 함께 쓰기를 재개한다.
- **롤백:** 이전 앱만 단독으로 되돌리지 않는다. 쓰기를 다시 중단하고 앱·DB를 함께 복구할 검증된 계획과 백업을 사용한다. 이 문서 작업에서는 외부 DB 조회·적용·권한 검증을 수행하지 않았다.

일일 단일 선택 및 횟수 제한은 서비스의 회원 행 잠금과 트랜잭션으로 조정한다. `outfit_recs` 자체에 날짜별 한도·하루 단일 선택 유니크 제약은 없다. 007의 활성 캘린더 유니크 인덱스는 이와 별개다. 명시적 저장 POST는 같은 회원의 기존 저장 코디와 실제 저장되는 전체 `closet_item_id` 집합과 목업 ID 집합이 순서와 무관하게 같으면 `409`다. `calendarDate`·`requestId` 각각의 재요청뿐 아니라 두 입력 경로 사이의 중복도 동일하게 거절한다. 일부 의류만 겹치는 구성은 저장할 수 있다. PUT도 다른 저장 코디와 실제 의류·목업 ID 집합이 모두 같으면 `409`이며, 자기 현재 구성 그대로의 요청은 `204`다. 중복 방지 자체 때문에 기존 데이터를 삭제하거나 추가 SQL을 적용하지 않는다. 목업 저장에는 012를 먼저 적용해야 한다.

## 6. 설정 및 배포 체크리스트 — 미검증 항목

아래는 실행자가 확인할 목록이며 이 문서 작업에서는 설정 변경·migration·배포·네트워크 호출을 수행하지 않았다. 실제 값이나 비밀키를 문서/FE/Git에 적지 않는다.

- [ ] Java 21 및 현재 Gradle/Spring Boot 구성으로 통합 빌드·관련 테스트를 실행하고 결과 확인.
- [ ] `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_CA_CERT`를 배포 환경에 공급. 추천 서비스의 기본 DB TLS는 `verify-full`이며 CA 파일 접근·호스트 인증 확인.
- [ ] `dev-no-ca`는 prod/production이 아닌 조건에서 `sslmode=require`로 바뀌는 개발용 예외다. 운영에 검증 생략 설정을 적용하지 않음.
- [ ] 실제 DB 테이블·FK·권한·`selected_yn` 및 007→008 반영 상태를 확인. 수동 생성된 저장 코디·캘린더 객체가 있으면 007의 실제 정의와 대조. 파괴적 schema 재적용 금지.
- [ ] 선택 갱신·KST 오늘 활성 캘린더/구성 교체의 전체 롤백과 과거 기록 비변경을 검증. 추천 서비스 DB 권한은 이 선택 경로에 저장 코디 INSERT/UPDATE/DELETE를 요구하지 않는지 확인. 선택·재선택·실패 시 기존 저장 목록/편집본이 그대로이며 삭제한 저장이 복구되지 않는지 확인. 명시적 저장 POST에서만 새 행과 외부 `outfit_id`가 생성되는지 검증. `calendarDate`는 기존 전체 복사, `requestId`는 현재 표시 중인 본인 확정 옷 한 벌 이상 복사 시, 기존 저장과 실제 의류·목업 ID 집합 조합이 다르면 201·없거나 전체 집합이 같으면 409인지 별도 검증. 첫 저장은 201(이미 같은 구성이 있으면 409), 재요청은 409이며 저장 행 수가 유지되는지 확인. calendarDate/requestId 각각 및 교차·순서 변경 중복, 부분 교집합 허용, PUT의 다른 저장과 중복 409·자기 현재 구성 204도 확인. 012 적용 확인 후 기존 데이터 삭제 없이 검증.
- [ ] `CLOSET_API_BASE_URL` 설정. 기본 `http://127.0.0.1:8081`; 다른 컨테이너/서버에서는 loopback이 closet-service가 아님. HTTPS origin 또는 HTTP loopback만 허용하며 경로·사용자정보·쿼리·fragment는 허용하지 않음. 잘못된 값은 생성자에서 실패.
- [ ] closet-service의 `/api/internal/session/verify` POST가 쿠키와 CSRF를 검증하고 `200 application/json`의 문자열 `id`를 반환하는지 통합 확인. 인증 연결은 3초, 날씨 연결은 5초 제한이며 HTTP redirect를 따라가지 않음.
- [ ] `ML_API_URL`, `ML_API_KEY`를 서버에 공급. URL에는 클라이언트가 `/v1/outfits/recommend`를 붙이므로 전체 endpoint를 중복 입력하지 않음. HTTPS 또는 HTTP loopback 허용. 단독 `dev` profile에서만 코드의 정확한 사설 HTTP 개발 주소 예외가 있음. 사설 HTTP 주소 전반이 허용되는 것은 아님.
- [ ] ML 키는 비어 있지 않은 인쇄 가능한 ASCII(공백 제외)여야 하며 `X-API-Key`로 전달. ML 연결 2초, 전체 대기 기본 10초, 응답 64KiB 제한·redirect 미허용 조건에서 실제 연동 확인.
- [ ] FE 라우팅·쿠키 전달·CSRF 토큰·credential CORS·preview 상대 URL을 실제 브라우저에서 확인. 세션 검증 내부 경로의 외부 노출 정책도 검토.
- [ ] 정상 추천/선택, 빈 옷장 및 추천 제외 옷장 422, 조합 없음, 당일 5회/6회, 동시 추천·선택, 서울 자정 경계, 세션 만료·CSRF 실패, ML 장애·날씨 fallback·DB 장애를 검증.
- [ ] 배포 artifact·환경 주입·헬스체크·실제 프록시 경로를 별도 확인. 이 문서는 추천 서비스용 배포 스크립트가 존재하거나 적용됐다고 보장하지 않음.

## 근거 파일

- `recommendation-service/src/main/java/com/clueless/recommendation/controller/OutfitController.java`
- `recommendation-service/src/main/java/com/clueless/recommendation/service/RecommendationService.java`
- `recommendation-service/src/main/java/com/clueless/recommendation/service/impl/RecommendationServiceImpl.java`
- `recommendation-service/src/main/java/com/clueless/recommendation/service/ClosetBridge.java`
- `recommendation-service/src/main/java/com/clueless/recommendation/mapper/RecommendationMapper.java`
- `recommendation-service/src/main/java/com/clueless/recommendation/repository/RecommendationRepository.java`
- `recommendation-service/src/main/java/com/clueless/recommendation/client/OutfitMlClient.java`
- `recommendation-service/src/main/resources/application.yml`, `build.gradle`
- `db/closet/schema.sql`, `db/closet/migrations/005_outfit_recs.sql`, `006_outfit_recs_selected_yn.sql`
