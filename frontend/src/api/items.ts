// 옷(Item) 관련 요청 (closet-service). 규칙은 docs/API_CONVENTION.md 2장·5장 참고.
// 요청 함수: 옷 사진 분석(analyzeItemPhoto), 옷장 목록(getItems), 옷 상세(getItem), 옷 삭제(deleteItem), 옷 수정(updateItem), 옷 확정 저장(createItem, 옷 등록의 마지막 단계).
// 목록·상세·삭제·수정·확정 저장은 이 파일 맨 아래 "옷장 목록·상세·삭제" 구역에 있다. 옷 사진 분석은 아래 설명 그대로다.
//  - 요청: multipart/form-data, 'image' 칸에 사진 파일 1개. JPEG·PNG·WebP, 최대 10 MiB. 세션 쿠키와 CSRF 헤더가 필요하다
//  - 응답: 200 { retake: true, retake_reason } (다시 찍기, 서버에 저장 안 함. retake_reason은 아래 RetakeReason)
//          또는 200 { id, previewImg, category, sub_category, color, hex, styles, name, retake: false } (DRAFT로 저장됨)
//  - 실패: 본문 없이 상태 코드만 온다. 400 잘못된 multipart, 413 크기 초과, 415 형식 불일치, 422 ML이 사진을 읽지 못함,
//          502·503·504 ML 연동 오류. 401 로그인 안 됨, 403 CSRF 토큰 없음·틀림
// 서버 응답은 이 파일 안에서 프론트 이름(cat·sub 등)으로 바꿔 돌려준다. 화면은 서버 필드 이름을 모른다 (API_CONVENTION 2장).
// 화면 연결: Upload.tsx가 올린 사진마다 한 장씩 차례로 부른다. 예시 사진(앱 안 이미지)은 보낼 파일이 없어 Upload의 DEMO_PREDS를 쓴다.
// 가짜 데이터 상태(VITE_MOCK_CLOSET=true)면 서버 대신 아래 MOCK_ANALYSES를 돌려준다.
// 명세: 백엔드 FE 연동 요약(backend/docs/FE_API_HANDOFF.md) 5장 "사진 분석"
import { CATS, COLORS, STYLES, SUBS } from '../data/seed'
import type { Category } from '../data/types'
import { fetchMe } from './auth'
import { CLOSET_URL, MOCK, closetFetch, mock } from './client'
import { ApiError } from './error'

/** 가짜 데이터 상태(VITE_MOCK_CLOSET=true)에서 돌려줄 분석 결과. 부를 때마다 다음 것을 돌려준다.
 *  서버에서 올 수 있는 경우를 모두 볼 수 있게 섞었다: 보통 결과, 세부 종류·색을 못 고른 결과(null), 다시 찍기(배경과 옷이 구분되지 않음).
 *  실패(4xx·5xx·연결 안 됨)는 가짜로 만들지 않았다. 확인하려면 가짜 데이터를 끄고 서버를 끈 채 올려 본다 */
const MOCK_ANALYSES: ItemPhotoAnalysis[] = [
  { retake: false, draftId: 'mock-1', previewImg: '', name: '화이트 반팔 티셔츠', cat: '상의', sub: '티셔츠', color: '화이트', hex: null, styles: ['미니멀'] },
  { retake: false, draftId: 'mock-2', previewImg: '', name: '하의', cat: '하의', sub: null, color: null, hex: null, styles: [] },
  { retake: false, draftId: 'mock-3', previewImg: '', name: '카멜 롱 코트', cat: '아우터', sub: '코트', color: '카멜', hex: null, styles: ['클래식'] },
  { retake: true, reason: 'bg_fail' },
  { retake: false, draftId: 'mock-5', previewImg: '', name: '네이비 셔츠', cat: '상의', sub: '셔츠', color: '네이비', hex: null, styles: [] },
]
/** 다음에 돌려줄 가짜 결과의 순서 */
let mockTurn = 0
/** 가짜 분석이 걸리는 시간(밀리초). 실제 분석처럼 '확인 중'이 잠깐 보이게 */
const MOCK_ANALYZE_MS = 700

/** 서버가 받는 사진 형식. 이 밖의 형식(HEIC 등)은 서버가 415로 거절하므로 보내기 전에 막는다 */
const ANALYZE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

/** 서버가 받는 사진 크기 한도(10 MiB). 넘으면 서버가 413으로 거절하므로 보내기 전에 막는다 */
const ANALYZE_MAX_BYTES = 10 * 1024 * 1024

/** 분석 요청의 시간 제한(밀리초). 백엔드는 ML 응답을 최대 10초 기다리고 넘으면 504를 주므로,
 *  그 504를 받을 수 있게 프론트는 더 길게(업로드 시간 포함 20초) 기다린다 (API_CONVENTION 5장) */
const ANALYZE_TIMEOUT_MS = 20_000

/** 형식별 파일 이름 끝. 줄인 사진(Blob)에는 이름이 없어서 보낼 때 붙여 준다 */
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }

/** 실패 상태 코드별로 화면에 보여 줄 문구. 서버가 본문 없이 상태 코드만 주므로 문구는 프론트가 정한다.
 *  5xx는 errorText(api/error.ts)가 '잠시 후 다시 시도해 주세요'로 바꿔 보여 주지만, 직접 message를 읽는 곳을 위해 같이 적는다 */
const ANALYZE_ERRORS: Record<number, [code: string, message: string]> = {
  400: ['BAD_REQUEST', '사진을 보내지 못했어요. 다시 시도해 주세요'],
  401: ['UNAUTHORIZED', '로그인하면 옷을 등록할 수 있어요'],
  403: ['CSRF', '사진을 보내지 못했어요. 새로고침한 뒤 다시 해 주세요'],
  413: ['TOO_LARGE', '10MB 이하의 사진만 올릴 수 있어요'],
  415: ['UNSUPPORTED_TYPE', 'JPEG, PNG, WebP 사진만 올릴 수 있어요'],
  422: ['UNREADABLE', '옷을 알아보지 못했어요. 다른 사진으로 해 주세요'],
  502: ['ANALYSIS_FAILED', '사진을 확인하지 못했어요. 잠시 후 다시 시도해 주세요'],
  503: ['ANALYSIS_UNAVAILABLE', '사진을 확인하지 못했어요. 잠시 후 다시 시도해 주세요'],
  504: ['ANALYSIS_TIMEOUT', '사진 확인이 오래 걸려요. 잠시 후 다시 시도해 주세요'],
}

