// 앱 전체에서 쓰는 데이터 모양. 진짜 API로 바꿔도 이 모양은 유지한다.
/** 옷 종류. 화면의 탭·홈의 줄과 짝지어진다 (덧입기는 상의 위에 겹쳐 입는 옷) */
export type Category = '상의' | '덧입기' | '하의' | '아우터' | '원피스'

/** 옷 한 벌 */
export type Item = {
  id: number
  name: string // 이름 (예: 아이보리 오버핏 니트). 분석이 정한 이름이든 사용자가 바꾼 이름이든 똑같이 name 하나만 쓴다
  memo?: string | null // 메모: 사용자가 옷에 남기는 짧은 글 (50자까지). 서버 옷의 memo와 같은 칸. 없으면 없음·null
  cat: Category
  sub?: string | null // 세부 종류 (티셔츠·셔츠·니트·코트 등). SUBS의 값. 모르면 없음
  color: string // COLORS의 키
  hex?: string | null // 사진에서 뽑은 색
  material?: string | null // 재질 (면·니트·데님 등). MATERIALS의 값. 모르면 없음. 노션 테이블 명세서 closet_items.material(선택)과 같은 칸
  rec: number // AI가 오늘의 코디에 넣어 준 횟수
  tags: string[] // 트렌드 키워드
  lastWorn: string | null // 마지막으로 입은 날짜(YYYY-MM-DD), null = 아직 안 입음
  added: number // 옷장에 넣은 순서. 클수록 최근 (예시 옷은 작은 수, 새로 등록한 옷은 Date.now()). '최근 넣은 순' 정렬에 씀
  img?: string // 옷 사진 주소. 없으면 사진 자리만 보임
  credit?: string // 예시 사진의 Unsplash 작가 이름 (크게 보기에 출처로 보여 줌)
  ex?: boolean // 추천에서 뺀 옷
  isNew?: boolean // 이번에 새로 등록한 옷 (옷장에 '새로 넣은 옷'으로 표시)
}

/** 코디: top 상의(속) → mid 덧입기 → jacket 재킷 → outer 코트·패딩, bottom 하의 */
export type Look = { top?: number | null; mid?: number | null; jacket?: number | null; outer?: number | null; bottom?: number | null }
/**
 * 추천 코디: 코디 + 추천 이력 정보 + 화면 문구. 서버의 추천 이력 테이블 outfit_recs 한 행(코디 하나)과 대응한다.
 * 코디에 든 옷(Look의 칸들)은 outfit_recs_items에 (request_id, closet_item_id)로 한 벌씩 저장된다.
 * - 한 코디에 같은 옷은 한 번만 들어간다 (두 칸 PK). 그래서 Look의 두 칸에 같은 옷 id를 넣지 않는다
 * - 같은 옷이 다른 추천 코디에 다시 들어가는 것은 된다 (예: seed.ts의 1번·4번 코디에 같은 코트(옷 10번)가 있음)
 * - 서버에는 옷이 어느 칸(상의·하의 등)인지는 없고 옷 id만 있다. 칸은 옷의 종류로 다시 정한다 (store.ts rowKey)
 * - 서버의 옷 id(closet_item_id)는 큰 숫자(bigint)라 문자열로 오고, 앱의 Item.id는 숫자라 바꾸는 방법은 아직 정하지 않았다 (API_CONVENTION 6장)
 * 이 값은 '추천한 결과'이지 사용자가 이 코디를 고르거나 입었다는 기록이 아니다 (고른·입은 기록은 Hist).
 * - recId: 추천 id (outfit_recs.request_id, UUID 문자열). 서버가 추천 요청 한 번에 하나 만든다
 * - style: 요청할 때 고른 스타일 (outfit_recs.style). 스타일을 고르지 않은 '추천'이면 null
 * - recAt: 추천한 시각 (outfit_recs.recommended_at, ISO 8601 문자열). 입은·고른 시각이 아니다
 * - ref: 이 코디가 따르는 트렌드 키워드(Trend.k), reason: 홈에 보여 줄 추천 이유 (둘 다 화면용, 테이블에는 없음)
 * 사용자(outfit_recs.user_id)는 로그인 세션으로 서버가 정하므로 프론트에는 두지 않는다
 * 저장 규칙(서버 추천 API가 지킴, API_CONVENTION '추천 이력'): 든 옷은 모두 그 사람의 확정·안 지운·추천 제외 아닌 옷이고,
 * 옷이 1벌 이상이며, 코디와 든 옷은 함께 저장된다. 그래서 서버가 준 추천 코디에는 늘 옷이 1벌 이상 있다
 */
export type Outfit = Look & { recId: string; style: string | null; recAt: string; ref: string; reason: string }
/** 저장한 코디: 코디 + id + at(저장한 날 글자, 예: '11월 26일') */
export type Saved = Look & { id: number; at: string }
/** 입은 기록: 입은 날짜(YYYY-MM-DD)와 옷 id 목록. visible:false는 예전 lastWorn 값에서 옮긴 기록으로 달력 표시를 보존한다. */
export type Hist = { date: string; ids: number[]; visible?: boolean }
/** 입을 계획: date(YYYY-MM-DD, store.ts의 dkey)에 입을 옷 id 목록 */
export type Plan = { date: string; ids: number[] }
/** 이번 달 유행: k(키워드, 옷의 tags와 비교), up(인기가 오르는지), why(이유 문구) */
export type Trend = { k: string; up: boolean; why: string }

