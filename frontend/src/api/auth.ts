// 로그인 확인·Google 로그인·로그아웃 (closet-service의 AuthController 기준, BE의 FE 연동 요약 1~4장).
//  - GET  /api/auth/me          로그인했으면 200 + 사용자 정보 + CSRF 토큰 헤더(X-CSRF-TOKEN), 아니면 401
//  - PATCH /api/auth/me        내 정보 부분 수정(성별·닉네임·좋아하는 스타일). 성별(sex)은 매번 꼭 보내야 한다(12/1 BE 변경, PROFILE_UPDATE_FE.md).
//                               첫 설정을 마칠 때, 설정에서 스타일·성별을 바꿀 때, 홈에서 성별을 처음 고를 때, MY 프로필 편집에서 닉네임을 바꿀 때 쓴다. CSRF 토큰 필요, 성공하면 204(본문 없음)
//  - POST /api/auth/logout      로그아웃. 같은 세션의 CSRF 토큰이 필요하고, 없거나 틀리면 403. 성공하면 204(본문 없음)
//  - GET  /oauth2/authorization/google   Google 로그인 시작 (fetch가 아니라 브라우저 화면 이동으로 부른다)
import { ApiError } from './error'
import { CLOSET_URL, clearCsrf, closetFetch, hasCsrf, setCsrf } from './client'

/** 로그인 API의 시간 제한(밀리초). 백엔드가 응답하지 않아도 10초 안에 로그인 화면으로 넘어간다 (API_CONVENTION "BE 확인 필요" 20번) */
const AUTH_TIMEOUT_MS = 10_000

/** /api/auth/me가 주는 사용자 정보. id는 문자열이고, 이름·닉네임·이메일은 비어 있으면 null이다 (Google이 이름·이메일을 안 줄 수 있음).
 *  preferredStyles는 첫 설정에서 고른 좋아하는 스타일(0~3개)이고, 고르지 않았으면 빈 배열이다.
 *  friendTag는 친구가 나를 찾을 때 쓰는 내 친구 코드(영문·숫자 8자리, 12/3 친구 API #177). 아직 발급되지 않았으면 null이다
 *  비어 있으면 첫 설정을 아직 마치지 않은 것으로 보고 첫 설정 화면으로 보낸다 (Layout.tsx) */
export type Me = { id: string; userName: string | null; nickName: string | null; email: string | null; preferredStyles: string[]; friendTag: string | null }

/**
 * Google 로그인 시작 주소. fetch가 아니라 화면 이동으로 부르므로 브라우저가 직접 갈 수 있는 백엔드 전체 주소여야 한다.
 * API 호출 주소(CLOSET_URL)는 같은 출처의 /api 프록시를 쓰려고 비워 둘 수 있어서, 로그인 시작 주소는 따로 정한다.
 * 정하는 순서: VITE_CLOSET_LOGIN_URL → VITE_CLOSET_API_URL → 로컬 백엔드(http://localhost:8081).
 * 배포에서는 VITE_CLOSET_LOGIN_URL에 백엔드 주소를 넣고 빌드한다. 안 넣으면 방문자 PC의 localhost로 가 버린다.
 * Google이 돌려주는 콜백(/login/oauth2/code/google)은 백엔드가 처리하고, 프론트는 code·state를 다루지 않는다.
 */
export const GOOGLE_LOGIN_URL = `${import.meta.env.VITE_CLOSET_LOGIN_URL || CLOSET_URL || 'http://localhost:8081'}/oauth2/authorization/google`

/* Google 로그인이 끝나면 백엔드가 앱으로 돌려보내는 주소 (backend/docs/AUTH_API.md "FE 인증 복귀 계약").
   백엔드는 FRONTEND_LOGIN_SUCCESS_URL에서 # 뒤만 바꿔 보낸다.
   - 이번 로그인에서 계정을 새로 만든 회원(신규 가입) → #/onboard (첫 설정)
   - 이미 있던 계정(기존 회원) → #/ (홈)
   다만 첫 설정으로 보낼지는 이 주소가 아니라 /me의 preferredStyles가 비었는지로 정한다 (Layout.tsx).
   주소는 '이번 로그인에서 계정을 만들었는지'만 알려 줘서, 첫 가입 때 첫 설정을 저장하지 않고 나간 계정은
   다음 로그인부터 #/로 와서 첫 설정을 다시 할 기회가 없었다. 서버에 저장된 스타일이 없으면 주소와 상관없이 첫 설정으로 보낸다.
   (예전에는 Google 버튼을 누를 때 sessionStorage에 표시를 남겨 매번 첫 설정으로 보냈는데, 그러면 기존 회원도 첫 설정이 떴다) */