/** 상태 코드로 ApiError를 만든다. 표에 없는 코드는 일반 문구 */
const analyzeError = (status: number) => {
  const [code, message] = ANALYZE_ERRORS[status] ?? [`HTTP_${status}`, '사진을 확인하지 못했어요']
  return new ApiError(status, code, message)
}

/**
 * 분석이 502·503·504로 실패했을 때 백엔드 자체가 꺼져 있는지 확인한다. 꺼져 있으면 true.
 * 개발 서버의 프록시(vite.config.ts)와 배포 nginx는 백엔드에 닿지 못해도 연결 실패 대신 502를 돌려준다.
 * 그래서 502만 보면 'ML이 분석에 실패함'과 '백엔드가 꺼짐'을 구분할 수 없어, 백엔드가 꺼졌는데도
 * '잠시 후 다시 시도해 주세요'가 뜨고 남은 사진도 한 장씩 계속 보냈다.
 * 로그인 확인(/api/auth/me)은 ML을 부르지 않으므로, 이것까지 연결 실패·5xx면 백엔드가 꺼진 것으로 본다.
 * /me가 응답하면(200이든 401이든) 백엔드는 살아 있으므로 원래 상태 코드의 안내를 그대로 쓴다
 */
async function isBackendDown(): Promise<boolean> {
  try {
    await fetchMe()
    return false
  } catch (e) {
    return e instanceof ApiError && (e.status === 0 || e.status >= 500)
  }
}

/**
 * 분석 실패를 사용자가 할 수 있는 일로 나눈 것. 화면은 이 값으로 버튼을 고른다 (상태 코드를 화면에서 직접 보지 않게)
 * - retry: 다시 보내면 될 수도 있음 (400, 403, 502·503·504, 잘못된 응답, 그 밖의 오류) → '다시 시도'
 * - offline: 서버에 닿지 못했거나 시간 초과, 또는 백엔드가 꺼져 프록시가 502를 줌 (모두 status 0). 남은 사진도 같은 결과일 가능성이 커서 화면이 분석을 멈춘다 → '모두 다시 시도'
 * - replace: 같은 사진으로는 다시 보내도 안 됨 (413 너무 큼, 415 형식, 422 옷을 알아보지 못함) → '다시 찍기'·'목록에서 빼기'
 * - login: 로그인 세션이 없음 (401). 남은 사진도 모두 실패하므로 화면이 분석을 멈춘다 → '로그인하기'
 */
export type AnalyzeFailKind = 'retry' | 'offline' | 'replace' | 'login'

/** analyzeItemPhoto가 던진 오류를 AnalyzeFailKind로 나눈다. ApiError가 아닌 예외(코드 실수 등)는 다시 시도로 본다 */
export function analyzeFailKind(e: unknown): AnalyzeFailKind {
  if (!(e instanceof ApiError)) return 'retry'
  if (e.status === 0) return 'offline'
  if (e.status === 401) return 'login'
  if (e.status === 413 || e.status === 415 || e.status === 422) return 'replace'
  return 'retry'
}

/**
 * 다시 찍어야 하는 이유. 서버(ML)가 정해서 retake_reason으로 준다 (backend/README.md 사진 분석)
 * - worn: 사람이 입고 찍음 / small: 옷이 너무 작게 찍힘
 * - bg_fail: 배경과 옷이 구분되지 않음. 옷과 바닥 색이 비슷하면 배경을 지운 결과가 조각만 남아 이렇게 온다
 * 화면은 지금 bg_fail만 따로 안내하고(배경을 바꿔 찍게), 나머지는 기본 안내를 보여 준다
 */
export type RetakeReason = 'worn' | 'small' | 'bg_fail'
const RETAKE_REASONS: readonly unknown[] = ['worn', 'small', 'bg_fail'] satisfies RetakeReason[]

/**
 * 사진 분석 결과. retake로 두 경우를 나눈다.
 * - { retake: true, reason }: 옷이 잘 보이지 않아 다시 찍어야 한다. 서버에 저장되지 않았고 id도 없다.
 *   reason은 다시 찍어야 하는 이유(RetakeReason). 서버가 이유를 모르거나 모르는 값을 주면 null
 * - { retake: false, ... }: 서버에 DRAFT(확정 전 임시 저장)로 저장된 옷과 AI가 고른 값
 *   - draftId: 서버가 정한 옷 id(문자열). 확정 저장(POST /api/closet/items/{id}/confirm)에 그대로 쓴다.
 *     서버 id는 큰 숫자(bigint)라 Number로 바꾸면 값이 틀어질 수 있고, Item.id(숫자)와 맞출지는 팀 확인 전이라 문자열로 둔다
 *   - previewImg: 잘라 낸 옷 사진 주소(WebP). 5분만 열리는 임시 주소라 옷장에 저장해 두면 안 된다
 *   - name: AI가 만든 옷 이름 (50자 이내)
 *   - cat: 종류. 서버도 CATS의 다섯 가지만 준다
 *   - sub·color·hex: AI가 고르지 못하면 null. 색이 null이면 확정할 때 사용자가 꼭 골라야 한다
 *   - styles: 어울리는 스타일 (미니멀·클래식 등, 겹치지 않음). 없으면 빈 배열
 */
export type ItemPhotoAnalysis =
  | { retake: true; reason: RetakeReason | null }
  | {
    retake: false; draftId: string; previewImg: string; name: string
    cat: Category; sub: string | null; color: string | null; hex: string | null; styles: string[]
  }

/** 서버가 주는 분석 응답 모양 (필드 이름은 서버 그대로). 이 파일 밖으로 내보내지 않는다 */
type AnalyzeResponse = {
  retake?: unknown; retake_reason?: unknown; id?: unknown; previewImg?: unknown; category?: unknown; sub_category?: unknown
  color?: unknown; hex?: unknown; styles?: unknown; name?: unknown
}

