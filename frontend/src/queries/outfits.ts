// 코디 추천·선택(서버)을 TanStack Query의 useMutation으로 보내는 훅. 요청 함수는 api/outfits.ts 것을 그대로 쓴다.
// 추천 받기는 GET이 아니라 '새 추천을 하나 만드는 POST'라서(하루 5회, 보낼 때마다 횟수 소비) 캐시(useQuery)가 아니라 mutation이다.
// 받은 추천은 홈 저장소(stores/home.ts의 srvRec)와 이 기기(todayRecs.ts, 오늘 받은 추천 묶음)에 넣는다.
// 훅에 둔 onSuccess는 홈 화면을 떠난 뒤에 응답이 와도 실행된다.
// 실패해도 자동으로 다시 보내지 않는다 (다시 보내면 새 추천·횟수 소비)
import { useIsMutating, useMutation } from '@tanstack/react-query'
import { ApiError, errorText } from '../api/error'
import { recommendOutfit, selectOutfit } from '../api/outfits'
import type { RecommendLocation, RecommendStyle } from '../api/outfits'
import { todayDateKey } from '../data/dates'
import { useHomeStore } from '../stores/home'
import { addTodayRec, markTodayRecPicked } from '../todayRecs'
import { toast } from '../ui'
import { calendarKeys } from './calendar'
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

/** 추천 받기가 진행 중인지. 홈 하단 [코디 추천받기]·스타일 버튼과 '다음 코디' 빈 카드의 '맞추는 중'은 이것만 본다
 *  (12/3: 고르기까지 보던 때는 다른 요청 중에도 하단 버튼이 '맞추는 중'으로 바뀌었다) */
export const useRecommendBusy = () => useIsMutating({ mutationKey: ['outfits', 'recommend'] }) > 0

/** 추천 받기·고르기가 진행 중인지 (버튼 연타 막기). 홈을 떠났다 돌아와도 진행 중이면 true */
export const useOutfitsBusy = () => useIsMutating({ mutationKey: ['outfits'] }) > 0
