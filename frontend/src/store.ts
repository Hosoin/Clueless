// 앱 상태와 규칙을 한곳에 모음 (프로토타입의 전역 변수·함수를 그대로 옮김).
// 화면은 useApp()으로 상태를 읽고, 바꾼 뒤에는 emit()을 불러 다시 그린다.
import { useSyncExternalStore } from 'react'
import { CMTS, COLORS, ME, MY_CMTS, TRENDS, seedHistory, seedItems, seedOutfits, seedPosts, seedSaved } from './data/seed'
import type { Comment, Hist, Item, Look, Outfit, Plan, Post, Saved } from './data/types'
import { daysBetweenDateKeys, formatDateKey, todayDateKey } from './data/dates'

/** 예시 댓글 한 줄([작성자, 내용, 언제, 좋아요, 답글])을 Comment로 바꾼다 */
const toCmt = (x: (typeof CMTS)[number]): Comment => ({ u: x[0], t: x[1], ago: x[2], likes: x[3] || 0, liked: false, replies: (x[4] || []).map((r) => ({ u: r[0], t: r[1], ago: r[2], likes: r[3] || 0, liked: false, replies: [] })) })
/** 글을 만들 때 댓글 목록을 채운다 (내 글은 MY_CMTS, 남의 글은 CMTS 예시 댓글).
 *  전에는 글 화면을 그리는 도중에 채웠는데, 그리는 중에 상태를 바꾸지 않으려고 글을 만드는 곳으로 옮겼다 (코드 리뷰 23번).
 *  가짜 데이터(seed.ts)의 글에만 쓴다. 새로 올린 글은 WriteSheet.tsx에서 빈 댓글 목록으로 만든다 (코드 리뷰 11/27 7번).
 *  cmList가 이미 있으면 그대로 둔다. 결과: 같은 글 객체 */
export function withComments<T extends Post>(p: T): T {
  if (!p.cmList) p.cmList = (p.mine ? MY_CMTS : CMTS).map(toCmt)
  return p
}
const initialPosts = () => seedPosts().map(withComments)
const initialWearState = () => {
  const history = seedHistory(), items = seedItems()
  items.forEach((item) => {
    item.lastWorn = history.filter((record) => record.ids.includes(item.id)).map((record) => record.date).sort().at(-1) ?? null
  })
  return { history, items }
}
const bootWearState = initialWearState()

/* ---------- 상태 ---------- */
/** 처음 상태의 내 정보와 추천 취향. 앱을 켤 때와 로그아웃할 때(clearMe) 같은 값으로 시작하려고 함수로 둔다 */
const newMe = () => ({ ...ME, photo: null as string | null }) // photo: 프로필 사진 (없으면 닉네임 첫 글자)
const newPref = () => ({ mode: 'trend' as 'trend' | 'taste', styles: [] as string[] })
/** 처음 상태의 오늘 날씨. 지역을 모를 때와 로그아웃 뒤에 쓴다 (날씨 API 전까지의 가짜 값, 예전 고정 날씨와 같음).
 *  now: 지금 기온, low·high: 오늘 최저·최고 기온(°C), sky: 하늘 상태 */
const newWeather = () => ({ now: 9, low: 4, high: 12, sky: '맑음' })
/** 처음 상태의 팔로우·좋아요·저장한 글. 위와 같은 이유로 함수로 둔다 (로그아웃하면 clearMe가 이 값으로 되돌린다) */
const newFollowing = () => new Set(['mina.closet', 'hyun.wear'])
const newLiked = () => new Set<number>()
const newSavedPosts = () => new Set([4])
const newPlans = (): Plan[] => {
  const d = new Date(); d.setDate(d.getDate() + 2)
  return [{ date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, ids: [2, 7, 10] }]
}

/** 앱 전체 상태 (메모리에만 있어서 새로고침하면 seed.ts의 처음 상태로 돌아간다). 바꾼 뒤에는 emit()을 부른다 */
export const S = {
  items: bootWearState.items, // 내 옷장
  outfits: seedOutfits(), // 추천 코디 목록 (홈에서 차례로 돌림)
  saved: seedSaved(), // 저장한 코디
  history: bootWearState.history, // 입은 기록
  plans: newPlans(), // 예시: 모레 입을 코디
  posts: initialPosts(), // 커뮤니티 글
  me: newMe(), // 내 정보. photo: 프로필 사진 (없으면 닉네임 첫 글자)
  pref: newPref(), // 추천 방식(유행·취향)과 좋아하는 스타일
  loggedIn: false, // 로그인했는지 (Google은 서버 세션, 카카오·Apple은 가짜)
  onboarded: false, // 첫 설정을 마쳤는지
  region: null as null | { sido: string; sigungu: string }, // 내 지역 (위치로 불러온 시/도·시/군/구, api/region.ts·locate.tsx). 안 불러왔으면 null. 위도·경도는 두지 않는다. 나중에 BE로 보낼 값
  weather: newWeather(), // 오늘 날씨 (S.region 지역의 날씨, api/weather.ts). 지역을 모르면 처음 값. 위쪽 날씨 칸과 홈 겹쳐 입기 문구가 읽는다
  RECENT: 3, // 이 날수 안에 입은 옷은 추천에서 뺌
  defScope: '전체 공개', // 새 글의 기본 공개 범위 (설정)
  cmpOn: true, // 커뮤니티 글에 내 옷장 비교 표시
  followingSet: newFollowing(), // 팔로우하는 사람 아이디
  liked: newLiked(), // 좋아요를 누른 글 id
  savedPosts: newSavedPosts(), // 저장한 글 id
  // 홈
  oi: 0, // 지금 보여 주는 추천 코디 번호 (S.outfits의 순서)
  pick: { t: 1, m: null, j: null, o: 10, b: 6 } as Record<RowKey, number | null>, // 줄마다 고른 옷의 id
  on: { m: false, j: false, o: true } as Record<ExtraKey, boolean>, // 겹옷 줄(덧입기·재킷·코트)을 켰는지
  fresh: true, // '최근 입은 옷 빼고 추천'을 켰는지
  view: 'rows' as 'rows' | 'avatar', // 룩북(줄) 보기 / 아바타 보기
  chosenKey: null as string | null, // '오늘 코디로 정했어요'로 고른 코디의 comboKey
  spinning: false, // 추천 코디로 돌리는 중인지
  spinKeys: new Set<RowKey>(), // 아직 돌고 있는 줄
  // 화면별 보기 상태 (탭을 옮겨 다녀도 유지)
  kView: 'cal' as 'cal' | 'saved', // 캘린더: 달력 / 저장한 코디
  cView: 'items' as 'items' | 'ex', // 옷장: 내 옷 / 추천 제외
  cTab: '전체', // 옷장 종류 탭
  cColor: null as string | null, // 옷장 색 거르기 (null = 모든 색)
  cSort: 0, // 옷장 정렬 (Closet.tsx의 SORTS 순서)
  cmTab: '인기', // 커뮤니티 탭: 인기 / 최신 / 팔로잉
  chOnly: false, // 커뮤니티: 챌린지 참여 글만 보기
  myTab: 'posts' as 'posts' | 'saved', // MY: 내 게시물 / 저장한 글
  postFrom: 'community' as string, // 글 보기에서 돌아갈 화면
  loginBack: '/' as string, // 로그인 뒤 돌아갈 화면
  ob: null as null | { step: 'mode' | 'taste' | 'gender' | 'region' | 'nick'; mode: 'trend' | 'taste'; styles: string[]; nick: string }, // 첫 설정 진행 상태 (단계, 고른 값). 지역은 고르는 즉시 S.region에 넣으므로 여기에 두지 않는다
  // 새로 만드는 것의 id를 정할 때 1씩 늘리는 수 (예시 데이터의 id와 겹치지 않게 큰 수에서 시작)
  uid: 100, // 옷 등록 화면의 사진 칸
  sid: 9, // 저장한 코디
  pid: 200, // 커뮤니티 글
}

