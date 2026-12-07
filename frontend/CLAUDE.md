# Frontend 개발 지침

`frontend/` 작업에만 적용되는 지침입니다. 규칙을 바꿀 때는 PR로 수정합니다.

- 앱: Clueless. 내 옷장의 옷으로 오늘의 코디를 추천하고, 입은 기록을 남기고, 커뮤니티에서 코디를 공유하는 모바일 앱입니다.
- 스택: Vite + React + TypeScript, Capacitor (웹과 폰 앱을 같은 코드로 만듭니다)
- 상태관리: 서버 데이터는 TanStack Query(`src/queries/`), 화면 상태는 Zustand(`src/stores/`). 자세한 것은 `docs/STATE_MANAGEMENT.md`
- 단계: 프로토타입. 로그인·옷(분석·확정 저장·옷장)·날씨·코디 추천·캘린더·저장한 코디·친구·OOTD(글·좋아요·댓글, 12/4)·코디 부탁(부탁·조합·채택·조합 댓글, 12/4)·패션 트렌드(홈 아래 순위, 12/4)·옷 친구 공개(12/4)·옷 사진 정리 상태(12/4, BE #235)·가상 피팅(홈 아바타 보기, `src/api/fitting.ts`)·실시간 알림(SSE, 12/6, BE #251, `src/api/notifications.ts`)은 백엔드와 연결되어 있습니다(`src/api/`). **12/4부터 새로 연결하는 API에는 가짜 데이터 분기를 만들지 않습니다** (`api/ootd.ts`는 서버만). 나머지 화면 데이터는 `useMockStore`(`src/stores/mock.ts`)와 `src/data/seed.ts`의 가짜 데이터입니다. BE에 API가 있는데 프론트에 아직 연결하지 않은 것(커뮤니티 등)과 API가 없는 것은 `docs/knowledge/playbooks/API_CONTRACTS.md`의 "프론트에 아직 연결하지 않은 것"에 있습니다. `VITE_MOCK_*` 스위치를 켜면 12/4 전에 연결한 API(로그인 제외)가 가짜 데이터로 동작합니다(`API_INTEGRATION.md`). 12/4부터 연결한 OOTD·코디 부탁·패션 트렌드·가상 피팅은 늘 서버를 부르고(예외: 오늘 추천 조회 `GET /api/outfits/today`는 `VITE_MOCK_RECOMMENDATION`이면 부르지 않음. 가짜 추천은 서버에 기록이 없어서), 옷 친구 공개는 `VITE_MOCK_CLOSET`이면 공개 여부를 모르는 상태로 보여 바꿀 수 없습니다.
- 폴더 구조·실행 명령·배포 절차는 `README.md`, 저장소 전체 구조는 루트 `README.md`에 있습니다. 매번 읽지 않고 필요할 때 엽니다.

## 지식 베이스 (작업 전후 필수)

프론트엔드 작업의 규칙·API 계약·결정·문제 해결 기록은 `docs/knowledge/`에 있습니다. 목차는 `docs/knowledge/INDEX.md`입니다.

**작업 시작 전 (Pre-Task)**
1. `docs/knowledge/INDEX.md`를 먼저 읽습니다.
2. 표의 "이럴 때 읽기"에 맞는 플레이북만 골라 읽습니다. 전부 읽지 않습니다.
3. 그다음 계획을 세웁니다.
4. API 요청·응답, 에러, 인증을 확인해야 할 때만 백엔드(`backend/docs/FE_API_HANDOFF.md`, 필요하면 해당 Controller·DTO)를 최소 범위로 읽습니다. 백엔드 내부 로직은 플레이북에 옮겨 적지 않습니다.

**작업 완료 후 (Post-Task), 사용자에게 보고하기 전에**
1. 이번 작업에서 새로 정한 프론트 규칙, API 연동 주의점·계약 변경, 설계 결정, 해결한 문제를 해당 플레이북에 적습니다 (규칙 → 주제별 플레이북, 계약 → `API_CONTRACTS.md`, 결정 → `DECISIONS.md`, 버그 → `TROUBLESHOOTING.md`).
2. 플레이북을 더하거나 역할이 바뀌었으면 `INDEX.md`의 표와 마지막 갱신 날짜를 고칩니다.
3. 바꿀 것이 없으면 보고에 "Frontend Knowledge 변경 사항 없음"이라고 씁니다.
4. 확실하지 않은 내용은 지어내지 않고 `[확인 필요]`를 붙입니다.

## 브랜치와 작업 흐름

`frontend-dev`가 개발 통합이자 VM 배포 기준입니다. `frontend`는 당분간 쓰지 않습니다.

- 작업 브랜치는 `git switch -c FE/<type>/<설명> --no-track origin/frontend-dev`로 따고, `frontend-dev`로 PR을 올려 팀장이 승인하면 머지합니다. `--no-track` 없이 따면 추적 대상이 `frontend-dev`가 되어 PR 없이 올라갈 수 있습니다.
- `frontend-dev`, `frontend`, `main`에는 직접 커밋하지 않습니다.
- 커밋은 `<type>(<scope>): <subject>`(Conventional Commits, subject는 한국어 명사형)으로 씁니다. scope는 화면 이름(`home`, `closet`, `calendar`, `community`, `post`, `my`, `settings`, `login`, `onboard`, `upload`, `withdraw`, 커뮤니티 안의 화면은 모두 `community`), `nav`(하단 탭·화면 이동), `frontend`(전체·문서·빌드) 중에서 고르고 새로 지어내지 않습니다. PR 제목은 맨 앞에 `[FE]`를 붙입니다. (예: `[FE] feat(upload): 후보 아래에 직접 선택 추가`)
- 푸시, PR 생성, 머지는 사용자가 요청했을 때만 합니다.
- scope 목록과 PR·머지 방식은 `GIT_CONVENTION.md`, 실제 흐름·커밋 범위·배포는 `docs/knowledge/playbooks/GIT_AND_DEPLOY.md`를 브랜치를 따거나 커밋·PR·머지하기 전에 읽습니다. CI(`check`)가 실패한 PR은 머지하지 않습니다.

## 작업 원칙

- 요청받은 범위만 수정합니다. 관련 없는 파일을 정리하거나 포맷만 바꾸지 않습니다.
- 비밀값(`.env`, 키, 토큰)과 개인정보는 커밋하지 않습니다. 저장소가 공개되어 있습니다.
- 의존성을 추가하거나 제거하면 `docs/LIBRARIES.md`도 함께 수정합니다.
- 코드 주석과 문서는 한국어로 작성합니다. 주석은 "무엇"보다 "왜"를 적습니다.
- 바이브 코딩(AI가 작성한 코드를 팀원이 이어서 읽고 고치는 상황)을 전제로, 기능 설명 주석을 최대한 자세히 답니다.
  - 파일 맨 위에 이 파일의 역할과 주요 동작을 적습니다.
  - 컴포넌트, 함수, 상태, 타입마다 어떤 기능인지, 입력과 결과가 무엇인지 적습니다.
  - 조건 분기, 예외 처리, 특이한 계산에는 그렇게 한 이유를 적습니다.
  - 코드를 수정할 때는 바뀐 동작에 맞게 기존 주석도 함께 고칩니다.
- 커밋 전에 `npm run lint`와 `npm run build`가 통과해야 합니다.

### AI 작업 방식

- 새로 만들기 전에 아래 [재사용할 것](#재사용할-것)과 기존 화면에서 같은 기능이 있는지 먼저 찾습니다.
- 파일 3개 이상을 고치거나 화면 구조를 바꾸는 작업은 수정 계획을 먼저 보여 주고 확인받은 뒤 진행합니다.
- 다음은 먼저 묻고 진행합니다: 의존성 추가·제거, 파일 삭제, `src/data/types.ts`의 타입 변경, 저장소(`src/stores/`)의 상태 구조 변경, 가짜 데이터(`seed.ts`) 수정.
- 작업이 끝나면 `npm run lint`와 `npm run build`를 실행하고, 사람이 화면에서 무엇을 확인하면 되는지 알려 줍니다.

## 용어 사전

화면 문구와 코드 이름의 대응입니다. 새 코드도 같은 이름을 씁니다.

| 화면 문구 | 코드 | 설명 |
| --- | --- | --- |
| 옷 | `Item` | 옷 한 벌. `cat`(종류), `sub`(세부 종류), `color`, `material`(재질)을 가짐. 무늬는 다루지 않음 |
| 종류 | `Category`, `CATS` | 상의·덧입기·하의·아우터·원피스 |
| 세부 종류 | `Item.sub`, `SUBS` | 티셔츠·셔츠·니트·코트 등 |
| 재질 | `Item.material`, `MATERIALS` | 면·니트·데님 등. 옷 등록에서 AI가 고른 값을 저장함 (고르는 칸은 2026-11-26부터 숨김) |
| 덧입기 | `cat: '덧입기'`, 줄 키 `m` | 상의 위에 겹쳐 입는 옷 |
| 아우터 | 줄 키 `j`(재킷), `o`(코트·패딩) | 화면에서는 둘 다 '아우터'로 보임 |
| 코디 | `Look` | 상의·덧입기·재킷·코트·하의 칸에 옷 id를 넣은 조합 |
| 추천 코디 | `Outfit` | `Look` + 추천 이유 + 추천 이력(`recId` = 서버 `outfit_recs.request_id`, `style` = 요청 스타일·'추천'이면 `null`, `recAt` = 추천 시각). 든 옷은 서버 `outfit_recs_items`(한 코디에 같은 옷은 한 번만, 1벌 이상, 내 옷 중 추천 제외가 아닌 옷만). 추천 결과일 뿐 입은 기록이 아님 |
| 저장한 코디 | `Saved` | `Look` + 저장한 날 |
| 입은 기록 | `Hist` | 날짜(`date`, `YYYY-MM-DD`)에 입은 옷 id 목록 |
| 마지막으로 입은 날 | `Item.lastWorn` | 입은 기록에서 계산한 날짜(`YYYY-MM-DD`). `null` = 아직 안 입음 |
| 입은 횟수 | `ClosetDetail.wearCount` | 서버 옷 상세의 입은 횟수(캘린더에 들어간 서로 다른 날 수). 옷 크게 보기에 'N번 입음', 0이면 '아직 안 입음' |
| 입을 계획 | `Plan` | 날짜(`date`)에 입을 옷 id 목록 |
| 최근 입은 옷 | `isPast`, `recentDays` | 어제부터 `recentDays`일(기본 3일, 설정에서 3·7·14일, `useSettingsStore`) 안에 입은 옷. 추천에서 뺌 |
| 오래 안 입은 옷 | `forgotten` | 90일 넘게 안 입었거나 한 번도 안 입은 옷 |
| 추천에서 뺀 옷 | `Item.ex` | 사용자가 추천 제외를 켠 옷 |
| 메모 | `Item.memo`, `setItemMemo` | 사용자가 옷에 남기는 짧은 글(50자까지). 서버 옷의 `memo`와 같은 칸 |
| 유행 | `TRENDS`, `trendOf` | 가짜 트렌드 키워드(`seed.ts`)와 옷의 `tags`를 비교. 추천 칸의 '요즘 유행' 점수·표시에만 씀 |
| 패션 트렌드 | `Trend`(`Home.tsx`), `useFashionTrends`, `FashionTrends`, `TREND_CATEGORIES` | 홈 아래 남성의류·여성의류 카테고리별 상승 키워드 순위 (서버 `GET /api/fashion/trends`, BE #234, `api/trends.ts`·`queries/trends.ts`). 네이버 쇼핑인사이트 과거 클릭 지수로 계산한 자체 순위(예측·공식 순위 아님). `men`·`women`은 카테고리이지 클릭한 사람의 성별이 아님. 서버 만료 시각(`expiresAt`)이 지나면 열린 화면에서도 숨김 |
| 글 (OOTD) | `OotdPost`, `OotdPostView`, `useOotdFeed`, `useOotdPost` | 커뮤니티에 올린 오늘 코디 글 (서버, `api/ootd.ts`·`queries/ootd.ts`, 12/4). `postId`(문자열), `authorId`, `caption`, `imageUrl`, `likeCount`, `commentCount`, `likedByMe`, 화면용 `mine`. 예전 가짜 데이터 `Post`(`types.ts`)는 12/4부터 화면에서 쓰지 않음 |
| 따라 입기 | `setCombo` | 커뮤니티 글의 옷 조합을 홈 화면 줄에 맞춤 |
| 친구 | `FriendView`, `useFriends` (`queries/friends.ts`) | 커뮤니티에서 서로 수락한 사람. 서버 친구 목록(`GET /api/friends`)을 화면용으로 바꾼 것: `user`(상대 회원 id = `friendId`, 글의 `Post.user`와 같은 칸), `nick`, `sharedCount`(친구가 공개한 옷 수). 커뮤니티 전체의 '누가 친구인지' 기준. 친구는 8자리 친구 코드(`friendTag`, `/api/auth/me`)로 찾음. `useMockStore`의 `friends`(`Friend`)는 12/3부터 화면에서 쓰지 않음 |
| 친구 요청 | `FriendRequest`, `useFriendRequests('incoming'·'outgoing')` | 받은 요청(수락·거절), 보낸 요청(취소). `relationId`(신청 id)로 처리. `useMockStore`의 `friendIn`·`friendOut`은 12/3부터 화면에서 쓰지 않음 |
| 친구에게 보여 줄 옷 | `isShared`(`ClosetListItem`·`ClosetDetail`), `useSetShared` | 내 옷 중 친구가 볼 수 있는 옷(서버 `shareYn`, 12/4 BE #229). '친구에게 보여 줄 옷' 화면(`CommunityShare.tsx`)과 옷 크게 보기 창에서 바꾸고, 코디 부탁 후보는 이 옷에서만 고른다. 새 옷은 비공개로 시작. 진행 중인 부탁의 후보 옷은 바꿀 수 없음(409). 예전 가짜 데이터 `shared`는 12/4부터 화면에서 쓰지 않음 |
| 사진 정리 상태 | `TidyStatus`, `tidy`(`ClosetListItem`·`ClosetDetail`), `isTidying`·`isTidyFailed`(`rules.ts`) | 확정한 옷 사진을 서버가 뒤에서 AI로 정리하는 상태(서버 `tidyStatus`, BE #235). 화면: `DONE` 가공 완료(표시 없음), `PENDING`·`RUNNING` 가공 중([다듬는 중]), `FAILED` 가공 실패([원본 사진]). `NONE`(사진 없는 옷·정리 기능 전 옷)과 칸이 없으면 표시 안 함 |
| 오늘 코디 올리기 (OOTD) | `CommunityOotd.tsx`, `useCreatePost` | 착용 사진 한 장(필수)과 한 줄로 친구들에게 올리는 글. 입은 옷은 넣지 않음(서버 `ootd_posts`: 사진·본문) |
| 코디 부탁 | `RequestSummary`, `RequestDetail`, `useRequests('sent'·'received')`, `useRequest` | 후보 옷을 올려 친구에게 조합을 골라 달라고 하는 글 (서버, `api/outfitRequests.ts`·`queries/outfitRequests.ts`, 12/4). `requestId`, `title`, `targetDate`(필수, 마감 = 다음 날 0시), `closed`, `items`(후보 칸: `requestItemId` ≠ 옷장 `closetItemId`). 후보는 서버에서 친구에게 공개(`share_yn`)한 옷만. 예전 가짜 데이터 `Ask`는 12/4부터 화면에서 쓰지 않음 |
| 조합 제안 | `RequestProposal`, `useSubmitProposal`, `useSelectProposal` | 친구가 후보 중 한 벌 이상 고른 옷(`requestItemIds`). 내 제안 칸 `proposalId`로 보내고 고침(처음 보낼 때 한마디가 첫 댓글). 내 부탁에서 [이걸로 입기]로 채택(`selectedProposalId`, 하나만, 바꿀 수 있음) |
| 아바타 피팅 (가상 피팅) | `FittingStage`(`Home.tsx`), `useRequestFitting`, `useFittingStore`, `FittingWatcher` | 추천 코디를 서버가 마네킹에 입힌 사진(BE #179, `/api/outfits/fitting`). 1장 15~30초라 작업(`jobId`)을 맡기고, 앱 맨 바깥의 `FittingWatcher`가 끝났는지 확인해 어느 화면에서든 '[보기]' 알림을 띄운다. 맡긴 작업·완성 사진은 이 기기(`clueless.fitting`)에도 남아 앱을 다시 열어도 이어서 확인한다. 하루 5장 |
| 첫 설정 | `Onboard`, `ob` (`useSessionStore`) | 추천 방식(유행·취향), 스타일, 내 지역, 닉네임 고르기 |
| 내 지역 | `region`, `grid` (`useSessionStore`), `fetchRegion`, `regionLabel`, `toGrid` | 위치 권한으로 불러온 시/도·시/군/구 (`api/region.ts`, 카카오 지도). 위도·경도는 저장하지 않음. 날씨·코디 추천 요청에는 같은 위치를 바꾼 기상청 격자(`Grid`, nx·ny)를 쓰고, 격자는 세션 저장소와 이 기기(localStorage `clueless.grid`, `locate.tsx`의 `loadGrid`)에 둠. 정하는 흐름은 `locate.tsx` |
| 오늘 날씨 | `useWeather`, `fetchWeather` | 내 지역의 날씨(지금·최저·최고 기온, 하늘). 위쪽 날씨 칸과 겹쳐 입기 문구가 읽음. `GET /api/weather?nx&ny`(기상청 단기예보)로 받아 TanStack Query 캐시에 둠(`queries/weather.ts`), `VITE_MOCK_WEATHER=true`면 가짜 (`api/weather.ts`) |

## 재사용할 것

같은 일을 하는 코드를 새로 만들지 말고 아래를 씁니다.

| 위치 | 이름 | 용도 |
| --- | --- | --- |
| `src/queries/` | `useItems`, `useCalendarMonth`, `useSavedOutfits`, `useWeather` 등 | 서버 데이터 읽기 (TanStack Query). 같은 쿼리 키면 요청은 한 번만 간다 (`docs/STATE_MANAGEMENT.md`) |
| | `useFriends`, `useFriendRequests`, `useMyFriendTag` | 친구 목록·받은/보낸 요청·내 친구 코드 (`queries/friends.ts`). 친구 여부를 따지는 화면은 목록을 불러온 뒤에 판단한다 |
| | `useNotificationStream` | 실시간 알림(SSE) 연결 하나. `Layout`이 한 번만 부른다. 이벤트가 오면 관련 친구·코디 부탁 쿼리를 무효화하고, 다시 받은 값으로 위쪽 알림과 [보기]를 띄운다 (`queries/notifications.ts`). 새 이벤트는 `NOTIFICATION_TYPES`와 `ON_EVENT`·`ANNOUNCE`에 같이 더한다 |
| | `refreshCommunity`, `COMMUNITY_KEYS` | 커뮤니티 데이터를 한꺼번에 다시 받기 (`queries/community.ts`). 새 커뮤니티 API의 쿼리 키는 `COMMUNITY_KEYS`에 더한다 |
| | `useMyId`, `useMyIdQuery` | 내 회원 id(`/api/auth/me`의 `id`). 내 글·내 부탁 판단. 내 id가 있어야 그릴 수 있는 화면은 `useMyIdQuery`로 실패도 보여 준다 (`queries/ootd.ts`) |
| | `useLiveItem`, `TIDY_POLL_MS` | 옷 크게 보기의 상세. 사진 정리 중이면 6초마다 다시 받고, 같은 옷이 3분 넘게 정리 중이거나 다시 받기가 실패하면 멈춤(`tidyPoll`) (`queries/items.ts`, `useItems`도 같은 규칙) |
| | `useDeleteItem`, `useUpdateItem`, `useSetExcluded`, `useSetCalendarDay`, `useUpdateSavedOutfit`, `useRecommend` 등 | 서버 데이터 바꾸기 (`useMutation`). 성공하면 관련 캐시를 무효화해 다시 받는다 |
| | `itemChangeFailed`, `EXCLUDE_TOAST` | 서버 옷 변경 실패 알림(404면 창 닫기), 추천 제외 알림 문구 (`queries/items.ts`) |
| `src/stores/` | `useViewStore`, `useHomeStore`, `useSessionStore`, `useSettingsStore`, `useUploadStore`, `useClockStore`, `useUiStore` | 화면 상태 저장소 (Zustand). 필요한 값만 골라 읽는다: `useViewStore((s) => s.cTab)` |
| | `useMockStore` | 아직 프론트에 연결하지 않은 가짜 데이터 (홈 코디 줄의 옷, 트렌드 코디의 입기·저장). 값을 바꾸는 함수(`saveLook` 등)도 여기 있다. 커뮤니티 글·댓글·코디 부탁(`posts`·`asks`, `toggleLike`·`addComment` 등)은 12/4부터 화면에서 쓰지 않음 |
| | `useHomeCombo` | 홈 줄 계산 결과 (줄마다 놓일 옷, 실제 선택, 지금 코디) (`stores/home.ts`) |
| `src/actions.ts` | `clearMe`, `resetTab`, `rollDay`, `wearToday`, `deleteSeedItem`, `setCombo`, `updateMyProfile` | 저장소 여러 곳을 함께 바꾸는 일 (로그아웃 정리, 하단 탭 다시 누르기, 입은 기록 + 홈 표시 등) |
| `src/rules.ts` | `findItem`, `hexOf` | 옷 찾기, 옷 색 |
| | `nameOf` | 커뮤니티에 보일 이름(내 닉네임·친구 닉네임). `clothOf`(가짜 예시 옷)는 12/4부터 화면에서 쓰지 않음 |
| | `agoLabel`, `requestLeftLabel` | 서버 시각(UTC)을 '3분 전'·'2시간 전'으로, 코디 부탁 마감까지 남은 때('3일 남음'·'마감', 서버 `closed`·`deadlineAt` 기준) |
| | `isTidying`, `isTidyFailed`, `tidyText`, `tidyLabel` | 옷 사진 정리 상태 판단(정리 중·실패)과 짧은 글자. `tidyLabel`은 옷 카드 버튼 `aria-label` 뒤에 붙임(화면 낭독기용) |
| | `worn`, `wornNote`, `dayLabel`, `daysSince` | "어제 입음" 같은 날짜 문구, 오늘까지 며칠 지났는지 |
| | `eun`, `iga`, `eulreul`, `wagwa`, `euro` | 받침에 맞는 조사(은/는, 이/가, 을/를, 과/와, 으로/로). `을(를)` 같은 표기를 쓰지 않습니다 |
| | `matchText`, `fit`, `isPast` | 코디가 어울리는지 판단, 최근 입은 옷인지 |
| `src/ui.tsx` | `toast`, `openSheet`, `openModal`, `closeModal`, `closeAll` | 알림, 아래 창, 가운데 창. 창 내용은 컴포넌트로 그려져서 안에서 훅을 쓸 수 있다. `toast(글, { label, run })`처럼 버튼 하나를 넣은 알림도 띄울 수 있다(5초) |
| | `askPermission` | 사진·카메라·위치 접근 권한 묻기 |
| | `showIn` | 화면 안에서만 스크롤해 요소를 가운데로 |
| `src/locate.tsx` | `autoLocate`, `locateNow`, `applyRegion` | 위치 권한을 묻고 내 지역·날씨 맞추기 (홈에 들어올 때, 날씨 칸 '위치 켜기'·홈 'in Seoul'을 누를 때, 첫 설정) |
| `src/nav.ts` | `go`, `toLogin`, `openPost` | 창 안의 버튼 등 컴포넌트 밖에서 화면 이동 |
| `src/components/` | `Ph`, `lightbox`, `openClosetItem` (`lightbox.tsx`) | 옷 사진 칸, 사진 크게 보기 (가짜 옷 / 서버 옷). 창 내용은 `ClosetModals.tsx` |
| | `PhPair`, `Thumbs` (`Ph.tsx`) | 코디 썸네일 줄(`.pair`), 작은 썸네일 묶음(`.thumbs`) |
| | `Face` | 프로필 동그라미. `photo`를 주면 저장 전 사진을 미리 보여 줌 |
| | `PostCard` | OOTD 글 카드 (2열 격자의 한 칸, 서버 글 `OotdPostView`). 커뮤니티 '오늘의 친구들'과 친구 프로필이 같이 씀 |
| | `ShareGrid`, `ShareSheet` (`ShareGrid.tsx`) | 친구에게 보여 줄 옷 고르기 칸(공개 토글·모두 선택). '친구에게 보여 줄 옷' 화면과, 부탁 쓰기에서 여는 아래 창(`sheets.tsx`의 `shareSheet`)이 같이 씀 |
| | `TidyBadge`, `TidyRow`, `TidyNote` (`TidyBadge.tsx`) | 옷 사진 정리 상태 표시. 사진 칸 위 배지, 크게 보기의 '사진' 줄, 안내 문구 |
| | `StyleGrid` | 좋아하는 스타일 고르기 격자 (3개까지) |
| | `PhotoGuide` | 옷 사진 찍는 방법 (상의·하의·아우터의 좋은 예·나쁜 예). 옷 등록(`/upload`)의 사진 고르기 전 빈 화면 |
| | `PullRefresh` | 당겨서 새로고침. 화면(`.screen`)의 맨 처음 자식으로 넣고 `onRefresh`를 준다 |
| | `Icons.tsx` | 선 아이콘 (`Arrow`, `Heart`, `Back`, `Plus` 등) |
| `src/sheets.tsx` | `writeSheet`, `askEditSheet`, `shareSheet`, `fittingPhotoModal` | 창 여는 함수: 내 OOTD 글 수정(`writeSheet`, 내용은 `components/WriteSheet.tsx`의 `Write`), 내 코디 부탁 고치기(`askEditSheet`, `AskEditSheet.tsx`의 `AskEdit`), 친구에게 보여 줄 옷 고르기(`shareSheet`, 부탁 쓰기에서 엶, `ShareGrid.tsx`의 `ShareSheet`), 아바타 피팅 사진 크게 보기(`fittingPhotoModal`, 내용은 `components/FittingPhoto.tsx`, 홈 아바타 칸·완성 알림 [보기]). 새 글은 커뮤니티 '오늘 코디 올리기'(`CommunityOotd.tsx`) |
| `src/image.ts` | `resizeImage`, `shrinkPostPhoto` | 사진 줄이기 (옷: 1024px 정사각형, 프로필: 256px, OOTD: 비율 그대로 긴 변 1280px) |
| `src/data/seed.ts` | `COLORS`, `MATERIALS`, `CATS`, `SUBS`, `TRENDS`, `STYLES` | 색·재질·종류·스타일 목록 |
| `src/data/dates.ts` | `todayDateKey`, `toDateKey`, `dateKeyDaysAgo`, `daysBetweenDateKeys`, `formatDateKey` | `YYYY-MM-DD` 날짜 키 만들기, 두 날짜의 차이, '11월 20일' 같은 문구 |

## 스타일링

- 새 스타일은 `src/styles/luxe.css`에 둡니다(`proto.css` 위에 덮어씀). `proto.css`는 기존 화면이 깨질 수 있어 꼭 필요할 때만 고칩니다.
- 색은 CSS 변수만 씁니다: `--ink`(글자), `--ivory`(배경), `--paper`(카드), `--muted`, `--soft`(보조 글자), `--line`(선), `--ph`, `--ph2`(사진 자리), `--good`·`--good-bg`·`--good-ink`, `--bad-bg`·`--bad-ink`·`--bad-line`(사진 찍는 방법의 좋은 예·나쁜 예 표시, 글자와 같이 씀). `--pink`, `--yellow`는 이름만 남은 것(값은 검정)이라 쓰지 않습니다. 글꼴은 본문 `--sans`, 제목·장식 `--serif`입니다.
- 다크 모드는 `dark.css`가 색 변수 값만 바꿔서 만듭니다. 색 코드를 직접 썼다면 `dark.css`에 그 색의 다크 값을 같이 더합니다.
- 먼저 있는 클래스를 씁니다: 버튼 `btn`, `btn solid`, 버튼 두 개 나란히 `row2`, 탭 `tabs`, 선택 버튼 묶음 `seg`, 필터 `pill`, 구역 `sec`, 작은 제목 `eyebrow`, 보조 문구 `sub`, 빈 화면 `empty`.
- 인라인 `style={{}}`은 한 곳짜리 미세 조정에만 씁니다. 화면 기준 폭은 390px이고 500px 이하에서는 폰 틀 없이 화면 전체를 씁니다.
- 다크 모드 절차, 폰·홈 화면 앱, 창·알림·스크롤, 문구는 `docs/knowledge/playbooks/UI_AND_STYLING.md`에 있습니다.

## 바꾸면 안 되는 것

- `HashRouter`(`src/main.tsx`)와 `base: './'`(`vite.config.ts`)는 Capacitor 앱과 배포에서 화면 이동·파일 경로를 맞추려고 쓴 것이라 바꾸지 않습니다.
- 이미지는 `/`로 시작하는 절대 경로 대신 `import`(또는 `seed.ts`의 `photo`, `cpic`)로 불러옵니다.
- 카메라는 https(또는 localhost)에서만 동작합니다. 폰에서 확인할 때는 `npm run dev:phone`을 씁니다.
- `fetch`는 화면에서 직접 부르지 않고 `src/api/`의 함수로만 부릅니다. 새 API 함수나 주소는 BE 명세를 받고 사용자가 연동을 요청한 것만 추가합니다. 연결된 API와 계약은 `docs/knowledge/playbooks/API_CONTRACTS.md`, 붙이는 절차는 `API_INTEGRATION.md`, 통신 규칙 전문은 `docs/API_CONVENTION.md`에 있습니다.

## 확인 방법

- `npm run dev`로 띄운 뒤, 브라우저 개발자 도구에서 폭 390px(폰)과 넓은 화면을 둘 다 봅니다.
- 카메라, 사진 올리기, 권한 창은 `npm run dev:phone`으로 실제 폰에서 확인합니다.
- 큰 변경 뒤에는 `npm run build && npm run preview`로 배포 형태에서도 확인합니다.
- 상태를 바꾼 기능은 탭을 옮겼다가 돌아와도 값이 유지되는지 확인합니다.

## 네이밍

언어는 TypeScript입니다. 아래 규칙은 현재 코드의 관례를 정리한 것이며, 새 코드도 같은 방식으로 작성합니다.

| 대상 | 규칙 | 예시 |
| --- | --- | --- |
| 화면(페이지) 파일 | `PascalCase.tsx`, 화면 하나 = 파일 하나, `export default` | `pages/Closet.tsx`, `pages/Onboard.tsx` |
| 공통 컴포넌트 파일 | `PascalCase.tsx`, 이름 있는 export | `components/Layout.tsx`, `components/WriteSheet.tsx` |
| 컴포넌트 이름 | 파일명과 같은 `PascalCase` | `Layout`, `TabIcon` |
| 컴포넌트가 아닌 모듈 | 소문자 `camelCase.ts(x)` | `rules.ts`, `actions.ts`, `nav.ts`, `ui.tsx`, `sheets.tsx`, `stores/view.ts`, `queries/items.ts`, `components/lightbox.tsx`, `data/seed.ts` |
| 컴포넌트와 함수를 한 파일에서 같이 내보내지 않기 | 창 내용(컴포넌트)과 창 여는 함수는 다른 파일에 둔다 | `components/WriteSheet.tsx`(`Write`) + `sheets.tsx`(`writeSheet`) |
| 타입 | `PascalCase`, `type` 사용 | `Item`, `Outfit`, `Category` |
| 함수·변수 | `camelCase`, 함수는 동사로 시작 | `openPost`, `toLogin`, `setNav` |
| 불리언 | `is`·`has`·`on` 등으로 시작하는 이름 | `isNew`, `loggedIn`, `toastOn` |
| 상수 | `UPPER_SNAKE_CASE` (모듈 전체에서 쓰는 고정값) | `COLORS`, `CATS`, `TABS`, `LONG` |
| React 훅·저장소 | `use` + `PascalCase` | `useItems`, `useViewStore` |
| 이미지 에셋 | 소문자 `snake_case`, 순번은 0으로 채움 | `item_01.jpg`, `tartan_nav.png` |
| 에셋 폴더 | 소문자 단어 | `assets/clothes/`, `assets/community/` |
| CSS 클래스 | 소문자, 단어 구분은 `-` | `lg-logo`, `hdock2` |
| CSS 변수 | `--` + 소문자 | `--sans`, `--serif` |
| 문서 파일 | `UPPER_SNAKE_CASE.md` (폴더 소개는 `README.md`) | `GIT_CONVENTION.md`, `docs/LIBRARIES.md` |
| 설정 파일 | 도구 기본 이름 | `vite.config.ts`, `tsconfig.json` |

- 짧은 약어(`kView`, `cTab`, `pkSort` 등)는 초기 프로토타입에서 옮겨 온 것입니다. 기존 코드는 그대로 두되, 새로 만드는 이름은 의미가 드러나게 씁니다.
- 새 화면을 만들면 `src/pages/`에 파일을 추가하고 `src/App.tsx`에 주소를 연결합니다. 파일 맨 위에 `// 화면 이름: 설명 (담당: 이름)` 형식의 한 줄 주석을 답니다.

## 코드 스타일

- 들여쓰기는 공백 2칸, 문자열은 작은따옴표(`'`), 문장 끝 세미콜론은 쓰지 않습니다.
- 타입만 가져올 때는 `import type`을 씁니다.
- `any`는 쓰지 않습니다. 타입 단언(`as`)은 꼭 필요한 곳에서만 씁니다.
- `tsconfig`의 `noUnusedLocals`, `noUnusedParameters`가 켜져 있으므로 쓰지 않는 변수는 남기지 않습니다.
- 앱 전체 데이터의 모양은 `src/data/types.ts`에 둡니다. API로 바꿔도 이 모양은 유지합니다.
- 서버 데이터는 `src/queries/`의 훅(TanStack Query)으로 읽고 바꿉니다. 화면에서 `fetch`나 `src/api/` 함수를 직접 불러 `useState`에 담지 않습니다.
- 화면 상태는 `src/stores/`의 Zustand 저장소에 둡니다. 필요한 값만 골라 읽고(`useViewStore((s) => s.cTab)`), 객체를 골라 읽을 때는 `useShallow`로 감쌉니다. 저장소 값은 늘 새 객체로 바꿉니다(불변 업데이트).
- 상태가 없는 계산은 `src/rules.ts`, 여러 저장소를 함께 바꾸는 일은 `src/actions.ts`에 둡니다. 화면 파일에 모듈 변수로 상태를 두지 않습니다. 구조와 규칙은 `docs/STATE_MANAGEMENT.md`에 있습니다.
- 화면 위 알림과 창은 `src/ui.tsx`의 `toast`, `openSheet`, `openModal`을 씁니다.
- 날짜는 `YYYY-MM-DD` 문자열로 저장하고, "며칠 전" 같은 값은 그릴 때 `src/data/dates.ts`와 `daysSince`로 계산합니다.
- 린트는 `oxlint`(`npm run lint`)를 사용합니다. 경고와 오류를 남기지 않습니다.
