// 가상 피팅(서버)을 TanStack Query로 맡기고 확인하는 훅. 요청 함수는 api/fitting.ts 것을 그대로 쓴다 (BE #179).
// - 맡기기(useRequestFitting): POST라 mutation. 결과는 피팅 저장소(stores/fitting.ts)에 넣는다
//   - 바로 DONE(같은 코디를 전에 만듦)이면 사진을 저장소에 넣고 끝
//   - PENDING이면 작업(jobId)을 저장소에 넣는다. 그 뒤 확인은 앱 맨 바깥의 FittingWatcher가 한다 (화면을 옮겨도 계속 확인하려고)
// - 확인(useFittingStatus): GET이라 query. 끝날 때까지 pollAfterMs(3초)마다 다시 받는다 (refetchInterval)
//   - 맡긴 지 2분이 지나면 15초마다로 늦춘다. 명세는 'FE는 2분 넘으면 멈춤'이지만, 옷 사진 정리를 최대 5분 기다리는 경우가 있어
//     멈추면 완성 알림을 못 준다. 서버는 10분 넘게 안 끝난 작업을 FAILED로 끝내므로 확인이 끝없이 이어지지는 않는다
//   - 앱이 화면에서 안 보이면(다른 앱으로 감·화면 꺼짐) 확인을 쉬고, 다시 보이면 바로 한 번 확인한다
//     (refetchIntervalInBackground 기본값 false + 이 쿼리만 refetchOnWindowFocus 켬)
import { useIsMutating, useMutation, useQuery } from '@tanstack/react-query'
import { ApiError, errorText } from '../api/error'
import { getFittingStatus, isFinished, requestFitting } from '../api/fitting'
import type { FittingAvatar } from '../api/fitting'
import type { Recommendation } from '../api/outfits'
import { todayDateKey } from '../data/dates'
import { useFittingStore } from '../stores/fitting'
import { toast } from '../ui'
import { isUnauthorized } from './client'

export const fittingKeys = {
  /** 작업 하나의 상태 */
  status: (jobId: string) => ['fitting', 'status', jobId] as const,
}

/** 맡긴 지 이 시간(밀리초)까지는 서버가 준 간격(3초)으로, 그 뒤에는 SLOW_POLL_MS로 확인한다 */
const FAST_FOR_MS = 120_000
const SLOW_POLL_MS = 15_000

/**
 * 추천 코디를 아바타에 입혀 달라고 맡긴다. mutate({ rec, avatar }).
 * - 다른 코디를 만드는 중이었으면 서버가 그 작업을 돌려준다. 이미 기억하는 작업이면 '만드는 중' 안내만 한다
 * - 429(오늘 5번 다 씀)면 오늘은 입혀 보기 버튼을 막는다. 그 밖의 실패는 알림으로 이유를 보여 준다
 */
export const useRequestFitting = () => useMutation({
  mutationKey: ['fitting', 'request'],
  mutationFn: ({ rec, avatar }: { rec: Recommendation; avatar: FittingAvatar }) => requestFitting(rec, avatar),
  onSuccess: (s, { rec, avatar }) => {
    const store = useFittingStore.getState()
    if (s.status === 'DONE' && s.imageSrc) return store.finishJob(rec.requestId, avatar, { jobId: s.jobId, imageSrc: s.imageSrc, at: Date.now() })
    if (s.status === 'FAILED') return toast('아바타에 입히지 못했어요. 다시 해 주세요')
    if (store.job?.jobId === s.jobId) return toast('다른 코디를 입히는 중이에요. 끝나면 알려 드릴게요')
    store.startJob({ jobId: s.jobId, requestId: rec.requestId, avatar, startedAt: Date.now() })
  },
  onError: (e) => {
    if (e instanceof ApiError && e.code === 'DAILY_LIMIT_REACHED') useFittingStore.getState().setLimitDay(todayDateKey())
    if (!isUnauthorized(e)) toast(e instanceof ApiError && e.status === 503 ? e.message : errorText(e))
  },
})

/** 피팅을 맡기는 중인지 (입혀 보기 버튼 연타 막기) */
export const useFittingRequesting = () => useIsMutating({ mutationKey: ['fitting', 'request'] }) > 0

/**
 * 작업 상태. jobId가 없으면 부르지 않는다. 끝날 때까지 저절로 다시 받는다 (위 설명).
 * startedAt: 맡긴 시각(밀리초). 확인 간격을 정하는 데만 쓴다
 */
export const useFittingStatus = (jobId: string | null, startedAt: number) => useQuery({
  queryKey: fittingKeys.status(jobId ?? ''),
  queryFn: () => getFittingStatus(jobId!),
  enabled: !!jobId,
  staleTime: 0,
  refetchOnWindowFocus: true,
  refetchInterval: (q) => {
    if (isFinished(q.state.data)) return false
    // 없는 작업(404)·로그인 풀림(401)은 다시 물어도 같다
    const e = q.state.error
    if (e instanceof ApiError && (e.status === 404 || e.status === 401)) return false
    return Date.now() - startedAt < FAST_FOR_MS ? (q.state.data?.pollAfterMs ?? 3000) : SLOW_POLL_MS
  },
})
