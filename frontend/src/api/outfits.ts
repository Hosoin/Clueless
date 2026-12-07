// 코디 추천·선택 요청 (BE 'FE 전달 — 코디 추천·선택 API' 12/1 명세, 오늘 추천 조회는 BE #207·이슈 #191).
//  - POST /api/outfits/recommend            코디 추천을 하나 만든다. 한국 시간(KST) 하루 5회까지, 성공할 때만 횟수를 쓴다
//  - PUT  /api/outfits/{requestId}/selection 오늘 받은 추천 하나를 골라 서버의 오늘 캘린더에 반영한다 (저장한 코디에는 넣지 않는다)
//  - GET  /api/outfits/today                오늘(KST) 받은 추천 전부 + 남은 횟수. 다른 기기에서 받은 추천도 들어 있다 (12/4 연결)
// 추천·선택은 로그인 세션 쿠키와 CSRF 토큰이 필요하다(closetFetch가 붙인다). 조회(GET)는 세션만. 사용자 id나 Bearer 토큰은 보내지 않는다.
// 처리 규칙
//  - 403(CSRF 토큰 없음·틀림)이면 /api/auth/me로 토큰을 새로 받아 한 번만 다시 보낸다. 403은 서버가 처리 전에 거절한 것이라 횟수를 쓰지 않는다
//  - 그 밖의 실패(시간 초과·ML 오류 등)는 자동으로 다시 보내지 않는다. 추천 요청에는 멱등 키가 없어 다시 보내면 새 추천이 생기고 횟수를 또 쓴다
//  - 오류는 'HTTP 상태 + code'로 나눠 안내 문구를 고른다. 프록시 오류(415 등)는 JSON이 아닐 수 있어 code 없이도 처리한다
// VITE_MOCK_RECOMMENDATION=true면 서버를 부르지 않고 가짜 추천을 준다 (하루 5회 제한·선택도 흉내 낸다)
import { ApiError } from './error'
import { CLOSET_URL, MOCK, closetFetch, mock } from './client'
import { fetchMe } from './auth'
import { mockSelectToday } from './calendar'

/** 추천 요청에 보낼 수 있는 스타일 (명세의 6개). 안 보내면(null) 서버가 저장된 좋아하는 스타일을 쓴다 */
export const RECOMMEND_STYLES = ['미니멀', '클래식', '스트리트', '캐주얼', '페미닌', '스포티'] as const
export type RecommendStyle = typeof RECOMMEND_STYLES[number]

/** 추천 위치: 기상청 격자 (위·경도가 아니다). nx 1~149, ny 1~253 정수. api/region.ts의 Grid와 같은 모양 */
export type RecommendLocation = { nx: number; ny: number }

/**
 * 추천 코디에 든 옷 한 벌. 서버 칸 이름을 그대로 둔다 (명세: sub_category·color_hex·preview_url을 다른 이름으로 바꾸지 않는다).
 * - id: 서버 옷 id 문자열. 숫자로 바꾸지 않는다
 * - name·sub_category·color_hex: 없으면 null (화면이 대체 표시)
 * - preview_url: <img src>에 바로 쓸 수 있게 바꾼 주소 (세션 쿠키가 필요한 상대 경로에 CLOSET_URL을 붙임). 사진이 없으면 null
 */
export type RecommendItem = {
  id: string; name: string | null; category: string; sub_category: string | null
  color: string; color_hex: string | null; preview_url: string | null
}

/**
 * 추천 결과.
 * - requestId: 선택(selectOutfit)에 그대로 쓰는 UUID 문자열
 * - reasons: 추천 이유 문구 (빈 배열일 수 있음)
 * - remaining: 이번 추천을 저장한 뒤 오늘 남은 횟수. 마지막 성공 응답의 값이지 실시간 값이 아니다
 * - template·modelVersion: ML 정보 문자열 (고정된 값 목록이 아님)
 * - roles: 옷 id → '이너'·'겉'. 일부 옷은 역할이 없을 수 있다
 */
export type Recommendation = {
  requestId: string; items: RecommendItem[]; reasons: string[]; remaining: number
  template: string; roles: Record<string, string>; modelVersion: string
}