const isText = (v: unknown): v is string => typeof v === 'string' && v !== ''
const isCategory = (v: unknown): v is Category => (CATS as readonly unknown[]).includes(v)
const STYLE_NAMES = STYLES.map(([name]) => name)

/**
 * 서버 응답을 ItemPhotoAnalysis로 바꾼다.
 * - 꼭 있어야 하는 값(retake, 그리고 다시 찍기가 아니면 id·previewImg·category)이 없거나 틀리면 502 ApiError를 던진다.
 *   서버가 잘못된 ML 결과를 502로 거절하는 것과 같은 뜻이라, 화면도 같은 '잠시 후 다시' 안내를 보여 준다
 * - 비어도 되는 값은 프론트 목록에 없는 값이면 null(또는 빼기)로 둔다. 확인 창은 SUBS·COLORS 목록의 버튼만 그리므로
 *   목록에 없는 값이 들어오면 아무 버튼도 켜지지 않은 채 그 값으로 저장되어 버리기 때문이다.
 *   색은 BE가 FE의 COLORS 18색으로 맞춰 주기로 했지만(FE_API_HANDOFF 5장 색상 계약), 아직 배포 전이라 한 번 더 거른다
 */
function toAnalysis(raw: AnalyzeResponse): ItemPhotoAnalysis {
  // 이유는 비어도 되는 값이라, 모르는 값이 와도 실패로 보지 않고 null(기본 안내)로 둔다
  if (raw.retake === true) return { retake: true, reason: RETAKE_REASONS.includes(raw.retake_reason) ? raw.retake_reason as RetakeReason : null }
  if (raw.retake !== false || !isText(raw.id) || !isText(raw.previewImg) || !isCategory(raw.category)) {
    throw new ApiError(502, 'BAD_RESPONSE', '사진을 확인하지 못했어요. 잠시 후 다시 시도해 주세요')
  }
  const cat = raw.category
  const sub = isText(raw.sub_category) && SUBS[cat].includes(raw.sub_category) ? raw.sub_category : null
  const color = isText(raw.color) && raw.color in COLORS ? raw.color : null
  // hex는 색 이름이 있을 때만 의미가 있다 (서버도 색과 맞는 RGB가 있을 때만 준다). 모양이 #RRGGBB가 아니면 버린다
  const hex = color && isText(raw.hex) && /^#[0-9A-F]{6}$/i.test(raw.hex) ? raw.hex.toUpperCase() : null
  const styles = Array.isArray(raw.styles) ? raw.styles.filter((s): s is string => STYLE_NAMES.includes(s as string)) : []
  // 이름이 비어 오면 확인 창과 같은 규칙("색 세부 종류", 없으면 종류)으로 만든다
  const name = isText(raw.name) ? raw.name : [color, sub || cat].filter(Boolean).join(' ')
  return { retake: false, draftId: raw.id, previewImg: raw.previewImg, name, cat, sub, color, hex, styles }
}

/**
 * 옷 사진 한 장을 서버에 보내 분석 결과를 받는다. 화면에서는 줄인 사진(Upload.tsx의 Tile.file, 1024px JPEG)을 넘긴다.
 * - 입력: 사진 파일(File 또는 Blob) 한 장. 여러 장이면 한 장씩 따로 부른다 (서버가 한 번에 한 장만 받음)
 * - 결과: ItemPhotoAnalysis (다시 찍기 또는 AI가 고른 값)
 * - 실패하면 ApiError를 던진다. 문구는 ANALYZE_ERRORS 표, 화면에 보여 줄 때는 errorText(api/error.ts)를 쓴다.
 *   - 형식이 맞지 않거나(415) 너무 크면(413) 서버에 보내지 않고 바로 던진다.
 *     서버가 줄 상태 코드와 같은 값을 넣어서, errorText가 '서버에 연결할 수 없어요'(status 0) 대신 표의 문구를 보여 준다
 *   - 403(CSRF 토큰 없음·틀림)이면 /api/auth/me로 토큰을 새로 받아 한 번만 다시 보낸다 (logout과 같은 방식).
 *     /me가 로그인 안 됨이면 401로 알린다
 *   - 서버에 닿지 못하거나 20초 안에 응답이 없으면 closetFetch가 ApiError(status 0)를 던진다
 *   - 502·503·504인데 로그인 확인(/me)도 연결 실패·5xx면 백엔드가 꺼진 것이라 ApiError(status 0)로 바꿔 던진다 (isBackendDown)
 */
export async function analyzeItemPhoto(file: Blob): Promise<ItemPhotoAnalysis> {
  if (!ANALYZE_TYPES.includes(file.type)) throw analyzeError(415)
  if (file.size > ANALYZE_MAX_BYTES) throw analyzeError(413)
  // 가짜 데이터 상태: 형식·크기 검사까지는 실제와 같이 하고, 서버 대신 가짜 결과를 돌려준다
  if (MOCK.closet) return mock(MOCK_ANALYSES[mockTurn++ % MOCK_ANALYSES.length], MOCK_ANALYZE_MS)

  // 파일 이름이 없으면 서버(Spring)가 파일이 아닌 일반 값으로 받아 400이 나서, 형식에 맞는 이름을 붙인다
  const name = file instanceof File && file.name ? file.name : `garment.${EXT[file.type]}`
  // Content-Type은 적지 않는다. FormData를 보내면 브라우저가 경계값(boundary)까지 넣어 정한다.
  // closetFetch는 본문이 문자열일 때만 JSON Content-Type을 붙이므로 FormData는 그대로 간다. CSRF 헤더는 closetFetch가 붙인다.
  // 다시 보낼 때 같은 FormData를 쓰지 않고 새로 만든다 (보내는 중에 읽힌 본문을 다시 쓰지 않으려고)
  const send = () => {
    const body = new FormData()
    body.append('image', file, name)
    return closetFetch('/api/closet/analyze', { method: 'POST', body, timeoutMs: ANALYZE_TIMEOUT_MS })
  }

  let res = await send()
  if (res.status === 403) {
    if (!(await fetchMe())) throw analyzeError(401) // 토큰을 받으러 갔더니 로그인이 풀려 있음
    res = await send()
  }
  if (!res.ok) {
    // 백엔드가 꺼져서 프록시가 준 502 등이면 '서버에 연결할 수 없어요'(status 0)로 알린다.
    // status 0이면 화면이 남은 사진 분석을 멈추고 '모두 다시 시도'를 보여 준다 (analyzeFailKind의 offline)
    if (res.status >= 502 && res.status <= 504 && await isBackendDown()) {
      throw new ApiError(0, 'NETWORK_ERROR', '서버에 연결할 수 없어요')
    }
    throw analyzeError(res.status)
  }

  let raw: unknown
  try { raw = await res.json() } catch { raw = null } // 본문이 JSON이 아니면 아래에서 502로 처리
  if (!raw || typeof raw !== 'object') throw new ApiError(502, 'BAD_RESPONSE', '사진을 확인하지 못했어요. 잠시 후 다시 시도해 주세요')
  return toAnalysis(raw as AnalyzeResponse)
}


