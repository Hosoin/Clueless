// 가상 피팅 감시: 맡긴 피팅이 끝났는지 앱 맨 바깥에서 확인하고, 끝나면 어느 화면에 있든 알려 준다 (BE #179).
// Layout.tsx가 폰 틀 안에 한 번만 둔다. 그래서 홈의 아바타 보기를 떠나 옷장·캘린더·커뮤니티로 가도 확인이 이어진다.
// - 맡긴 작업은 피팅 저장소(stores/fitting.ts)에 있고 이 기기에도 남아서, 앱을 닫았다 다시 열어도 이어서 확인한다
// - 확인 간격과 '앱이 안 보이면 쉬기'는 queries/fitting.ts의 useFittingStatus가 정한다
// - DONE: 사진을 저장소에 넣고 '피팅 사진이 완성됐어요 [보기]' 알림 → [보기]는 사진 크게 보기 창.
//   주인을 모르는 작업(requestId null, 맡겼더니 서버가 전에 만들던 작업을 돌려줌)은 추천 사진에 넣지 않고 알림·사진 보기만 한다
// - FAILED: 작업을 지우고 이유를 알림 (실패는 하루 횟수에 세지 않는다)
// - 404(작업이 없음 — 가짜 데이터에서 새로고침했거나 다른 계정의 작업): 조용히 작업을 지운다
// - 맡긴 지 GIVE_UP_MS(2분, 명세)가 지나면 서버에 한 번 더 물어보고, 그래도 안 끝났을 때만 작업을 지운 뒤 알린다
//   (작업자가 꺼진 배포에서 끝없이 확인하고 아바타 칸이 막히지 않게)
// 푸시 알림은 쓰지 않으므로, 앱을 완전히 닫아 둔 동안에는 알릴 수 없다. 다음에 앱을 열 때 확인해서 알려 준다
import { useEffect } from 'react'
import { ApiError } from '../api/error'
import { failedText, isFinished } from '../api/fitting'
import { GIVE_UP_MS, checkFittingNow, useFittingStatus } from '../queries/fitting'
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

  // 너무 오래 끝나지 않는 작업: 맡긴 시각 + GIVE_UP_MS에 확인을 멈춘다(useFittingStatus가 멈춤).
  // 지우기 전에 서버에 한 번 더 묻는다. 앱이 안 보이는 동안에는 확인을 쉬어서, 다른 앱에 갔다 돌아오면 그 사이 끝난 작업도
  // 앱은 아직 PENDING으로 알고 있다. 그대로 지우면 완성 사진을 버리게 된다 (리뷰 #220 재리뷰 버그 1).
  // - DONE·FAILED: 응답이 캐시에 들어가 위 효과가 처리한다 (사진 저장·알림 또는 실패 알림)
  // - 404: 아래 404 효과처럼 작업이 없는 것이라 조용히 지운다
  // - 그래도 PENDING·RUNNING이거나 확인이 실패(네트워크 등): 작업을 지우고 알린다
  useEffect(() => {
    if (!job) return
    let cancelled = false
    const left = job.startedAt + GIVE_UP_MS - Date.now()
    const timer = setTimeout(async () => {
      let lost = false
      try {
        if (isFinished(await checkFittingNow(job.jobId))) return
      } catch (e) {
        lost = e instanceof ApiError && e.status === 404
      }
      const store = useFittingStore.getState()
      if (cancelled || store.job?.jobId !== job.jobId) return
      store.clearJob()
      // 사진이 늦게 완성돼도 서버에 남아서, 같은 코디를 다시 맡기면 대개 횟수를 쓰지 않고 받는다.
      // 옷 사진 정리로 사진 주소가 바뀌면 새 작업이 될 수 있어 '반드시'라고 쓰지 않는다 [확인 필요: BE #179 캐시 키]
      if (!lost) toast('아바타 피팅이 오래 걸려 확인을 멈췄어요. 잠시 뒤 다시 입혀 봐 주세요')
    }, Math.max(0, left))
    return () => { cancelled = true; clearTimeout(timer) }
  }, [job])

  return null
}