let version = 0 // emit()마다 1씩 늘어나는 값. useApp이 이 값으로 다시 그릴지 정한다
const subs = new Set<() => void>() // 다시 그려야 할 화면들 (useApp이 등록)
const moduleResetters = new Set<() => void>()
export const registerModuleReset = (reset: () => void) => { moduleResetters.add(reset); return () => moduleResetters.delete(reset) }

/** 하단 탭 주소 → 그 탭을 다시 누를 때 부를 되돌리기 함수들. 화면 모듈 변수(캘린더의 보던 달 등)나
 *  화면 안의 상태(옷장의 선택 모드 등)처럼 S 밖에 있어서 resetTab이 직접 못 바꾸는 것을 화면이 여기에 등록한다.
 *  돌려주는 함수를 부르면 등록이 풀린다 (컴포넌트가 사라질 때 useEffect 정리 함수로 부른다) */
const tabResetters = new Map<string, Set<() => void>>()
export function registerTabReset(tab: string, reset: () => void) {
  const set = tabResetters.get(tab) ?? new Set<() => void>()
  set.add(reset); tabResetters.set(tab, set)
  return () => { set.delete(reset) }
}
/** 상태 변경 후 ID 기반 홈 선택을 정리하고 구독 중인 화면을 다시 그린다. */
export const emit = () => { reconcileHomeSelection(); version++; subs.forEach((f) => f()) }
/** 화면을 subs에 등록하고, 화면이 사라질 때 빼는 함수를 돌려준다 (useSyncExternalStore 규칙) */
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
/** 상태가 바뀌면 다시 그려지게 함 */
export const useApp = () => { useSyncExternalStore(subscribe, () => version); return S }

/* ---------- 공통 ---------- */
/** id로 옷 찾기. 없거나(지운 옷) id가 비어 있으면 undefined */
export const byId = (id?: number | null) => (id ? S.items.find((i) => i.id === id) : undefined)
/** 빈 값(null·undefined)을 걸러 내면서 타입도 좁힌다. `.filter(present)`로 쓰면 `as Item[]` 단언 없이 Item[]이 된다 (코드 리뷰 32번) */
export const present = <T>(x: T | null | undefined): x is T => x != null
/** 옷 색 코드: 사진에서 뽑은 색 → 색 이름의 기본 색 → 회색 순서 */
export const hexOf = (it: Item) => it.hex || COLORS[it.color] || '#CCCCCC'
/** 오늘을 포함해 S.RECENT일 안에 입은 옷인지 (안내 문구용. 추천에서 빼는 기준은 오늘을 뺀 isPast) */
export const daysSince = (date: string | null | undefined) => date ? daysBetweenDateKeys(date, todayDateKey()) : null
export const isRecent = (it?: Item | null) => { const n = it ? daysSince(it.lastWorn) : null; return n !== null && n >= 0 && n <= S.RECENT }
/* 조사 고르기: 앞 말의 마지막 글자 받침을 보고 고른다. 조사가 필요한 문구는 모두 여기 함수를 쓴다 (코드 리뷰 24번).
   한글이 아닌 글자(영어 아이디, 숫자 등)로 끝나면 받침이 없는 것으로 보고 '는/가/를/로'를 붙인다. */
/** 마지막 글자의 받침 번호. 0 = 받침 없음, 8 = ㄹ. 한글(가~힣)이 아니면 0 */
const jongOf = (w: string) => {
  const code = w.charCodeAt(w.length - 1) - 0xac00
  return code >= 0 && code <= 11171 ? code % 28 : 0
}
/** '은/는' */
export const eun = (w: string) => (jongOf(w) ? '은' : '는')
/** '이/가' */
export const iga = (w: string) => (jongOf(w) ? '이' : '가')
/** '을/를' */
export const eulreul = (w: string) => (jongOf(w) ? '을' : '를')
/** '으로/로'. ㄹ 받침도 '로'다 (예: 니트로, 데님으로, 팔로워만으로, 원피스 한 벌로) */
export const euro = (w: string) => { const j = jongOf(w); return j === 0 || j === 8 ? '로' : '으로' }
/** 마지막으로 입은 때 글자 (오늘 / 어제 / 11월 20일에) */
const when = (it: Item) => { const n = daysSince(it.lastWorn); return n === 0 ? '오늘' : n === 1 ? '어제' : `${formatDateKey(it.lastWorn!)}에` }
/** 최근 입은 옷 안내 문구 (예: '블랙 니트는 어제 입었어요') */
export const wornNote = (it: Item) => `${it.name}${eun(it.name)} ${when(it)} 입었어요`
/** 옷 카드에 보이는 마지막으로 입은 날 (아직 안 입음 / 오늘 입음 / 어제 입음 / 11월 20일 입음) */
export const worn = (it: Item) => { const n = daysSince(it.lastWorn); return it.lastWorn === null ? '아직 안 입음' : n === 0 ? '오늘 입음' : n === 1 ? '어제 입음' : `${formatDateKey(it.lastWorn)} 입음` }
export const dayLabel = (date: string) => { const n = daysSince(date); return n === 0 ? '오늘' : n === 1 ? '어제' : formatDateKey(date) }
/** 요즘 인기가 오르는 트렌드 키워드를 가진 옷인지 */
const trendOf = (it?: Item | null) => !!it && it.tags.some((t) => TRENDS.find((x) => x.k === t && x.up))
/** 오래 안 입은 옷: 90일 넘게 안 입었거나 한 번도 안 입음 */
const forgotten = (it?: Item | null) => { const n = it ? daysSince(it.lastWorn) : null; return !!it && (n === null || n >= 90) }
/** 정렬용 '며칠 전에 입었는지'. 안 입은 옷은 가장 오래된 것으로 친다 */
export const wornKey = (it: Item) => daysSince(it.lastWorn) ?? 99999

