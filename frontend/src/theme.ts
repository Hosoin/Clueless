// 화면 색 모드(라이트·다크). 설정 화면의 '다크 모드' 스위치가 바꾸고, 앱이 켜질 때(main.tsx) 저장해 둔 값을 바로 적용한다.
//  - 다크 모드는 <html data-theme="dark">로 켠다. 색은 styles/dark.css가 CSS 변수만 바꿔서 정하고, 크기·배치는 그대로다
//  - 고른 값은 이 기기에만 남긴다(localStorage 'clueless.theme'). 계정이 아니라 기기 화면 설정이라 로그아웃해도 그대로 두고, 서버에도 보내지 않는다
//    (앱 데이터는 메모리에만 두는 게 원칙이지만, 이 값은 새로고침할 때마다 밝은 화면으로 돌아가면 눈이 부셔서 예외로 남긴다)
//  - 폰 상태 표시줄 색(meta theme-color)도 바탕색에 맞춘다
//  - 저장소를 못 쓰는 환경(사생활 보호 모드 등)에서는 이번에 켠 동안만 적용된다
// 상태(S)가 아니라 이 파일에 두는 이유: 화면을 다시 그릴 필요 없이 <html> 표시만 바꾸면 CSS가 바로 색을 바꾸기 때문이다

/** 색 모드 */
export type Theme = 'light' | 'dark'

const KEY = 'clueless.theme'
/** 모드별 폰 상태 표시줄 색 = 앱 바탕색(--ivory). luxe.css·dark.css의 --ivory와 같은 값으로 맞춘다 */
const BAR: Record<Theme, string> = { light: '#FBFAF8', dark: '#1F1E1C' }

/** 저장해 둔 색 모드. 없거나 읽지 못하면 라이트 */
export function loadTheme(): Theme {
  try { return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light' } catch { return 'light' }
}

/** 색 모드를 화면에 적용한다 (저장하지 않음). 앱이 켜질 때 main.tsx가 loadTheme() 값으로 부른다 */
export function applyTheme(theme: Theme) {
  const root = document.documentElement
  if (theme === 'dark') root.dataset.theme = 'dark'
  else delete root.dataset.theme // 라이트는 표시 없이 원래 색(luxe.css)
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR[theme])
}

/** 색 모드를 바꾸고 이 기기에 저장한다 (설정 화면의 스위치) */
export function setTheme(theme: Theme) {
  applyTheme(theme)
  try { localStorage.setItem(KEY, theme) } catch { /* 저장소를 못 쓰면 이번에 켠 동안만 */ }
}
