// 오늘 날씨 불러오기. 위쪽 날씨 칸(Layout.tsx)과 홈의 겹쳐 입기 문구가 쓴다 (값은 store.ts의 S.weather에 넣는다).
// 지역(시/도·시/군/구, api/region.ts의 Region)을 받아 그 지역의 날씨를 돌려준다.
// 지금은 BE 날씨 API가 없어서 항상 가짜 날씨를 돌려준다. 지역마다 조금씩 다른 값을 줘서, 지역이 바뀌면 날씨 칸이 바뀌는 것을 볼 수 있게 했다.
// BE 명세를 받으면 이 함수 안만 바꾼다 (화면·상태는 그대로). 그 전에는 fetch 코드와 API 주소를 넣지 않는다 (CLAUDE.md, API_CONVENTION 'BE 확인 필요')
//  - 보낼 값(예정): 시/도와 시/군/구 이름(예: 서울특별시, 마포구). 행정구역 코드로 보낼지는 BE와 정한다
//  - 받을 값(예정): 지금 기온·오늘 최저·최고 기온(°C), 하늘 상태
import { mock } from './client'
import type { Region } from './region'

/** 날씨. now: 지금 기온, low·high: 오늘 최저·최고 기온(°C, 정수), sky: 하늘 상태(맑음·구름많음·흐림 등 화면에 보여 줄 말. 위쪽 날씨 칸은 맑음과 비를 그림으로 바꿔 보여 준다, Layout.tsx의 SkyLabel) */
export type Weather = { now: number; low: number; high: number; sky: string }

/** 가짜 날씨의 기준값 (예전 store.ts의 고정 날씨와 같은 값) */
const BASE: Weather = { now: 9, low: 4, high: 12, sky: '맑음' }
/** 가짜 하늘 상태. 지역마다 이 중 하나를 고른다 */
const SKIES = ['맑음', '구름많음', '흐림']

/** 지역 이름으로 정하는 0 이상의 수. 같은 지역은 늘 같은 가짜 날씨가 나오게 하려고 쓴다 (무작위면 새로고침할 때마다 바뀜) */
const seedOf = (r: Region) => [...`${r.sido}${r.sigungu}`].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 9973, 7)

/**
 * 지역의 오늘 날씨를 불러온다.
 * - 입력: 시/도·시/군/구 (시/군/구가 없는 세종 등은 빈 문자열)
 * - 결과: Weather. 지금은 가짜 값 (기준값에서 지역마다 -3~+3°C, 하늘 상태도 지역마다 다름)
 * - 실패하면 예외를 던진다 (BE를 붙인 뒤). 부르는 쪽(locate.tsx)은 실패하면 날씨를 그대로 둔다
 */
export async function fetchWeather(region: Region): Promise<Weather> {
  const seed = seedOf(region)
  const shift = (seed % 7) - 3
  return mock({ now: BASE.now + shift, low: BASE.low + shift, high: BASE.high + shift, sky: SKIES[seed % SKIES.length] }, 300)
}
