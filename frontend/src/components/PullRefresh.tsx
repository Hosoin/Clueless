// 당겨서 새로고침 (12/4). 화면 맨 위에서 손가락으로 아래로 끌었다 놓으면 onRefresh를 부른다.
// 왜 직접 만들었나: 브라우저의 당겨서 새로고침은 luxe.css(html,body{overscroll-behavior:none})와 화면 칸의 overscroll-behavior:contain 때문에
// 동작하지 않는다(화면이 고무줄처럼 늘어나 틀이 흔들리지 않게 막아 둔 것). 폰 앱(Capacitor)에는 애초에 브라우저 새로고침이 없다.
// 그래서 다른 사람이 바꾸는 데이터를 보여 주는 화면(커뮤니티 첫 화면·친구 화면)에 이 컴포넌트를 둔다. 다시 받을 데이터는 queries/community.ts.
//
// 쓰는 법: 화면(<section className="screen">)의 맨 처음 자식으로 <PullRefresh onRefresh={...} /> 를 넣는다.
// - 손가락 이벤트는 이 칸이 든 화면(.screen)에서 받는다. 아래 창·가운데 창은 화면 밖(#app의 다른 자식)이라 거기서 끌어도 동작하지 않는다
// - '맨 위인지'는 scrollMode.ts의 scrollerOf로 본다. 모바일 브라우저는 페이지 전체가, 홈 화면 앱·컴퓨터는 화면 칸이 스크롤되기 때문
// - 가로로 넘기는 손짓(커뮤니티 친구 줄)이나 위로 올리는 손짓이면 당기기로 보지 않는다
// - 끈 거리의 절반만큼 이 칸이 늘어나 화면 내용이 함께 내려온다. READY 이상 늘어난 채 놓으면 새로고침, 아니면 다시 접힌다
// - 새로고침 중에는 '새로 불러오는 중'과 도는 표시를 두고, 너무 빨리 끝나도 MIN_SHOW_MS 동안은 보여 줘서 눌렀다는 걸 알 수 있게 한다
// 손가락이 없는 컴퓨터에서는 동작하지 않는다 (브라우저 새로고침을 쓰면 된다).
import { useEffect, useRef, useState } from 'react'
import { scrollerOf } from '../scrollMode'

/** 칸이 이만큼(px) 늘어난 채 놓으면 새로고침한다 */
const READY = 60
/** 칸이 늘어나는 최대 높이(px) */
const MAX = 90
/** 새로고침하는 동안 칸 높이(px) */
const HOLD = 44
/** 끈 거리 중 칸이 늘어나는 비율. 손가락보다 덜 따라와야 당기는 느낌이 난다 */
const RESIST = 0.5
/** 새로고침 표시를 보여 주는 최소 시간(밀리초) */
const MIN_SHOW_MS = 500
/** 새로고침을 기다리는 최대 시간(밀리초). 받는 중에 망이 끊기면 TanStack Query가 망이 돌아올 때까지 멈춰 기다려서(paused)
 *  onRefresh가 끝나지 않는다. 그러면 '새로 불러오는 중'이 계속 보이고 다시 당겨도 무시돼서, 이 시간이 지나면 표시를 접는다 (#224 리뷰 8번).
 *  받기 자체는 멈추지 않고 망이 돌아오면 이어서 받는다 */
const MAX_WAIT_MS = 15_000

/**
 * 당겨서 새로고침 칸.
 * onRefresh: 놓았을 때 부를 함수. 끝나면(성공·실패 모두) 표시를 접는다. 실패 안내는 각 화면의 목록이 한다
 */
