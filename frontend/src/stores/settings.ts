// 사용자가 설정 화면에서 고르는 값. Zustand 저장소다.
// 지금은 설정 화면의 추천·커뮤니티 칸을 숨겨 두어(Settings.tsx) 처음 값 그대로 쓰지만, 홈 추천과 커뮤니티가 이 값을 읽는다.
// 서버에 저장하지 않아서 새로고침하면 처음 값으로 돌아온다 (설정 API가 생기면 TanStack Query로 옮긴다)
import { create } from 'zustand'
import { devtools } from 'zustand/middleware'

type SettingsData = {
  /** 이 날수 안에 입은 옷은 홈 추천에서 뺀다 (3·7·14일) */
  recentDays: number
  /** 새 글의 기본 공개 범위 */
  defScope: string
  /** 커뮤니티 글에 내 옷장 비교를 보여 줄지 */
  cmpOn: boolean
}

const initial = (): SettingsData => ({ recentDays: 3, defScope: '전체 공개', cmpOn: true })

export const useSettingsStore = create<SettingsData & {
  setRecentDays: (days: number) => void
  setDefaultScope: (scope: string) => void
  setClosetComparison: (on: boolean) => void
  reset: () => void
}>()(devtools((set) => ({
  ...initial(),
  setRecentDays: (recentDays) => set({ recentDays }),
  setDefaultScope: (defScope) => set({ defScope }),
  setClosetComparison: (cmpOn) => set({ cmpOn }),
  reset: () => set(initial()),
}), { name: 'settings', enabled: import.meta.env.DEV }))
