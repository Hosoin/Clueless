// 친구 요청 (BE '친구 API 명세 #177' 12/3, closet-service).
//  1. POST   /api/friends/lookup                     친구 코드로 상대 조회 (조회만 하지만 POST라 CSRF가 필요하다)
//  2. POST   /api/friend-requests                    친구 신청·재신청 → 201 { relationId }
//  3. GET    /api/friend-requests?direction=incoming|outgoing   받은·보낸 요청함
//  4. PATCH  /api/friend-requests/{relationId}       받은 신청 수락·거절 ({ action: 'accept' | 'reject' }) → 204
//  5. GET    /api/friends                            친구 목록 (닉네임·친구가 공개한 옷 수)
//  6. DELETE /api/friends/{friendId}                 친구 끊기 → 204
//  7. DELETE /api/friend-requests/{relationId}       내가 보낸 신청 취소 → 204
// 공통 규칙
//  - 로그인 세션 쿠키가 필요하다(closetFetch가 붙인다). 쓰기(POST·PATCH·DELETE)는 CSRF 토큰을 붙이고,
//    403이면 /api/auth/me로 토큰을 새로 받아 한 번만 다시 보낸다
//  - relationId는 '신청' id, friendId는 '상대 회원' id다. 둘 다 문자열 그대로 쓴다(숫자로 바꾸지 않음)
//  - 친구 코드(friendTag)는 영문·숫자 정확히 8자리이고 대소문자를 구분한다. 앞뒤 공백을 지우거나 대소문자를 바꾸지 않는다
//  - 409(신청 중복·이미 친구) 말고는 오류 응답에 JSON이 있다고 보지 않고 상태 코드로만 나눈다
// VITE_MOCK_CLOSET=true면 서버를 부르지 않고 이 파일 안의 가짜 친구·요청을 쓴다 (예시 친구는 커뮤니티 예시 글·부탁과 이어지게
// data/seed.ts의 아이디를 friendId로 쓴다. 새로고침하면 처음으로 돌아감)
import { ApiError } from './error'
import { MOCK, closetFetch, mock } from './client'
import { fetchMe } from './auth'
import { seedFriendIn, seedFriendOut, seedFriends } from '../data/seed'

/** 호출한 나를 기준으로 본 상대와의 관계: 관계 없음(또는 지난 신청이 거절됨) · 내가 보낸 신청 대기 · 상대가 보낸 신청 대기 · 친구 */
export type FriendRelation = 'NONE' | 'OUTGOING_PENDING' | 'INCOMING_PENDING' | 'FRIENDS'
/** 친구 코드로 찾은 사람. nickName은 설정하지 않았으면 null */
export type FriendLookup = { nickName: string | null; relationStatus: FriendRelation }
/** 친구 한 명. friendId: 상대 회원 id, sharedItemCount: 상대가 친구에게 공개한 옷 수 */
export type ServerFriend = { friendId: string; nickName: string | null; sharedItemCount: number }
/** 받은·보낸 신청 하나. relationId: 신청 id(수락·거절·취소에 씀), requestedAt: 신청 시각(ISO 8601 UTC) */
export type FriendRequest = { relationId: string; nickName: string | null; requestedAt: string }
/** 요청함 방향: 받은 신청(incoming) · 보낸 신청(outgoing) */
export type FriendDirection = 'incoming' | 'outgoing'

/** 요청을 기다리는 시간(밀리초) */
const TIMEOUT_MS = 10_000
/** 상태 코드별 기본 안내 문구 (명세 1장 공통 규칙과 API별 오류) */
const ERRORS: Record<number, [string, string]> = {
  400: ['INVALID_REQUEST', '친구 코드는 영문·숫자 8자리예요'],
  401: ['UNAUTHORIZED', '로그인하면 친구를 볼 수 있어요'],
  403: ['FORBIDDEN', '요청을 보내지 못했어요. 새로고침한 뒤 다시 해 주세요'],
  404: ['NOT_FOUND', '찾을 수 없어요'],
  413: ['TOO_LARGE', '요청이 너무 커요'],
  415: ['UNSUPPORTED_TYPE', '요청을 보내지 못했어요'],
  503: ['DB_UNAVAILABLE', '잠시 후 다시 시도해 주세요'],
}
const friendError = (status: number, message?: string) => {
  const [code, text] = ERRORS[status] ?? [`HTTP_${status}`, '친구 요청을 처리하지 못했어요']
  return new ApiError(status, code, message ?? text)
}
const badResponse = () => new ApiError(502, 'BAD_RESPONSE', '친구 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요')
const isText = (v: unknown): v is string => typeof v === 'string' && v !== ''
const textOrNull = (v: unknown) => (isText(v) ? v : null)
const isRelation = (v: unknown): v is FriendRelation => v === 'NONE' || v === 'OUTGOING_PENDING' || v === 'INCOMING_PENDING' || v === 'FRIENDS'

