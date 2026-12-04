// 코디 부탁 요청 12개 (BE '코디 부탁 API 명세서 — 프론트 연동' 12/4, closet-service, BE #219, 정책 이슈 #181).
//  부탁 관리
//  1. POST   /api/community/outfit-requests                      부탁 만들기 → 201 { requestId }
//  2. PATCH  /api/community/outfit-requests/{requestId}          부탁 고치기 (바꿀 칸만) → 204
//  3. DELETE /api/community/outfit-requests/{requestId}          부탁 취소 (기록은 남는 취소) → 204
//  부탁 보기
//  4. GET    /api/community/outfit-requests?box=sent|received    보낸·받은 부탁 목록 (페이지 없음, 최근 순) → { requests }
//  5. GET    /api/community/outfit-requests/{requestId}          부탁 상세 (후보 옷 items, 도착한 조합 proposals)
//  6. GET    /api/community/outfit-requests/{requestId}/items/{requestItemId}/image   후보 옷 사진 (<img src>로 쓴다)
//  조합(제안)·채택
//  7. PUT    /api/community/outfit-requests/{requestId}/proposals/{proposalId}   내 조합 보내기·고치기 { requestItemIds, comment? } → 204
//  8. PUT    /api/community/outfit-requests/{requestId}/selection                조합 채택(바꾸기) { proposalId } → 204
//  조합 댓글 ('한마디')
//  9. GET    /api/community/proposals/{proposalId}/comments?cursor=   댓글 목록 (오래된 순 20개씩)
// 10. POST   /api/community/proposals/{proposalId}/comments           댓글 쓰기 { body } → 201 { commentId }
// 11. PATCH  /api/community/comments/{commentId}                      댓글 고치기 (OOTD 댓글과 같은 주소) → 204
// 12. DELETE /api/community/comments/{commentId}                      댓글 삭제 (같은 주소) → 204
// 공통 규칙
//  - 로그인 세션 쿠키 필요. 쓰기는 CSRF 토큰을 붙이고, 403이면 /api/auth/me로 토큰을 새로 받아 한 번만 다시 보낸다
//  - id는 모두 문자열이다. requestItemId(부탁 안의 후보 칸 id)와 closetItemId(옷장 옷 id)는 다른 값이라 섞어 쓰지 않는다:
//    만들기·고치기는 closetItemIds, 조합 보내기는 requestItemIds를 보낸다
//  - 마감: 입을 날(targetDate, 한국 날짜) 다음 날 0시. 서버가 closed·deadlineAt을 준다. 마감 뒤에는 읽기만 되고 쓰기는 409
//  - 409는 '마감됐거나 그사이 상태가 바뀜'이라 상세를 다시 받는다(queries 쪽). 404는 없음·취소·볼 수 없음을 구분하지 않는다
//  - 글자 수는 코드 포인트 기준: 제목 100, 메모 200, 댓글·한마디 100. 제목·상황·댓글은 공백만이면 400이라 보내기 전에 막는다
//  - 같은 요청을 다시 보내면 하나 더 생기는 것(만들기, 댓글 쓰기)은 자동으로 다시 보내지 않는다
//  - 후보 옷은 서버에서 '친구에게 공개(shareYn='Y')'인 옷만 된다. 공개 설정은 BE #229(PATCH /api/closet/items/{id} { shareYn })로 바꾸고(#231),
//    부탁 쓰기·고치기는 공개한 옷만 후보로 보여 준다. 그래도 공개하지 않은 옷이 섞이면(예전 서버 등) 서버가 404를 준다
// 가짜 데이터 분기는 두지 않는다 (12/4 결정)
import { ApiError } from './error'
import { CLOSET_URL, closetFetch } from './client'
import { fetchMe } from './auth'
import { charCount } from './ootd'
import { eulreul, eun } from '../rules'
import type { OotdComment, OotdCommentPage } from './ootd'

