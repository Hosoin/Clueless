// 가상 피팅 감시: 맡긴 피팅이 끝났는지 앱 맨 바깥에서 확인하고, 끝나면 어느 화면에 있든 알려 준다 (BE #179).
// Layout.tsx가 폰 틀 안에 한 번만 둔다. 그래서 홈의 아바타 보기를 떠나 옷장·캘린더·커뮤니티로 가도 확인이 이어진다.
// - 맡긴 작업은 피팅 저장소(stores/fitting.ts)에 있고 이 기기에도 남아서, 앱을 닫았다 다시 열어도 이어서 확인한다
// - 확인 간격과 '앱이 안 보이면 쉬기'는 queries/fitting.ts의 useFittingStatus가 정한다
// - DONE: 사진을 저장소에 넣고 '피팅 사진이 완성됐어요 [보기]' 알림 → [보기]는 사진 크게 보기 창
// - FAILED: 작업을 지우고 이유를 알림 (실패는 하루 횟수에 세지 않는다)
// - 404(작업이 없음 — 가짜 데이터에서 새로고침했거나 다른 계정의 작업): 조용히 작업을 지운다
// 푸시 알림은 쓰지 않으므로, 앱을 완전히 닫아 둔 동안에는 알릴 수 없다. 다음에 앱을 열 때 확인해서 알려 준다
import { useEffect } from 'react'
import { ApiError } from '../api/error'
import { failedText } from '../api/fitting'
import { useFittingStatus } from '../queries/fitting'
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
      store.finishJob(job.requestId, job.avatar, { jobId: data.jobId, imageSrc: src, at: Date.now() })
      toast('아바타 피팅 사진이 완성됐어요', { label: '보기', run: () => fittingPhotoModal(src) })
    } else if (data.status === 'FAILED') {
      store.clearJob()
      toast(failedText(data.errorCode))
    }
  }, [job, data])

  useEffect(() => {
    if (job && error instanceof ApiError && error.status === 404) useFittingStore.getState().clearJob()
  }, [job, error])

  return null
}