/** 코디가 어울리는지 한 줄 판단. 유행하는 옷이 하나라도 있으면 hit. 결과: { hit, t(문구) } */
export function matchText(list: (Item | null | undefined)[]) {
  const l = list.filter(present)
  const hit = l.some(trendOf)
  return { hit, t: hit ? '요즘 유행과 잘 어울려요' : '무난하게 입기 좋은 조합이에요' }
}

/* ---------- 겹쳐 입기: t 상의(속) → m 덧입기 → j 재킷 → o 코트·패딩, b 하의 ---------- */
/** 홈의 줄 이름 */
export type RowKey = 't' | 'm' | 'j' | 'o' | 'b'
/** 켜고 끌 수 있는 겹옷 줄 (덧입기·재킷·코트) */
export type ExtraKey = 'm' | 'j' | 'o'
export const K: RowKey[] = ['t', 'm', 'j', 'o', 'b'] // 모든 줄 (위에서 아래 순서)
export const EXTRA: ExtraKey[] = ['m', 'j', 'o'] // 겹옷 줄
/** 겹옷 줄인지. true면 k를 ExtraKey로 좁혀 S.on[k]에 바로 쓸 수 있다 (`(EXTRA as RowKey[]).includes(k)`와 `k as ExtraKey` 대신, 코드 리뷰 32번) */
export const isExtra = (k: RowKey): k is ExtraKey => EXTRA.some((x) => x === k)
export const NAME: Record<RowKey, string> = { t: '상의', m: '덧입기', j: '아우터', o: '아우터', b: '하의' } // 재킷·코트는 화면에서 모두 '아우터'
/** 코트 줄(o)에 둘 아우터인지. 세부 종류(sub)가 있으면 그걸로(코트·패딩), 없으면(예시 옷) 이름에 코트·패딩이 있는지로 본다.
 *  이름으로만 보면 '코트 같은 재킷'처럼 이름이 애매한 옷이 잘못 들어갈 수 있어서 sub를 먼저 본다 (코드 리뷰 35번) */
const isCoat = (it: Item) => (it.sub ? it.sub === '코트' || it.sub === '패딩' : /코트|패딩/.test(it.name))
/** 옷이 들어갈 줄. 아우터는 코트·패딩이면 코트 줄(o), 아니면(재킷·점퍼) 재킷 줄(j). 원피스는 상의 줄(t) */
export const rowKey = (it: Item): RowKey => (it.cat === '하의' ? 'b' : it.cat === '덧입기' ? 'm' : it.cat === '아우터' ? (isCoat(it) ? 'o' : 'j') : 't')
/** 겹쳐 입기 겹 수를 정하는 기온(°C) = 지금 기온 (S.weather.now). 위쪽 날씨(Layout.tsx)와 같은 값을 읽는다 (코드 리뷰 35번) */
export const temp = () => S.weather.now
export const layersFor = (t: number) => (t >= 15 ? 1 : t >= 5 ? 2 : 3) // 기온별로 상의 위에 겹쳐 입기 좋은 겹 수

/** 코디의 옷 id를 줄 순서(상의·덧입기·재킷·코트·하의)로. 빈 칸은 null·undefined 그대로 */
export const lookIds = (o: Look) => [o.top, o.mid, o.jacket, o.outer, o.bottom]
/** 코디의 옷들 (지운 옷은 null) */
const parts = (o: Look) => lookIds(o).map((id) => byId(id) || null)
// 오늘 고른 옷(0일)은 빼지 않고, 어제부터 RECENT일 안에 입은 옷만 뺌
export const isPast = (it?: Item | null) => { const n = it ? daysSince(it.lastWorn) : null; return n !== null && n >= 1 && n <= S.RECENT }
/** 코디 안의 최근 입은 옷 (isPast) */
const recentIn = (o: Look) => parts(o).filter(isPast)
/** from번째부터 차례로 보며 최근 입은 옷이 없는 첫 추천 코디의 번호. 모두 있으면 from 그대로 */
export function firstFresh(from: number) {
  const n = S.outfits.length
  for (let k = 0; k < n; k++) { const i = (from + k) % n; if (!recentIn(S.outfits[i]).length) return i }
  return from % n
}
/** 줄 k에 놓일 옷들: 그 줄의 옷 중 추천에서 뺀 옷과(거르기를 켰으면) 최근 입은 옷을 뺀 것 */
export const pool = (k: RowKey) => S.items.filter((i) => rowKey(i) === k && !i.ex && !(S.fresh && isPast(i)))
/** 모든 줄의 옷 목록 { t, m, j, o, b } */
export const lists = () => Object.fromEntries(K.map((k) => [k, pool(k)])) as Record<RowKey, Item[]>
/** 홈 줄에 지금 놓인 옷들. 꺼진 겹옷 줄은 null. dress면 원피스라 하의(b)가 null */
export type Combo = Record<RowKey, Item | null> & { dress: boolean }
/** 지금 홈 줄에 놓인 코디 (선택 ID와 S.on 기준) */
export function current(): Combo {
  const L = lists(), selected = (k: RowKey) => L[k].find((it) => it.id === S.pick[k]) || null
  const t = selected('t'), dress = !!t && t.cat === '원피스'
  const c = { t, dress, b: dress ? null : selected('b'), m: null, j: null, o: null } as Combo
  EXTRA.forEach((k) => (c[k] = S.on[k] ? selected(k) : null))
  return c
}
/** 코디를 비교하려고 만드는 글자 (줄 순서대로 옷 id, 빈 칸은 0. 예: '1-0-0-10-6') */
export const comboKey = (c: Combo) => K.map((k) => (c[k] ? c[k]!.id : 0)).join('-')
/** 저장한 코디를 비교하려고 만드는 글자 (comboKey와 같은 모양) */
const outfitKey = (o: Look) => lookIds(o).map((x) => x || 0).join('-')
/** 코디에서 실제로 입는 옷만 (빈 칸 뺌) */
export const wearList = (c: Combo) => K.map((k) => c[k]).filter(present)
/** 옷 목록 순서가 바뀌어도 선택 ID를 유지하고, 목록에서 사라진 선택만 안전하게 보정한다. */
export function reconcilePicks() {
  const L = lists()
  for (const k of K) if (!L[k].some((it) => it.id === S.pick[k])) S.pick[k] = L[k][0]?.id ?? null
}

