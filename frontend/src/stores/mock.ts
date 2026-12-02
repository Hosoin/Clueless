// 아직 백엔드 API가 없는 데이터의 임시 저장소 (Zustand). 처음 값은 data/seed.ts의 가짜 데이터다.
// - 들어 있는 것: 홈 코디 줄에 쓰는 옷(items)과 추천 코디(outfits), 저장한 코디·입은 기록·입을 계획(saved·history·plans, 홈·코디 올리기용),
//   커뮤니티 글·좋아요·팔로우·저장한 글
// - 옷장·캘린더·저장한 코디 화면은 서버 데이터(TanStack Query, src/queries/)를 쓰고 이 값을 쓰지 않는다
// - API가 생기면 그 데이터를 TanStack Query로 옮기고 여기서 지운다 (docs/STATE_MANAGEMENT.md)
// - 값을 바꿀 때는 늘 새 배열·새 객체를 만든다(불변 업데이트). 같은 객체를 고치면 Zustand가 바뀐 줄 몰라 화면이 다시 그려지지 않는다
// - 메모리에만 있어서 새로고침하면 처음 값으로 돌아온다
import { create } from 'zustand'
import { devtools } from 'zustand/middleware'
import { CMTS, MY_CMTS, seedHistory, seedItems, seedOutfits, seedPosts, seedSaved } from '../data/seed'
import type { Comment, Hist, Item, Look, Outfit, Plan, Post, Saved } from '../data/types'
import { todayDateKey } from '../data/dates'

/** 예시 댓글 한 줄([작성자, 내용, 언제, 좋아요, 답글])을 Comment로 바꾼다 */
const toCmt = (x: (typeof CMTS)[number]): Comment => ({ u: x[0], t: x[1], ago: x[2], likes: x[3] || 0, liked: false, replies: (x[4] || []).map((r) => ({ u: r[0], t: r[1], ago: r[2], likes: r[3] || 0, liked: false, replies: [] })) })
/** 글을 만들 때 댓글 목록을 채운다 (내 글은 MY_CMTS, 남의 글은 CMTS 예시 댓글).
 *  가짜 데이터(seed.ts)의 글에만 쓴다. 새로 올린 글은 WriteSheet.tsx에서 빈 댓글 목록으로 만든다 (코드 리뷰 11/27 7번).
 *  cmList가 이미 있으면 그대로 둔다 */
const withComments = (p: Post): Post => (p.cmList ? p : { ...p, cmList: (p.mine ? MY_CMTS : CMTS).map(toCmt) })

/** 옷마다 마지막으로 입은 날(lastWorn)을 입은 기록에서 다시 계산한다. ids를 주면 그 옷만 */
function recalcWorn(items: Item[], history: Hist[], ids?: number[]): Item[] {
  return items.map((it) => {
    if (ids && !ids.includes(it.id)) return it
    const lastWorn = history.filter((h) => h.ids.includes(it.id)).map((h) => h.date).sort().at(-1) ?? null
    return lastWorn === it.lastWorn ? it : { ...it, lastWorn }
  })
}
/** 예시: 모레 입을 코디 */
const newPlans = (): Plan[] => {
  const d = new Date(); d.setDate(d.getDate() + 2)
  return [{ date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, ids: [2, 7, 10] }]
}

type MockData = {
  /** 홈 코디 줄의 옷 (가짜 옷장) */
  items: Item[]
  /** 추천 코디 목록 (홈에서 차례로 보여 줌) */
  outfits: Outfit[]
  /** 저장한 코디 (홈 트렌드 코디의 '저장하기') */
  saved: Saved[]
  /** 입은 기록 (홈의 '이 코디로 입을래요', 코디 올리기) */
  history: Hist[]
  /** 입을 계획 */
  plans: Plan[]
  /** 커뮤니티 글 */
  posts: Post[]
  /** 좋아요를 누른 글 id, 저장한 글 id, 팔로우하는 사람 아이디 */
  liked: Set<number>
  savedPosts: Set<number>
  followingSet: Set<string>
  /** 새로 만드는 저장한 코디·글의 id (예시 데이터의 id와 겹치지 않게 큰 수에서 시작) */
  sid: number
  pid: number
}

