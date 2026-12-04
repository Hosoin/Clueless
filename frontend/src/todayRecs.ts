// 오늘 받은 서버 추천 코디를 이 기기(localStorage)에 남겨 두는 모듈 (12/2 홈 개편).
// - 홈의 코디 카드 줄(옆으로 넘겨 보기)은 이 묶음을 읽어 그린다. 추천을 받으면 바로 여기에 붙여(addTodayRec) 서버 조회를 기다리지 않고 보여 준다
// - 서버 목록이 기준이다 (12/4): 홈에 들어오면 GET /api/outfits/today로 오늘 받은 추천을 읽어 이 묶음을 맞춘다(syncTodayRecs).
//   12/2에는 서버에 조회 API가 없어 이 기기에만 남겼는데, 그래서 다른 기기에서 받은 추천이 새 기기 홈에 안 보였다
//   (다른 기기에서 4개, 새 기기에서 1개 받으면 새 기기에는 1개만). 조회가 실패하면 이 기기에 남은 묶음을 그대로 쓴다
// - 계정·날짜별로 나눈다: 저장할 때 계정 id(owner)와 날짜(day, 한국 시간 YYYY-MM-DD)를 같이 적고,
//   읽을 때 지금 계정·오늘 날짜와 다르면 없는 것으로 본다(다음 날이면 저절로 처음 안내로 돌아감)
// - 계정 id는 앱을 켤 때 Layout.tsx가 /api/auth/me를 받은 뒤 setTodayRecsOwner로 알려 준다.
//   다른 계정으로 로그인하면 앞 계정의 추천을 지운다
// - 사생활 보호 모드·저장 막힘 등으로 localStorage가 안 되면 저장 없이 동작한다(모든 접근을 try/catch로 감쌈)
import type { Recommendation, TodayOutfits } from './api/outfits'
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
   *  추천 응답(POST)에는 스타일이 없어서 받을 때 이 기기에 적어 두고, 오늘 목록 조회(GET)의 style이 오면 그 값으로 덮는다 (12/4) */
  styles: Record<string, string | null>
  /** 이 기기에서 추천을 받은 시각 (requestId → 밀리초, addTodayRec이 적음). 서버 목록에 아직 없는 이 기기 추천을 남길지 가릴 때 쓴다
   *  (syncTodayRecs: 조회를 보낸 뒤에 받은 것만 남김). 예전 버전에서 저장한 묶음에는 없어서 빈 객체로 읽는다 */
  addedAt: Record<string, number>
}
/** 이 기기에 저장하는 모양: 오늘 받은 추천 묶음 + 계정 id + 날짜 */
type Stored = TodayRecs & { owner: string | null; day: string }

const KEY = 'clueless.todayRecs'
const OWNER_KEY = 'clueless.recOwner'
const EMPTY: TodayRecs = { recs: [], idx: 0, picked: null, styles: {}, addedAt: {} }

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
    const addedAt = isMap(v.addedAt) ? v.addedAt as TodayRecs['addedAt'] : {}
    return { recs: v.recs, idx: v.idx, picked: typeof v.picked === 'string' ? v.picked : null, styles, addedAt, owner: typeof v.owner === 'string' ? v.owner : null, day: v.day }
  } catch { return null }
}
function writeStored(v: Stored) {
  try { localStorage.setItem(KEY, JSON.stringify(v)) } catch { /* 저장이 막혀도 이번 화면에서는 그대로 보인다 */ }
}

/** 지금 계정의 오늘 추천 묶음. day를 주면 그 날짜 기준(홈은 시계 저장소의 today를 넘겨 자정에 다시 그린다) */
export function loadTodayRecs(day: string = todayDateKey()): TodayRecs {
  const v = readStored()
  if (!v || v.day !== day || v.owner !== owner() || !v.recs.length) return EMPTY
  return { recs: v.recs, idx: Math.min(Math.max(0, v.idx), v.recs.length - 1), picked: v.picked, styles: v.styles, addedAt: v.addedAt }
}

