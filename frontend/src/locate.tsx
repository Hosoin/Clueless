// 내 지역(시/도·시/군/구)과 그 지역 날씨를 맞추는 공통 함수. 여러 화면이 같이 쓴다.
//  - autoLocate: 앱에 들어와 홈이 처음 그려질 때 (Home.tsx). 앱을 켤 때마다 한 번이고, 탭을 옮겼다 돌아와서는 다시 하지 않는다
//  - locateNow: 위치를 지금 다시 맞춘다. 지역을 모를 때 위쪽 날씨 칸의 '위치 켜기'(Layout.tsx), 홈 제목 옆 'in Seoul'(Home.tsx)을 누를 때
//  - applyRegion: 지역을 정했을 때 세션 저장소(stores/session.ts)에 지역·격자를 넣고 그 위치의 날씨를 미리 받는다 (첫 설정 Onboard.tsx도 씀).
//    날씨는 서버 데이터라 TanStack Query 캐시(queries/weather.ts의 useWeather)에 들어가고, 위쪽 날씨 칸과 홈이 그 훅으로 읽는다
// 위치 권한 흐름 (실제 동의는 브라우저·폰의 위치 권한 창에서 받는다. 앱 안내 창은 이유를 알리는 창일 뿐이다, ui.tsx askPermission)
//  · 아직 허용하지 않음(prompt): 앱 안내 창 → '허용'을 누르면 브라우저·폰 위치 권한 창 → 시/군/구 이름(api/region.ts)
//  · 막아 둠(denied): 브라우저가 더는 묻지 않으므로, 설정에서 켜는 방법을 알리는 창을 띄운다
//  · 이미 허용함(granted): 홈에서는 창 없이 조용히 지역과 날씨를 맞춘다
// 처음 한 번만 묻기 (12/1 요청: 껐다 켤 때마다 권한 창이 떠서 불편함)
//  아이폰 Safari·홈 화면 앱은 한 번 허용해도 브라우저가 'granted'로 기억하지 않아, 예전에는 앱을 켤 때마다 앱 안내 창이 다시 떴다.
//  그래서 앱이 '답했는지'를 기기에 기억한다.
//  · 홈이 저절로 묻는 것(autoLocate)은 처음 접속 때 한 번뿐이다. 사용자가 창에 답하면('허용'·'허용 안 함'·'확인') 다시는 저절로 묻지 않는다.
//    답하지 않고 닫혔으면(화면이 바뀜 등) 답한 게 아니라서 다음에 켤 때 다시 묻는다
//  · '허용'을 눌렀으면 그 뒤로는 앱을 켤 때마다 창 없이 알아서 위치를 읽어 지역·날씨를 맞춘다.
//    다만 폰이 위치 허용을 기억하지 않는 기기(아이폰 Safari 등)는 브라우저·폰 자체 권한 창이 뜰 수 있다. 이 창은 앱이 막을 수 없다
//  · 위치를 읽는 동안에는 1시간 안에 맞춰 둔 지역·날씨를 먼저 보여 준다 (기기에 남기는 건 시/군/구 이름과 날씨뿐, 위치·격자는 남기지 않음)
//  · '허용 안 함'을 눌렀거나 막아 뒀으면 다시 묻지 않는다. 위쪽 '위치 켜기'·홈 'in Seoul'을 직접 누르면(locateNow) 그때 묻는다
//  · 로그아웃하면 이 기록을 모두 지워, 다음 사람에게는 처음처럼 묻는다
// 시/군/구를 BE로 보내야 해서 지역은 세션 저장소의 region 하나로 정한다. 홈 제목 옆 'in Seoul'도 그 시/도를 영어로 보여 준다
// (예전에는 주요 도시 11곳 중 가장 가까운 곳을 따로 골랐다).
// 컴포넌트와 함수를 한 파일에서 같이 내보내지 않는 규칙에 따라, 여기에는 창을 여는 함수만 두고 컴포넌트는 내보내지 않는다
import { RegionError, fetchRegion, regionLabel, type Grid, type Located, type Region } from './api/region'
import { fetchWeather } from './api/weather'
import type { Weather } from './api/weather'
import { queryClient } from './queries/client'
import { WEATHER_STALE_MS, weatherKey } from './queries/weather'
import { useSessionStore } from './stores/session'
import { askPermission, closeModal, openModal, toast } from './ui'

