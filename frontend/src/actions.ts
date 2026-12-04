// 여러 저장소를 함께 바꾸는 일. 저장소 하나 안에서 끝나는 일은 그 저장소의 함수(예: useViewStore.getState().setClosetTab)를 쓰고,
// 두 곳 이상(가짜 옷장 + 홈 선택, 보기 상태 + 서버 캐시 등)을 같이 맞춰야 하는 일만 여기에 둔다.
// 화면과 창 안의 버튼에서 그대로 부른다 (훅이 아니라 함수라서 컴포넌트 밖에서도 된다)
import { queryClient } from './queries/client'
import { calendarKeys, savedOutfitKeys } from './queries/calendar'
import { resetLocate } from './locate'
import { comboKey, findItem, isExtra, lists, rowKey } from './rules'
import type { ExtrasOn } from './rules'
import type { Item } from './data/types'
import { todayDateKey } from './data/dates'
import { useClockStore } from './stores/clock'
import { useFittingStore } from './stores/fitting'
import { homeComboNow, useHomeStore } from './stores/home'
import { useMockStore } from './stores/mock'
import { useSessionStore } from './stores/session'
import type { Profile } from './stores/session'
import { useSettingsStore } from './stores/settings'
import { useUploadStore } from './stores/upload'
import { todayCalendar, useViewStore } from './stores/view'
import { resetUiState } from './ui'

/**
 * 로그아웃한 뒤 앱에 남은 내 정보를 처음 상태로 비운다 (docs/API_CONVENTION.md 4장).
 * 비우지 않으면 다음 사람이 로그인 화면을 거쳐 들어와도 앞 사람의 닉네임·프로필 사진·첫 설정 결과·옷장이 그대로 보인다.
 * - 서버 데이터: TanStack Query 캐시를 통째로 비운다 (queryClient.clear). 다음 사람은 자기 옷장을 새로 받는다
 * - 화면 상태: Zustand 저장소마다 reset()으로 처음 값. 가상 피팅 저장소는 이 기기에 남긴 작업·사진 주소까지 비운다. 가짜 데이터(친구·좋아요·내가 쓴 댓글 표시 등)도 처음으로
 * - 기기에 남긴 위치 기록, 열린 창과 방문 기록 칸도 지운다
 * 서버 세션과 CSRF 토큰은 api/auth.ts의 logout이 정리한다
 */
export function clearMe() {
  queryClient.clear()
  useSessionStore.getState().reset()
  useSettingsStore.getState().reset()
  useMockStore.getState().reset()
  useHomeStore.getState().reset()
  useViewStore.getState().reset()
  useUploadStore.getState().reset()
  useFittingStore.getState().reset() // 맡긴 피팅·완성 사진 주소 (이 기기에 남긴 값도 같이 비워짐)
  resetLocate()
  resetUiState()
}

/**
 * 하단 탭을 누르면 그 탭의 기본 화면으로 되돌린다 (Layout.tsx의 하단 탭 버튼, 12/1).
 * 새로고침이 아니라 그 탭의 '보기 상태'만 처음 값으로 돌린다. 옷·코디·기록 데이터와 홈에서 맞춰 둔 코디는 그대로 둔다.
 * - 캘린더: 달력 보기, 이번 달·오늘. 서버 캐시도 다시 받게 해서 다른 기기에서 바꾼 내용까지 보이게 한다
 * - 옷장: 내 옷, 종류 전체, 모든 색, 최근 넣은 순 (선택 모드·정렬 목록은 tabResets를 보고 Closet.tsx가 닫음)
 * - 홈: 코디 추천 화면(아바타 보기 끝냄). 펼친 스타일 목록은 tabResets를 보고 Home.tsx가 닫음
 * - 커뮤니티·MY: 되돌릴 보기 상태가 없다(12/2 개편으로 커뮤니티의 인기·최신 탭과 챌린지 보기, MY의 저장한 글 탭을 없앰). 그 탭의 첫 화면으로만 간다
 */
export function resetTab(tab: string) {
  const view = useViewStore.getState()
  if (tab === '/calendar') {
    useViewStore.setState({ kView: 'cal', ...todayCalendar() })
    void queryClient.invalidateQueries({ queryKey: calendarKeys.all })
    void queryClient.invalidateQueries({ queryKey: savedOutfitKeys.all })
  } else if (tab === '/closet') view.resetClosetFilters()
  else if (tab === '/') useHomeStore.getState().setHomeView('rows')
  useViewStore.setState((s) => ({ tabResets: { ...s.tabResets, [tab]: (s.tabResets[tab] ?? 0) + 1 } }))
}

