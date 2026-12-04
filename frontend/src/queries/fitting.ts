// 가상 피팅(서버)을 TanStack Query로 맡기고 확인하는 훅. 요청 함수는 api/fitting.ts 것을 그대로 쓴다 (BE #179).
// - 맡기기(useRequestFitting): POST라 mutation. 결과는 피팅 저장소(stores/fitting.ts)에 넣는다
//   - 바로 DONE(같은 코디를 전에 만듦)이면 사진을 저장소에 넣고 끝
//   - PENDING이면 작업(jobId)을 저장소에 넣는다. 그 뒤 확인은 앱 맨 바깥의 FittingWatcher가 한다 (화면을 옮겨도 계속 확인하려고)
// - 확인(useFittingStatus): GET이라 query. 끝날 때까지 pollAfterMs(3초)마다 다시 받는다 (refetchInterval)
//   - 확인을 시작한 지 2분(GIVE_UP_MS)이 지나면 3초마다 묻기를 멈춘다. 작업은 지우지 않는다.
//     근거: BE 명세(OUTFIT_API.md §3-1, 133줄) '2분 넘으면 FE에서 멈춤. 화면을 다시 열면 jobId로 이어서 확인 가능'
//   - 2분이 지난 뒤에는 열 때만 한 번씩 묻는다. 끝없이 묻지 않아서 작업자가 꺼진 배포(작업이 PENDING에 남음)에서도 요청이 쌓이지 않는다 (리뷰 #220-3)
//     - 앱으로 돌아옴: refetchOnWindowFocus (앱이 안 보이는 동안은 refetchIntervalInBackground 기본값 false라 쉼)
//     - 앱을 다시 엶: FittingWatcher가 처음 그려질 때 (쿼리 캐시는 기기에 남지 않아 새로 받음)
//     - 아바타 보기에 들어옴: FittingStage가 같은 쿼리를 처음 그릴 때 (refetchOnMount, staleTime 0)
//     - 아바타 칸의 [다시 확인]
//   - 서버도 사용자당 작업을 1개만 받아, 진행 중인 작업이 있으면 새로 맡겨도 그 작업을 돌려준다. 그래서 2분이 지나도
//     아바타 칸을 '만드는 중'으로 두는 것이 서버 동작과 같다
import { useIsMutating, useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { ApiError, errorText } from '../api/error'
import { getFittingStatus, isFinished, requestFitting } from '../api/fitting'
import type { FittingAvatar, FittingStatus } from '../api/fitting'
import type { Recommendation } from '../api/outfits'
import { todayDateKey } from '../data/dates'
import { useFittingStore } from '../stores/fitting'
import { toast } from '../ui'
import { isUnauthorized } from './client'

export const fittingKeys = {
  /** 작업 하나의 상태 */
  status: (jobId: string) => ['fitting', 'status', jobId] as const,
}

/** 확인을 시작한 지 이 시간(밀리초)이 지나면 3초마다 묻기를 멈춘다 (명세: 2분). 작업은 지우지 않고, 그 뒤에는 열 때만 묻는다 */
export const GIVE_UP_MS = 2 * 60_000
/** 돌려받은 작업이 방금 만든 것인지 가릴 때 봐주는 시계 차이(밀리초). 폰 시계가 서버보다 이만큼 늦어도 새 작업으로 본다 */
const CLOCK_SLACK_MS = 10_000

/**
 * 돌려받은 작업이 이번에 새로 만든 작업인지. 서버는 사용자당 동시에 1개라 만들던 작업이 있으면 새로 만들지 않고 그 작업을 돌려준다.
 * 서버가 만든 시각(createdAt)이 보낸 시각보다 앞이면 전에 만들던 작업이다 (로그아웃 뒤 다시 로그인, POST 시간 초과 뒤 다른 추천에서 누름, 다른 기기 등).
 * createdAt이 없으면 새 작업으로 본다(예전과 같게). 더 확실하게 하려면 BE에 reused 같은 표시를 요청한다
 */
const isNewJob = (s: FittingStatus, sentAt: number) => s.createdAt == null || s.createdAt >= sentAt - CLOCK_SLACK_MS

/**
 * 추천 코디를 아바타에 입혀 달라고 맡긴다. mutate({ rec, avatar }). avatar가 null이면 서버가 프로필 성별을 쓴다
 * - 이미 기억하는 작업을 돌려받으면(같은 코디를 빠르게 두 번 누름) '이미 입히는 중' 안내만 한다
 * - 진행 중인 작업을 돌려받았는데 전에 만들던 것이면(isNewJob이 아님) 주인을 모르는 작업(requestId null)으로 둔다. 끝나면 알림과 사진 보기만 하고
 *   지금 보는 추천에는 저장하지 않는다. 예전에는 지금 추천의 작업으로 적어서 다른 코디의 사진이 이 추천에 붙었다 (리뷰 #220-1)
 * - 429(오늘 5번 다 씀)면 오늘은 입혀 보기 버튼을 막는다. 그 밖의 실패는 알림으로 이유를 보여 준다
 */
export const useRequestFitting = () => useMutation({
  mutationKey: ['fitting', 'request'],
  mutationFn: ({ rec, avatar }: { rec: Recommendation; avatar: FittingAvatar | null }) => requestFitting(rec, avatar),
  // 보낸 시각: 돌려받은 작업이 이번에 만든 것인지 가리는 데 쓴다 (isNewJob)
  onMutate: () => ({ sentAt: Date.now() }),
  onSuccess: (s, { rec, avatar }, ctx) => {
    const sentAt = ctx?.sentAt ?? 0
    const store = useFittingStore.getState()
    if (store.job?.jobId === s.jobId) return toast('이미 입히는 중이에요. 끝나면 알려 드릴게요')
    // 바로 DONE: 같은 옷 구성·성별을 전에 만들었으면 서버가 저장한 사진을 바로 준다(횟수를 쓰지 않음). 만든 시각은 옛날이어도 이 코디의 사진이다.
    // 서버가 돌려주는 '만들던 작업'은 늘 PENDING·RUNNING이라(BE FittingService.request의 active) DONE과 헷갈리지 않는다
    if (s.status === 'DONE' && s.imageSrc) return store.finishJob(rec.requestId, avatar, { jobId: s.jobId, imageSrc: s.imageSrc, at: Date.now() })
    if (s.status === 'FAILED') return toast('아바타에 입히지 못했어요. 다시 해 주세요')
    if (!isNewJob(s, sentAt)) {
      // 전에 만들던 작업: 주인을 모르는 작업으로 맡겨 두면 FittingWatcher가 상태를 확인해, 끝나면 '[보기]' 알림만 띄운다(추천 사진에는 안 넣음).
      // 3초 확인 시간(GIVE_UP_MS)은 돌려받은 지금부터 새로 센다. 서버가 만든 시각(createdAt)부터 세면 이미 2분이 지난 작업은
      // 곧바로 '오래 걸리는 중'이 되어 진행 표시를 못 준다 (리뷰 #220 재리뷰 2-1)
      toast('전에 맡긴 코디를 입히는 중이에요. 끝나면 이 코디를 입혀 볼 수 있어요')
      return store.startJob({ jobId: s.jobId, requestId: null, avatar, startedAt: Date.now() })
    }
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
 * startedAt: 확인을 시작한 시각(밀리초). 언제 확인을 멈출지(GIVE_UP_MS) 정하는 데만 쓴다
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
    // 2분이 지나면 3초마다 묻기를 멈춘다. 그 뒤에는 열 때만 묻는다 (위 설명). 알림은 FittingWatcher
    if (Date.now() - startedAt >= GIVE_UP_MS) return false
    return q.state.data?.pollAfterMs ?? 3000
  },
})

/**
 * 작업이 '오래 걸리는 중'인지: 확인을 시작한 지 GIVE_UP_MS(2분)가 지났는지. 아바타 칸이 '아직 만드는 중이에요' + [다시 확인]을 보여 줄 때 쓴다.
 * 그리는 중에 Date.now()를 부르지 않으려고(렌더 순수성) 남은 시간만큼 타이머를 두고 그때 상태를 바꾼다. 이미 지났으면 바로(0ms 뒤) 바뀐다
 */
export function useFittingSlow(jobId: string | null, startedAt: number) {
  const [slowId, setSlowId] = useState<string | null>(null)
  useEffect(() => {
    if (!jobId) return
    const timer = setTimeout(() => setSlowId(jobId), Math.max(0, startedAt + GIVE_UP_MS - Date.now()))
    return () => clearTimeout(timer)
  }, [jobId, startedAt])
  return !!jobId && slowId === jobId
}