/** 위치를 읽는 중인지 (연타 막기) */
let locating = false
/** 이번에 앱을 켠 동안 홈에서 저절로 위치를 확인했는지. 새로고침하거나 앱을 다시 켜면 false로 돌아가 다시 확인한다.
 *  로그아웃해도 되돌린다: 다음 사람이 홈에 들어오면 다시 물어야 해서 (로그아웃하면 세션 저장소의 지역도 비워진다) */
let autoTried = false
/** 로그아웃할 때 (actions.ts의 clearMe): 위치 확인 기록과 이 기기에 남긴 지역·날씨·격자를 지운다.
 *  locating·autoTried는 화면에 그리지 않는 값이라 저장소가 아니라 이 파일에 둔다 */
export function resetLocate() {
  locating = false; autoTried = false
  try { [ANSWERED, ALLOWED, LAST, GRID].forEach((k) => localStorage.removeItem(k)) } catch { /* 저장소를 못 쓰면 지울 것도 없음 */ }
}

/** 지난 지역·날씨를 먼저 보여 줄 수 있는 시간: 1시간 (그보다 오래된 날씨는 틀릴 수 있어 쓰지 않는다) */
const LAST_FOR_MS = 60 * 60 * 1000
/** 기기에 남기는 값의 이름 (localStorage). 위치 창에 답한 적 있는지 / 앱 안내 창에서 '허용'을 누른 적 있는지 / 마지막으로 맞춘 지역·날씨와 그 시각 /
 *  마지막으로 맞춘 지역의 기상청 격자(코디 추천 요청에 보낸다, 12/1).
 *  'clueless.locAsked'는 예전 다른 뜻으로 쓰던 이름이라(아래에서 지움) 겹치지 않게 새 이름을 쓴다 */
const ANSWERED = 'clueless.locAnswered', ALLOWED = 'clueless.locAllowed', LAST = 'clueless.lastRegion', GRID = 'clueless.grid'
/** 저장소 읽기·쓰기. 사생활 보호 모드 등으로 못 쓰면 읽기는 null, 쓰기는 그냥 넘어간다 (그때는 예전처럼 앱을 켤 때마다 묻는다) */
const load = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const save = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* 못 쓰면 다음에 다시 묻는다 */ } }
/**
 * 기기에 남겨 둔 격자(마지막으로 맞춘 지역). 코디 추천 요청(api/outfits.ts의 recommendOutfit)에 보낼 때 쓴다.
 * 위치를 맞춘 적이 없거나, 값이 깨졌거나 범위(nx 1~149, ny 1~253, 정수) 밖이면 null
 */
export function loadGrid(): Grid | null {
  try {
    const g = JSON.parse(load(GRID) ?? 'null') as Partial<Grid> | null
    const ok = (v: unknown, max: number) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max
    return g && ok(g.nx, 149) && ok(g.ny, 253) ? { nx: g.nx as number, ny: g.ny as number } : null
  } catch { return null }
}
/** 위치 창에 답했다고 남긴다 (이제 홈이 저절로 묻지 않는다) */
const markAnswered = () => save(ANSWERED, '1')
/**
 * 홈이 아닌 곳(첫 설정의 '내 위치 불러오기')에서 위치 안내 창에 답했을 때 홈과 같은 기록을 남긴다 (코드 리뷰 12/1 2번).
 * 남기지 않으면 첫 설정에서 '허용 안 함'을 누른 사람도 홈에 오자마자 같은 창을 또 보고,
 * 폰에서 위치를 막아 둔 사람에게는 '위치 권한이 꺼져 있어요' 창이 떴다.
 * allowed: 앱 안내 창에서 '허용'을 눌렀으면 true (다음부터 홈이 창 없이 조용히 위치를 맞춘다. askWithWhy와 같은 기록)
 */