/** 처음 상태. 앱을 켤 때와 로그아웃할 때 같은 값으로 시작하려고 함수로 둔다 */
function initial(): MockData {
  const history = seedHistory()
  return {
    items: recalcWorn(seedItems(), history), outfits: seedOutfits(), saved: seedSaved(), history, plans: newPlans(),
    posts: seedPosts().map(withComments),
    liked: new Set(), savedPosts: new Set([4]), followingSet: new Set(['mina.closet', 'hyun.wear']),
    sid: 9, pid: 200,
  }
}

/** 코디를 비교하려고 만드는 글자 (줄 순서대로 옷 id, 빈 칸은 0) */
const lookKey = (o: Look) => [o.top, o.mid, o.jacket, o.outer, o.bottom].map((x) => x || 0).join('-')
/** 이미 저장한 코디인지. '저장했어요' 표시와 saveLook의 중복 확인이 같이 쓴다 */
export const isSavedLook = (saved: Saved[], look: Look) => saved.some((q) => lookKey(q) === lookKey(look))

/** 글 하나를 고친다 (없으면 그대로) */
const mapPost = (posts: Post[], id: number, fn: (p: Post) => Post) => posts.map((p) => (p.id === id ? fn(p) : p))
/** Set에서 v를 넣거나 뺀 새 Set */
const toggled = <T>(set: Set<T>, v: T) => { const next = new Set(set); if (next.has(v)) next.delete(v); else next.add(v); return next }

type MockActions = {
  /** 글 좋아요를 누르거나 푼다. 결과: 이제 눌렀으면 true */
  toggleLike: (id: number) => boolean
  toggleFollow: (user: string) => boolean
  toggleSavedPost: (id: number) => boolean
  createPost: (post: Omit<Post, 'id'>) => Post
  updatePost: (id: number, updates: Partial<Pick<Post, 'body' | 't' | 'scope' | 'ch'>>) => void
  deletePost: (id: number) => void
  /** 내 글의 쓴 사람 아이디를 바꾼다 (프로필에서 아이디를 바꿀 때) */
  renameMyPosts: (handle: string) => void
  /** 답글을 다는 댓글의 순서 (null이면 답글 끝) */
  setReplyTo: (postId: number, index: number | null) => void
  /** 댓글(replyIndex가 없으면) 또는 답글을 단다. 결과: 달았으면 true */
  addComment: (postId: number, replyIndex: number | undefined, comment: Comment) => boolean
  deleteComment: (postId: number, index: number, replyIndex?: number) => boolean
  /** 댓글 좋아요. 결과: 이제 눌렀으면 true */
  toggleCommentLike: (postId: number, index: number, replyIndex?: number) => boolean
  /** 옷 등록에서 확정한 옷을 홈 코디 줄에도 넣는다 (맨 앞) */
  addItems: (items: Item[]) => void
  setItemExcluded: (id: number, on: boolean) => void
  /** 메모는 비워도 되므로 공백뿐이면 지운다(null) */
  setItemMemo: (id: number, value: string) => void
  /** 이름은 비울 수 없어서 공백뿐이면 바꾸지 않고 false */
  setItemName: (id: number, value: string) => boolean
  /** 옷을 지운다: 추천 코디·저장한 코디·입은 기록·입을 계획에서도 함께 빠진다 (홈 선택 정리는 actions.ts deleteSeedItem) */
  removeItem: (id: number) => void
  /** 오늘 입은 기록을 이 옷들로 남긴다 (오늘 기록이 있으면 바꿈). 빠진 옷과 새 옷의 마지막 착용일을 다시 계산한다 */
  wearToday: (ids: number[]) => void
  /** 코디를 저장한다. 같은 코디가 이미 있으면 저장하지 않는다. 결과: 이미 있었으면 true */
  saveLook: (look: Look) => boolean
  reset: () => void
}

