// 캘린더·저장한 코디 요청 (BE '캘린더·저장 코디 FE 연동 명세' 12/1, closet-service).
// 캘린더는 날짜별로 입은(입을) 옷 기록이고, 저장한 코디는 다시 쓸 조합이다. 한쪽을 다른 쪽으로 복사할 수 있지만
// 복사한 뒤 고치거나 지워도 서로 반영되지 않는다.
//  캘린더   GET    /api/calendar?month=YYYY-MM     월 보기 (기록 있는 날만, 날짜순)
//           GET    /api/calendar/{YYYY-MM-DD}      하루 상세 (기록이 없으면 404)
//           PUT    /api/calendar/{YYYY-MM-DD}      하루 등록·통째로 교체 (저장한 코디 id 또는 옷 id 목록 중 하나)
//           DELETE /api/calendar/{YYYY-MM-DD}      하루 지우기
//  저장 코디 GET    /api/saved-outfits              목록 (최근 저장 순)
//           POST   /api/saved-outfits              그날 캘린더 구성({ calendarDate }) 또는 오늘 받은 추천({ requestId })을 새 저장 코디로
//           PUT    /api/saved-outfits/{id}         옷 구성을 통째로 교체 (id·저장 시각은 그대로)
//           DELETE /api/saved-outfits/{id}         지우기 (다시 지우면 404)
// 공통 규칙
//  - 모두 로그인 세션 쿠키가 필요하다(closetFetch가 붙인다). 사용자 id는 보내지 않는다. GET은 CSRF 토큰이 필요 없다
//  - 쓰기(POST·PUT·DELETE)는 CSRF 토큰을 붙이고, 403이면 /api/auth/me로 토큰을 새로 받아 한 번만 다시 보낸다
//  - id(옷·저장 코디)는 숫자로 바꾸지 않고 문자열 그대로 쓴다. 저장 코디 id(savedOutfitId)는 옷 id·추천 id와 다른 값이다
//  - 날짜는 YYYY-MM-DD, 월은 YYYY-MM. status(WORN·PLANNED)는 서버가 한국 시간으로 정한 값을 그대로 쓴다 (앱에서 다시 판단하지 않음)
//  - 204·201 외의 결과는 상태 코드로만 나눠 처리한다 (명세: 오류 JSON 모양에 기대지 않음)
//  - 저장 POST는 같은 요청도 매번 새 코디를 만들므로 자동으로 다시 보내지 않는다 (403 재시도는 서버가 처리 전에 거절한 경우라 괜찮다)
//  - 기본 옷(목업, 12/3 BE 81f4013·#186): 추천으로 저장·선택한 저장 코디와 캘린더에는 기본 옷도 담긴다. 목록·하루 응답에서 옷마다 mock: true,
//    id는 'mock:…', 사진은 /api/closet/mockup?key=…로 온다. 캘린더 하루 교체(PUT /api/calendar/{date})는 남길 기본 옷의 'mock:…' id도 함께 보내야 하며,
//    요청에 담은 목록으로 내 옷·기본 옷을 통째로 바꾼다 (기본 옷만 남기는 것도 가능). 저장 코디 교체(PUT /api/saved-outfits/{id})는 내 옷 id만 받는다
// VITE_MOCK_CLOSET=true면 서버를 부르지 않고 이 파일 안의 가짜 캘린더·저장 코디를 쓴다 (새로고침하면 처음으로 돌아감)
import { ApiError } from './error'
import { CLOSET_URL, MOCK, closetFetch, mock } from './client'
import { fetchMe } from './auth'

/** 서버가 정한 날짜 상태: 오늘·지난날 WORN, 앞날 PLANNED (한국 시간 기준). 실제로 입었는지 확정한 뜻은 아니다 */
export type CalendarStatus = 'WORN' | 'PLANNED'

/** 월 보기의 하루. previewUrl: 대표 사진 주소(<img src>에 바로 씀). 사진이 없으면 null (날짜는 남는다) */
export type CalendarDay = { date: string; status: CalendarStatus; previewUrl: string | null }
/** 월 보기. days에는 기록 있는 날만 날짜순으로 온다 (빈 달은 빈 배열) */
export type CalendarMonth = { month: string; days: CalendarDay[] }

