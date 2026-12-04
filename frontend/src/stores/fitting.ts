// 가상 피팅 진행 상태. Zustand 저장소이고, 이 기기(localStorage 'clueless.fitting')에도 남긴다.
// 왜 이 기기에 남기나: 피팅은 1장 15~30초가 걸려서, 맡긴 뒤 다른 화면으로 가거나 앱을 닫았다가 다시 열 수 있다.
//   그래도 맡긴 작업(jobId)을 기억해 두어야 components/FittingWatcher.tsx가 이어서 확인하고, 끝나면 어느 화면에 있든 알려 줄 수 있다.
//   서버에는 '내가 맡긴 작업 목록' API가 없어서 jobId를 잃으면 다시 찾을 수 없다.
// - job: 지금 만드는 중인 작업 하나 (서버도 사용자당 동시에 1개만 만든다). 없으면 null
// - done: 완성된 사진 (추천 requestId + 마네킹 성별 → 사진 주소). 홈 아바타 보기가 그 추천을 볼 때 바로 보여 준다. 최근 10개만 둔다
// - limitDay: 서버가 '오늘 5번 다 씀'(429)이라고 답한 날 (YYYY-MM-DD). 그날은 입혀 보기 버튼을 막는다
// 로그아웃하면 actions.ts의 clearMe가 reset()으로 비운다 (다음 사람이 앞 사람의 작업·사진 주소를 보지 않게)
import { create } from 'zustand'
import { devtools, persist } from 'zustand/middleware'
import type { FittingAvatar } from '../api/fitting'

/** 만드는 중인 작업. requestId·avatar는 어느 추천을 어떤 마네킹에 입히는지, startedAt은 확인을 시작한 시각(밀리초, 언제 확인을 멈출지 정할 때 씀. 돌려받은 작업은 돌려받은 시각).
 *  requestId가 null이면 주인을 모르는 작업이다: 맡겼더니 서버가 전에 만들던 작업을 돌려준 경우(queries/fitting.ts의 isNewJob).
 *  끝나면 알림·사진 보기만 하고 추천 사진(done)에는 넣지 않는다. avatar가 null이면 성별을 보내지 않고 서버 프로필 성별로 맡긴 작업 */
export type FittingJob = { jobId: string; requestId: string | null; avatar: FittingAvatar | null; startedAt: number }
/** 완성된 사진 하나 */
export type FittingResult = { jobId: string; imageSrc: string; at: number }

type FittingData = {
  job: FittingJob | null
  done: Record<string, FittingResult>
  limitDay: string | null
}

/** done의 키: 같은 추천이라도 마네킹 성별이 다르면 다른 사진이다. 성별을 안 보냈으면(null) 'profile'(서버 프로필 성별) */
export const resultKey = (requestId: string, avatar: FittingAvatar | null) => `${requestId}:${avatar ?? 'profile'}`
/** done에 남겨 둘 개수. 오늘 추천은 하루 5개라 넉넉하다 */
const KEEP = 10

const initial = (): FittingData => ({ job: null, done: {}, limitDay: null })

export const useFittingStore = create<FittingData & {
  /** 작업을 맡겼을 때 (서버가 202 PENDING으로 답함) */
  startJob: (job: FittingJob) => void
  /** 사진이 완성됐을 때. 그 작업이 지금 작업이면 지운다. 오래된 사진부터 KEEP개만 남긴다 */
  finishJob: (requestId: string, avatar: FittingAvatar | null, result: FittingResult) => void
  /** 작업이 끝났지만 사진이 없을 때(실패·서버에서 사라짐) 지금 작업만 지운다 */
  clearJob: () => void
  setLimitDay: (day: string | null) => void
  reset: () => void
}>()(devtools(persist((set) => ({
  ...initial(),
  startJob: (job) => set({ job }),
  finishJob: (requestId, avatar, result) => set((s) => {
    const done = Object.fromEntries(
      Object.entries({ ...s.done, [resultKey(requestId, avatar)]: result }).sort((a, b) => b[1].at - a[1].at).slice(0, KEEP),
    )
    return { done, job: s.job?.jobId === result.jobId ? null : s.job }
  }),
  clearJob: () => set({ job: null }),
  setLimitDay: (limitDay) => set({ limitDay }),
  reset: () => set(initial()),
}), { name: 'clueless.fitting', version: 1 }), { name: 'fitting', enabled: import.meta.env.DEV }))
