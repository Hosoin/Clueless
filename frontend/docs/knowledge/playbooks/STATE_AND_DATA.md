# 상태와 데이터

구조와 이유 전문은 `frontend/docs/STATE_MANAGEMENT.md`에 있습니다. 2026-12-01에 TanStack Query(서버 데이터)와 Zustand(화면 상태)로 바꿨습니다.

## 어디에 둘지 (규칙)

| 데이터 | 둘 곳 | 예 |
| --- | --- | --- |
| 서버에서 받은 것 | TanStack Query 캐시 (`src/queries/`) | 옷장, 캘린더, 저장한 코디, 친구, 날씨, 추천 |
| 탭을 옮겨도 남을 화면 상태 | Zustand (`src/stores/`) | 탭·필터·정렬(`view.ts`), 홈 선택(`home.ts`), 로그인 정보(`session.ts`) |
| 아직 프론트에 연결하지 않은 데이터 | `useMockStore` (`stores/mock.ts`) | 홈 코디 줄의 옷, 트렌드 코디의 입기·저장. OOTD·코디 부탁·옷 친구 공개(`shareYn`)는 12/4부터 서버 |
| 한 컴포넌트 안에서만 | `useState` | 창 안에서 고치는 중인 값 |
| 기기에 남길 것 | `localStorage` (`clueless.*` 키, 아래 표) | 다크 모드, 성별, 위치 |

- 서버 데이터를 저장소에 복사하지 않습니다. 예외는 서버 추천(`srvRec`), `/api/auth/me`를 옮긴 `useSessionStore`, 가상 피팅 작업·완성 사진(`useFittingStore`)입니다. 피팅은 서버에 '내가 맡긴 작업 목록' API가 없어 `jobId`를 잃으면 다시 찾을 수 없어서 저장소와 기기에 둡니다.
- 화면에서 `fetch`나 `src/api/` 함수를 직접 불러 `useState`에 담지 않습니다. 쿼리 훅을 거칩니다.

## 쿼리 키와 무효화

| 도메인 | 키 (`src/queries/`) | 바꾼 뒤 무효화 |
| --- | --- | --- |
| 옷장 | `itemKeys`: `['items']`, `['items','list',filter]`, `['items','by-category']`, `['items','detail',id]` | 옷을 바꾸면 `invalidateItems()` (옷장 + 캘린더 + 저장한 코디까지) |
| 캘린더 | `calendarKeys`: `['calendar','month',YYYY-MM]`, `['calendar','day',YYYY-MM-DD]` | 캘린더 쓰기 뒤 `['calendar']` 전체와 `['items','list']`(입은 횟수·정렬이 바뀜) |
| 저장한 코디 | `savedOutfitKeys.all = ['saved-outfits']` | 저장·고치기·삭제 뒤. 고치기(`useUpdateSavedOutfit`)는 404·409로 실패해도 다시 받고, 404면 옷장 목록·종류별 목록도 다시 받음(쓸 수 없는 옷 표시) |
| 친구 | `friendKeys`: `['friends','list']`, 신청함 등 | 신청·수락·끊기 뒤 |
| OOTD | `ootdKeys`: `['ootd','feed']`(무한 목록), `['ootd','post',id]`, `['ootd','comments',id]`(무한 목록). 내 회원 id `['me','id']` | 글 쓰기·고치기 뒤 그 글과 목록, 삭제 뒤 목록만(보던 글 보기에서 404가 잠깐 보이지 않게 글 캐시는 일부러 건드리지 않음), 댓글 뒤 댓글·글·목록(댓글 수). 좋아요는 누르자마자 상세·목록을 바꾸고(실패하면 되돌림) 끝나면 다시 받음 |
| 코디 부탁 | `requestKeys`: `['outfit-requests','box','sent'\|'received']`, `['outfit-requests','detail',id]`, `['outfit-requests','comments',proposalId]`(무한 목록) | 쓰기(성공·실패 모두) 뒤 그 부탁 상세와 두 목록. 409(마감·그사이 바뀜)·404여도 다시 받아 읽기 전용 등 지금 상태로 바꿈. 취소는 상세 캐시를 건드리지 않고 목록만 |
| 추천 | `useRecommend`·`useSelectOutfit` | 추천 뒤 `['items','list']`, 고른 뒤 `['calendar']`·`['items','list']` |
| 날씨 | `weatherKey(grid)` | 위치가 바뀌면 키가 바뀜 |
| 패션 트렌드 | `trendKeys.all` = `['fashion','trends']` | 무효화 없음. 홈이 보일 때·보이는 동안 5분마다·앱으로 돌아올 때(이 쿼리만 `refetchOnWindowFocus` 켬) 다시 받음. 같은 스냅샷이면 만료 시점을 이른 쪽으로 합침(`mergeTrends`). 만료는 `useTrendExpired`가 타이머로 판단. 고른 카테고리·키워드는 `useHomeStore`의 `trend` |
| 가상 피팅 | `fittingKeys.status(jobId)` = `['fitting','status',jobId]` | 무효화 없음. 끝날 때까지 `refetchInterval`로 다시 받고(3초마다, 2분이 지나면 멈추고 작업은 남김. 그 뒤에는 창 포커스·처음 그릴 때·[다시 확인]으로 한 번씩), 결과는 `useFittingStore`로 옮김 |

