// 아바타 성별(여자·남자). 첫 설정의 '아바타 성별' 단계와 설정의 '아바타' 칸에서 고르고, 홈의 아바타 보기가 읽는다 (12/1).
//  - 기본값이 없다. 아직 안 골랐으면 null이고, 그때 [아바타로 보기]를 누르면 먼저 성별을 묻는다 (Home.tsx)
//  - 고른 값은 이 기기에만 남긴다(localStorage 'clueless.avatarGender'). 서버 회원 정보에는 성별 칸이 없어서 보내지 않는다 (12/1 결정).
//    그래서 다른 기기·브라우저(아이폰 Safari와 홈 화면 앱도 따로)에서는 다시 고른다
//  - 저장소를 못 쓰는 환경(사생활 보호 모드 등)에서는 이번에 켠 동안만 기억한다
//  - 남자 아바타는 아직 그림이 없어 아바타 보기에서 '준비 중'만 보여 준다 (Home.tsx의 Avatar)
// 다크 모드(theme.ts)처럼 계정이 아니라 기기 설정이라 S(store.ts)에 두지 않고 이 파일에 둔다

/** 아바타 성별 */
export type AvatarGender = 'female' | 'male'

/** 화면에 보이는 이름 */
export const GENDER_LABEL: Record<AvatarGender, string> = { female: '여자', male: '남자' }

const KEY = 'clueless.avatarGender'
/** 저장소를 못 쓸 때 이번에 켠 동안만 기억하는 값 */
let memo: AvatarGender | null = null

/** 고른 아바타 성별. 아직 안 골랐으면 null */
export function loadAvatarGender(): AvatarGender | null {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'female' || v === 'male') return v
  } catch { /* 저장소를 못 쓰면 메모리 값 */ }
  return memo
}

/** 아바타 성별을 고르고 이 기기에 저장한다 */
export function saveAvatarGender(g: AvatarGender) {
  memo = g
  try { localStorage.setItem(KEY, g) } catch { /* 저장소를 못 쓰면 이번에 켠 동안만 */ }
}

/** 아바타 성별이 남자일 때 옷장 종류 칩과 옷 등록의 종류·세부 종류 고르기에서 숨기는 이름 (12/1 요청).
 *  종류(원피스)와 세부 종류(블라우스·뷔스티에·스커트·레깅스)를 한 목록에 둔다. 옷 데이터는 그대로라 이미 있는 옷은 '전체'에 보인다 */
const MALE_HIDDEN: readonly string[] = ['원피스', '블라우스', '뷔스티에', '스커트', '레깅스']

/** 지금 성별에서 이 종류·세부 종류 이름을 숨겨야 하는지 */
export const isHiddenForGender = (name: string) => loadAvatarGender() === 'male' && MALE_HIDDEN.includes(name)
