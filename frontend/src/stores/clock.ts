// 오늘 날짜(YYYY-MM-DD). Zustand 저장소다.
// 앱을 켜 둔 채 자정이 지나면 actions.ts의 rollDay가 새 날로 바꾸고, 이 값을 읽는 화면(캘린더·홈)이 다시 그려진다.
// "며칠 전" 같은 계산은 그릴 때마다 지금 시각으로 하므로(data/dates.ts), 이 값은 '날이 바뀌었다'는 신호로 쓴다
import { create } from 'zustand'
import { devtools } from 'zustand/middleware'
import { todayDateKey } from '../data/dates'

export const useClockStore = create<{ today: string }>()(devtools(() => ({ today: todayDateKey() }), { name: 'clock', enabled: import.meta.env.DEV }))
