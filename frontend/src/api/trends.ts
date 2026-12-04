// 패션 상승 트렌드 불러오기 (BE PR #234, closet-service, FASHION_TRENDS_API_FE.md). 홈 아래 'Fashion Trends'가 쓴다
// (TanStack Query 훅 queries/trends.ts의 useFashionTrends가 부르고 캐시에 담는다).
//  - GET /api/fashion/trends. 공개 조회라 로그인·CSRF가 필요 없고, 보내는 값(쿼리·본문)도 없다
//  - 네이버 쇼핑인사이트의 과거 클릭 지수로 계산한 자체 상승 순위다. 예측·판매량·네이버 공식 순위가 아니다
//  - men(남성의류 카테고리)·women(여성의류 카테고리)마다 상승률이 높은 키워드 최대 6개. 클릭한 사람의 성별 구분이 아니다
//  - 서버 상태(DISABLED·PREPARING·READY·STALE·EXPIRED)는 모두 HTTP 200으로 온다. 네트워크·프록시 오류는 200이 아닐 수 있다
//  - 예전 응답의 최상위 rising·falling은 BE에서 없어졌다(Breaking change). 그 모양이 오면 잘못된 응답으로 본다
// 가짜 데이터 분기는 두지 않는다: 늘 서버를 부른다 (12/4 결정 '새로 연결하는 API에는 MOCK 분기를 만들지 않음')
import { ApiError } from './error'
import { closetFetch } from './client'

/** 서버 상태. READY·STALE에서만 순위를 보여 준다 (STALE은 이전 기준일 순위라 안내를 함께 붙임) */
export type TrendStatus = 'DISABLED' | 'PREPARING' | 'READY' | 'STALE' | 'EXPIRED'
/** 카테고리: men = 남성의류(50000169), women = 여성의류(50000167) */
export type TrendCategory = 'men' | 'women'
/** 카테고리 탭 이름 (명세: '남성의류'·'여성의류'로 쓴다). 탭 순서도 이 순서 */
export const TREND_CATEGORIES: Record<TrendCategory, string> = { men: '남성의류', women: '여성의류' }
/** 순위 한 줄. keyword: 띄어쓰기를 포함한 검색어 원문, changePercent: 전주 대비 클릭 지수 평균 증감률(%, 소수 둘째 자리) */
export type TrendEntry = { keyword: string; changePercent: number }

/**
 * 서버 기준으로 계산한 만료 시점. 둘 중 하나라도 지나면 만료다 (wall: 기기 시계, mono: performance.now — 기기 시계를 바꿔도 안 흔들림).
 * 만료 시각을 응답 받은 때부터 24시간으로 다시 주지 않고, 서버의 expiresAt까지 남은 시간만 쓴다 (명세 §5)
 */
export type TrendDeadline = { wall: number; mono: number }

/**
 * 화면에 넘기는 트렌드.
 * - asOf: 최근 완료 7일의 마지막 날짜(YYYY-MM-DD, 한국 날짜). 날짜 문자열 그대로 둔다(UTC 자정으로 바꾸면 다른 날로 보일 수 있음)
 * - expiresAt: 서버 만료 시각(ISO 문자열 원문). 같은 스냅샷인지 가릴 때 쓴다
 * - deadline: 만료 시점 (READY·STALE이고 expiresAt이 있을 때만). 없으면 null
 */
export type FashionTrends = {
  status: TrendStatus
  asOf: string | null
  expiresAt: string | null
  men: TrendEntry[]
  women: TrendEntry[]
  deadline: TrendDeadline | null
}

/** 요청을 기다리는 시간(밀리초). 서버는 메모리 캐시만 읽어서 빠르다 (명세: 5초) */
const TRENDS_TIMEOUT_MS = 5_000
const STATUSES: readonly TrendStatus[] = ['DISABLED', 'PREPARING', 'READY', 'STALE', 'EXPIRED']

const badResponse = () => new ApiError(502, 'BAD_RESPONSE', '트렌드 순위를 불러오지 못했어요')
const textOrNull = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)