/** 하루·저장 코디에 든 옷 한 벌. id: 서버 옷 id 문자열(기본 옷은 'mock:…'). previewUrl: 사진 주소, 없거나 숨긴 옷이면 null.
 *  mock: 기본 옷(목업)이면 true. 추천에서 온 저장 코디·캘린더에 올 수 있다. 화면에서 만드는 옷(입은 기록 고치기의 '더하기')은 내 옷이라 생략한다 */
export type OutfitPiece = { id: string; name: string | null; category: string; previewUrl: string | null; mock?: boolean }
/** 하루 상세: 그날의 전체 옷 구성 */
export type CalendarDetail = { date: string; status: CalendarStatus; items: OutfitPiece[] }
/** 저장한 코디. savedAt: 저장 시각(ISO 8601 UTC 문자열) */
export type SavedOutfit = { savedOutfitId: string; savedAt: string; items: OutfitPiece[] }

/** 하루 등록·교체에 보낼 값. 저장한 코디를 그날에 넣거나, 옷 id 목록을 직접 넣는다 (둘 중 정확히 하나) */
export type CalendarInput = { savedOutfitId: string } | { closetItemIds: string[] }

/** 요청을 기다리는 시간(밀리초) */
const TIMEOUT_MS = 10_000

/** 명세 4장의 상태 코드별 안내 문구. 같은 코드라도 요청마다 뜻이 조금 달라 부르는 곳에서 바꿀 수 있게 기본값만 둔다 */
const ERRORS: Record<number, [string, string]> = {
  400: ['INVALID_REQUEST', '요청 값이 올바르지 않아요'],
  401: ['UNAUTHORIZED', '로그인하면 캘린더와 저장한 코디를 볼 수 있어요'],
  403: ['FORBIDDEN', '요청을 보내지 못했어요. 새로고침한 뒤 다시 해 주세요'],
  404: ['NOT_FOUND', '이미 없거나 찾을 수 없는 기록이에요'],
  409: ['CONFLICT', '옮길 수 있는 옷이 없어요. 옷 구성을 확인해 주세요'],
  413: ['TOO_LARGE', '요청이 너무 커요'],
  415: ['UNSUPPORTED_TYPE', '요청을 보내지 못했어요'],
  503: ['DB_UNAVAILABLE', '잠시 후 다시 시도해 주세요'],
}
/** 상태 코드로 ApiError를 만든다. 표에 없는 코드는 일반 문구 */
const calendarError = (status: number) => {
  const [code, message] = ERRORS[status] ?? [`HTTP_${status}`, '캘린더를 처리하지 못했어요']
  return new ApiError(status, code, message)
}
/** 서버 응답이 약속과 다를 때. 502와 같은 뜻이라 화면은 '잠시 후 다시' 안내를 보여 준다 */
const badResponse = () => new ApiError(502, 'BAD_RESPONSE', '캘린더를 불러오지 못했어요. 잠시 후 다시 시도해 주세요')

const isText = (v: unknown): v is string => typeof v === 'string' && v !== ''
/** 사진 상대 경로를 <img src>에 쓸 주소로. closet-service 주소(CLOSET_URL)에 붙인다. 같은 출처면 그대로 써도 세션 쿠키가 간다 */
const previewSrc = (v: unknown): string | null => !isText(v) ? null : /^https?:\/\//.test(v) ? v : `${CLOSET_URL}${v}`
const isStatus = (v: unknown): v is CalendarStatus => v === 'WORN' || v === 'PLANNED'

