// 화면 위에 뜨는 것들: 알림(toast), 아래에서 올라오는 창(sheet), 가운데 창(modal)
// 프로토타입처럼 어디서든 toast('...'), openSheet(() => <내용/>), openModal(() => <내용/>)로 부른다.
// 상태는 Zustand 저장소(stores/ui.ts의 useUiStore)에 있고, 이 파일에는 여닫는 함수만 둔다.
// 화면에 그리는 컴포넌트(Overlays)는 components/Overlays.tsx에 있다 (컴포넌트와 함수를 한 파일에서 같이 내보내면
// 개발 중 화면 자동 갱신이 잘 안 돼서 나눴다, 코드 리뷰 29번)
import { scrollerOf, viewHeight } from './scrollMode'
import { resetUiStore, useUiStore } from './stores/ui'
import type { Render, ToastAction } from './stores/ui'

/** 화면 위쪽에 알림 글을 2.4초 동안 띄운다. 띄우는 중에 또 부르면 새 글로 바꾸고 시간을 처음부터 다시 잰다.
 *  action을 주면 알림 안에 버튼을 하나 두고(예: 피팅 완성의 [보기]), 누를 시간을 주려고 5초 동안 띄운다 */
export function toast(msg: string, action: ToastAction | null = null) {
  const { toastTimer } = useUiStore.getState()
  if (toastTimer) clearTimeout(toastTimer)
  const timer = setTimeout(() => useUiStore.setState({ toastOn: false, toastTimer: 0 }), action ? 5000 : 2400)
  useUiStore.setState({ toast: msg, toastAction: action, toastOn: true, toastTimer: timer })
}
/** 알림을 바로 닫는다 (알림 안의 버튼을 눌렀을 때) */
export function hideToast() {
  const { toastTimer } = useUiStore.getState()
  if (toastTimer) clearTimeout(toastTimer)
  useUiStore.setState({ toastOn: false, toastTimer: 0 })
}
/** 아래에서 올라오는 창을 연다. tall이면 더 높게. 뒤로가기로 닫을 수 있게 방문 기록에 한 칸을 쌓는다.
 *  r은 컴포넌트로 그려지므로 안에서 훅을 써도 된다 (stores/ui.ts의 Render) */
export function openSheet(r: Render, tall = false) { pushOverlay(); useUiStore.setState({ sheet: r, sheetTall: tall }) }
/** 가운데 창을 연다. cls는 창에 더할 클래스 (예: 옷 크게 보기는 'lb'). 이미 열린 가운데 창이 있으면 내용을 바꾼다 */
export function openModal(r: Render, cls = '') { pushOverlay(); useUiStore.setState({ modal: r, modalCls: cls }) }
/** 가운데 창만 닫는다. 아래 창이 남아 있으면 쌓아 둔 방문 기록 칸은 그대로 둔다 */
export function closeModal() { useUiStore.setState({ modal: null }); if (!anyOpen()) popOverlay() }
/** 아래 창과 가운데 창을 모두 닫는다 */
export function closeAll() { useUiStore.setState({ sheet: null, modal: null }); popOverlay() }
/** 아래 창이나 가운데 창이 하나라도 열려 있는지 */
export const anyOpen = () => { const { sheet, modal } = useUiStore.getState(); return !!(sheet || modal) }
/** 이 내용(r)의 가운데 창이 아직 열려 있는지. 서버 응답을 기다리는 사이 사용자가 창을 닫았거나 다른 창으로 바꿨으면 false.
 *  응답이 늦게 왔을 때 닫힌 창을 다시 열지 않으려고 쓴다 (lightbox.tsx, closetBulk.tsx) */
export const isModalOpen = (r: Render) => useUiStore.getState().modal === r

/* ---------- 뒤로가기로 창 닫기 ----------
   폰에서 창(아래 창·가운데 창)을 연 채로 뒤로가기를 하면, 창만 닫히지 않고 보던 화면까지 이전 화면으로 넘어갔다.
   그래서 창을 열 때 방문 기록에 "같은 주소 + overlay 표시"로 한 칸을 쌓아 두고,
   - 뒤로가기를 누르면 그 한 칸만 빠지면서(주소는 그대로) popstate가 오므로 창만 닫는다.
   - 버튼·바깥 누르기·Esc로 창을 닫으면, 쌓아 둔 칸을 history.back()으로 빼서 다음 뒤로가기가 헛돌지 않게 한다.
   웹(브라우저·폰 사파리)용이다. Capacitor 안드로이드의 하드웨어 뒤로가기 버튼은 @capacitor/app이 필요해서 따로 다룬다 */
