// 가상 피팅 요청 (BE PR #179 'FE 연동 — 3-1. 가상 피팅', backend/docs/OUTFIT_API.md). 추천 코디를 마네킹(아바타)에 입힌 사진을 서버가 만든다.
//  - POST /api/outfits/fitting              피팅을 맡긴다. 1장 15~30초라 바로 사진을 주지 않고 작업 번호(jobId)를 준다 (202).
//                                           같은 코디를 전에 만들었으면 바로 DONE + 사진 주소 (200, 횟수를 쓰지 않음)
//  - GET  /api/outfits/fitting/{jobId}      작업 상태. PENDING(대기, waitingFor 'TIDY'면 옷 사진 정리 기다림)·RUNNING·DONE·FAILED
//  - GET  /api/outfits/fitting/{jobId}/image  완성 사진(WebP 1024×1536). <img src>로 바로 쓴다 (세션 쿠키만 필요)
// 규칙 (명세)
//  - 로그인 세션 쿠키가 필요하고, POST에만 CSRF 토큰을 붙인다(closetFetch가 붙임). GET은 세션만 본다
//  - 하루 5장(한국 시간 자정 기준). 같은 코디 재사용과 실패는 세지 않는다. 사용자당 동시에 1개: 만드는 중이면 새로 만들지 않고 그 작업을 돌려준다
//  - 옷은 1~5벌. 하의나 원피스 중 하나가 꼭 있어야 하고(둘을 같이는 못 보냄), 상의만 2벌까지, 나머지 종류는 1벌씩 (fitProblem이 앱에서 먼저 막음).
//    추천의 기본 옷(id 'mock:…')도 그대로 보낼 수 있다
//  - /api/outfits/** 는 추천 서비스(recommendation-service)로 간다. 개발 서버(vite.config.ts)·nginx·Caddy가 이미 그렇게 나눠 보낸다
// VITE_MOCK_RECOMMENDATION=true면 서버를 부르지 않고 몇 초 뒤 끝나는 가짜 작업을 준다 (추천과 같은 스위치)
import { ApiError } from './error'
import { MOCK, closetFetch, mock } from './client'
import { previewSrc, sendWithCsrf } from './outfits'
import type { Recommendation } from './outfits'
import { todayDateKey } from '../data/dates'
import { eun } from '../rules'

/** 마네킹 성별. 사용자 성별(gender.ts)과 같은 값 */
export type FittingAvatar = 'female' | 'male'
/** 서버 칸 이름: 상의(top)·덧입기(mid)·재킷(jacket)·코트(outer)·하의(bottom). 겹쳐 입는 순서를 정하는 데 쓴다 */
export type FittingSlot = 'top' | 'mid' | 'jacket' | 'outer' | 'bottom'
/** 피팅에 보낼 옷 한 벌. slot·role은 선택(없으면 서버·ML이 옷 종류로 추측) */
export type FittingPiece = { id: string; slot?: FittingSlot; role?: '이너' | '겉' }

/**
 * 작업 상태 (POST·GET 응답).
 * - status: PENDING(대기) · RUNNING(만드는 중) · DONE(완성) · FAILED(실패)
 * - imageSrc: DONE일 때 <img src>에 쓸 주소 (서버의 상대 경로에 CLOSET_URL을 붙임). 그 밖에는 null
 * - errorCode: FAILED일 때 GENERATION_FAILED(만들기 실패)·TIMEOUT(너무 오래 걸림)·BUSY(요청이 많아 밀림). 그 밖에는 null
 * - waitingFor: 'TIDY'면 옷 사진 AI 정리가 끝나길 기다리는 중 (최대 5분)
 * - pollAfterMs: 진행 중일 때 다음 확인까지 기다릴 시간(밀리초). 끝났으면 null
 * - createdAt: 서버가 작업을 만든 시각(밀리초). 맡겼을 때 돌려받은 작업이 방금 만든 것인지, 전에 만들던 작업(사용자당 동시에 1개라
 *   서버가 새로 만들지 않고 돌려줌)인지 가리는 데 쓴다 (queries/fitting.ts의 useRequestFitting). 없거나 못 읽으면 null
 */