// ---- 보내기 전 값 검사: 서버가 400으로 거절할 값은 보내지 않는다 ----
/** 실제 있는 날짜인 YYYY-MM-DD인지 (2월 30일 같은 날은 거름) */
function isDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const [y, m, d] = v.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d
}
/** YYYY-MM(01~12)인지 */
const isMonth = (v: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v)
/** 양의 정수 id 문자열인지: 부호·공백·앞자리 0 없이 1 ~ 9223372036854775807 */
function isId(v: string): boolean {
  if (!/^[1-9]\d{0,18}$/.test(v)) return false
  return v.length < 19 || v <= '9223372036854775807'
}
/** 기본 옷(목업) id 문자열인지: 'mock:' 뒤에 공백 없는 키가 이어진다 (예: 'mock:bottom/slacks_black') */
const isMockId = (v: string) => /^mock:\S+$/.test(v)
const invalid = (message: string) => new ApiError(400, 'INVALID_REQUEST', message)
/** 옷 id 목록 검사: 1벌 이상, 모두 올바른 id, 겹치지 않음 (빈 배열은 삭제가 아니라 400이다).
 *  allowMock: 캘린더 PUT은 기본 옷('mock:…') id를 함께 받지만, 저장 코디 PUT은 내 옷 id만 받는다(BE가 400) */
function checkItemIds(ids: string[], allowMock = false) {
  if (!ids.length) throw invalid('옷을 1벌 이상 골라 주세요')
  const valid = (v: string) => isId(v) || (allowMock && isMockId(v))
  if (!ids.every(valid) || new Set(ids).size !== ids.length) throw invalid('옷 목록이 올바르지 않아요')
}

// ---- 응답 읽기 ----
/** 응답 본문을 JSON 객체로 읽는다. JSON이 아니거나 객체가 아니면 잘못된 응답 */
async function readObject(res: Response): Promise<Record<string, unknown>> {
  let raw: unknown
  try { raw = await res.json() } catch { raw = null }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badResponse()
  return raw as Record<string, unknown>
}
/** 옷 목록을 읽는다. 옷마다 id·종류가 있어야 한다 */
function toPieces(v: unknown): OutfitPiece[] {
  if (!Array.isArray(v)) throw badResponse()
  return v.map((x) => {
    const it = (x ?? {}) as Record<string, unknown>
    if (!isText(it.id) || !isText(it.category)) throw badResponse()
    return { id: it.id, name: isText(it.name) ? it.name : null, category: it.category, previewUrl: previewSrc(it.previewUrl), mock: it.mock === true }
  })
}

/** GET 요청. 실패하면 상태 코드로 ApiError (DB 장애 503을 빈 목록으로 보지 않는다) */
async function get(path: string): Promise<Response> {
  const res = await closetFetch(path, { timeoutMs: TIMEOUT_MS })
  if (!res.ok) throw calendarError(res.status)
  return res
}
/** 쓰기 요청. 403이면 /me로 CSRF 토큰을 새로 받아 한 번만 다시 보낸다. /me가 로그인 안 됨이면 401 */
async function write(path: string, method: 'POST' | 'PUT' | 'DELETE', body?: unknown): Promise<Response> {
  const init = { method, timeoutMs: TIMEOUT_MS, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }
  const send = () => closetFetch(path, init)
  let res = await send()
  if (res.status === 403) {
    if (!(await fetchMe())) throw calendarError(401)
    res = await send()
  }
  return res
}
/** 204만 성공으로 본다 (본문이 없어 json()을 부르지 않는다) */
async function expect204(res: Promise<Response>): Promise<void> {
  const r = await res
  if (r.status !== 204) throw calendarError(r.status)
}

