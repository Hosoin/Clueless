// 패션 상승 트렌드(서버 데이터)를 TanStack Query로 읽는 훅. 요청 함수는 api/trends.ts의 fetchFashionTrends다 (BE #234).
// 언제 다시 받나 (명세 FASHION_TRENDS_API_FE.md §5 'FE 연동 기준' 5번)
//  - 홈이 보일 때 처음 받고(refetchOnMount, staleTime 0), 보이는 동안 5분마다(refetchInterval), 앱으로 돌아오면 다시 받는다(refetchOnWindowFocus).
//    앱이 안 보이는 동안은 5분 간격도 쉰다(refetchIntervalInBackground 기본값 false). 서버는 메모리 캐시만 읽어서 자주 불러도 가볍다
// 만료 (명세 §5 4·5번)
//  - 만료 시점(deadline)은 서버의 expiresAt까지 남은 시간으로만 정한다. 받은 때부터 24시간을 다시 주지 않는다
//  - 다시 받기가 실패하면 캐시의 이전 값(과 그 만료 시점)이 그대로 남아 만료가 늘지 않는다
//  - 같은 스냅샷(같은 expiresAt)을 다시 받으면 만료 시점을 더 이른 쪽으로 둔다. 시계 오차·왕복 시간 차이로 늦춰지지 않게
//  - 더 오래된 스냅샷(expiresAt이 앞섬)이 오면 무시하고 이전 값을 둔다 (서버가 여러 대일 때 늦은 응답이 새 값을 덮지 않게)
//  - 열린 화면에서도 만료 시점이 지나면 순위를 숨긴다 (useTrendExpired). 만료 뒤 다시 받기가 실패해도 이전 순위를 다시 보여 주지 않는다
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { fetchFashionTrends, parseInstant, remainingMs } from '../api/trends'
import type { FashionTrends, TrendDeadline } from '../api/trends'
import { queryClient } from './client'

/** 트렌드 캐시 이름 */
export const trendKeys = { all: ['fashion', 'trends'] as const }
/** 보이는 동안 다시 받는 간격(밀리초). 명세: 5분 */
const TRENDS_POLL_MS = 5 * 60_000

const expiresMs = (t: FashionTrends) => (t.expiresAt ? parseInstant(t.expiresAt) : NaN)

/**
 * 새로 받은 값과 캐시의 이전 값을 합친다 (위 '만료' 설명).
 * - 이전보다 오래된 스냅샷이면 이전 값을 그대로 둔다
 * - 같은 스냅샷이면 만료 시점을 더 이른 쪽으로. 이전 쪽이 이르면 같은 객체를 써서 화면의 만료 타이머가 다시 돌지 않게 한다
 */
function mergeTrends(prev: FashionTrends | undefined, next: FashionTrends): FashionTrends {
  if (!prev) return next
  const p = expiresMs(prev), n = expiresMs(next)
  if (Number.isFinite(p) && Number.isFinite(n) && n < p) return prev
  if (prev.expiresAt && prev.expiresAt === next.expiresAt && prev.deadline && next.deadline) {
    return { ...next, deadline: remainingMs(prev.deadline) <= remainingMs(next.deadline) ? prev.deadline : next.deadline }
  }
  return next
}

/** 패션 상승 트렌드. 홈 아래 'Fashion Trends'가 쓴다 */
export const useFashionTrends = () => useQuery({
  queryKey: trendKeys.all,
  queryFn: async () => mergeTrends(queryClient.getQueryData<FashionTrends>(trendKeys.all), await fetchFashionTrends()),
  staleTime: 0,
  refetchOnWindowFocus: true,
  refetchInterval: TRENDS_POLL_MS,
})

/**
 * 만료 시점이 지났는지. 만료 시점이 없으면(READY·STALE이 아님) false.
 * - 그리는 중에 시계를 읽지 않으려고(렌더 순수성) 남은 시간만큼 타이머를 두고 그때 상태를 바꾼다. 이미 지났으면 바로(0ms 뒤) 바뀐다
 * - 앱이 안 보이는 동안 타이머가 늦게 돌 수 있어서, 다시 보일 때(visibilitychange) 바로 한 번 더 따진다.
 *   그래서 돌아온 순간 새 응답을 기다리지 않고 만료된 순위를 숨긴다
 */
export function useTrendExpired(deadline: TrendDeadline | null) {
  const [expiredOf, setExpiredOf] = useState<TrendDeadline | null>(null)
  useEffect(() => {
    if (!deadline) return
    const check = () => { if (remainingMs(deadline) <= 0) setExpiredOf(deadline) }
    const timer = setTimeout(() => setExpiredOf(deadline), Math.max(0, remainingMs(deadline)))
    document.addEventListener('visibilitychange', check)
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', check) }
  }, [deadline])
  return !!deadline && expiredOf === deadline
}