export function PullRefresh({ onRefresh }: { onRefresh: () => Promise<unknown> }) {
  const box = useRef<HTMLDivElement>(null)
  /** 지금 칸이 늘어난 높이 (끄는 중) */
  const [pull, setPull] = useState(0)
  /** 새로고침하는 중인지 */
  const [loading, setLoading] = useState(false)
  // 이벤트는 한 번만 걸고, 그 안에서는 최신 onRefresh를 부르도록 ref에 둔다
  const refresh = useRef(onRefresh)
  useEffect(() => { refresh.current = onRefresh })

  useEffect(() => {
    const screen = box.current?.closest('.screen') as HTMLElement | null
    if (!screen) return
    let busy = false // 새로고침 중이면 다시 당겨도 무시
    let tracking = false // 이번 손짓을 지켜보는 중인지 (맨 위에서 시작한 손짓만)
    let decided = false // 아래로 끄는 손짓으로 정해졌는지
    let startX = 0, startY = 0, dist = 0
    let timer = 0
    const atTop = () => (scrollerOf(screen)?.scrollTop ?? 0) <= 0
    const reset = () => { tracking = false; decided = false; dist = 0; setPull(0) }
    const onStart = (e: TouchEvent) => {
      // 당기는 중에 두 번째 손가락이 닿으면(핀치·실수) 당기기를 그만두고 칸을 접는다.
      // 예전에는 tracking만 끄고 칸 높이(pull)를 그대로 둬서, 손을 떼도 onEnd가 일찍 끝나 칸이 열린 채 남았다 (#224 리뷰 1번)
      if (e.touches.length !== 1) { reset(); return }
      tracking = !busy && atTop()
      decided = false; dist = 0
      if (tracking) { startX = e.touches[0].clientX; startY = e.touches[0].clientY }
    }
    const onMove = (e: TouchEvent) => {
      if (!tracking) return
      const dx = e.touches[0].clientX - startX, dy = e.touches[0].clientY - startY
      if (!decided) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return // 아직 방향을 모름
        // 위로 올리거나, 가로로 더 많이 움직이거나, 그새 스크롤이 내려갔으면 당기기가 아니다
        if (dy <= 0 || Math.abs(dx) > dy || !atTop()) { tracking = false; return }
        decided = true
      }
      dist = Math.min(MAX, Math.max(0, dy) * RESIST)
      setPull(dist)
    }
    const onEnd = () => {
      if (!tracking) return
      const go = decided && dist >= READY
      reset()
      if (!go) return
      busy = true; setLoading(true)
      const t0 = Date.now()
      const giveUp = new Promise<void>((done) => { timer = window.setTimeout(done, MAX_WAIT_MS) })
      void Promise.race([refresh.current().catch(() => undefined), giveUp]).finally(() => {
        window.clearTimeout(timer)
        timer = window.setTimeout(() => { busy = false; setLoading(false) }, Math.max(0, MIN_SHOW_MS - (Date.now() - t0)))
      })
    }
    // passive: 스크롤을 막지 않는다 (맨 위에서 아래로 끄는 것은 원래 스크롤되지 않으므로 막을 필요가 없다)
    screen.addEventListener('touchstart', onStart, { passive: true })
    screen.addEventListener('touchmove', onMove, { passive: true })
    screen.addEventListener('touchend', onEnd)
    screen.addEventListener('touchcancel', reset) // 전화가 오는 등 손짓이 끊기면 새로고침하지 않고 접는다
    return () => {
      window.clearTimeout(timer)
      screen.removeEventListener('touchstart', onStart)
      screen.removeEventListener('touchmove', onMove)
      screen.removeEventListener('touchend', onEnd)
      screen.removeEventListener('touchcancel', reset)
    }
  }, [])

  const label = loading ? '새로 불러오는 중' : pull >= READY ? '놓으면 새로고침' : '당겨서 새로고침'
  return (
    // 끄는 중(on)에는 손가락을 바로 따라오게 높이 애니메이션을 끄고, 놓으면 부드럽게 접히거나 HOLD로 바뀐다
    <div ref={box} className={`ptr${pull > 0 ? ' on' : ''}`} style={{ height: loading ? HOLD : pull }} role="status" aria-live="polite">
      {(pull > 0 || loading) && (
        <span className={`ptr-in${loading ? ' busy' : ''}`}>
          {/* 끄는 거리만큼 돌아가는 표시. 새로고침 중에는 계속 돈다 */}
          <i className="ptr-ic" style={loading ? undefined : { transform: `rotate(${pull * 4}deg)` }} aria-hidden="true" />
          {label}
        </span>
      )}
    </div>
  )
}