// ---- 가짜 데이터 (VITE_MOCK_CLOSET=true) ----
/** 가짜 옷. api/items.ts의 가짜 옷장과 같은 id·이름·종류 (옷장의 '빠뜨린 옷 더하기'와 맞추려고) */
const MOCK_PIECES: Record<string, { name: string; category: string }> = {
  101: { name: '화이트 셔츠', category: '상의' }, 102: { name: '카멜 코트', category: '아우터' },
  103: { name: '블랙 슬랙스', category: '하의' }, 104: { name: '아이보리 니트', category: '상의' },
}
/** 한국 시간 기준 날짜 (YYYY-MM-DD). 서버가 WORN·PLANNED를 한국 시간으로 정하는 것을 흉내 낸다 */
const kstDate = (offsetDays = 0) => new Date(Date.now() + offsetDays * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })
/** 가짜 캘린더: 날짜 → 옷 id 목록. 처음에는 이틀 전 입은 날과 사흘 뒤 입을 날 하나씩 */
const mockDays = new Map<string, string[]>([[kstDate(-2), ['104', '103']], [kstDate(3), ['101', '103', '102']]])
/** 가짜 저장 코디 (최근 저장이 앞). ids: 내 옷, mockups: 기본 옷 (추천으로 저장할 때만 생김) */
let mockSaved: { id: string; savedAt: string; ids: string[]; mockups?: OutfitPiece[] }[] = [{ id: '1', savedAt: new Date(Date.now() - 86_400_000).toISOString(), ids: ['101', '103'] }]
let mockSeq = 1
const mockStatus = (date: string): CalendarStatus => date <= kstDate() ? 'WORN' : 'PLANNED'
/** 기본 옷 폴더 → 종류 ('mock:bottom/slacks_black'의 bottom). 가짜 데이터에서 기본 옷 id만으로 종류를 보여 주려고 쓴다 */
const MOCK_FOLDER_CAT: Record<string, string> = { top: '상의', layer: '덧입기', bottom: '하의', outer: '아우터', dress: '원피스' }
/** 기본 옷 파일 이름 → 세부 종류 이름 (ml/ml/mockups.py CATALOG와 같음). 가짜 데이터에서 '기본 블랙 슬랙스'처럼 이름을 보여 주려고 쓴다 */
const MOCK_SUB: Record<string, string> = {
  tshirt: '티셔츠', shirt: '셔츠', blouse: '블라우스', knit: '니트', sweatshirt: '맨투맨', hoodie: '후드', bustier: '뷔스티에', vest: '조끼',
  cardigan: '카디건', denim: '데님', slacks: '슬랙스', wide_pants: '와이드 팬츠', skirt: '스커트', cargo: '카고 팬츠', training: '트레이닝 팬츠',
  leggings: '레깅스', shorts: '반바지', jacket: '재킷', coat: '코트', padding: '패딩', jumper: '점퍼', dress: '원피스', shirt_dress: '셔츠 원피스', knit_dress: '니트 원피스',
}
/** 가짜 기본 옷 한 벌: 'mock:bottom/slacks_black' → 종류 하의, 이름 '기본 블랙 슬랙스' */
function mockMockup(id: string): OutfitPiece {
  const [folder = '', file = ''] = id.slice(5).split('/')
  const at = file.lastIndexOf('_'), sub = MOCK_SUB[file.slice(0, at)], color = { white: '화이트', black: '블랙' }[file.slice(at + 1)]
  return { id, name: sub ? `기본 ${color ? `${color} ` : ''}${sub}` : null, category: MOCK_FOLDER_CAT[folder] ?? '상의', previewUrl: null, mock: true }
}
const mockPieces = (ids: string[]): OutfitPiece[] => ids.map((id) => id.startsWith('mock:')
  ? mockMockup(id)
  : { id, name: MOCK_PIECES[id]?.name ?? `옷 ${id}`, category: MOCK_PIECES[id]?.category ?? '상의', previewUrl: null })
/** 가짜 추천 선택(api/outfits.ts)이 오늘 캘린더를 이 옷들로 바꿀 때 쓴다. 서버의 선택 API가 오늘 캘린더를 바꾸는 것을 흉내 낸다 */
export function mockSelectToday(ids: string[]) { mockDays.set(kstDate(), [...ids]) }

// ---- 캘린더 ----
/**
 * 한 달의 기록을 불러온다 (GET /api/calendar?month=YYYY-MM). month는 꼭 넣는다 (서버에 기본값 없음).
 * 기록 있는 날만 날짜순으로 오고, 빈 달은 days가 빈 배열이다
 */
export async function getCalendarMonth(month: string): Promise<CalendarMonth> {
  if (!isMonth(month)) throw invalid('달이 올바르지 않아요')
  if (MOCK.closet) {
    const days = [...mockDays].filter(([d]) => d.startsWith(month)).sort(([a], [b]) => a.localeCompare(b))
      .map(([date]) => ({ date, status: mockStatus(date), previewUrl: null }))
    return mock({ month, days })
  }
  const raw = await readObject(await get(`/api/calendar?${new URLSearchParams({ month })}`))
  if (!Array.isArray(raw.days)) throw badResponse()
  const days = raw.days.map((x): CalendarDay => {
    const d = (x ?? {}) as Record<string, unknown>
    if (!isText(d.date) || !isStatus(d.status)) throw badResponse()
    return { date: d.date, status: d.status, previewUrl: previewSrc(d.previewUrl) }
  })
  return { month: isText(raw.month) ? raw.month : month, days }
}

