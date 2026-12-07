// 실시간 알림(SSE)을 받아 관련 서버 데이터를 다시 받는 훅 (BE #251, 12/6). 연결 함수는 api/notifications.ts.
// 앱 전체에서 연결 하나만 쓴다: Layout이 useNotificationStream()을 한 번 부르고, 화면마다 따로 연결하지 않는다.
// - 이벤트를 받으면 그 이벤트가 가리키는 조회의 캐시를 무효화한다(ON_EVENT). 지금 보이는 화면의 쿼리만 바로 다시 받고,
//   나머지는 '오래됨'으로 표시만 해서 그 화면을 열 때 받는다. 명세의 '보낸 목록을 표시 중이면 다시 조회'가 이것이다.
//   이벤트만 보고 목록·점·채택 상태를 직접 고치지 않는다. 늘 GET 응답이 기준이다(명세 3장).
//   다시 받는 중에 이벤트가 또 오면 invalidateQueries가 받던 요청을 끊고 새로 받아(cancelRefetch 기본값) 그사이 바뀐 것도 반영된다
// - 연결이 열릴 때마다(처음·다시 연결) 알림이 다루는 데이터를 모두 다시 받는다(refreshSignaled). 끊긴 동안 놓친 이벤트는 다시 오지 않아서다.
//   앱으로 돌아올 때 다시 받기(queries/refetchOnReturn.ts)와 당겨서 새로고침도 그대로 둔다
// - 끊김: 잠깐 끊기면 브라우저가 스스로 다시 연결한다(EventSource 기본 동작). 200이 아닌 응답(401·503 등)이면 브라우저는
//   연결을 아주 닫고 상태 코드도 알려 주지 않는다. 그래서 /api/auth/me로 로그인을 확인해 401이면 로그인 화면으로 보내고(다른 401과 같은 길),
//   로그인이 살아 있으면(503 한도 초과 등) 3초·10초·30초·60초 간격으로 다시 연결한다. 기다리는 중에 앱으로 돌아오면 바로 연결한다.
//   서버는 알림 연결로 세션 시간을 늘리지 않아서, 아무것도 안 하고 세션이 끝나면 서버가 연결을 닫고 이 길로 로그인 화면이 뜬다
// - 로그아웃(clearMe가 loggedIn을 false로)하면 연결을 닫는다. 다른 계정으로 Google 로그인하면 페이지를 새로 열어 연결도 새로 연다
// - 연결하지 않는 때: 로그인 전, 카카오·Apple 가짜 로그인(서버 세션 없음), VITE_MOCK_CLOSET=true(가짜 친구), EventSource가 없는 환경
import { useEffect } from 'react'
import { fetchMe, isServerSession } from '../api/auth'
import { MOCK } from '../api/client'
import { NOTIFICATION_TYPES, openNotificationStream, readId } from '../api/notifications'
import type { NotificationType } from '../api/notifications'
import { useSessionStore } from '../stores/session'
import { goLogin, queryClient } from './client'
import { friendKeys } from './friends'
import { requestKeys } from './outfitRequests'

/** 연결이 서버 오류로 닫혔을 때 다시 연결하기까지 기다릴 시간(밀리초). 실패가 이어질수록 길게, 마지막 값에서 멈춘다 */
const RETRY_MS = [3_000, 10_000, 30_000, 60_000]

/** 쿼리 키 하나를 무효화한다 (기다리지 않는다) */
const invalidate = (queryKey: readonly unknown[]) => { void queryClient.invalidateQueries({ queryKey }) }

/** 코디 부탁 하나의 상세를 다시 받는다. id를 읽지 못했으면 부탁 상세 전부 */
const invalidateRequestDetail = (requestId: string | null) =>
  invalidate(requestId ? requestKeys.detail(requestId) : ['outfit-requests', 'detail'])

