// 옷장(서버 옷) 데이터를 TanStack Query로 읽고 바꾸는 훅. 요청 함수는 api/items.ts 것을 그대로 쓴다.
// 쿼리 키(캐시 이름)는 itemKeys로만 만든다. 이름이 같으면 같은 데이터라서, 여러 화면이 같은 키로 부르면 요청은 한 번만 간다.
// 옷을 바꾼 뒤(삭제·이름·메모·추천 제외·새로 넣기)에는 invalidateItems로 관련 캐시를 '오래됨'으로 표시해 다시 받게 한다.
// 무효화는 기다리지 않는다(void): 기다리면 다시 받기가 끝날 때까지 '저장했어요' 알림과 창 닫기가 늦어진다.
// 예외: 친구 공개(useSetShared)는 훅이 캐시 값만 바로 고치고 무효화는 부르는 쪽이 한다. 여러 벌을 바꾸는 공개 설정 칸(ShareGrid)은
//   다 보낸 뒤 무효화를 한 번 기다리고 나서 칸을 푼다(그 전에 풀면 예전 값이 잠깐 보인다)
// 다시 받는 동안에는 전에 받은 목록을 그대로 보여 주다가 새 목록이 오면 바꿔 끼운다 (목록이 '불러오는 중'으로 줄어들어 스크롤이 튀지 않음)
import { useMutation, useMutationState, useQuery } from '@tanstack/react-query'
import { ApiError, errorText } from '../api/error'
import * as itemsApi from '../api/items'
import type { ClosetDetail, ClosetEdit, ClosetFilter, ClosetListItem } from '../api/items'
import { CATS } from '../data/seed'
import { isTidying } from '../rules'
import { calendarKeys, savedOutfitKeys } from './calendar'
import { closeAll, toast } from '../ui'
import { isUnauthorized, queryClient } from './client'

export const itemKeys = {
  /** 옷장 데이터 전체 (무효화할 때 이 아래를 모두) */
  all: ['items'] as const,
  /** 모든 목록 (필터·정렬과 상관없이). 입은 기록·추천이 바뀌어 정렬 순서가 달라질 때 무효화한다 */
  lists: ['items', 'list'] as const,
  /** 필터·정렬별 목록. 정렬도 필터 안에 있어서 정렬마다 캐시가 따로다 */
  list: (filter: ClosetFilter) => ['items', 'list', filter] as const,
  /** 종류별로 나눈 전체 옷장 (캘린더의 '빠뜨린 옷 더하기') */
  byCategory: ['items', 'by-category'] as const,
  /** 옷 한 벌의 상세 */
  detail: (id: string) => ['items', 'detail', id] as const,
}

/** 옷이 바뀐 뒤: 옷장 목록·상세와, 옷 이름·사진이 함께 보이는 캘린더·저장한 코디를 다시 받게 한다 */
export const invalidateItems = () => Promise.all([
  queryClient.invalidateQueries({ queryKey: itemKeys.all }),
  queryClient.invalidateQueries({ queryKey: calendarKeys.all }),
  queryClient.invalidateQueries({ queryKey: savedOutfitKeys.all }),
])

/** 추천 제외를 바꾼 뒤 알림 문구. 앱 안 옷(가짜 옷장)과 서버 옷(상세 창, 옷장의 '다시 추천받기')이 같은 문구를 쓴다 */
export const EXCLUDE_TOAST = {
  excluded: '이 옷은 추천에 넣지 않을게요. 옷장의 추천 제외에서 되돌릴 수 있어요',
  included: '다시 추천에 넣을게요',
}

/** 서버 옷을 바꾸는 요청(수정·추천 제외·삭제·친구 공개)이 실패했을 때. 이미 없는 옷(404)이면 창을 닫는다 (캐시는 요청 훅이 무효화해 목록에서 빠진다.
 *  친구 공개 useSetShared만 예외로, 훅이 무효화하지 않고 부르는 쪽이 끝난 뒤 다시 받는다).
 *  로그인이 풀린 401은 queries/client.ts가 맡으므로 알리지 않는다. 그 밖의 실패는 창을 그대로 두고 알림만 띄워 다시 누를 수 있게 한다 */
export function itemChangeFailed(e: unknown) {
  if (isUnauthorized(e)) return
  if (e instanceof ApiError && e.status === 404) { closeAll(); toast('이미 없는 옷이에요'); return }
  toast(errorText(e))
}