let inHist = false // 지금 열린 창 때문에 방문 기록에 한 칸을 쌓아 두었는지
let pending: ReturnType<typeof setTimeout> | 0 = 0 // 창을 닫고 그 칸을 빼려고 기다리는 중인지

/** 창을 열 때: 아직 쌓아 둔 칸이 없으면 같은 주소로 한 칸 쌓는다. 창 위에 창을 열 때는 다시 쌓지 않는다 */
function pushOverlay() {
  // 창을 닫자마자 다시 연 경우(예: 삭제 확인 → 취소 → 크게 보기 다시 열기)는 빼려던 칸을 그대로 다시 쓴다
  if (pending) { clearTimeout(pending); pending = 0; return }
  if (inHist) return
  // 라우터가 쓰는 state(idx 등)는 그대로 두고 overlay 표시만 더해서, 라우터가 화면을 옮긴 걸로 착각하지 않게 한다
  window.history.pushState({ ...window.history.state, overlay: true }, '', window.location.href)
  inHist = true
}

/** 버튼 등으로 창을 닫을 때: 쌓아 둔 칸을 뺀다.
 *  창 안의 버튼이 닫자마자 다른 화면으로 옮기는 경우(closeAll() 뒤 go('/my') 등)가 있어서 바로 빼지 않고 한 박자 기다린다.
 *  그 사이 주소가 바뀌었으면(화면 이동이 일어났으면) 빼지 않는다. 빼면 방금 옮긴 화면이 취소되기 때문 */
function popOverlay() {
  if (!inHist || pending) return
  const href = window.location.href
  pending = setTimeout(() => {
    pending = 0; inHist = false
    if (window.location.href === href && window.history.state?.overlay) window.history.back()
  }, 0)
}

/** 사용자가 뒤로가기를 눌렀을 때: 창이 열려 있으면 창만 닫는다 (주소는 쌓아 둔 칸이 빠진 것이라 그대로) */
export function handleOverlayPopState() {
  if (!inHist || pending) return // 창이 없거나, popOverlay가 스스로 칸을 뺀 경우는 무시
  inHist = false
  useUiStore.setState({ sheet: null, modal: null })
}

/** 화면만 스크롤해서 el을 가운데로 (폰 틀 자체는 움직이지 않게).
 *  스크롤하는 칸은 기기마다 다르다(scrollMode.ts): 화면 칸(.screen)이면 그 칸의 가운데,
 *  페이지 전체면 위쪽 날짜·로고 줄과 하단 탭에 가리지 않는 가운데 자리로 옮긴다 */
export function showIn(el: HTMLElement | null) {
  const scr = scrollerOf(el); if (!el || !scr) return
  const r = el.getBoundingClientRect()
  if (scr === document.scrollingElement) {
    // 페이지 전체 스크롤: 위쪽 줄(.top, sticky)은 위에, 하단 탭(nav, fixed)은 아래에 겹쳐 있어서 그 사이를 보이는 칸으로 본다
    const top = document.querySelector('.top')?.getBoundingClientRect().bottom ?? 0
    const nav = document.querySelector('#nav')?.getBoundingClientRect().top ?? window.innerHeight
    scr.scrollTop += (r.top - top) - (nav - top - r.height) / 2
    return
  }
  const b = scr.getBoundingClientRect()
  scr.scrollTop += (r.top - b.top) - (scr.clientHeight - r.height) / 2
}

/** slideToEnd가 움직이는 시간(ms). 사용자가 내려가는 모습은 보되 기다린다고 느끼지 않을 만큼 짧게 잡았다 */
const SLIDE_MS = 220
/**
 * el이 들어 있는 화면을 맨 아래까지 "슉" 내려 준다 (폰 틀 자체는 움직이지 않게).
 *   스크롤하는 칸은 화면 칸(.screen) 또는 페이지 전체다 (scrollMode.ts의 scrollerOf).
 * - 늘 화면 맨 아래까지 내린다. 예전(slideIn)에는 el의 아래 끝이 화면 아래에 닿을 만큼만 내려서,
 *   하단 탭이 보이는 채로 멈추면 맨 아래 버튼('이 코디 저장하기' 등)이 탭에 가렸다 (11/27 버그).
 *   맨 아래에 닿으면 하단 탭이 다시 나타나지만(Layout.tsx), 화면 아래에 탭 높이만큼 여백(.screen의 padding-bottom)이 있어 가리지 않는다.
 * - 이미 맨 아래면 움직이지 않는다.
 * - 브라우저 기본 부드러운 스크롤(behavior: 'smooth')은 기기마다 속도가 다르고 끝에서 느려져서,
 *   SLIDE_MS 동안 같은 빠르기로 직접 움직인다.
 * - 기기 설정에서 '동작 줄이기'를 켠 사용자에게는 애니메이션 없이 바로 옮긴다.
 */
