# API 계약 요약 (프론트 관점)

BE 명세 원문은 `backend/docs/FE_API_HANDOFF.md`(추천·피팅은 `backend/docs/OUTFIT_API.md`)이고, 프론트가 실제로 따르는 규칙은 각 `src/api/*.ts` 맨 위 주석에 있습니다. 여기에는 **프론트가 알아야 할 것만** 도메인별로 적습니다. BE 내부 로직·DB 구조는 적지 않습니다.

## 공통

- 서비스: `closet-service`(8081) = 로그인·옷장·캘린더·저장 코디·친구·날씨. `recommendation-service`(8082) = `/api/outfits/**`(추천·선택·피팅).
- 인증: Google 로그인 + 서버 세션 쿠키. GET 외 요청은 `X-CSRF-TOKEN` 헤더 필요 (값은 `/api/auth/me` 응답 헤더).
- 성공: 본문이 곧 데이터. 본문 없는 성공은 204.
- 실패: **본문 없이 상태 코드만** (추천·피팅은 `code`가 올 수 있음). 상태 코드별 화면 문구는 각 `api/*.ts`의 `ERRORS` 표.
- id: JSON **문자열**(bigint). 기본 옷(목업)은 `mock:<종류>/<이름>` 꼴 문자열.
- 날짜: `YYYY-MM-DD`, 월: `YYYY-MM`, "오늘"은 한국 시간 기준으로 서버가 정함.
- 겹친 오류: 형식·중복 검사(400)가 대상 존재 검사(404)보다 먼저 (캘린더 쓰기).

## 로그인·내 정보 (`api/auth.ts`)

| 요청 | 프론트가 알아야 할 것 |
| --- | --- |
| `GET /oauth2/authorization/google` | `fetch`가 아니라 화면 이동. 성공하면 BE가 신규 `#/onboard`, 기존 회원 `#/`로 돌려보냄 |
| `GET /api/auth/me` | `{ id, userName, nickName, email, preferredStyles, friendTag }` + 응답 헤더 CSRF 토큰. `preferredStyles`가 비었으면 첫 설정 전으로 봄. **성별은 돌려주지 않음** |
| `PATCH /api/auth/me` | `{ sex: 'MALE'\|'FEMALE', nickName?, preferredStyles? }`. **`sex` 필수** (빠지면 400, 2026-12-02) |
| `POST /api/auth/logout` | 204, CSRF 필요 |

## 옷장 (`api/items.ts`)

| 요청 | 프론트가 알아야 할 것 |
| --- | --- |
| `POST /api/closet/analyze` | multipart `image` 1개, JPEG·PNG·WebP, 최대 10 MiB. 한 번에 200 응답 (BE가 ML을 최대 10초 기다리고 넘으면 504). `previewImg`는 5분 유효 주소. `sub_category`·`color`·`hex`는 `null`, `styles`는 `[]`일 수 있음. 422 = 옷을 알아보지 못함 |
| `POST /api/closet/items/{id}/confirm` | 바꾼 값만 보냄, 204 |
| `PATCH /api/closet/items/{id}` | 바꿀 칸만, 204. 추천 제외는 `recommend_yn: 'N'\|'Y'` (BE 문서상 "미배포 로컬", 개발 서버 반영 `[확인 필요]`) |
| `GET /api/closet/items` | `category`·`color`·`recommend_yn`·`sort` 모두 선택. `sort`: `least_recently_worn`·`recently_worn`·`most_worn`·`most_recommended`, 없으면 최근 넣은 순. 순서는 서버가 정함 |
| `GET /api/closet/items/{id}` / `DELETE` | 상세 / 삭제. 지운 옷도 캘린더·저장 코디에는 남음 (프론트가 '옷장에서 삭제된 옷입니다.'로 표시) |
| `GET /api/closet/preview?id=` | 확정한 옷 사진 (이미지 자체, 세션 쿠키 필요) |
| `GET /api/closet/mockup?key=` | 기본 옷(목업) 사진 |

- 서버는 "지운 옷" 표시를 주지 않습니다. 프론트가 전체 옷장 목록에 없는 숫자 id를 지운 옷으로 봅니다 (`useIsDeletedItem`).

## 캘린더·저장한 코디 (`api/calendar.ts`)