/**
 * 하루의 옷 구성을 불러온다 (GET /api/calendar/{YYYY-MM-DD}).
 * 그날 기록이 없으면(404) 오류 대신 null을 돌려준다. 그 밖의 실패는 ApiError
 */
export async function getCalendarDay(date: string): Promise<CalendarDetail | null> {
  if (!isDate(date)) throw invalid('날짜가 올바르지 않아요')
  if (MOCK.closet) { const ids = mockDays.get(date); return mock(ids ? { date, status: mockStatus(date), items: mockPieces(ids) } : null) }
  const res = await closetFetch(`/api/calendar/${date}`, { timeoutMs: TIMEOUT_MS })
  if (res.status === 404) return null
  if (!res.ok) throw calendarError(res.status)
  const raw = await readObject(res)
  if (!isStatus(raw.status)) throw badResponse()
  return { date: isText(raw.date) ? raw.date : date, status: raw.status, items: toPieces(raw.items) }
}

/**
 * 하루에 옷 구성을 넣는다 (PUT /api/calendar/{YYYY-MM-DD}). 그날 기록이 없으면 새로 만들고, 있으면 통째로 바꾼다.
 * - { savedOutfitId }: 저장한 코디의 옷 구성을 그날로 복사 (빈 구성·쓸 수 없는 구성이면 409)
 * - { closetItemIds }: 옷 id 목록을 직접 넣는다. 일부만 바꿀 때도 남길 옷(기본 옷 'mock:…' 포함) 전체를 보낸다.
 *   내 확정된 옷과 기본 옷을 넣을 수 있고(기본 옷만 남기는 것도 가능), 숨긴 옷은 그날에 이미 있던 것만 남길 수 있다
 * 성공은 204. 화면은 끝난 뒤 그 달·그날을 다시 불러온다
 */
export async function setCalendarDay(date: string, input: CalendarInput): Promise<void> {
  if (!isDate(date)) throw invalid('날짜가 올바르지 않아요')
  let body: CalendarInput
  if ('savedOutfitId' in input) {
    if (!isId(input.savedOutfitId)) throw invalid('저장한 코디가 올바르지 않아요')
    body = { savedOutfitId: input.savedOutfitId }
  } else {
    checkItemIds(input.closetItemIds, true)
    body = { closetItemIds: [...input.closetItemIds] }
  }
  if (MOCK.closet) {
    // 저장한 코디를 넣으면 기본 옷까지 복사하고, 옷 id 목록으로 고치면 기본 옷을 포함해 보낸 목록으로 그날 구성을 통째로 바꾼다 (BE #186과 같은 동작)
    const saved = 'savedOutfitId' in body ? mockSaved.find((o) => o.id === body.savedOutfitId) : undefined
    const ids = 'savedOutfitId' in body ? saved && [...saved.ids, ...(saved.mockups ?? []).map((m) => m.id)]
      : [...body.closetItemIds]
    if (!ids) throw calendarError(404)
    mockDays.set(date, ids); return mock(undefined)
  }
  await expect204(write(`/api/calendar/${date}`, 'PUT', body))
}

/** 하루 기록을 지운다 (DELETE /api/calendar/{YYYY-MM-DD}). 이미 없으면 404. 지운 날은 나중에 다시 넣을 수 있다 */
export async function deleteCalendarDay(date: string): Promise<void> {
  if (!isDate(date)) throw invalid('날짜가 올바르지 않아요')
  if (MOCK.closet) { if (!mockDays.delete(date)) throw calendarError(404); return mock(undefined) }
  await expect204(write(`/api/calendar/${date}`, 'DELETE'))
}