export type FittingStatus = {
  jobId: string; status: 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED'
  imageSrc: string | null; errorCode: string | null; waitingFor: string | null; pollAfterMs: number | null; createdAt: number | null
}

/** 작업이 끝났는지 (더 확인할 필요가 없는지) */
export const isFinished = (s: FittingStatus | undefined) => s?.status === 'DONE' || s?.status === 'FAILED'

/** 명세 '피팅 오류'의 code별 안내 문구 */
const FITTING_ERRORS: Record<string, string> = {
  // 서버 400은 원인이 여럿이라 원인을 짚지 않는다. 구성 조건(하의·원피스, 벌 수)은 fitProblem이 먼저 막아 보통 여기까지 오지 않는다
  INVALID_REQUEST: '이 코디는 아바타에 입혀 볼 수 없어요',
  SEX_REQUIRED: '성별을 정하면 아바타에 입혀 볼 수 있어요. MY › 설정에서 골라 주세요',
  ITEM_NOT_FOUND: '코디에 든 옷을 찾지 못했어요. 옷장에서 지운 옷이 있는지 확인해 주세요',
  FITTING_NOT_FOUND: '피팅 사진을 찾지 못했어요. 다시 입혀 봐 주세요',
  NO_IMAGE: '사진이 없는 옷이 있어서 입혀 볼 수 없어요',
  DAILY_LIMIT_REACHED: '오늘 아바타 피팅 5번을 모두 썼어요. 내일 다시 입혀 볼 수 있어요',
  FITTING_UNAVAILABLE: '아바타 피팅을 잠시 쓸 수 없어요',
  REQUEST_TOO_LARGE: '피팅 요청이 너무 커요',
  AUTH_REQUIRED: '로그인하면 아바타에 입혀 볼 수 있어요',
  // CSRF 토큰을 새로 받아 다시 보냈는데도 403 (API_INTEGRATION 플레이북·outfits.ts와 같은 문구)
  FORBIDDEN: '요청을 보내지 못했어요. 새로고침한 뒤 다시 해 주세요',
}
/** FAILED 작업의 errorCode별 안내 문구 */
const FAILED_TEXT: Record<string, string> = {
  GENERATION_FAILED: '아바타에 입히지 못했어요. 다시 해 주세요 (횟수는 쓰지 않았어요)',
  TIMEOUT: '피팅이 너무 오래 걸려서 멈췄어요. 다시 해 주세요 (횟수는 쓰지 않았어요)',
  BUSY: '지금 피팅 요청이 많아요. 잠시 후 다시 해 주세요 (횟수는 쓰지 않았어요)',
}
/** 실패한 작업을 보여 줄 문구 (모르는 code도 같은 뜻으로 안내) */
export const failedText = (code: string | null) => FAILED_TEXT[code ?? ''] ?? FAILED_TEXT.GENERATION_FAILED

/** 실패한 응답을 ApiError로. 본문의 code를 먼저 보고, 없으면 상태 코드로 고른다 (api/outfits.ts의 outfitError와 같은 방식) */
async function fittingError(res: Response): Promise<ApiError> {
  let code: string | null = null
  try {
    const raw: unknown = await res.json()
    if (raw && typeof raw === 'object' && typeof (raw as { code?: unknown }).code === 'string') code = (raw as { code: string }).code
  } catch { /* JSON이 아닌 오류 응답(프록시 등) */ }
  if (code && FITTING_ERRORS[code]) return new ApiError(res.status, code, FITTING_ERRORS[code])
  if (res.status === 401) return new ApiError(401, 'AUTH_REQUIRED', FITTING_ERRORS.AUTH_REQUIRED)
  if (res.status === 429) return new ApiError(429, 'DAILY_LIMIT_REACHED', FITTING_ERRORS.DAILY_LIMIT_REACHED)
  if (res.status === 403) return new ApiError(403, 'FORBIDDEN', FITTING_ERRORS.FORBIDDEN)
  return new ApiError(res.status, code ?? `HTTP_${res.status}`, '아바타 피팅을 하지 못했어요. 잠시 후 다시 해 주세요')
}

