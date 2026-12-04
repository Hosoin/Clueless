# 구조와 폴더

전체 폴더 트리와 파일별 역할은 `frontend/README.md`의 "폴더 트리와 파일별 역할"에 있습니다. 여기에는 코드를 **어디에 두고 어떻게 연결하는지**만 적습니다.

## 모노레포에서 프론트엔드 위치

| 경로 | 내용 | 프론트가 읽는 경우 |
| --- | --- | --- |
| `frontend/` | Vite + React + TypeScript + Capacitor 앱 (이 지식 베이스의 대상) | 항상 |
| `backend/closet-service/` | 로그인·옷장·캘린더·저장 코디·친구·날씨 API (8081) | API 계약을 확인할 때만 |
| `backend/recommendation-service/` | 코디 추천·선택·가상 피팅 API (8082, 경로 `/api/outfits`) | 위와 같음 |
| `backend/docs/FE_API_HANDOFF.md` | BE가 프론트에 넘긴 API 명세 | API를 붙이거나 고칠 때 |
| `ml/` | ML 서버 (프론트는 직접 부르지 않음) | 읽지 않음 |
| `.github/workflows/frontend-ci.yml` | 프론트 CI (lint, build) | CI가 실패할 때 |

## 의존 방향 (규칙)

```
pages → components → queries/ · stores/ · actions.ts · ui.tsx · nav.ts → rules.ts · api/ → data/
```

- `api/`는 화면·저장소·쿼리를 불러오지 않습니다. 요청과 응답 검사만 합니다.
- `data/`는 다른 코드를 불러오지 않습니다.
- 화면(`pages/`)끼리 서로 불러오지 않습니다. 두 화면이 같이 쓰면 `components/`로 옮깁니다.
- 컴포넌트와 함수를 한 파일에서 같이 내보내지 않습니다 (`react/only-export-components` 경고: 개발 중 화면 자동 갱신이 잘 안 됨, 2026-11-26 refactor). 창 내용은 `components/*.tsx`, 창 여는 함수는 `sheets.tsx`·`lightbox.tsx` 같은 소문자 모듈에 둡니다.

## 새 코드를 둘 곳

| 만들 것 | 둘 곳 |
| --- | --- |
| 서버 요청 함수 | `src/api/<도메인>.ts` ([`API_INTEGRATION.md`](API_INTEGRATION.md)) |
| 서버 데이터 훅 (`useQuery`·`useMutation`) | `src/queries/<도메인>.ts` |
| 탭을 옮겨도 남아야 하는 화면 상태 | `src/stores/` (`view.ts` 등) |
| 한 화면 안에서만 쓰는 상태 | 그 컴포넌트의 `useState` |
| 상태 없는 계산·문구 (조사, 날짜 문구, 어울림) | `src/rules.ts`, 날짜 계산은 `src/data/dates.ts` |
| 여러 저장소를 함께 바꾸는 일 (로그아웃, 오늘 입기) | `src/actions.ts` |
| 알림·창 | `src/ui.tsx`의 `toast`·`openSheet`·`openModal` |
| 컴포넌트 밖 화면 이동 | `src/nav.ts`의 `go` |
| 앱 전체 데이터 모양 | `src/data/types.ts` (바꾸기 전에 사용자에게 묻기) |
| 위치·지역·날씨 맞추기 흐름 | `src/locate.tsx` |

새로 만들기 전에 `frontend/CLAUDE.md`의 "재사용할 것" 표에서 같은 일을 하는 함수가 있는지 먼저 찾습니다.

## 라우팅

- `HashRouter`(`src/main.tsx`)를 씁니다. 주소는 늘 `/#/home` 꼴입니다. Capacitor 앱과 nginx(`try_files` 없음) 때문이라 바꾸지 않습니다.
- 앱 밖에서 앱 주소를 만들 때(BE의 Google 로그인 성공 주소 등)도 `/#/...` 꼴이어야 합니다. `#` 없는 주소는 nginx에서 404가 납니다.
- 주소 ↔ 화면 표는 `src/App.tsx`입니다. 지금 주소: `closet`, `upload`, `calendar`, `community`, `community/friends(/:user)`, `community/share`, `community/ootd`, `community/ask(/:id)`, `post/:id`, `my`, `my/friends(/:user)`, `settings`, `withdraw`, `login`, `onboard`, 홈.

## 새 화면 추가 절차

1. `src/pages/PascalCase.tsx`를 만들고 맨 위에 `// 화면 이름: 설명 (담당: 이름)` 주석을 답니다.
2. `src/App.tsx`의 `<Layout />` 안쪽에 `Route`를 더합니다 (그래야 폰 틀과 하단 탭이 붙음).
   - 탭이 아닌 화면은 `components/Layout.tsx`의 `tabOf()`에 속한 탭을 적습니다 (예: 설정 → MY). 안 적으면 어떤 탭에도 불이 들어오지 않습니다 (`/community/`, `/my/` 아래 주소는 자동).
   - 로그인·첫 설정처럼 탭과 로고를 숨길 화면은 `loginOn` 조건에 더합니다.
   - 탭을 늘리려면 `TABS`에 더합니다. 5개 기준 디자인이라 먼저 팀과 상의합니다.
3. `GIT_CONVENTION.md`의 scope 표에 화면 이름을 더합니다.
4. `frontend/README.md`의 폴더 트리에 한 줄 더합니다.
5. 하단 탭을 다시 누를 때 되돌릴 상태가 있으면 `tabResets`를 따릅니다 ([`STATE_AND_DATA.md`](STATE_AND_DATA.md)).

## 금지

- `base: './'`(`vite.config.ts`)와 `HashRouter`를 바꾸지 않습니다.
- 이미지를 `/`로 시작하는 절대 경로로 쓰지 않습니다. `import`하거나 `seed.ts`의 `photo`·`cpic`을 씁니다.
- 아바타를 React로 옮기지 않습니다. `public/avatar.js`의 `window.renderAvatar`를 `Home.tsx`가 부릅니다.
- 화면 파일에 모듈 변수로 상태를 두지 않습니다.