| 요청 | 프론트가 알아야 할 것 |
| --- | --- |
| `GET /api/calendar?month=YYYY-MM` | 기록 있는 날만, `{ date, status: WORN\|PLANNED, previewUrl }`. 상태는 서버가 한국 시간으로 정함 |
| `GET /api/calendar/{date}` | 하루 상세, 기록 없으면 404. `items`에 기본 옷이 `mock: true`로 섞여 옴 (내 옷에는 `mock` 칸 없음) |
| `PUT /api/calendar/{date}` | `{ savedOutfitId }` 또는 `{ closetItemIds }` 중 하나, **통째로 교체**. 빈 배열은 400 (지우려면 DELETE). 저장 코디가 비었거나 쓸 수 없으면 409 |
| `DELETE /api/calendar/{date}` | 그날 기록 지우기 |
| `GET /api/saved-outfits` | 최근 저장 순. 기본 옷 포함 |
| `POST /api/saved-outfits` | `{ calendarDate }` 또는 `{ requestId }`(오늘 받은 추천). 같은 요청도 매번 새로 만들어서 **자동 재시도 금지**. 같은 구성을 이미 저장했으면 409. 내 옷이 하나도 없으면 409 (프론트가 보내기 전에 막음) |
| `PUT /api/saved-outfits/{id}` | 내 옷만 교체, 기본 옷은 그대로. 기본 옷 id를 넣으면 400 |
| `DELETE /api/saved-outfits/{id}` | 다시 지우면 404 |

- 캘린더와 저장한 코디는 서로 **복사**입니다. 복사한 뒤 한쪽을 고쳐도 다른 쪽은 바뀌지 않습니다.
- 413 = 본문 64 KiB 초과, 415 = `Content-Type`이 JSON이 아님, 503 = DB 오류.

## 코디 추천·선택 (`api/outfits.ts`)

| 요청 | 프론트가 알아야 할 것 |
| --- | --- |
| `POST /api/outfits/recommend` | `{ location: { nx, ny }, style? }`. **다른 칸을 넣으면 400**. `style`을 빼면 서버가 저장된 좋아하는 스타일을 씀. 한국 시간 하루 5회(성공만 셈), 넘으면 429 `DAILY_LIMIT_REACHED`. 응답: `requestId`, `items`(기본 옷 섞임), `roles`(옷 id → `'이너'`·`'겉'`, 일부 없음), `template`, `modelVersion`, `remaining`. 멱등 키가 없어 **자동 재시도 금지** |
| `PUT /api/outfits/{requestId}/selection` | 오늘 받은 추천을 오늘 캘린더에 반영 (저장 코디에는 넣지 않음). 404 = 오늘 것이 아니거나 없음, 409 `CLOSET_CHANGED` = 그사이 옷장이 바뀜. 내 옷이 하나도 없으면 실패 (프론트가 보내기 전에 막음) |