/**
 * 날짜가 바뀌었는지 확인한다 (Layout.tsx가 1분마다, 앱 화면으로 돌아올 때 부름). 결과: 날짜가 바뀌었으면 true.
 * - '오늘 코디로 정했어요'는 어제 일이 되므로 푼다
 * - 캘린더에서 오늘을 고르고 있었으면 새 오늘과 그 달로 옮긴다. 다른 날을 골라 두었으면 그대로 둔다 (코드 리뷰 19번)
 */
export function rollDay(): boolean {
  const now = todayDateKey()
  if (now === useClockStore.getState().today) return false
  useClockStore.setState({ today: now })
  useHomeStore.getState().setChosenKey(null)
  const { calSel, calDay } = useViewStore.getState()
  useViewStore.setState(calSel === calDay ? todayCalendar() : { calDay: now })
  return true
}

/**
 * '이 코디로 입을래요' (가짜 옷장): 옷마다 마지막으로 입은 날을 오늘로 하고 입은 기록에 남긴다.
 * 오늘 이미 다른 코디를 입었다면 그 기록은 덮어쓰인다. 홈의 '오늘 코디로 정했어요' 표시(chosenKey)도 푼다.
 * key를 주면(홈 줄의 코디) 그 코디를 '정했어요'로 표시한다
 */
export function wearToday(ps: Item[], key: string | null = null) {
  useMockStore.getState().wearToday(ps.map((it) => it.id))
  useHomeStore.getState().setChosenKey(key)
}

/** 가짜 옷 삭제: 추천 코디·저장한 코디·입은 기록·입을 계획에서도 빠지고, 홈의 '오늘 코디로 정했어요' 표시를 푼다.
 *  홈 줄에서 고른 옷이 사라지면 rules.ts의 effectiveSelection이 그 줄의 다른 옷을 보여 준다 */
export function deleteSeedItem(id: number) {
  useMockStore.getState().removeItem(id)
  useHomeStore.setState((s) => ({ chosenKey: null, oi: Math.min(s.oi, Math.max(0, useMockStore.getState().outfits.length - 1)) }))
}

/** 커뮤니티 따라 입기: 지정한 옷으로 홈 줄을 맞춘다. 줄에 없는 옷(추천에서 뺀 옷)은 건너뛴다.
 *  추천에서 뺀 옷의 겹옷 줄을 켜면 하얀 '옷이 없어요' 칸만 생기므로 그 줄은 켜지 않는다 */
export function setCombo(ids: number[]) {
  const items = useMockStore.getState().items, recentDays = useSettingsStore.getState().recentDays
  const L = lists({ items, fresh: false, recentDays }) // 따라 입을 때는 '최근 입은 옷 빼기'를 끈다
  const pick = { ...homeComboNow().pick }, on: ExtrasOn = { m: false, j: false, o: false }
  ids.forEach((id) => {
    const it = findItem(items, id); if (!it) return
    const k = rowKey(it)
    if (!L[k].some((x) => x.id === id)) return
    pick[k] = id
    if (isExtra(k)) on[k] = true
  })
  useHomeStore.getState().setSelection(pick, on, false)
}

/** 홈 줄의 코디를 오늘 입은 기록으로 남기고 '오늘 코디로 정했어요'로 표시한다 */
export function wearHomeCombo() {
  const { c } = homeComboNow()
  wearToday([c.t, c.m, c.j, c.o, c.b].filter((x): x is Item => !!x), comboKey(c))
}

/** 프로필 편집 저장: 내 프로필을 바꾸고, 내 글의 쓴 사람 아이디도 새 아이디로 */
export function updateMyProfile(profile: Pick<Profile, 'nick' | 'handle' | 'bio' | 'photo'>) {
  useSessionStore.getState().setProfile(profile)
  useMockStore.getState().renameMyPosts(profile.handle)
}

/** 커뮤니티 글 지우기: 글이 없어지므로 글 보기에서 돌아갈 곳을 MY로 */
export function deleteMyPost(id: number) {
  useMockStore.getState().deletePost(id)
  useViewStore.getState().setPostFrom('/my')
}