/** 추천은 ML을 거쳐 오래 걸릴 수 있어 넉넉히 기다린다(밀리초). 서버도 ML이 늦으면 504(ML_TIMEOUT)로 끝낸다.
 *  이 시간을 넘겨 앞에서 끊으면 서버에 저장됐는지 알 수 없으므로(횟수를 썼을 수 있음) 다시 보내지 않는다 */
const RECOMMEND_TIMEOUT_MS = 60_000
/** 선택 요청을 기다리는 시간(밀리초) */
const SELECT_TIMEOUT_MS = 15_000

/** 명세 4장의 HTTP 상태 + code별 안내 문구. 같은 상태라도 code에 따라 문구가 다르다 */
const OUTFIT_ERRORS: Record<string, string> = {
  INVALID_REQUEST: '추천 요청 값이 올바르지 않아요. 위치와 스타일을 확인해 주세요',
  REQUEST_TOO_LARGE: '추천 요청이 너무 커요',
  AUTH_REQUIRED: '로그인하면 코디를 추천받을 수 있어요',
  FORBIDDEN: '요청을 보내지 못했어요. 새로고침한 뒤 다시 해 주세요',
  RECOMMENDATION_NOT_FOUND: '오늘 받은 추천만 고를 수 있어요. 새로 추천받아 주세요',
  CLOSET_CHANGED: '옷장이 바뀌었어요. 다시 추천받아 주세요',
  EMPTY_CLOSET: '옷장에 옷을 등록하면 코디를 추천받을 수 있어요',
  NO_ELIGIBLE_ITEMS: '추천에 쓸 수 있는 옷이 없어요. 옷장의 추천 제외 설정을 확인해 주세요',
  TOO_MANY_ELIGIBLE_ITEMS: '추천에 쓸 옷이 너무 많아요. 500벌 이하로 줄여 주세요',
  NO_COMBINATION: '코디를 만들 수 있는 옷이 부족해요. 옷을 더 등록하거나 스타일을 바꿔 주세요',
  DAILY_LIMIT_REACHED: '오늘 추천을 모두 받았어요. 내일 다시 받을 수 있어요',
  ML_BAD_RESPONSE: '추천이 잠시 안 돼요. 잠시 후 다시 시도해 주세요',
  ML_TIMEOUT: '추천이 늦어지고 있어요. 잠시 후 다시 시도해 주세요',
  ML_UNAVAILABLE: '추천 서비스를 잠시 쓸 수 없어요',
  DB_UNAVAILABLE: '추천 서비스를 잠시 쓸 수 없어요',
  INVALID_CLOSET_DATA: '추천 서비스를 잠시 쓸 수 없어요',
  SERVICE_UNAVAILABLE: '추천 서비스를 잠시 쓸 수 없어요',
}

/** code가 없을 때(JSON이 아닌 오류 등) 상태 코드만으로 고르는 문구 */
const STATUS_TEXT: Record<number, [string, string]> = {
  400: ['INVALID_REQUEST', OUTFIT_ERRORS.INVALID_REQUEST],
  401: ['AUTH_REQUIRED', OUTFIT_ERRORS.AUTH_REQUIRED],
  403: ['FORBIDDEN', OUTFIT_ERRORS.FORBIDDEN],
  404: ['RECOMMENDATION_NOT_FOUND', OUTFIT_ERRORS.RECOMMENDATION_NOT_FOUND],
  409: ['CLOSET_CHANGED', OUTFIT_ERRORS.CLOSET_CHANGED],
  413: ['REQUEST_TOO_LARGE', OUTFIT_ERRORS.REQUEST_TOO_LARGE],
  415: ['HTTP_415', '추천 요청을 보내지 못했어요'],
  429: ['DAILY_LIMIT_REACHED', OUTFIT_ERRORS.DAILY_LIMIT_REACHED],
}