/** 목록·상세에 공통으로 오는 부탁 요약. targetDate·deadlineAt은 예전 부탁이면 null(그때는 closed=true) */
export type RequestSummary = {
  requestId: string; requesterId: string; requesterNickName: string | null
  title: string; targetDate: string | null; occasion: string | null; note: string | null
  createdAt: string; updatedAt: string; deadlineAt: string | null; closed: boolean
  /** 지금 볼 수 있는 '보낸' 조합 수 (초대 인원 수가 아님) */
  proposalCount: number
  /** 채택된 조합 id (없거나 숨겨졌으면 null) */
  selectedProposalId: string | null
  /** 내 제안 칸 id. 목록에서는 아직 안 보냈을 때만, 상세에서는 보냈어도 온다. 받은 사람이 아니면 null */
  proposalId: string | null
}
/** 후보 옷 한 칸. imageUrl은 <img src>에 바로 쓸 주소(없으면 null). category는 옷장 종류 글자 그대로(상의·하의 등) */
export type RequestItem = { requestItemId: string; closetItemId: string; position: number; name: string | null; category: string; imageUrl: string | null }
/** 도착한 조합 하나 (보낸 것만 온다). requestItemIds는 고른 순서 */
export type RequestProposal = { proposalId: string; recipientId: string; recipientNickName: string | null; submittedAt: string; selectedAt: string | null; requestItemIds: string[] }
/** 부탁 상세 */
export type RequestDetail = RequestSummary & { items: RequestItem[]; proposals: RequestProposal[] }
/** 받은 부탁(received)·보낸 부탁(sent) */
export type RequestBox = 'sent' | 'received'
/** 부탁 만들기 입력 */
export type NewRequest = { title: string; targetDate: string; occasion?: string; note?: string; recipientIds: string[]; closetItemIds: string[] }
/** 부탁 고치기 입력: 바꿀 칸만. occasion·note에 null을 주면 지운다. 받는 친구는 바꿀 수 없다 */
export type RequestPatch = { title?: string; targetDate?: string; occasion?: string | null; note?: string | null; closetItemIds?: string[] }

/** 제목·메모·댓글 최대 글자 수 (명세: 코드 포인트) */
export const TITLE_MAX = 100
export const NOTE_MAX = 200
export const REQUEST_COMMENT_MAX = 100

const TIMEOUT_MS = 10_000
const ERRORS: Record<number, [string, string]> = {
  400: ['INVALID_REQUEST', '보낼 수 없는 내용이 있어요. 입력한 내용을 확인해 주세요'],
  401: ['UNAUTHORIZED', '로그인하면 볼 수 있어요'],
  403: ['FORBIDDEN', '요청을 보내지 못했어요. 새로고침한 뒤 다시 해 주세요'],
  404: ['NOT_FOUND', '부탁을 찾을 수 없어요. 취소됐거나 볼 수 없는 부탁이에요'],
  409: ['CONFLICT', '마감됐거나 그사이 바뀐 부탁이에요. 다시 불러왔어요'],
  413: ['TOO_LARGE', '보낼 내용이 너무 많아요'],
  503: ['DB_UNAVAILABLE', '잠시 후 다시 시도해 주세요'],
}
const requestError = (status: number, message?: string) => {
  const [code, text] = ERRORS[status] ?? [`HTTP_${status}`, '요청을 처리하지 못했어요']
  return new ApiError(status, code, message ?? text)
}
const badResponse = () => new ApiError(502, 'BAD_RESPONSE', '코디 부탁을 불러오지 못했어요. 잠시 후 다시 시도해 주세요')