export function rememberLocationAnswer(allowed: boolean) {
  markAnswered()
  if (allowed) save(ALLOWED, '1')
}
/** 지금 홈 화면인지 (HashRouter라 주소의 # 뒤를 본다) */
const onHome = () => ['', '/'].includes(location.hash.replace(/^#/, ''))
/** 지금으로부터 1시간 안의 시각인지 */
const withinHour = (at: number) => Number.isFinite(at) && Date.now() - at >= 0 && Date.now() - at < LAST_FOR_MS

/** 1시간 안에 맞춰 둔 지역·날씨가 있으면 화면에 먼저 넣는다. 위치를 새로 읽는 동안 '위치 켜기'·처음 날씨가 보이지 않게,
 *  또 폰 권한 창에서 거절해 위치를 못 읽었을 때도 지난 값이 남게 한다 */
function restoreLast() {
  try {
    const last = JSON.parse(load(LAST) ?? 'null') as { at: number; region: Region | null; weather: Weather } | null
    const grid = loadGrid()
    if (!last || !grid || !withinHour(last.at) || !last.region?.sido || typeof last.weather?.now !== 'number') return
    useSessionStore.getState().setLocation(last.region, grid)
    // 지난 날씨를 그 격자의 캐시에 넣는다. 받은 시각(updatedAt)을 그때로 적어서, 30분이 지났으면 화면이 열릴 때 새로 받는다
    queryClient.setQueryData(weatherKey(grid), last.weather, { updatedAt: last.at })
  } catch { /* 값이 깨졌으면 쓰지 않는다 */ }
}
/** 지역과 그 날씨를 다 맞췄을 때 기기에 남긴다 (restoreLast가 씀). 날씨를 받은 뒤에만 부른다 (applyRegion) */
function saveLast(region: Region, weather: Weather) {
  save(LAST, JSON.stringify({ at: Date.now(), region, weather }))
}

// 예전 홈 'in Seoul'이 기기에 남긴 값. 이제 읽지 않으므로 남아 있으면 지운다 (기기에 쓸모없는 값을 남기지 않게)
try { ['clueless.place', 'clueless.locAsked'].forEach((k) => localStorage.removeItem(k)) } catch { /* 저장소를 못 쓰면 지울 것도 없음 */ }

/** 브라우저가 알려 주는 위치 권한 상태: granted(이미 허용) / prompt(아직 안 정함) / denied(막아 둠).
 *  지원하지 않는 브라우저(예전 Safari 등)는 prompt로 본다 (안내 창을 띄우고, 이미 허용했으면 브라우저가 묻지 않고 바로 위치를 준다) */
const locPermState = async (): Promise<PermissionState> =>
  (await navigator.permissions?.query({ name: 'geolocation' }).then((r) => r.state).catch(() => 'prompt' as const)) ?? 'prompt'

/**
 * 지역 이름과 격자(grid)를 세션 저장소에 넣고, 그 격자의 날씨를 미리 받아 캐시에 넣는다 (위쪽 날씨 칸이 useWeather로 읽음).
 * 격자는 이 기기(localStorage 'clueless.grid')에도 남긴다. 날씨와 코디 추천 요청(api/outfits.ts)에 보낸다 (12/1).
 * 격자는 5km 칸 번호라 시/군/구 이름과 비슷한 정도의 정보다. 위도·경도는 남기지 않는다.
 * 날씨 캐시는 격자마다 따로라서, 받는 사이 다른 지역으로 바뀌어도 늦게 온 날씨가 새 지역에 섞이지 않는다.
 * 날씨를 못 받으면 알림은 띄우지 않는다 (지역은 맞게 바뀌었으므로)
 */
export function applyRegion({ region, grid }: Located) {
  useSessionStore.getState().setLocation(region, grid)
  save(GRID, JSON.stringify({ nx: grid.nx, ny: grid.ny }))
  queryClient.fetchQuery({ queryKey: weatherKey(grid), queryFn: () => fetchWeather(grid), staleTime: WEATHER_STALE_MS })
    .then((w) => saveLast(region, w)).catch(() => { /* 날씨는 처음 값 그대로 */ })
}

/** 위치를 읽어 지역과 날씨를 맞춘다. quiet면(홈이 저절로 확인할 때) 지역이 바뀌었을 때만 알리고, 실패해도 알리지 않는다.
 *  quiet가 아니면 사용자가 직접 누른 것이라 10분 안에 받아 둔 위치를 쓰지 않고 새로 받는다 (옮긴 직후에도 바로 새 지역이 나오게) */
async function readRegion(quiet: boolean) {
  if (locating) return
  locating = true
  try {
    const now = useSessionStore.getState().region
    const before = now && regionLabel(now)
    const located = await fetchRegion({ fresh: !quiet })
    applyRegion(located)
    const label = regionLabel(located.region)
    if (!quiet || before !== label) toast(`${label} 날씨로 맞췄어요`)
  } catch (e) {
    if (!quiet) toast(e instanceof RegionError ? e.message : '위치를 찾지 못했어요. 잠시 뒤 다시 해 주세요')
  } finally {
    locating = false
  }
}

/** 막아 둔(denied) 사람에게 보여 주는 안내 창. 브라우저가 권한 창을 다시 띄우지 않으므로 직접 켜는 방법을 알린다.
 *  onOk: '확인'을 눌렀을 때 부른다 (홈이 저절로 띄웠을 때 물은 시각을 남기려고) */
function openLocationBlocked(onOk?: () => void) {
  openModal(() => (
    <>
      <h3>위치 권한이 꺼져 있어요</h3>
      <p className="sub">오늘 날씨에 맞는 코디를 추천하려면 지금 계신 지역(시/군/구)이 필요해요. 브라우저 주소창 왼쪽의 자물쇠나 폰 설정에서 위치를 허용한 뒤 다시 열어 주세요.</p>
      <div className="row2 mt18"><button className="btn solid" onClick={() => { closeModal(); onOk?.() }}>확인</button></div>
    </>
  ))
}

/** 앱 안내 창의 설명. 첫 설정의 '내 지역'과 같은 뜻으로 맞춘다 (ui.tsx의 PERM.location 기본 설명을 날씨 칸에 맞게 바꿈) */
const WHY = '오늘 날씨에 맞는 코디를 추천하려고 지금 계신 지역을 확인해요. 시/군/구까지만 쓰고 정확한 위치는 저장하지 않아요.'

/** 앱 안내 창을 띄운다. '허용'을 누르면 기억해 두고(다음부터 안내 창 생략) 위치를 읽는다. onAnswer: '허용'·'허용 안 함' 어느 쪽이든 답하면 부른다 */
const askWithWhy = (onAnswer?: () => void) => askPermission('location', () => { save(ALLOWED, '1'); onAnswer?.(); void readRegion(false) }, WHY, onAnswer)

/** 홈이 처음 그려질 때 한 번 부른다 (앱을 켤 때마다).
 *  허용해 둔 상태(브라우저가 granted로 알려 주거나, 앱 안내 창에서 '허용'을 누른 적 있음)면 창 없이 알아서 지역·날씨를 맞춘다.
 *  아직 답한 적이 없을 때만 묻는다: 막아 뒀으면 켜는 방법을, 처음이면 앱 안내 창을 띄운다. 답한 뒤에는 다시 묻지 않는다 */
export async function autoLocate() {
  if (autoTried || locating || !('geolocation' in navigator)) return
  autoTried = true
  const state = await locPermState()
  // 앱을 열면 로그인 확인 중에 홈이 잠깐 그려졌다가 로그인 화면으로 넘어갈 수 있다. 그때 띄운 창은 화면이 바뀌며 바로 닫혀서
  // 사용자는 보지도 못한다. 홈을 떠났으면 묻지 않고, 다음에 홈이 그려질 때 다시 확인한다
  if (!onHome()) { autoTried = false; return }
  // 허용해 뒀으면: 지난 값을 먼저 보여 주고 조용히 새로 맞춘다 (나중에 폰 설정에서 막았으면 위치를 못 읽고 조용히 끝난다)
  if (state === 'granted' || load(ALLOWED)) { restoreLast(); return readRegion(true) }
  if (load(ANSWERED)) return // '허용 안 함'·막아 둠에 이미 답했으면 다시 묻지 않는다
  if (state === 'denied') return openLocationBlocked(markAnswered)
  askWithWhy(markAnswered)
}

/** 위쪽 날씨 칸의 '위치 켜기'나 홈 제목 옆 'in Seoul'을 눌렀을 때 (사용자가 직접 눌렀으니 앞서 거절했어도 다시 묻는다).
 *  막아 뒀으면 켜는 방법을, 안내 창에서 허용한 적이 있으면 바로 위치를, 아니면 앱 안내 창 → 위치 권한 창 순서로 묻는다.
 *  이미 허용해 뒀으면 브라우저는 다시 묻지 않고 바로 위치를 줘서, 다른 곳으로 옮긴 뒤 다시 맞출 때도 쓴다 */
export async function locateNow() {
  if (locating) return
  if (!('geolocation' in navigator)) return toast('이 기기에서는 위치를 쓸 수 없어요')
  if (await locPermState() === 'denied') return openLocationBlocked()
  if (load(ALLOWED)) return readRegion(false) // 안내 창에서 허용한 적이 있으면 이유는 이미 알렸으니 바로 위치를 읽는다
  askWithWhy(markAnswered)
}
