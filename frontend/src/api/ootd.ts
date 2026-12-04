// OOTD(오늘 코디) 요청: 글·좋아요·댓글 12개 (BE OOTD API 명세 12/3, closet-service, BE #180 → #201).
//  글
//  1. POST   /api/community/posts                 글 올리기 (multipart: caption·photo 둘 다 필수) → 201 { postId }
//  2. GET    /api/community/posts?cursor=          글 목록 (나와 지금 친구 글, 최신순 20개씩) → { posts, nextCursor }
//  3. GET    /api/community/posts/{postId}         글 상세
//  4. GET    /api/community/posts/{postId}/image   글 사진 (이미지 자체, 세션 쿠키 필요. <img src>로 쓴다)
//  5. PATCH  /api/community/posts/{postId}         글 고치기 (multipart: caption·photo 중 바꾼 것만) → 204
//  6. DELETE /api/community/posts/{postId}         글 삭제 (작성자만, 다시 지우면 404) → 204
//  좋아요
//  7. PUT    /api/community/posts/{postId}/like    좋아요 (이미 눌렀어도 204)
//  8. DELETE /api/community/posts/{postId}/like    좋아요 취소 (안 눌렀어도 204)
//  댓글
//  9. GET    /api/community/posts/{postId}/comments?cursor=   댓글 목록 (오래된 순 20개씩) → { comments, nextCursor }
// 10. POST   /api/community/posts/{postId}/comments           댓글 쓰기 { body } → 201 { commentId }
// 11. PATCH  /api/community/comments/{commentId}              댓글 고치기 { body } → 204 (댓글 쓴 사람만)
// 12. DELETE /api/community/comments/{commentId}              댓글 삭제 → 204 (댓글 쓴 사람 또는 글 쓴 사람)
// 공통 규칙
//  - 로그인 세션 쿠키가 필요하다(closetFetch가 붙인다). 쓰기는 CSRF 토큰을 붙이고, 403이면 /api/auth/me로 토큰을 새로 받아 한 번만 다시 보낸다
//    (403은 서버가 처리하기 전에 거절한 것이라 다시 보내도 두 번 생기지 않는다). 그 밖의 실패는 다시 보내지 않는다:
//    글·댓글 POST는 같은 요청을 다시 보내면 하나 더 생긴다(명세: idempotency key 없음)
//  - id는 JSON 문자열(bigint)이다. 숫자로 바꾸지 않는다. 경로에 넣기 전에 형식을 검사해 400을 미리 막는다
//  - 볼 수 없는 글(친구가 아님·지워짐)은 404로 온다. 실패 응답에는 본문이 없어서 상태 코드로만 나눈다
//  - 글자 수는 UTF-16 길이가 아니라 글자(코드 포인트) 수로 센다: 본문 500자, 댓글 100자. 공백만인 글은 400이라 보내기 전에 막는다
//  - 사진은 1장, 5 MiB(5,242,880바이트) 이하, 실제 이미지여야 한다(아니면 415). 용량이 넘으면 413
//  - 서버 응답은 이 파일 안에서 검사하고 모양이 다르면 502(잠시 후 다시)로 본다. 화면은 서버 필드 이름을 그대로 쓴다(친구 API와 같은 방식)
// 가짜 데이터 분기는 두지 않는다 (12/4 결정: 새로 연결하는 API는 서버만 쓴다)
import { ApiError } from './error'
import { CLOSET_URL, closetFetch } from './client'
import { fetchMe } from './auth'
import { eulreul, eun } from '../rules'

/** OOTD 글 하나. imageUrl은 <img src>에 바로 쓸 수 있게 closet-service 주소를 붙인 값이다. authorNickName은 닉네임이 없으면 null */
export type OotdPost = {
  postId: string; authorId: string; authorNickName: string | null; caption: string
  createdAt: string; updatedAt: string; imageUrl: string; likeCount: number; commentCount: number; likedByMe: boolean
}
/** 글 목록 한 페이지. nextCursor가 null이면 마지막 페이지 */
export type OotdPostPage = { posts: OotdPost[]; nextCursor: string | null }
/** 댓글 하나. canEdit·canDelete는 지금 보는 사람 기준 버튼 표시용(서버가 다시 검사한다) */
export type OotdComment = {
  commentId: string; authorId: string; authorNickName: string | null; body: string
  createdAt: string; updatedAt: string; canEdit: boolean; canDelete: boolean
}
/** 댓글 목록 한 페이지 */
export type OotdCommentPage = { comments: OotdComment[]; nextCursor: string | null }