/**
 * i번째 추천 코디로 홈의 줄(S.pick, S.on)을 맞춘다.
 * 겹옷 줄(덧입기·재킷·코트)은 코디의 옷이 그 줄에 실제로 있을 때만 켠다.
 * 추천에서 뺀 옷은 줄에서 빠지므로, 그 옷을 가리키는 겹을 그대로 켜면 "옷이 없어요"만 뜬 하얀 칸이 생겨서
 * (예: 덧입기가 한 벌뿐인데 그 옷을 뺀 경우). 뺀 옷이 든 코디를 어떻게 다시 짤지는 추천 서버(ML)가 정할 일이라
 * 여기서는 화면에 빈 칸만 생기지 않게 한다.
 * 상의·하의도 추천에서 빠져 줄에 없을 수 있다. 예전에는 이때 줄의 0번째 옷을 골라 코디와 상관없는 옷이 들어갔다
 * (Math.max(0, -1)). 지금은 나머지 옷을 먼저 맞춘 뒤, 그 줄에서 나머지 옷과 가장 잘 어울리는 옷(ranked)으로 대신한다.
 */
export function applyOutfit(i: number) {
  S.oi = i; const o: Outfit = S.outfits[i]
  if (S.fresh && recentIn(o).length) S.fresh = false // 추천 코디에 최근 입은 옷이 있으면 그대로 보여 줌
  const L = lists()
  const inRow = (k: ExtraKey, id?: number | null) => !!id && L[k].some((x) => x.id === id)
  S.on.m = inRow('m', o.mid); S.on.j = inRow('j', o.jacket); S.on.o = inRow('o', o.outer)
  const ids: Record<RowKey, number | null | undefined> = { t: o.top, m: o.mid, j: o.jacket, o: o.outer, b: o.bottom }
  const missing: RowKey[] = [] // 코디에 있지만 줄에서 못 찾은 상의·하의
  K.forEach((k) => {
    const id = ids[k]; if (!id) return
    const at = L[k].findIndex((x) => x.id === id)
    if (at >= 0) S.pick[k] = L[k][at].id
    else if ((k === 't' || k === 'b') && L[k].length) missing.push(k) // 겹옷은 위에서 줄을 껐으니 따로 고를 필요 없음
  })
  // 못 찾은 칸은 나머지 옷과 가장 잘 어울리는 옷으로. 하의가 있는 코디의 상의 자리에 원피스가 오면 하의가 사라지므로 원피스는 건너뜀
  missing.forEach((k) => {
    const best = ranked(k).find((x) => k !== 't' || x.cat !== '원피스' || !o.bottom)
    if (best) S.pick[k] = best.id
  })
  appliedKey = comboKey(current())
}
/**
 * 마지막으로 맞춘 추천 코디가 화면 줄에 실제로 놓인 모양(comboKey).
 * 홈은 "지금 줄이 추천 코디 그대로인지"를 보고 버튼을 '다음 추천 코디'로 바꾸는데,
 * 추천 코디 원본(outfitKey)과 비교하면 뺀 옷이 든 코디는 줄 모양이 원본과 달라 영영 '같지 않음'이 된다.
 * 그러면 버튼이 계속 '추천 코디로 맞추기'로 남아 같은 코디만 반복해서 맞췄다. 그래서 실제로 놓인 모양을 기억해 비교한다.
 * 화면 그리기 상태가 아니라 비교용 값이라 S에 넣지 않고 모듈 안에만 둔다.
 */
let appliedKey = '1-0-0-10-6'
/** 지금 홈 줄(c)이 마지막으로 맞춘 추천 코디 그대로인지 */
export const showsOutfit = (c: Combo) => comboKey(c) === appliedKey
/**
 * 옷을 추천에서 빼거나 되돌린 직후 홈의 줄을 정리한다.
 * 켜져 있던 겹옷 줄에 남은 옷이 없으면 끄고(하얀 '옷이 없어요' 칸 방지), 줄마다 고른 위치가 줄 길이를 넘지 않게 맞춘다.
 * 지금 고른 다른 옷은 그대로 둔다.
 */
export function reconcileHomeSelection() {
  const L = lists()
  EXTRA.forEach((k) => { if (S.on[k] && !L[k].length) S.on[k] = false })
  reconcilePicks()
}
/**
 * 로그아웃한 뒤 앱에 남은 내 정보를 처음 상태로 비운다 (docs/API_CONVENTION.md 4장).
 * 비우지 않으면 다음 사람이 로그인 화면을 거쳐 들어와도 앞 사람의 닉네임·프로필 사진·첫 설정 결과가 그대로 보인다.
 * 첫 설정 여부(onboarded)도 풀어서, 다시 로그인하면 첫 설정부터 한다. 서버 세션과 CSRF 토큰은 api/auth.ts의 logout이 정리한다.
 * 팔로우·좋아요·저장한 글과 댓글의 '내가 눌렀는지(liked)'·'내가 썼는지(me)' 표시도 비운다. 전에는 남아 있어서
 * 다음 사람에게 앞 사람이 누른 하트가 켜져 있고, 앞 사람이 쓴 댓글에 '삭제' 버튼이 보였다 (코드 리뷰 11/27 3번).
 * 글과 댓글의 좋아요 수(likes)와 앞 사람이 쓴 댓글 자체는 그대로 둔다. 서버가 있으면 다른 사람에게도 남는 값이라서다
 */