/* ================= 옷장 목록·상세·삭제 =================
 * 모두 로그인 세션 쿠키로 본인을 식별한다 (user_id는 보내지 않는다). 본인의 확정(CONFIRMED)·삭제 안 한 옷만 대상이고,
 * 사진 분석 직후의 DRAFT는 나오지 않는다. GET은 CSRF가 필요 없고, DELETE만 CSRF 헤더가 필요하다 (closetFetch가 붙인다).
 *  - GET    /api/closet/items?category=&color=&recommend_yn=&sort=   옷장 목록 (sort를 안 보내면 최근 넣은 순)
 *  - GET    /api/closet/items/{id}                              옷 상세
 *  - DELETE /api/closet/items/{id}                              옷 삭제 (논리 삭제, 204 본문 없음)
 *  - PATCH  /api/closet/items/{id}                              옷 수정 (바꿀 칸만 보냄, 추천 제외 켜고 끄기 포함, 204 본문 없음)
 *  - POST   /api/closet/items/{id}/confirm                      옷 확정 저장 (분석으로 만든 DRAFT를 옷장에 넣음, 204 본문 없음)
 * 서버 필드 이름은 이 파일 안에서 프론트 이름으로 바꾼다. 화면은 서버 필드 이름을 모른다 (API_CONVENTION 2장).
 * 옷 id는 서버가 큰 숫자(bigint)로 만들어서 문자열로 주고받는다. 앱의 Item.id(숫자)와는 다른 옷이라 따로 쓴다 (옷장 화면 전용).
 * 목록·상세 응답의 tidyStatus(사진 AI 정리 상태, BE #235, 명세 FE_API_HANDOFF '의류 상세 응답' 아래)는 tidy로 바꾸고,
 * DONE이면 사진 주소에 &tidy=done을 붙여 정리 사진을 새로 받게 한다(tidySrc). 화면: 옷장 카드(Closet.tsx)·옷 크게 보기(ClosetModals.tsx).
 * 가짜 데이터 상태(VITE_MOCK_CLOSET=true)면 서버 대신 아래 mockCloset을 쓴다. */

/** 옷장 목록의 옷 한 벌. 카드에는 사진과 이름만 보여 준다. name·previewUrl은 null일 수 있다.
 *  isShared: 친구에게 공개한 옷인지 (서버 shareYn 'Y'/'N', 12/4 BE #229. 배포 여부는 API_CONTRACTS.md의 [확인 필요]). 응답에 칸이 없으면 null(모름) — 예전 서버에서도 깨지지 않게.
 *  tidy: 사진 AI 정리 상태(서버 tidyStatus, 아래 TidyStatus, 12/4 BE #235 배포 전). 응답에 칸이 없으면 null(표시 안 함).
 *  목록이 아닌 곳(홈의 추천 옷 등)에서 이 모양을 만들 때는 빼도 된다(없음 = 모름) */
export type ClosetListItem = { id: string; name: string | null; previewUrl: string | null; isShared?: boolean | null; tidy?: TidyStatus | null }

/** 옷 사진 AI 정리(가공) 상태 (12/4, BE #235). 확정한 뒤 서버가 뒤에서 사진을 정리한다(보통 20초 안팎).
 *  - PENDING: 대기 · RUNNING: 진행 중 → 화면은 가공 중 [다듬는 중]
 *  - DONE: 완료(사진 주소가 정리 사진을 줌) → 화면은 가공 완료(표시 없음)
 *  - FAILED: 실패, 다시 시도하지 않음(원래 사진 그대로) · NONE: 정리 대상 아님(사진 없음) → 화면은 가공 실패 [원본 사진].
 *    NONE도 정리된 사진이 없다는 점이 같아 실패와 같게 보여 준다 (12/4 사용자 결정, components/TidyBadge.tsx)
 *  응답에 칸이 없으면(BE #235 배포 전 서버) null이고, 화면은 아무 표시도 하지 않는다 */
export type TidyStatus = 'NONE' | 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED'
/** 아직 정리 중인지 (대기·진행 중). 이런 옷이 있으면 옷장 목록·상세를 몇 초마다 다시 받는다 */
export const isTidying = (t: TidyStatus | null | undefined) => t === 'PENDING' || t === 'RUNNING'

/** 옷장 목록. totalCount는 필터를 적용한 뒤의 개수다 (빈 결과는 404가 아니라 totalCount 0, items 빈 배열) */
export type ClosetList = { totalCount: number; items: ClosetListItem[] }

/** 옷장 목록 정렬 (서버 sort 값 그대로, FE_API_HANDOFF.md). 안 적으면 서버 기본인 '최근 넣은 순'(등록 시각 내림차순)이다.
 *  - least_recently_worn: 오래 안 입은 순 (마지막으로 입은 날이 오래된 옷부터, 한 번도 안 입은 옷이 맨 앞)
 *  - recently_worn: 최근 입은 순 (마지막으로 입은 날이 최근인 옷부터, 안 입은 옷은 맨 뒤)
 *  - most_worn: 자주 입은 순 (입은 날 수가 많은 옷부터, 안 입은 옷은 맨 뒤. 같은 날 여러 번 기록해도 하루로 센다. 12/2 BE #155)
 *  - most_recommended: AI 추천 많은 순 (내가 받은 추천에 들어간 횟수가 많은 옷부터, 0회는 맨 뒤)
 *  입은 날은 캘린더 기록(오늘까지)으로 서버가 계산하고, 옷 상세의 입은 횟수와 같은 방식이다. 순위가 같으면 최근 넣은 순이다 */
