// 커뮤니티 데이터를 한꺼번에 다시 받기 (12/4).
// 커뮤니티의 서버 데이터는 다른 사람이 바꾼다 (친구가 보낸 요청·수락, 친구 OOTD 글·좋아요·댓글, 코디 부탁·조합·조합 댓글).
// 내가 아무것도 하지 않아도 달라지므로, 내가 값을 바꿀 때만 다시 받는 다른 탭과 달리 두 곳에서 따로 다시 받는다.
//  - 당겨서 새로고침 (components/PullRefresh.tsx): 커뮤니티 첫 화면·친구 화면
//  - 앱으로 돌아올 때 (queries/refetchOnReturn.ts): 다른 앱에 갔다 오거나 화면을 다시 켜면
// 새 커뮤니티 API(OOTD 글, 코디 부탁 등)를 붙이면 그 쿼리 키를 COMMUNITY_KEYS에 더한다. 그러면 두 곳 모두 그 데이터도 다시 받는다.
// 실시간 알림(SSE, queries/notifications.ts, 12/6)이 친구·코디 부탁 일부를 바로 다시 받게 하지만, 끊긴 동안 놓친 것과
// 알림이 없는 데이터(OOTD·댓글)를 채우려고 앱으로 돌아올 때 다시 받는 것은 그대로 둔다.
import { STALE_MS, queryClient } from './client'
import { friendKeys } from './friends'
import { ootdKeys } from './ootd'
import { requestKeys } from './outfitRequests'

/** 커뮤니티 데이터의 쿼리 키 (앞부분이 같은 키를 모두 포함한다).
 *  - 친구 목록, 받은·보낸 친구 요청. 내 친구 코드(friendKeys.myTag)는 바뀌지 않아서 넣지 않는다
 *  - OOTD 전부(ootdKeys.all): 글 목록(피드·MY·친구 프로필), 글 상세, 댓글 (12/4 OOTD API)
 *  - 코디 부탁 전부(requestKeys.all): 보낸·받은 목록, 부탁 상세, 조합 댓글 (12/4 코디 부탁 API)
 *  지금 보이는 화면의 쿼리만 바로 다시 받으므로, 글 보기·부탁 보기를 띄운 채 앱으로 돌아오면 그 글·부탁과 댓글도 새로 받는다 */
export const COMMUNITY_KEYS = [friendKeys.list, ['friends', 'requests'], ootdKeys.all, requestKeys.all] as const

/**
 * 커뮤니티 데이터를 다시 받는다. 지금 화면에 보이는 것(쓰는 컴포넌트가 있는 쿼리)은 바로 다시 받고,
 * 나머지는 '오래됨'으로 표시만 해서 그 화면을 열 때 받는다. 다시 받는 동안 전에 받은 목록은 그대로 보인다.
 * 보이는 것을 모두 다시 받으면 끝난다(실패해도 끝난다. 실패 안내는 각 화면이 한다). 로그인 전이면 친구 쿼리가 꺼져 있어 바로 끝난다
 */
export const refreshCommunity = async (): Promise<void> => {
  await Promise.all(COMMUNITY_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })))
}

/**
 * 앱으로 잠깐 다녀왔을 때 쓰는 가벼운 다시 받기: 지금 보이는 커뮤니티 쿼리 중 받은 지 staleTime(30초, queries/client.ts)이 지난 것만 다시 받는다.
 * refreshCommunity(무효화)는 staleTime을 무시해서, 컴퓨터에서 다른 탭을 몇 초씩 오갈 때마다 친구 목록·요청함 GET이 나갔다 (#224 리뷰 5번).
 * 당겨서 새로고침은 사람이 직접 원한 것이라 refreshCommunity로 늘 다시 받는다.
 * '30초가 지났는지'는 시계로 직접 잰다(isStaleByTime). refetchQueries의 stale: true 필터는 쿼리를 쓰는 화면이 있으면 그 화면이 저장해 둔
 * isStale 값을 읽는데, 이 값은 30초 타이머가 돌아야 바뀐다. 폰이 잠겨 있던 동안 타이머가 멈춰서, 돌아온 순간에는 아직 '최신'으로 보여
 * 다시 받지 않을 수 있었다 (#224 재리뷰 1번, @tanstack/query-core query.js의 isStale·isStaleByTime)
 */
export const refreshStaleCommunity = async (): Promise<void> => {
  await Promise.all(COMMUNITY_KEYS.map((queryKey) => queryClient.refetchQueries({ queryKey, type: 'active', predicate: (q) => q.isStaleByTime(STALE_MS) })))
}