절차 (새 쓰기 기능):
1. `api/`에 요청 함수를 만듭니다.
2. `queries/`에 `useMutation` 훅을 만들고 `onSuccess`에서 **그 데이터를 보여 주는 모든 키**를 무효화합니다. 옷 이름·사진은 캘린더와 저장한 코디에도 보이니 같이 무효화합니다.
   - 예외: 여러 벌을 한 벌씩 차례로 바꾸는 쓰기(친구 공개 `useSetShared`)는 훅이 `onMutate`에서 진행 중인 **목록** 다시 받기를 멈추고(`cancelQueries`로 `lists`·`byCategory`만. 상세는 `fetchQuery`라 멈추면 `CancelledError`를 던져 빼야 함) `onSuccess`에서 캐시 값만 바로 고칩니다(`setQueriesData`). 무효화는 부르는 쪽이 다 보낸 뒤 한 번 합니다(`ShareGrid`는 기다린 뒤 칸을 풂, 옷 크게 보기 창은 `onSettled`에서). 한 벌마다 무효화하면 같은 목록을 여러 번 받고, 기다리지 않으면 예전 값이 잠깐 보입니다 (#231).
3. 409처럼 "이미 그렇다"는 실패는 `onError`에서 캐시를 다시 받고 안내합니다 (예: `useSaveRecommendation`의 '이미 저장한 코디예요').
4. 진행 중 버튼을 막으려면 busy 훅(`useCalendarBusy`, `useOutfitsBusy`, `useRecommendBusy`)을 씁니다.

기본 규칙 (`queries/client.ts`): `staleTime` 30초, 창 포커스 때 다시 받지 않음, 다시 시도는 연결 실패·5xx만 1번, mutation은 다시 시도 없음, 401이면 한곳에서 로그인 화면으로.

### 서버가 뒤에서 처리하는 데이터 (2026-12-04)

- 옷 사진 AI 정리(`tidyStatus`, BE #235)는 확정 뒤 서버가 뒤에서 한다. 옷장 목록 `useItems`는 `PENDING`·`RUNNING`인 옷이 있을 때만 `refetchInterval`로 `TIDY_POLL_MS`(6초)마다 다시 받고, 없으면 멈춘다(그 화면이 떠 있을 때만 돈다). 같은 옷 묶음이 `TIDY_POLL_LIMIT_MS`(3분) 넘게 정리 중이거나 마지막 다시 받기가 실패하면(TanStack Query는 실패해도 예전 `data`를 둬서 드러나지 않음) 멈춘다(`tidyPoll`).
- 옷 크게 보기 창은 `useLiveItem`(상세, `initialData`로 시작)이 같은 규칙으로 다시 받아, 창을 연 채로 정리가 끝나도 바뀐다.
- `initialData`는 캐시가 비어 있을 때만 쓰인다. 창을 열 때 `fetchItem`이 같은 키를 채우므로, 창 밖에서 바꾼 값(이름·메모)은 `useUpdateItem`의 `onSuccess`가 상세 캐시를 고쳐서 넘긴다 (#237 리뷰 1번).

### 다른 사람이 바꾸는 데이터 다시 받기 (2026-12-04)

- 커뮤니티 데이터(친구 목록·받은/보낸 요청, OOTD 글·댓글, 코디 부탁·조합 댓글. `COMMUNITY_KEYS` = 친구 키 + `ootdKeys.all` + `requestKeys.all`)는 다른 사람이 바꿔서, 내가 바꿀 때 무효화하는 규칙만으로는 새것이 안 보인다.
- 그래서 `queries/community.ts`의 `COMMUNITY_KEYS`에 커뮤니티 쿼리 키를 모으고, `refreshCommunity()`로 한꺼번에 다시 받는다. **새 커뮤니티 API를 붙이면 그 키를 `COMMUNITY_KEYS`에 더한다.**
- 앱으로 돌아오면 다시 받기 (`queries/refetchOnReturn.ts`, `Layout`에서 한 번 켬): 문서가 다시 보이면(`visibilitychange`) 커뮤니티는 받은 지 `STALE_MS`(30초)가 지난 것만 `refreshStaleCommunity()`, 나머지는 **5분 넘게** 떠나 있었을 때만 `invalidateQueries()`. 지금 보이는 쿼리만 바로 받고 나머지는 열 때 받는다.
- 30초가 지났는지는 `query.isStaleByTime(STALE_MS)`로 시계로 잽니다. `refetchQueries({ stale: true })`는 화면이 저장해 둔 값(타이머가 돌아야 바뀜)을 읽어서, 폰이 잠겼다 돌아오면 다시 받지 않을 수 있습니다 (#224 재리뷰).
- 당겨서 새로고침 (`components/PullRefresh.tsx`): 커뮤니티 첫 화면·친구 화면. [`UI_AND_STYLING.md`](UI_AND_STYLING.md)
- 실시간 알림(SSE, `queries/notifications.ts`의 `useNotificationStream`, BE #251, 12/6): `Layout`에서 한 번 켜서 앱 전체가 연결 하나를 같이 씁니다. 화면마다 연결을 만들지 않습니다.
  - 이벤트가 오면 그 이벤트가 가리키는 쿼리 키만 무효화합니다(`ON_EVENT`). 보이는 화면의 쿼리만 바로 다시 받고, 나머지는 열 때 받습니다. 단, 위쪽 알림(`ANNOUNCE`)이 읽는 키(받은 요청함, 친구 목록, 받은 부탁 목록, 부탁 상세)는 화면에 없어도 바로 받습니다(이벤트당 GET 1번). 이벤트로 목록·점을 직접 고치지 않습니다(GET이 기준).
  - 연결이 열릴 때마다(처음·다시 연결) 알림이 다루는 쿼리(친구 목록·요청함, 코디 부탁 목록·상세)를 모두 무효화합니다. 놓친 이벤트가 다시 오지 않아서입니다. '돌아오면 다시 받기'와 당겨서 새로고침도 그대로 둡니다.
  - 브라우저는 잠깐 끊기면 스스로 다시 연결하지만, 200이 아닌 응답(401·503)이면 아주 닫고 상태 코드를 알려 주지 않습니다. 그래서 닫히면 `/api/auth/me`로 확인해 401이면 로그인 화면(`goLogin`, 다른 401과 같은 길), 아니면 3·10·30·60초 뒤 다시 연결합니다. 기다리는 중에 앱으로 돌아오면 바로 연결합니다.
  - 서버는 알림 연결로 세션 시간을 늘리지 않습니다. 아무것도 안 하고 세션이 끝나면 서버가 연결을 닫고 위 길로 로그인 화면이 뜹니다.
  - 로그아웃하면(`loggedIn` false) 닫습니다. 카카오·Apple 가짜 로그인, `VITE_MOCK_CLOSET`에서는 열지 않습니다.
  - 이벤트가 오면 화면 위쪽 알림(`toast`)과 [보기]도 띄웁니다(`ANNOUNCE`, 12/7). 이벤트에 이름이 없어서, 무효화한 쿼리를 `fetchQuery`로 받아(다시 받는 중이면 같은 요청을 기다림) 그 신청·부탁·조합을 찾아 닉네임을 넣습니다. **GET에서 찾지 못하면 띄우지 않습니다**(그사이 취소·처리·채택 바뀜). GET이 실패해도 알림만 건너뜁니다. 화면에 없는 키를 앞 알림이 받는 중이면 그 요청은 이번 변화를 모르므로 조용히(`silent`) 끊고 새로 받습니다(`latest`, #257 리뷰). 끊기를 `await`하지 않습니다(앞 알림이 실패해 사라짐). 알림 자리는 하나라서 늦게 끝난 앞 이벤트의 알림이 뒤 이벤트 알림을 덮지 않게 이벤트 순번으로 막습니다(`shownSeq`).
  - 이미 [보기]가 가리키는 화면에 있으면 버튼 없이 글만, 로그인·첫 설정 화면과 로그아웃 뒤에는 띄우지 않습니다.
  - 새 알림 이벤트가 생기면 `api/notifications.ts`의 `NOTIFICATION_TYPES`와 `queries/notifications.ts`의 `ON_EVENT`·`ANNOUNCE`에 함께 더합니다.

## Zustand 규칙

- 필요한 값만 골라 읽습니다: `useViewStore((s) => s.cTab)`. 객체·배열을 만들어 돌려주는 selector는 `useShallow`로 감쌉니다.
- 값은 늘 새 객체·새 배열로 바꿉니다. 같은 객체를 고치면 다시 그려지지 않습니다.
- 화면은 저장소 값을 직접 고치지 않고 저장소의 함수를 부릅니다.
- 그리는 도중에 저장소 값을 바꾸지 않습니다 (2026-11-26 정리). 예외: 하단 탭을 다시 눌렀을 때 `tabResets` 값이 바뀌었는지 비교해 `useState`를 되돌리는 패턴(`Closet.tsx`, `Home.tsx`).
- 모듈을 불러올 때 타이머·이벤트를 시작하지 않습니다. `useEffect`에서 시작하고 정리 함수에서 멈춥니다.
- 저장소의 상태 구조를 바꾸기 전에는 사용자에게 묻습니다.

## 로그아웃·계정 바뀜

- `actions.ts`의 `clearMe`가 `queryClient.clear()`와 모든 저장소 `reset()`, 위치 상태·창 상태 초기화를 합니다. **새 저장소를 만들면 `reset()`을 만들고 여기에 더합니다.**
- 오늘 받은 추천(`todayRecs.ts`)은 기기에 계정·날짜별로 남기고, 다른 계정이 들어오면 지웁니다 (`clueless.recOwner`). 홈에 들어올 때마다 서버 `GET /api/outfits/today`(`useTodayOutfits`)로 받아 이 묶음을 서버 목록에 맞춥니다(`syncTodayRecs`, 12/4). 홈은 받은 시각(`dataUpdatedAt`)이 바뀌면 묶음을 다시 읽습니다.

## 기기에 남기는 값 (`localStorage`)

| 키 | 쓰는 곳 | 로그아웃 때 |
| --- | --- | --- |
| `clueless.theme` | `theme.ts` (다크 모드, 기기 설정) | 남김 |
| `clueless.gender` | `gender.ts` (서버 `/me`가 성별을 돌려주지 않아 기기에 둠. `PATCH /api/auth/me`에 보낼 `sex`도 이 값) | 남김 (`clearMe`가 지우지 않음. 한 기기에서 다른 계정으로 들어가는 경우는 없다고 보고 그대로 둠, 2026-12-04) |
| `clueless.grid`, `clueless.lastRegion`, `clueless.locAllowed`, `clueless.locAnswered` | `locate.tsx` (위치 창에 답했는지, 허용했는지, 마지막 지역·날씨와 시각, 격자) | `resetLocate`가 모두 지움 |
| `clueless.avatarGender`, `clueless.place`, `clueless.locAsked` | 옛 이름. 앱이 켜질 때 옮기거나 지움 (`gender.ts`, `locate.tsx`) | - |
| `clueless.todayRecs`, `clueless.recOwner` | `todayRecs.ts` | 다른 계정이 오면 지움. 서버 오늘 목록으로 덮어 맞춤 |
| `clueless.mockRecs` | 가짜 추천 (`VITE_MOCK_RECOMMENDATION`) | - |
| `clueless.fitting` | `stores/fitting.ts` (맡긴 피팅 작업, 완성 사진 주소 최근 10개, 오늘 5장 다 쓴 날) | `clearMe`가 `reset`으로 비움 |

- `localStorage`는 사생활 보호 모드에서 막힐 수 있어 모든 접근을 `try/catch`로 감쌉니다.
- 위도·경도는 저장하지 않습니다. 시/군/구 이름과 기상청 격자만 둡니다.
- 새 키는 `clueless.` 접두사를 붙이고 이 표에 더합니다.

## 가짜 데이터에서 서버로 옮길 때

- 화면은 가짜인지 진짜인지 모르게 합니다. 같은 `api/` 함수가 `MOCK.*` 스위치에 따라 가짜 값을 돌려줍니다 ([`API_INTEGRATION.md`](API_INTEGRATION.md)).
- 옮긴 뒤에는 `useMockStore`의 해당 값을 화면에서 쓰지 않고, 용어 사전(`frontend/CLAUDE.md`)에 "12/N부터 화면에서 쓰지 않음"을 적습니다 (친구 2026-12-03, OOTD 글·댓글·코디 부탁 2026-12-04).
- `seed.ts`(가짜 데이터) 수정과 `types.ts` 변경은 먼저 사용자에게 묻습니다.
