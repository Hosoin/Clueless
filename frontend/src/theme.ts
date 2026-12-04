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

/**
 * 색 모드를 바꾸고 이 기기에 저장한다 (설정 화면의 스위치).
 * 홈 화면에 추가한 앱으로 열려 있으면 바꾼 뒤 페이지를 새로 불러오고 true를 돌려준다.
 * 이유: 아이폰 홈 화면 앱(iOS 26)은 맨 위 상태 표시줄 칸을 앱이 켜질 때 읽은 theme-color로 칠하고,
 * 켜 둔 채 값을 바꾸면 다시 칠하지 않는다(WebKit 버그 301994). 그래서 다크 모드를 켜면 맨 위에 흰 띠,
 * 끄면 검은 띠가 앱을 다시 켤 때까지 남았다. 다시 불러오면 index.html의 첫 스크립트가 저장된 색을 먼저 적용해서 띠가 없어진다.
 * 로그인(서버 세션)과 서버의 옷장은 다시 받아 오지만, 메모리에만 있는 가짜 데이터는 처음 상태로 돌아간다.
 * 일반 브라우저는 상태 표시줄을 바로 다시 칠하므로 새로 불러오지 않는다
 */
export function setTheme(theme: Theme): boolean {
  try { localStorage.setItem(KEY, theme) } catch { /* 저장소를 못 쓰면 이번에 켠 동안만 */ }
  applyTheme(theme)
  if (!matchMedia('(display-mode: standalone)').matches) return false
  location.reload()
  return true
}
