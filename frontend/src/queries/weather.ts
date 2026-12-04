// 오늘 날씨(서버 데이터)를 TanStack Query로 읽는 훅. 요청 함수는 api/weather.ts의 fetchWeather다.
// - 쿼리 키는 기상청 격자(nx·ny)다. 지역을 옮기면 키가 바뀌어 새로 받고, 받는 사이 다른 지역으로 바뀌어도 늦게 온 날씨가 섞이지 않는다
// - 격자와 지역 이름은 세션 저장소(stores/session.ts)에 있고, 정하는 흐름은 locate.tsx에 있다
// - 30분 안에 받은 날씨는 다시 받지 않는다 (기상청 단기예보가 그보다 자주 바뀌지 않는다)
// - 아직 못 받았거나 실패하면 처음 값(DEFAULT_WEATHER)을 보여 준다 (예전 고정 날씨와 같은 값)
import { useQuery } from '@tanstack/react-query'
import type { Grid } from '../api/region'
import { fetchWeather } from '../api/weather'
import type { Weather } from '../api/weather'
import { useSessionStore } from '../stores/session'

/** 날씨 캐시 이름 */
export const weatherKey = (grid: Grid) => ['weather', grid.nx, grid.ny] as const
/** 날씨를 다시 받지 않는 시간(밀리초) */
export const WEATHER_STALE_MS = 30 * 60 * 1000
/** 지역을 모르거나 날씨를 아직 못 받았을 때 보여 주는 값 */
export const DEFAULT_WEATHER: Weather = { now: 9, low: 4, high: 12, sky: '맑음' }

/** 내 지역의 오늘 날씨. 지역을 모르면 요청하지 않고 처음 값을 돌려준다 */
export function useWeather(): Weather {
  const grid = useSessionStore((s) => s.grid), region = useSessionStore((s) => s.region)
  const q = useQuery({
    queryKey: grid ? weatherKey(grid) : ['weather', 'none'],
    queryFn: () => fetchWeather(grid!),
    enabled: !!grid && !!region,
    staleTime: WEATHER_STALE_MS,
  })
  return q.data ?? DEFAULT_WEATHER
}
