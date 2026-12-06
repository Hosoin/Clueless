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
| `PATCH /api/auth/me` | `{ sex: 'MALE'\|'FEMALE', nickName?, preferredStyles? }`. **`sex` 필수** (빠지면 400, 2026-12-02). `nickName`은 앞뒤 공백을 뺀 2~12자. 부르는 곳: 첫 설정, 설정의 스타일·성별, MY 프로필 편집의 닉네임(바뀌었을 때만, 12/4). 사진·소개는 서버 칸이 없어 세션 저장소(메모리)에만, 새로고침하면 사라짐. 서버는 PATCH마다 `sex`를 받은 값으로 덮어써서, 다른 기기에서 바꾼 성별이 이 기기의 예전 값으로 돌아갈 수 있음 [확인 필요: BE와 정할 것] |
| `POST /api/auth/logout` | 204, CSRF 필요 |

## 옷장 (`api/items.ts`)

| 요청 | 프론트가 알아야 할 것 |
| --- | --- |
| `POST /api/closet/analyze` | multipart `image` 1개, JPEG·PNG·WebP, 최대 10 MiB. 한 번에 200 응답 (BE가 ML을 최대 10초 기다리고 넘으면 504). `previewImg`는 5분 유효 주소. `sub_category`·`color`·`hex`는 `null`, `styles`는 `[]`일 수 있음. 422 = 옷을 알아보지 못함 |
| `POST /api/closet/items/{id}/confirm` | 바꾼 값만 보냄, 204 |
| `PATCH /api/closet/items/{id}` | 바꿀 칸만, 204. 추천 제외는 `recommend_yn: 'N'\|'Y'` (BE 문서상 "미배포 로컬", 개발 서버 반영 `[확인 필요]`) |
| `PATCH /api/closet/items/{id}` `{ shareYn }` | 친구 공개 `"Y"`·`"N"`(**camelCase, 대문자만**. 소문자·null·공백 400). 다른 칸과 같이 보내도 됨, 빼면 그대로. confirm에는 못 넣음. **진행 중인 코디 부탁(입을 날이 KST 오늘 이후, 취소 안 됨)의 후보 옷은 실제 변경 시 409**(본문 없음, 같이 보낸 칸도 저장 안 됨, 같은 값 재전송은 괜찮음). 404 = 없음·남의 옷·미확정·숨김. BE #229. 배포: BE가 전달한 명세 'CLOSET_ITEM_SHARE_API_FE'(12/4, 저장소에 없음)에 '운영 배포 커밋 `df3fb16`, 배포 뒤 HTTPS `/test` 200 확인'으로 적힘. 저장소의 `backend/docs/FE_API_HANDOFF.md`는 아직 '로컬 구현·미배포' 문구라 `[확인 필요]`(BE 문서 갱신) |
| `GET /api/closet/items`·`/{id}`의 `shareYn` | 목록 각 항목과 상세에 `"Y"`·`"N"`. 프론트는 `isShared`(true/false, 칸이 없으면 null) |
| `GET /api/closet/items`·`/{id}`의 `tidyStatus` | 사진 AI 정리 상태 `NONE`·`PENDING`·`RUNNING`·`DONE`·`FAILED`(BE #235, 12/4 `main` 머지, 배포 `[확인 필요]`). `NONE`은 BE 문서의 '정리 대상 아님(사진 없음)'만이 아니라 **정리 기능 전에 확정한 옷 전부**(마이그레이션 009가 기존 옷을 `NONE`으로 채우고, 확정 때만 `PENDING`)라 프론트는 표시하지 않음. `DONE`이면 `preview_url`이 정리 사진을 줌(주소는 그대로라 프론트가 `&tidy=done`을 붙여 새로 받음, 서버는 `id` 외 쿼리를 보지 않음). `PENDING`·`RUNNING`인 옷이 있을 때만 5~10초마다 다시 조회. `FAILED`는 다시 시도하지 않음. 칸이 없으면 프론트는 표시 안 함. 정리 작업자가 꺼져 있거나(`TIDY_WORKER_ENABLED` 기본 false) 429면 `PENDING`이 끝나지 않을 수 있어 프론트는 3분 뒤 다시 받기를 멈춤 |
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
| `PUT /api/saved-outfits/{id}` | `{ closetItemIds }`로 **내 옷만 통째로 교체**, 기본 옷·id·저장 시각은 그대로(기본 옷 id를 넣으면 400). 빈 배열·같은 id 두 번 400, 지금 구성 그대로면 204. 없는 코디(다른 기기에서 지움 등)·남의 코디·내 옷이 아닌 옷·확정 전 옷·**새로 넣는** 지운 옷이면 404(지운 옷 = 서버는 숨김이라, 이 코디에 원래 있던 지운 옷은 남길 수 있음), 다른 저장한 코디와 내 옷·기본 옷 구성이 모두 같으면 409. 화면: 캘린더 → 저장한 코디 [수정] (12/4) |
| `DELETE /api/saved-outfits/{id}` | 다시 지우면 404 |

- 캘린더와 저장한 코디는 서로 **복사**입니다. 복사한 뒤 한쪽을 고쳐도 다른 쪽은 바뀌지 않습니다.
- 413 = 본문 64 KiB 초과, 415 = `Content-Type`이 JSON이 아님, 503 = DB 오류.

## 코디 추천·선택 (`api/outfits.ts`)

| 요청 | 프론트가 알아야 할 것 |
| --- | --- |
| `POST /api/outfits/recommend` | `{ location: { nx, ny }, style? }`. **다른 칸을 넣으면 400**. `style`을 빼면 서버가 저장된 좋아하는 스타일을 씀. 한국 시간 하루 5회(성공만 셈), 넘으면 429 `DAILY_LIMIT_REACHED`. 응답: `requestId`, `items`(기본 옷 섞임), `roles`(옷 id → `'이너'`·`'겉'`, 일부 없음), `template`, `modelVersion`, `remaining`. 멱등 키가 없어 **자동 재시도 금지** |
| `GET /api/outfits/today` | 오늘(KST) 받은 추천 전부(다른 기기 것 포함) + `limit`·`remaining`. 세션만, CSRF 없음. 추천은 `recommendedAt` 오름차순, 칸: `requestId`, `recommendedAt`, `style`(없으면 null), `selected`(하루 하나), `reasons`, `items`(추천 응답과 같은 snake_case, `mock` 포함, 지금 옷장 값). **`roles`·`template`·`modelVersion`은 없음** → 이 기기에 같은 추천이 있으면 그 `roles`를 씀. 숨김·삭제 옷은 빠져 `items`가 빈 추천도 옴(카드에서 빼되 횟수는 셈. 남은 횟수는 서버 `remaining`도 같이 봄). 옷 `color`가 null일 수 있음. '오늘'은 서버 KST 자정 기준이고 FE 날짜 키는 기기 날짜라, 보낸 때와 받은 때 날짜가 다르면 맞추지 않음. 홈에 들어올 때마다, 추천·선택 뒤에 다시 받음 (12/4, #243) |
| `PUT /api/outfits/{requestId}/selection` | 오늘 받은 추천을 오늘 캘린더에 반영 (저장 코디에는 넣지 않음). 404 = 오늘 것이 아니거나 없음, 409 `CLOSET_CHANGED` = 그사이 옷장이 바뀜. 내 옷이 하나도 없으면 실패 (프론트가 보내기 전에 막음) |

- 옷장이 0벌이면 프론트가 추천을 부르지 않고 옷 등록을 안내합니다 (#216).

## 날씨 (`api/weather.ts`)

- `GET /api/weather?nx&ny` (기상청 격자, 로그인 불필요). 응답은 기상청 예보 모양이라 프론트가 `{ now, low, high, sky }`로 바꿉니다.
- 격자 범위 밖은 명세상 400이지만 실제로는 **401**이 옵니다 (2026-11-30 확인). 프론트가 범위 밖을 보내기 전에 막습니다.

## 패션 트렌드 (`api/trends.ts`, BE #234)

- `GET /api/fashion/trends` (closet-service, 공개 조회: 로그인·CSRF 없음, 쿼리·본문 없음). 원문은 BE가 전달한 `FASHION_TRENDS_API_FE.md`(2026-12-04)와 `backend/docs/FE_API_HANDOFF.md` §17. BE 전달 문서는 12/4 closet-service 운영 배포(14:05 KST 200·`READY` 확인)라고 하지만 저장소의 `FE_API_HANDOFF.md` §17은 아직 '운영 미배포'로 남아 있음 `[확인 필요: 문서 갱신]`. 12/4 운영 주소 GET이 200을 줌(FE 확인). **FE는 이 연결로 처음 붙임**.
- 응답(모든 서버 상태가 HTTP 200, `Cache-Control: no-store`): `{ status, asOf: 'YYYY-MM-DD'|null, expiresAt: ISO UTC|null, men: { rising: [{ keyword, changePercent }] }, women: { rising: [...] } }`. 카테고리별 상승률 내림차순 최대 6개, 0개도 정상.
- **Breaking change**: 예전 최상위 `rising`·`falling`은 없어짐. 그 모양이 오면 잘못된 응답(502)으로 봄.
- `men`·`women`은 네이버 쇼핑 남성의류·여성의류 **카테고리**이고 클릭한 사람의 성별이 아님. 탭 이름은 '남성의류'·'여성의류'.
- 상태: `DISABLED`(미제공), `PREPARING`(준비 중), `READY`(순위), `STALE`(이전 기준 순위. 자정~06:00 갱신 전에도 생김), `EXPIRED`(순위 숨김). `LOADING`·`ERROR`는 FE 화면 상태.
- 순위는 네이버 쇼핑인사이트의 과거 클릭 지수로 계산한 **자체 상승 순위**(최근 완료 7일 vs 직전 7일). 예측·판매량·네이버 공식 순위가 아니라는 문구와 출처·`asOf`를 함께 보여 줌.
- 만료: `expiresAt`까지 남은 시간을 HTTP `Date`(초 단위라 1초 더함)와 왕복 시간으로 계산하고, 기기 시계·`performance.now` 중 이른 쪽이 지나면 열린 화면에서도 순위를 숨김. 받은 때부터 24시간을 다시 주지 않고, 실패·같은 스냅샷으로 만료를 늘리지 않음. 웹 배포는 nginx `location /api`를 거치는 같은 출처라 `Date`(nginx가 붙인 값)를 늘 읽음. 출처가 다른 Capacitor 앱(`VITE_CLOSET_API_URL`)만 서버가 `Access-Control-Expose-Headers: Date`를 줘야 읽고, 못 읽으면 기기 시계를 씀 `[확인 필요: 앱에서 Date 노출]`. `expiresAt`은 소수 9자리라 3자리로 잘라 읽음(예전 Safari 대비).
- 다시 받기: 홈이 보일 때, 보이는 동안 5분마다, 앱으로 돌아올 때. 시간 제한 5초. 서버 캐시 재조회일 뿐 강제 갱신이 아님.
- 오류: 명세된 오류 코드가 없어 200이 아니면 `HTTP_<status>`로 둠. 화면은 '순위를 불러오지 못했어요'에 연결 실패·서버 오류 문구(`errorText`)를 덧붙임.
- 남은 확인(BE 명세): Capacitor 앱의 `Date` 접근, 실제 06:00 갱신, 네이버 데이터 이용 조건.

## 친구 (`api/friends.ts`, BE #177)

- `POST /api/friends/lookup`(조회지만 POST라 CSRF 필요), `POST /api/friend-requests` → 201 `{ relationId }`, `GET /api/friend-requests?direction=incoming|outgoing`, `PATCH /api/friend-requests/{relationId}` `{ action: 'accept'|'reject' }` → 204, `GET /api/friends`, `DELETE /api/friends/{friendId}`, `DELETE /api/friend-requests/{relationId}`.
- 친구 코드는 영문·숫자 8자리 (`/api/auth/me`의 `friendTag`). 형식이 틀리면 프론트가 보내기 전에 막습니다.
- 친구가 볼 수 있는 옷은 서버 `share_yn`(API 칸 이름은 `shareYn`, 위 옷장 표). 친구의 공개 옷 목록과 친구별 OOTD 목록(작성자로 거르기)은 아직 없습니다. OOTD 글 목록(`GET /api/community/posts`)은 `cursor`만 받습니다.

## OOTD 글·좋아요·댓글 (`api/ootd.ts`, BE #201)

출처: BE가 따로 전달한 'OOTD API 명세'(12/3, 저장소에 없음)와 `main`의 `OotdPostController`·`OotdCommentController`. 응답 `imageUrl`은 글마다 늘 같아서 프론트가 `?v=updatedAt`을 붙여 사진을 바꾸면 새로 받게 한다(서버는 쿼리를 보지 않음, #227).


| 요청 | 프론트가 알아야 할 것 |
| --- | --- |
| `POST /api/community/posts` | multipart `caption`·`photo` **둘 다 필수** → 201 `{ postId }`. 사진 1장 5 MiB(5,242,880바이트), 실제 이미지가 아니면 415, 크면 413. **자동 재시도 금지**(하나 더 생김) |
| `GET /api/community/posts?cursor=` | 나와 **지금** 친구의 글, 최신순 **20개 고정**. `{ posts, nextCursor }`, `nextCursor: null`이면 끝. 커서는 그대로 넘기기만 함. 작성자로 거르는 쿼리 없음 |
| `GET /api/community/posts/{id}` | 상세. 볼 수 없거나 지운 글은 404 |
| `GET /api/community/posts/{id}/image` | 이미지 자체(세션 쿠키). 응답의 `imageUrl` 상대 경로를 `<img src>`로 (`CLOSET_URL`을 붙임) |
| `PATCH /api/community/posts/{id}` | multipart, `caption`·`photo` 중 바꾼 것만 → 204. 사진 빼기 없음. 글쓴이만 |
| `DELETE /api/community/posts/{id}` | 204, 다시 지우면 404 |
| `PUT`·`DELETE /api/community/posts/{id}/like` | 여러 번 보내도 204. 바뀐 수를 주지 않아 상세를 다시 받음. 친구를 끊으면 404 |
| `GET /api/community/posts/{id}/comments?cursor=` | **오래된 순** 20개. 댓글마다 `canEdit`·`canDelete`(지금 보는 사람 기준) |
| `POST /api/community/posts/{id}/comments` | `{ body }` 한 칸만 (다른 칸 400) → 201 `{ commentId }`. 100자, 공백만 400. **자동 재시도 금지** |
| `PATCH`·`DELETE /api/community/comments/{id}` | 고치기는 댓글 쓴 사람만, 지우기는 댓글 쓴 사람 **또는 글쓴이**. 코디 부탁 조합 댓글도 같은 주소(마감 뒤 409는 코디 부탁에만) |

- 글자 수는 **코드 포인트** 기준(본문 500, 댓글 100). 서버는 앞뒤 공백을 지우지 않는다. 프론트는 `charCount`로 세고 공백만이면 보내기 전에 막는다.
- 응답 시각은 UTC(소수 초 가능), `authorNickName`은 null일 수 있다. 실패는 본문 없이 상태 코드만(400·401·403·404·413·415·502·503).
- 내 글인지 판단: 응답에 표시가 없어 `/api/auth/me`의 `id`와 `authorId`를 비교한다(`useMyId`).

## 코디 부탁 (`api/outfitRequests.ts`, BE #219)

출처: BE가 따로 전달한 '코디 부탁 API 명세서 — 프론트 연동'(12/4, 저장소에 없음)과 `main`의 `OutfitRequestController`, BE #219 본문, 정책 이슈 #181.


| 요청 | 프론트가 알아야 할 것 |
| --- | --- |
| `POST /api/community/outfit-requests` | `{ title, targetDate, occasion?, note?, recipientIds, closetItemIds }` → 201 `{ requestId }`. 다른 칸 400. `targetDate` **필수**, 한국 날짜로 오늘 이후. 받는 사람은 지금 친구, 후보는 내 확정·공개(`share_yn='Y'`) 옷. 하나라도 안 맞으면 404(일부만 저장 안 함). 자동 재시도 금지 |
| `PATCH /api/community/outfit-requests/{id}` | 바꿀 칸만(`{}`는 400). `occasion`·`note`는 null로 지움. `recipientIds` 보내면 400. **조합이 한 번이라도 제출됐으면 날짜·후보 변경 409**(숨겨진 조합 포함). 마감 뒤 409 |
| `DELETE /api/community/outfit-requests/{id}` | 기록이 남는 취소. 마감 뒤 409, 다시 취소하면 404. 취소한 부탁은 모두에게 목록·상세 404 |
| `GET /api/community/outfit-requests?box=sent\|received` | 페이지 없이 전부, 최근 순 `{ requests }`. 목록의 `proposalId`는 **아직 안 보낸** 내 칸일 때만(보냈으면 null) |
| `GET /api/community/outfit-requests/{id}` | 요약 칸이 **최상위**에 펼쳐짐 + `items`(지금 공개 중인 후보만, `position` 순, 번호 빠질 수 있음) + `proposals`(제출된 것만, 보이는 옷 0개면 빠짐). 상세의 `proposalId`는 제출 뒤에도 옴 |
| `GET .../items/{requestItemId}/image` | 경로 끝은 **`requestItemId`**(옷장 id 아님). `imageUrl`이 null이면 사진 없음 |
| `PUT .../proposals/{proposalId}` | `{ requestItemIds, comment? }` → 204. 내 칸 id만. `comment`는 **처음 제출 때만** 첫 댓글로 남음. 채택된 조합은 구성 변경 409. 같은 요청 재전송은 안전 |
| `PUT .../selection` | `{ proposalId }` → 204. 하나만, 다른 걸 고르면 바뀜. 해제 없음. 캘린더는 건드리지 않음(프론트가 따로 `PUT /api/calendar/{date}`) |
| `GET`·`POST /api/community/proposals/{id}/comments` | OOTD 댓글과 같은 모양. 마감 뒤에는 읽기만(`canEdit`·`canDelete` false, 쓰기 409). 내 댓글만 수정·삭제(부탁한 사람도 남의 댓글 삭제 불가) |
| `PATCH`·`DELETE /api/community/comments/{id}` | OOTD 댓글과 같은 주소. 코디 부탁 댓글에는 마감 409가 있음 |

- 응답 id는 모두 문자열. `deadlineAt`은 UTC(입을 날 다음 날 0시 KST), 화면은 서버의 `closed`로 마감을 정한다(`requestLeftLabel`).
- 실패는 본문 없이 상태 코드만. 409면 상세를 다시 받는다.
- 후보 옷은 친구에게 공개(`shareYn='Y'`)한 옷만 된다. 공개 설정은 '친구에게 보여 줄 옷' 화면과 옷 크게 보기 창에서 바꾼다(BE #229). 부탁 쓰기·고치기는 공개한 옷만 후보로 보여 준다. 서버가 `shareYn`을 주지 않으면(예전 서버) 거르지 않고, 그때 404는 '친구 관계와 후보 옷의 친구 공개 여부를 확인해 주세요'로 안내한다.

## 실시간 알림 SSE (`api/notifications.ts`·`queries/notifications.ts`, BE #251)

- `GET /api/notifications/stream`, 로그인 세션 쿠키만(CSRF·본문·사용자 id 없음). 성공 200 `text/event-stream`, 미인증 401, 서버 연결 한도(256) 초과 503, HEAD 405.
- `: ping` 주석이 연결 직후와 20초마다 옴(리스너에는 안 옴). `id:`/`Last-Event-ID` 없음: **끊긴 동안 놓친 이벤트는 다시 오지 않음.**
- 이벤트 5개, data의 id는 모두 십진 **문자열**(숫자로 바꾸지 않음). 이벤트는 '다시 조회하라'는 신호이고 기준은 늘 GET.

| `event:` | 받는 사람 | 프론트가 다시 받는 것 |
| --- | --- | --- |
| `friend-request` `{ relationId }` | 신청 받은 사람 | 받은 요청함 |
| `friend-accepted` `{ friendId }` | 신청 보낸 사람 (`friendId` = 수락한 상대) | 친구 목록, 보낸 요청함 |
| `outfit-request-received` `{ requestId }` | 초대된 친구 각각 | 받은 부탁 목록 |
| `proposal-submitted` `{ requestId, proposalId }` | 부탁한 사람 (조합 **처음** 제출만) | 그 부탁 상세, 보낸 부탁 목록 |
| `proposal-selected` `{ requestId, proposalId }` | 채택된 조합을 보낸 사람 | 그 부탁 상세, 받은 부탁 목록 |

- 안 오는 것: 친구 거절·취소·끊기, 부탁 고치기·취소, 조합 고치기·다시 보내기, 같은 조합 다시 채택, 이전 채택자 해제, OOTD·조합 댓글.
- 다른 출처에서 부르면(Capacitor 앱처럼 `VITE_CLOSET_API_URL`에 전체 주소) `withCredentials`로 쿠키를 보내지만, BE CORS가 지금 `http://localhost:5173`만 허용해 폰 앱에서는 연결되지 않음 `[확인 필요: BE CORS]`. 웹은 같은 출처라 상관없음.

## 프론트에 아직 연결하지 않은 것 (가짜 데이터)

화면은 아직 `useMockStore`·`seed.ts`의 가짜 데이터를 씁니다.

- **BE `main`에 머지됨, 프론트 미연결** (개발 서버 배포 여부 `[확인 필요]`)
  - 없음. OOTD·코디 부탁은 12/4 연결함 (위 표)
- **BE API 없음**: 내 프로필 소개·사진, 친구의 공개 옷 목록, 비공개로 바꿀 때 캘린더·저장 코디 사용처 안내(#229 '후속 범위'). `[확인 필요]` BE 일정.
- **화면 쪽 가짜 데이터**: 홈 코디 줄의 옷은 서버 옷장이 아니라 가짜 옷입니다. 홈 트렌드 순위는 서버(위 '패션 트렌드')지만, 그 아래 '내 옷장에 ○○' 옷과 트렌드 코디는 가짜 옷장의 태그로 맞춥니다. 트렌드 코디의 [이 코디로 입을래요]·[저장하기]도 가짜 입은 기록·저장한 코디에 남아서 캘린더(서버)에는 보이지 않습니다 (`Home.tsx`의 `TrendActs`).

## 열린 BE PR이 바꿀 것 (2026-12-04 기준)

| PR | 바뀌는 계약 | 프론트 상태 |
| --- | --- | --- |
| #179 가상 피팅 (`recommendation-service`) | `POST /api/outfits/fitting` `{ items: [{ id, slot?, role? }], avatar?: 'female'\|'male' }` (`avatar`를 빼면 프로필 성별) → 202 `jobId` (같은 코디는 200 DONE). `GET /api/outfits/fitting/{jobId}`(상태), `.../image`(WebP, `<img src>`로 씀). GET은 세션만, POST만 CSRF. 하루 5장, 사용자당 동시 1개. 옷 1~5벌, 하의나 원피스 필수. 상의끼리는 같은 칸 허용, 덧입기·재킷·코트 칸이 겹치면 400, 상의 3벌 이상 400. ML 400은 다시 시도하지 않음. 응답 `createdAt`(작업 만든 시각) | **FE #220에서 연결함 (BE #179 머지·배포 뒤 머지)**. 구성은 BE보다 좁게 앱에서 먼저 막음(`fitProblem`): 하의나 원피스 필수(하의+원피스도 됨), 상의만 2벌까지, 나머지 종류는 1벌씩, 같은 옷 두 번 금지. 상의 2벌이면 두 옷의 `slot`을 빼고 보냄(지금 ML `main`은 같은 칸 두 번이면 400). 진행 중 작업을 돌려받았는데 `createdAt`이 보낸 시각보다 앞이면 주인 모르는 작업으로 보고 지금 추천에 사진을 붙이지 않음(확인 2분은 돌려받은 때부터 셈). 확인은 3초마다, 2분이 지나면 묻기만 멈추고 작업은 남김(명세 §3-1 133줄). 그 뒤에는 앱으로 돌아오거나 다시 열거나 아바타 보기에 들어올 때 한 번씩 물음. 옷 사진 정리가 끝나면 옷 사진 주소가 바뀜(BE 확인: `FittingRepository.items()`가 정리 사진 주소를 줌). 서버 400은 원인 중립 문구, 403은 '새로고침한 뒤 다시' |
| #212 ML 겹쳐 입기 | 피팅 때 추천의 `roles`로 상의 안·밖을 정함. 걸친 셔츠는 앞을 열어 입히고, 아우터는 기장을 재서 밑단 높이를 맞춤 | #220이 `role`을 보냄. **12/4 `main` 머지**, `frontend-dev`에는 #250으로 들어옴. FE 할 일 없음 |
| #186 캘린더 기본 옷 | `PUT /api/calendar/{date}`의 `closetItemIds`에 `mock:` id를 섞을 수 있고(기본 옷만도 가능), **보낸 목록으로 기본 옷도 통째로 교체**. 없는 기본 옷 404, 같은 id 두 번 400. 추천 선택·저장 코디 배정도 기본 옷을 같이 복사. 달 보기 사진은 내 옷 우선, 없으면 기본 옷 | **FE #221 머지됨, BE #186 배포 대기**: `checkItemIds`가 캘린더 PUT에 `mock:` id 허용, `EditDay`가 기본 옷도 [빼기]·함께 전송, 기본 옷만 남아도 저장, 가짜 `setCalendarDay`도 통째 교체. 기본 옷만 남은 날의 [이 코디 저장하기]는 보내기 전에 막음(`NO_SAVE_MOCK`, 서버 409). **배포 순서: FE #221이 BE #186 배포 전(또는 같은 때)**. FE 먼저는 안전함(#186 전 서버는 하루 응답에 기본 옷을 주지 않아 FE가 `mock:` id를 보낼 일이 없음). BE 먼저면 예전 FE가 내 옷 id만 보내 기본 옷이 지워지고, 기본 옷만 있는 날은 기록이 통째로 지워짐 |
| #235 옷 사진 정리 상태 | `GET /api/closet/items`·`/{id}`에 `tidyStatus`(`NONE`·`PENDING`·`RUNNING`·`DONE`·`FAILED`) 한 칸 추가. 기존 칸은 그대로 | **FE #237**이 옷장 카드·옷 크게 보기에 연결. #235는 12/4 `main` 머지, 배포 `[확인 필요]`(칸이 없는 서버에서는 표시 안 함) |
| #251 실시간 알림 SSE (`closet-service`) | 새 주소 `GET /api/notifications/stream`과 이벤트 5개 (위 '실시간 알림 SSE') | **FE에서 연결함 (12/6, BE #251 머지·배포 뒤 머지)**. 머지 전 서버에서는 연결이 404로 닫혀 3초·10초·30초·60초 간격으로 다시 시도만 함(화면 영향 없음). nginx에 이 주소 전용 블록(버퍼링 끔)을 더함 |
| #194, #184 옷 사진 정리 | 없음 (BE 내부) | 할 일 없음 |
| #246 ML 옷 정리 응답 | ML 정리 응답에서 `avatar_png_base64` 칸 삭제 (ML↔BE 사이. BE는 이 칸을 읽지 않음) | 할 일 없음. 12/4 `main` 머지, #250으로 들어옴 |