/** 사진 정리 중인 옷이 있을 때 다시 받는 간격(밀리초). BE #235가 권장한 5~10초 사이 */
export const TIDY_POLL_MS = 6_000
/** 같은 옷들이 계속 정리 중이면 이만큼 지난 뒤 다시 받기를 멈춘다(밀리초). 정리는 보통 20초 안팎인데,
 *  서버의 정리 작업자가 꺼져 있거나 생성 한도(429)에 걸리면 PENDING이 끝나지 않아 화면이 떠 있는 동안 끝없이 받게 된다 (#237 리뷰 3번).
 *  멈춘 뒤에도 앱으로 돌아오기·옷을 바꾼 뒤 다시 받기 등으로 새 상태가 들어오면 그대로 반영된다 */
export const TIDY_POLL_LIMIT_MS = 3 * 60_000

/** 쿼리마다 '지금 정리 중인 옷 묶음'과 처음 본 시각. 묶음이 바뀌면(새 옷을 확정 등) 시각을 새로 잰다. 쿼리 객체가 사라지면 같이 사라진다 */
const tidySince = new WeakMap<object, { ids: string; since: number }>()
/** refetchInterval에 넘길 값: 정리 중인 옷이 있고, 마지막 다시 받기가 실패하지 않았고, 상한 시간 안이면 TIDY_POLL_MS, 아니면 멈춤(false).
 *  실패(404 등)면 멈춘다: TanStack Query는 실패해도 예전 data를 두어 화면에 드러나지 않은 채 계속 받게 되기 때문이다 */
function tidyPoll(query: { state: { error: unknown } }, tidyingIds: string[]): number | false {
  if (!tidyingIds.length || query.state.error) { tidySince.delete(query); return false }
  const ids = tidyingIds.join(',')
  const seen = tidySince.get(query)
  const since = seen && seen.ids === ids ? seen.since : Date.now()
  tidySince.set(query, { ids, since })
  return Date.now() - since < TIDY_POLL_LIMIT_MS ? TIDY_POLL_MS : false
}

/** 옷장 목록 (GET /api/closet/items). 실패하면 error에 ApiError가 든다. 로그인이 풀린 401은 queries/client.ts가 로그인 화면으로 보낸다.
 *  사진 정리 중(PENDING·RUNNING)인 옷이 있으면 TIDY_POLL_MS마다 다시 받고, 모두 끝나거나 TIDY_POLL_LIMIT_MS가 지나거나 실패하면 멈춘다 (12/4, BE #235).
 *  옷장 화면이 떠 있을 때만 돈다(이 훅을 쓰는 화면이 사라지면 TanStack Query가 멈춤). 앱이 뒤로 가 있으면 돌지 않는다 */
export const useItems = (filter: ClosetFilter) => useQuery({
  queryKey: itemKeys.list(filter), queryFn: () => itemsApi.getItems(filter),
  refetchInterval: (q) => tidyPoll(q, (q.state.data?.items ?? []).filter((i) => isTidying(i.tidy)).map((i) => i.id)),
})

/** 옷 크게 보기 창이 쓰는 상세. 창을 열 때 받은 값(d)으로 시작하고, 사진 정리 중이면 TIDY_POLL_MS마다 다시 받아
 *  창을 연 채로 정리가 끝나도 사진·상태가 바뀌게 한다 (12/4, BE #235). 정리 중이 아니면 다시 받지 않고, 멈추는 조건은 useItems와 같다(tidyPoll).
 *  initialData는 캐시가 비어 있을 때만 쓰인다. 창을 열 때 fetchItem이 같은 키를 채워 두므로, 창 밖에서 바꾼 값은 캐시를 고쳐서 넘긴다(useUpdateItem) */
export const useLiveItem = (d: ClosetDetail) => useQuery({
  queryKey: itemKeys.detail(d.id), queryFn: () => itemsApi.getItem(d.id),
  initialData: d, staleTime: Infinity,
  refetchInterval: (q) => tidyPoll(q, q.state.data && isTidying(q.state.data.tidy) ? [q.state.data.id] : []),
}).data

/**
 * 내 옷장 전체 목록 (GET /api/closet/items, 필터 없음). 옷장 화면의 기본 목록('최근 넣은 순')과 같은 캐시 키라
 * 아래 여러 곳(옷 개수, 지운 옷 확인)과 옷장 화면이 같이 써도 요청은 한 번만 간다
 */
const closetAll = { queryKey: itemKeys.list({}), queryFn: () => itemsApi.getItems({}) }

/** 내 옷장 목록을 미리 받아 둔다 (12/3). 앱을 열어 로그인 확인이 끝나면 Layout.tsx가 부른다.
 *  홈에 닿기 전에 받아 두면 [코디 추천받기]를 누를 때 옷이 있는지 바로 알 수 있다. 실패해도 알리지 않는다(홈이 다시 받음) */
