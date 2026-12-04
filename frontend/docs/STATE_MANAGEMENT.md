# 상태관리 구조

앱 상태를 어디에 두고, 어떻게 바꾸고, 언제 다시 그리는지 적습니다. 구조를 바꾸면 [진행 상태](#진행-상태) 표와 이 문서를 함께 고칩니다.

## 진행 상태

| 단계 | 내용 | 상태 |
| --- | --- | --- |
| 1 | 구조 정리: 상태를 바꾸는 일을 `store.ts`의 함수로 모음, 홈 선택을 옷 id로, 날짜를 `YYYY-MM-DD`로, 로그아웃 때 전체 초기화 | **완료** (PR #61) |
| 2 | 서버 데이터를 TanStack Query로 옮김 (옷장·캘린더·저장한 코디·날씨·코디 추천) | **완료** (2026-12-01) |
| 3 | 화면 상태를 Zustand 저장소로 옮기고 `S`·`emit`·`useApp`·`store.ts`를 없앰 | **완료** (2026-12-01) |
| 4 | API가 생기는 대로 가짜 데이터 저장소(`stores/mock.ts`)의 값을 TanStack Query로 옮김 (커뮤니티, 내 프로필, 홈 코디 줄 등) | 예정 |

## 왜 상태관리가 필요한가

옷 한 벌을 지우면 옷장 목록, 캘린더의 옷 고르기 창, 홈 추천이 모두 그 옷을 빼고 보여야 합니다. 앱의 데이터를 어디에 두고, 누가 바꾸고, 바뀌면 어떤 화면을 다시 그릴지 정한 규칙이 상태관리입니다. 규칙이 없으면 화면마다 같은 데이터를 따로 들고 있다가 서로 다른 값을 보여 줍니다.

앱의 데이터는 성격이 다른 세 종류로 나뉘고, 종류마다 맞는 도구를 씁니다.

| 종류 | 예 | 특징 | 도구 | 위치 |
| --- | --- | --- | --- | --- |
| 서버 데이터 | 옷장의 옷, 캘린더, 저장한 코디, 날씨 | 진짜 값은 서버에 있고 앱은 사본을 잠시 들고 있음. 불러오는 중·실패·다시 받기·캐시가 필요함 | **TanStack Query** | `src/queries/` |
| 화면 상태 | 탭, 필터, 정렬, 홈에서 고른 조합, 열린 창, 옷 등록 사진 묶음 | 앱 안에서만 쓰지만 화면을 옮겨도 남아야 함 | **Zustand** | `src/stores/` |
| 한 화면의 임시 값 | 입력창 내용, 창 안에서 고르는 중인 값, 선택 모드 | 그 화면을 닫으면 사라져도 됨 | `useState` | 각 컴포넌트 |

### 바꾸기 전 구조와 문제

처음에는 모든 데이터가 `seed.ts`의 가짜 데이터라서 `store.ts`의 `S` 하나에 넣고 `emit()`으로 다시 그리면 충분했습니다. 서버를 붙이면서 문제가 생겼습니다.

| 문제 | 예 |
| --- | --- |
| 서버 데이터를 화면마다 다른 방식으로 직접 관리함 | 옷장은 `useState` + 요청 이름(`key`·`base`) + 늦은 응답 버리기(`isStale`) + 다시 불러오기 숫자(`tick`), 캘린더는 파일 안의 `Map` + `loadInto`, 홈은 파일 안의 변수(`srvRec`, `recBusy`) |
| 같은 데이터를 여러 곳에서 따로 불러옴 | 캘린더가 옷장 전체를 종류별로 다시 부르고, 옷장 목록·옷 크게 보기도 따로 부름 |
| `emit()` 한 번에 `useApp()`을 쓰는 화면이 모두 다시 그려짐 | 13개 파일 |
| 값을 바꾼 뒤 `emit()`을 잊으면 화면이 안 바뀜 | `wearToday`·`saveLook`은 부른 쪽이 직접 불러야 했음 |
| React 밖의 파일 변수에 상태가 흩어짐 | 홈 8개, 옷 등록 9개, 캘린더 3개. 로그아웃 때 `registerModuleReset`으로 따로 초기화 |

### 고른 도구

- **TanStack Query**: 위 표의 서버 데이터 문제를 그대로 해결하는 도구입니다. 쿼리 키(캐시 이름)가 같으면 요청은 한 번만 가고, 늦게 온 응답은 자기 키의 캐시에만 들어가며, 값을 바꾼 뒤에는 무효화(`invalidateQueries`)로 다시 받습니다.
- **Zustand**: 화면 상태를 주제별 저장소로 나눕니다. 화면은 필요한 값만 골라 읽어서(selector) 그 값이 바뀔 때만 다시 그려지고, `set()`이 바꾸기와 다시 그리기를 한 번에 합니다.
- 서버 데이터는 Query, 화면 상태는 Zustand로 나누는 방식은 React 앱에서 널리 쓰는 조합입니다. 이 프로젝트는 학습도 목표라서 실무 구조를 그대로 익히려고 두 도구를 함께 도입했습니다.
- 고르지 않은 것: 계속 직접 구현(화면마다 방식이 달라짐), SWR(저장 요청과 무효화 기능이 적음), Zustand에 서버 데이터까지 담기(불러오기·실패·다시 받기를 해결하지 않음).

## 지금 구조

```
                       ┌──────────── src/queries/ (TanStack Query) ────────────┐
서버(api/*.ts) ◀─요청─  │ useItems · useCalendarMonth · useSavedOutfits …       │ ──읽기──▶ 화면
                       │ useMutation(저장·삭제) → 성공하면 무효화 → 다시 받기   │
                       └───────────────────────────────────────────────────────┘
                       ┌──────────── src/stores/ (Zustand) ────────────────────┐
                       │ useViewStore · useHomeStore · useSessionStore …       │ ──고른 값만 읽기──▶ 화면
화면의 버튼 ──함수──▶  │ 저장소의 함수(set) 또는 actions.ts(여러 저장소)       │
                       └───────────────────────────────────────────────────────┘
src/rules.ts: 상태가 없는 규칙·계산 (조사, 날짜 문구, 홈 줄 계산, 어울림 점수)
```

### 서버 데이터: `src/queries/`

| 파일 | 내용 | 쿼리 키 |
| --- | --- | --- |
| `client.ts` | 캐시 하나(`queryClient`)와 기본 규칙. `main.tsx`가 `QueryClientProvider`로 앱을 감쌈 | — |
| `items.ts` | 옷장 목록·상세, 수정·추천 제외·삭제, 실패 알림(`itemChangeFailed`) | `['items', 'list', 필터]`, `['items', 'detail', id]`, `['items', 'by-category']` |
| `calendar.ts` | 달·하루·저장한 코디, 쓰기 요청 4개, 쓰는 중인지(`useCalendarBusy`) | `['calendar', 'month', 달]`, `['calendar', 'day', 날짜]`, `['saved-outfits']` |
| `friends.ts` | 친구 목록(`useFriends`), 받은·보낸 요청(`useFriendRequests`), 내 친구 코드(`useMyFriendTag`), 찾기·신청·수락/거절·취소·끊기 | `['friends', 'list']`, `['friends', 'requests', 방향]`, `['friends', 'my-tag']` |
| `outfits.ts` | 코디 추천 받기·고르기 (둘 다 `useMutation`), 진행 중인지(`useOutfitsBusy`, 추천만 `useRecommendBusy`) | — |
| `weather.ts` | 내 지역 날씨 (`useWeather`) | `['weather', nx, ny]` |

- **요청 함수는 그대로 `src/api/`에 있습니다.** `queries/`는 그 함수를 `useQuery`·`useMutation`으로 감싸기만 합니다. 가짜 데이터 스위치(`VITE_MOCK_*`)도 `src/api/` 안에서 그대로 동작합니다.
- **기본 규칙** (`queries/client.ts`)
  - 다시 시도: 서버에 닿지 못함·서버 오류(5xx)만 한 번. 400번대와 시간 초과는 다시 시도하지 않습니다.
  - 저장 요청(`useMutation`)은 자동으로 다시 보내지 않습니다. 저장한 코디 POST처럼 보낼 때마다 새로 생기는 요청이 있어서입니다.
  - 로그인이 풀리면(401) 한곳에서 창을 닫고 로그인 화면으로 보냅니다. 로그인이 끝나면 보던 화면으로 돌아옵니다.
  - 받은 지 30초 안이면 화면을 다시 열어도 새로 받지 않습니다. 앱 화면으로 돌아올 때(창 포커스) 저절로 다시 받지 않습니다.
- **다시 받는 때**: 값을 바꾼 뒤(요청 훅이 관련 캐시를 무효화), 하단 탭을 다시 누를 때(캘린더), 로그아웃(`queryClient.clear()`로 캐시를 통째로 비움).
- **다시 받는 동안에는 전에 받은 목록을 그대로 보여 줍니다.** `isPending`은 그 키로 받은 적이 없을 때만 `true`입니다. 그래서 삭제 뒤 목록이 '불러오는 중' 한 줄로 줄어들어 스크롤이 튀던 문제(12/1)가 생기지 않습니다.
- 바쁜 상태(버튼 막기)는 `isPending`이나 `useIsMutating`·`useMutationState`로 압니다. 다른 화면에서 보낸 요청도 캐시 전체에서 보므로 탭을 옮겼다 와도 맞습니다.

### 화면 상태: `src/stores/`

| 저장소 | 담는 것 |
| --- | --- |
| `useUiStore` (`ui.ts`) | 알림, 아래 창, 가운데 창. 여닫는 함수는 `src/ui.tsx` |
| `useViewStore` (`view.ts`) | 탭·필터·정렬, 캘린더에서 보던 달·고른 날, 돌아갈 화면(`postFrom`, `loginBack`), 하단 탭 다시 누른 횟수(`tabResets`) |
| `useClockStore` (`clock.ts`) | 오늘 날짜. 자정이 지나면 `actions.ts`의 `rollDay`가 바꿈 |
| `useSettingsStore` (`settings.ts`) | 최근 입은 옷 기준일(`recentDays`), 내 옷장 비교 켜기 |
| `useSessionStore` (`session.ts`) | 로그인 여부, 첫 설정 진행(`ob`), 내 프로필(`me`), 추천 취향(`pref`), 내 지역·격자(`region`, `grid`) |
| `useHomeStore` (`home.ts`) | 홈에서 고른 옷·겹옷 줄·보기, 고른 스타일, 받은 서버 추천(`srvRec`), 옷 고르기 창 정렬, 트렌드 |
| `useUploadStore` (`upload.ts`) | 옷 등록의 사진 묶음과 진행 (분석 중·저장 중·색 뽑는 중) |
| `useMockStore` (`mock.ts`) | **아직 프론트에 연결하지 않은 가짜 데이터**: 홈 코디 줄의 옷과 추천 코디, 트렌드 코디의 입기·저장(입은 기록·저장한 코디), 커뮤니티 글·좋아요, 친구에게 보여 줄 옷(`shared`), 코디 부탁(`asks`). 친구·친구 요청(`friends`·`friendIn`·`friendOut`)은 12/3부터 서버(`queries/friends.ts`)를 쓰고 화면에서 이 값을 쓰지 않음 |

- 저장소마다 `reset()`이 있고, 로그아웃할 때 `actions.ts`의 `clearMe`가 모두 부릅니다.
- 개발 서버(`npm run dev`)에서는 `devtools` 미들웨어가 켜져서, 브라우저의 Redux DevTools 확장에서 저장소별로 무엇이 언제 바뀌었는지 볼 수 있습니다.
- 서버 추천(`srvRec`)은 서버에서 받은 값이지만 '새 추천을 만드는 POST'의 결과라서 캐시가 아니라 홈 저장소에 둡니다. 탭을 옮겨도 홈 카드에 남아야 해서입니다.

### 규칙과 여러 저장소를 함께 바꾸는 일

- `src/rules.ts`: 상태를 들고 있지 않은 순수 함수만 둡니다. 필요한 값은 인자로 받습니다 (예: `isPast(옷, recentDays)`, `lists({ items, fresh, recentDays })`).
- `src/actions.ts`: 저장소 두 곳 이상을 같이 맞춰야 하는 일만 둡니다. `clearMe`(로그아웃 정리), `resetTab`(하단 탭 다시 누르기), `rollDay`(날짜 바뀜), `wearToday`·`wearHomeCombo`(입은 기록 + 홈 표시), `deleteSeedItem`, `setCombo`(따라 입기), `updateMyProfile`, `deleteMyPost`.
- 홈 줄에서 실제로 보이는 옷은 저장해 둔 선택(`pick`·`on`)을 지금 줄 목록에 맞춰 그릴 때 계산합니다 (`rules.ts`의 `effectiveSelection`). 예전 `reconcileHomeSelection`처럼 `emit()`마다 저장값을 고치지 않으므로, 뺀 옷이 돌아오면 원래 선택이 다시 보입니다.

## 쓰는 방법

### 서버 데이터 읽기

```tsx
// 옷장 목록. 필터가 쿼리 키에 들어가서 필터마다 캐시가 따로다
const list = useItems({ category, color })
if (list.isPending) return <p>불러오는 중이에요</p>
if (list.isError && !list.data) return <p>{errorText(list.error)}</p>
return list.data.items.map(...)
```

### 서버 데이터 바꾸기

```tsx
const del = useDeleteItem() // 성공·실패 모두 끝나면 옷장·캘린더 캐시를 무효화한다 (queries/items.ts)
<button disabled={del.isPending} onClick={() => del.mutate(id, { onSuccess: () => toast('옷을 삭제했어요'), onError: itemChangeFailed })}>삭제</button>
```

- 새 API를 붙일 때: `src/api/`에 요청 함수 → `src/queries/`에 쿼리 키와 훅 → 화면에서 훅을 씁니다. 값을 바꾸는 요청은 성공하면 어느 캐시를 무효화할지 훅에 적습니다.

### 화면 상태 읽기·바꾸기

```tsx
// 필요한 값만 골라 읽는다. cTab이 바뀔 때만 다시 그린다
const cTab = useViewStore((s) => s.cTab)
const setClosetTab = useViewStore((s) => s.setClosetTab)
// 여러 값을 객체로 골라 읽을 때는 useShallow로 감싼다. 감싸지 않으면 매번 새 객체라 끝없이 다시 그린다
const { batch, cur } = useUploadStore(useShallow((s) => ({ batch: s.batch, cur: s.cur })))
// 컴포넌트 밖(창을 여는 함수 등)에서는 getState()로 읽고 바꾼다 (다시 그리지는 않는다)
useViewStore.getState().setLoginBack('/closet')
```

### 창(sheet·modal) 안에서

창 내용은 `Overlays.tsx`가 `<Sheet />`처럼 컴포넌트로 그립니다. 그래서 창 안에서도 훅을 쓸 수 있고, 읽은 값이 바뀌면 창이 저절로 다시 그려집니다. 창을 열 때마다 새 함수를 넘기므로 창 안의 `useState`는 열 때마다 처음 값으로 시작합니다. 창 내용 컴포넌트는 창을 여는 함수와 다른 파일에 둡니다 (예: `components/ClosetModals.tsx` + `components/lightbox.tsx`).

## 지킬 규칙

- 서버에서 받은 데이터는 저장소에 복사하지 않습니다. 읽는 곳마다 같은 쿼리 훅을 씁니다. (예외: 서버 추천 `srvRec`, 로그인 확인 결과를 옮긴 `useSessionStore`)
- 저장소 값은 늘 새 배열·새 객체로 바꿉니다(불변 업데이트). 같은 객체를 고치면 Zustand가 바뀐 줄 몰라 화면이 다시 그려지지 않습니다.
- 객체·배열을 만들어 돌려주는 selector는 `useShallow`로 감쌉니다.
- 화면 파일 안에 모듈 변수로 상태를 새로 두지 않습니다. 탭을 옮겨도 남아야 하면 저장소에, 아니면 `useState`에 둡니다.
- 하단 탭을 다시 누를 때 화면 안의 `useState`를 되돌려야 하면, 그 탭의 `tabResets` 값이 바뀌었는지 그리는 중에 비교해서 되돌립니다 (`Closet.tsx`, `Home.tsx`).
- 날짜는 `YYYY-MM-DD` 문자열로 저장합니다. 계산과 문구는 `data/dates.ts`와 `rules.ts`의 `daysSince`·`dayLabel`·`worn`을 씁니다.
- 모듈을 불러올 때 타이머나 이벤트를 시작하지 않습니다. `useEffect`에서 시작하고 정리 함수에서 멈춥니다.
- 의존성(새 라이브러리)을 더하면 [`LIBRARIES.md`](LIBRARIES.md)도 고칩니다.

## 아직 남은 것

| 남은 것 | 지금 상태 |
| --- | --- |
| 가짜 데이터 | 커뮤니티 글·댓글·좋아요·친구·코디 부탁, 내 프로필의 소개·사진, 홈 코디 줄의 옷과 추천 코디가 아직 `useMockStore`에 있음. API가 생기면 쿼리로 옮기고 지움 |
| 홈 코디 줄과 서버 옷장 | 홈 줄은 가짜 옷장(`useMockStore`)으로 계산하고, 옷장 화면은 서버 옷장(`useItems`)을 씀. 서버 목록에 종류·색이 생기면 홈 줄도 서버 옷장으로 옮김 |
| 내 정보 | 앱을 켤 때 `/api/auth/me`를 한 번 받아 `useSessionStore`에 옮겨 둠. 프로필의 다른 칸이 서버에 생기면 `['me']` 쿼리로 옮김 |
| 화면 문구로 된 날짜 | `Saved.at`(예: '11월 26일'), `Post.ago`·`Comment.ago`(예: '2시간 전'). 서버 날짜로 받을 때 바꿈 |
| 예시 데이터에 기댄 시작 값 | 홈의 처음 선택(`pick`)과 `appliedKey`가 예시 옷 id(1·10·6)로 정해져 있음 |
| 쿼리 개발 도구 | `@tanstack/react-query-devtools`는 넣지 않았음. 캐시를 눈으로 보며 공부하려면 개발 의존성으로 추가할 수 있음 |