/** 친구 코드 형식: 영문·숫자 정확히 8자리 (대소문자 구분, 공백·변환 없음). 형식이 틀리면 서버가 400이라 보내지 않는다 */
export const isFriendTag = (v: string) => /^[A-Za-z0-9]{8}$/.test(v)
/** 경로에 넣는 id 검사: 앞자리 0 없는 양의 10진수 (Java long 범위). 가짜 데이터의 예시 아이디는 검사하지 않는다 */
const isId = (v: string) => /^[1-9]\d{0,18}$/.test(v) && (v.length < 19 || v <= '9223372036854775807')
const checkId = (v: string) => { if (!MOCK.closet && !isId(v)) throw friendError(404) }
const checkTag = (v: string) => { if (!isFriendTag(v)) throw friendError(400) }

/** 응답 본문을 JSON 객체로 읽는다 */
async function readObject(res: Response): Promise<Record<string, unknown>> {
  let raw: unknown
  try { raw = await res.json() } catch { raw = null }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badResponse()
  return raw as Record<string, unknown>
}
async function get(path: string): Promise<Response> {
  const res = await closetFetch(path, { timeoutMs: TIMEOUT_MS })
  if (!res.ok) throw friendError(res.status)
  return res
}
/** 쓰기 요청. 403이면 /me로 CSRF 토큰을 새로 받아 한 번만 다시 보낸다 */
async function write(path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown): Promise<Response> {
  const init = { method, timeoutMs: TIMEOUT_MS, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }
  const send = () => closetFetch(path, init)
  let res = await send()
  if (res.status === 403) {
    if (!(await fetchMe())) throw friendError(401)
    res = await send()
  }
  return res
}
async function expect204(res: Promise<Response>, notFound?: string): Promise<void> {
  const r = await res
  if (r.status !== 204) throw friendError(r.status, r.status === 404 ? notFound : undefined)
}

// ---- 가짜 데이터 (VITE_MOCK_CLOSET=true) ----
/** 가짜 친구 코드 → 사람 (예시 친구·요청 상대 + 아직 관계없는 사람 하나) */
const mockPeople: { tag: string; id: string; nick: string; shared: number }[] = [
  ...seedFriends().map((f, i) => ({ tag: ['Jiwoo482', 'Mina2215', 'Hyun6630'][i] ?? `Friend${i}0`.slice(0, 8), id: f.user, nick: f.nick, shared: f.shared.length })),
  ...seedFriendIn().map((r, i) => ({ tag: ['Soyeon55', 'Yoon1094'][i] ?? `InReq${i}00`.slice(0, 8), id: r.user, nick: r.nick, shared: 3 })),
  ...seedFriendOut().map((r) => ({ tag: 'Doyun771', id: r.user, nick: r.nick, shared: 2 })),
  { tag: 'Sora2024', id: 'sora.style', nick: '소라', shared: 5 },
]
let mockFriends = seedFriends().map((f) => f.user)
let mockSeq = 9000
let mockIn = seedFriendIn().map((r) => ({ relationId: String(++mockSeq), id: r.user, at: new Date(Date.now() - 3600_000).toISOString() }))
let mockOut = seedFriendOut().map((r) => ({ relationId: String(++mockSeq), id: r.user, at: new Date(Date.now() - 7200_000).toISOString() }))
const person = (id: string) => mockPeople.find((p) => p.id === id)
const mockRelation = (id: string): FriendRelation =>
  mockFriends.includes(id) ? 'FRIENDS' : mockOut.some((r) => r.id === id) ? 'OUTGOING_PENDING' : mockIn.some((r) => r.id === id) ? 'INCOMING_PENDING' : 'NONE'

// ---- 요청 함수 ----

/** 내 친구 코드 (/api/auth/me의 friendTag). 미발급·로그인 안 됨이면 null. 가짜 데이터면 예시 코드 */
export async function getMyFriendTag(): Promise<string | null> {
  if (MOCK.closet) return mock('MyCode24')
  return (await fetchMe())?.friendTag ?? null
}

/** 1. 친구 코드로 상대를 찾는다. 없는 코드면 404, 형식이 틀리면 400(보내지 않음) */
export async function lookupFriend(friendTag: string): Promise<FriendLookup> {
  checkTag(friendTag)
  if (MOCK.closet) {
    const p = mockPeople.find((x) => x.tag === friendTag)
    if (!p) throw friendError(404, '그 친구 코드를 가진 사람이 없어요')
    return mock({ nickName: p.nick, relationStatus: mockRelation(p.id) })
  }
  const res = await write('/api/friends/lookup', 'POST', { friendTag })
  if (!res.ok) throw friendError(res.status, res.status === 404 ? '그 친구 코드를 가진 사람이 없어요' : undefined)
  const raw = await readObject(res)
  if (!isRelation(raw.relationStatus)) throw badResponse()
  return { nickName: textOrNull(raw.nickName), relationStatus: raw.relationStatus }
}

/**
 * 2. 친구 신청을 보낸다. 새 신청 id(relationId)를 돌려준다.
 * - 409: 이미 신청함·상대가 이미 신청함·이미 친구. 서버가 준 안내 문구(message)를 그대로 오류에 담는다
 * - 404: 없는 코드, 400: 자기 자신의 코드
 */
