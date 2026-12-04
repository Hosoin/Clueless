// 코디 부탁을 TanStack Query로 읽고 바꾸는 훅 (12/4, BE #219 코디 부탁 API). 요청 함수는 api/outfitRequests.ts.
// - 목록: 커뮤니티 첫 화면의 '골라 달라는 부탁'(받은 부탁, box=received)과 '내 부탁'(보낸 부탁, box=sent)
// - 상세: 코디 부탁 보기(CommunityAsk.tsx). 내 부탁이면 받은 조합 보고 고르기, 친구 부탁이면 조합 보내기
// - 조합 댓글: 조합마다 아래에 붙는 한마디·댓글 (PropThread)
// - 쓰기 뒤에는 그 부탁의 상세와 두 목록을 다시 받는다. 409(마감·그사이 바뀜)·404(취소·볼 수 없음)로 실패해도 다시 받아
//   화면이 지금 서버 상태(읽기 전용 등)로 바뀌게 한다 (명세: 409면 상세를 다시 읽어 갱신)
// - 로그인하지 않았으면 부르지 않는다(enabled)
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query'
import * as api from '../api/outfitRequests'
import type { NewRequest, RequestBox, RequestPatch } from '../api/outfitRequests'
import { errorText } from '../api/error'
import { toast } from '../ui'
import { isUnauthorized, queryClient } from './client'
import { useSessionStore } from '../stores/session'

/** 코디 부탁 쿼리 키 */
export const requestKeys = {
  all: ['outfit-requests'] as const,
  /** 보낸·받은 목록 */
  box: (box: RequestBox) => ['outfit-requests', 'box', box] as const,
  /** 부탁 하나 */
  detail: (requestId: string) => ['outfit-requests', 'detail', requestId] as const,
  /** 조합 하나의 댓글 */
  comments: (proposalId: string) => ['outfit-requests', 'comments', proposalId] as const,
}

/** 보낸(sent)·받은(received) 부탁 목록 */
export const useRequests = (box: RequestBox) => {
  const loggedIn = useSessionStore((s) => s.loggedIn)
  return useQuery({ queryKey: requestKeys.box(box), queryFn: () => api.getRequests(box), enabled: loggedIn })
}

/** 부탁 하나 (상세) */
export const useRequest = (requestId: string) => {
  const loggedIn = useSessionStore((s) => s.loggedIn)
  return useQuery({ queryKey: requestKeys.detail(requestId), queryFn: () => api.getRequest(requestId), enabled: loggedIn && !!requestId })
}

/** 조합 하나의 댓글 (오래된 순, 20개씩) */
export const useProposalComments = (proposalId: string) => {
  const loggedIn = useSessionStore((s) => s.loggedIn)
  const q = useInfiniteQuery({
    queryKey: requestKeys.comments(proposalId),
    queryFn: ({ pageParam }) => api.getProposalComments(proposalId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: loggedIn && !!proposalId,
  })
  return {
    comments: q.data ? q.data.pages.flatMap((p) => p.comments) : undefined,
    isError: q.isError, error: q.error, refetch: q.refetch,
    /** 받는 중인지 (다시 받기 포함). 다음 페이지를 이어 받을 때 다시 받기를 끊지 않으려고 쓴다 */
    fetching: q.isFetching,
    hasMore: q.hasNextPage, loadingMore: q.isFetchingNextPage, loadMore: () => { void q.fetchNextPage() },
  }
}

const notify = (e: unknown) => { if (!isUnauthorized(e)) toast(errorText(e)) }
/** 부탁 하나가 바뀌면 그 상세와 두 목록을 다시 받는다 (기다리지 않는다) */
const invalidateRequest = (requestId?: string) => {
  if (requestId) void queryClient.invalidateQueries({ queryKey: requestKeys.detail(requestId) })
  void queryClient.invalidateQueries({ queryKey: ['outfit-requests', 'box'] })
}

/** 부탁 만들기. 성공하면 보낸 목록을 다시 받는다. 새 부탁 id를 돌려준다 */
export const useCreateRequest = () => useMutation({
  mutationFn: (input: NewRequest) => api.createRequest(input),
  onSuccess: () => invalidateRequest(),
  onError: notify,
})

/** 부탁 고치기 */
export const useUpdateRequest = () => useMutation({
  mutationFn: ({ requestId, patch }: { requestId: string; patch: RequestPatch }) => api.updateRequest(requestId, patch),
  onSettled: (_d, _e, v) => invalidateRequest(v.requestId),
  onError: notify,
})

/** 부탁 취소. 성공하면 상세 캐시는 건드리지 않고(보던 화면에서 404가 잠깐 보이지 않게) 목록만 다시 받는다 */
export const useCancelRequest = () => useMutation({
  mutationFn: (requestId: string) => api.cancelRequest(requestId),
  onSuccess: () => invalidateRequest(),
  onError: (e, requestId) => { invalidateRequest(requestId); notify(e) },
})

/** 내 조합 보내기·고치기 */
export const useSubmitProposal = () => useMutation({
  mutationFn: ({ requestId, proposalId, requestItemIds, comment }: { requestId: string; proposalId: string; requestItemIds: string[]; comment?: string }) =>
    api.submitProposal(requestId, proposalId, requestItemIds, comment),
  onSettled: (_d, _e, v) => {
    invalidateRequest(v.requestId)
    // 처음 보낼 때의 한마디는 그 조합의 첫 댓글이 되므로 댓글도 다시 받는다
    void queryClient.invalidateQueries({ queryKey: requestKeys.comments(v.proposalId) })
  },
  onError: notify,
})

/** 조합 채택 (바꾸기) */
export const useSelectProposal = () => useMutation({
  mutationFn: ({ requestId, proposalId }: { requestId: string; proposalId: string }) => api.selectProposal(requestId, proposalId),
  onSettled: (_d, _e, v) => invalidateRequest(v.requestId),
  onError: notify,
})

/** 조합 댓글이 바뀌면 그 댓글 목록을 다시 받는다. 마감으로 실패(409)했으면 상세도 다시 받아 읽기 전용으로 바꾼다 */
const invalidateComments = (proposalId: string, requestId: string) => {
  void queryClient.invalidateQueries({ queryKey: requestKeys.comments(proposalId) })
  void queryClient.invalidateQueries({ queryKey: requestKeys.detail(requestId) })
}

/** 조합 댓글 쓰기 (requestId는 실패했을 때 다시 받을 부탁) */
export const useAddProposalComment = () => useMutation({
  mutationFn: ({ proposalId, body }: { proposalId: string; body: string; requestId: string }) => api.addProposalComment(proposalId, body),
  onSettled: (_d, _e, v) => invalidateComments(v.proposalId, v.requestId),
  onError: notify,
})

/** 조합 댓글 고치기 */
export const useEditProposalComment = () => useMutation({
  mutationFn: ({ commentId, body }: { commentId: string; body: string; proposalId: string; requestId: string }) => api.editProposalComment(commentId, body),
  onSettled: (_d, _e, v) => invalidateComments(v.proposalId, v.requestId),
  onError: notify,
})

/** 조합 댓글 삭제 */
export const useDeleteProposalComment = () => useMutation({
  mutationFn: ({ commentId }: { commentId: string; proposalId: string; requestId: string }) => api.deleteProposalComment(commentId),
  onSettled: (_d, _e, v) => invalidateComments(v.proposalId, v.requestId),
  onError: notify,
})