/** 서버(Google) 로그인 세션이 있는지. /me가 200이면 true, 401이거나 로그아웃하면 false.
 *  카카오·Apple 가짜 로그인은 세션 저장소(stores/session.ts)의 loggedIn만 true이고 이 값은 false라서, 로그아웃할 때 서버에 요청하지 않는다.
 *  값은 이 파일 안에서만 바꾸고, 밖에서는 isServerSession()으로 읽기만 한다 (12/4: MY 프로필 편집이 서버에 저장할지 미리 따지려고 열었다) */
let serverSession = false
/** 서버(Google) 로그인 상태인지 (읽기 전용). My.tsx의 프로필 편집이 쓴다: 서버 로그인일 때만 닉네임 저장에 성별이 필요하다 */
export const isServerSession = () => serverSession

/** 로그인했는지 서버에 물어본다. 로그인했으면 사용자 정보, 아니면(401) null.
 *  서버에 닿지 못하거나 10초 안에 응답이 없으면 ApiError(status 0)를, 그 밖의 실패(5xx 등)는 ApiError를 던진다.
 *  성공하면 응답 헤더의 CSRF 토큰을 보관한다. 세션이 바뀐 뒤(로그인·403)에도 이 함수로 토큰을 새로 받는다. */
export async function fetchMe(): Promise<Me | null> {
  const res = await closetFetch('/api/auth/me', { timeoutMs: AUTH_TIMEOUT_MS })
  if (res.status === 401) { serverSession = false; clearCsrf(); return null } // 로그인 안 됨. 오류가 아니다
  if (!res.ok) throw new ApiError(res.status, `HTTP_${res.status}`, '로그인 상태를 확인하지 못했어요')
  // 헤더 이름은 서버가 정하므로(지금은 X-CSRF-TOKEN) 이름에 csrf가 들어간 헤더를 찾아 이름과 값을 함께 보관한다
  res.headers.forEach((value, name) => { if (/csrf/i.test(name)) setCsrf(name, value) })
  serverSession = true
  const me = (await res.json()) as Me
  // preferredStyles가 없거나 배열이 아니면(예전 백엔드) 빈 배열로 본다. 그러면 첫 설정으로 보내 다시 고르게 한다
  return { ...me, preferredStyles: Array.isArray(me.preferredStyles) ? me.preferredStyles : [], friendTag: typeof me.friendTag === 'string' && me.friendTag ? me.friendTag : null }
}

/** 서버에 보내는 성별 값. 대문자 그대로만 받는다(소문자·빈 값·null은 400). 앱 안의 'female'·'male'은 gender.ts의 toServerSex로 바꾼다 */
export type ServerSex = 'MALE' | 'FEMALE'

/** PATCH /api/auth/me에 보낼 값. 닉네임·스타일은 보낸 칸만 바뀌고 빠진 칸은 서버 값이 그대로 남는다.
 *  - sex: 필수. 서버가 모든 PATCH에서 요구한다(빠지면 400이고 같이 보낸 닉네임·스타일도 저장되지 않음).
 *    GET /api/auth/me는 성별을 돌려주지 않아서 서버 값을 읽어 올 수 없다. 그래서 늘 사용자가 이 기기에서 고른 값을 보내고,
 *    고른 적이 없으면 아무 값이나 넣지 말고 먼저 고르게 한다 (명세: 기본값을 추정해 저장하지 않는다)
 *  - nickName: 앞뒤 공백을 뺀 2~12자
 *  - preferredStyles: 미니멀·캐주얼·클래식·페미닌·스트리트·스포티 중 겹치지 않는 0~3개 (seed.ts의 STYLES와 같은 이름) */
export type ProfilePatch = { sex: ServerSex; nickName?: string; preferredStyles?: string[] }