/** 실패한 응답을 ApiError로 바꾼다. 본문의 code를 먼저 보고, 없거나 모르는 code면 상태 코드로 고른다 */
async function outfitError(res: Response): Promise<ApiError> {
  let code: string | null = null
  try {
    const raw: unknown = await res.json()
    if (raw && typeof raw === 'object' && typeof (raw as { code?: unknown }).code === 'string') code = (raw as { code: string }).code
  } catch { /* JSON이 아닌 오류 응답(프록시 등) */ }
  if (code && OUTFIT_ERRORS[code]) return new ApiError(res.status, code, OUTFIT_ERRORS[code])
  const [c, m] = STATUS_TEXT[res.status] ?? [`HTTP_${res.status}`, '추천을 처리하지 못했어요. 잠시 후 다시 시도해 주세요']
  return new ApiError(res.status, c, m)
}

/** 서버 응답이 약속과 다를 때. 502와 같은 뜻이라 화면은 '잠시 후 다시' 안내를 보여 준다 */
const badResponse = () => new ApiError(502, 'BAD_RESPONSE', '추천을 불러오지 못했어요. 잠시 후 다시 시도해 주세요')

const isText = (v: unknown): v is string => typeof v === 'string' && v !== ''
/** 문자열이거나 null. 다른 모양이면 null로 본다 */
const textOrNull = (v: unknown): string | null => isText(v) ? v : null
/** 사진 상대 경로를 <img src>에 쓸 주소로. 같은 출처면 그대로 써도 세션 쿠키가 간다 (CLOSET_URL이 비어 있음) */
export const previewSrc = (v: unknown): string | null => !isText(v) ? null : /^https?:\/\//.test(v) ? v : `${CLOSET_URL}${v}`

/** 추천 응답을 검사해 Recommendation으로 바꾼다. 꼭 있어야 할 값(requestId, 옷 1벌 이상, 옷의 id·종류·색, remaining)이 없으면 잘못된 응답 */
function toRecommendation(raw: unknown): Recommendation {
  if (!raw || typeof raw !== 'object') throw badResponse()
  const r = raw as Record<string, unknown>
  if (!isText(r.requestId) || !Array.isArray(r.items) || !r.items.length || typeof r.remaining !== 'number') throw badResponse()
  const items = r.items.map((v): RecommendItem => {
    const it = (v ?? {}) as Record<string, unknown>
    if (!isText(it.id) || !isText(it.category) || !isText(it.color)) throw badResponse()
    return {
      id: it.id, name: textOrNull(it.name), category: it.category, sub_category: textOrNull(it.sub_category),
      color: it.color, color_hex: textOrNull(it.color_hex), preview_url: previewSrc(it.preview_url),
    }
  })
  const roles: Record<string, string> = {}
  if (r.roles && typeof r.roles === 'object') for (const [k, v] of Object.entries(r.roles)) if (isText(v)) roles[k] = v
  return {
    requestId: r.requestId, items, remaining: r.remaining, roles,
    reasons: Array.isArray(r.reasons) ? r.reasons.filter(isText) : [],
    template: isText(r.template) ? r.template : '', modelVersion: isText(r.modelVersion) ? r.modelVersion : '',
  }
}

// ---- 가짜 데이터 (VITE_MOCK_RECOMMENDATION=true) ----
/** 가짜 추천에 쓰는 옷. api/items.ts의 가짜 옷장(VITE_MOCK_CLOSET)과 같은 id·이름이라 캘린더 가짜 데이터와도 맞는다 */
const MOCK_ITEMS: RecommendItem[] = [
  { id: '104', name: '아이보리 니트', category: '상의', sub_category: '니트', color: '아이보리', color_hex: '#F1E9D6', preview_url: null },
  { id: '101', name: '화이트 셔츠', category: '상의', sub_category: '셔츠', color: '화이트', color_hex: '#FFFDF7', preview_url: null },
  { id: '103', name: '블랙 슬랙스', category: '하의', sub_category: '슬랙스', color: '블랙', color_hex: '#1E2235', preview_url: null },
  { id: '102', name: '카멜 코트', category: '아우터', sub_category: '코트', color: '카멜', color_hex: null, preview_url: null },
]
/** 한국 시간 기준 오늘 (YYYY-MM-DD) */
const kstToday = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })
/** 가짜 추천 기록을 남겨 두는 이 기기 저장소 키 (가짜 데이터일 때만 씀) */
const MOCK_KEY = 'clueless.mockRecs'
/** 가짜 추천 기록을 읽는다. 진짜 서버가 DB에 오늘 추천을 남기는 것처럼, 새로고침해도 오늘 받은 추천을 고르거나 저장할 수 있게
 *  이 기기에 둔다 (12/3: 메모리에만 두니 새로고침 뒤 카드의 저장·입을래요가 '오늘 받은 추천만 고를 수 있어요'로 실패했다) */