/** 서버 응답이 약속과 다를 때 (502와 같은 뜻) */
const badResponse = () => new ApiError(502, 'BAD_RESPONSE', '아바타 피팅 결과를 불러오지 못했어요. 잠시 후 다시 해 주세요')
const STATUSES = ['PENDING', 'RUNNING', 'DONE', 'FAILED'] as const
const text = (v: unknown): string | null => typeof v === 'string' && v !== '' ? v : null
/** ISO 시각 글자를 밀리초로. 없거나 못 읽으면 null */
const timeOf = (v: unknown): number | null => { const s = text(v); const t = s ? Date.parse(s) : NaN; return Number.isFinite(t) ? t : null }

/** 상태 응답을 검사해 FittingStatus로. jobId·status가 없거나 DONE인데 사진 주소가 없으면 잘못된 응답 */
function toStatus(raw: unknown): FittingStatus {
  if (!raw || typeof raw !== 'object') throw badResponse()
  const r = raw as Record<string, unknown>
  const status = STATUSES.find((s) => s === r.status)
  const jobId = text(r.jobId)
  if (!status || !jobId) throw badResponse()
  // 사진 상대 경로는 추천 옷 사진과 같은 규칙으로 <img src> 주소로 바꾼다 (api/outfits.ts의 previewSrc)
  const src = status === 'DONE' ? previewSrc(r.imageUrl) : null
  if (status === 'DONE' && !src) throw badResponse()
  return {
    jobId, status, imageSrc: src, errorCode: status === 'FAILED' ? text(r.errorCode) : null, waitingFor: text(r.waitingFor),
    pollAfterMs: typeof r.pollAfterMs === 'number' && r.pollAfterMs > 0 ? r.pollAfterMs : null, createdAt: timeOf(r.createdAt),
  }
}

/**
 * 추천 코디를 피팅 요청 옷 목록으로 바꾼다.
 * - slot: 추천 응답에는 칸이 없어서 옷 종류로 정한다. 상의 top, 덧입기 mid, 하의 bottom, 아우터는 코트·패딩이면 outer 아니면 jacket.
 *   원피스는 칸을 보내지 않는다(서버가 하의·원피스 칸은 보지 않음)
 * - 상의가 2벌이면 두 상의의 칸은 빼고 보내 ML이 종류(·role)로 정하게 한다. 서버(BE #179)는 상의끼리 같은 칸을 받아 주지만 지금 배포된
 *   ML(main의 fit_outfit)이 같은 칸 두 번이면 400이라 실패한다. 같은 칸을 나눠 주는 ML #212(assign_slots) 전후 모두 동작하게 뺀다
 *   (리뷰 #220-2: 상의 레이어드+하의가 늘 실패하던 문제). 다른 종류는 fitProblem이 1벌씩만 허용해서 같은 칸이 생기지 않는다
 * - role: 추천 응답 roles[옷 id] 그대로 (이너·겉). 니트 위 걸친 셔츠처럼 종류만으로 안팎이 안 나뉘는 상의를 맞게 입힌다 (ML #212)
 */
export function piecesOf(rec: Recommendation): FittingPiece[] {
  const slotOf = (it: Recommendation['items'][number]): FittingSlot | undefined => {
    if (it.category === '상의') return 'top'
    if (it.category === '덧입기') return 'mid'
    if (it.category === '하의') return 'bottom'
    if (it.category === '아우터') return /코트|패딩/.test(it.sub_category ?? it.name ?? '') ? 'outer' : 'jacket'
    return undefined
  }
  const pieces = rec.items.map((it): FittingPiece => {
    const role = rec.roles[it.id]
    return { id: it.id, slot: slotOf(it), ...(role === '이너' || role === '겉' ? { role } : {}) }
  })
  const tops = pieces.filter((p) => p.slot === 'top').length
  return pieces.map((p) => (p.slot === 'top' && tops > 1 ? { id: p.id, ...(p.role ? { role: p.role } : {}) } : p))
}

