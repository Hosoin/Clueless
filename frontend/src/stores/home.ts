// 홈 화면의 상태: 코디 줄에서 고른 옷, 겹옷 줄, 보기(룩북·아바타), 고른 스타일, 서버에서 받은 추천, 옷 고르기 창 정렬, 트렌드. Zustand 저장소다.
// - 줄에 놓일 옷 목록은 가짜 옷장(stores/mock.ts)과 설정(stores/settings.ts)에서 계산한다 (rules.ts의 lists·comboOf)
// - 서버 추천(api/outfits.ts)은 '저장 요청(POST)'이라 TanStack Query 캐시가 아니라 useMutation으로 보내고(queries/outfits.ts),
//   받은 결과만 여기(srvRec)에 둔다. 탭을 옮겨 다녀도 홈 카드에 남아야 해서다. 새로고침·로그아웃하면 사라진다
// - 탭을 옮겨 다녀도 남아야 하는 값이라 Home.tsx의 useState가 아니라 여기에 둔다
import { create } from 'zustand'
import { devtools } from 'zustand/middleware'
import { useShallow } from 'zustand/react/shallow'
import type { Recommendation } from '../api/outfits'
import { comboOf, effectiveSelection, isExtra, lists, ranked } from '../rules'
import type { Combo, ExtraKey, ExtrasOn, Picks, RowKey } from '../rules'
import type { Item } from '../data/types'
import { useMockStore } from './mock'
import { useSettingsStore } from './settings'
import type { TrendCategory } from '../api/trends'

type HomeData = {
  /** 지금 보여 주는 추천 코디 번호 (가짜 추천 코디 목록 mock.outfits의 순서) */
  oi: number
  /** 줄마다 고른 옷의 id. 실제로 보이는 옷은 rules.ts의 effectiveSelection이 줄 목록에 맞춰 정한다 */
  pick: Picks
  /** 겹옷 줄(덧입기·재킷·코트)을 켰는지 */
  on: ExtrasOn
  /** '최근 입은 옷 빼고 추천'을 켰는지 */
  fresh: boolean
  /** 룩북(줄) 보기 / 아바타 보기 */
  view: 'rows' | 'avatar'
  /** '오늘 코디로 정했어요'로 고른 코디의 comboKey */
  chosenKey: string | null
  /** 마지막으로 맞춘 추천 코디가 화면 줄에 실제로 놓인 모양(comboKey). 지금 줄이 추천 코디 그대로인지(showsOutfit) 볼 때 쓴다 */
  appliedKey: string
  /** 고른 스타일 (null = '추천', 스타일 없이 기본 추천). 서버 추천 요청의 style과 같은 규칙이다 */
  pickedStyle: string | null
  /** 서버에서 받은 추천 코디 (아직 안 받았으면 null) */
  srvRec: Recommendation | null
  /** 고른(오늘 캘린더에 넣은) 추천의 requestId */
  recPicked: string | null
  /** 하루 5회를 다 쓴 날 (YYYY-MM-DD). 그날에는 추천 버튼을 막는다 */
  recLimitDay: string | null
  /** 옷 고르기 창의 정렬: 잘 어울리는 순 / 오래 안 입은 순 (창을 다시 열어도 유지) */
  pkSort: 'fit' | 'old'
  /** 홈 아래 패션 트렌드(서버 순위, queries/trends.ts): 고른 카테고리(남성의류·여성의류), 고른 키워드(null이면 1위), 트렌드 코디를 펼쳤는지(코디 받기 때 키워드도 저장하고, 그 키워드일 때만 펼침).
   *  키워드는 순위가 다시 와도 이름으로 찾는다(번호로 두면 순위가 바뀔 때 다른 키워드가 골라짐) */
  trend: { category: TrendCategory; keyword: string | null; result: boolean }
}