function readMock(): { day: string; used: number; issued: [string, string[]][] } {
  try { const v = JSON.parse(localStorage.getItem(MOCK_KEY) ?? 'null'); if (v && typeof v.day === 'string' && Array.isArray(v.issued)) return v } catch { /* 없거나 깨졌으면 새로 */ }
  return { day: '', used: 0, issued: [] }
}
const saved0 = readMock()
/** 가짜 추천을 만든 날(KST)과 그날 받은 횟수. 날이 바뀌면 다시 5회 */
let mockDay = saved0.day, mockUsed = saved0.used
/** 오늘 받은 가짜 추천: id → 든 옷 id (선택은 오늘 받은 것만 되고, 고르면 가짜 캘린더의 오늘이 이 옷들로 바뀐다) */
const mockIssued = new Map<string, string[]>(saved0.issued)
/** 가짜 추천 기록을 이 기기에 적어 둔다 (mockRecommend가 추천을 만들 때마다) */
function writeMock() {
  try { localStorage.setItem(MOCK_KEY, JSON.stringify({ day: mockDay, used: mockUsed, issued: [...mockIssued] })) } catch { /* 저장이 막혀도 이번 화면에서는 동작한다 */ }
}
/** 가짜 추천: 상의 하나 + 하의 + (번갈아) 코트. 스타일은 이유 문구에만 넣는다 */
function mockRecommend(style: RecommendStyle | null): Promise<Recommendation> {
  const today = kstToday()
  if (mockDay !== today) { mockDay = today; mockUsed = 0; mockIssued.clear() }
  if (mockUsed >= 5) return Promise.reject(new ApiError(429, 'DAILY_LIMIT_REACHED', OUTFIT_ERRORS.DAILY_LIMIT_REACHED))
  mockUsed++
  const top = MOCK_ITEMS[mockUsed % 2], items = [top, MOCK_ITEMS[2], ...(mockUsed % 2 ? [MOCK_ITEMS[3]] : [])]
  const requestId = crypto.randomUUID()
  mockIssued.set(requestId, items.map((it) => it.id))
  writeMock()
  return mock({
    requestId, items, remaining: 5 - mockUsed, template: '가짜 템플릿', modelVersion: '가짜',
    reasons: [`${style ? `${style} 스타일로 ` : ''}오늘 날씨에 맞춰 골랐어요 (가짜 추천 ${mockUsed}번째)`],
    roles: Object.fromEntries(items.map((it) => [it.id, it.category === '아우터' ? '겉' : '이너'])),
  }, 600)
}

/** 쓰기 요청을 보내고, 403이면 /me로 CSRF 토큰을 새로 받아 한 번만 다시 보낸다. /me가 로그인 안 됨이면 401로 알린다.
 *  가상 피팅 요청(api/fitting.ts)도 같은 규칙이라 내보내 같이 쓴다 */
export async function sendWithCsrf(send: () => Promise<Response>): Promise<Response> {
  let res = await send()
  if (res.status === 403) {
    if (!(await fetchMe())) throw new ApiError(401, 'AUTH_REQUIRED', OUTFIT_ERRORS.AUTH_REQUIRED)
    res = await send()
  }
  return res
}