export type ClosetSort = 'least_recently_worn' | 'recently_worn' | 'most_worn' | 'most_recommended'

/** 옷장 목록 필터. 모두 선택이고 AND로 합친다. '전체'는 키를 아예 적지 않는다 (빈 값은 400)
 *  - category: CATS의 값 (상의·덧입기·하의·아우터·원피스)
 *  - color: 색 이름 (COLORS의 키, 예: 블랙). HEX가 아니다
 *  - recommend: 'Y' 추천 포함 / 'N' 추천 제외(옷장의 '추천 제외' 탭). 안 적으면 둘 다
 *  - sort: 정렬(ClosetSort). 안 적으면 최근 넣은 순 */
export type ClosetFilter = { category?: Category; color?: string; recommend?: 'Y' | 'N'; sort?: ClosetSort }

/** 옷 상세. 목록에는 없는 값들이다. name·sub·color·hex·memo·previewUrl은 null일 수 있고 styles·tags는 빈 배열일 수 있다
 *  - hex: 이 옷의 색 코드. 색 필터의 대표 색(COLORS)과 다를 수 있다
 *  - isExcluded: 추천에서 뺀 옷(recommend_yn이 'N')인지
 *  - isShared: 친구에게 공개한 옷(shareYn이 'Y')인지. 응답에 칸이 없으면 null (목록과 같음)
 *  - tidy: 사진 AI 정리 상태(TidyStatus). 응답에 칸이 없으면 null (목록과 같음)
 *  - wearCount: 입은 횟수. 캘린더에 이 옷이 들어간 서로 다른 날 수(서울 기준 오늘까지)를 서버가 센다. 한 번도 안 입었으면 0 */
export type ClosetDetail = {
  id: string; name: string | null; cat: Category; sub: string | null; color: string | null; hex: string | null
  styles: string[]; tags: string[]; memo: string | null; isExcluded: boolean; isShared: boolean | null; tidy: TidyStatus | null; previewUrl: string | null; wearCount: number
}

/** 목록·상세 요청의 시간 제한(밀리초). 백엔드가 응답하지 않아도 무한히 기다리지 않게 한다 */
const CLOSET_TIMEOUT_MS = 15_000

/** 옷장 요청이 실패했을 때 상태 코드별 문구. 서버가 본문 없이 상태 코드만 주므로 문구는 프론트가 정한다.
 *  400은 잘못된 필터·빈 값·중복 값·잘못된 id 형식, 403은 DELETE의 CSRF 누락·불일치(인증 확인보다 먼저 올 수 있음),
 *  404는 없거나 남의 옷·초안·이미 삭제된 옷, 503은 DB 오류다. 503을 '옷 0벌'로 보여 주지 않으려고 오류로 던진다 */
const CLOSET_ERRORS: Record<number, [code: string, message: string]> = {
  400: ['BAD_REQUEST', '요청이 올바르지 않아요. 새로고침한 뒤 다시 해 주세요'],
  401: ['UNAUTHORIZED', '로그인하면 내 옷장을 볼 수 있어요'],
  403: ['CSRF', '요청을 보내지 못했어요. 새로고침한 뒤 다시 해 주세요'],
  404: ['NOT_FOUND', '이미 없는 옷이에요'],
  503: ['DB_UNAVAILABLE', '옷장을 불러오지 못했어요. 잠시 후 다시 시도해 주세요'],
}

/** 상태 코드로 ApiError를 만든다. 표에 없는 코드는 일반 문구 */
const closetError = (status: number) => {
  const [code, message] = CLOSET_ERRORS[status] ?? [`HTTP_${status}`, '옷장을 불러오지 못했어요']
  return new ApiError(status, code, message)
}

/** 서버 응답이 약속과 다를 때 던지는 오류. 502와 같은 뜻이라 화면은 '잠시 후 다시' 안내를 보여 준다 */
const badClosetResponse = () => new ApiError(502, 'BAD_RESPONSE', '옷장을 불러오지 못했어요. 잠시 후 다시 시도해 주세요')

/** 사진 주소를 <img src>에 쓸 수 있게 만든다. 서버는 '/api/closet/preview?id=42' 같은 상대 경로를 주고,
 *  같은 출처 프록시(개발 서버·nginx)에서는 그대로 쓰면 세션 쿠키가 같이 간다. 프록시가 없는 Capacitor 앱은 CLOSET_URL을 앞에 붙인다.
 *  비어 있으면 null (화면이 대체 이미지를 보여 준다) */
const previewSrc = (v: unknown): string | null => !isText(v) ? null : /^https?:\/\//.test(v) ? v : `${CLOSET_URL}${v}`

/** 서버의 id는 문자열이지만 숫자로 올 때를 대비해 문자열로 맞춘다. 비어 있거나 다른 모양이면 null */
const idText = (v: unknown): string | null => isText(v) ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : null

/** 응답 본문을 JSON 객체로 읽는다. JSON이 아니거나 객체가 아니면 잘못된 응답으로 본다 */
async function readObject(res: Response): Promise<Record<string, unknown>> {
  let raw: unknown
  try { raw = await res.json() } catch { raw = null }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badClosetResponse()
  return raw as Record<string, unknown>
}

/** 문자열만 남긴 배열. 배열이 아니면 빈 배열 */
const textList = (v: unknown): string[] => Array.isArray(v) ? v.filter(isText) : []

/** 서버 tidyStatus(camelCase)를 TidyStatus로. 칸이 없거나 모르는 값이면 null(표시 안 함). BE #235 */
const tidyOf = (v: unknown): TidyStatus | null =>
  (v === 'NONE' || v === 'PENDING' || v === 'RUNNING' || v === 'DONE' || v === 'FAILED' ? v : null)