export async function sendFriendRequest(friendTag: string): Promise<string> {
  checkTag(friendTag)
  if (MOCK.closet) {
    const p = mockPeople.find((x) => x.tag === friendTag)
    if (!p) throw friendError(404, '그 친구 코드를 가진 사람이 없어요')
    const rel = mockRelation(p.id)
    if (rel !== 'NONE') throw new ApiError(409, rel, rel === 'FRIENDS' ? '이미 친구예요.' : rel === 'OUTGOING_PENDING' ? '이미 신청을 보냈어요.' : '상대가 이미 신청했어요.')
    const relationId = String(++mockSeq)
    mockOut = [{ relationId, id: p.id, at: new Date().toISOString() }, ...mockOut]
    return mock(relationId)
  }
  const res = await write('/api/friend-requests', 'POST', { friendTag })
  if (res.status === 409) {
    const raw = await readObject(res).catch(() => ({} as Record<string, unknown>))
    throw new ApiError(409, isText(raw.relationStatus) ? raw.relationStatus : 'CONFLICT', isText(raw.message) ? raw.message : '이미 신청했거나 친구예요')
  }
  if (res.status === 400) throw friendError(400, '내 친구 코드로는 신청할 수 없어요')
  if (res.status !== 201) throw friendError(res.status, res.status === 404 ? '그 친구 코드를 가진 사람이 없어요' : undefined)
  const raw = await readObject(res)
  if (!isText(raw.relationId)) throw badResponse()
  return raw.relationId
}

/** 3. 받은(incoming)·보낸(outgoing) 신청 목록. 최근 신청 순. 없으면 빈 배열 */
export async function getFriendRequests(direction: FriendDirection): Promise<FriendRequest[]> {
  if (MOCK.closet) {
    const list = direction === 'incoming' ? mockIn : mockOut
    return mock(list.map((r) => ({ relationId: r.relationId, nickName: person(r.id)?.nick ?? null, requestedAt: r.at })))
  }
  const raw = await readObject(await get(`/api/friend-requests?direction=${direction}`))
  if (!Array.isArray(raw.requests)) throw badResponse()
  return raw.requests.map((x) => {
    const r = (x ?? {}) as Record<string, unknown>
    if (!isText(r.relationId) || !isText(r.requestedAt)) throw badResponse()
    return { relationId: r.relationId, nickName: textOrNull(r.nickName), requestedAt: r.requestedAt }
  })
}

/** 4. 받은 신청을 수락(accept)하거나 거절(reject)한다. 이미 처리했거나 내가 받은 신청이 아니면 404 */
export async function answerFriendRequest(relationId: string, action: 'accept' | 'reject'): Promise<void> {
  checkId(relationId)
  if (MOCK.closet) {
    const r = mockIn.find((x) => x.relationId === relationId)
    if (!r) throw friendError(404, '이미 처리한 요청이에요')
    mockIn = mockIn.filter((x) => x !== r)
    if (action === 'accept') mockFriends = [...mockFriends, r.id]
    return mock(undefined)
  }
  await expect204(write(`/api/friend-requests/${relationId}`, 'PATCH', { action }), '이미 처리한 요청이에요')
}

/** 5. 친구 목록 (상대 회원 id 순). 없으면 빈 배열 */
export async function getFriends(): Promise<ServerFriend[]> {
  if (MOCK.closet) {
    return mock(mockFriends.map((id) => { const p = person(id); return { friendId: id, nickName: p?.nick ?? null, sharedItemCount: p?.shared ?? 0 } }))
  }
  const raw = await readObject(await get('/api/friends'))
  if (!Array.isArray(raw.friends)) throw badResponse()
  return raw.friends.map((x) => {
    const f = (x ?? {}) as Record<string, unknown>
    if (!isText(f.friendId) || typeof f.sharedItemCount !== 'number') throw badResponse()
    return { friendId: f.friendId, nickName: textOrNull(f.nickName), sharedItemCount: f.sharedItemCount }
  })
}

/** 6. 친구를 끊는다 (friendId는 상대 회원 id, 신청 id가 아니다). 이미 친구가 아니면 404 */
export async function removeFriend(friendId: string): Promise<void> {
  checkId(friendId)
  if (MOCK.closet) {
    if (!mockFriends.includes(friendId)) throw friendError(404, '이미 친구가 아니에요')
    mockFriends = mockFriends.filter((x) => x !== friendId)
    return mock(undefined)
  }
  await expect204(write(`/api/friends/${friendId}`, 'DELETE'), '이미 친구가 아니에요')
}

/** 7. 내가 보낸 신청을 취소한다. 이미 수락·거절·취소된 신청이면 404 */
export async function cancelFriendRequest(relationId: string): Promise<void> {
  checkId(relationId)
  if (MOCK.closet) {
    if (!mockOut.some((x) => x.relationId === relationId)) throw friendError(404, '이미 처리된 요청이에요')
    mockOut = mockOut.filter((x) => x.relationId !== relationId)
    return mock(undefined)
  }
  await expect204(write(`/api/friend-requests/${relationId}`, 'DELETE'), '이미 처리된 요청이에요')
}
