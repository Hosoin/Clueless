// 오늘 날씨 불러오기. 위쪽 날씨 칸(Layout.tsx)과 홈의 겹쳐 입기 문구가 쓴다 (TanStack Query 훅 queries/weather.ts의 useWeather가 부르고 캐시에 담는다).
// closet-service의 날씨 API(GET /api/weather?nx={nx}&ny={ny}, 기상청 단기예보)를 부른다. 로그인 없이 부를 수 있다.
//  - 보내는 값: 기상청 격자(nx, ny). 시/군/구 이름이 아니라 위치 좌표를 바꾼 격자다 (api/region.ts의 toGrid)
//  - 받는 값: 가장 가까운 시간의 예보 1개(forecasts[0])와 오늘 최저·최고 기온(dailyTemperatures[0])
//  - 화면에 넘기는 값: { now, low, high, sky } (°C 정수, 하늘 상태 한국어). 화면·상태는 이 모양만 안다
// VITE_MOCK_WEATHER=true면 서버를 부르지 않고 가짜 날씨를 준다 (기상청 키 KMA_SERVICE_KEY가 없는 로컬 백엔드에서 화면을 볼 때)
import { ApiError } from './error'
import { MOCK, closetFetch, mock } from './client'
import type { Grid } from './region'

/** 날씨. now: 지금 기온, low·high: 오늘 최저·최고 기온(°C, 정수), sky: 하늘 상태(맑음·구름많음·흐림·비·눈 등 화면에 보여 줄 말. 위쪽 날씨 칸은 맑음과 비를 그림으로 바꿔 보여 준다, Layout.tsx의 SkyLabel) */
export type Weather = { now: number; low: number; high: number; sky: string }

/** 날씨 API 응답 중 이 파일이 읽는 부분. 서버 필드 이름 그대로 둔다 (backend forecastSevice의 ForecastResponse) */
type ForecastResponse = {
  forecasts?: {
    temperature?: number | null // 기온(°C)
    precipitationType?: number | null // 강수 형태 코드. 0이면 비·눈 없음
    precipitationTypeDescription?: string | null // 강수 형태 한국어(비, 비/눈, 눈, 소나기 등)
    skyDescription?: string | null // 하늘 상태 한국어(맑음, 구름많음, 흐림)
  }[]
  dailyTemperatures?: { minTemperature?: number | null; maxTemperature?: number | null }[]
}

/** 날씨 요청을 기다리는 시간(밀리초). 기상청을 거쳐 오므로 1~2초 걸릴 수 있다. 넘으면 날씨를 그대로 둔다 */
const WEATHER_TIMEOUT_MS = 10_000

/** 가짜 날씨 (예전 store.ts의 고정 날씨와 같은 값) */
const MOCK_WEATHER: Weather = { now: 9, low: 4, high: 12, sky: '맑음' }

/** 숫자인지 (null·undefined·NaN이면 false). 서버가 값을 비워 보낼 수 있어서 쓴다 */
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/**
 * 날씨 API 응답을 화면용 Weather로 바꾼다.
 * - now: 첫 시간별 예보의 기온. 없으면 쓸 수 없는 응답이라 예외를 던진다
 * - low·high: 오늘 최저·최고 기온. 서버가 비워 보내면 now로 채운다. 서버가 시간별 예보로 계산한 값(partial)도 그대로 쓴다
 * - sky: 비·눈이 오면(강수 형태가 0이 아님) 강수 형태(비·눈 등), 아니면 하늘 상태(맑음·구름많음·흐림).
 *   비 오는 날 '흐림'보다 '비'가 옷 고르기에 더 중요해서 강수를 먼저 본다
 */
function toWeather(raw: ForecastResponse): Weather {
  const f = raw.forecasts?.[0]
  if (!f || !isNum(f.temperature)) throw new ApiError(502, 'BAD_RESPONSE', '날씨를 불러오지 못했어요')
  const now = Math.round(f.temperature)
  const day = raw.dailyTemperatures?.[0]
  const low = isNum(day?.minTemperature) ? Math.round(day.minTemperature) : now
  const high = isNum(day?.maxTemperature) ? Math.round(day.maxTemperature) : now
  const rainy = isNum(f.precipitationType) && f.precipitationType !== 0 && f.precipitationTypeDescription
  const sky = (rainy ? f.precipitationTypeDescription : f.skyDescription) || '맑음'
  // 일 최저·최고와 시간별 예보는 기상청이 따로 내서, 반올림하면 지금 기온이 범위를 살짝 벗어날 수 있다. 그때는 범위를 넓혀 맞춘다
  return { now, low: Math.min(low, now), high: Math.max(high, now), sky }
}

/**
 * 격자(nx, ny)의 오늘 날씨를 불러온다.
 * - 입력: 기상청 격자 (api/region.ts의 fetchRegion이 준 grid)
 * - 결과: Weather
 * - 실패하면 ApiError를 던진다. 부르는 쪽(locate.tsx의 applyRegion)은 실패하면 날씨를 그대로 두고 알리지 않는다
 *   (격자 범위 밖 400, 서버에 기상청 키가 없음 503, 기상청 오류 502·504, 연결 실패·시간 초과 0)
 */
export async function fetchWeather(grid: Grid): Promise<Weather> {
  if (MOCK.weather) return mock(MOCK_WEATHER, 300)
  // 한반도 밖 좌표(해외 등)는 격자 범위를 벗어나 서버가 400을 준다. 보내기 전에 막는다
  if (grid.nx < 1 || grid.nx > 149 || grid.ny < 1 || grid.ny > 253) throw new ApiError(400, 'OUT_OF_RANGE', '이 지역의 날씨는 볼 수 없어요')
  const res = await closetFetch(`/api/weather?nx=${grid.nx}&ny=${grid.ny}`, { timeoutMs: WEATHER_TIMEOUT_MS })
  if (!res.ok) throw new ApiError(res.status, 'WEATHER_FAILED', '날씨를 불러오지 못했어요')
  let raw: unknown
  try { raw = await res.json() } catch { raw = null } // 본문이 JSON이 아니면 아래에서 실패로 처리
  if (!raw || typeof raw !== 'object') throw new ApiError(502, 'BAD_RESPONSE', '날씨를 불러오지 못했어요')
  return toWeather(raw as ForecastResponse)
}
