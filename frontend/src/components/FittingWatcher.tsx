// 가상 피팅 감시: 맡긴 피팅이 끝났는지 앱 맨 바깥에서 확인하고, 끝나면 어느 화면에 있든 알려 준다 (BE #179).
// Layout.tsx가 폰 틀 안에 한 번만 둔다. 그래서 홈의 아바타 보기를 떠나 옷장·캘린더·커뮤니티로 가도 확인이 이어진다.
// - 맡긴 작업은 피팅 저장소(stores/fitting.ts)에 있고 이 기기에도 남아서, 앱을 닫았다 다시 열어도 이어서 확인한다
// - 확인 간격과 '앱이 안 보이면 쉬기'는 queries/fitting.ts의 useFittingStatus가 정한다
// - DONE: 사진을 저장소에 넣고 '피팅 사진이 완성됐어요 [보기]' 알림 → [보기]는 사진 크게 보기 창.
//   주인을 모르는 작업(requestId null, 맡겼더니 서버가 전에 만들던 작업을 돌려줌)은 추천 사진에 넣지 않고 알림·사진 보기만 한다
// - FAILED: 작업을 지우고 이유를 알림 (실패는 하루 횟수에 세지 않는다)
// - 404(작업이 없음 — 가짜 데이터에서 새로고침했거나 다른 계정의 작업): 조용히 작업을 지운다
// - 확인을 시작한 지 GIVE_UP_MS(2분, 명세)가 지나면 3초마다 묻기는 멈추지만 작업은 지우지 않고 '오래 걸리고 있어요' 알림만 띄운다.
//   그 뒤에는 앱으로 돌아오거나 다시 열 때 한 번씩 묻는다 (queries/fitting.ts 설명, 명세 OUTFIT_API.md §3-1 133줄)
// 푸시 알림은 쓰지 않으므로, 앱을 완전히 닫아 둔 동안에는 알릴 수 없다. 다음에 앱을 열 때 확인해서 알려 준다
import { useEffect } from 'react'
import { ApiError } from '../api/error'
import { failedText } from '../api/fitting'
import { GIVE_UP_MS, useFittingStatus } from '../queries/fitting'
import { fittingPhotoModal } from '../sheets'
import { useFittingStore } from '../stores/fitting'
import { toast } from '../ui'

/** 화면에 그리는 것은 없고 확인과 알림만 한다 */
export function FittingWatcher() {
  const job = useFittingStore((s) => s.job)
  const { data, error } = useFittingStatus(job?.jobId ?? null, job?.startedAt ?? 0)

  useEffect(() => {
    if (!job || !data || data.jobId !== job.jobId) return
    const store = useFittingStore.getState()
    if (data.status === 'DONE' && data.imageSrc) {
      const src = data.imageSrc
      if (job.requestId) store.finishJob(job.requestId, job.avatar, { jobId: data.jobId, imageSrc: src, at: Date.now() })
      else store.clearJob()
      toast('아바타 피팅 사진이 완성됐어요', { label: '보기', run: () => fittingPhotoModal(src) })
    } else if (data.status === 'FAILED') {
      store.clearJob()
      toast(failedText(data.errorCode))
    }
  }, [job, data])

  useEffect(() => {
    if (job && error instanceof ApiError && error.status === 404) useFittingStore.getState().clearJob()
  }, [job, error])

  // 오래 걸리는 작업: 확인을 시작한 지 GIVE_UP_MS가 되면 알림만 띄운다 (3초마다 묻기는 useFittingStatus가 멈춤, 작업은 지우지 않음).
  // 그 사이 끝났으면 위 효과가 작업을 지워 이 효과도 정리되므로 알림이 뜨지 않는다.
  // 앱을 다시 열었을 때 이미 2분이 지난 작업이면 알림 없이 넘어간다 (열 때마다 같은 알림이 뜨지 않게. 열 때 한 번 묻기는 쿼리가 함)
  useEffect(() => {
    if (!job) return
    const left = job.startedAt + GIVE_UP_MS - Date.now()
    if (left <= 0) return
    const timer = setTimeout(() => {
      if (useFittingStore.getState().job?.jobId !== job.jobId) return
      toast('아바타 피팅이 오래 걸리고 있어요. 다시 열면 이어서 확인할게요')
    }, left)
    return () => clearTimeout(timer)
  }, [job])

  return null
}