/**
 * 코디를 하나 추천받는다 (POST /api/outfits/recommend).
 * - location: 기상청 격자 { nx, ny } (정수). style: 6개 중 하나. 안 주면(null·생략) 본문에서 빼서 서버가 저장된 좋아하는 스타일을 쓴다
 * - 본문에는 location·style 말고 다른 칸을 넣지 않는다 (서버가 추가 키를 400으로 거절)
 * - 성공하면 Recommendation. 실패하면 ApiError (예: 429 DAILY_LIMIT_REACHED면 오늘은 더 못 받음)
 * - 자동으로 다시 보내지 않는다. 다시 받을지는 사용자가 정한다
 */
export async function recommendOutfit(location: RecommendLocation, style: RecommendStyle | null = null): Promise<Recommendation> {
  if (MOCK.recommendation) return mockRecommend(style)
  const body: { location: RecommendLocation; style?: RecommendStyle } = { location: { nx: location.nx, ny: location.ny } }
  if (style) body.style = style
  const res = await sendWithCsrf(() => closetFetch('/api/outfits/recommend', { method: 'POST', body: JSON.stringify(body), timeoutMs: RECOMMEND_TIMEOUT_MS }))
  if (!res.ok) throw await outfitError(res)
  let raw: unknown
  try { raw = await res.json() } catch { throw badResponse() }
  return toRecommendation(raw)
}

/**
 * 오늘 받은 추천 목록 (GET /api/outfits/today를 화면용으로 바꾼 것).
 * - recs: 받은 순서(서버 recommendedAt 오름차순). Recommendation 모양에 맞추되, 조회 응답에 없는 값은 비워 둔다
 *   (roles {}, template·modelVersion ''). remaining은 '그 추천을 받은 뒤 남은 횟수'(limit - 순번)로 채우되 서버 remaining보다 크지 않게 한다.
 *   홈은 마지막 추천의 remaining을 남은 횟수로 읽는데(Home.tsx), 맨 뒤 추천들이 옷 0벌로 빠지면 순번만으로는 실제보다 많아져서다
 *   (리뷰 #243-3: 서버 [r1, r2, r3(옷 0벌)]·remaining 2인데 '남은 3번'으로 보였다)
 * - ids: 서버가 준 모든 추천의 requestId (옷 0벌이라 recs에서 뺀 것까지). 이 기기에만 있는 추천인지 가릴 때 쓴다(todayRecs.ts의 syncTodayRecs).
 *   옷 0벌 추천을 빼고 가리면, 이 기기에 남은 같은 추천이 '서버에 없는 것'으로 다시 붙어 지운 옷과 함께 살아났다 (리뷰 #243-1)
 * - styles: requestId → 받을 때 고른 스타일 (서버 style, '추천'으로 받았으면 null)
 * - picked: 오늘 코디로 고른 추천(selected=true)의 requestId. 하루에 하나만 고를 수 있다(서버가 다른 것을 N으로 바꿈). 없으면 null
 * - remaining: 오늘 남은 추천 횟수 (서버 값. 옷을 지워 목록에서 빠진 추천도 횟수는 쓴 것으로 센다)
 */
export type TodayOutfits = { remaining: number; recs: Recommendation[]; ids: string[]; styles: Record<string, string | null>; picked: string | null }

/** 조회를 기다리는 시간(밀리초). 홈에 들어올 때 부르므로 오래 기다리지 않는다(실패하면 이 기기에 남은 추천을 그대로 보여 줌) */
const TODAY_TIMEOUT_MS = 10_000

