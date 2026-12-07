// 모든 화면을 감싸는 틀: 폰 틀, 위쪽 날짜·로고·날씨, 하단 탭, 알림·창 자리(Overlays).
// 앱이 켜질 때 서버에 로그인 상태를 물어보고(/api/auth/me), 답이 올 때까지는 로고만 보여 준다.
// 화면을 아래로 스크롤하면 하단 탭을 숨기고, 위로 올리면 다시 보여 준다.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router'
import { fetchMe } from '../api/auth'
import { setTodayRecsOwner } from '../todayRecs'
import { errorText } from '../api/error'
import { regionLabel } from '../api/region'
import { locateNow } from '../locate'
import { resetTab, rollDay } from '../actions'
import { prefetchCloset } from '../queries/items'
import { useNotificationStream } from '../queries/notifications'
import { useRefetchOnReturn } from '../queries/refetchOnReturn'
import { useWeather } from '../queries/weather'
import { useClockStore } from '../stores/clock'
import { useSessionStore } from '../stores/session'
import { useViewStore } from '../stores/view'
import { closeAll, toast } from '../ui'
import { Overlays } from './Overlays'
import { FittingWatcher } from './FittingWatcher'
import { setNav } from '../nav'
import { isWinScroll, scrollToTop, viewHeight } from '../scrollMode'
import { CloudIc, PartlyCloudyIc, RainIc, SleetIc, SnowIc, SunIc, TabIcon } from './Icons'

// 하단 탭 순서: [캘린더][옷장][홈(가운데)][커뮤니티][MY]
const TABS = [
  { to: '/calendar', label: '캘린더', icon: 'cal' },
  { to: '/closet', label: '옷장', icon: 'closet' },
  { to: '/', label: '홈', icon: 'home' },
  { to: '/community', label: '커뮤니티', icon: 'com' },
  { to: '/my', label: 'MY', icon: 'my' },
] as const

/** 어떤 탭에 불이 들어올지: 글 보기는 들어온 탭(postFrom), 설정·회원 탈퇴는 MY, 옷 등록은 옷장,
 *  커뮤니티 안의 화면(친구·친구 프로필·코디 부탁 등, /community/...)은 커뮤니티, MY에서 연 친구 화면(/my/friends...)은 MY.
 *  글 보기는 들어온 화면(postFrom)의 탭이다 (친구 프로필에서 연 글이면 그 프로필이 있는 탭) */
function tabOf(path: string, postFrom: string) {
  const p = path.startsWith('/post') ? postFrom : path
  if (p.startsWith('/community')) return '/community'
  if (p.startsWith('/my')) return '/my'
  if (path.startsWith('/post')) return postFrom
  if (path === '/settings' || path === '/withdraw') return '/my'
  if (path === '/upload') return '/closet'
  return path
}

/** 위쪽 날짜 (예: 11. 26 THU). 앱을 켜 둔 채 자정이 지나도 바뀌게, 앱이 켜질 때 한 번이 아니라 그릴 때마다 계산한다.
 *  날짜가 바뀌면 actions.ts의 rollDay()가 오늘 날짜(stores/clock.ts)를 바꾸고, Layout이 그 값을 읽고 있어서 다시 그려진다 */
const todayLabel = () => { const d = new Date(); return `${d.getMonth() + 1}. ${d.getDate()} ${['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][d.getDay()]}` }

/** 폰 틀 + 위쪽 워드마크 + 화면 + 하단 탭 */
/** 위쪽 날씨 칸에 하늘 상태를 보여 주는 모양 (기온 뒤에 붙는다). 기온만 글자로 두고 날씨는 모두 그림으로 보여 준다 (12/2, 11/30에는 맑음·비만 그림이었음).
 *  그림은 다른 선 아이콘처럼 직접 그린 SVG다 (이모지 글자를 쓰지 않는다). 날씨 이름은 화면 읽기용 aria-label(Layout 아래)에 그대로 남는다.
 *  서버 값(closet-service forecastSevice: 하늘 상태 맑음·구름 많음·흐림, 비·눈이 오면 강수 형태 비·비/눈·눈·소나기·빗방울·빗방울/눈날림·눈날림)을 이렇게 나눈다:
 *  - 비/눈·빗방울/눈날림 → 비+눈(SleetIc). '비'가 들어가 있어 비보다 먼저 본다
 *  - 눈·눈날림 → 눈(SnowIc) / 비·소나기·빗방울·'흐리고 비' 등 '비'·'빗'·'소나기'가 들어간 말 → 비(RainIc)
 *  - 맑음 → 해(SunIc) / 구름 많음(띄어 쓰지 않은 구름많음도) → 해+구름(PartlyCloudyIc) / 흐림 → 구름(CloudIc)
 *  - 위에 없는 새 값은 빈칸으로 두지 않으려고 예전처럼 글자로 보여 준다 */
