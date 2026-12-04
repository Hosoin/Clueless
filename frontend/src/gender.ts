// 사용자 성별(여자·남자). 첫 설정의 '성별' 단계와 설정의 '내 정보 › 성별'에서 고르고, 홈의 아바타 보기가 읽는다 (12/1).
//  - 아바타 전용 값이 아니라 사용자 성별이다. 12/1에는 '아바타 성별'(avatarGender.ts)로 만들었고, 12/2 서버 회원 성별(sex)로 저장하면서
//    파일·함수·저장 키 이름을 모두 성별(gender)로 바꿨다. 예전 저장 키 값은 처음 읽을 때 새 키로 옮긴다(loadGender)
//  - 기본값이 없다. 아직 안 골랐으면 null이고, 그때 [아바타로 보기]를 누르면 먼저 성별을 묻는다 (Home.tsx)
//  - 서버 회원 정보에도 성별(sex)을 저장한다 (12/2, PROFILE_UPDATE_FE.md). 서버는 내 정보를 고칠 때(PATCH /api/auth/me)
//    성별을 매번 꼭 받지만, 내 정보를 읽을 때(GET /api/auth/me)는 성별을 돌려주지 않는다.
//    그래서 고른 값을 이 기기(localStorage 'clueless.gender')에도 남겨 화면이 읽고, 서버에 보낼 때도 이 값을 쓴다.
//    다른 기기·브라우저(아이폰 Safari와 홈 화면 앱도 따로)에서는 서버 값을 못 읽으므로 다시 고른다
//  - 저장소를 못 쓰는 환경(사생활 보호 모드 등)에서는 이번에 켠 동안만 기억한다
//  - 홈 아바타 보기의 가상 피팅(Home.tsx의 FittingStage, BE #179)이 이 값을 마네킹 성별로 보낸다. 아직 안 골랐으면 보내지 않아 서버가 프로필 성별을 쓴다
// 다크 모드(theme.ts)처럼 계정이 아니라 기기 설정이라 S(store.ts)에 두지 않고 이 파일에 둔다
import { updateProfile } from './api/auth'
import type { ServerSex } from './api/auth'

/** 사용자 성별. 서버에 보낼 때는 toServerSex로 'FEMALE'·'MALE'로 바꾼다 */
export type Gender = 'female' | 'male'

/** 화면에 보이는 이름 */
export const GENDER_LABEL: Record<Gender, string> = { female: '여자', male: '남자' }

const KEY = 'clueless.gender'
/** 12/1~12/2에 쓰던 예전 저장 키. 이미 성별을 고른 사람이 다시 고르지 않게 loadGender가 새 키로 옮기고 지운다 */
const OLD_KEY = 'clueless.avatarGender'
/** 저장소를 못 쓸 때 이번에 켠 동안만 기억하는 값 */
let memo: Gender | null = null

/** 고른 성별. 아직 안 골랐으면 null.
 *  새 키에 없고 예전 키(clueless.avatarGender)에만 있으면 그 값을 새 키로 옮기고 예전 키는 지운다.
 *  서버는 성별을 돌려주지 않아서, 옮기지 않으면 이미 고른 사람도 성별을 다시 물어보고 남자로 고른 사람에게 원피스가 다시 보인다 */
export function loadGender(): Gender | null {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'female' || v === 'male') return v
    const old = localStorage.getItem(OLD_KEY)
    if (old === 'female' || old === 'male') {
      localStorage.setItem(KEY, old)
      localStorage.removeItem(OLD_KEY)
      return old
    }
  } catch { /* 저장소를 못 쓰면 메모리 값 */ }
  return memo
}

/** 앱의 성별 값을 서버 값으로 바꾼다 ('female' → 'FEMALE'). 서버는 대문자만 받는다 */
export const toServerSex = (g: Gender): ServerSex => (g === 'male' ? 'MALE' : 'FEMALE')

/**
 * 성별을 바꾼다: 서버에 먼저 저장하고(PATCH /api/auth/me의 sex만), 성공하면 이 기기에도 저장한다.
 * 서버가 실패하면 이 기기 값도 그대로 두고 ApiError를 던진다. 부르는 화면이 알림(errorText)을 띄운다.
 * 서버 로그인이 아니면(가짜 로그인) updateProfile이 아무것도 보내지 않으므로 이 기기에만 저장된다.
 * 부르는 곳: 설정의 '성별'(Settings.tsx), 홈의 성별 묻는 창(Home.tsx)
 */
export async function changeGender(g: Gender): Promise<void> {
  await updateProfile({ sex: toServerSex(g) })
  saveGender(g)
}

/** 성별을 이 기기에만 저장한다. 서버에도 저장하려면 changeGender를 쓴다.
 *  첫 설정은 고를 때 이 기기에만 두고, 마지막 '시작하기'에서 닉네임·스타일과 함께 서버에 보낸다 (Onboard.tsx) */
export function saveGender(g: Gender) {
  memo = g
  try { localStorage.setItem(KEY, g) } catch { /* 저장소를 못 쓰면 이번에 켠 동안만 */ }
}

/** 성별이 남자일 때 옷장 종류 칩과 옷 등록의 종류·세부 종류 고르기에서 숨기는 이름 (12/1 요청).
 *  종류(원피스)와 세부 종류(블라우스·뷔스티에·스커트·레깅스)를 한 목록에 둔다. 옷 데이터는 그대로라 이미 있는 옷은 '전체'에 보인다 */
const MALE_HIDDEN: readonly string[] = ['원피스', '블라우스', '뷔스티에', '스커트', '레깅스']

/** 지금 성별에서 이 종류·세부 종류 이름을 숨겨야 하는지 */
export const isHiddenForGender = (name: string) => loadGender() === 'male' && MALE_HIDDEN.includes(name)