/** 종류별로 넣을 수 있는 최대 벌 수. 상의만 2벌(셔츠 위 니트 같은 레이어드), 나머지 종류는 1벌 (팀 결정, BE 400 조건보다 좁음) */
const maxOf = (cat: string) => (cat === '상의' ? 2 : 1)

/**
 * 이 추천을 아바타에 입혀 볼 수 없는 이유. 입혀 볼 수 있으면 null.
 * 앱에서 먼저 막아 서버 400(이유를 모르는 문구)·요청을 아낀다. 홈 아바타 칸은 이 문구를 버튼 대신 보여 준다.
 * 검사 순서: 벌 수(1~5) → 같은 옷 두 번 → 하의·원피스 없음 → 하의·원피스 같이 → 종류별 벌 수(상의 2, 나머지 1)
 */
export function fitProblem(rec: Recommendation): string | null {
  const items = rec.items
  if (items.length < 1 || items.length > 5) return '옷이 1~5벌인 코디만 입혀 볼 수 있어요'
  if (new Set(items.map((it) => it.id)).size !== items.length) return '같은 옷이 두 번 든 코디는 입혀 볼 수 없어요'
  const count = new Map<string, number>()
  for (const it of items) count.set(it.category, (count.get(it.category) ?? 0) + 1)
  const bottoms = count.get('하의') ?? 0, dresses = count.get('원피스') ?? 0
  if (!bottoms && !dresses) return '하의나 원피스가 있는 코디만 입혀 볼 수 있어요'
  // 하의와 원피스는 둘 중 하나만 (마네킹에 아래옷을 두 번 입힐 수 없음)
  if (bottoms && dresses) return '하의와 원피스는 함께 입혀 볼 수 없어요'
  for (const [cat, n] of count) {
    const max = maxOf(cat)
    if (n > max) return `${cat}${eun(cat)} ${max}벌까지 입혀 볼 수 있어요`
  }
  return null
}

// ---- 가짜 데이터 (VITE_MOCK_RECOMMENDATION=true) ----
// 서버 규칙 중 흉내 내는 것: 동시에 1개(만드는 중이면 그 작업을 돌려줌), 하루 5장(이 기기 날짜별 — 홈이 429를 기억하는 limitDay와 같은 기준, 넘으면 429),
// 같은 옷 목록·성별을 다시 맡기면 횟수를 쓰지 않고 전에 만든 사진을 바로 DONE으로 줌.
// 사진 없는 옷의 422 NO_IMAGE는 흉내 내지 않는다: 가짜 추천 옷(outfits.ts의 MOCK_ITEMS)은 모두 사진이 없어서, 흉내 내면 가짜 피팅이 늘 실패한다
/** 가짜 작업: 만든 시각. 2초 동안 옷 사진 정리 대기, 6초까지 만드는 중, 그 뒤 완성. 메모리에만 두어 새로고침하면 없는 작업(404)이 된다 */
const mockJobs = new Map<string, number>()
/** 가짜 하루 횟수: 센 날짜(이 기기 날짜)와 그날 새로 맡긴 수 */
let mockDay = '', mockUsed = 0
/** 같은 코디 재사용: 옷 id 목록(정렬)+성별 → 그 코디로 만든 가짜 작업 id */
const mockByCombo = new Map<string, string>()
/** 가짜 완성 사진: 회색 마네킹 그림 + '가짜 피팅' 글자 (SVG를 data: 주소로) */
const MOCK_IMAGE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><rect width="200" height="300" fill="#efece6"/><circle cx="100" cy="52" r="22" fill="#cfc8bc"/><path d="M62 92h76l-10 90h-56z" fill="#1e2235"/><path d="M72 182h56l-6 96h-16l-6-70-6 70h-16z" fill="#8a8172"/><text x="100" y="292" font-size="12" text-anchor="middle" fill="#6b6457">가짜 피팅</text></svg>')}`
function mockStatus(jobId: string): FittingStatus {
  const at = mockJobs.get(jobId)
  if (at === undefined) throw new ApiError(404, 'FITTING_NOT_FOUND', FITTING_ERRORS.FITTING_NOT_FOUND)
  const ms = Date.now() - at
  if (ms < 2000) return { jobId, status: 'PENDING', imageSrc: null, errorCode: null, waitingFor: 'TIDY', pollAfterMs: 1000, createdAt: at }
  if (ms < 6000) return { jobId, status: 'RUNNING', imageSrc: null, errorCode: null, waitingFor: null, pollAfterMs: 1000, createdAt: at }
  return { jobId, status: 'DONE', imageSrc: MOCK_IMAGE, errorCode: null, waitingFor: null, pollAfterMs: null, createdAt: at }
}

