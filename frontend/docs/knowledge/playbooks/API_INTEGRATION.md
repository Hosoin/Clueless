# API 연동

통신 규칙 전문은 `frontend/docs/API_CONVENTION.md`, 도메인별 계약 요약은 [`API_CONTRACTS.md`](API_CONTRACTS.md)에 있습니다. 여기에는 **새 API를 붙이거나 요청 함수를 고칠 때의 절차**를 적습니다.

## 붙이기 전에

- BE 명세(`backend/docs/FE_API_HANDOFF.md`, 또는 BE PR 본문)가 있고 **사용자가 연동을 요청한 API만** 붙입니다. 명세 없이 주소를 지어내지 않습니다.
- 명세가 애매하면 BE 코드(Controller·DTO·Service)를 최소 범위로 읽어 확인합니다. 읽은 결과는 계약만 [`API_CONTRACTS.md`](API_CONTRACTS.md)에 요약합니다.
- 열린 BE PR이 계약을 바꾸는지 봅니다 (`gh pr list`, PR 본문과 `FE_API_HANDOFF.md` diff). BE PR이 머지되기 전에 프론트를 먼저 바꾸면 지금 서버와 어긋나니, 머지 순서를 사용자와 정합니다.

## 절차 (새 엔드포인트)

1. **요청 함수** `src/api/<도메인>.ts`
   - `closetFetch(path, { method, body, timeoutMs })`로 부릅니다. `fetch`를 직접 쓰지 않습니다.
   - 시간 제한을 꼭 줍니다. 지금 값: 로그인·캘린더·친구·날씨·OOTD 10초, OOTD 사진 올리기 30초, 옷장 목록 15초, 사진 분석 20초, 추천 60초, 추천 선택 15초, 오늘 추천 조회 10초, 패션 트렌드 5초, 가상 피팅 맡기기 15초·상태 확인 10초.
   - 응답은 라이브러리 없이 파일 안에서 직접 검사합니다 (`LIBRARIES.md` 결정 3). 모양이 다르면 `badResponse()`(502, '잠시 후 다시')를 던집니다.
   - id는 JSON 문자열(bigint)로 옵니다. 숫자로 바꾸지 않습니다. 보내기 전에 형식(양의 정수 문자열, 겹침 없음)을 검사해서 400을 미리 막습니다 (`calendar.ts`의 `isId`·`checkItemIds`).
   - 상태 코드 → `[code, 화면 문구]` 표(`ERRORS`)를 파일마다 둡니다. 표에 없는 코드는 `HTTP_<status>`와 일반 문구.
   - 쓰기 요청 중 같은 요청을 다시 보내면 새로 생기는 것(추천, 저장 POST)은 자동으로 다시 보내지 않습니다. 403 재시도만 괜찮습니다 (서버가 처리 전에 거절한 것).
   - 가짜 데이터 분기: **2026-12-04부터 새로 연결하는 API에는 만들지 않습니다** (사용자 결정, `DECISIONS.md`). 기존 API의 `if (MOCK.<서비스>) return mock(가짜값)` 분기는 그대로 둡니다.
   - 파일 맨 위 주석에 API 주소, 명세 출처(PR 번호·날짜), 화면이 부르는 곳을 적습니다.
2. **쿼리 훅** `src/queries/<도메인>.ts` — 키와 무효화는 [`STATE_AND_DATA.md`](STATE_AND_DATA.md).
3. **화면** — 훅만 부릅니다. 실패는 `errorText(e)`로 보여 줍니다.
4. **문서** — `frontend/CLAUDE.md` 첫머리 "단계"의 연결된 API 목록, `README.md` 트리의 `api/` 줄, 이 지식 베이스의 `API_CONTRACTS.md`를 고칩니다. 환경 변수를 더했으면 `.env.example`, `src/vite-env.d.ts`, `API_CONVENTION.md` 표도 같이 고칩니다.

## 공통 동작 (바꾸지 말 것)