/** 이벤트마다 다시 받을 조회 (명세 2장의 '받은 뒤 프런트 동작'). data는 서버가 보낸 JSON 글자 그대로 */
const ON_EVENT: Record<NotificationType, (data: unknown) => void> = {
  // 친구 신청을 받음 → 받은 요청함 (커뮤니티 위쪽 친구 버튼의 점도 이 목록으로 정해진다)
  'friend-request': () => invalidate(friendKeys.requests('incoming')),
  // 내가 보낸 신청이 수락됨 → 친구 목록과 보낸 요청함
  'friend-accepted': () => { invalidate(friendKeys.list); invalidate(friendKeys.requests('outgoing')) },
  // 코디 부탁에 초대됨 → 받은 부탁 목록
  'outfit-request-received': () => invalidate(requestKeys.box('received')),
  // 내 부탁에 조합이 처음 옴 → 그 부탁 상세와 보낸 부탁 목록
  'proposal-submitted': (data) => { invalidateRequestDetail(readId(data, 'requestId')); invalidate(requestKeys.box('sent')) },
  // 내가 보낸 조합이 채택됨 → 그 부탁 상세와 받은 부탁 목록
  'proposal-selected': (data) => { invalidateRequestDetail(readId(data, 'requestId')); invalidate(requestKeys.box('received')) },
}

/** 연결이 열렸을 때: 알림이 다루는 데이터(친구 목록·요청함, 코디 부탁 목록·상세)를 모두 다시 받아 끊긴 동안 놓친 것을 채운다.
 *  조합 댓글과 OOTD는 알림이 없어서 넣지 않는다 (앱으로 돌아올 때 다시 받기가 맡는다) */
const refreshSignaled = () => {
  invalidate(friendKeys.list)
  invalidate(['friends', 'requests'])
  invalidate(['outfit-requests', 'box'])
  invalidate(['outfit-requests', 'detail'])
}

/** 실시간 알림 연결을 켠다. Layout에서 한 번만 부른다. 로그인 상태가 바뀌면 연결을 열고 닫는다 */
export function useNotificationStream() {
  const loggedIn = useSessionStore((s) => s.loggedIn)
  useEffect(() => {
    // 서버 세션 여부(isServerSession)는 /me를 받은 뒤 loggedIn보다 먼저 정해지므로 여기서 읽어도 된다 (Layout의 fetchMe → acceptServerSession)
    if (!loggedIn || !isServerSession() || MOCK.closet || typeof EventSource === 'undefined') return

    let source: EventSource | null = null
    let retryTimer = 0
    let failures = 0
    let stopped = false // 로그아웃·화면 정리·로그인 만료로 다시 연결하지 않는다

    const connect = () => {
      retryTimer = 0
      if (stopped) return
      const es = openNotificationStream()
      source = es
      es.onopen = () => { failures = 0; refreshSignaled() }
      for (const type of NOTIFICATION_TYPES) es.addEventListener(type, (e) => ON_EVENT[type]((e as MessageEvent).data))
      es.onerror = () => {
        // 브라우저가 스스로 다시 연결하는 중(CONNECTING)이면 둔다. 닫혔으면(CLOSED) 브라우저는 다시 연결하지 않으므로 여기서 맡는다
        if (es.readyState !== EventSource.CLOSED || source !== es) return
        source = null
        void recover()
      }
    }

    /** 연결이 아주 닫혔을 때: 로그인이 끝났는지 보고, 아니면 잠시 뒤 다시 연결한다 */
    const recover = async () => {
      try {
        if (!(await fetchMe())) { // 401: 로그인이 끝남 → 연결을 그만두고 로그인 화면으로 (다른 요청의 401과 같은 길)
          if (!stopped) { stopped = true; goLogin() }
          return
        }
      } catch {
        // 서버에 닿지 못함·5xx: 로그인 여부를 모르므로 아래에서 잠시 뒤 다시 연결해 본다
      }
      if (stopped) return
      retryTimer = window.setTimeout(connect, RETRY_MS[Math.min(failures, RETRY_MS.length - 1)])
      failures += 1
    }

    // 다시 연결을 기다리는 중에 앱으로 돌아오면 바로 연결한다 (폰은 백그라운드에서 타이머가 늦게 돌 수 있다)
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || !retryTimer) return
      window.clearTimeout(retryTimer)
      connect()
    }

    connect()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      window.clearTimeout(retryTimer)
      source?.close()
      source = null
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [loggedIn])
}