/**
 * 추천 코디를 아바타에 입혀 달라고 맡긴다 (POST /api/outfits/fitting).
 * - 결과: 새로 맡겼으면 PENDING(jobId로 상태를 확인), 같은 코디를 전에 만들었으면 바로 DONE(사진 주소)
 * - 다른 코디를 만드는 중이면 서버가 그 작업을 돌려준다 (돌려받은 작업의 createdAt이 보낸 시각보다 앞이면 그 경우)
 * - avatar: 마네킹 성별. 모르면(null) 본문에서 빼서 서버가 프로필 성별을 쓰게 한다. 그것도 없으면 서버가 400 SEX_REQUIRED
 * - 자동으로 다시 보내지 않는다 (다시 보내면 새 작업·횟수 소비가 될 수 있음)
 */
export async function requestFitting(rec: Recommendation, avatar: FittingAvatar | null): Promise<FittingStatus> {
  const problem = fitProblem(rec)
  if (problem) throw new ApiError(400, 'INVALID_REQUEST', problem)
  if (MOCK.recommendation) {
    const running = [...mockJobs].find(([id]) => !isFinished(mockStatus(id)))
    if (running) return mock(mockStatus(running[0]))
    const combo = `${rec.items.map((it) => it.id).sort().join(',')}:${avatar ?? ''}`, prev = mockByCombo.get(combo)
    if (prev && mockJobs.has(prev)) return mock(mockStatus(prev), 150)
    const today = todayDateKey()
    if (mockDay !== today) { mockDay = today; mockUsed = 0 }
    if (mockUsed >= 5) throw new ApiError(429, 'DAILY_LIMIT_REACHED', FITTING_ERRORS.DAILY_LIMIT_REACHED)
    mockUsed++
    const jobId = crypto.randomUUID(); mockJobs.set(jobId, Date.now()); mockByCombo.set(combo, jobId)
    return mock(mockStatus(jobId), 300)
  }
  const body = JSON.stringify({ items: piecesOf(rec), ...(avatar ? { avatar } : {}) })
  const res = await sendWithCsrf(() => closetFetch('/api/outfits/fitting', { method: 'POST', body, timeoutMs: 15_000 }))
  if (!res.ok) throw await fittingError(res)
  let raw: unknown
  try { raw = await res.json() } catch { throw badResponse() }
  return toStatus(raw)
}

/** 작업 상태를 확인한다 (GET /api/outfits/fitting/{jobId}). 없거나 남의 작업이면 ApiError(404 FITTING_NOT_FOUND) */
export async function getFittingStatus(jobId: string): Promise<FittingStatus> {
  if (MOCK.recommendation) return mock(mockStatus(jobId), 150)
  const res = await closetFetch(`/api/outfits/fitting/${encodeURIComponent(jobId)}`, { timeoutMs: 10_000 })
  if (!res.ok) throw await fittingError(res)
  let raw: unknown
  try { raw = await res.json() } catch { throw badResponse() }
  return toStatus(raw)
}