/** 정리가 끝난(DONE) 옷의 사진 주소 끝에 &tidy=done을 붙인다. 서버의 사진 주소는 정리 전후로 같아서(BE #235),
 *  그대로 두면 React·브라우저가 정리 전 사진을 계속 보여 준다. 서버는 id 말고 다른 쿼리는 보지 않는다(ClosetPreviewController) */
const tidySrc = (url: string | null, tidy: TidyStatus | null) => (url && tidy === 'DONE' ? `${url}${url.includes('?') ? '&' : '?'}tidy=done` : url)

/** 서버 shareYn('Y'/'N', camelCase 칸 이름)을 true/false로. 칸이 없거나 다른 값이면 null(모름). BE #229 */
const sharedOf = (v: unknown): boolean | null => (v === 'Y' ? true : v === 'N' ? false : null)

/** 가짜 데이터 상태에서 쓰는 옷장. 서버의 CONFIRMED 옷을 흉내 낸다. 삭제하면 여기서 빠지고, 새로고침하면 처음으로 돌아온다 */
let mockCloset: ClosetDetail[] = [
  { id: '104', name: '아이보리 니트', cat: '상의', sub: '니트', color: '아이보리', hex: '#F1E9D6', styles: ['미니멀'], tags: ['데일리'], memo: null, isExcluded: false, isShared: null, tidy: null, previewUrl: null, wearCount: 3 },
  { id: '103', name: '블랙 슬랙스', cat: '하의', sub: '슬랙스', color: '블랙', hex: '#1E2235', styles: ['클래식'], tags: [], memo: '출근할 때 입기 좋음', isExcluded: false, isShared: null, tidy: null, previewUrl: null, wearCount: 12 },
  { id: '102', name: '카멜 코트', cat: '아우터', sub: '코트', color: '카멜', hex: null, styles: [], tags: [], memo: null, isExcluded: true, isShared: null, tidy: null, previewUrl: null, wearCount: 0 },
  { id: '101', name: '화이트 셔츠', cat: '상의', sub: '셔츠', color: '화이트', hex: '#FFFDF7', styles: ['클래식'], tags: ['데일리'], memo: null, isExcluded: true, isShared: null, tidy: null, previewUrl: null, wearCount: 1 },
]

/** 가짜 옷장의 정렬용 값 (화면에는 안 보이고 목록 순서에만 쓴다). 서버는 캘린더·추천 기록으로 세는 값이라 가짜 옷마다 정해 둔다.
 *  - lastWornDaysAgo: 마지막으로 입은 날이 오늘부터 며칠 전인지. null = 한 번도 안 입음 (wearCount 0과 맞춘다)
 *  - recCount: 오늘의 코디에 추천된 횟수
 *  여기 없는 옷(가짜 옷장에서 새로 등록한 옷)은 안 입음·추천 0으로 본다 */
const MOCK_SORT_VALUES: Record<string, { lastWornDaysAgo: number | null; recCount: number }> = {
  '104': { lastWornDaysAgo: 2, recCount: 2 },
  '103': { lastWornDaysAgo: 1, recCount: 7 },
  '102': { lastWornDaysAgo: null, recCount: 9 },
  '101': { lastWornDaysAgo: 30, recCount: 0 },
}

/** 가짜 옷장 목록을 서버와 같은 규칙으로 정렬한다 (12/2: 가짜 옷장에서는 정렬을 바꿔도 순서가 그대로였다).
 *  - 정렬 없음: 최근 넣은 순 (mockCloset 순서 그대로)
 *  - recently_worn 최근 입은 순(안 입은 옷은 끝) / least_recently_worn 오래 안 입은 순(안 입은 옷이 처음)
 *  - most_worn 입은 횟수가 많은 순(안 입은 옷은 끝) / most_recommended 추천 많은 순
 *  값이 같으면 서버처럼 최근 넣은 순을 지킨다 (sort는 안정 정렬이라 원래 순서가 남는다) */
function sortMockCloset(list: ClosetDetail[], sort?: ClosetSort): ClosetDetail[] {
  if (!sort) return list
  const v = (m: ClosetDetail) => MOCK_SORT_VALUES[m.id] ?? { lastWornDaysAgo: null, recCount: 0 }
  // 며칠 전 → 정렬 값. 안 입은 옷은 최근 입은 순에서 끝, 오래 안 입은 순에서 처음에 오도록 무한대로 둔다
  const ago = (m: ClosetDetail) => v(m).lastWornDaysAgo ?? Infinity
  const by: Record<ClosetSort, (x: ClosetDetail, y: ClosetDetail) => number> = {
    recently_worn: (x, y) => ago(x) - ago(y) || 0,
    least_recently_worn: (x, y) => ago(y) - ago(x) || 0,
    most_worn: (x, y) => y.wearCount - x.wearCount,
    most_recommended: (x, y) => v(y).recCount - v(x).recCount,
  }
  return [...list].sort(by[sort])
}

/**
 * 옷장 목록을 불러온다 (GET /api/closet/items). 순서는 서버가 정하고(filter.sort, 없으면 최근 넣은 순), 필터는 모두 선택이다.
 * - 가짜 데이터 상태는 입은 기록·추천 횟수가 없어서 sort를 무시하고 늘 같은 순서로 준다
 * - 한글 값은 URLSearchParams가 인코딩한다. 값이 비어 있으면 키를 적지 않는다 (서버는 빈 값·중복 키를 400으로 거절한다)
 * - 빈 결과는 오류가 아니라 { totalCount: 0, items: [] }
 * - 실패하면 ApiError를 던진다. 서버에 닿지 못하거나 시간이 지나도 응답이 없으면 status 0.
 *   화면에 보여 줄 때는 errorText(api/error.ts)를 쓴다
 */