/** 본문 최대 글자 수 (명세: 코드 포인트 500개) */
export const CAPTION_MAX = 500
/** 댓글 최대 글자 수 (명세: 코드 포인트 100개) */
export const COMMENT_MAX = 100
/** 사진 최대 용량 (명세: 5 MiB = 5,242,880바이트) */
export const PHOTO_MAX = 5 * 1024 * 1024

/** 읽기·글자 쓰기 시간 제한 (친구·캘린더와 같은 10초) */
const TIMEOUT_MS = 10_000
/** 사진을 올리는 요청(글 올리기·사진 바꾸기) 시간 제한. 사진이 커서 넉넉히 */
const UPLOAD_TIMEOUT_MS = 30_000

/** 상태 코드별 기본 안내 문구. 5xx는 errorText가 '잠시 후 다시'로 바꿔 보여 준다 */
const ERRORS: Record<number, [string, string]> = {
  400: ['INVALID_REQUEST', '보낼 수 없는 내용이 있어요. 글자와 사진을 확인해 주세요'],
  401: ['UNAUTHORIZED', '로그인하면 볼 수 있어요'],
  403: ['FORBIDDEN', '요청을 보내지 못했어요. 새로고침한 뒤 다시 해 주세요'],
  404: ['NOT_FOUND', '글을 찾을 수 없어요. 지워졌거나 친구 글이 아니에요'],
  413: ['TOO_LARGE', '사진은 5MB까지 올릴 수 있어요'],
  415: ['UNSUPPORTED_TYPE', '사진 파일만 올릴 수 있어요'],
  503: ['DB_UNAVAILABLE', '잠시 후 다시 시도해 주세요'],
}
const ootdError = (status: number, message?: string) => {
  const [code, text] = ERRORS[status] ?? [`HTTP_${status}`, '요청을 처리하지 못했어요']
  return new ApiError(status, code, message ?? text)
}
const badResponse = () => new ApiError(502, 'BAD_RESPONSE', '글을 불러오지 못했어요. 잠시 후 다시 시도해 주세요')

const isText = (v: unknown): v is string => typeof v === 'string' && v !== ''
const textOrNull = (v: unknown) => (isText(v) ? v : null)
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0

/** 경로에 넣는 id: 앞자리 0 없는 양의 10진수 (Java long 범위). 아니면 서버가 400이라 보내지 않고 404로 본다(없는 글) */
const isId = (v: string) => /^[1-9]\d{0,18}$/.test(v) && (v.length < 19 || v <= '9223372036854775807')
const checkId = (v: string) => { if (!isId(v)) throw ootdError(404) }
/** 글자(코드 포인트) 수. 이모지 하나를 2로 세지 않으려고 문자열 길이 대신 쓴다 */
export const charCount = (v: string) => [...v].length
/** 공백만 있는지 (서버는 공백만인 본문·댓글을 400으로 거절한다) */
const blank = (v: string) => v.trim() === ''
/** 본문·댓글 글자 검사. 공백만·너무 김이면 보내지 않고 400 문구로 알린다 */
function checkText(v: string, max: number, what: string) {
  if (blank(v)) throw ootdError(400, `${what}${eulreul(what)} 적어 주세요`)
  if (charCount(v) > max) throw ootdError(400, `${what}${eun(what)} ${max}자까지 쓸 수 있어요`)
}
/** 사진 검사: 5MB가 넘으면 보내지 않는다(서버는 413) */
function checkPhoto(photo: File) {
  if (photo.size === 0) throw ootdError(400, '사진을 다시 골라 주세요')
  if (photo.size > PHOTO_MAX) throw ootdError(413)
}
/** 사진 상대 경로를 <img src>에 쓸 주소로 (calendar.ts의 previewSrc와 같은 방식). 같은 출처면 그대로 써도 세션 쿠키가 간다.
 *  서버의 사진 주소는 글마다 늘 같아서(/posts/{id}/image), 사진을 바꿔도 주소가 같으면 React·브라우저가 예전 사진을 그대로 둔다.
 *  그래서 글을 고친 시각(updatedAt)을 ?v=로 붙여 바뀌면 새로 받게 한다. 서버는 이 쿼리를 보지 않는다 (#227 리뷰 1번) */