/** 오늘 추천 조회 응답을 검사해 TodayOutfits로. limit·remaining·recommendations가 없으면 잘못된 응답 */
function toTodayOutfits(raw: unknown): TodayOutfits {
  if (!raw || typeof raw !== 'object') throw badResponse()
  const r = raw as Record<string, unknown>
  if (typeof r.limit !== 'number' || typeof r.remaining !== 'number' || !Array.isArray(r.recommendations)) throw badResponse()
  const limit = r.limit, remaining = Math.max(0, r.remaining)
  const recs: Recommendation[] = [], ids: string[] = [], styles: Record<string, string | null> = {}
  let picked: string | null = null
  r.recommendations.forEach((v, i) => {
    const e = (v ?? {}) as Record<string, unknown>
    if (!isText(e.requestId)) throw badResponse()
    ids.push(e.requestId)
    // 옷은 추천 응답과 칸이 같다. 다만 조회는 지금 옷장 값을 다시 읽어 주므로 색이 빈 옷이 있을 수 있어(목업 등) 색은 없으면 ''로 둔다.
    // id·종류가 없는 옷만 뺀다 (추천 전체를 버리면 다른 옷까지 안 보여서)
    const items = (Array.isArray(e.items) ? e.items : []).flatMap((x): RecommendItem[] => {
      const it = (x ?? {}) as Record<string, unknown>
      if (!isText(it.id) || !isText(it.category)) return []
      return [{
        id: it.id, name: textOrNull(it.name), category: it.category, sub_category: textOrNull(it.sub_category),
        color: isText(it.color) ? it.color : '', color_hex: textOrNull(it.color_hex), preview_url: previewSrc(it.preview_url),
      }]
    })
    if (e.selected === true) picked = e.requestId
    // 숨기거나 지운 옷만 들어 있던 추천은 옷이 0벌로 온다. 보여 줄 옷이 없으니 카드에서 빼되, 횟수는 쓴 것이라 순번(i)은 그대로 센다
    if (!items.length) return
    styles[e.requestId] = textOrNull(e.style)
    recs.push({
      requestId: e.requestId, items, reasons: Array.isArray(e.reasons) ? e.reasons.filter(isText) : [],
      remaining: Math.max(0, Math.min(limit - (i + 1), remaining)), roles: {}, template: '', modelVersion: '',
    })
  })
  return { remaining, recs, ids, styles, picked }
}

/**
 * 오늘(KST) 받은 추천을 서버에서 읽는다 (GET /api/outfits/today, 본문·CSRF 없음).
 * 다른 기기에서 받은 추천까지 들어 있어, 홈이 이 기기에 남긴 묶음(todayRecs.ts)을 이 목록에 맞춘다 (queries/outfits.ts의 useTodayOutfits).
 * 가짜 추천(VITE_MOCK_RECOMMENDATION)일 때는 부르지 않는다: 가짜 추천은 서버에 없어서 섞이면 목록이 어긋난다
 */
export async function fetchTodayOutfits(): Promise<TodayOutfits> {
  const res = await closetFetch('/api/outfits/today', { timeoutMs: TODAY_TIMEOUT_MS })
  if (!res.ok) throw await outfitError(res)
  let raw: unknown
  try { raw = await res.json() } catch { throw badResponse() }
  return toTodayOutfits(raw)
}

/** 표준 UUID 모양(8-4-4-4-12 16진수). 이 모양이 아니면 서버가 400을 주므로 보내지 않는다 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * 오늘 받은 추천 하나를 고른다 (PUT /api/outfits/{requestId}/selection, 본문 없음).
 * 서버의 오늘(KST) 캘린더를 이 코디로 만들거나 통째로 바꾼다. 저장한 코디에는 넣지 않는다. 횟수는 쓰지 않는다.
 * - 성공은 204(본문 없음)라 json()을 부르지 않는다
 * - 오늘 것이 아니거나 남의 추천·없는 추천이면 ApiError(404 RECOMMENDATION_NOT_FOUND). 옷장이 바뀌었으면 409 CLOSET_CHANGED
 */
export async function selectOutfit(requestId: string): Promise<void> {
  if (!UUID.test(requestId)) throw new ApiError(400, 'INVALID_REQUEST', '고를 추천이 올바르지 않아요. 새로 추천받아 주세요')
  if (MOCK.recommendation) {
    const ids = mockDay === kstToday() ? mockIssued.get(requestId) : undefined
    if (!ids) throw new ApiError(404, 'RECOMMENDATION_NOT_FOUND', OUTFIT_ERRORS.RECOMMENDATION_NOT_FOUND)
    mockSelectToday(ids)
    return mock(undefined)
  }
  const res = await sendWithCsrf(() => closetFetch(`/api/outfits/${requestId}/selection`, { method: 'PUT', timeoutMs: SELECT_TIMEOUT_MS }))
  if (res.status !== 204 && !res.ok) throw await outfitError(res)
}
