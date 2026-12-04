// OOTD(오늘 코디) 글·좋아요·댓글을 TanStack Query로 읽고 바꾸는 훅 (12/4, BE OOTD API 명세). 요청 함수는 api/ootd.ts.
// - 글 목록(useOotdFeed)은 커뮤니티 '오늘의 친구들', MY '내 OOTD', 친구 프로필 'OOTD' 탭이 같이 쓴다. 서버가 20개씩 주므로 useInfiniteQuery로 받는다.
//   작성자로 거르는 API가 없어 MY·친구 프로필은 받은 페이지에서 그 사람 글만 골라 보여 주고, [더 보기]로 다음 페이지를 받는다
// - 화면용 모양(OotdPostView)은 서버 값에 '내 글인지'(mine)를 더한 것이다. 내 회원 id는 /api/auth/me에서 받는다(useMyId)
// - 쓰기 뒤에는 그 글을 보여 주는 키(목록·상세·댓글)를 다시 받는다. 좋아요는 누르자마자 화면에 반영하고(실패하면 되돌림) 끝나면 다시 받는다
// - 로그인하지 않았으면 부르지 않는다(enabled). 부르면 401이 나서 로그인 화면으로 끌려가는데, 커뮤니티는 로그인 안내를 먼저 보여 주기 때문
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query'
import type { InfiniteData } from '@tanstack/react-query'
import * as ootdApi from '../api/ootd'
import type { OotdPost, OotdPostPage } from '../api/ootd'
import { fetchMe } from '../api/auth'
import { errorText } from '../api/error'
import { toast } from '../ui'
import { isUnauthorized, queryClient } from './client'
import { useSessionStore } from '../stores/session'

/** OOTD 쿼리 키. all로 시작하는 키를 한꺼번에 무효화할 수 있다 */
export const ootdKeys = {
  all: ['ootd'] as const,
  /** 글 목록 (나와 친구 글, 페이지 묶음) */
  feed: ['ootd', 'feed'] as const,
  /** 글 하나 */
  post: (postId: string) => ['ootd', 'post', postId] as const,
  /** 글 하나의 댓글 (페이지 묶음) */
  comments: (postId: string) => ['ootd', 'comments', postId] as const,
}
/** 내 회원 id 키 (/api/auth/me의 id). 계정이 바뀌면 로그아웃의 queryClient.clear()가 지운다 */
export const myIdKey = ['me', 'id'] as const

/** 화면에서 쓰는 글: 서버 값 + 내 글인지 */
export type OotdPostView = OotdPost & { mine: boolean }

/** 내 회원 id. 내 글·내 댓글을 가리는 데 쓴다. 한 번 받으면 다시 받지 않는다(로그인한 동안 바뀌지 않음). 로그인 전이면 부르지 않는다 */
export const useMyId = () => useMyIdQuery().data ?? null
/** 내 회원 id 쿼리 자체 (불러오는 중·실패·다시 받기까지). 내 id가 있어야 그릴 수 있는 화면(부탁 보기)이 실패를 보여 주는 데 쓴다.
 *  useMyId만 쓰면 /api/auth/me가 실패해도 null로 남아 '불러오는 중'이 끝나지 않았다 (#227 리뷰 2번) */
export const useMyIdQuery = () => {
  const loggedIn = useSessionStore((s) => s.loggedIn)
  return useQuery({ queryKey: myIdKey, queryFn: async () => (await fetchMe())?.id ?? null, staleTime: Infinity, enabled: loggedIn })
}
/** 서버 글에 '내 글인지'를 붙인다. 내 id를 아직 모르면 내 글이 아닌 것으로 본다 */
const toView = (p: OotdPost, myId: string | null): OotdPostView => ({ ...p, mine: myId !== null && p.authorId === myId })

/**
 * 글 목록 (나와 지금 친구의 글, 최신순). posts는 지금까지 받은 페이지를 이어 붙인 것이다.
 * 더 받을 페이지가 있으면 hasMore가 true이고 loadMore()로 다음 20개를 받는다
 */
export const useOotdFeed = () => {
  const loggedIn = useSessionStore((s) => s.loggedIn)
  const myId = useMyId()
  const q = useInfiniteQuery({
    queryKey: ootdKeys.feed,
    queryFn: ({ pageParam }) => ootdApi.getPosts(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: loggedIn,
  })
  const posts = q.data ? q.data.pages.flatMap((p) => p.posts).map((p) => toView(p, myId)) : undefined
  return {
    /** 받은 글 (아직 못 받았으면 undefined) */
    posts,
    isPending: q.isPending, isError: q.isError, error: q.error, refetch: q.refetch,
    /** 다음 페이지가 있는지, 받는 중인지, 다음 페이지 받기 */
    hasMore: q.hasNextPage, loadingMore: q.isFetchingNextPage, loadMore: () => { void q.fetchNextPage() },
  }
}

/** 글 하나 (글 보기). data는 OotdPostView. 볼 수 없는 글이면 404 오류 */
export const useOotdPost = (postId: string) => {
  const loggedIn = useSessionStore((s) => s.loggedIn)
  const myId = useMyId()
  return useQuery({
    queryKey: ootdKeys.post(postId), queryFn: () => ootdApi.getPost(postId), enabled: loggedIn && !!postId,
    select: (p) => toView(p, myId),
  })
}

/** 글 하나의 댓글 (오래된 순). comments는 받은 페이지를 이어 붙인 것, 더 있으면 loadMore()로 다음 20개 */
export const useOotdComments = (postId: string) => {
  const loggedIn = useSessionStore((s) => s.loggedIn)
  const q = useInfiniteQuery({
    queryKey: ootdKeys.comments(postId),
    queryFn: ({ pageParam }) => ootdApi.getComments(postId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: loggedIn && !!postId,
  })
  return {
    comments: q.data ? q.data.pages.flatMap((p) => p.comments) : undefined,
    isPending: q.isPending, isError: q.isError, error: q.error, refetch: q.refetch,
    /** 받는 중인지 (다시 받기 포함). 다음 페이지를 이어 받을 때 다시 받기를 끊지 않으려고 쓴다 */
    fetching: q.isFetching,
    hasMore: q.hasNextPage, loadingMore: q.isFetchingNextPage, loadMore: () => { void q.fetchNextPage() },
  }
}

/** 실패 알림 (로그인이 풀린 401은 client.ts가 로그인 화면으로 보내므로 알리지 않는다) */
const notify = (e: unknown) => { if (!isUnauthorized(e)) toast(errorText(e)) }
/** 글 하나가 바뀌면 그 글과 목록을 다시 받는다. 기다리지 않는다(알림·창 닫기가 늦어지지 않게) */
const invalidatePost = (postId: string) => {
  void queryClient.invalidateQueries({ queryKey: ootdKeys.post(postId) })
  void queryClient.invalidateQueries({ queryKey: ootdKeys.feed })
}

/** 글 올리기. 성공하면 목록을 다시 받는다 */
export const useCreatePost = () => useMutation({
  mutationFn: ({ caption, photo }: { caption: string; photo: File }) => ootdApi.createPost(caption, photo),
  onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ootdKeys.feed }) },
  onError: notify,
})