const SkyLabel = ({ sky }: { sky: string }) => {
  const wet = /비|빗|소나기/.test(sky), snow = sky.includes('눈')
  if (wet && snow) return <SleetIc />
  if (snow) return <SnowIc />
  if (wet) return <RainIc />
  if (sky === '맑음') return <SunIc />
  if (sky.includes('구름')) return <PartlyCloudyIc />
  if (sky.includes('흐림')) return <CloudIc />
  return <>, {sky}</>
}

export function Layout() {
  useClockStore((s) => s.today) // 날짜가 바뀌면 위쪽 날짜를 다시 그리려고 읽는다
  const postFrom = useViewStore((s) => s.postFrom)
  const region = useSessionStore((s) => s.region)
  const weather = useWeather()
  const { pathname } = useLocation()
  const nav = useNavigate()
  // 창 안의 버튼처럼 컴포넌트 밖에서 쓰는 go()에 화면 이동 함수를 넘긴다. 그리는 중이 아니라 그린 뒤에 넘긴다 (코드 리뷰 23번).
  // useLayoutEffect라서 화면들의 useEffect보다 먼저 실행돼, 화면이 처음 뜰 때 부르는 go()도 이미 동작한다
  useLayoutEffect(() => { setNav(nav) }, [nav])
  useEffect(() => {
    const timer = window.setInterval(rollDay, 60_000)
    const onVisible = () => { if (document.visibilityState === 'visible') rollDay() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible) }
  }, [])
  // 앱으로 돌아오면 서버 데이터를 다시 받는다: 커뮤니티는 받은 지 30초가 지났으면, 나머지는 5분 넘게 떠나 있었을 때만 (queries/refetchOnReturn.ts, 12/4)
  useRefetchOnReturn()
  // 로그인하면 실시간 알림(SSE) 연결 하나를 열어, 친구 신청·코디 부탁 소식이 오면 관련 목록·상세를 다시 받는다 (queries/notifications.ts, BE #251)
  useNotificationStream()
  const loginOn = pathname === '/login' || pathname === '/onboard'
  const tab = tabOf(pathname, postFrom)
  /** 하단 탭 누르기: 지금 어디에 있든 그 탭의 기본 화면으로 간다 (12/1).
   *  새로고침하지 않고, 열린 창을 닫고(closeAll) 그 탭의 보기 상태만 처음 값으로 돌린 뒤(actions.ts resetTab) 탭 주소로 옮긴다.
   *  예: 홈의 아바타 보기에서 [홈] → 코디 추천 화면, 설정에서 [MY] → MY의 내 게시물.
   *  옷·코디·기록 데이터와 홈에서 맞춰 둔 코디는 그대로다. 같은 화면이면 맨 위로 올린다 */
  const goTab = (to: string) => {
    closeAll()
    resetTab(to)
    if (pathname !== to) nav(to)
    else scrollToTop(phone.current?.querySelector('.screen') ?? null)
  }
  const started = useRef(false)
  const phone = useRef<HTMLDivElement>(null)
  const navRef = useRef<HTMLElement>(null)
  const [navHide, setNavHide] = useState(false)
  const lastY = useRef(0)
  const [ready, setReady] = useState(false) // 로그인 확인이 끝났는지 (끝나기 전에는 로딩 화면)
  useEffect(() => { // 앱을 처음 열면 서버에 로그인했는지 물어보고(GET /api/auth/me) 그 결과로 어디로 갈지 정한다
    if (started.current) return
    started.current = true
    const goLogin = () => { if (pathname !== '/login') { useViewStore.getState().setLoginBack('/'); nav('/login', { replace: true }) } }
    fetchMe().then((me) => {
      if (!me) return goLogin() // 401: 로그인 안 됨 → 로그인 화면
      // 서버의 닉네임을 쓴다. 닉네임이 없으면(null) Google 이름, 그것도 없으면 빈칸으로 둔다.
      // 예전에는 비어 있으면 기존 값을 남겨서, 가짜 데이터의 닉네임('옷장탐험가')이 내 이름처럼 보였다
      const nick = me.nickName ?? me.userName ?? ''
      // 첫 설정을 띄울지는 서버에 저장된 좋아하는 스타일(preferredStyles)이 비었는지로 정한다.
      // 백엔드가 돌려보낸 주소(#/onboard·#/)는 '이번 로그인에서 계정을 만들었는지'만 알려 줘서,
      // 첫 가입 때 첫 설정을 저장하지 않고 나간 계정은 다음 로그인에 #/로 와 첫 설정을 다시 못 했다 (api/auth.ts 주석).
      // 첫 설정을 마치면 스타일을 서버에 저장하므로(Onboard.tsx), 스타일이 있으면 첫 설정을 마친 계정이다
      const needsOnboarding = me.preferredStyles.length === 0
      // 오늘 받은 추천 코디를 이 기기에 계정별로 남기므로 지금 계정을 알려 준다. 다른 계정 것이면 지운다 (todayRecs.ts)
      setTodayRecsOwner(me.id)
      useSessionStore.getState().acceptServerSession(nick, me.preferredStyles)
      // 로그인이 확인되면 바로 내 옷장 목록을 받아 둔다 (12/3). 홈의 [코디 추천받기]가 옷이 0벌이면 추천 서버를 부르지 않고
      // 앱에서 바로 옷 등록을 안내하려고 쓴다 (queries/items.ts의 useClosetCount). 기다리지 않는다: 화면 열기를 늦추지 않으려고
      void prefetchCloset()
      // 첫 설정 전이면 어느 주소로 열렸든 첫 설정으로 보낸다 (옷장 등에서 새로고침해도 첫 설정을 마쳐야 앱을 쓴다)
      if (needsOnboarding) { if (pathname !== '/onboard') nav('/onboard', { replace: true }) }
      // 첫 설정을 마친 계정이 로그인 화면·첫 설정 주소로 열렸으면 홈으로. 그 밖의 화면(옷장 등)에서 새로고침한 경우는 그대로 둔다
      else if (pathname === '/login' || pathname === '/onboard') nav('/', { replace: true })
    }).catch((e) => {
      // 서버에 닿지 못함·10초 안에 응답 없음·서버 오류(5xx)도 앱은 열리도록 로그인 화면으로 보낸다 (가짜 데이터로 둘러볼 수 있다).
      // 다만 '로그인 안 됨(401)'과 달리 서버 문제라서, 왜 로그인 화면이 떴는지 알 수 있게 알림을 띄운다 (API_CONVENTION 3장)
      goLogin(); toast(errorText(e))
    })
      .finally(() => setReady(true))
  }, [nav, pathname])
  // 화면을 옮기면 창을 닫고 탭을 다시 보이고 맨 위로. 페이지 전체가 스크롤되는 기기(모바일 브라우저, scrollMode.ts)는 문서도 맨 위로 올린다
  useEffect(() => { closeAll(); setNavHide(false); lastY.current = 0; if (phone.current) phone.current.scrollTop = 0; if (isWinScroll()) window.scrollTo(0, 0) }, [pathname])
  useEffect(() => { // 아래로 내리면 탭을 숨기고, 위로 올리거나 맨 위에 오면 다시 보여 줌
    const p = phone.current; if (!p) return
    const check = (el: HTMLElement) => {
      const y = el.scrollTop, d = y - lastY.current
      const atEnd = y + viewHeight(el) >= el.scrollHeight - 4 // 맨 아래에선 탭을 다시 보여 줌 (탭 자리로 비워 둔 여백이 빈칸으로 남지 않게)
      if (y < 24 || d < -6 || atEnd) setNavHide(false); else if (d > 6) setNavHide(true)
      lastY.current = y
    }
    // 화면 칸(.screen)이 스크롤될 때: scroll은 버블링이 안 돼서 폰 틀에서 캡처로 받는다 (컴퓨터·홈 화면 앱)
    const onScreen = (e: Event) => { const el = e.target as HTMLElement; if (el.classList?.contains('screen')) check(el) }
    // 페이지 전체가 스크롤될 때: 문서의 scroll은 window로 온다 (모바일 브라우저, scrollMode.ts)
    const onWindow = () => { const el = document.scrollingElement as HTMLElement | null; if (el && isWinScroll()) check(el) }
    p.addEventListener('scroll', onScreen, true); window.addEventListener('scroll', onWindow, { passive: true })
    return () => { p.removeEventListener('scroll', onScreen, true); window.removeEventListener('scroll', onWindow) }
  }, [])
  // 화면 아래 여백과 홈 높이 계산에 쓰도록 탭 높이를 CSS 변수 --navh로 알려 주고, 바뀌면 'navh' 이벤트를 보낸다 (홈이 높이를 다시 맞춤).
  // 실행 조건에 ready가 있어야 한다: 이미 로그인된 상태로 앱을 열면 첫 화면은 로딩 화면이라 탭(<nav>)이 없고,
  // 로딩이 끝나 탭이 생겨도 loginOn은 그대로(false)라 다시 재지 않아서 --navh가 css 기본값 66px에 머물렀다.
  // 아이폰 홈바 여백처럼 탭이 66px보다 크면 홈 아래가 탭에 가렸다
  useEffect(() => {
    const n = navRef.current; if (!n) return
    const set = () => { document.documentElement.style.setProperty('--navh', n.offsetHeight + 'px'); window.dispatchEvent(new Event('navh')) }
    // border-box로 관찰해야 아래 여백(padding)만 바뀌어도 다시 잰다. 홈바 여백(safe-area)은 padding이라 기본값(content-box)으로는 못 잡는다
    set(); const ro = new ResizeObserver(set); ro.observe(n, { box: 'border-box' }); return () => ro.disconnect()
  }, [loginOn, ready])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') closeAll() }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [])
  if (!ready) { // 서버 응답을 기다리는 동안 로그인 화면이나 홈이 잠깐 보였다 사라지지 않게 로고만 보여 준다
    return (
      <div className="phone login-on" id="app" ref={phone}>
        <section className="screen on boot">
          <div className="lg-main"><p className="lg-logo">Clueless</p></div>
        </section>
      </div>
    )
  }
  return (
    <div className={`phone ${loginOn ? 'login-on' : ''}`} id="app" ref={phone}
      onScroll={(e) => { if (e.currentTarget.scrollTop) e.currentTarget.scrollTop = 0 }}
      >{/* 폰 틀(#app)은 절대 움직이지 않게 */}
      {/* 위쪽 날씨 칸: 지역(세션 저장소의 region)을 알면 그 시/군/구의 오늘 날씨(useWeather, 서버 캐시)를 보여 주고(하늘 상태는 모두 그림, SkyLabel. 지역 이름은 화면 읽기용으로만),
          모르면(권한 거절·아직 안 불러옴) '위치 켜기'를 보여 준다. 누르면 위치 권한을 다시 묻는다 (locate.tsx) */}
      {!loginOn && (
        <div className="top">
          <span className="d">{todayLabel()}</span><p className="logo">Clueless</p>
          {region
            ? <span className="w" aria-label={`${regionLabel(region)} 날씨, 최저 ${weather.low}도 최고 ${weather.high}도, ${weather.sky}`}>{weather.low}°/{weather.high}°<SkyLabel sky={weather.sky} /></span>
            : <button className="w wloc" onClick={() => { void locateNow() }}>위치 켜기</button>}
        </div>
      )}
      <Outlet />
      {!loginOn && (
        <nav id="nav" ref={navRef} className={navHide ? 'hide' : ''}>
          {TABS.map((t) => (
            <button key={t.to} className={tab === t.to ? 'on' : ''} onClick={() => goTab(t.to)}>
              <TabIcon name={t.icon} />{t.label}
            </button>
          ))}
        </nav>
      )}
      <Overlays />
      {/* 가상 피팅이 끝났는지 어느 화면에서든 확인하고 알린다 (화면에 그리는 것 없음) */}
      <FittingWatcher />
    </div>
  )
}
