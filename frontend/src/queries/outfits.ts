// 코디 추천·선택(서버)을 TanStack Query의 useMutation으로 보내는 훅과, 오늘 받은 추천 조회(useQuery) 훅. 요청 함수는 api/outfits.ts 것을 그대로 쓴다.
// 추천 받기는 GET이 아니라 '새 추천을 하나 만드는 POST'라서(하루 5회, 보낼 때마다 횟수 소비) 캐시(useQuery)가 아니라 mutation이다.
// 받은 추천은 홈 저장소(stores/home.ts의 srvRec)와 이 기기(todayRecs.ts, 오늘 받은 추천 묶음)에 넣는다.
// 훅에 둔 onSuccess는 홈 화면을 떠난 뒤에 응답이 와도 실행된다.
// 실패해도 자동으로 다시 보내지 않는다 (다시 보내면 새 추천·횟수 소비)
// 오늘 받은 추천 조회(GET /api/outfits/today, 12/4)는 읽기라 useQuery다. 받을 때마다 이 기기의 묶음을 서버 목록에 맞춘다(syncTodayRecs)
import { useIsMutating, useMutation, useQuery } from '@tanstack/react-query'
import { ApiError, errorText } from '../api/error'
import { fetchTodayOutfits, recommendOutfit, selectOutfit } from '../api/outfits'
import type { RecommendLocation, RecommendStyle, TodayOutfits } from '../api/outfits'
import { todayDateKey } from '../data/dates'
import { useHomeStore } from '../stores/home'
import { MOCK } from '../api/client'
import { addTodayRec, markTodayRecPicked, syncTodayRecs } from '../todayRecs'
import { toast } from '../ui'
import { calendarKeys } from './calendar'
import { isUnauthorized, queryClient } from './client'
import { itemKeys } from './items'

/** 오늘 받은 추천 조회의 쿼리 키. 추천을 받거나 고르면 이 키를 무효화해 다시 받는다 */
const TODAY_KEY = ['outfits', 'today'] as const

/**
 * 오늘 받은 추천을 서버에서 읽는다 (GET /api/outfits/today). 홈이 그려질 때 부른다(홈에 들어올 때마다 다시 받음).
 * - 받으면 이 기기의 묶음(todayRecs.ts)을 서버 목록에 맞추고, 홈은 dataUpdatedAt이 바뀐 것을 보고 묶음을 다시 읽는다 (Home.tsx)
 * - 서버가 남은 횟수 0이라고 하면 오늘은 추천 버튼을 막는다(429를 받은 것과 같게). 옷을 지워 목록에서 빠진 추천도 횟수는 썼기 때문
 * - 서버가 고른 추천이 이 화면에서 고른 것(홈 저장소 recPicked)과 다르면 recPicked를 비운다. 다른 기기에서 다시 고른 경우
 *   두 카드가 모두 '오늘 코디로 정했어요'로 보이지 않게 (리뷰 #243-6)
 * - 맞추기는 응답이 '지금도 유효할 때'만 한다 (리뷰 #243-1·5):
 *   · 받는 사이 취소된 조회(추천·고르기 뒤 무효화로 새 조회가 시작됨)의 응답은 버린다. signal을 읽어야 TanStack이 취소 때 signal을 끊어 준다
 *   · 보낼 때와 받을 때 날짜가 다르면(자정을 넘김) 어제 목록이라 맞추지 않는다. 맞추면 어제 추천이 오늘 날짜로 남고 '모두 받음'으로 막혔다
 *   · 이 기기에만 있는 추천은 조회를 보낸 뒤(sentAt) 받은 것만 남긴다 (todayRecs.ts의 syncTodayRecs)
 * - 결과에 조회를 보낸 날(day, 기기 날짜 YYYY-MM-DD)을 붙인다. 홈은 day가 오늘일 때만 서버 남은 횟수를 쓴다:
 *   이 쿼리는 홈에 다시 들어올 때만 다시 받아서, 홈을 연 채 자정을 넘기면 어제 목록이 남는다 (리뷰 #243 재리뷰 1:
 *   어제 5번을 다 받았으면 오늘도 추천 버튼이 숨겨졌다). 자정을 넘겨 도착한 응답도 day가 어제라 같이 걸러진다
 * - 실패하면 알림 없이 이 기기에 남은 묶음을 그대로 쓴다 (401은 client.ts가 로그인 화면으로 보냄)
 * - enabled: 로그인했을 때만. 가짜 추천(VITE_MOCK_RECOMMENDATION)이면 서버에 없는 추천이라 부르지 않는다
 */
export const useTodayOutfits = (enabled: boolean) => useQuery({
  queryKey: TODAY_KEY,
  queryFn: async ({ signal }): Promise<TodayOutfits & { day: string }> => {
    const sentAt = Date.now(), day = todayDateKey()
    const t = await fetchTodayOutfits()
    if (signal.aborted) throw new DOMException('취소된 오늘 추천 조회', 'AbortError')
    if (todayDateKey() !== day) return { ...t, day }
    syncTodayRecs(t, sentAt, day)
    const home = useHomeStore.getState()
    if (t.remaining <= 0) home.setRecLimitDay(day)
    if (t.picked && home.recPicked && home.recPicked !== t.picked) useHomeStore.setState({ recPicked: null })
    return { ...t, day }
  },
  enabled: enabled && !MOCK.recommendation,
  refetchOnMount: 'always',
})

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
    // 서버 오늘 목록도 다시 받는다: 받기 전에 보낸 조회가 이 추천 없이 끝났어도 곧 목록에 들어오게 (todayRecs.ts의 syncTodayRecs)
    void queryClient.invalidateQueries({ queryKey: TODAY_KEY })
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
    void queryClient.invalidateQueries({ queryKey: TODAY_KEY })
    void queryClient.invalidateQueries({ queryKey: calendarKeys.all })
    void queryClient.invalidateQueries({ queryKey: itemKeys.lists })
  },
})

/** 추천 받기가 진행 중인지. 홈 하단 [코디 추천받기]·스타일 버튼과 '다음 코디' 빈 카드의 '맞추는 중'은 이것만 본다
 *  (12/3: 고르기까지 보던 때는 다른 요청 중에도 하단 버튼이 '맞추는 중'으로 바뀌었다) */
export const useRecommendBusy = () => useIsMutating({ mutationKey: ['outfits', 'recommend'] }) > 0

/** 추천 받기·고르기가 진행 중인지 (버튼 연타 막기). 홈을 떠났다 돌아와도 진행 중이면 true */
export const useOutfitsBusy = () => useIsMutating({ mutationKey: ['outfits'] }) > 0