/** 글 고치기 (바꾼 것만) */
export const useUpdatePost = () => useMutation({
  mutationFn: ({ postId, caption, photo }: { postId: string; caption?: string; photo?: File }) => ootdApi.updatePost(postId, { caption, photo }),
  onSuccess: (_d, v) => invalidatePost(v.postId),
  onError: notify,
})

/** 글 삭제. 성공하면 목록만 다시 받는다.
 *  지운 글의 상세·댓글 캐시는 지우지도 다시 받지도 않는다: 글 보기 화면이 아직 떠 있는 동안 지우거나 다시 받으면
 *  그 글을 다시 불러오다 404가 나서 '찾을 수 없어요'가 잠깐 보인다. 화면을 떠나면 쓰는 곳이 없어 TanStack Query가 알아서 치운다 */
export const useDeletePost = () => useMutation({
  mutationFn: (postId: string) => ootdApi.deletePost(postId),
  onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ootdKeys.feed }) },
  onError: notify,
})

/** 좋아요 수와 눌렀는지를 바꾼 글 */
const withLike = (p: OotdPost, on: boolean): OotdPost =>
  p.likedByMe === on ? p : { ...p, likedByMe: on, likeCount: Math.max(0, p.likeCount + (on ? 1 : -1)) }

/**
 * 좋아요 누르기·취소. 누르자마자 상세와 목록의 하트·숫자를 바꾸고(서버를 기다리면 하트가 늦게 바뀜),
 * 실패하면 원래대로 되돌린다. 끝나면 서버 값을 다시 받는다(다른 친구가 누른 수까지 맞춤)
 */
export const useLike = () => useMutation({
  mutationFn: ({ postId, on }: { postId: string; on: boolean }) => ootdApi.setLike(postId, on),
  onMutate: async ({ postId, on }) => {
    await queryClient.cancelQueries({ queryKey: ootdKeys.post(postId) })
    const prevPost = queryClient.getQueryData<OotdPost>(ootdKeys.post(postId))
    const prevFeed = queryClient.getQueryData<InfiniteData<OotdPostPage>>(ootdKeys.feed)
    if (prevPost) queryClient.setQueryData(ootdKeys.post(postId), withLike(prevPost, on))
    if (prevFeed) queryClient.setQueryData(ootdKeys.feed, {
      ...prevFeed, pages: prevFeed.pages.map((pg) => ({ ...pg, posts: pg.posts.map((p) => (p.postId === postId ? withLike(p, on) : p)) })),
    })
    return { prevPost, prevFeed }
  },
  onError: (e, { postId }, ctx) => {
    if (ctx?.prevPost) queryClient.setQueryData(ootdKeys.post(postId), ctx.prevPost)
    if (ctx?.prevFeed) queryClient.setQueryData(ootdKeys.feed, ctx.prevFeed)
    notify(e)
  },
  onSettled: (_d, _e, { postId }) => invalidatePost(postId),
})

/** 댓글이 바뀌면 그 글의 댓글·댓글 수(상세·목록)를 다시 받는다 */
const invalidateComments = (postId: string) => {
  void queryClient.invalidateQueries({ queryKey: ootdKeys.comments(postId) })
  invalidatePost(postId)
}

/** 댓글 쓰기 */
export const useAddComment = () => useMutation({
  mutationFn: ({ postId, body }: { postId: string; body: string }) => ootdApi.addComment(postId, body),
  onSuccess: (_d, v) => invalidateComments(v.postId),
  onError: notify,
})

/** 댓글 고치기 (postId는 다시 받을 글) */
export const useEditComment = () => useMutation({
  mutationFn: ({ commentId, body }: { commentId: string; body: string; postId: string }) => ootdApi.editComment(commentId, body),
  onSuccess: (_d, v) => invalidateComments(v.postId),
  onError: notify,
})

/** 댓글 삭제 (postId는 다시 받을 글). 이미 지워졌으면(404) 알리고 목록을 다시 받는다 */
export const useDeleteComment = () => useMutation({
  mutationFn: ({ commentId }: { commentId: string; postId: string }) => ootdApi.deleteComment(commentId),
  onSettled: (_d, _e, v) => invalidateComments(v.postId),
  onError: notify,
})