/** 댓글: u(쓴 사람 아이디. 화면에는 rules.ts의 nameOf로 친구 닉네임을 보여 줌), t(내용), ago(언제, 글자), likes·liked(좋아요 수·내가 눌렀는지),
 *  me(내가 쓴 댓글), replies(답글), to(답글에서 '@이름'으로 부른 상대 아이디. 12/2: 답글에 다시 답글을 달면 같은 줄에 이어 쓰고 상대를 이걸로 표시) */
export type Comment = { u: string; t: string; ago: string; likes: number; liked: boolean; me?: boolean; replies: Comment[]; to?: string }
/** 커뮤니티 글 */
export type Post = {
  id: number
  user: string // 쓴 사람 아이디 (내 글은 내 프로필의 handle, stores/session.ts)
  img: string // 코디 사진 주소
  pos: string // 사진에서 보여 줄 위치 (CSS object-position, 예: '50% 35%')
  min: number // 올린 지 몇 분 됐는지. 커뮤니티 '최신' 정렬에 씀 (화면에는 ago 글자를 보여 줌)
  ago: string // 올린 때 글자 (예: '2시간 전', '방금')
  likes: number
  t: string // 피드에 보이는 제목 (26자까지)
  body: string // 본문 (설명)
  wear: [string, string, number | null, ('same' | 'like')?][] // 입은 옷마다 [이름, 색 코드, 내 옷장의 옷 id(없으면 null), 같은 옷 'same' / 비슷한 옷 'like']
  mine?: boolean // 내가 올린 글
  cmList?: Comment[] // 댓글 목록. 가짜 데이터 글은 store.ts의 withComments가 예시 댓글로 채우고, 새로 올린 글은 빈 목록으로 시작한다
  cmts: number // 서버가 아는 전체 댓글 수. cmList는 화면에 불러온 댓글만 담을 수 있다
  replyTo?: number | null // 지금 답글을 다는 댓글의 순서 (없으면 null)
}

/* ---------- 커뮤니티: 친구끼리 코디 골라 주기 (12/2, 아직 API가 없어 stores/mock.ts의 가짜 데이터로 동작) ---------- */

/** 친구. user(아이디, 커뮤니티 글의 Post.user와 같은 값), nick(화면에 보이는 이름), code(친구 찾기용 숫자 4자리. 닉네임은 겹칠 수 있어 '닉네임#코드'로 찾는다),
 *  shared(친구가 나에게 보여 주는 옷의 id. 예시 옷 사진 seed.ts의 photo(id)로 그린다), ootd(지금까지 올린 코디 수) */
export type Friend = { user: string; nick: string; code: string; shared: number[]; ootd: number }

/** 친구 요청. 받은 요청은 why(함께 아는 친구 수 등 한 줄 설명)를 보여 주고, 보낸 요청은 why를 비워 둔다 */
export type FriendReq = { user: string; nick: string; code: string; why: string }

/** 코디 부탁에 친구가 보낸 조합. ids(후보 옷 중 고른 옷 id, 종류마다 하나), say(한마디, 비울 수 있음), mine(내가 보낸 조합) */
/** 조합에 달린 댓글 한 줄 (12/3, 정책 #181: 한마디는 따로 된 메모가 아니라 그 조합의 일반 댓글. 여러 개, 100자, 좋아요·대댓글 없음).
 *  u: 쓴 사람 아이디, t: 내용, ago: 언제(글자) */
export type PropComment = { u: string; t: string; ago: string }
/** 친구가 보낸 조합. say는 예전 한마디(예시 데이터 호환용)로, 화면에서는 보낸 사람의 첫 댓글로 보여 준다.
 *  cmts가 있으면 그게 댓글 목록 전부다(say도 그 안의 첫 댓글로 옮겨져 있다). rules.ts의 propComments로 읽는다 */
export type Proposal = { user: string; ids: number[]; say: string; ago: string; mine?: boolean; cmts?: PropComment[] }

/** 코디 부탁: 후보 옷을 올려 두면 친구가 그 안에서 조합을 골라 준다.
 *  - user: 부탁한 사람 아이디. mine이면 내가 올린 부탁
 *  - to: 부탁받은 친구 아이디들. q: 묻는 말. sit: 상황(출근·하객 등). note: 한마디(비울 수 있음)
 *  - date: 입을 날(YYYY-MM-DD). 화면에는 '오늘'·'내일'·'12월 9일 화요일'로 보여 준다(rules.ts의 wearDayLabel).
 *    캘린더에 넣을 때 쓰려고 날짜로 둔다 (캘린더 연결은 커뮤니티 API와 진짜 옷장이 연결된 뒤)
 *  - cands: 후보 옷 id. 내 부탁은 내 옷(useMockStore의 items), 친구 부탁은 친구 옷(예시 옷 사진)
 *  - props: 받은 조합. 친구 부탁에서는 내가 보낸 조합(mine)도 여기에 들어간다
 *  - chosen: 내 부탁에서 입기로 정한 조합의 순서(props의 index). 아직 안 정했으면 null */
export type Ask = {
  id: number; user: string; mine?: boolean; to: string[]
  q: string; sit: string; date: string; note: string; ago: string
  /** 처음 올린 시각(밀리초). 입을 날이 없는 부탁의 마감(올린 뒤 120시간)을 세는 데 쓴다 (12/3, 정책 #181). 예시 부탁은 모두 입을 날이 있어 비어 있다 */
  at?: number
  /** 취소한 부탁이면 true (12/3, 정책: 취소는 기록을 지우지 않고 목록·직접 링크에서 숨긴다. 새 제안도 막는다) */
  canceled?: boolean
  cands: number[]; props: Proposal[]; chosen: number | null
}