/** men·women 한 칸의 rising 배열을 검사한다. 배열이 아니거나 줄 모양이 틀리면 잘못된 응답. 0개도 정상 */
function toEntries(v: unknown): TrendEntry[] {
  const rising = v && typeof v === 'object' ? (v as { rising?: unknown }).rising : undefined
  if (!Array.isArray(rising)) throw badResponse()
  return rising.map((e): TrendEntry => {
    const r = (e ?? {}) as Record<string, unknown>
    if (typeof r.keyword !== 'string' || !r.keyword || typeof r.changePercent !== 'number' || !Number.isFinite(r.changePercent)) throw badResponse()
    return { keyword: r.keyword, changePercent: r.changePercent }
  })
}

/** ISO 시각을 밀리초로. 서버는 소수 9자리(나노초)까지 보내는데, 일부 브라우저(예전 Safari·iOS WebView)는 소수 3자리를 넘으면 못 읽어서 3자리로 자른다 */
export const parseInstant = (s: string) => Date.parse(s.replace(/(\.\d{3})\d+/, '$1'))

/** 만료 시점을 계산한다. serverNow: 서버가 응답한 시각(밀리초), rtt: 왕복 시간(밀리초). 남은 시간이 0 이하면 이미 만료(마감이 지금) */
function deadlineOf(expiresAt: number, serverNow: number, rtt: number): TrendDeadline {
  const left = expiresAt - serverNow - rtt
  return { wall: Date.now() + left, mono: performance.now() + left }
}

/** 만료까지 남은 시간(밀리초). 0 이하면 만료. 기기 시계와 performance.now 중 더 일찍 끝나는 쪽을 따른다 */
export const remainingMs = (d: TrendDeadline) => Math.min(d.wall - Date.now(), d.mono - performance.now())

/**
 * 패션 상승 트렌드를 불러온다.
 * - 결과: FashionTrends. READY·STALE이 아니면 men·women은 서버가 준 대로(보통 빈 배열)
 * - 만료 시점: 서버 Date 헤더로 '서버의 지금'을 잡고, Date가 초 단위라 생기는 오차(최대 1초)와 왕복 시간을 빼서 짧게 잡는다.
 *   웹 배포는 nginx `location /api`를 거치는 같은 출처라 Date(nginx가 붙인 값)를 늘 읽는다. 출처가 다른 Capacitor 앱(VITE_CLOSET_API_URL)은
 *   서버가 `Access-Control-Expose-Headers: Date`를 주지 않으면 못 읽어서, 그때는 기기 시계를 '서버의 지금'으로 쓴다 [확인 필요: 앱에서 Date 노출]
 * - 실패: 서버에 닿지 못함·5초 초과(ApiError 0), 200이 아닌 응답, 모양이 다른 응답(502 BAD_RESPONSE)
 */
export async function fetchFashionTrends(): Promise<FashionTrends> {
  const sentMono = performance.now()
  const res = await closetFetch('/api/fashion/trends', { timeoutMs: TRENDS_TIMEOUT_MS, headers: { Accept: 'application/json' } })
  // 명세된 오류 코드가 없어 상태 코드로 둔다 (API_INTEGRATION: 표에 없는 코드는 HTTP_<status>)
  if (!res.ok) throw new ApiError(res.status, `HTTP_${res.status}`, '트렌드 순위를 불러오지 못했어요')
  let raw: unknown
  try { raw = await res.json() } catch { throw badResponse() }
  const rtt = performance.now() - sentMono
  if (!raw || typeof raw !== 'object') throw badResponse()
  const r = raw as Record<string, unknown>
  const status = STATUSES.find((s) => s === r.status)
  if (!status) throw badResponse()
  const asOf = textOrNull(r.asOf), expiresAt = textOrNull(r.expiresAt)
  const men = toEntries(r.men), women = toEntries(r.women)
  let deadline: TrendDeadline | null = null
  const expiresMs = expiresAt ? parseInstant(expiresAt) : NaN
  if ((status === 'READY' || status === 'STALE') && Number.isFinite(expiresMs)) {
    const dateMs = Date.parse(res.headers.get('Date') ?? '')
    // Date 헤더는 초 단위로 잘려 와서 실제 서버 시각은 최대 1초 늦을 수 있다. 수명이 늘지 않게 1초를 더해 '서버의 지금'을 늦게 잡는다
    const serverNow = Number.isFinite(dateMs) ? dateMs + 1000 : Date.now()
    deadline = deadlineOf(expiresMs, serverNow, rtt)
  }
  return { status, asOf, expiresAt, men, women, deadline }
}
