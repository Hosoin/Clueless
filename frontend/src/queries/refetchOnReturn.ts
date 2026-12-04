// 앱으로 돌아오면 서버 데이터를 다시 받기 (12/4).
// 기본 설정(queries/client.ts)은 창 포커스 때 다시 받지 않는다. 탭을 빠르게 오갈 때 요청이 몰리지 않게 하려고서다.
// 그런데 폰에서는 앱을 끄지 않고 다른 앱에 갔다 오는 일이 많고, 브라우저의 당겨서 새로고침도 막혀 있어서(luxe.css의 overscroll-behavior)
// 앱을 완전히 껐다 켜기 전까지 친구 요청 같은 새 데이터가 보이지 않았다. 그래서 돌아왔을 때 아래 기준으로 다시 받는다.
//  - 커뮤니티 데이터 (queries/community.ts의 COMMUNITY_KEYS): 잠깐 다녀와도 다시 받는다. 다른 사람이 바꾸는 데이터라서.
//    단 받은 지 30초(staleTime)가 안 됐으면 받지 않는다(refreshStaleCommunity). 탭을 몇 초씩 오갈 때 요청이 몰리지 않게 (#224 리뷰)
//  - 나머지 전부 (옷장·캘린더·저장한 코디·날씨 등): AWAY_MS(5분) 넘게 떠나 있었을 때만 다시 받는다.
//    내 데이터는 내가 바꿀 때 이미 다시 받으므로, 오래 떠나 있던 동안 날짜가 바뀌었거나 다른 기기에서 바꾼 경우만 챙긴다
// '돌아옴'은 문서가 다시 보이게 될 때(visibilitychange → visible)다. 브라우저·홈 화면 앱에서는 이 이벤트가 온다.
// [확인 필요: Capacitor iOS·Android 실기기] 폰 앱에서 백그라운드에 갔다 올 때도 오는지 아직 확인하지 않았다.
//   안 오면 @capacitor/app의 appStateChange를 더한다 (의존성 추가라 승인 필요)
// 다시 받는 동안 전에 받은 목록은 그대로 보여서 화면이 비거나 스크롤이 튀지 않는다 (invalidateQueries는 데이터를 지우지 않는다).
import { useEffect } from 'react'
import { queryClient } from './client'
import { refreshStaleCommunity } from './community'

/** 이 시간(밀리초)보다 오래 떠나 있다 돌아오면 커뮤니티 말고 다른 데이터도 다시 받는다 */
const AWAY_MS = 5 * 60_000

/**
 * 앱으로 돌아올 때 다시 받기를 켠다. Layout에서 한 번만 부른다.
 * 이벤트는 그린 뒤(useEffect)에 걸고 화면이 사라지면 뗀다 (모듈을 불러올 때 이벤트를 걸지 않는다는 규칙).
 */
export function useRefetchOnReturn() {
  useEffect(() => {
    // 떠난 시각. 처음부터 안 보이는 상태로 열렸으면(뒤쪽 탭에서 열림) 그때부터 센다
    let hiddenAt: number | null = document.visibilityState === 'hidden' ? Date.now() : null
    const onChange = () => {
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return }
      if (hiddenAt === null) return
      const away = Date.now() - hiddenAt
      hiddenAt = null
      // 오래 떠나 있었으면 전부(커뮤니티 포함). 지금 보이는 화면의 데이터만 바로 받고, 나머지는 그 화면을 열 때 받는다
      if (away >= AWAY_MS) void queryClient.invalidateQueries()
      else void refreshStaleCommunity()
    }
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])
}