- 옷장이 0벌이면 프론트가 추천을 부르지 않고 옷 등록을 안내합니다 (#216).

## 날씨 (`api/weather.ts`)

- `GET /api/weather?nx&ny` (기상청 격자, 로그인 불필요). 응답은 기상청 예보 모양이라 프론트가 `{ now, low, high, sky }`로 바꿉니다.
- 격자 범위 밖은 명세상 400이지만 실제로는 **401**이 옵니다 (2026-11-30 확인). 프론트가 범위 밖을 보내기 전에 막습니다.

## 친구 (`api/friends.ts`, BE #177)

- `POST /api/friends/lookup`(조회지만 POST라 CSRF 필요), `POST /api/friend-requests` → 201 `{ relationId }`, `GET /api/friend-requests?direction=incoming|outgoing`, `PATCH /api/friend-requests/{relationId}` `{ action: 'accept'|'reject' }` → 204, `GET /api/friends`, `DELETE /api/friends/{friendId}`, `DELETE /api/friend-requests/{relationId}`.
- 친구 코드는 영문·숫자 8자리 (`/api/auth/me`의 `friendTag`). 형식이 틀리면 프론트가 보내기 전에 막습니다.
- 친구가 볼 수 있는 옷은 서버 `share_yn`. 친구의 공개 옷 목록과 친구별 OOTD 목록(작성자로 거르기)은 아직 없습니다. OOTD 글 목록(`GET /api/community/posts`)은 `cursor`만 받습니다.

## 프론트에 아직 연결하지 않은 것 (가짜 데이터)

화면은 아직 `useMockStore`·`seed.ts`의 가짜 데이터를 씁니다.

- **BE `main`에 머지됨, 프론트 미연결** (개발 서버 배포 여부 `[확인 필요]`)
  - OOTD 글: 올리기·목록·상세·사진·수정·삭제·좋아요 (`OotdPostController`, BE #180 → #201)
  - 댓글: 글 댓글과 조합 제안 댓글의 목록·쓰기·수정·삭제 (`OotdCommentController`)
  - 코디 부탁: 만들기·수정·삭제·조합 제안·고르기·목록·상세·후보 옷 사진 (`OutfitRequestController`, BE #181 → #219)
  - `backend/docs`에 명세 문서가 아직 없어, 연결할 때 컨트롤러와 BE PR 본문을 읽고 계약을 이 파일에 옮깁니다.
- **BE API 없음**: 내 프로필 소개·사진. `[확인 필요]` BE 일정.
- **화면 쪽 가짜 데이터**: 홈 코디 줄의 옷은 서버 옷장이 아니라 가짜 옷입니다. 홈 트렌드 코디의 [이 코디로 입을래요]·[저장하기]도 가짜 입은 기록·저장한 코디에 남아서 캘린더(서버)에는 보이지 않습니다 (`Home.tsx`의 `TrendActs`).

## 열린 BE PR이 바꿀 것 (2026-12-04 기준)

| PR | 바뀌는 계약 | 프론트 상태 |
| --- | --- | --- |
| #179 가상 피팅 (`recommendation-service`) | `POST /api/outfits/fitting` `{ items: [{ id, slot?, role? }], avatar?: 'female'\|'male' }` (`avatar`를 빼면 프로필 성별) → 202 `jobId` (같은 코디는 200 DONE). `GET /api/outfits/fitting/{jobId}`(상태), `.../image`(WebP, `<img src>`로 씀). GET은 세션만, POST만 CSRF. 하루 5장, 사용자당 동시 1개. 옷 1~5벌, 하의나 원피스 필수. 상의끼리는 같은 칸 허용, 덧입기·재킷·코트 칸이 겹치면 400, 상의 3벌 이상 400. ML 400은 다시 시도하지 않음. 응답 `createdAt`(작업 만든 시각) | **FE #220에서 연결함 (BE #179 머지·배포 뒤 머지)**. 구성은 BE보다 좁게 앱에서 먼저 막음(`fitProblem`): 하의·원피스 중 하나만 필수(같이 못 보냄), 상의만 2벌까지, 나머지 종류는 1벌씩, 같은 옷 두 번 금지. 상의 2벌이면 두 옷의 `slot`을 빼고 보냄(지금 ML `main`은 같은 칸 두 번이면 400). 진행 중 작업을 돌려받았는데 `createdAt`이 보낸 시각보다 앞이면 주인 모르는 작업으로 보고 지금 추천에 사진을 붙이지 않음. 확인은 3초마다, 2분에 멈춤(명세대로). 멈추기 전 한 번 더 확인해 그래도 진행 중일 때만 작업을 지움. 서버 400은 원인 중립 문구, 403은 '새로고침한 뒤 다시' |
| #212 ML 겹쳐 입기 | 피팅 때 추천의 `roles`로 상의 안·밖을 정함 | #220이 `role`을 보냄 |
| #186 캘린더 기본 옷 | `PUT /api/calendar/{date}`의 `closetItemIds`에 `mock:` id를 섞을 수 있고(기본 옷만도 가능), **보낸 목록으로 기본 옷도 통째로 교체**. 없는 기본 옷 404, 같은 id 두 번 400. 추천 선택·저장 코디 배정도 기본 옷을 같이 복사. 달 보기 사진은 내 옷 우선, 없으면 기본 옷 | **FE #221 머지됨, BE #186 배포 대기**: `checkItemIds`가 캘린더 PUT에 `mock:` id 허용, `EditDay`가 기본 옷도 [빼기]·함께 전송, 기본 옷만 남아도 저장, 가짜 `setCalendarDay`도 통째 교체. 기본 옷만 남은 날의 [이 코디 저장하기]는 보내기 전에 막음(`NO_SAVE_MOCK`, 서버 409). **배포 순서: FE #221이 BE #186 배포 전(또는 같은 때)**. FE 먼저는 안전함(#186 전 서버는 하루 응답에 기본 옷을 주지 않아 FE가 `mock:` id를 보낼 일이 없음). BE 먼저면 예전 FE가 내 옷 id만 보내 기본 옷이 지워지고, 기본 옷만 있는 날은 기록이 통째로 지워짐 |
| #194, #184 옷 사진 정리 | 없음 (BE 내부) | 할 일 없음 |