export const prefetchCloset = () => queryClient.prefetchQuery(closetAll)

/**
 * 내 옷장에 든 옷 수 (12/3). 홈에 들어오면 부른다. 옷이 0벌이면 홈이 추천 서버를 부르지 않고 바로 옷 등록을 안내한다.
 * - 추천에서 뺀 옷도 센다 (필터 없는 목록). 확정 전 옷(DRAFT)은 목록에 없어 세지 않는다
 * - 아직 못 받았거나 실패하면 undefined. 이때는 판단하지 않고 지금처럼 추천 서버에 맡긴다
 * - enabled: 로그인 전(둘러보기)에는 부르지 않는다. 부르면 401이 나서 로그인 화면으로 끌려가기 때문이다
 */
export const useClosetCount = (enabled = true) => useQuery({ ...closetAll, select: (d) => d.totalCount, enabled }).data

/**
 * 지운 옷인지 알려 주는 함수를 돌려준다 (12/3). 오늘의 추천 코디·달력의 입은/입을 코디·저장한 코디에서
 * 나중에 옷장에서 지운 옷은 사진 자리에 '옷장에서 삭제된 옷입니다.'를 보여 주려고 쓴다.
 * - 서버는 옷을 지워도 실제로 없애지 않고 숨김 처리만 해서(closet_items.disp_yn = 'N'), 캘린더·저장한 코디 응답에
 *   지운 옷이 이름 그대로 들어 있고 '지운 옷'이라는 표시도 없다. 그래서 지금 옷장 전체 목록(GET /api/closet/items, 필터 없음)에
 *   없는 옷을 지운 옷으로 본다. 필터 없는 목록이라 추천에서 뺀 옷도 들어 있다
 * - 옷장 화면의 '최근 넣은 순'(필터 없음)과 같은 캐시라 받아 둔 게 있으면 요청이 더 가지 않는다.
 *   옷을 지우면 invalidateItems가 이 목록을 다시 받게 해서 바로 반영된다
 * - 목록을 아직 못 받았거나 실패하면 아무 옷도 지운 옷으로 보지 않는다(원래대로 보여 줌)
 * - 기본 옷(목업, id가 숫자가 아님 'mock:…')은 원래 옷장에 없는 옷이라 지운 옷으로 보지 않는다
 * - shortcut: BE가 응답에 지운 옷 표시를 넣어 주면 이 비교 없이 그 값을 쓰면 된다
 */
export function useIsDeletedItem(): (id: string) => boolean {
  const ids = useQuery({ ...closetAll, select: (d) => new Set(d.items.map((i) => i.id)) }).data
  return (id) => !!ids && /^\d+$/.test(id) && !ids.has(id)
}

/** 종류별 전체 옷장. 옷장 목록에는 종류가 없어서 종류마다 따로 부른다. enabled가 false면 부르지 않는다 */
export const useItemsByCategory = (enabled = true) => useQuery({
  queryKey: itemKeys.byCategory,
  queryFn: () => Promise.all(CATS.map(async (c) => [c, (await itemsApi.getItems({ category: c })).items] as [string, ClosetListItem[]])),
  enabled,
})

/** 옷 한 벌의 상세를 받는다 (GET /api/closet/items/{id}). 창을 여는 함수(lightbox.tsx)에서 부르려고 훅이 아니라 Promise로 돌려준다.
 *  누를 때마다 새로 받는다(staleTime 0): 다른 기기에서 바꾼 값까지 보여 주려고 */
export const fetchItem = (id: string) => queryClient.fetchQuery({ queryKey: itemKeys.detail(id), queryFn: () => itemsApi.getItem(id), staleTime: 0 })

/** 옷 이름·메모 수정 (PATCH). 성공·실패 모두 끝나면 관련 캐시를 다시 받게 한다 */
export const useUpdateItem = () => useMutation({
  mutationKey: ['items', 'update'],
  mutationFn: ({ id, edit }: { id: string; edit: ClosetEdit }) => itemsApi.updateItem(id, edit),
  // 성공하면 상세 캐시의 이름·메모를 바로 새 값으로 바꾼다 (#237 리뷰 1번). 옷 크게 보기 창(useLiveItem)은 이 캐시를 읽어서,
  // 바꾸지 않으면 다시 열린 창에 다시 받기가 끝날 때까지(실패하면 계속) 예전 이름·메모가 보였다
  onSuccess: (_, { id, edit }) => {
    queryClient.setQueryData<ClosetDetail>(itemKeys.detail(id), (old) => old && {
      ...old,
      ...(edit.name !== undefined ? { name: edit.name } : {}),
      ...(edit.memo !== undefined ? { memo: edit.memo } : {}),
    })
  },
  onSettled: () => { void invalidateItems() },
})