// ---- 저장한 코디 ----
/** 저장한 코디 목록 (GET /api/saved-outfits). 최근 저장 순. 없으면 빈 배열 */
export async function getSavedOutfits(): Promise<SavedOutfit[]> {
  if (MOCK.closet) return mock(mockSaved.map((o) => ({ savedOutfitId: o.id, savedAt: o.savedAt, items: [...mockPieces(o.ids), ...(o.mockups ?? [])] })))
  const raw = await readObject(await get('/api/saved-outfits'))
  if (!Array.isArray(raw.outfits)) throw badResponse()
  return raw.outfits.map((x): SavedOutfit => {
    const o = (x ?? {}) as Record<string, unknown>
    if (!isText(o.savedOutfitId) || !isText(o.savedAt)) throw badResponse()
    return { savedOutfitId: o.savedOutfitId, savedAt: o.savedAt, items: toPieces(o.items) }
  })
}

/**
 * 그날 캘린더의 옷 구성을 새 저장 코디로 만든다 (POST /api/saved-outfits, 201). 새 저장 코디 id를 돌려준다.
 * 같은 날을 다시 보내도 매번 새 코디가 생기므로, 화면은 저장하는 동안 버튼을 막고 자동으로 다시 보내지 않는다.
 * 그날 기록이 없으면 404, 빈 구성·쓸 수 없는 구성(내 옷 없이 기본 옷만 있는 날 포함)이면 409. 기본 옷만 있는 날은 화면(Calendar.tsx)이 보내기 전에 막는다
 */
export async function saveCalendarAsOutfit(calendarDate: string): Promise<string> {
  if (!isDate(calendarDate)) throw invalid('날짜가 올바르지 않아요')
  if (MOCK.closet) {
    const ids = mockDays.get(calendarDate)
    if (!ids) throw calendarError(404)
    // 서버처럼 내 옷이 한 벌도 없으면(기본 옷만 있으면) 409 (BE #186 SavedOutfitService)
    if (!ids.some((x) => !isMockId(x))) throw calendarError(409)
    const id = String(++mockSeq)
    mockSaved = [{ id, savedAt: new Date().toISOString(), ids: [...ids] }, ...mockSaved]
    return mock(id)
  }
  const res = await write('/api/saved-outfits', 'POST', { calendarDate })
  if (res.status !== 201) throw calendarError(res.status)
  const raw = await readObject(res)
  if (!isText(raw.savedOutfitId)) throw badResponse()
  return raw.savedOutfitId
}

/** 추천 id 모양(UUID). 이 모양이 아니면 서버가 400을 주므로 보내지 않는다 */
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * 오늘 받은 추천 코디를 새 저장 코디로 만든다 (POST /api/saved-outfits, 본문 { requestId }, 201). 새 저장 코디 id를 돌려준다 (12/3).
 * - 서버가 추천에 든 내 옷과 기본 옷(목업)을 함께 복사한다. 내 옷이 한 벌도 없으면 409 (화면은 보내기 전에 막는다)
 * - 내 옷·기본 옷 구성이 모두 같은 코디를 이미 저장했으면 409. 오늘 것이 아니거나 없는 추천이면 404
 * - 기본 옷 id는 보내지 않는다. 서버가 추천 기록에서 꺼낸다
 * - pieces: 가짜 데이터 상태(VITE_MOCK_CLOSET=true)에서만 쓰는 추천 옷 목록. 가짜 추천 기록은 api/outfits.ts에 있어서
 *   (그 파일이 이 파일을 불러오므로 거꾸로 불러오지 않으려고) 부르는 쪽이 넘긴다. 서버로는 보내지 않는다
 */
