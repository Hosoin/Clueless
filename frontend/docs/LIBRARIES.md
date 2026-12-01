# 사용 라이브러리

프런트엔드에서 사용하는 라이브러리 목록입니다. 의존성을 추가하거나 제거하면 이 문서도 함께 수정합니다.

- 기준: `package.json`(지정 범위), `package-lock.json`(설치 버전)
- 최종 수정: 2026-12-01

## 런타임 의존성 (`dependencies`)

앱과 함께 배포됩니다.

| 라이브러리 | 지정 범위 | 설치 버전 | 용도 | 사용처 |
| --- | --- | --- | --- | --- |
| [react](https://react.dev) | `^19.3.1` | 19.3.1 | UI 컴포넌트 라이브러리 | `src/` 전체 |
| [react-dom](https://react.dev/reference/react-dom) | `^19.3.1` | 19.3.1 | React 컴포넌트를 브라우저 DOM에 렌더링 | `src/main.tsx` |
| [react-router](https://reactrouter.com) | `^8.5.2` | 8.5.2 | 화면 이동(라우팅). `HashRouter`를 사용 | `src/main.tsx`, `src/App.tsx`, `src/nav.ts`, `src/components/Layout.tsx`, `src/pages/*` |
| [@tanstack/react-query](https://tanstack.com/query/latest) | `^5.108.4` | 5.108.4 | 서버 데이터 관리: 캐시, 불러오는 중·실패 상태, 다시 받기, 저장 요청(mutation). 도입 이유는 [`STATE_MANAGEMENT.md`](STATE_MANAGEMENT.md) | `src/main.tsx`, `src/queries/`, 서버 데이터를 쓰는 화면 |
| [zustand](https://zustand.docs.pmnd.rs) | `^5.1.0` | 5.1.0 | 화면 상태 저장소: 탭·필터, 홈 선택, 열린 창, 로그인 상태 등. 고른 값만 구독해 필요한 화면만 다시 그림 | `src/stores/`, `src/actions.ts`, 화면 전체 |
| [@capacitor/core](https://capacitorjs.com) | `^8.6.2` | 8.6.2 | 웹 앱을 iOS·Android 네이티브 앱으로 감싸는 런타임 | 아직 `src/`에서 직접 import하지 않음 |
| [@fontsource/noto-sans-kr](https://fontsource.org/fonts/noto-sans-kr) | `^5.3.1` | 5.3.1 | 본문용 한글 웹폰트 (300, 400, 500, 700). `--sans` 변수 | `src/main.tsx`, `src/styles/proto.css` |
| [@fontsource/dm-serif-display](https://fontsource.org/fonts/dm-serif-display) | `^5.3.0` | 5.3.0 | 로고·제목·숫자용 세리프 웹폰트 (400, 400 italic). `proto.css`의 `--serif` 변수 | `src/main.tsx`, `src/styles/proto.css` |
| [@fontsource/bodoni-moda](https://fontsource.org/fonts/bodoni-moda) | `^5.3.0` | 5.3.0 | 로고·제목용 세리프 웹폰트 (400, 500, 400 italic). `luxe.css`의 `--serif` 변수 | `src/main.tsx`, `src/styles/luxe.css` |

폰트는 CDN이 아니라 패키지로 설치해 빌드 결과물에 포함합니다. 오프라인이나 네이티브 앱 안에서도 폰트가 그대로 보입니다.

### 패키지가 아닌 외부 스크립트

`package.json`에는 없지만 실행 중에 불러오는 외부 코드입니다.

| 이름 | 용도 | 불러오는 방법 | 사용처 |
| --- | --- | --- | --- |
| [카카오 지도 JavaScript SDK](https://apis.map.kakao.com/web/) | 브라우저 위치(위도·경도)를 시/도·시/군/구 이름으로 바꿈 | npm 패키지가 아니라 '내 위치 불러오기'를 누를 때 `<script>`로 한 번만 넣음 (첫 화면을 무겁게 하지 않으려고). 키는 `VITE_KAKAO_JS_KEY`(브라우저에 보이는 JavaScript 키, 등록한 사이트 주소에서만 동작) | `src/api/region.ts` |

`public/avatar.js`(아바타 그리기)는 외부 라이브러리가 아니라 이 저장소의 코드입니다.

## 개발 의존성 (`devDependencies`)

개발·빌드 과정에서만 쓰이며 앱 번들에는 포함되지 않습니다.

| 라이브러리 | 지정 범위 | 설치 버전 | 용도 | 사용처 |
| --- | --- | --- | --- | --- |
| [vite](https://vite.dev) | `^8.3.6` | 8.3.8 | 개발 서버, 프로덕션 빌드 | `vite.config.ts` |
| [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react) | `^6.1.2` | 6.3.0 | Vite에서 React(JSX, Fast Refresh) 지원 | `vite.config.ts` |
| [@vitejs/plugin-basic-ssl](https://github.com/vitejs/vite-plugin-basic-ssl) | `^2.3.0` | 2.3.0 | 개발용 임시 인증서로 개발 서버를 https로 켬. 폰 브라우저는 https에서만 카메라 권한을 물어서 `npm run dev:phone`에서만 사용 | `vite.config.ts` |
| [typescript](https://www.typescriptlang.org) | `~7.0.2` | 7.0.2 | 정적 타입 검사 (`npm run build`에서 `tsc -b` 실행) | `tsconfig*.json` |
| [oxlint](https://oxc.rs/docs/guide/usage/linter) | `^1.90.0` | 1.94.0 | 코드 린트 (`npm run lint`) | `.oxlintrc.json` |
| [@capacitor/cli](https://capacitorjs.com/docs/cli) | `^8.6.2` | 8.6.2 | Capacitor 명령어(`npx cap ...`)와 설정 타입 | `capacitor.config.ts` |
| [@types/react](https://www.npmjs.com/package/@types/react) | `^19.3.0` | 19.3.0 | React 타입 정의 | — |
| [@types/react-dom](https://www.npmjs.com/package/@types/react-dom) | `^19.3.0` | 19.3.0 | React DOM 타입 정의 | — |
| [@types/node](https://www.npmjs.com/package/@types/node) | `^24.19.2` | 24.19.2 | Node.js 타입 정의 | `tsconfig.node.json` (설정 파일용) |

## 버전 범위 표기

- `^`: 메이저 버전이 같은 범위에서 업데이트를 허용합니다. (예: `^19.3.1` → 19.x.x)
- `~`: 마이너 버전까지 같은 범위에서 패치 업데이트만 허용합니다. (예: `~7.0.2` → 7.0.x)

팀원끼리 같은 버전을 쓰려면 `package-lock.json`을 커밋하고, 설치할 때는 `npm ci`를 사용합니다.

## 검토한 라이브러리와 결정

백엔드(Spring Boot)와 통신하기 위해 검토한 라이브러리와 결정입니다. 세 절 모두 결정이 끝났습니다.

| 절 | 결정 | 설치 |
| --- | --- | --- |
| 1. HTTP 클라이언트 | 라이브러리 없이 fetch를 감싼 함수를 직접 만듦 (`closetFetch`) | 설치할 것 없음 |
| 2. 서버 상태 관리 | TanStack Query, 화면 상태는 Zustand | 설치함 (2026-12-01, 위 표) |
| 3. 응답 검증 | 라이브러리 없이 API 파일마다 직접 검사 | 설치할 것 없음 |

결정을 바꿔 새로 설치하면 위의 표에 행을 더하고 이 절의 결정을 고칩니다.

- 비교 기준: 번들 크기, Capacitor(웹 + 폰 앱) 호환, 지금 구조와 맞는지, 팀원이 배우기 쉬운지
- 번들 크기는 gzip 기준의 **대략적인 값**이며 이 문서를 쓰면서 직접 측정하지 않았습니다. 설치 전에 [bundlephobia](https://bundlephobia.com)나 `npm run build` 결과로 확인합니다.

### 1. HTTP 클라이언트 (결정: fetch 래퍼 직접 작성)

| 후보 | 번들 크기 | Capacitor 호환 | 현재 구조와의 궁합 | 배우기 |
| --- | --- | --- | --- | --- |
| **fetch 래퍼 직접 작성 (도입)** | 0 (브라우저 내장, `src/api/client.ts` 76줄) | 웹뷰에서 그대로 동작 | `src/api/client.ts` 한 파일에 주소·세션 쿠키·CSRF·시간 제한·연결 실패 처리를 모음 | 쉬움. 표준 API |
| ky | 약 4KB | fetch 기반이라 동작 | 래퍼를 대신 만들어 주지만 의존성이 하나 늘어남 | 쉬움 |
| axios | 약 13KB | XHR 기반이라 동작 | 기능은 많으나 이 앱에는 과함 | 쉬움 (자료가 가장 많음) |

**결정: fetch 래퍼.** 이 앱에 필요한 기능은 기본 주소 붙이기, 세션 쿠키 보내기와 CSRF 헤더 붙이기, 시간 제한, 실패를 한 모양으로 바꾸기 정도라 직접 써도 짧아서 의존성을 늘리지 않았습니다.
`src/api/client.ts`의 `closetFetch`가 이 일을 합니다.
- 주소: `VITE_CLOSET_API_URL`을 앞에 붙임 (비우면 같은 출처의 `/api`)
- 쿠키: `credentials: 'include'`
- CSRF: `/api/auth/me` 응답에서 받아 둔 토큰(`setCsrf`)을 GET이 아닌 요청 헤더에 붙임
- 시간 제한: `timeoutMs`가 지나면 `AbortController`로 끊고 `ApiError(0, 'TIMEOUT')`
- 서버에 닿지 못하면 `ApiError(0, 'NETWORK_ERROR')`
- 응답 본문(JSON) 읽기와 상태 코드 판단은 `closetFetch`가 하지 않고, 부르는 API 파일(`api/items.ts` 등)이 합니다.
- 다시 시도는 화면 데이터에 한해 TanStack Query가 맡습니다(`src/queries/client.ts`: 연결 실패·5xx만 한 번). 요청 가로채기가 많이 필요해지면 ky 도입을 다시 검토합니다.

### 2. 서버 상태 관리 (결정: TanStack Query + 화면 상태는 Zustand, 2026-12-01)

| 후보 | 번들 크기 | Capacitor 호환 | 현재 구조와의 궁합 | 배우기 |
| --- | --- | --- | --- | --- |
| 직접 구현 | 0 | 해당 없음 | 화면마다 불러오기·실패·다시 받기를 다른 방식으로 만들게 됨 (옷장·캘린더·홈이 실제로 그렇게 됨) | 쉬움 |
| **TanStack Query (도입)** | 약 13KB | 동작 | 쿼리 키·무효화로 캐시, 중복 요청, 늦은 응답, 다시 받기를 한곳에서 처리 | 보통. 쿼리 키·무효화 개념을 배워야 함 |
| SWR | 약 4KB | 동작 | 저장 요청(mutation)과 무효화 기능이 적음 | 쉬움 |

처음에는 직접 구현을 추천했습니다. 화면들이 `store.ts`의 `S`를 직접 고치는 구조라서, 라이브러리를 넣으면 진짜 값이 캐시와 `S` 두 곳에 생긴다는 이유였습니다.
그런데 서버를 붙이며 옷장·캘린더·홈이 서버 데이터를 `S` 밖(화면의 `useState`, 파일 안의 변수)에서 각자 다른 방식으로 관리하게 되었고,
재검토 조건이던 "같은 데이터를 여러 화면에서 따로 불러오는 중복 요청"도 생겨서 TanStack Query로 바꿨습니다.
화면 상태는 같은 때 Zustand(약 1KB) 저장소로 옮겨 `S`·`emit()`·`store.ts`를 없앴습니다. 학습 목표도 있어 실무에서 널리 쓰는 조합을 골랐습니다.
자세한 구조와 이유는 [`STATE_MANAGEMENT.md`](STATE_MANAGEMENT.md)에 있습니다.

### 3. 응답 검증 (결정: 라이브러리 없이 API 파일마다 직접 검사)

| 후보 | 번들 크기 | Capacitor 호환 | 현재 구조와의 궁합 | 배우기 |
| --- | --- | --- | --- | --- |
| **직접 검사 (도입)** | 0 | 해당 없음 | API 파일마다 꼭 있어야 할 칸만 직접 확인하고, 어긋나면 '잘못된 응답'(502)으로 처리 | 쉬움 |
| zod | 약 13KB (v4는 더 작음) | 동작 | 스키마에서 타입을 만들 수 있지만 `types.ts`와 같은 모양을 두 번 적게 됨 | 보통. 팀원이 가장 많이 아는 편 |
| valibot | 쓴 만큼만 약 1KB부터 | 동작 | zod와 같은 문제. 더 가볍지만 자료가 적음 | 보통 |

**결정: 라이브러리 없이 직접 검사.** TypeScript 타입 검사는 빌드할 때만 되고 서버가 실제로 준 값은 확인하지 않습니다. 그래서 BE 응답이 약속과 다르면 화면에서 터지지 않도록, API 파일마다 꼭 필요한 칸만 직접 확인합니다.
- `api/items.ts`·`api/calendar.ts`: `readObject`로 본문이 JSON 객체인지 보고, `id`·`category` 같은 필수 칸이 없거나 모양이 틀리면 `ApiError(502, 'BAD_RESPONSE')`
- `api/outfits.ts`: `toRecommendation`이 추천 응답(옷 1벌 이상, `requestId`, 남은 횟수 등)을 검사
- `api/weather.ts`: `toWeather`가 기온이 숫자인지 확인
- 비어도 되는 칸(이름·메모 등)은 `null`로 받습니다. 서버 이름(`preview_url`)을 앱 이름(`previewUrl`)으로 바꾸는 일도 같은 곳에서 합니다.

zod·valibot을 쓰지 않은 이유
- 스키마를 손으로 쓰면 `data/types.ts`·API 파일의 타입과 같은 모양을 두 번 적게 됩니다.
- BE가 OpenAPI(Swagger) 명세를 주면 스키마를 손으로 쓰는 대신 명세에서 타입을 만드는 방법이 더 나을 수 있습니다 (원격에 `be/swagger` 브랜치가 있음).

알아 둘 점: `readObject`가 `api/items.ts`와 `api/calendar.ts`에 따로 있는 등 검사 코드가 파일마다 겹칩니다. 검사할 API가 더 늘거나 BE 응답이 자주 어긋나면 zod 도입이나 공통 함수로 모으기를 다시 검토합니다. zod를 쓰게 되면 스키마 쪽이 `types.ts`의 타입을 따르게 씁니다. (`const schema: z.ZodType<Item> = ...`)

### 앞으로 바꿀 때

- 설치하거나 지우면 위 표에 행을 더하거나 빼고 `최종 수정` 날짜를 고칩니다.
- 쿼리 캐시를 화면에서 보며 공부하려면 `@tanstack/react-query-devtools`를 개발 의존성으로 추가할 수 있습니다 (아직 넣지 않음).
- 로그인은 서버 세션 쿠키 방식이라 지금은 토큰을 저장하지 않습니다. Capacitor 네이티브 앱에서 쿠키 방식이 동작하지 않아 인증 방식을 바꾸게 되면 그때 저장용 플러그인을 고릅니다. 자세한 내용은 [`API_CONVENTION.md`](API_CONVENTION.md)의 4장(로그인과 인증)과 "BE 확인 필요" 12번을 참고하세요.
