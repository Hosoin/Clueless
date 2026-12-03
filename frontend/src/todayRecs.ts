// 오늘 받은 서버 추천 코디를 이 기기(localStorage)에 남겨 두는 모듈 (12/2 홈 개편).
// - 서버는 지난 추천을 다시 주지 않아서(GET 없음) 새로고침하면 받은 추천이 사라진다. 그래서 오늘 받은 추천(최대 5개)을
//   이 기기에 두고, 홈의 코디 카드 줄(옆으로 넘겨 보기)과 새로고침 뒤 다시 보여 줄 때 쓴다
// - 계정·날짜별로 나눈다: 저장할 때 계정 id(owner)와 날짜(day, 한국 시간 YYYY-MM-DD)를 같이 적고,
//   읽을 때 지금 계정·오늘 날짜와 다르면 없는 것으로 본다(다음 날이면 저절로 처음 안내로 돌아감)
// - 계정 id는 앱을 켤 때 Layout.tsx가 /api/auth/me를 받은 뒤 setTodayRecsOwner로 알려 준다.
//   다른 계정으로 로그인하면 앞 계정의 추천을 지운다
// - 사생활 보호 모드·저장 막힘 등으로 localStorage가 안 되면 저장 없이 동작한다(모든 접근을 try/catch로 감쌈)
import type { Recommendation } from './api/outfits'
import { todayDateKey } from './data/dates'

/** 오늘 받은 추천 묶음 */
export type TodayRecs = {
  /** 오늘 받은 추천 (받은 순서). 비어 있으면 오늘 아직 안 받음 */
  recs: Recommendation[]
  /** 지금 카드에 보여 주는 추천 번호 (recs의 순서) */
  idx: number
  /** 오늘 코디로 고른(서버 오늘 캘린더에 넣은) 추천의 requestId. 안 골랐으면 null */
  picked: string | null
  /** 추천마다 받을 때 고른 스타일 (requestId → '미니멀' 등, '추천'으로 받았으면 null). 홈 카드의 스타일 태그에 쓴다 (12/3).
   *  서버 응답에는 스타일이 없어서 이 기기에 같이 적어 둔다 */
  styles: Record<string, string | null>
  /** 홈 카드의 저장 버튼으로 저장한 추천 (requestId → 저장한 코디 id savedOutfitId). 카드의 저장 아이콘을 채워 보여 준다 (12/3) */
  saved: Record<string, string>
}
/** 이 기기에 저장하는 모양: 오늘 받은 추천 묶음 + 계정 id + 날짜 */
type Stored = TodayRecs & { owner: string | null; day: string }

const KEY = 'clueless.todayRecs'
const OWNER_KEY = 'clueless.recOwner'
const EMPTY: TodayRecs = { recs: [], idx: 0, picked: null, styles: {}, saved: {} }

/** 지금 로그인한 계정 id (모르면 null. 가짜 추천 모드 등) */
function owner(): string | null {
  try { return localStorage.getItem(OWNER_KEY) } catch { return null }
}
/** 저장된 값을 읽는다. 모양이 틀리면(옛 버전·손으로 고친 값) 없는 것으로 본다 */
function readStored(): Stored | null {
  try {
    const raw = localStorage.getItem(KEY); if (!raw) return null
    const v = JSON.parse(raw) as Partial<Stored>
    if (!v || !Array.isArray(v.recs) || typeof v.day !== 'string' || typeof v.idx !== 'number') return null
    const isMap = (x: unknown) => !!x && typeof x === 'object' && !Array.isArray(x)
    const styles = isMap(v.styles) ? v.styles as TodayRecs['styles'] : {}
    const saved = isMap(v.saved) ? v.saved as TodayRecs['saved'] : {}
    return { recs: v.recs, idx: v.idx, picked: typeof v.picked === 'string' ? v.picked : null, styles, saved, owner: typeof v.owner === 'string' ? v.owner : null, day: v.day }
  } catch { return null }
}
function writeStored(v: Stored) {
  try { localStorage.setItem(KEY, JSON.stringify(v)) } catch { /* 저장이 막혀도 이번 화면에서는 그대로 보인다 */ }
}

/** 지금 계정의 오늘 추천 묶음. day를 주면 그 날짜 기준(홈은 시계 저장소의 today를 넘겨 자정에 다시 그린다) */
export function loadTodayRecs(day: string = todayDateKey()): TodayRecs {
  const v = readStored()
  if (!v || v.day !== day || v.owner !== owner() || !v.recs.length) return EMPTY
  return { recs: v.recs, idx: Math.min(Math.max(0, v.idx), v.recs.length - 1), picked: v.picked, styles: v.styles, saved: v.saved }
}

/** 새로 받은 추천을 뒤에 붙이고 그 추천을 보여 줄 번호로 둔다. style은 받을 때 고른 스타일('추천'이면 null).
 *  날짜·계정이 바뀌었으면 새로 시작한다 (queries/outfits.ts의 useRecommend가 부름) */
export function addTodayRec(rec: Recommendation, style: string | null = null) {
  const day = todayDateKey(), cur = loadTodayRecs(day)
  const recs = [...cur.recs.filter((r) => r.requestId !== rec.requestId), rec]
  writeStored({ recs, idx: recs.length - 1, picked: cur.picked, styles: { ...cur.styles, [rec.requestId]: style }, saved: cur.saved, owner: owner(), day })
}

/** 마지막으로 본 추천 번호를 적어 둔다 (홈에서 카드를 옆으로 넘길 때) */
export function setTodayRecIndex(idx: number) {
  const v = readStored(); if (!v) return
  writeStored({ ...v, idx })
}

/** 오늘 코디로 고른 추천을 적어 둔다 (queries/outfits.ts의 useSelectOutfit이 부름). 새로고침해도 '오늘 코디로 정했어요'가 남게 */
export function markTodayRecPicked(requestId: string) {
  const v = readStored(); if (!v) return
  writeStored({ ...v, picked: requestId })
}

/** 홈 카드에서 저장한 추천을 적어 둔다 (queries/outfits.ts의 useSaveRec이 부름). 새로고침해도 저장 아이콘이 채워져 있게 */
export function markTodayRecSaved(requestId: string, savedOutfitId: string) {
  const v = readStored(); if (!v) return
  writeStored({ ...v, saved: { ...v.saved, [requestId]: savedOutfitId } })
}

/** 홈 카드에서 저장을 취소한 추천을 지운다 (저장 버튼을 한 번 더 눌러 저장한 코디를 지웠을 때) */
export function unmarkTodayRecSaved(requestId: string) {
  const v = readStored(); if (!v) return
  const saved = { ...v.saved }; delete saved[requestId]
  writeStored({ ...v, saved })
}

/** 지금 로그인한 계정을 알려 준다 (Layout.tsx가 /me를 받은 뒤). 저장된 추천이 다른 계정 것이면 지운다 */
export function setTodayRecsOwner(id: string) {
  try {
    const v = readStored()
    if (v && v.owner !== id) localStorage.removeItem(KEY)
    localStorage.setItem(OWNER_KEY, id)
  } catch { /* 저장이 막혀 있으면 할 일이 없다 */ }
}