const imageSrc = (v: string, version: string) => {
  const url = /^https?:\/\//.test(v) ? v : `${CLOSET_URL}${v}`
  return `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(version)}`
}

/** 응답 본문을 JSON 객체로 읽는다 */
async function readObject(res: Response): Promise<Record<string, unknown>> {
  let raw: unknown
  try { raw = await res.json() } catch { raw = null }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badResponse()
  return raw as Record<string, unknown>
}
async function get(path: string, notFound?: string): Promise<Response> {
  const res = await closetFetch(path, { timeoutMs: TIMEOUT_MS })
  if (!res.ok) throw ootdError(res.status, res.status === 404 ? notFound : undefined)
  return res
}
/** 쓰기 요청. body는 JSON(객체) 또는 FormData를 만드는 함수다.
 *  FormData는 한 번 보내면 다시 쓰지 않고 새로 만든다(items.ts 사진 분석과 같은 이유). 403이면 /me로 토큰을 새로 받아 한 번만 다시 보낸다 */
async function write(path: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: Record<string, unknown> | (() => FormData), timeoutMs = TIMEOUT_MS): Promise<Response> {
  const send = () => closetFetch(path, {
    method, timeoutMs,
    ...(body === undefined ? {} : { body: typeof body === 'function' ? body() : JSON.stringify(body) }),
  })
  let res = await send()
  if (res.status === 403) {
    if (!(await fetchMe())) throw ootdError(401)
    res = await send()
  }
  return res
}
async function expect204(res: Promise<Response>, notFound?: string): Promise<void> {
  const r = await res
  if (r.status !== 204) throw ootdError(r.status, r.status === 404 ? notFound : undefined)
}
const cursorQuery = (cursor?: string | null) => (cursor ? `?cursor=${encodeURIComponent(cursor)}` : '')

/** 글 하나를 검사해 OotdPost로. 꼭 있어야 할 값이 없거나 모양이 다르면 502 */
function toPost(x: unknown): OotdPost {
  const r = (x ?? {}) as Record<string, unknown>
  if (!isText(r.postId) || !isText(r.authorId) || typeof r.caption !== 'string' || !isText(r.createdAt) || !isText(r.updatedAt)
    || !isText(r.imageUrl) || !isCount(r.likeCount) || !isCount(r.commentCount) || typeof r.likedByMe !== 'boolean') throw badResponse()
  return {
    postId: r.postId, authorId: r.authorId, authorNickName: textOrNull(r.authorNickName), caption: r.caption,
    createdAt: r.createdAt, updatedAt: r.updatedAt, imageUrl: imageSrc(r.imageUrl, r.updatedAt),
    likeCount: r.likeCount, commentCount: r.commentCount, likedByMe: r.likedByMe,
  }
}
/** 댓글 하나를 검사해 OotdComment로 */
function toComment(x: unknown): OotdComment {
  const r = (x ?? {}) as Record<string, unknown>
  if (!isText(r.commentId) || !isText(r.authorId) || typeof r.body !== 'string' || !isText(r.createdAt) || !isText(r.updatedAt)
    || typeof r.canEdit !== 'boolean' || typeof r.canDelete !== 'boolean') throw badResponse()
  return {
    commentId: r.commentId, authorId: r.authorId, authorNickName: textOrNull(r.authorNickName), body: r.body,
    createdAt: r.createdAt, updatedAt: r.updatedAt, canEdit: r.canEdit, canDelete: r.canDelete,
  }
}
const nextCursorOf = (v: unknown) => (v === null || v === undefined ? null : isText(v) ? v : (() => { throw badResponse() })())

// ---- 글 ----

/** 1. 글 올리기. 본문과 사진 모두 필수. 새 글 id를 돌려준다 */
export async function createPost(caption: string, photo: File): Promise<string> {
  checkText(caption, CAPTION_MAX, '설명')
  checkPhoto(photo)
  const form = () => { const f = new FormData(); f.append('caption', caption); f.append('photo', photo, photo.name || 'photo'); return f }
  const res = await write('/api/community/posts', 'POST', form, UPLOAD_TIMEOUT_MS)
  if (res.status !== 201) throw ootdError(res.status)
  const raw = await readObject(res)
  if (!isText(raw.postId)) throw badResponse()
  return raw.postId
}

