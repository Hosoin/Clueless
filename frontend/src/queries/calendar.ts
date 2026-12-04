// 캘린더·저장한 코디(서버 데이터)를 TanStack Query로 읽고 바꾸는 훅. 요청 함수는 api/calendar.ts 것을 그대로 쓴다.
// - 쓰기 요청(등록·지우기·저장)은 모두 mutationKey가 ['calendar-write', …]로 시작한다. 그래서 useCalendarBusy 하나로
//   "지금 캘린더에 쓰는 중인지"를 알고, 그동안 버튼을 막아 두 번 보내지 않는다 (저장 POST는 보낼 때마다 새 코디가 생김)
// - 쓰기가 성공하면 바뀐 쪽 캐시를 무효화해 다시 받는다 (명세 권장: 바꾼 뒤 그 달·그날·저장 목록을 다시 불러오기)
// - 실패하면 이유를 알림으로 띄운다. 로그인이 풀린 401은 queries/client.ts가 로그인 화면으로 보낸다
import { useIsMutating, useMutation, useQuery } from '@tanstack/react-query'
import * as cal from '../api/calendar'
import type { CalendarInput, OutfitPiece } from '../api/calendar'
import { ApiError, errorText } from '../api/error'
import { toast } from '../ui'
import { isUnauthorized, queryClient } from './client'

export const calendarKeys = {
  /** 캘린더 전체 (무효화할 때 이 아래를 모두) */
  all: ['calendar'] as const,
  /** 한 달 (YYYY-MM) */
  month: (month: string) => ['calendar', 'month', month] as const,
  /** 하루 (YYYY-MM-DD) */
  day: (date: string) => ['calendar', 'day', date] as const,
}
export const savedOutfitKeys = { all: ['saved-outfits'] as const }

/** 한 달 달력 (GET /api/calendar?month=) */
export const useCalendarMonth = (month: string) => useQuery({ queryKey: calendarKeys.month(month), queryFn: () => cal.getCalendarMonth(month) })
/** 하루 구성 (GET /api/calendar/{date}). 기록이 없는 날은 data가 null */
export const useCalendarDay = (date: string) => useQuery({ queryKey: calendarKeys.day(date), queryFn: () => cal.getCalendarDay(date) })
/** 저장한 코디 목록 (GET /api/saved-outfits). enabled가 false면 부르지 않는다 */
export const useSavedOutfits = (enabled = true) => useQuery({ queryKey: savedOutfitKeys.all, queryFn: cal.getSavedOutfits, enabled })

/** 캘린더에 쓰는 요청이 하나라도 진행 중인지 (버튼 막기) */
export const useCalendarBusy = () => useIsMutating({ mutationKey: ['calendar-write'] }) > 0

/** 쓰기 실패 알림. 401은 로그인 화면으로 가므로 알리지 않는다 */
const notify = (e: unknown) => { if (!isUnauthorized(e)) toast(errorText(e)) }
/** 바뀐 쪽 캐시를 다시 받게 한다. 기다리지 않는다: 기다리면 다시 받기가 끝날 때까지 알림·창 닫기가 늦어진다 */
const invalidateCalendar = () => {
  void queryClient.invalidateQueries({ queryKey: calendarKeys.all })
  // 옷장 목록의 '오래 안 입은 순'·'최근 입은 순'은 서버가 캘린더 기록으로 계산하므로, 입은 기록이 바뀌면 옷장 목록도 다시 받는다.
  // queries/items.ts의 itemKeys.lists와 같은 키다. items.ts가 이 파일을 불러오고 있어 서로 불러오지 않게 키를 그대로 적었다
  void queryClient.invalidateQueries({ queryKey: ['items', 'list'] })
}
const invalidateSaved = () => { void queryClient.invalidateQueries({ queryKey: savedOutfitKeys.all }) }

