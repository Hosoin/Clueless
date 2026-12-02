// 화면별 보기 상태: 탭·필터·정렬, 캘린더에서 보던 달·고른 날, 돌아갈 화면. Zustand 저장소다.
// 앱 안에서만 쓰는 값이지만 탭을 옮겨 다녀도 남아야 해서 화면 컴포넌트(useState)가 아니라 여기에 둔다.
// 서버에서 받은 데이터(옷·캘린더 등)는 여기에 두지 않는다. 그건 TanStack Query 캐시(src/queries/)가 맡는다.
import { create } from 'zustand'
import { devtools } from 'zustand/middleware'
import { todayDateKey } from '../data/dates'

type ViewData = {
  /** 캘린더: 달력 / 저장한 코디 */
  kView: 'cal' | 'saved'
  /** 캘린더에서 보고 있는 달(YYYY-MM)과 고른 날(YYYY-MM-DD) */
  calMonth: string
  calSel: string
  /** calSel을 정할 때의 오늘(YYYY-MM-DD). 자정이 지나 오늘이 바뀌었을 때 '오늘을 고르고 있었는지' 알아보려고 둔다 (actions.ts rollDay) */
  calDay: string
  /** 옷장: 내 옷 / 추천 제외, 종류 탭, 색 거르기(null = 모든 색), 정렬(Closet.tsx의 SORTS 순서) */
  cView: 'items' | 'ex'
  cTab: string
  cColor: string | null
  cSort: number
  /** 커뮤니티: 인기 / 최신 / 팔로잉, 챌린지 참여 글만 보기 */
  cmTab: string
  chOnly: boolean
  /** MY: 내 게시물 / 저장한 글 */
  myTab: 'posts' | 'saved'
  /** 글 보기에서 돌아갈 화면, 로그인 뒤 돌아갈 화면 */
  postFrom: string
  loginBack: string
  /** 하단 탭을 다시 누른 횟수 (탭 주소별). 화면 안의 useState(옷장의 선택 모드 등)는 이 값이 바뀌면 처음 값으로 되돌린다 (actions.ts resetTab) */
  tabResets: Record<string, number>
}

type ViewActions = {
  setCalendarView: (v: ViewData['kView']) => void
  /** 캘린더에서 보는 달을 옮긴다 (d: -1 이전 달, 1 다음 달) */
  moveCalendarMonth: (d: number) => void
  /** 캘린더에서 날을 고른다 (YYYY-MM-DD) */
  selectCalendarDay: (date: string) => void
  setClosetView: (v: ViewData['cView']) => void
  setClosetTab: (tab: string) => void
  setClosetSort: (sort: number) => void
  setClosetColor: (color: string | null) => void
  /** 옷장을 '내 옷 · 전체 · 모든 색 · 최근 넣은 순'으로 (옷을 새로 넣은 뒤 다 보이게) */
  resetClosetFilters: () => void
  setCommunityTab: (tab: string) => void
  toggleChallenge: () => void
  setMyTab: (tab: ViewData['myTab']) => void
  setPostFrom: (from: string) => void
  setLoginBack: (path: string) => void
  reset: () => void
}

/** 오늘이 든 달과 오늘. 처음 상태와 '오늘로 되돌리기'에 쓴다 */
export const todayCalendar = () => { const today = todayDateKey(); return { calMonth: today.slice(0, 7), calSel: today, calDay: today } }

/** 처음 상태 (앱을 켤 때, 로그아웃할 때). 오늘 날짜가 들어가서 함수로 둔다 */
const initial = (): ViewData => ({
  kView: 'cal', ...todayCalendar(),
  cView: 'items', cTab: '전체', cColor: null, cSort: 0,
  cmTab: '인기', chOnly: false, myTab: 'posts',
  postFrom: 'community', loginBack: '/',
  tabResets: {},
})

/** 'YYYY-MM'에 d달을 더한 달 */
const addMonth = (month: string, d: number) => {
  const [y, m] = month.split('-').map(Number), date = new Date(y, m - 1 + d, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

export const useViewStore = create<ViewData & ViewActions>()(devtools((set) => ({
  ...initial(),
  setCalendarView: (kView) => set({ kView }),
  moveCalendarMonth: (d) => set((s) => ({ calMonth: addMonth(s.calMonth, d) })),
  selectCalendarDay: (calSel) => set({ calSel }),
  setClosetView: (cView) => set({ cView }),
  setClosetTab: (cTab) => set({ cTab }),
  setClosetSort: (cSort) => set({ cSort }),
  setClosetColor: (cColor) => set({ cColor }),
  resetClosetFilters: () => set({ cView: 'items', cTab: '전체', cColor: null, cSort: 0 }),
  setCommunityTab: (cmTab) => set({ cmTab }),
  toggleChallenge: () => set((s) => ({ chOnly: !s.chOnly })),
  setMyTab: (myTab) => set({ myTab }),
  setPostFrom: (postFrom) => set({ postFrom }),
  setLoginBack: (loginBack) => set({ loginBack }),
  reset: () => set(initial()),
}), { name: 'view', enabled: import.meta.env.DEV }))