export function clearMe() {
  S.items.forEach((it) => { if (it.img?.startsWith('blob:')) URL.revokeObjectURL(it.img) })
  const freshWear = initialWearState()
  S.items = freshWear.items; S.outfits = seedOutfits(); S.saved = seedSaved(); S.history = freshWear.history; S.plans = newPlans()
  S.me = newMe(); S.pref = newPref()
  S.loggedIn = false; S.onboarded = false; S.ob = null; S.loginBack = '/'
  S.region = null; S.weather = newWeather() // 다음 사람에게 앞 사람의 지역과 그 날씨가 남지 않게
  S.RECENT = 3; S.defScope = '전체 공개'; S.cmpOn = true
  S.followingSet = newFollowing(); S.liked = newLiked(); S.savedPosts = newSavedPosts()
  S.posts = initialPosts()
  S.oi = 0; S.pick = { t: 1, m: null, j: null, o: 10, b: 6 }; S.on = { m: false, j: false, o: true }
  S.fresh = true; S.view = 'rows'; S.chosenKey = null; S.spinning = false; S.spinKeys.clear()
  S.kView = 'cal'; S.cView = 'items'; S.cTab = '전체'; S.cColor = null; S.cSort = 0
  S.cmTab = '인기'; S.chOnly = false; S.myTab = 'posts'; S.postFrom = 'community'
  S.uid = 100; S.sid = 9; S.pid = 200
  appliedKey = '1-0-0-10-6'
  // 댓글과 답글을 모두 돌며 내 표시를 푼다 (답글도 Comment라 같은 함수로 내려간다)
  const unmark = (c: Comment) => { c.liked = false; c.me = false; c.replies.forEach(unmark) }
  S.posts.forEach((p) => p.cmList?.forEach(unmark))
  moduleResetters.forEach((reset) => reset())
  emit()
}

/** State actions are kept explicit so they can become API mutations later. */
export function toggleLike(id: number) {
  const post = S.posts.find((p) => p.id === id); if (!post) return false
  const liked = S.liked.has(id)
  if (liked) { S.liked.delete(id); post.likes = Math.max(0, post.likes - 1) }
  else { S.liked.add(id); post.likes++ }
  emit(); return !liked
}
export function toggleFollow(user: string) {
  const following = S.followingSet.has(user)
  if (following) S.followingSet.delete(user); else S.followingSet.add(user)
  emit(); return !following
}
export function toggleSavedPost(id: number) {
  const saved = S.savedPosts.has(id)
  if (saved) S.savedPosts.delete(id); else S.savedPosts.add(id)
  emit(); return !saved
}
export function createPost(post: Omit<Post, 'id'>) {
  const created = { ...post, id: ++S.pid }
  S.posts.unshift(created); emit(); return created
}
export function updatePost(id: number, updates: Partial<Pick<Post, 'body' | 't' | 'scope' | 'ch'>>) {
  const post = S.posts.find((item) => item.id === id)
  if (!post) return false
  Object.assign(post, updates); emit(); return true
}
export function addItems(items: Item[]) {
  S.items.unshift(...items); emit()
}
export function setReplyTo(postId: number, index: number | null) {
  const post = S.posts.find((item) => item.id === postId)
  if (post) { post.replyTo = index; emit() }
}
export function setPostContext(from: string, postId: number) {
  S.postFrom = from
  const post = S.posts.find((item) => item.id === postId); if (post) post.replyTo = null
  emit()
}
export function setPostOrigin(from: string) { S.postFrom = from; emit() }
export function setLoginBack(path: string) { S.loginBack = path; emit() }
export function updateMyProfile(profile: { nick: string; handle: string; bio: string; photo: string | null }) {
  Object.assign(S.me, profile)
  S.posts.filter((post) => post.mine).forEach((post) => { post.user = profile.handle })
  emit()
}
export function setMyTab(tab: typeof S.myTab) { S.myTab = tab; emit() }
export function setCalendarView(view: typeof S.kView) { S.kView = view; emit() }
export function setCommunityTab(tab: string) { S.cmTab = tab; emit() }
export function toggleChallenge() { S.chOnly = !S.chOnly; emit() }
export function setClosetView(view: typeof S.cView) { S.cView = view; emit() }
export function setClosetTab(tab: string) { S.cTab = tab; emit() }
export function setClosetSort(sort: number) { S.cSort = sort; emit() }
export function setClosetColor(color: string | null) { S.cColor = color; emit() }
export function resetClosetFilters() { S.cView = 'items'; S.cSort = 0; S.cTab = '전체'; S.cColor = null; emit() }
export function setRecentDays(days: number) { changeSelection(() => { S.RECENT = days }) }
export function setDefaultScope(scope: string) { S.defScope = scope; emit() }
export function setClosetComparison(enabled: boolean) { S.cmpOn = enabled; emit() }
export function setPreferenceMode(mode: 'taste' | 'trend') { S.pref.mode = mode; emit() }
export function setPreferenceStyles(styles: string[]) { S.pref.styles = [...styles]; emit() }
/** 내 지역을 넣는다 (locate.tsx의 applyRegion이 부름). null이면 지운다. 날씨는 setWeather로 따로 넣는다 */
export function setRegion(region: { sido: string; sigungu: string } | null) { S.region = region && { ...region }; emit() }
/** 오늘 날씨를 넣는다 (locate.tsx가 지역 날씨를 받으면 부름) */
export function setWeather(weather: { now: number; low: number; high: number; sky: string }) { S.weather = { ...weather }; emit() }
export function beginLoginSetup() {
  S.loggedIn = true
  if (!S.onboarded) S.ob = { step: 'mode', mode: S.pref.mode, styles: [...S.pref.styles], nick: S.me.nick }
  emit(); return !S.onboarded
}
/** 서버(Google) 로그인 결과를 앱 상태에 넣는다 (Layout.tsx가 /api/auth/me를 받은 뒤 부름).
 *  nick: 화면에 쓸 닉네임, styles: 서버에 저장된 좋아하는 스타일(/me의 preferredStyles).
 *  스타일이 비어 있으면 첫 설정을 아직 마치지 않은 계정이라 첫 설정 진행 정보(S.ob)를 만든다. 화면 이동은 Layout.tsx가 한다.
 *  스타일이 있으면 첫 설정을 마친 것으로 보고, 서버 값을 S.pref.styles에 넣어 추천·설정 화면이 같은 값을 쓰게 한다 */
