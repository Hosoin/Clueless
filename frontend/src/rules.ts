// 앱의 규칙과 계산 함수 (상태를 들고 있지 않은 순수 함수만 둔다).
// - 조사 고르기, 날짜 문구, 옷이 들어갈 홈 줄, 코디가 어울리는지, 최근 입은 옷 판단 등
// - 상태는 Zustand 저장소(src/stores/)와 TanStack Query 캐시(src/queries/)에 있고, 이 파일의 함수는 필요한 값을 인자로 받는다.
//   그래서 같은 입력이면 늘 같은 결과이고, 화면·저장소 어디서 불러도 된다 (docs/STATE_MANAGEMENT.md)
// 예전 store.ts에 함께 있던 규칙을 옮겨 왔다
import { COLORS, TRENDS, exampleItem } from './data/seed'
import type { Hist, Item, Look, Post } from './data/types'
import type { TidyStatus } from './api/items'

import { dateKeyDaysAgo, daysBetweenDateKeys, formatDateKey, todayDateKey } from './data/dates'

/* ---------- 공통 ---------- */
/** 빈 값(null·undefined)을 걸러 내면서 타입도 좁힌다. `.filter(present)`로 쓰면 `as Item[]` 단언 없이 Item[]이 된다 (코드 리뷰 32번) */
export const present = <T>(x: T | null | undefined): x is T => x != null
/** 옷 목록에서 id로 옷 찾기. 없거나(지운 옷) id가 비어 있으면 undefined */
export const findItem = (items: Item[], id?: number | null) => (id ? items.find((i) => i.id === id) : undefined)
/** 옷 색 코드: 사진에서 뽑은 색 → 색 이름의 기본 색 → 회색 순서 */
export const hexOf = (it: Item) => it.hex || COLORS[it.color] || '#CCCCCC'

/* ---------- 날짜 ---------- */
/** 날짜를 'YYYY-MM-DD' 글자로 (달력 칸 비교용) */
export const dkey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** 'YYYY-MM-DD'를 그날 0시의 Date로 */
export const dateOf = (key: string) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d) }
/** 그 날짜부터 오늘까지 며칠 지났는지 (날짜가 없으면 null) */
export const daysSince = (date: string | null | undefined) => date ? daysBetweenDateKeys(date, todayDateKey()) : null
/** 날짜 d가 오늘로부터 며칠 전인지 (앞날이면 음수) */
export const agoOf = (d: Date) => daysBetweenDateKeys(dkey(d), todayDateKey())
/** 서버 시각(ISO 8601, UTC)을 '방금'·'3분 전'·'2시간 전'·'5일 전'처럼 짧게. now는 그릴 때마다 바뀌지 않게 화면을 열 때 정한 시각을 넘긴다.
 *  친구 요청 시각, OOTD 글·댓글 시각이 같이 쓴다 (12/4, 예전에는 친구 화면에만 있던 agoText) */
