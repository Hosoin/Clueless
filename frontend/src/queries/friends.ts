// 친구(서버)를 TanStack Query로 읽고 바꾸는 훅. 요청 함수는 api/friends.ts 것을 그대로 쓴다 (12/3 친구 API #177).
// - 친구 목록(useFriends)은 커뮤니티 전체의 '누가 친구인지' 기준이다: 친구 화면·친구 프로필·커뮤니티 첫 화면의 친구 줄과
//   오늘의 친구들(글)·코디 부탁·글 보기의 보이는 범위·이름, MY의 친구 수가 모두 이 목록을 쓴다 (예전에는 useMockStore의 friends).
// - 화면에서는 서버 응답을 앱의 이름으로 바꿔 쓴다(FriendView): user = 상대 회원 id(friendId), nick = 닉네임(없으면 '이름 없음').
//   글·부탁의 쓴 사람 아이디(user)와 같은 칸이라 nameOf·친구 여부 비교를 그대로 쓸 수 있다
// - 신청·수락·거절·취소·끊기 뒤에는 친구 목록과 요청함을 모두 다시 받는다(invalidateFriends). 자동으로 다시 보내지 않는다
import { useMutation, useQuery } from '@tanstack/react-query'
import * as friendsApi from '../api/friends'
import type { FriendDirection, ServerFriend } from '../api/friends'
import { errorText } from '../api/error'
import { toast } from '../ui'
import { isUnauthorized, queryClient } from './client'
import { useSessionStore } from '../stores/session'

export const friendKeys = {
  /** 친구 데이터 전체 (무효화할 때 이 아래를 모두) */
  all: ['friends'] as const,
  /** 친구 목록 */
  list: ['friends', 'list'] as const,
  /** 받은·보낸 신청함 */
  requests: (direction: FriendDirection) => ['friends', 'requests', direction] as const,
  /** 내 친구 코드 (/api/auth/me의 friendTag) */
  myTag: ['friends', 'my-tag'] as const,
}

/** 화면에서 쓰는 친구 한 명: user(상대 회원 id), nick(닉네임), sharedCount(친구가 공개한 옷 수) */
export type FriendView = { user: string; nick: string; sharedCount: number }
const toView = (f: ServerFriend): FriendView => ({ user: f.friendId, nick: f.nickName ?? '이름 없음', sharedCount: f.sharedItemCount })

/**
 * 친구 목록. data는 FriendView[]. 불러오는 중이면 data가 없으니, 친구 여부로 화면을 막는 곳은 불러온 뒤에 판단한다.
 * 로그인하지 않았으면 부르지 않는다(enabled): 부르면 401이 나서 로그인 화면으로 끌려가는데, 커뮤니티는 로그인 안내를 먼저 보여 주기 때문
 */
export const useFriends = () => {
  const loggedIn = useSessionStore((s) => s.loggedIn)
  return useQuery({ queryKey: friendKeys.list, queryFn: friendsApi.getFriends, select: (list) => list.map(toView), enabled: loggedIn })
}

/** 받은(incoming)·보낸(outgoing) 신청함. 커뮤니티 위쪽 친구 버튼의 점(받은 요청 있음)도 이것을 쓴다. 로그인하지 않았으면 부르지 않는다 */
export const useFriendRequests = (direction: FriendDirection) => {
  const loggedIn = useSessionStore((s) => s.loggedIn)
  return useQuery({ queryKey: friendKeys.requests(direction), queryFn: () => friendsApi.getFriendRequests(direction), enabled: loggedIn })
}

/** 내 친구 코드 (MY 프로필·친구 화면). 로그인 확인과 같은 /api/auth/me를 한 번 더 부른다. 코드가 없으면(미발급·로그인 안 됨) null. 한 번 받으면 다시 받지 않는다(코드는 바뀌지 않음) */
export const useMyFriendTag = () => useQuery({ queryKey: friendKeys.myTag, queryFn: friendsApi.getMyFriendTag, staleTime: Infinity })

/** 친구 목록·요청함을 다시 받게 한다 (기다리지 않는다: 알림·창 닫기가 늦어지지 않게) */
const invalidateFriends = () => { void queryClient.invalidateQueries({ queryKey: friendKeys.list }); void queryClient.invalidateQueries({ queryKey: ['friends', 'requests'] }) }
const notify = (e: unknown) => { if (!isUnauthorized(e)) toast(errorText(e)) }

/** 친구 코드로 찾기 (POST라 조회만 해도 mutation으로 부른다. 결과는 캐시하지 않는다) */
export const useLookupFriend = () => useMutation({ mutationKey: ['friends-write', 'lookup'], mutationFn: friendsApi.lookupFriend })
/** 친구 신청. 409(이미 신청·상대가 신청함·이미 친구)는 서버 문구를 알림으로 띄운다 */
export const useSendFriendRequest = () => useMutation({ mutationKey: ['friends-write', 'send'], mutationFn: friendsApi.sendFriendRequest, onSettled: invalidateFriends, onError: notify })
/** 받은 신청 수락·거절 */
export const useAnswerFriendRequest = () => useMutation({
  mutationKey: ['friends-write', 'answer'],
  mutationFn: ({ relationId, action }: { relationId: string; action: 'accept' | 'reject' }) => friendsApi.answerFriendRequest(relationId, action),
  onSettled: invalidateFriends, onError: notify,
})
/** 보낸 신청 취소 */
export const useCancelFriendRequest = () => useMutation({ mutationKey: ['friends-write', 'cancel'], mutationFn: friendsApi.cancelFriendRequest, onSettled: invalidateFriends, onError: notify })
/** 친구 끊기 */
export const useRemoveFriend = () => useMutation({ mutationKey: ['friends-write', 'remove'], mutationFn: friendsApi.removeFriend, onSettled: invalidateFriends, onError: notify })