export async function getItems(filter: ClosetFilter = {}): Promise<ClosetList> {
  if (MOCK.closet) {
    const found = mockCloset.filter((m) => (!filter.category || m.cat === filter.category) && (!filter.color || m.color === filter.color)
      && (!filter.recommend || m.isExcluded === (filter.recommend === 'N')))
    const list = sortMockCloset(found, filter.sort)
    return mock({ totalCount: list.length, items: list.map((m) => ({ id: m.id, name: m.name, previewUrl: m.previewUrl, isShared: m.isShared, tidy: m.tidy })) })
  }

  const query = new URLSearchParams()
  if (filter.category) query.set('category', filter.category)
  if (filter.color) query.set('color', filter.color)
  if (filter.recommend) query.set('recommend_yn', filter.recommend)
  if (filter.sort) query.set('sort', filter.sort) // 최근 넣은 순은 키를 아예 빼야 한다 (?sort= 빈 값은 400)
  const qs = query.toString()
  const res = await closetFetch(`/api/closet/items${qs ? `?${qs}` : ''}`, { timeoutMs: CLOSET_TIMEOUT_MS })
  if (!res.ok) throw closetError(res.status)

  const raw = await readObject(res)
  if (!Array.isArray(raw.items) || typeof raw.total_count !== 'number') throw badClosetResponse()
  const items = raw.items.map((row: unknown) => {
    const r = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>
    const id = idText(r.id)
    if (!id) throw badClosetResponse()
    const tidy = tidyOf(r.tidyStatus)
    return { id, name: isText(r.name) ? r.name : null, previewUrl: tidySrc(previewSrc(r.preview_url), tidy), isShared: sharedOf(r.shareYn), tidy }
  })
  return { totalCount: raw.total_count, items }
}

/**
 * 옷 한 벌의 상세를 불러온다 (GET /api/closet/items/{id}). id는 목록에서 받은 문자열을 그대로 쓴다.
 * 없거나 남의 옷·초안·이미 삭제된 옷이면 ApiError(404)를 던진다. 그 밖의 실패는 getItems와 같다.
 * 꼭 있어야 하는 값(id, 종류)이 없거나 틀리면 잘못된 응답(502)으로 본다. 나머지는 비어도 된다
 */
export async function getItem(id: string): Promise<ClosetDetail> {
  if (MOCK.closet) {
    const found = mockCloset.find((m) => m.id === id)
    if (!found) throw closetError(404)
    return mock({ ...found })
  }

  const res = await closetFetch(`/api/closet/items/${encodeURIComponent(id)}`, { timeoutMs: CLOSET_TIMEOUT_MS })
  if (!res.ok) throw closetError(res.status)

  const raw = await readObject(res)
  const itemId = idText(raw.id)
  if (!itemId || !isCategory(raw.category)) throw badClosetResponse()
  return {
    id: itemId,
    name: isText(raw.name) ? raw.name : null,
    cat: raw.category,
    sub: isText(raw.sub_category) ? raw.sub_category : null,
    color: isText(raw.color) ? raw.color : null,
    // 색 코드는 #RRGGBB 모양일 때만 쓴다 (칩의 배경색으로 쓰므로 이상한 값을 막는다)
    hex: isText(raw.color_hex) && /^#[0-9A-F]{6}$/i.test(raw.color_hex) ? raw.color_hex.toUpperCase() : null,
    styles: textList(raw.styles),
    tags: textList(raw.tags),
    memo: isText(raw.memo) ? raw.memo : null,
    isExcluded: raw.recommend_yn === 'N',
    isShared: sharedOf(raw.shareYn),
    tidy: tidyOf(raw.tidyStatus),
    previewUrl: tidySrc(previewSrc(raw.preview_url), tidyOf(raw.tidyStatus)),
    // 입은 횟수: 0 이상의 정수일 때만 쓰고, 없거나 이상한 값이면 0(아직 안 입음)으로 본다. 화면 하나 때문에 상세 전체를 실패로 만들지 않으려고
    wearCount: typeof raw.wearCount === 'number' && Number.isInteger(raw.wearCount) && raw.wearCount > 0 ? raw.wearCount : 0,
  }
}

/**
 * 옷을 삭제한다 (DELETE /api/closet/items/{id}). 서버는 논리 삭제라 DB 행과 사진 파일은 지우지 않고, 옷장에서만 사라진다.
 * - 성공하면 204(본문 없음)라서 json()을 부르지 않는다. 화면은 목록을 다시 불러온다
 * - 403(CSRF 토큰 없음·틀림)이면 /api/auth/me로 토큰을 새로 받아 한 번만 다시 보낸다 (logout과 같은 방식). /me가 로그인 안 됨이면 401로 알린다
 * - 이미 없는 옷이면 ApiError(404)를 던진다. 화면은 이것도 '사라진 옷'으로 보고 목록을 다시 불러온다
 */
export async function deleteItem(id: string): Promise<void> {
  if (MOCK.closet) {
    if (!mockCloset.some((m) => m.id === id)) throw closetError(404)
    mockCloset = mockCloset.filter((m) => m.id !== id)
    return mock(undefined)
  }

  const send = () => closetFetch(`/api/closet/items/${encodeURIComponent(id)}`, { method: 'DELETE', timeoutMs: CLOSET_TIMEOUT_MS })
  let res = await send()
  if (res.status === 403) {
    if (!(await fetchMe())) throw closetError(401) // 토큰을 받으러 갔더니 로그인이 풀려 있음
    res = await send()
  }
  if (res.status !== 204 && !res.ok) throw closetError(res.status)
}

/** 확정 저장·수정에 보낼 수 있는 칸 (프론트 이름). 적지 않은(undefined) 칸은 서버가 그대로 둔다 (확정 저장은 분석한 값, 수정은 지금 값).
 *  서버가 받는 칸은 이름(50자까지)·종류·세부 종류·색·색 코드·스타일·태그·메모, 그리고 수정에서만 추천 제외다. 스타일·태그는 아직 쓰지 않아 뺐다
 *  - excluded: 추천에서 뺄지(true) 되돌릴지(false). 서버 recommend_yn 'N'/'Y'로 보낸다.
 *    수정(updateItem)에서만 쓴다. 확정 저장에 보내면 서버가 400을 줘서 createItem은 이 칸을 받지 않는다 (ConfirmEdit)
 *  - shared: 친구에게 공개할지(true) 말지(false). 서버 shareYn 'Y'/'N'(camelCase, 정확히 대문자)로 보낸다 (12/4 BE #229).
 *    수정에서만 쓴다(확정 저장은 받지 않음). 진행 중인 코디 부탁의 후보 옷이면 실제로 바꿀 때 409 (같은 값은 괜찮음) */
