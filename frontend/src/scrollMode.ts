// 스크롤 방식 정하기: 모바일 브라우저에서는 "페이지 전체"가, 그 밖(컴퓨터·홈 화면 앱)에서는 "화면 칸(.screen)"이 스크롤된다.
//
// 왜 나눴나: 아이폰 Safari(와 앱 안 브라우저)는 페이지 전체가 스크롤될 때만 위쪽 주소창·아래 버튼 막대를 접는다.
// 예전에는 모든 기기에서 페이지를 고정하고 .screen만 스크롤해서, 막대가 끝까지 펼쳐진 채 화면 위아래 약 190pt를 차지했다
// (iPhone 실측 12/1: 화면 852 중 앱이 쓰는 높이 663, 스크롤해도 663 그대로).
// 컴퓨터는 폰 틀 안에서 보여 줘야 하고, 홈 화면 앱은 막대가 없어서 문제가 없으므로 예전 방식을 그대로 쓴다.
//
// 페이지 전체 스크롤일 때 <html>에 'winscroll' 클래스가 붙고, 모양은 luxe.css의 html.winscroll 규칙이 바꾼다.
// 스크롤 위치를 읽거나 옮기는 코드는 여기 함수(scrollerOf, scrollToTop)를 거쳐 두 방식 모두에서 맞게 동작한다.

/** 모바일 폭 기준: luxe.css·proto.css에서 폰 틀 없이 화면 전체를 쓰는 폭과 같다 */
const MOBILE = '(max-width: 500px)'
/** 홈 화면에 추가한 앱으로 열렸는지 (브라우저 막대가 없음) */
const STANDALONE = '(display-mode: standalone)'

/** 지금 페이지 전체 스크롤 방식인지 */
export const isWinScroll = () => document.documentElement.classList.contains('winscroll')

/** 기기 상태에 맞게 'winscroll' 클래스를 붙이거나 뗀다. 폰을 돌리거나 창 크기가 바뀌면 다시 정한다 */
export function applyScrollMode() {
  const mobile = matchMedia(MOBILE), standalone = matchMedia(STANDALONE)
  const set = () => document.documentElement.classList.toggle('winscroll', mobile.matches && !standalone.matches)
  set()
  mobile.addEventListener('change', set)
  standalone.addEventListener('change', set)
}

/** el을 스크롤하는 칸: 페이지 전체 방식이면 문서(html), 아니면 el이 든 화면 칸(.screen). 없으면 null */
export function scrollerOf(el: Element | null): HTMLElement | null {
  if (isWinScroll()) return document.scrollingElement as HTMLElement | null
  return (el?.closest('.screen') as HTMLElement | null) ?? null
}

/** 스크롤 칸이 실제로 보여 주는 높이. 문서면 브라우저 창 높이, 화면 칸이면 그 칸의 높이 */
export const viewHeight = (scr: HTMLElement) => scr === document.scrollingElement ? window.innerHeight : scr.clientHeight

/** el이 든 화면을 맨 위로 올린다 (화면을 옮기거나 홈의 보기를 바꿀 때) */
export function scrollToTop(el: Element | null) {
  if (isWinScroll()) window.scrollTo(0, 0)
  else el?.closest('.screen')?.scrollTo(0, 0)
}