type HomeActions = {
  /** 줄 k에서 옷을 고른다. 겹옷 줄이면 그 줄도 켠다. 줄에 없는 옷(추천에서 뺀 옷 등)이면 무시한다 */
  selectItem: (k: RowKey, id: number) => void
  enableExtra: (k: ExtraKey, enabled: boolean) => void
  setFresh: (enabled: boolean) => void
  setHomeView: (view: HomeData['view']) => void
  /** 화살표·밀기: 잘 어울리는 옷부터, 끝에서 처음으로 돌아감 (d: 1 다음, -1 이전) */
  stepFit: (k: RowKey, d: number) => void
  setChosenKey: (key: string | null) => void
  setPickedStyle: (style: string | null) => void
  setServerRec: (rec: Recommendation) => void
  setRecPicked: (requestId: string) => void
  setRecLimitDay: (day: string) => void
  setPickerSort: (sort: HomeData['pkSort']) => void
  setTrend: (patch: Partial<HomeData['trend']>) => void
  /** 줄 선택을 통째로 바꾼다 (커뮤니티 따라 입기, actions.ts setCombo) */
  setSelection: (pick: Picks, on: ExtrasOn, fresh: boolean) => void
  reset: () => void
}

/** 처음 상태 (예시 옷장의 1번 니트 · 10번 코트 · 6번 데님) */
const initial = (): HomeData => ({
  oi: 0, pick: { t: 1, m: null, j: null, o: 10, b: 6 }, on: { m: false, j: false, o: true }, fresh: true, view: 'rows',
  chosenKey: null, appliedKey: '1-0-0-10-6', pickedStyle: null, srvRec: null, recPicked: null, recLimitDay: null,
  pkSort: 'fit', trend: { category: 'men', keyword: null, result: false },
})

/** 홈 줄 계산 결과: 줄마다 놓일 옷 목록(L), 실제 선택(pick·on), 지금 코디(c) */
export type HomeCombo = { L: Record<RowKey, Item[]>; pick: Picks; on: ExtrasOn; c: Combo; recentDays: number }
/** 세 저장소의 값으로 홈 줄을 계산한다 (rules.ts의 순수 함수만 쓴다) */
function computeCombo(items: Item[], recentDays: number, pick: Picks, on: ExtrasOn, fresh: boolean): HomeCombo {
  const L = lists({ items, fresh, recentDays })
  const sel = effectiveSelection(L, pick, on)
  return { L, ...sel, c: comboOf(L, sel.pick, sel.on), recentDays }
}
/** 지금 홈 줄 (저장소 밖 함수에서 쓴다. 다시 그리지는 않는다) */
export function homeComboNow(): HomeCombo {
  const { pick, on, fresh } = useHomeStore.getState()
  return computeCombo(useMockStore.getState().items, useSettingsStore.getState().recentDays, pick, on, fresh)
}
/** 지금 홈 줄 (화면용 훅). 옷·설정·선택이 바뀌면 다시 그린다 */
export function useHomeCombo(): HomeCombo {
  const items = useMockStore((s) => s.items)
  const recentDays = useSettingsStore((s) => s.recentDays)
  const { pick, on, fresh } = useHomeStore(useShallow((s) => ({ pick: s.pick, on: s.on, fresh: s.fresh })))
  return computeCombo(items, recentDays, pick, on, fresh)
}

export const useHomeStore = create<HomeData & HomeActions>()(devtools((set, get) => ({
  ...initial(),
  selectItem: (k, id) => {
    const { L, pick, on } = homeComboNow()
    if (!L[k].some((it) => it.id === id)) return
    set({ pick: { ...pick, [k]: id }, on: isExtra(k) ? { ...on, [k]: true } : on })
  },
  enableExtra: (k, enabled) => set((s) => ({ on: { ...s.on, [k]: enabled } })),
  setFresh: (fresh) => set({ fresh }),
  setHomeView: (view) => set({ view }),
  stepFit: (k, d) => {
    const { L, pick, c, recentDays } = homeComboNow()
    const r = ranked(L, k, c, recentDays), n = r.length; if (n < 2) return
    const i = r.findIndex((it) => it.id === pick[k])
    const next = i < 0 ? r[0] : r[(i + d + n) % n]
    set({ pick: { ...get().pick, [k]: next.id } })
  },
  setChosenKey: (chosenKey) => set({ chosenKey }),
  setPickedStyle: (pickedStyle) => set({ pickedStyle }),
  setServerRec: (srvRec) => set({ srvRec, recPicked: null }),
  setRecPicked: (recPicked) => set({ recPicked }),
  setRecLimitDay: (recLimitDay) => set({ recLimitDay }),
  setPickerSort: (pkSort) => set({ pkSort }),
  setTrend: (patch) => set((s) => ({ trend: { ...s.trend, ...patch } })),
  setSelection: (pick, on, fresh) => set({ pick, on, fresh }),
  reset: () => set(initial()),
}), { name: 'home', enabled: import.meta.env.DEV }))