/** 그날 구성을 넣거나 바꾼다 (PUT). 저장한 코디 id 또는 옷 id 목록 */
export const useSetCalendarDay = () => useMutation({
  mutationKey: ['calendar-write', 'set-day'],
  mutationFn: ({ date, input }: { date: string; input: CalendarInput }) => cal.setCalendarDay(date, input),
  onSuccess: invalidateCalendar, onError: notify,
})
/** 그날 기록을 지운다 (DELETE) */
export const useDeleteCalendarDay = () => useMutation({
  mutationKey: ['calendar-write', 'delete-day'],
  mutationFn: (date: string) => cal.deleteCalendarDay(date),
  onSuccess: invalidateCalendar, onError: notify,
})
/** 그날 구성을 새 저장 코디로 만든다 (POST). 보낼 때마다 새 코디가 생긴다 */
export const useSaveDayAsOutfit = () => useMutation({
  mutationKey: ['calendar-write', 'save-day'],
  mutationFn: (date: string) => cal.saveCalendarAsOutfit(date),
  onSuccess: invalidateSaved, onError: notify,
})
/**
 * 오늘 받은 추천을 저장한 코디로 만든다 (POST { requestId }, 12/3). 기본 옷(목업)도 함께 저장된다.
 * 409는 이 요청에서 '이미 저장한 코디'다 (내 옷이 하나도 없는 코디는 홈이 보내기 전에 막으므로).
 * 그래서 공통 알림(notify) 대신 이 요청에 맞는 문구를 띄운다. pieces는 가짜 데이터 상태에서만 쓴다 (api/calendar.ts)
 */
export const useSaveRecommendation = () => useMutation({
  mutationKey: ['calendar-write', 'save-rec'],
  mutationFn: ({ requestId, pieces }: { requestId: string; pieces: OutfitPiece[] }) => cal.saveRecommendationAsOutfit(requestId, pieces),
  onSuccess: invalidateSaved,
  onError: (e: unknown) => {
    if (isUnauthorized(e)) return
    if (e instanceof ApiError && e.status === 409) { invalidateSaved(); toast('이미 저장한 코디예요. 저장한 코디에서 볼 수 있어요'); return }
    if (e instanceof ApiError && e.status === 404) { toast('오늘 받은 추천만 저장할 수 있어요. 새로 추천받아 주세요'); return }
    toast(errorText(e))
  },
})
/**
 * 저장한 코디의 내 옷 구성을 바꾼다 (PUT /api/saved-outfits/{id} { closetItemIds }, 12/4). 기본 옷·저장한 날은 그대로다.
 * 성공하면 저장 목록을 다시 받는다. 404(코디가 이미 없음·쓸 수 없는 옷)·409(같은 구성의 저장한 코디가 이미 있음)여도
 * 다시 받아 지금 서버 상태로 맞춘다(그사이 다른 기기에서 지웠을 수 있음. 그러면 고치기 창이 스스로 닫힘). 문구는 api/calendar.ts의 savedEditError.
 * 404는 옷 때문일 수도 있어(방금 더한 옷을 다른 기기에서 지움 등) 옷장 목록·종류별 목록도 다시 받는다. 그래야 고치기 창의
 * 지운 옷 표시(useIsDeletedItem)와 '옷 더하기' 목록이 바뀌어 어떤 옷을 빼야 하는지 보인다.
 * 캘린더 날짜에 이미 넣어 둔 이 코디는 바뀌지 않는다(넣을 때 옷 구성을 복사함)
 */
export const useUpdateSavedOutfit = () => useMutation({
  mutationKey: ['calendar-write', 'update-saved'],
  mutationFn: ({ savedOutfitId, closetItemIds }: { savedOutfitId: string; closetItemIds: string[] }) => cal.updateSavedOutfit(savedOutfitId, closetItemIds),
  onSuccess: invalidateSaved,
  onError: (e: unknown) => {
    if (e instanceof ApiError && (e.status === 404 || e.status === 409)) invalidateSaved()
    // queries/items.ts의 itemKeys.lists·byCategory와 같은 키다. items.ts가 이 파일을 불러와서 서로 불러오지 않게 키를 그대로 적었다 (invalidateCalendar와 같은 이유)
    if (e instanceof ApiError && e.status === 404) {
      void queryClient.invalidateQueries({ queryKey: ['items', 'list'] })
      void queryClient.invalidateQueries({ queryKey: ['items', 'by-category'] })
    }
    notify(e)
  },
})
/** 저장한 코디를 지운다 (DELETE). 그 코디를 넣어 둔 캘린더 날짜는 그대로 남는다 */
export const useDeleteSavedOutfit = () => useMutation({
  mutationKey: ['calendar-write', 'delete-saved'],
  mutationFn: (savedOutfitId: string) => cal.deleteSavedOutfit(savedOutfitId),
  onSuccess: invalidateSaved, onError: notify,
})