export function acceptServerSession(nick: string, styles: string[]) {
  S.loggedIn = true; S.me.nick = nick
  if (styles.length) { S.pref.styles = [...styles]; S.onboarded = true; S.ob = null }
  else if (!S.ob) { S.onboarded = false; S.ob = { step: 'mode', mode: S.pref.mode, styles: [], nick } }
  emit()
}
export function finishOnboarding(nick: string, mode: 'taste' | 'trend', styles: string[]) {
  S.me.nick = nick; S.pref.mode = mode
  // 첫 설정에서 추천 방식 단계를 숨긴 뒤(11/27)로는 방식이 기본값(유행대로)이어도 스타일을 고르므로, 고른 스타일이 있으면 늘 저장한다
  if (styles.length) S.pref.styles = [...styles]
  S.onboarded = true; S.ob = null; emit()
}
export function updateOnboarding(patch: Partial<NonNullable<typeof S.ob>>) {
  if (S.ob) { Object.assign(S.ob, patch); emit() }
}
export function addComment(postId: number, replyIndex: number | undefined, comment: Comment) {
  const post = S.posts.find((item) => item.id === postId); if (!post) return false
  const list = post.cmList ?? (post.cmList = [])
  if (replyIndex === undefined) list.push(comment)
  else if (list[replyIndex]) list[replyIndex].replies.push(comment)
  else return false
  post.replyTo = null
  post.cmts++ // cmts is the server's total count; cmList may be a loaded subset
  emit(); return true
}
export function deleteComment(postId: number, index: number, replyIndex?: number) {
  const post = S.posts.find((item) => item.id === postId), list = post?.cmList
  if (!post || !list?.[index]) return false
  if (replyIndex === undefined) {
    post.cmts = Math.max(0, post.cmts - 1 - list[index].replies.length)
    list.splice(index, 1)
    if (post.replyTo === index) post.replyTo = null
    else if (post.replyTo != null && post.replyTo > index) post.replyTo--
  } else {
    if (!list[index].replies[replyIndex]) return false
    list[index].replies.splice(replyIndex, 1); post.cmts = Math.max(0, post.cmts - 1)
  }
  emit(); return true
}
export function toggleCommentLike(postId: number, index: number, replyIndex?: number) {
  const comment = S.posts.find((item) => item.id === postId)?.cmList?.[index]
  const target = replyIndex === undefined ? comment : comment?.replies[replyIndex]
  if (!target) return false
  target.liked = !target.liked; target.likes = Math.max(0, target.likes + (target.liked ? 1 : -1))
  emit(); return target.liked
}
/** 커뮤니티 따라 입기 등: 지정한 옷으로 줄을 맞춤. 줄에 없는 옷(추천에서 뺀 옷)은 건너뜀 */
export function setCombo(ids: number[]) {
  S.fresh = false
  EXTRA.forEach((k) => (S.on[k] = false))
  const L = lists()
  ids.forEach((id) => {
    const it = byId(id); if (!it) return
    const k = rowKey(it)
    if (!L[k].some((x) => x.id === id)) return // 추천에서 뺀 옷은 줄에 없다. 그 겹옷 줄을 켜면 하얀 '옷이 없어요' 칸만 생기므로 건너뜀
    S.pick[k] = id
    if (isExtra(k)) S.on[k] = true
  })
}
/**
 * 홈 선택은 옷 ID라 목록 순서 변경과 무관하다. 작업 뒤 사라진 선택 ID와 빈 겹옷 줄만 정리한다.
 */
export function changeSelection(fn: () => void) {
  fn()
  reconcileHomeSelection()
  emit()
}
export function selectItem(k: RowKey, id: number) {
  if (!lists()[k].some((item) => item.id === id)) return
  S.pick[k] = id
  if (isExtra(k)) S.on[k] = true
  emit()
}
export function enableExtra(k: ExtraKey, enabled: boolean) {
  changeSelection(() => { S.on[k] = enabled })
}
export function setFresh(enabled: boolean) { changeSelection(() => { S.fresh = enabled }) }
export function setHomeView(view: typeof S.view) { S.view = view; emit() }

/**
 * 하단 탭을 누르면 그 탭의 기본 화면으로 되돌린다 (Layout.tsx의 하단 탭 버튼, 12/1).
 * 새로고침이 아니라 그 탭의 '보기 상태'만 처음 값으로 돌린다. 옷·코디·기록 같은 데이터와
 * 홈에서 맞춰 둔 코디(S.pick)는 그대로 둔다.
 * - 캘린더: 달력 보기 (보던 달·고른 날은 Calendar.tsx가 등록한 함수가 이번 달·오늘로)
 * - 옷장: 내 옷, 종류 전체, 모든 색, 최근 넣은 순 (선택 모드·정렬 목록은 Closet.tsx가 등록한 함수가 닫음)
 * - 홈: 코디 추천 화면(아바타 보기 끝냄)
 * - 커뮤니티: 인기 탭, 챌린지 글만 보기 끔
 * - MY: 내 게시물 탭
 */
export function resetTab(tab: string) {
  if (tab === '/calendar') S.kView = 'cal'
  else if (tab === '/closet') { S.cView = 'items'; S.cTab = '전체'; S.cColor = null; S.cSort = 0 }
  else if (tab === '/') S.view = 'rows'
  else if (tab === '/community') { S.cmTab = '인기'; S.chOnly = false }
  else if (tab === '/my') S.myTab = 'posts'
  tabResetters.get(tab)?.forEach((reset) => reset())
  emit()
}
export function restoreHomeSelection(picks: Record<RowKey, number | null>, on: Record<ExtraKey, boolean>) {
  S.pick = { ...picks }; S.on = { ...on }
}
export function beginHomeSpin(on: Record<ExtraKey, boolean>) {
  S.on = { ...on }; S.spinning = true; S.spinKeys.clear(); emit()
}
export function frameHomeSpin(picks: Record<RowKey, number | null>, active: RowKey[]) {
  S.pick = { ...picks }; S.spinKeys = new Set(active); emit()
}
export function finishHomeSpin(picks: Record<RowKey, number | null>, on: Record<ExtraKey, boolean>) {
  S.pick = { ...picks }; S.on = { ...on }; S.spinning = false; S.spinKeys.clear(); emit()
}

