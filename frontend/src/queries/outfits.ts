// 코디 추천·선택·추천 코디 저장(서버)을 TanStack Query의 useMutation으로 보내는 훅. 요청 함수는 api/outfits.ts 것을 그대로 쓴다.
// 추천 받기는 GET이 아니라 '새 추천을 하나 만드는 POST'라서(하루 5회, 보낼 때마다 횟수 소비) 캐시(useQuery)가 아니라 mutation이다.
// 받은 추천은 홈 저장소(stores/home.ts의 srvRec)와 이 기기(todayRecs.ts, 오늘 받은 추천 묶음)에 넣는다.
// 훅에 둔 onSuccess는 홈 화면을 떠난 뒤에 응답이 와도 실행된다.
// 실패해도 자동으로 다시 보내지 않는다 (다시 보내면 새 추천·횟수 소비)
import { useIsMutating, useMutation } from '@tanstack/react-query'
import { ApiError, errorText } from '../api/error'
import { recommendOutfit, saveRecommendation, selectOutfit } from '../api/outfits'
import type { RecommendLocation, RecommendStyle } from '../api/outfits'
import { todayDateKey } from '../data/dates'
import { useHomeStore } from '../stores/home'
import { addTodayRec, markTodayRecPicked, markTodayRecSaved } from '../todayRecs'
import { toast } from '../ui'
import { calendarKeys, savedOutfitKeys } from './calendar'
import { isUnauthorized, queryClient } from './client'
import { itemKeys } from './items'

/** 추천 받기 (POST /api/outfits/recommend). 429(오늘 5회 다 씀)면 오늘은 추천 버튼을 막는다.
 *  추천을 받으면 거기 든 옷의 추천 횟수가 늘어 옷장의 'AI 추천 많은 순'이 바뀌므로 옷장 목록도 다시 받게 한다 */
export const useRecommend = () => useMutation({
  mutationKey: ['outfits', 'recommend'],
  mutationFn: ({ grid, style }: { grid: RecommendLocation; style: RecommendStyle | null }) => recommendOutfit(grid, style),
  onSuccess: (rec, { style }) => {
    // 이 기기에 먼저 남긴다(받을 때 고른 스타일도 같이). 홈은 srvRec이 바뀐 것을 보고 이 기기의 묶음을 다시 읽는다
    addTodayRec(rec, style)
    useHomeStore.getState().setServerRec(rec)
    void queryClient.invalidateQueries({ queryKey: itemKeys.lists })
  },
  onError: (e) => {
    if (e instanceof ApiError && e.code === 'DAILY_LIMIT_REACHED') useHomeStore.getState().setRecLimitDay(todayDateKey())
    if (!isUnauthorized(e)) toast(errorText(e))
  },
})

/** 받은 추천을 오늘 코디로 고른다 (PUT /api/outfits/{requestId}/selection). 서버가 오늘 캘린더를 바꾸므로 캘린더 캐시와,
 *  입은 날로 정렬하는 옷장 목록('오래 안 입은 순'·'최근 입은 순')도 다시 받게 한다 */
export const useSelectOutfit = () => useMutation({
  mutationKey: ['outfits', 'select'],
  mutationFn: (requestId: string) => selectOutfit(requestId),
  onSuccess: (_, requestId) => {
    markTodayRecPicked(requestId)
    useHomeStore.getState().setRecPicked(requestId)
    void queryClient.invalidateQueries({ queryKey: calendarKeys.all })
    void queryClient.invalidateQueries({ queryKey: itemKeys.lists })
  },
})

/** 받은 추천 코디를 저장한 코디에 넣는다 (홈 카드의 저장 버튼, api/outfits.ts의 saveRecommendation).
 *  - prevPicked: 이 기기에서 오늘 코디로 고른 추천. 저장하느라 바뀐 오늘 캘린더를 그 추천으로 되돌리는 데 쓴다
 *  - 저장하는 동안 오늘 캘린더를 잠깐 바꿨다 되돌리므로 캘린더·저장한 코디·옷장 목록(입은 날 정렬)을 모두 다시 받게 한다.
 *    실패해도(중간에 멈춰 캘린더가 바뀐 채일 수 있음) 다시 받게 한다
 *  - mutationKey가 ['outfits', ...]라 저장하는 동안 추천 받기·고르기 버튼도 막힌다(useOutfitsBusy).
 *    POST가 보낼 때마다 새 저장 코디를 만들어서 자동으로 다시 보내지 않는다 */
export const useSaveRec = () => useMutation({
  mutationKey: ['outfits', 'save'],
  mutationFn: ({ requestId, prevPicked }: { requestId: string; prevPicked: string | null }) => saveRecommendation(requestId, prevPicked),
  onSuccess: (savedId, { requestId }) => markTodayRecSaved(requestId, savedId),
  onError: (e) => { if (!isUnauthorized(e)) toast(errorText(e)) },
  onSettled: () => {
    void queryClient.invalidateQueries({ queryKey: calendarKeys.all })
    void queryClient.invalidateQueries({ queryKey: savedOutfitKeys.all })
    void queryClient.invalidateQueries({ queryKey: itemKeys.lists })
  },
})

/** 추천 받기·고르기가 진행 중인지 (버튼 연타 막기). 홈을 떠났다 돌아와도 진행 중이면 true */
export const useOutfitsBusy = () => useIsMutating({ mutationKey: ['outfits'] }) > 0