export type ClosetEdit = {
  name?: string; memo?: string | null; cat?: Category; sub?: string | null; color?: string; hex?: string | null
  excluded?: boolean; shared?: boolean
}

/** 확정 저장(createItem)에 보낼 수 있는 칸. 추천 제외·공개는 서버가 확정 저장에서 받지 않는다 (새 옷은 늘 추천에 포함, 비공개로 시작) */
export type ConfirmEdit = Omit<ClosetEdit, 'excluded' | 'shared'>

/** ClosetEdit을 서버 칸 이름의 JSON으로 바꾼다. 적지 않은 칸은 빼고, 지우는 값은 서버 규칙대로 보낸다
 *  (세부 종류·색 코드는 null, 메모는 빈 문자열 ""). 메모를 null로 보내면 서버가 400을 주기 때문에 null이면 ""로 바꾼다 */
function editBody(e: ClosetEdit): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  if (e.name !== undefined) body.name = e.name
  if (e.cat !== undefined) body.category = e.cat
  if (e.sub !== undefined) body.sub_category = e.sub
  if (e.color !== undefined) body.color = e.color
  if (e.hex !== undefined) body.hex = e.hex
  if (e.memo !== undefined) body.memo = e.memo ?? ''
  if (e.excluded !== undefined) body.recommend_yn = e.excluded ? 'N' : 'Y'
  if (e.shared !== undefined) body.shareYn = e.shared ? 'Y' : 'N'
  return body
}

/** 수정(PATCH)·확정 저장(POST confirm) 요청을 보낸다. 둘 다 JSON 본문을 받고 204(본문 없음)로 끝난다.
 *  403(CSRF 토큰 없음·틀림)이면 /me로 토큰을 새로 받아 한 번만 다시 보낸다 (삭제와 같은 방식). /me가 로그인 안 됨이면 401로 알린다.
 *  notFound를 주면 404일 때 그 문구를 쓴다 (confirm의 404는 '이미 저장했거나 없는 옷'이라 문구가 다르다) */
async function sendEdit(method: 'PATCH' | 'POST', path: string, edit: ClosetEdit, notFound?: string): Promise<void> {
  const body = JSON.stringify(editBody(edit))
  const send = () => closetFetch(path, { method, body, timeoutMs: CLOSET_TIMEOUT_MS })
  let res = await send()
  if (res.status === 403) {
    if (!(await fetchMe())) throw closetError(401)
    res = await send()
  }
  if (res.status === 404 && notFound) throw new ApiError(404, 'NOT_FOUND', notFound)
  // 409는 공개 여부를 바꿀 때만 온다: 진행 중인 코디 부탁(입을 날이 오늘 이후, 취소 안 됨)의 후보 옷 (BE #229, 정책 #181).
  // 본문이 없고, 같이 보낸 다른 칸(이름·메모)도 저장되지 않는다. 문구는 BE 명세 'CLOSET_ITEM_SHARE_API_FE'(12/4)가 정한 그대로
  if (res.status === 409) throw new ApiError(409, 'SHARE_LOCKED', '진행 중인 코디 부탁에 포함된 옷은 공개 설정을 바꿀 수 없어요')
  if (res.status !== 204 && !res.ok) throw closetError(res.status)
}

/**
 * 옷 한 벌을 수정한다 (PATCH /api/closet/items/{id}). 바꿀 칸만 edit에 적는다
 * (예: { name: '내 최애 티' }, { memo: null }은 메모 지우기, { excluded: true }는 추천에서 빼기).
 * 성공하면 본문 없이 끝난다. 없거나 남의 옷이면 ApiError(404), 값이 잘못되면(이름 50자 초과 등) 400
 */
export async function updateItem(id: string, edit: ClosetEdit): Promise<void> {
  if (MOCK.closet) {
    if (!mockCloset.some((m) => m.id === id)) throw closetError(404)
    mockCloset = mockCloset.map((m) => m.id !== id ? m : {
      ...m, ...(edit.name !== undefined && { name: edit.name }), ...(edit.memo !== undefined && { memo: edit.memo || null }),
      ...(edit.excluded !== undefined && { isExcluded: edit.excluded }), ...(edit.shared !== undefined && { isShared: edit.shared }),
    })
    return mock(undefined)
  }
  return sendEdit('PATCH', `/api/closet/items/${encodeURIComponent(id)}`, edit)
}

/**
 * 옷 등록의 마지막 단계: 사진 분석으로 서버에 DRAFT로 저장된 옷을 확정해 옷장에 넣는다 (POST /api/closet/items/{id}/confirm).
 * 분석만 하면 서버 DB에는 AI가 만든 이름이 임시로 들어 있어서, 사용자가 확인 창에서 고친 이름·종류·색·메모를 여기서 서버에 남긴다.
 * - draftId: 분석 응답의 id (analyzeItemPhoto 결과의 draftId). edit에는 확인 창에서 고친 값을 모두 담는다
 * - 서버는 색이 없는 DRAFT를 확정하지 못해(400) 색은 꼭 있어야 한다. 이미 확정했거나 없는 옷이면 ApiError(404)
 * - 성공하면 204(본문 없음)라서 json()을 부르지 않는다. 403이면 토큰을 새로 받아 한 번만 다시 보낸다 (sendEdit)
 */
export async function createItem(draftId: string, edit: ConfirmEdit): Promise<void> {
  if (MOCK.closet) {
    // 가짜 데이터 상태에서는 가짜 옷장에도 바로 나오게 넣는다
    mockCloset = [{
      id: draftId, name: edit.name ?? null, cat: edit.cat ?? '상의', sub: edit.sub ?? null, color: edit.color ?? null, hex: edit.hex ?? null,
      styles: [], tags: [], memo: edit.memo || null, isExcluded: false, isShared: null, tidy: null, previewUrl: null, wearCount: 0,
    }, ...mockCloset]
    return mock(undefined)
  }
  return sendEdit('POST', `/api/closet/items/${encodeURIComponent(draftId)}/confirm`, edit, '이미 저장했거나 찾을 수 없는 옷이에요')
}
