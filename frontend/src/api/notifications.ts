// 실시간 알림(SSE) 연결 (BE #251, 명세 sse-notifications-api.md v1).
//  - GET /api/notifications/stream  로그인 세션 쿠키로 연결. 성공하면 200 text/event-stream으로 연결을 유지한다.
//    로그인이 안 됐으면 401, 서버의 동시 연결 한도(256개)를 넘으면 503. 본문·CSRF 헤더·사용자 id는 보내지 않는다
//  - 이벤트는 '이 조회를 다시 하라'는 신호뿐이다. 목록·점(배지)·볼 수 있는지는 늘 기존 GET 응답으로 정한다 (queries/notifications.ts)
//  - 20초마다 오는 `: ping`은 주석이라 리스너에 오지 않는다. id:/Last-Event-ID가 없어서 끊긴 동안 놓친 이벤트는 다시 오지 않는다
//  - data의 id는 모두 십진 문자열이다. 숫자로 바꾸지 않고 GET의 id와 그대로 비교한다
import { CLOSET_URL } from './client'

/** 이벤트 이름 5가지. 받는 사람과 다시 받을 조회는 queries/notifications.ts의 ON_EVENT */
export const NOTIFICATION_TYPES = [
  'friend-request', // 친구 신청을 받음 { relationId }
  'friend-accepted', // 내가 보낸 신청을 상대가 수락함 { friendId: 수락한 상대 회원 id }
  'outfit-request-received', // 친구가 나를 코디 부탁에 초대함 { requestId }
  'proposal-submitted', // 내 부탁에 친구가 조합을 처음 보냄 { requestId, proposalId }
  'proposal-selected', // 내가 보낸 조합이 채택됨 { requestId, proposalId }
] as const
export type NotificationType = (typeof NOTIFICATION_TYPES)[number]

/** 이벤트 data(JSON)에서 id 하나를 꺼낸다. 십진 문자열이 아니거나 JSON이 아니면 null (부르는 쪽은 그 종류 전체를 다시 받는다) */
export function readId(data: unknown, key: string): string | null {
  if (typeof data !== 'string') return null
  try {
    const value: unknown = (JSON.parse(data) as Record<string, unknown>)?.[key]
    return typeof value === 'string' && /^\d+$/.test(value) ? value : null
  } catch {
    return null
  }
}

/**
 * 알림 연결을 연다. 같은 출처(CLOSET_URL이 빈 값: 개발 서버 proxy·배포 nginx)면 쿠키가 저절로 간다.
 * 다른 출처(Capacitor 앱처럼 CLOSET_URL에 전체 주소를 적은 경우)면 withCredentials가 있어야 쿠키가 가고,
 * 서버도 그 출처와 자격 증명을 허용해야 한다 [확인 필요: BE CORS는 지금 http://localhost:5173만 허용]
 */
export const openNotificationStream = () =>
  new EventSource(`${CLOSET_URL}/api/notifications/stream`, { withCredentials: CLOSET_URL !== '' })