const isText = (v: unknown): v is string => typeof v === 'string' && v !== ''
const textOrNull = (v: unknown) => (typeof v === 'string' ? v : null)
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0
/** 경로·본문 id 형식: 앞자리 0 없는 양의 10진수 (Java long 범위) */
const isId = (v: string) => /^[1-9]\d{0,18}$/.test(v) && (v.length < 19 || v <= '9223372036854775807')
const checkId = (v: string) => { if (!isId(v)) throw requestError(404) }
/** id 목록 검사: 하나 이상, 형식, 겹침 없음 (서버는 어기면 400) */
function checkIds(list: string[], what: string) {
  if (!list.length) throw requestError(400, `${what}${eulreul(what)} 하나 이상 골라 주세요`)
  if (!list.every(isId) || new Set(list).size !== list.length) throw requestError(400)
}
function checkText(v: string, max: number, what: string, allowBlank = false) {
  if (!allowBlank && v.trim() === '') throw requestError(400, `${what}${eulreul(what)} 적어 주세요`)
  if (charCount(v) > max) throw requestError(400, `${what}${eun(what)} ${max}자까지 쓸 수 있어요`)
}
/** YYYY-MM-DD이고 한국 날짜로 오늘 이후인지 (서버는 과거 날짜를 400) */
const KST_TODAY = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
function checkDate(v: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(new Date(`${v}T00:00:00Z`).getTime())) throw requestError(400, '입을 날을 골라 주세요')
  if (v < KST_TODAY()) throw requestError(400, '지난 날짜는 고를 수 없어요')
}
const imageSrc = (v: unknown) => (!isText(v) ? null : /^https?:\/\//.test(v) ? v : `${CLOSET_URL}${v}`)

async function readObject(res: Response): Promise<Record<string, unknown>> {
  let raw: unknown
  try { raw = await res.json() } catch { raw = null }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badResponse()
  return raw as Record<string, unknown>
}
async function get(path: string): Promise<Response> {
  const res = await closetFetch(path, { timeoutMs: TIMEOUT_MS })
  if (!res.ok) throw requestError(res.status)
  return res
}
/** 쓰기 요청(JSON). 403이면 /me로 토큰을 새로 받아 한 번만 다시 보낸다 */
async function write(path: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: Record<string, unknown>): Promise<Response> {
  const send = () => closetFetch(path, { method, timeoutMs: TIMEOUT_MS, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  let res = await send()
  if (res.status === 403) {
    if (!(await fetchMe())) throw requestError(401)
    res = await send()
  }
  return res
}
async function expect204(res: Promise<Response>, messages: Partial<Record<number, string>> = {}): Promise<void> {
  const r = await res
  if (r.status !== 204) throw requestError(r.status, messages[r.status])
}

/** 응답의 부탁 요약 검사 */
function toSummary(x: unknown): RequestSummary {
  const r = (x ?? {}) as Record<string, unknown>
  if (!isText(r.requestId) || !isText(r.requesterId) || typeof r.title !== 'string' || !isText(r.createdAt) || !isText(r.updatedAt)
    || typeof r.closed !== 'boolean' || !isCount(r.proposalCount)) throw badResponse()
  return {
    requestId: r.requestId, requesterId: r.requesterId, requesterNickName: textOrNull(r.requesterNickName),
    title: r.title, targetDate: textOrNull(r.targetDate), occasion: textOrNull(r.occasion), note: textOrNull(r.note),
    createdAt: r.createdAt, updatedAt: r.updatedAt, deadlineAt: textOrNull(r.deadlineAt), closed: r.closed,
    proposalCount: r.proposalCount, selectedProposalId: textOrNull(r.selectedProposalId), proposalId: textOrNull(r.proposalId),
  }
}
function toItem(x: unknown): RequestItem {
  const r = (x ?? {}) as Record<string, unknown>
  if (!isText(r.requestItemId) || !isText(r.closetItemId) || !isCount(r.position) || typeof r.category !== 'string') throw badResponse()
  return { requestItemId: r.requestItemId, closetItemId: r.closetItemId, position: r.position, name: textOrNull(r.name), category: r.category, imageUrl: imageSrc(r.imageUrl) }
}
function toProposal(x: unknown): RequestProposal {
  const r = (x ?? {}) as Record<string, unknown>
  if (!isText(r.proposalId) || !isText(r.recipientId) || !isText(r.submittedAt) || !Array.isArray(r.requestItemIds) || !r.requestItemIds.every(isText)) throw badResponse()
  return { proposalId: r.proposalId, recipientId: r.recipientId, recipientNickName: textOrNull(r.recipientNickName), submittedAt: r.submittedAt, selectedAt: textOrNull(r.selectedAt), requestItemIds: r.requestItemIds as string[] }
}
function toComment(x: unknown): OotdComment {
  const r = (x ?? {}) as Record<string, unknown>
  if (!isText(r.commentId) || !isText(r.authorId) || typeof r.body !== 'string' || !isText(r.createdAt) || !isText(r.updatedAt)
    || typeof r.canEdit !== 'boolean' || typeof r.canDelete !== 'boolean') throw badResponse()
  return { commentId: r.commentId, authorId: r.authorId, authorNickName: textOrNull(r.authorNickName), body: r.body, createdAt: r.createdAt, updatedAt: r.updatedAt, canEdit: r.canEdit, canDelete: r.canDelete }
}

// ---- 부탁 관리 ----

/** 1. 부탁 만들기. 새 부탁 id를 돌려준다.
 *  404는 친구가 아니거나 후보 옷이 조건(내 옷·확정·친구에게 공개)에 맞지 않을 때다. 원인을 가리지 않으므로 둘 다 안내한다 */
export async function createRequest(input: NewRequest): Promise<string> {
  checkText(input.title, TITLE_MAX, '제목')
  checkDate(input.targetDate)
  if (input.occasion !== undefined) checkText(input.occasion, 65536, '상황')
  if (input.note !== undefined) checkText(input.note, NOTE_MAX, '메모', true)
  checkIds(input.recipientIds, '부탁할 친구')
  checkIds(input.closetItemIds, '후보 옷')
  const body: Record<string, unknown> = { title: input.title, targetDate: input.targetDate, recipientIds: input.recipientIds, closetItemIds: input.closetItemIds }
  if (input.occasion !== undefined) body.occasion = input.occasion
  if (input.note !== undefined) body.note = input.note
  const res = await write('/api/community/outfit-requests', 'POST', body)
  // 404 원인이 여럿이라(받는 사람이 지금 친구가 아님, 후보 옷이 없거나 친구에게 공개되지 않음) 둘 다 적는다 (#227 리뷰 6번)
  if (res.status === 404) throw requestError(404, '부탁을 보내지 못했어요. 친구 관계와 후보 옷의 친구 공개 여부를 확인해 주세요')
  if (res.status !== 201) throw requestError(res.status)
  const raw = await readObject(res)
  if (!isText(raw.requestId)) throw badResponse()
  return raw.requestId
}

/** 2. 부탁 고치기 (내 부탁, 마감 전). 바꿀 칸만 보낸다. 조합이 한 번이라도 온 뒤에는 날짜·후보를 바꿀 수 없다(409) */
export async function updateRequest(requestId: string, patch: RequestPatch): Promise<void> {
  checkId(requestId)
  const body: Record<string, unknown> = {}
  if (patch.title !== undefined) { checkText(patch.title, TITLE_MAX, '제목'); body.title = patch.title }
  if (patch.targetDate !== undefined) { checkDate(patch.targetDate); body.targetDate = patch.targetDate }
  if (patch.occasion !== undefined) { if (patch.occasion !== null) checkText(patch.occasion, 65536, '상황'); body.occasion = patch.occasion }
  if (patch.note !== undefined) { if (patch.note !== null) checkText(patch.note, NOTE_MAX, '메모', true); body.note = patch.note }
  if (patch.closetItemIds !== undefined) { checkIds(patch.closetItemIds, '후보 옷'); body.closetItemIds = patch.closetItemIds }
  if (!Object.keys(body).length) return
  await expect204(write(`/api/community/outfit-requests/${requestId}`, 'PATCH', body), {
    404: '부탁을 고치지 못했어요. 이미 취소된 부탁이거나 친구에게 공개하지 않은 옷이 후보에 있어요',
    409: '마감됐거나 조합이 이미 와서 날짜·후보 옷은 바꿀 수 없어요',
  })
}

/** 3. 부탁 취소 (내 부탁, 마감 전). 조합이 와 있어도 취소할 수 있다 */
export async function cancelRequest(requestId: string): Promise<void> {
  checkId(requestId)
  await expect204(write(`/api/community/outfit-requests/${requestId}`, 'DELETE'), { 404: '이미 취소한 부탁이에요', 409: '마감된 부탁은 취소할 수 없어요' })
}

// ---- 부탁 보기 ----

/** 4. 보낸(sent)·받은(received) 부탁 목록. 최근 순, 페이지 없이 전부 */
export async function getRequests(box: RequestBox): Promise<RequestSummary[]> {
  const raw = await readObject(await get(`/api/community/outfit-requests?box=${box}`))
  if (!Array.isArray(raw.requests)) throw badResponse()
  return raw.requests.map(toSummary)
}

/** 5. 부탁 상세. 후보 옷(items)은 지금도 공개 중인 것만, 조합(proposals)은 보낸 것만 온다 */
export async function getRequest(requestId: string): Promise<RequestDetail> {
  checkId(requestId)
  const raw = await readObject(await get(`/api/community/outfit-requests/${requestId}`))
  if (!Array.isArray(raw.items) || !Array.isArray(raw.proposals)) throw badResponse()
  return { ...toSummary(raw), items: raw.items.map(toItem), proposals: raw.proposals.map(toProposal) }
}

// ---- 조합·채택 ----

/** 7. 내 조합 보내기·고치기. proposalId는 상세의 내 제안 칸 id, requestItemIds는 후보 칸 id(옷장 id 아님).
 *  comment(한마디)는 처음 보낼 때만 첫 댓글로 남는다(나중에 보내도 무시됨). 채택된 조합은 바꿀 수 없다(409) */
export async function submitProposal(requestId: string, proposalId: string, requestItemIds: string[], comment?: string): Promise<void> {
  checkId(requestId); checkId(proposalId)
  checkIds(requestItemIds, '옷')
  const body: Record<string, unknown> = { requestItemIds }
  if (comment !== undefined && comment.trim() !== '') { checkText(comment, REQUEST_COMMENT_MAX, '한마디'); body.comment = comment }
  await expect204(write(`/api/community/outfit-requests/${requestId}/proposals/${proposalId}`, 'PUT', body), {
    404: '조합을 보내지 못했어요. 부탁이 취소됐거나 후보 옷이 바뀌었어요',
    409: '마감됐거나 이미 채택된 조합이라 바꿀 수 없어요',
  })
}

/** 8. 조합 채택 (내 부탁). 다른 조합을 고르면 바뀐다. 채택해도 캘린더에는 넣지 않는다 */
export async function selectProposal(requestId: string, proposalId: string): Promise<void> {
  checkId(requestId); checkId(proposalId)
  await expect204(write(`/api/community/outfit-requests/${requestId}/selection`, 'PUT', { proposalId }), {
    404: '이 조합은 고를 수 없어요. 친구를 끊었거나 옷이 바뀌었어요',
    409: '마감된 부탁이라 고를 수 없어요',
  })
}

// ---- 조합 댓글 ----

/** 9. 조합 댓글 목록 (오래된 순 20개). 마감 뒤에도 읽을 수 있고, 그때 canEdit·canDelete는 false다 */
export async function getProposalComments(proposalId: string, cursor?: string | null): Promise<OotdCommentPage> {
  checkId(proposalId)
  const raw = await readObject(await get(`/api/community/proposals/${proposalId}/comments${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`))
  if (!Array.isArray(raw.comments)) throw badResponse()
  const next = raw.nextCursor
  if (next !== null && next !== undefined && !isText(next)) throw badResponse()
  return { comments: raw.comments.map(toComment), nextCursor: isText(next) ? next : null }
}

/** 10. 조합 댓글 쓰기 (100자, 공백만 안 됨). 마감 뒤에는 409 */
export async function addProposalComment(proposalId: string, body: string): Promise<string> {
  checkId(proposalId)
  checkText(body, REQUEST_COMMENT_MAX, '댓글')
  const res = await write(`/api/community/proposals/${proposalId}/comments`, 'POST', { body })
  if (res.status === 409) throw requestError(409, '마감된 부탁이라 댓글을 쓸 수 없어요')
  if (res.status !== 201) throw requestError(res.status)
  const raw = await readObject(res)
  if (!isText(raw.commentId)) throw badResponse()
  return raw.commentId
}

/** 11. 조합 댓글 고치기 (내 댓글, 마감 전) */
export async function editProposalComment(commentId: string, body: string): Promise<void> {
  checkId(commentId)
  checkText(body, REQUEST_COMMENT_MAX, '댓글')
  await expect204(write(`/api/community/comments/${commentId}`, 'PATCH', { body }), { 404: '댓글을 찾을 수 없어요', 409: '마감된 부탁이라 댓글을 고칠 수 없어요' })
}

/** 12. 조합 댓글 삭제 (내 댓글만, 마감 전. 부탁한 사람도 남의 댓글은 못 지운다) */
export async function deleteProposalComment(commentId: string): Promise<void> {
  checkId(commentId)
  await expect204(write(`/api/community/comments/${commentId}`, 'DELETE'), { 404: '이미 지운 댓글이에요', 409: '마감된 부탁이라 댓글을 지울 수 없어요' })
}