/** 내 정보 수정 요청을 한 번 보낸다. 상태 코드만 돌려주고 판단은 updateProfile()이 한다 (204는 본문이 없다) */
const patchMe = async (patch: ProfilePatch) =>
  (await closetFetch('/api/auth/me', { method: 'PATCH', body: JSON.stringify(patch), timeoutMs: AUTH_TIMEOUT_MS })).status

/**
 * 내 정보(성별·닉네임·좋아하는 스타일)를 서버에 저장한다. 실패하면 ApiError를 던진다.
 * - 부르는 곳: 첫 설정의 '시작하기'(Onboard.tsx), 설정의 좋아하는 스타일 저장(Settings.tsx), 성별 바꾸기(gender.ts의 changeGender),
 *   MY 프로필 편집의 닉네임 저장(My.tsx의 Profile)
 * - 서버 로그인이 아니면(카카오·Apple 가짜 로그인, 로그인 없이 둘러보기) 서버에 보낼 곳이 없어 바로 끝난다.
 * - CSRF 토큰이 없거나 403이면 /me로 토큰을 새로 받아 한 번만 다시 보낸다 (logout()과 같은 방식).
 * - 401은 세션이 끝난 것이라 '다시 로그인해 주세요'로, 400은 값이 서버 규칙에 맞지 않는 것이라 따로 알린다.
 * - 503(서버 DB 오류) 등 그 밖의 실패도 저장되지 않은 것이라 성공으로 넘기지 않는다. 화면은 errorText로 '잠시 후 다시'를 보여 준다.
 */
export async function updateProfile(patch: ProfilePatch): Promise<void> {
  if (!serverSession) return
  const expired = () => new ApiError(401, 'UNAUTHORIZED', '로그인이 끝났어요. 다시 로그인해 주세요')
  if (!hasCsrf() && !(await fetchMe())) throw expired()
  let status = await patchMe(patch)
  if (status === 403) {
    if (!(await fetchMe())) throw expired()
    status = await patchMe(patch)
  }
  if (status === 204 || status === 200) return
  if (status === 401) { serverSession = false; clearCsrf(); throw expired() }
  if (status === 400) throw new ApiError(400, 'BAD_REQUEST', '저장할 수 없는 값이 있어요. 성별·닉네임·스타일을 확인해 주세요')
  if (status === 403) throw new ApiError(403, 'CSRF', '저장하지 못했어요. 새로고침한 뒤 다시 해 주세요')
  throw new ApiError(status, `HTTP_${status}`, '저장하지 못했어요')
}

/** 로그아웃 요청을 한 번 보낸다. 상태 코드만 돌려주고 판단은 logout()이 한다 (204는 본문이 없어 json()을 부르지 않는다) */
const postLogout = async () => (await closetFetch('/api/auth/logout', { method: 'POST', timeoutMs: AUTH_TIMEOUT_MS })).status

/**
 * 로그아웃. 서버 로그인이면 서버 세션을 끝내고, 실패하면 ApiError를 던진다.
 * - 카카오·Apple 가짜 로그인(serverSession false)은 서버에 알릴 것이 없어 바로 끝난다.
 * - CSRF 토큰이 없으면 /me로 먼저 받는다. 토큰 없이 끝내면 서버 세션이 남은 채 "로그아웃했어요"가 떴다.
 *   /me가 401이면 서버 세션이 이미 없으므로 로그아웃된 것으로 본다.
 * - 403(토큰이 없거나 틀림)이면 /me로 토큰을 새로 받아 한 번만 다시 보낸다. 그래도 403이면 실패로 알린다.
 * - 401은 이미 세션이 끝난 상태라 성공으로 본다.
 */
export async function logout(): Promise<void> {
  if (!serverSession) return
  if (!hasCsrf() && !(await fetchMe())) return // 토큰을 받으러 갔더니 이미 로그아웃 상태
  let status = await postLogout()
  if (status === 403) {
    if (!(await fetchMe())) return // 토큰을 새로 받으러 갔더니 이미 로그아웃 상태
    status = await postLogout()
  }
  if (status === 204 || status === 200 || status === 401) { serverSession = false; clearCsrf(); return }
  if (status === 403) throw new ApiError(403, 'CSRF', '로그아웃하지 못했어요. 새로고침한 뒤 다시 해 주세요')
  throw new ApiError(status, `HTTP_${status}`, '로그아웃하지 못했어요')
}