export async function saveRecommendationAsOutfit(requestId: string, pieces: OutfitPiece[]): Promise<string> {
  if (!REQUEST_ID.test(requestId)) throw invalid('저장할 추천이 올바르지 않아요. 새로 추천받아 주세요')
  if (MOCK.closet) {
    const ids = pieces.filter((p) => !p.mock).map((p) => p.id), mockups = pieces.filter((p) => p.mock)
    if (!ids.length) throw calendarError(409)
    const key = (a: string[]) => [...a].sort().join()
    if (mockSaved.some((o) => key(o.ids) === key(ids) && key((o.mockups ?? []).map((m) => m.id)) === key(mockups.map((m) => m.id)))) throw calendarError(409)
    const id = String(++mockSeq)
    mockSaved = [{ id, savedAt: new Date().toISOString(), ids, mockups }, ...mockSaved]
    return mock(id)
  }
  const res = await write('/api/saved-outfits', 'POST', { requestId })
  if (res.status !== 201) throw calendarError(res.status)
  const raw = await readObject(res)
  if (!isText(raw.savedOutfitId)) throw badResponse()
  return raw.savedOutfitId
}

/** 저장한 코디 고치기(PUT /api/saved-outfits/{id})의 상태 코드별 문구 (12/4). 캘린더 표(ERRORS)의 404·409는 이 요청에서 뜻이 달라 따로 둔다.
 *  BE 명세 '저장·수정·삭제 경계'(SavedOutfitRepository.lockReplacementItems):
 *  - 404: 없는 코디(다른 기기에서 지운 경우가 가장 흔함)·남의 코디, 내 옷이 아니거나 확정 전인 옷, 새로 넣는 지운 옷
 *  - 지운 옷(화면의 옷 삭제 = 서버는 숨김, disp_yn='N')이라도 이 코디에 원래 있던 것은 그대로 남길 수 있다(204)
 *  - 409: 다른 저장한 코디와 내 옷·기본 옷 구성이 모두 같음. 그 밖은 캘린더 표를 따른다 */
const savedEditError = (status: number) =>
  status === 404 ? new ApiError(404, 'NOT_FOUND', '코디가 이미 지워졌거나 쓸 수 없는 옷이 있어요. 목록을 다시 확인해 주세요')
    : status === 409 ? new ApiError(409, 'CONFLICT', '같은 구성으로 저장한 코디가 이미 있어요')
      : calendarError(status)

/**
 * 저장한 코디의 옷 구성을 통째로 바꾼다 (PUT /api/saved-outfits/{id}, 204). id와 저장 시각은 그대로다.
 * - 남길 내 옷 전체를 보낸다(closetItemIds). 기본 옷(목업)은 이 요청으로 바꿀 수 없어 서버가 그대로 둔다. 기본 옷 id를 넣으면 400이라 checkItemIds가 막는다
 * - 빈 목록·같은 옷 두 번은 400 (보내기 전에 막음). 지금 구성 그대로 보내도 204 (아무것도 안 바뀜)
 * - 없는 코디면 새로 만들지 않고 404. 404·409 문구는 savedEditError
 * - 화면: 캘린더 → 저장한 코디의 [수정] (pages/Calendar.tsx의 EditSaved, queries/calendar.ts의 useUpdateSavedOutfit)
 */
export async function updateSavedOutfit(savedOutfitId: string, closetItemIds: string[]): Promise<void> {
  if (!isId(savedOutfitId)) throw invalid('저장한 코디가 올바르지 않아요')
  checkItemIds(closetItemIds)
  if (MOCK.closet) {
    const o = mockSaved.find((x) => x.id === savedOutfitId)
    if (!o) throw calendarError(404)
    o.ids = [...closetItemIds]; return mock(undefined)
  }
  const res = await write(`/api/saved-outfits/${savedOutfitId}`, 'PUT', { closetItemIds: [...closetItemIds] })
  if (res.status !== 204) throw savedEditError(res.status)
}

/** 저장한 코디를 지운다 (DELETE /api/saved-outfits/{id}). 이미 그 코디를 넣어 둔 캘린더 날짜는 그대로 남는다. 다시 지우면 404 */
export async function deleteSavedOutfit(savedOutfitId: string): Promise<void> {
  if (!isId(savedOutfitId)) throw invalid('저장한 코디가 올바르지 않아요')
  if (MOCK.closet) {
    if (!mockSaved.some((o) => o.id === savedOutfitId)) throw calendarError(404)
    mockSaved = mockSaved.filter((o) => o.id !== savedOutfitId); return mock(undefined)
  }
  await expect204(write(`/api/saved-outfits/${savedOutfitId}`, 'DELETE'))
}