export const agoLabel = (iso: string, now: number) => {
  const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000))
  return m < 1 ? '방금' : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.floor(m / 60)}시간 전` : `${Math.floor(m / 1440)}일 전`
}
/** 오늘 / 어제 / 11월 20일 */
export const dayLabel = (date: string) => { const n = daysSince(date); return n === 0 ? '오늘' : n === 1 ? '어제' : formatDateKey(date) }

/* ---------- 조사 고르기 ----------
   앞 말의 마지막 글자 받침을 보고 고른다. 조사가 필요한 문구는 모두 여기 함수를 쓴다 (코드 리뷰 24번).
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
/** '과/와' (예: 소연과, 지우와). 친구 수락 알림 '○○와 친구가 됐어요'에 쓴다 (12/3) */
export const wagwa = (w: string) => (jongOf(w) ? '과' : '와')
/** '으로/로'. ㄹ 받침도 '로'다 (예: 니트로, 데님으로, 팔로워만으로, 원피스 한 벌로) */
export const euro = (w: string) => { const j = jongOf(w); return j === 0 || j === 8 ? '로' : '으로' }

/* ---------- 입은 날 ---------- */
/** 마지막으로 입은 때 글자 (오늘 / 어제 / 11월 20일에) */
const when = (it: Item) => { const n = daysSince(it.lastWorn); return n === 0 ? '오늘' : n === 1 ? '어제' : `${formatDateKey(it.lastWorn!)}에` }
/** 최근 입은 옷 안내 문구 (예: '블랙 니트는 어제 입었어요') */
export const wornNote = (it: Item) => `${it.name}${eun(it.name)} ${when(it)} 입었어요`
/** 옷 카드에 보이는 마지막으로 입은 날 (아직 안 입음 / 오늘 입음 / 어제 입음 / 11월 20일 입음) */
export const worn = (it: Item) => { const n = daysSince(it.lastWorn); return it.lastWorn === null ? '아직 안 입음' : n === 0 ? '오늘 입음' : n === 1 ? '어제 입음' : `${formatDateKey(it.lastWorn)} 입음` }
/** 정렬용 '며칠 전에 입었는지'. 안 입은 옷은 가장 오래된 것으로 친다 */
export const wornKey = (it: Item) => daysSince(it.lastWorn) ?? 99999
/** 최근 입은 옷: 어제부터 recentDays일 안에 입은 옷. 홈 추천에서 뺀다 (오늘 고른 옷(0일)은 빼지 않는다) */
export const isPast = (it: Item | null | undefined, recentDays: number) => { const n = it ? daysSince(it.lastWorn) : null; return n !== null && n >= 1 && n <= recentDays }
/** 요즘 인기가 오르는 트렌드 키워드를 가진 옷인지 */
const trendOf = (it?: Item | null) => !!it && it.tags.some((t) => TRENDS.find((x) => x.k === t && x.up))
/** 오래 안 입은 옷: 90일 넘게 안 입었거나 한 번도 안 입음 */
const forgotten = (it?: Item | null) => { const n = it ? daysSince(it.lastWorn) : null; return !!it && (n === null || n >= 90) }

/** 코디가 어울리는지 한 줄 판단. 유행하는 옷이 하나라도 있으면 hit. 결과: { hit, t(문구) } */
export function matchText(list: (Item | null | undefined)[]) {
  const hit = list.filter(present).some(trendOf)
  return { hit, t: hit ? '요즘 유행과 잘 어울려요' : '무난하게 입기 좋은 조합이에요' }
}

/* ---------- 홈 코디 줄: t 상의(속) → m 덧입기 → j 재킷 → o 코트·패딩, b 하의 ---------- */
/** 홈의 줄 이름 */
export type RowKey = 't' | 'm' | 'j' | 'o' | 'b'
/** 켜고 끌 수 있는 겹옷 줄 (덧입기·재킷·코트) */
export type ExtraKey = 'm' | 'j' | 'o'
export const K: RowKey[] = ['t', 'm', 'j', 'o', 'b'] // 모든 줄 (위에서 아래 순서)
export const EXTRA: ExtraKey[] = ['m', 'j', 'o'] // 겹옷 줄
/** 겹옷 줄인지. true면 k를 ExtraKey로 좁혀 on[k]에 바로 쓸 수 있다 (코드 리뷰 32번) */
export const isExtra = (k: RowKey): k is ExtraKey => EXTRA.some((x) => x === k)
export const NAME: Record<RowKey, string> = { t: '상의', m: '덧입기', j: '아우터', o: '아우터', b: '하의' } // 재킷·코트는 화면에서 모두 '아우터'
/** 코트 줄(o)에 둘 아우터인지. 세부 종류(sub)가 있으면 그걸로(코트·패딩), 없으면(예시 옷) 이름에 코트·패딩이 있는지로 본다.
 *  이름으로만 보면 '코트 같은 재킷'처럼 이름이 애매한 옷이 잘못 들어갈 수 있어서 sub를 먼저 본다 (코드 리뷰 35번) */
const isCoat = (it: Item) => (it.sub ? it.sub === '코트' || it.sub === '패딩' : /코트|패딩/.test(it.name))
/** 옷이 들어갈 줄. 아우터는 코트·패딩이면 코트 줄(o), 아니면(재킷·점퍼) 재킷 줄(j). 원피스는 상의 줄(t) */
export const rowKey = (it: Item): RowKey => (it.cat === '하의' ? 'b' : it.cat === '덧입기' ? 'm' : it.cat === '아우터' ? (isCoat(it) ? 'o' : 'j') : 't')
/** 기온별로 상의 위에 겹쳐 입기 좋은 겹 수 */
export const layersFor = (t: number) => (t >= 15 ? 1 : t >= 5 ? 2 : 3)

/** 홈 줄을 계산할 때 필요한 값: 옷 목록, '최근 입은 옷 빼고 추천'을 켰는지, 최근 입은 옷 기준 날수 */
export type HomeInput = { items: Item[]; fresh: boolean; recentDays: number }
/** 줄 k에 놓일 옷들: 그 줄의 옷 중 추천에서 뺀 옷과(거르기를 켰으면) 최근 입은 옷을 뺀 것 */
export const pool = ({ items, fresh, recentDays }: HomeInput, k: RowKey) => items.filter((i) => rowKey(i) === k && !i.ex && !(fresh && isPast(i, recentDays)))
/** 모든 줄의 옷 목록 { t, m, j, o, b } */
export const lists = (input: HomeInput) => Object.fromEntries(K.map((k) => [k, pool(input, k)])) as Record<RowKey, Item[]>

/** 줄마다 고른 옷의 id, 겹옷 줄을 켰는지 */
export type Picks = Record<RowKey, number | null>
export type ExtrasOn = Record<ExtraKey, boolean>
/**
 * 저장해 둔 선택(pick·on)을 지금 줄 목록(L)에 맞춘 실제 선택.
 * 옷을 지우거나 추천에서 빼면 고른 옷이 목록에서 사라질 수 있다. 그때는 그 줄의 첫 옷을 보여 주고,
 * 켜 둔 겹옷 줄에 남은 옷이 없으면 끈다(하얀 '옷이 없어요' 칸 방지). 저장해 둔 값은 바꾸지 않으므로 옷이 돌아오면 원래 선택이 다시 보인다
 */
export function effectiveSelection(L: Record<RowKey, Item[]>, pick: Picks, on: ExtrasOn) {
  const p = Object.fromEntries(K.map((k) => [k, L[k].some((it) => it.id === pick[k]) ? pick[k] : L[k][0]?.id ?? null])) as Picks
  const o = Object.fromEntries(EXTRA.map((k) => [k, on[k] && L[k].length > 0])) as ExtrasOn
  return { pick: p, on: o }
}
/** 홈 줄에 지금 놓인 옷들. 꺼진 겹옷 줄은 null. dress면 원피스라 하의(b)가 null */
export type Combo = Record<RowKey, Item | null> & { dress: boolean }
/** 줄 목록과 실제 선택(effectiveSelection)으로 지금 홈 줄에 놓인 코디를 만든다 */
export function comboOf(L: Record<RowKey, Item[]>, pick: Picks, on: ExtrasOn): Combo {
  const selected = (k: RowKey) => L[k].find((it) => it.id === pick[k]) || null
  const t = selected('t'), dress = !!t && t.cat === '원피스'
  const c = { t, dress, b: dress ? null : selected('b'), m: null, j: null, o: null } as Combo
  EXTRA.forEach((k) => (c[k] = on[k] ? selected(k) : null))
  return c
}
/** 코디를 비교하려고 만드는 글자 (줄 순서대로 옷 id, 빈 칸은 0. 예: '1-0-0-10-6') */
export const comboKey = (c: Combo) => K.map((k) => (c[k] ? c[k]!.id : 0)).join('-')
/** 코디에서 실제로 입는 옷만 (빈 칸 뺌) */
export const wearList = (c: Combo) => K.map((k) => c[k]).filter(present)

/* 지금 고른 다른 옷과 얼마나 어울리는지: 색, 유행, 오래 안 입은 옷, 최근 입은 옷 */
/** 무채색·기본색. 이 색이 아닌 옷끼리 겹치면 덜 어울린다고 본다 */
const NEUTRAL = ['화이트', '아이보리', '베이지', '블랙', '차콜', '그레이', '네이비', '데님', '카멜', '브라운']
/** 줄 k에 옷 it을 놓았을 때 나머지 옷(c)과의 점수와 이유. 결과: { sc(클수록 잘 어울림), why(옷 목록에 보일 짧은 이유) } */
export function fit(it: Item, k: RowKey, c: Combo, recentDays: number) {
  const others = K.filter((x) => x !== k).map((x) => c[x]).filter(present)
  let sc = 0, why = ''
  const bright = (x: Item) => !NEUTRAL.includes(x.color)
  if (bright(it) && others.some(bright)) sc -= 2; else if (!bright(it)) sc += 1
  if (trendOf(it)) { sc += 2; why = why || '요즘 유행' }
  if (forgotten(it)) { sc += 1; why = why || '오래 안 입은 옷' }
  if (isPast(it, recentDays)) { sc -= 3; why = `${dayLabel(it.lastWorn!)} 입었어요` }
  if (!why) why = sc >= 2 ? '잘 어울려요' : ''
  return { sc, why }
}
/** 줄 k의 옷을 잘 어울리는 순서로 (같은 점수면 옷장 순서) */
export function ranked(L: Record<RowKey, Item[]>, k: RowKey, c: Combo, recentDays: number) {
  return L[k].map((it, i) => ({ it, i, f: fit(it, k, c, recentDays) })).sort((a, b) => b.f.sc - a.f.sc || a.i - b.i).map((x) => x.it)
}
/** 코디의 옷 id를 줄 순서(상의·덧입기·재킷·코트·하의)로. 빈 칸은 null·undefined 그대로 */
export const lookIds = (o: Look) => [o.top, o.mid, o.jacket, o.outer, o.bottom]
/**
 * 이 옷들(ps)이 오늘 입은 코디와 같은지. 오늘 입은 기록과 옷이 똑같으면 true.
 * '오늘 코디로 정했어요' 표시를 화면 안 상태(useState)에 두면 탭을 옮길 때 풀리고, 다른 코디로 바꿔도 남아서
 * 기록을 보고 그때그때 판단한다 (홈 트렌드 코디)
 */
export function isWornToday(history: Hist[], ps: Item[]) {
  const today = history.find((h) => h.date === todayDateKey())
  return !!today && ps.length > 0 && today.ids.length === ps.length && ps.every((it) => today.ids.includes(it.id))
}

/* ---------- 커뮤니티 ---------- */
/** 글의 입은 옷 중 내 옷장에 있는 옷의 수 (따라 입기, 비슷한 옷 안내에 씀) */
export const owned = (p: Post, items: Item[]) => p.wear.filter((w) => w[2] && findItem(items, w[2])).length
/** 프로필 동그라미에 쓸 첫 글자 (영어는 대문자).
 *  앞의 기호·숫자를 모두 지우고 첫 글자를 쓴다 (g가 없으면 앞 기호를 하나만 지웠다, 코드 리뷰 24번) */
export const ini = (u: string) => (u || '?').replace(/[^a-z가-힣]/gi, '').slice(0, 1).toUpperCase()
/** 커뮤니티 화면에 보일 이름: 내 아이디면 내 닉네임, 친구면 친구 닉네임, 그 밖에는 아이디 그대로 (12/2) */
export const nameOf = (user: string, friends: { user: string; nick: string }[], me: { handle: string; nick: string }) =>
  user === me.handle ? me.nick : friends.find((f) => f.user === user)?.nick ?? user
/** 코디 부탁·친구 옷장의 옷 하나: 내 옷장에 있으면 그 옷(새로 등록한 옷 포함), 없으면 예시 옷 (12/2) */
export const clothOf = (items: Item[], id: number) => findItem(items, id) ?? exampleItem(id)
/** 코디 부탁의 입을 날 문구: 오늘·내일은 그대로, 그 밖에는 '12월 9일 화요일' (12/2) */
export const wearDayLabel = (date: string) =>
  date === todayDateKey() ? '오늘' : date === dateKeyDaysAgo(-1) ? '내일' : `${formatDateKey(date)} ${'일월화수목금토'[dateOf(date).getDay()]}요일`
/** 코디 부탁의 입을 날 짧은 문구 (칩·묻는 말에 씀): 오늘·내일, 그 밖에는 '12월 9일 (화)' */
export const wearDayShort = (date: string) =>
  date === todayDateKey() ? '오늘' : date === dateKeyDaysAgo(-1) ? '내일' : `${formatDateKey(date)} (${'일월화수목금토'[dateOf(date).getDay()]})`
/** 코디 부탁의 마감 시각(밀리초) (12/3, 팀 정책 이슈 #181).
 *  입을 날이 있으면 그날까지(한국 시간 다음 날 0시에 마감), 없으면 처음 올린 시각 + 120시간. 둘 다 모르면 null(마감 없음).
 *  수정 시각은 기준으로 쓰지 않는다 (정책: 고쳐도 마감이 늘어나지 않음) */
export const askDeadline = (a: { date: string; at?: number }): number | null =>
  a.date ? new Date(`${a.date}T00:00:00+09:00`).getTime() + 24 * 3600 * 1000 : a.at != null ? a.at + 120 * 3600 * 1000 : null
/** 마감까지 남은 때를 짧은 글로 ('3일 남음', '5시간 남음', '마감'). now는 지금 시각(밀리초). 마감이 없으면 '' */
export const askLeftLabel = (a: { date: string; at?: number }, now: number) => {
  const dl = askDeadline(a)
  if (dl == null) return ''
  const left = dl - now
  if (left <= 0) return '마감'
  const h = Math.ceil(left / 3600000)
  // 하루가 넘으면 날 수는 내림한다: 입을 날이 4일 뒤면(마감은 그다음 날 0시) '4일 남음'으로 보여 날짜와 헷갈리지 않게
  return h < 24 ? `${h}시간 남음` : `${Math.floor(h / 24)}일 남음`
}
/** 서버 코디 부탁의 마감 문구 (12/4, BE #219): closed면 '마감', 아니면 deadlineAt(입을 날 다음 날 0시, UTC 시각)까지 남은 때.
 *  마감을 서버가 정하므로 앱이 날짜로 다시 계산하지 않는다 (명세: 화면은 서버의 closed·deadlineAt을 쓴다) */
export const requestLeftLabel = (r: { deadlineAt: string | null; closed: boolean }, now: number) => {
  if (r.closed || !r.deadlineAt) return '마감'
  const left = new Date(r.deadlineAt).getTime() - now
  if (left <= 0) return '마감'
  const h = Math.ceil(left / 3600000)
  return h < 24 ? `${h}시간 남음` : `${Math.floor(h / 24)}일 남음`
}
/** 내 코디 부탁의 후보·조합에서 숨길 옷인지 (12/3, 코디 부탁 정책 문서: 원본 옷을 비공개로 돌리거나 지우면 기존 부탁·조합에서
 *  그 옷의 정보·사진만 숨기고 나머지 기록은 그대로 둔다). 내 옷장에 없거나(지움) 친구에게 보여 줄 옷(shared)이 아니면 숨긴다 */
export const isHiddenCand = (items: Item[], shared: Set<number>, id: number) => !shared.has(id) || !findItem(items, id)
/** 조합의 댓글 목록 (12/3, 정책 #181). cmts가 있으면 그대로, 없으면 예전 한마디(say)를 보낸 사람의 첫 댓글로 본다 */
export const propComments = (p: { user: string; say: string; ago: string; cmts?: { u: string; t: string; ago: string }[] }) =>
  p.cmts ?? (p.say ? [{ u: p.user, t: p.say, ago: p.ago }] : [])
/** 기본 옷(목업)만 있는 코디를 저장하려 할 때 알림 (12/3 정책: 내 옷이 한 벌도 없는 코디는 캘린더·저장한 코디에 넣지 않는다. 서버도 409로 거절).
 *  홈(추천 코디 저장·고르기)과 캘린더(입은 기록의 [이 코디 저장하기])가 같이 쓴다 */
export const NO_SAVE_MOCK = '기본 옷으로만 된 코디는 저장할 수 없어요. 내 옷이 한 벌이라도 들어간 코디만 저장할 수 있어요'
/** 코디 부탁에서 안 골라도 되는 종류. 상의·하의(또는 원피스)만 있으면 한 벌이 되므로 덧입기·아우터는 고르지 않아도 제안할 수 있다 */
export const OPTIONAL_CATS: readonly string[] = ['덧입기', '아우터']

/* ---------- 옷 사진 AI 정리 상태 (12/4, BE #235, #237) ----------
 * 화면 기준: PENDING·RUNNING 가공 중 [다듬는 중] / DONE 가공 완료(표시 없음) / FAILED 가공 실패 [원본 사진] /
 * NONE·모름(null) 표시 없음. NONE은 사진 없는 옷과 정리 기능 전에 확정한 옷 전부라 표시하지 않는다(#237 리뷰 2번).
 * 표시 컴포넌트는 components/TidyBadge.tsx, 다시 받기는 queries/items.ts(tidyPoll)가 이 함수들을 쓴다 */

/** 아직 정리 중인지 (대기·진행 중). 이런 옷이 있으면 옷장 목록·상세를 몇 초마다 다시 받는다 */
export const isTidying = (t: TidyStatus | null | undefined) => t === 'PENDING' || t === 'RUNNING'

/** 가공 실패로 보여 줄지 (FAILED만) */
export const isTidyFailed = (t: TidyStatus | null | undefined) => t === 'FAILED'

/** 상태를 짧은 글자로: 정리 중 '사진 다듬는 중', 실패 '원본 사진', 그 밖(DONE·NONE·모름)은 빈 문자열.
 *  추천 제외 목록의 이름 아래 글자(사진이 40px라 배지가 들어가지 않음)와 tidyLabel이 쓴다 */
export const tidyText = (t: TidyStatus | null | undefined) => (isTidying(t) ? '사진 다듬는 중' : isTidyFailed(t) ? '원본 사진' : '')

/** 옷 카드 버튼의 aria-label 뒤에 붙일 상태 글자 (#237 리뷰 4번). 버튼이 aria-label로 이름을 읽어 줘서
 *  안의 배지 글자(TidyBadge)는 화면 낭독기가 읽지 않기 때문이다. 표시가 없는 상태면 빈 문자열 */
export const tidyLabel = (t: TidyStatus | null | undefined) => (tidyText(t) ? `, ${tidyText(t)}` : '')