/** 새로 받은 추천을 뒤에 붙이고 그 추천을 보여 줄 번호로 둔다. style은 받을 때 고른 스타일('추천'이면 null).
 *  날짜·계정이 바뀌었으면 새로 시작한다 (queries/outfits.ts의 useRecommend가 부름) */
export function addTodayRec(rec: Recommendation, style: string | null = null) {
  const day = todayDateKey(), cur = loadTodayRecs(day)
  const recs = [...cur.recs.filter((r) => r.requestId !== rec.requestId), rec]
  writeStored({
    recs, idx: recs.length - 1, picked: cur.picked, styles: { ...cur.styles, [rec.requestId]: style },
    addedAt: { ...cur.addedAt, [rec.requestId]: Date.now() }, owner: owner(), day,
  })
}

/**
 * 서버의 오늘 추천 목록(GET /api/outfits/today)에 이 기기의 묶음을 맞춘다 (queries/outfits.ts의 useTodayOutfits가 받을 때마다 부름).
 * - 목록과 순서는 서버를 따른다. 다른 기기에서 받은 추천도 여기서 들어온다
 * - 서버 목록에 없는 이 기기의 추천은 '조회를 보낸 뒤(sentAt 이후)에 받은 것'만 뒤에 남긴다: 그런 추천은 조회 응답에 아직 없을 수 있어서
 *   (지우면 방금 받은 카드가 사라진다). 받은 뒤 조회를 다시 하므로(useRecommend) 곧 서버 목록에 들어온다.
 *   그 밖의 추천은 버린다 (리뷰 #243-1): 어제 추천이 오늘 날짜로 남은 경우, 서버가 옷 0벌로 준 추천(server.ids에는 있음)이 다시 살아나는 경우
 * - 서버 목록과 남길 추천이 모두 없으면 빈 묶음으로 적는다 (남은 묶음을 그대로 두면 서버에 없는 추천이 계속 보인다)
 * - 조회 응답에 없는 값(roles: 겹쳐 입기 안·밖)은 이 기기에 같은 추천이 있으면 그 값을 쓴다. 가상 피팅이 roles를 쓴다(api/fitting.ts)
 * - 고른 추천(picked)은 서버 값이 있으면 그것, 없으면 이 기기 값 (고르기 직후 조회가 먼저 끝난 경우)
 * - 보던 추천은 이 기기 값을 쓴다 (다른 기기와 맞출 필요 없음). 앞에 다른 기기 추천이 끼어 순서가 밀리므로 번호가 아니라
 *   같은 추천(requestId)을 찾아 번호를 다시 잡는다
 */
export function syncTodayRecs(server: TodayOutfits, sentAt: number, day: string = todayDateKey()) {
  const cur = loadTodayRecs(day)
  const mine = new Map(cur.recs.map((r) => [r.requestId, r]))
  const fromServer = server.recs.map((r) => {
    const local = mine.get(r.requestId)
    return local ? { ...r, roles: local.roles, template: local.template, modelVersion: local.modelVersion } : r
  })
  const onServer = new Set(server.ids)
  const recs = [...fromServer, ...cur.recs.filter((r) => !onServer.has(r.requestId) && (cur.addedAt[r.requestId] ?? 0) >= sentAt)]
  const ids = new Set(recs.map((r) => r.requestId))
  const picked = server.picked ?? (cur.picked && ids.has(cur.picked) ? cur.picked : null)
  const seen = cur.recs[cur.idx]?.requestId
  const idx = seen ? Math.max(0, recs.findIndex((r) => r.requestId === seen)) : 0
  const addedAt = Object.fromEntries(Object.entries(cur.addedAt).filter(([id]) => ids.has(id)))
  writeStored({ recs, idx, picked, styles: { ...cur.styles, ...server.styles }, addedAt, owner: owner(), day })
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

/** 지금 로그인한 계정을 알려 준다 (Layout.tsx가 /me를 받은 뒤). 저장된 추천이 다른 계정 것이면 지운다 */
export function setTodayRecsOwner(id: string) {
  try {
    const v = readStored()
    if (v && v.owner !== id) localStorage.removeItem(KEY)
    localStorage.setItem(OWNER_KEY, id)
  } catch { /* 저장이 막혀 있으면 할 일이 없다 */ }
}