/* 지금 고른 다른 옷과 얼마나 어울리는지: 색, 유행, 오래 안 입은 옷, 최근 입은 옷 */
/** 무채색·기본색. 이 색이 아닌 옷끼리 겹치면 덜 어울린다고 본다 */
const NEUTRAL = ['화이트', '아이보리', '베이지', '블랙', '차콜', '그레이', '네이비', '데님', '카멜', '브라운']
/** 줄 k에 옷 it을 놓았을 때 나머지 옷(c)과의 점수와 이유. 결과: { sc(클수록 잘 어울림), why(옷 목록에 보일 짧은 이유) } */
export function fit(it: Item, k: RowKey, c: Combo) {
  const others = K.filter((x) => x !== k).map((x) => c[x]).filter(present)
  let sc = 0, why = ''
  const bright = (x: Item) => !NEUTRAL.includes(x.color)
  if (bright(it) && others.some(bright)) sc -= 2; else if (!bright(it)) sc += 1
  if (trendOf(it)) { sc += 2; why = why || '요즘 유행' }
  if (forgotten(it)) { sc += 1; why = why || '오래 안 입은 옷' }
  if (isPast(it)) { sc -= 3; why = `${dayLabel(it.lastWorn!)} 입었어요` }
  if (!why) why = sc >= 2 ? '잘 어울려요' : ''
  return { sc, why }
}
/** 줄 k의 옷을 잘 어울리는 순서로 (같은 점수면 옷장 순서) */
export function ranked(k: RowKey) {
  const L = lists(), c = current()
  return L[k].map((it, i) => ({ it, i, f: fit(it, k, c) })).sort((a, b) => b.f.sc - a.f.sc || a.i - b.i).map((x) => x.it)
}
/** 화살표·밀기: 잘 어울리는 옷부터, 끝에서 처음으로 돌아감 */
export function stepFit(k: RowKey, d: number) {
  const r = ranked(k), cur = byId(S.pick[k]), n = r.length; if (n < 2) return
  if (!cur) { S.pick[k] = r[0].id; emit(); return }
  const i = r.indexOf(cur)
  S.pick[k] = r[(i < 0 ? (d > 0 ? 0 : n - 1) : (i + d + n) % n)].id
  emit()
}

/* ---------- 입기·기록 ---------- */
/** 오늘 입은 기록을 이 옷들로 남긴다. 오늘 기록이 이미 있으면 바꾼다 (하루에 하나) */
function logWear(ps: (Item | null | undefined)[]) {
  const ids = ps.filter(present).map((x) => x.id)
  const today = todayDateKey(), records = S.history.filter((h) => h.date === today), record = records.find((h) => h.visible !== false) ?? records[0]
  records.filter((h) => h !== record).forEach((h) => S.history.splice(S.history.indexOf(h), 1))
  if (ids.length) {
    if (record) { record.ids = ids; record.visible = true }
    else S.history.unshift({ date: today, ids, visible: true })
  } else if (record) S.history.splice(S.history.indexOf(record), 1)
}
/**
 * '이 코디로 입을래요': 옷마다 마지막으로 입은 날을 오늘로 하고 입은 기록에 남긴다.
 * 기록을 바꾸면 마지막 착용일은 모든 착용 기록에서 다시 계산한다.
 * 오늘 이미 다른 코디를 입었다면 그 기록은 덮어쓰인다. 그래서 새 코디에서 빠진 옷은
 * '마지막으로 입은 날'을 다시 계산해 원래대로 돌린다 (안 하면 계속 '오늘 입음'으로 남음).
 * 홈의 '오늘 코디로 정했어요' 표시(S.chosenKey)도 푼다. 오늘 코디가 바뀌었으니 예전 표시는 맞지 않다.
 * 홈에서 부를 때는 이 함수 뒤에 chosenKey를 새 코디로 다시 정한다 (Home.tsx chooseToday)
 */
export function wearToday(ps: Item[]) {
  const today = todayDateKey(), before = [...(S.history.find((h) => h.date === today)?.ids ?? [])] // 덮어쓰기 전 오늘 입은 옷
  logWear(ps)
  ;[...new Set([...before, ...ps.map((it) => it.id)])].forEach(recalcWorn)
  S.chosenKey = null
}
export function wearComboToday(ps: Item[], key: string) { wearToday(ps); S.chosenKey = key; emit() }
/** 입은 기록을 고치면 옷마다 마지막으로 입은 날을 다시 계산 */
export function recalcWorn(id: number) {
  const it = byId(id); if (!it) return
  const hs = S.history.filter((h) => h.ids.includes(id))
  it.lastWorn = hs.map((h) => h.date).sort().at(-1) ?? null
}
/**
 * 이 옷들(ps)이 오늘 입은 코디와 같은지. 오늘 입은 기록(S.history의 ago 0)과 옷이 똑같으면 true.
 * '오늘 코디로 정했어요' 표시를 화면 안 상태(useState)에 두면 탭을 옮길 때 풀리고, 다른 코디로 바꿔도 남아서
 * 기록을 보고 그때그때 판단한다 (캘린더 저장한 코디, 홈 트렌드 코디)
 */
export function isWornToday(ps: Item[]) {
  const today = S.history.find((h) => h.date === todayDateKey())
  return !!today && ps.length > 0 && today.ids.length === ps.length && ps.every((it) => today.ids.includes(it.id))
}
/** 이미 저장한 코디인지. '저장했어요' 표시와 saveLook의 중복 확인이 같이 쓴다 */
export const isSavedLook = (look: Look) => S.saved.some((q) => outfitKey(q) === outfitKey(look))
/** 코디를 저장한다. 같은 코디가 이미 있으면 저장하지 않는다. 결과: 이미 있었으면 true */
export function saveLook(next: Look) {
  const dup = isSavedLook(next)
  if (!dup) { const n = new Date(); S.saved.unshift({ id: ++S.sid, ...next, at: `${n.getMonth() + 1}월 ${n.getDate()}일` } as Saved) }
  return dup
}

/**
 * 옷 삭제: 추천 코디·저장한 코디·입은 기록·입을 계획에서도 함께 빠짐.
 * 홈 선택은 ID 기반이며 삭제 후 빠진 선택만 reconcilePicks가 정리한다.
 */