/** 2. 글 목록 한 페이지 (나와 지금 친구의 글, 최신순 20개). cursor는 앞 페이지의 nextCursor를 그대로 넘긴다 */
export async function getPosts(cursor?: string | null): Promise<OotdPostPage> {
  const raw = await readObject(await get(`/api/community/posts${cursorQuery(cursor)}`))
  if (!Array.isArray(raw.posts)) throw badResponse()
  return { posts: raw.posts.map(toPost), nextCursor: nextCursorOf(raw.nextCursor) }
}

/** 3. 글 상세. 볼 수 없는 글(지워짐·친구 아님)은 404 */
export async function getPost(postId: string): Promise<OotdPost> {
  checkId(postId)
  return toPost(await readObject(await get(`/api/community/posts/${postId}`)))
}

/** 5. 글 고치기. 바꾼 것만 보낸다(둘 다 없으면 보내지 않음). 사진을 빼는 기능은 없다 */
export async function updatePost(postId: string, patch: { caption?: string; photo?: File }): Promise<void> {
  checkId(postId)
  if (patch.caption === undefined && !patch.photo) return
  if (patch.caption !== undefined) checkText(patch.caption, CAPTION_MAX, '설명')
  if (patch.photo) checkPhoto(patch.photo)
  const form = () => {
    const f = new FormData()
    if (patch.caption !== undefined) f.append('caption', patch.caption)
    if (patch.photo) f.append('photo', patch.photo, patch.photo.name || 'photo')
    return f
  }
  await expect204(write(`/api/community/posts/${postId}`, 'PATCH', form, patch.photo ? UPLOAD_TIMEOUT_MS : TIMEOUT_MS))
}

/** 6. 글 삭제 (내 글만). 이미 지운 글이면 404 */
export async function deletePost(postId: string): Promise<void> {
  checkId(postId)
  await expect204(write(`/api/community/posts/${postId}`, 'DELETE'), '이미 지운 글이에요')
}

// ---- 좋아요 ----

/** 7·8. 좋아요 누르기(on=true)·취소(on=false). 여러 번 보내도 결과가 같다(204). 바뀐 수는 돌려주지 않아 상세를 다시 받는다 */
export async function setLike(postId: string, on: boolean): Promise<void> {
  checkId(postId)
  await expect204(write(`/api/community/posts/${postId}/like`, on ? 'PUT' : 'DELETE'))
}

// ---- 댓글 ----

/** 9. 댓글 목록 한 페이지 (오래된 순 20개). 글을 볼 수 없으면 404 */
export async function getComments(postId: string, cursor?: string | null): Promise<OotdCommentPage> {
  checkId(postId)
  const raw = await readObject(await get(`/api/community/posts/${postId}/comments${cursorQuery(cursor)}`))
  if (!Array.isArray(raw.comments)) throw badResponse()
  return { comments: raw.comments.map(toComment), nextCursor: nextCursorOf(raw.nextCursor) }
}

/** 10. 댓글 쓰기 (100자, 공백만 안 됨). 새 댓글 id를 돌려준다. 응답이 끊겨도 다시 보내지 않는다(하나 더 생길 수 있음) */
export async function addComment(postId: string, body: string): Promise<string> {
  checkId(postId)
  checkText(body, COMMENT_MAX, '댓글')
  const res = await write(`/api/community/posts/${postId}/comments`, 'POST', { body })
  if (res.status !== 201) throw ootdError(res.status)
  const raw = await readObject(res)
  if (!isText(raw.commentId)) throw badResponse()
  return raw.commentId
}

/** 11. 댓글 고치기 (내 댓글만). 내용을 통째로 바꾼다 */
export async function editComment(commentId: string, body: string): Promise<void> {
  checkId(commentId)
  checkText(body, COMMENT_MAX, '댓글')
  await expect204(write(`/api/community/comments/${commentId}`, 'PATCH', { body }), '댓글을 찾을 수 없어요')
}

/** 12. 댓글 삭제 (내 댓글, 또는 내 글에 달린 댓글). 이미 지운 댓글이면 404 */
export async function deleteComment(commentId: string): Promise<void> {
  checkId(commentId)
  await expect204(write(`/api/community/comments/${commentId}`, 'DELETE'), '이미 지운 댓글이에요')
}