export function slideToEnd(el: HTMLElement | null) {
  const scr = scrollerOf(el); if (!scr) return
  const from = scr.scrollTop, to = scr.scrollHeight - viewHeight(scr), dist = to - from
  if (dist <= 0) return
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { scr.scrollTop = to; return }
  const start = performance.now()
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / SLIDE_MS)
    scr.scrollTop = from + dist * t
    if (t < 1) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

/* 권한 요청: 웹은 앨범·파일을 열 때 브라우저가 권한을 묻지 않으므로 앱이 먼저 묻고, 허용하면 연다.
   한 번 허용하면 다시 묻지 않음. (카메라는 https에서 브라우저가 직접 묻는다)
   이 창은 앱이 그린 안내 창이라 '허용'을 눌러도 실제 권한이 생기지 않는다. '허용'은 '다음으로 넘어가기'라는 뜻이다.
   위치는 실제 동의를 브라우저·폰의 위치 권한 창(api/region.ts의 fetchRegion이 띄움)에서 받는다. 그 창에는 왜 필요한지가 없어서
   앱이 먼저 이유(시/군/구만 씀)를 알리고, '허용'을 누르면 그 창으로 넘어간다. 거기서 거절하면 fetchRegion이 denied 오류를 준다.
   Capacitor 앱으로 만들 때는 @capacitor/camera의 requestPermissions()로 바꾸면 폰 자체 권한 창이 뜬다 */
const granted = new Set<string>() // 이번에 앱을 켠 동안 안내 창에서 '허용'을 누른 권한 (새로고침하면 다시 묻는다). 실제 권한 허용 여부가 아니다
/** 로그아웃할 때 알림·창과 방문 기록 칸, 허용한 권한 기록을 처음 상태로 (actions.ts의 clearMe가 부른다).
 *  inHist·pending·granted는 화면에 그리지 않는 값이라 저장소가 아니라 이 파일에 둔다 */
export function resetUiState() {
  if (pending) clearTimeout(pending)
  resetUiStore()
  inHist = false; pending = 0; granted.clear()
}
/** 권한마다 창 제목, 기본 설명, '허용 안 함'을 눌렀을 때 알림 */
const PERM = {
  photos: { title: '사진과 파일에 접근하려고 해요', why: '옷 사진을 올리려면 사진 보관함과 파일에 접근해야 해요. 고른 사진만 올라가요.', deny: '접근을 허용해야 사진을 올릴 수 있어요' },
  camera: { title: '카메라에 접근하려고 해요', why: '옷을 바로 찍어 올리려면 카메라에 접근해야 해요.', deny: '접근을 허용해야 사진을 올릴 수 있어요' },
  location: { title: '위치 정보에 접근하려고 해요', why: '오늘 날씨에 맞는 코디를 추천하려고 해요. 시/군/구까지만 쓰고 정확한 위치는 저장하지 않아요.', deny: '위치를 허용하지 않아도 계속할 수 있어요' },
} as const
/** 권한을 묻는 창을 띄우고, 허용하면 go를 부른다. 이미 허용했으면 묻지 않고 바로 go. why를 주면 기본 설명 대신 보여 준다.
 *  onDeny: '허용 안 함'을 눌렀을 때 부른다 (바깥을 눌러 닫거나 화면이 바뀌어 닫힌 것은 답한 게 아니라서 부르지 않는다) */
export function askPermission(kind: keyof typeof PERM, go: () => void, why?: string, onDeny?: () => void) {
  if (granted.has(kind)) return go()
  const p = PERM[kind]
  openModal(() => (
    <>
      <h3>‘Clueless’에서 {p.title}</h3>
      <p className="sub">{why || p.why}</p>
      <div className="row2 mt18">
        <button className="btn" onClick={() => { closeModal(); toast(p.deny); onDeny?.() }}>허용 안 함</button>
        <button className="btn solid" onClick={() => { granted.add(kind); closeModal(); go() }}>허용</button>
      </div>
    </>
  ))
}