export function deleteItem(it: Item) {
  changeSelection(() => removeItem(it))
}
export function setExcluded(it: Item, on: boolean) { changeSelection(() => { it.ex = on }) }
/** 옷 메모 바꾸기. 메모는 비워도 되므로 공백뿐이면 메모를 지운다(null) */
export function setMemo(it: Item, value: string) { it.memo = value.trim() || null; emit() }
/** 옷 이름 바꾸기. 이름은 비울 수 없어서 공백뿐이면 바꾸지 않고 false를 돌려준다 */
export function setName(it: Item, value: string) { const v = value.trim(); if (!v) return false; it.name = v; emit(); return true }
export function deleteSaved(id: number) {
  const i = S.saved.findIndex((item) => item.id === id)
  if (i >= 0) { S.saved.splice(i, 1); emit() }
}
export function deletePlan(date: string) {
  const i = S.plans.findIndex((plan) => plan.date === date)
  if (i >= 0) { S.plans.splice(i, 1); emit() }
}
export function savePlan(date: string, ids: number[]) {
  const plan = S.plans.find((item) => item.date === date)
  if (plan) plan.ids = [...ids]; else S.plans.push({ date, ids: [...ids] })
  emit()
}
export function saveHistory(date: string, ids: number[]) {
  const sameDay = S.history.filter((item) => item.date === date)
  const existing = sameDay.find((item) => item.visible !== false) ?? sameDay[0]
  const before = sameDay.flatMap((item) => item.ids)
  sameDay.filter((item) => item !== existing).forEach((item) => S.history.splice(S.history.indexOf(item), 1))
  if (ids.length) {
    if (existing) { existing.ids = [...ids]; existing.visible = true }
    else S.history.push({ date, ids: [...ids], visible: true })
  } else if (existing) S.history.splice(S.history.indexOf(existing), 1)
  ;[...new Set([...before, ...ids])].forEach(recalcWorn)
  if (date === todayDateKey()) S.chosenKey = null
  emit()
}
export function deletePost(id: number) {
  const i = S.posts.findIndex((post) => post.id === id)
  if (i >= 0) { S.posts.splice(i, 1); S.savedPosts.delete(id); S.postFrom = '/my'; emit() }
}
function removeItem(it: Item) {
  const id = it.id, i = S.items.indexOf(it); if (i < 0) return
  S.items.splice(i, 1)
  const F = ['top', 'mid', 'jacket', 'outer', 'bottom'] as const
  for (let k = S.outfits.length - 1; k >= 0; k--) { // 상의·하의가 빠진 추천 코디는 없애고, 겹옷만 빠지면 그 겹만 비움
    const o = S.outfits[k]
    if ((o.top === id || o.bottom === id) && S.outfits.length > 1) S.outfits.splice(k, 1)
    else F.forEach((f) => { if (o[f] === id) o[f] = null })
  }
  S.oi = Math.min(S.oi, S.outfits.length - 1)
  for (let k = S.saved.length - 1; k >= 0; k--) { const o = S.saved[k]; F.forEach((f) => { if (o[f] === id) o[f] = null }); if (!F.some((f) => o[f])) S.saved.splice(k, 1) }
  for (let k = S.history.length - 1; k >= 0; k--) { const h: Hist = S.history[k]; h.ids = h.ids.filter((x) => x !== id); if (!h.ids.length) S.history.splice(k, 1) }
  // 입을 계획(캘린더)에서도 뺀다. 남겨 두면 캘린더가 지운 옷을 찾다가 멈춤. 옷이 하나도 안 남은 계획은 지운다
  for (let k = S.plans.length - 1; k >= 0; k--) { const p: Plan = S.plans[k]; p.ids = p.ids.filter((x) => x !== id); if (!p.ids.length) S.plans.splice(k, 1) }
  S.chosenKey = null
  // 옷 등록(Upload.tsx)에서 찍거나 고른 사진은 blob: 주소로 들고 있다. 옷을 지우면 그 주소도 해제해 사진 메모리를 돌려준다.
  // 전에는 해제하지 않아서 옷을 지워도 사진이 앱을 끌 때까지 메모리에 남았다 (코드 리뷰 11/27 10번).
  // 다만 그 옷으로 올린 커뮤니티 글은 같은 주소를 글 사진(Post.img)으로 쓰므로, 그런 글이 남아 있으면 해제하지 않는다.
  // 예시 옷의 사진(앱 안 이미지)은 blob이 아니라 해제할 것이 없다
  const img = it.img
  if (img?.startsWith('blob:') && !S.posts.some((p) => p.img === img)) URL.revokeObjectURL(img)
}

/* ---------- 캘린더 ---------- */
/** 날짜를 'YYYY-MM-DD' 글자로 (입을 계획의 날짜, 달력 칸 비교용) */
export const dkey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** 오늘 0시 */
const startOfToday = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return t }
/** 오늘 0시. 앱을 켜 둔 채 자정이 지나면 rollDay()가 새 날로 바꾼다 (let이라 불러 쓰는 쪽도 바뀐 값을 본다) */
export let TODAY0 = startOfToday()
/** 날짜 d가 오늘로부터 며칠 전인지 (앞날이면 음수) */
export const agoOf = (d: Date) => daysBetweenDateKeys(dkey(d), todayDateKey())

/** 날짜 변경은 날짜를 기준으로 계산하며, 기록과 마지막 착용일은 수정할 필요가 없다.
 *  결과: 날짜가 바뀌었으면 true (화면을 다시 그림) (코드 리뷰 19번) */
export function rollDay(): boolean {
  const now = startOfToday()
  if (dkey(now) === dkey(TODAY0)) return false
  TODAY0 = now
  S.chosenKey = null // "오늘 코디로 정했어요"는 어제 일이 됨
  emit()
  return true
}
/** 날짜 d의 입은 기록 (없으면 undefined) */
export const wornOn = (d: Date) => S.history.find((h) => h.date === dkey(d) && h.visible !== false)
/** 날짜 d의 입을 계획 (없으면 undefined) */
export const planOn = (d: Date) => S.plans.find((p) => p.date === dkey(d))

/* ---------- 커뮤니티 ---------- */
/** 글의 입은 옷 중 내 옷장에 있는 옷의 수 (따라 입기, 비슷한 옷 안내에 씀) */
export const owned = (p: Post) => p.wear.filter((w) => w[2] && byId(w[2])).length
/** 프로필 동그라미에 쓸 첫 글자 (영어는 대문자).
 *  앞의 기호·숫자를 모두 지우고 첫 글자를 쓴다 (g가 없으면 앞 기호를 하나만 지웠다, 코드 리뷰 24번) */
export const ini = (u: string) => (u || '?').replace(/[^a-z가-힣]/gi, '').slice(0, 1).toUpperCase()