/** 추천 제외 켜고 끄기 (PATCH의 recommend_yn). 바꾸는 중인 옷을 usePendingExcludes로 알 수 있게 따로 이름(mutationKey)을 둔다 */
export const useSetExcluded = () => useMutation({
  mutationKey: ['items', 'exclude'],
  mutationFn: ({ id, excluded }: { id: string; excluded: boolean }) => itemsApi.updateItem(id, { excluded }),
  onSettled: () => { void invalidateItems() },
})

/** 캐시에 든 그 옷의 isShared를 바로 바꾼다. 옷장 키(['items', …])의 세 모양을 모두 고친다:
 *  목록 { totalCount, items }, 종류별 목록 [종류, 옷[]][], 상세(ClosetDetail) */
function patchShared(id: string, shared: boolean) {
  const fix = <T extends { id: string; isShared?: boolean | null }>(it: T): T => (it.id === id ? { ...it, isShared: shared } : it)
  queryClient.setQueriesData({ queryKey: itemKeys.all }, (old: unknown) => {
    if (!old || typeof old !== 'object') return old
    if (Array.isArray(old)) return (old as [string, ClosetListItem[]][]).map(([c, list]) => [c, list.map(fix)])
    const o = old as { items?: ClosetListItem[]; id?: string }
    if (Array.isArray(o.items)) return { ...o, items: o.items.map(fix) }
    return o.id === id ? { ...o, isShared: shared } : old
  })
}

/** 친구에게 공개·비공개 바꾸기 (PATCH의 shareYn, 12/4 BE #229). 공개 설정 칸(ShareGrid)과 옷 크게 보기 창이 부른다.
 *  성공하면 캐시의 그 옷 값을 바로 바꾼다(다시 받기를 기다리면 잠깐 예전 값이 보였다, #231 리뷰 3번).
 *  옷장 다시 받기(invalidateItems)는 부르는 쪽이 한다: 여러 벌을 바꿀 때 한 벌마다 다시 받지 않고 다 보낸 뒤 한 번만 받으려고.
 *  실패 알림도 부르는 쪽이 한다. 진행 중인 코디 부탁의 후보 옷이면 409(SHARE_LOCKED)로 실패한다 */
export const useSetShared = () => useMutation({
  mutationKey: ['items', 'share'],
  mutationFn: ({ id, shared }: { id: string; shared: boolean }) => itemsApi.updateItem(id, { shared }),
  // 보내기 전에 진행 중인 옷장 목록 다시 받기를 멈춘다: 창을 열며 시작된 다시 받기가 [모두 선택] 도중에 도착하면
  // 이미 바꾼 칸이 잠깐 예전 값으로 돌아갈 수 있어서 (#231 재리뷰 4번). 멈춘 다시 받기는 끝난 뒤 부르는 쪽의 무효화가 다시 한다.
  // 목록(lists)과 종류별 목록(byCategory)만 멈춘다. 옷 상세(detail)는 빼야 한다: 상세는 fetchItem(fetchQuery)이 받아서,
  // 받는 중에 멈추면 CancelledError를 던져 옷 크게 보기가 오류로 닫힌다 (#231 재리뷰 2 1번. [모두 선택] 도중 옷장에서 옷을 누르는 경우)
  onMutate: async () => {
    await Promise.all([
      queryClient.cancelQueries({ queryKey: itemKeys.lists }),
      queryClient.cancelQueries({ queryKey: itemKeys.byCategory }),
    ])
  },
  onSuccess: (_d, v) => patchShared(v.id, v.shared),
})

/** 지금 추천 제외를 바꾸는 중인 옷 id들. 옷장의 '다시 추천받기'와 상세 창 버튼이 같은 옷에 두 번 보내지 않게 막는 데 쓴다.
 *  어느 화면에서 보냈든 캐시 전체의 진행 중인 요청을 보므로, 탭을 옮겼다 와도 맞다 */
export const usePendingExcludes = () => new Set(useMutationState({
  filters: { mutationKey: ['items', 'exclude'], status: 'pending' },
  select: (m) => (m.state.variables as { id: string } | undefined)?.id ?? '',
}))

/** 옷 한 벌 삭제 (DELETE) */
export const useDeleteItem = () => useMutation({
  mutationKey: ['items', 'delete'],
  mutationFn: (id: string) => itemsApi.deleteItem(id),
  onSettled: () => { void invalidateItems() },
})