| 항목 | 동작 | 위치 |
| --- | --- | --- |
| 세션 | 모든 요청에 쿠키(`credentials: 'include'`). 사용자 id나 Bearer 토큰은 보내지 않음 | `api/client.ts` |
| CSRF | `/api/auth/me` 응답 헤더 `X-CSRF-TOKEN`을 메모리에 두고 GET이 아닌 모든 요청에 같은 이름 헤더로 붙임. 새로고침하면 `/me`에서 다시 받음 | `api/client.ts` |
| 403 | 쓰기 요청이 403이면 `/me`로 토큰을 새로 받아 한 번만 다시 보냄 (추천·선택 `sendWithCsrf`, 옷·캘린더·친구도 같은 규칙). 그래도 403이면 '새로고침한 뒤 다시 해 주세요' | `api/outfits.ts`, `api/items.ts`, `api/calendar.ts`, `api/friends.ts` |
| 401 | 쿼리·뮤테이션 캐시가 한곳에서 로그인 화면으로 보냄. 로그인 뒤 보던 화면으로 돌아옴 | `queries/client.ts` |
| 다시 시도 | 연결 실패·5xx만 1번. 400번대는 다시 보내지 않음. mutation은 다시 시도 없음 | `queries/client.ts` |
| 연결 실패·시간 초과 | `ApiError(0, 'NETWORK_ERROR' / 'TIMEOUT')` | `api/client.ts` |
| 헤더 | `new Headers(init.headers)` 위에 `Content-Type`·CSRF만 채움 (부르는 쪽 값이 우선) | `api/client.ts` |

## 에러 문구 (`errorText`, `api/error.ts`)

- status 0 → '서버에 연결할 수 없어요'
- 5xx → '잠시 후 다시 시도해 주세요' (서버 메시지를 보여 주지 않음)
- 그 밖의 `ApiError` → 요청 함수가 정한 문구
- `ApiError`가 아닌 예외 → 일반 문구
- BE는 에러 본문 없이 **상태 코드만** 줍니다. 같은 상태 코드에 원인이 여럿이면 프론트가 보내기 전에 막거나(예: 기본 옷만 있는 코디 저장), 문구를 원인 중립적으로 씁니다.
- 개발 서버 프록시와 nginx는 백엔드가 꺼져도 502를 줍니다. 502·503·504를 받으면 `/api/auth/me`로 한 번 더 확인해 연결 실패를 가릴 수 있습니다 (`items.ts`의 사진 분석).

## 주소·프록시·환경 변수

| 환경 | `/api/outfits` | 그 밖의 `/api` |
| --- | --- | --- |
| `npm run dev` (`vite.config.ts`) | `RECOMMENDATION_PROXY_TARGET` (기본 `localhost:8082`) | `API_PROXY_TARGET` (기본 `localhost:8081`) |
| Docker nginx (`nginx/default.conf.template`) | `RECOMMENDATION_UPSTREAM` | `API_UPSTREAM` |
| Capacitor 앱 | `VITE_CLOSET_API_URL` 전체 주소 (세션 쿠키·CORS 포함 앱에서 동작 확인, 2026-12-04) | 같음 |

- 프록시는 `/api/outfits`를 `/api`보다 **먼저** 적어야 합니다 (먼저 맞는 규칙이 이김).
- `VITE_`로 시작하는 값은 빌드 결과에 그대로 들어가 누구나 봅니다. 키·비밀번호·토큰을 넣지 않습니다. 카카오 **JavaScript** 키는 등록한 사이트에서만 동작해서 예외입니다.
- 실제 주소·키는 `.env.local`(커밋 안 됨)이나 Docker 빌드 인자에만 적습니다. 문서·코드에 배포 주소·IP를 새로 적지 않습니다 (`README.md` 배포 안내에는 이미 있음. 정리는 따로 정함).
- Google 로그인은 `fetch`가 아니라 화면 이동이라 프록시를 쓸 수 없습니다. `VITE_CLOSET_LOGIN_URL`(없으면 `VITE_CLOSET_API_URL`, 그것도 없으면 `localhost:8081`)로 갑니다.

## 가짜 데이터 스위치 (`MOCK`, `api/client.ts`)

| 환경 변수 | 대상 |
| --- | --- |
| `VITE_MOCK_CLOSET=true` | 옷(`items.ts`), 캘린더·저장한 코디(`calendar.ts`), 친구(`friends.ts`) |
| `VITE_MOCK_RECOMMENDATION=true` | 추천·선택(`outfits.ts`) |
| `VITE_MOCK_WEATHER=true` | 날씨(`weather.ts`) |
| `VITE_MOCK_REGION=true` | 지역 이름(`region.ts`) |

## 금지

- 화면에서 `fetch`나 `api/` 함수를 직접 부르지 않습니다 (`queries/` 훅을 거침).
- 명세에 없는 칸을 요청 본문에 넣지 않습니다. 추천 API는 추가 키를 400으로 거절합니다.
- 서버 내부 메시지를 화면에 그대로 띄우지 않습니다.
- 사용자가 요청하지 않은 API를 미리 붙이지 않습니다.