export const useMockStore = create<MockData & MockActions>()(devtools((set, get) => ({
  ...initial(),

  toggleLike: (id) => {
    const on = !get().liked.has(id)
    set((s) => ({ liked: toggled(s.liked, id), posts: mapPost(s.posts, id, (p) => ({ ...p, likes: Math.max(0, p.likes + (on ? 1 : -1)) })) }))
    return on
  },
  toggleFollow: (user) => { const on = !get().followingSet.has(user); set((s) => ({ followingSet: toggled(s.followingSet, user) })); return on },
  toggleSavedPost: (id) => { const on = !get().savedPosts.has(id); set((s) => ({ savedPosts: toggled(s.savedPosts, id) })); return on },
  createPost: (post) => {
    const created = { ...post, id: get().pid + 1 }
    set((s) => ({ pid: created.id, posts: [created, ...s.posts] }))
    return created
  },
  updatePost: (id, updates) => set((s) => ({ posts: mapPost(s.posts, id, (p) => ({ ...p, ...updates })) })),
  deletePost: (id) => set((s) => {
    const savedPosts = new Set(s.savedPosts); savedPosts.delete(id)
    return { posts: s.posts.filter((p) => p.id !== id), savedPosts }
  }),
  renameMyPosts: (handle) => set((s) => ({ posts: s.posts.map((p) => (p.mine ? { ...p, user: handle } : p)) })),
  setReplyTo: (postId, index) => set((s) => ({ posts: mapPost(s.posts, postId, (p) => ({ ...p, replyTo: index })) })),

  addComment: (postId, replyIndex, comment) => {
    const post = get().posts.find((p) => p.id === postId); if (!post) return false
    const list = post.cmList ?? []
    if (replyIndex !== undefined && !list[replyIndex]) return false
    const cmList = replyIndex === undefined ? [...list, comment]
      : list.map((c, i) => (i === replyIndex ? { ...c, replies: [...c.replies, comment] } : c))
    // cmts는 서버가 아는 전체 댓글 수라 cmList 길이로 다시 세지 않고 하나 더한다
    set((s) => ({ posts: mapPost(s.posts, postId, (p) => ({ ...p, cmList, replyTo: null, cmts: p.cmts + 1 })) }))
    return true
  },
  deleteComment: (postId, index, replyIndex) => {
    const post = get().posts.find((p) => p.id === postId), list = post?.cmList
    if (!post || !list?.[index]) return false
    if (replyIndex !== undefined && !list[index].replies[replyIndex]) return false
    set((s) => ({
      posts: mapPost(s.posts, postId, (p) => {
        if (replyIndex !== undefined) {
          return { ...p, cmts: Math.max(0, p.cmts - 1), cmList: list.map((c, i) => (i === index ? { ...c, replies: c.replies.filter((_, j) => j !== replyIndex) } : c)) }
        }
        // 댓글을 지우면 그 답글도 함께 사라진다. 답글을 달던 댓글의 순서도 맞춰 준다
        const replyTo = p.replyTo === index ? null : p.replyTo != null && p.replyTo > index ? p.replyTo - 1 : p.replyTo
        return { ...p, replyTo, cmts: Math.max(0, p.cmts - 1 - list[index].replies.length), cmList: list.filter((_, i) => i !== index) }
      }),
    }))
    return true
  },
  toggleCommentLike: (postId, index, replyIndex) => {
    const c = get().posts.find((p) => p.id === postId)?.cmList?.[index]
    const target = replyIndex === undefined ? c : c?.replies[replyIndex]
    if (!c || !target) return false
    const liked = !target.liked
    const flip = (x: Comment) => ({ ...x, liked, likes: Math.max(0, x.likes + (liked ? 1 : -1)) })
    const next = replyIndex === undefined ? flip(c) : { ...c, replies: c.replies.map((r, j) => (j === replyIndex ? flip(r) : r)) }
    set((s) => ({ posts: mapPost(s.posts, postId, (p) => ({ ...p, cmList: (p.cmList ?? []).map((x, i) => (i === index ? next : x)) })) }))
    return liked
  },

  addItems: (items) => set((s) => ({ items: [...items, ...s.items] })),
  setItemExcluded: (id, on) => set((s) => ({ items: s.items.map((it) => (it.id === id ? { ...it, ex: on } : it)) })),
  setItemMemo: (id, value) => set((s) => ({ items: s.items.map((it) => (it.id === id ? { ...it, memo: value.trim() || null } : it)) })),
  setItemName: (id, value) => {
    const name = value.trim(); if (!name) return false
    set((s) => ({ items: s.items.map((it) => (it.id === id ? { ...it, name } : it)) }))
    return true
  },
  removeItem: (id) => {
    const s = get(), it = s.items.find((x) => x.id === id); if (!it) return
    const F = ['top', 'mid', 'jacket', 'outer', 'bottom'] as const
    /** 코디의 칸 중 이 옷이 든 칸을 비운 새 코디 */
    const without = <T extends Look>(o: T): T => {
      if (!F.some((f) => o[f] === id)) return o
      const next = { ...o }
      F.forEach((f) => { if (next[f] === id) next[f] = null })
      return next
    }
    // 상의·하의가 빠진 추천 코디는 없애고(하나는 남김), 겹옷만 빠지면 그 칸만 비운다
    let outfits = s.outfits.filter((o) => !(o.top === id || o.bottom === id))
    if (!outfits.length) outfits = s.outfits.slice(0, 1)
    outfits = outfits.map(without)
    set({
      items: s.items.filter((x) => x.id !== id),
      outfits,
      // 옷이 하나도 안 남은 저장한 코디·입은 기록·입을 계획은 지운다. 남겨 두면 캘린더·홈이 지운 옷을 찾다가 멈춘다
      saved: s.saved.map(without).filter((o) => F.some((f) => o[f])),
      history: s.history.map((h) => ({ ...h, ids: h.ids.filter((x) => x !== id) })).filter((h) => h.ids.length),
      plans: s.plans.map((p) => ({ ...p, ids: p.ids.filter((x) => x !== id) })).filter((p) => p.ids.length),
    })
    // 옷 등록(Upload.tsx)에서 찍거나 고른 사진은 blob: 주소다. 옷을 지우면 주소를 해제해 사진 메모리를 돌려준다 (코드 리뷰 11/27 10번).
    // 그 옷으로 올린 커뮤니티 글이 같은 주소를 쓰고 있으면 해제하지 않는다. 예시 옷의 사진(앱 안 이미지)은 blob이 아니라 해제할 것이 없다
    if (it.img?.startsWith('blob:') && !s.posts.some((p) => p.img === it.img)) URL.revokeObjectURL(it.img)
  },
  wearToday: (ids) => {
    const s = get(), today = todayDateKey()
    const records = s.history.filter((h) => h.date === today)
    const before = records.flatMap((h) => h.ids) // 덮어쓰기 전 오늘 입은 옷
    const keep = records.find((h) => h.visible !== false) ?? records[0]
    // 오늘 기록은 하루에 하나. 남길 하나만 두고, 옷이 없으면 그것도 지운다
    let history = s.history.filter((h) => h.date !== today || h === keep)
    if (ids.length) history = keep ? history.map((h) => (h === keep ? { ...h, ids: [...ids], visible: true } : h)) : [{ date: today, ids: [...ids], visible: true }, ...history]
    else history = history.filter((h) => h !== keep)
    // 새 코디에서 빠진 옷은 '마지막으로 입은 날'을 원래대로 돌려야 해서 전과 후의 옷을 모두 다시 계산한다
    set({ history, items: recalcWorn(s.items, history, [...new Set([...before, ...ids])]) })
  },
  saveLook: (look) => {
    const s = get()
    if (isSavedLook(s.saved, look)) return true
    const n = new Date()
    set({ sid: s.sid + 1, saved: [{ id: s.sid + 1, ...look, at: `${n.getMonth() + 1}월 ${n.getDate()}일` }, ...s.saved] })
    return false
  },
  reset: () => {
    // 옷 등록에서 넣은 옷의 사진 주소(blob:)를 해제한다
    get().items.forEach((it) => { if (it.img?.startsWith('blob:')) URL.revokeObjectURL(it.img) })
    set(initial())
  },
}), { name: 'mock', enabled: import.meta.env.DEV }))
