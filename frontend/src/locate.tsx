// 내 지역(시/도·시/군/구)과 그 지역 날씨를 맞추는 공통 함수. 여러 화면이 같이 쓴다.
//  - autoLocate: 앱에 들어와 홈이 처음 그려질 때 (Home.tsx). 앱을 켤 때마다 한 번이고, 탭을 옮겼다 돌아와서는 다시 하지 않는다
//  - locateNow: 위치를 지금 다시 맞춘다. 지역을 모를 때 위쪽 날씨 칸의 '위치 켜기'(Layout.tsx), 홈 제목 옆 'in Seoul'(Home.tsx)을 누를 때
//  - applyRegion: 지역을 정했을 때 S.region에 넣고 그 위치의 날씨(격자로 부름)를 불러온다 (첫 설정 Onboard.tsx도 씀)
// 위치 권한 흐름 (실제 동의는 브라우저·폰의 위치 권한 창에서 받는다. 앱 안내 창은 이유를 알리는 창일 뿐이다, ui.tsx askPermission)
//  · 아직 허용하지 않음(prompt): 앱 안내 창 → '허용'을 누르면 브라우저·폰 위치 권한 창 → 시/군/구 이름(api/region.ts)
//  · 막아 둠(denied): 브라우저가 더는 묻지 않으므로, 설정에서 켜는 방법을 알리는 창을 띄운다
//  · 이미 허용함(granted): 홈에서는 창 없이 조용히 지역과 날씨를 맞춘다
// 앱을 켤 때 묻는 횟수 줄이기 (12/1 요청: 껐다 켤 때마다 권한 창이 떠서 불편함)
//  아이폰 Safari·홈 화면 앱은 한 번 허용해도 브라우저가 'granted'로 기억하지 않아 앱을 켤 때마다 다시 묻는다. 그래서 앱이 직접 횟수를 줄인다.
//  · 홈이 저절로 묻는 것(autoLocate)은 1시간에 한 번만 한다 (ASK_EVERY_MS). 사용자가 창에 답했을 때('허용'·'허용 안 함'·'확인')부터 잰다.
//    답하지 않고 닫혔으면(화면이 바뀜 등) 다음에 켤 때 다시 묻는다. 그 사이에 다시 켜면 묻지 않고,
//    1시간 안에 맞춰 둔 지역·날씨가 있으면 그것을 그대로 보여 준다 (기기에 남기는 건 시/군/구 이름과 날씨뿐, 위치·격자는 남기지 않음)
//  · 앱 안내 창에서 한 번 '허용'을 눌렀으면 다음부터는 안내 창 없이 바로 위치를 읽는다 (필요하면 브라우저 권한 창만 뜬다)
//  · 사용자가 직접 '위치 켜기'·'in Seoul'을 누른 것(locateNow)은 시간과 상관없이 바로 묻는다
//  · 로그아웃하면 이 기록을 모두 지워, 다음 사람에게는 처음처럼 묻는다
// 시/군/구를 BE로 보내야 해서 지역은 S.region 하나로 정한다. 홈 제목 옆 'in Seoul'도 S.region의 시/도를 영어로 보여 준다
// (예전에는 주요 도시 11곳 중 가장 가까운 곳을 따로 골랐다).
// 컴포넌트와 함수를 한 파일에서 같이 내보내지 않는 규칙에 따라, 여기에는 창을 여는 함수만 두고 컴포넌트는 내보내지 않는다
import { RegionError, fetchRegion, regionLabel, type Located } from './api/region'
import { fetchWeather } from './api/weather'
import { S, registerModuleReset, setRegion, setWeather } from './store'
import { askPermission, closeModal, openModal, toast } from './ui'

/** 위치를 읽는 중인지 (연타 막기) */
let locating = false
/** 이번에 앱을 켠 동안 홈에서 저절로 위치를 확인했는지. 새로고침하거나 앱을 다시 켜면 false로 돌아가 다시 확인한다.
 *  로그아웃해도 되돌린다: 다음 사람이 홈에 들어오면 다시 물어야 해서 (로그아웃하면 S.region도 비워진다) */
let autoTried = false
registerModuleReset(() => {
  locating = false; autoTried = false
  try { [ASKED_AT, ALLOWED, LAST].forEach((k) => localStorage.removeItem(k)) } catch { /* 저장소를 못 쓰면 지울 것도 없음 */ }
})

/** 홈이 저절로 위치 권한을 묻는 간격: 1시간 */
const ASK_EVERY_MS = 60 * 60 * 1000
/** 기기에 남기는 값의 이름 (localStorage). 마지막으로 저절로 물은 시각 / 앱 안내 창에서 '허용'을 누른 적 있는지 / 마지막으로 맞춘 지역·날씨와 그 시각 */
const ASKED_AT = 'clueless.locAskedAt', ALLOWED = 'clueless.locAllowed', LAST = 'clueless.lastRegion'
/** 저장소 읽기·쓰기. 사생활 보호 모드 등으로 못 쓰면 읽기는 null, 쓰기는 그냥 넘어간다 (그때는 예전처럼 앱을 켤 때마다 묻는다) */
const load = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const save = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* 못 쓰면 다음에 다시 묻는다 */ } }
/** 저절로 물은 시각을 지금으로 남긴다 (여기서부터 1시간 동안은 저절로 묻지 않는다) */
const markAsked = () => save(ASKED_AT, String(Date.now()))
/** 지금 홈 화면인지 (HashRouter라 주소의 # 뒤를 본다) */
const onHome = () => ['', '/'].includes(location.hash.replace(/^#/, ''))
/** 지금으로부터 1시간 안의 시각인지 */
const withinHour = (at: number) => Number.isFinite(at) && Date.now() - at >= 0 && Date.now() - at < ASK_EVERY_MS

/** 1시간 안에 맞춰 둔 지역·날씨가 있으면 화면에 다시 넣는다 (위치를 새로 읽지 않으므로 권한 창도 뜨지 않는다) */
function restoreLast() {
  try {
    const last = JSON.parse(load(LAST) ?? 'null') as { at: number; region: typeof S.region; weather: typeof S.weather } | null
    if (!last || !withinHour(last.at) || !last.region?.sido || typeof last.weather?.now !== 'number') return
    setRegion(last.region); setWeather(last.weather)
  } catch { /* 값이 깨졌으면 쓰지 않는다 */ }
}
/** 지역과 그 날씨를 다 맞췄을 때 기기에 남긴다 (restoreLast가 씀). 날씨를 받은 뒤에만 부른다 (applyRegion) */
function saveLast() {
  if (S.region) save(LAST, JSON.stringify({ at: Date.now(), region: S.region, weather: S.weather }))
}

// 예전 홈 'in Seoul'이 기기에 남긴 값. 이제 읽지 않으므로 남아 있으면 지운다 (기기에 쓸모없는 값을 남기지 않게)
try { ['clueless.place', 'clueless.locAsked'].forEach((k) => localStorage.removeItem(k)) } catch { /* 저장소를 못 쓰면 지울 것도 없음 */ }

/** 브라우저가 알려 주는 위치 권한 상태: granted(이미 허용) / prompt(아직 안 정함) / denied(막아 둠).
 *  지원하지 않는 브라우저(예전 Safari 등)는 prompt로 본다 (안내 창을 띄우고, 이미 허용했으면 브라우저가 묻지 않고 바로 위치를 준다) */
const locPermState = async (): Promise<PermissionState> =>
  (await navigator.permissions?.query({ name: 'geolocation' }).then((r) => r.state).catch(() => 'prompt' as const)) ?? 'prompt'

/**
 * 지역 이름을 S.region에 넣고, 같은 위치의 격자(grid)로 날씨를 불러와 S.weather에 넣는다.
 * 격자는 S에 두지 않는다 (S.region에는 이름만, 정확한 위치에 가까운 값은 저장하지 않으려고). 날씨를 부를 때만 쓴다.
 * 날씨를 받는 사이 다른 지역으로 바뀌었거나 로그아웃했으면(S.region이 다름) 늦게 온 날씨는 버린다.
 * 날씨를 못 받으면 지금 날씨를 그대로 둔다 (지역은 맞게 바뀌었으므로 알림은 띄우지 않는다)
 */
export function applyRegion({ region, grid }: Located) {
  setRegion(region)
  const asked = S.region
  fetchWeather(grid).then((w) => { if (S.region === asked) { setWeather(w); saveLast() } }).catch(() => { /* 날씨는 그대로 */ })
}

/** 위치를 읽어 지역과 날씨를 맞춘다. quiet면(홈이 저절로 확인할 때) 지역이 바뀌었을 때만 알리고, 실패해도 알리지 않는다 */
async function readRegion(quiet: boolean) {
  if (locating) return
  locating = true
  try {
    const before = S.region && regionLabel(S.region)
    const located = await fetchRegion()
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
 *  허용해 둔 상태(granted)면 창 없이 조용히 지역을 맞춘다. 그 밖에는 1시간에 한 번만 묻고, 그 사이에는 묻지 않고 지난 지역·날씨를 보여 준다.
 *  물을 때: 막아 뒀으면 켜는 방법을, 안내 창에서 허용한 적이 있으면 안내 창 없이 바로 위치를, 처음이면 안내 창을 띄운다 */
export async function autoLocate() {
  if (autoTried || locating || !('geolocation' in navigator)) return
  autoTried = true
  const state = await locPermState()
  // 앱을 열면 로그인 확인 중에 홈이 잠깐 그려졌다가 로그인 화면으로 넘어갈 수 있다. 그때 띄운 창은 화면이 바뀌며 바로 닫혀서
  // 사용자는 보지도 못한다. 홈을 떠났으면 묻지 않고, 다음에 홈이 그려질 때 다시 확인한다
  if (!onHome()) { autoTried = false; return }
  if (state === 'granted') return readRegion(true)
  if (withinHour(Number(load(ASKED_AT)))) return restoreLast()
  if (state === 'denied') return openLocationBlocked(markAsked)
  if (load(ALLOWED)) { markAsked(); return readRegion(true) }
  askWithWhy(markAsked)
}

/** 위쪽 날씨 칸의 '위치 켜기'나 홈 제목 옆 'in Seoul'을 눌렀을 때 (1시간 제한 없이 바로). 막아 뒀으면 켜는 방법을, 아니면 앱 안내 창 → 위치 권한 창 순서로 묻는다.
 *  이미 허용해 뒀으면 브라우저는 다시 묻지 않고 바로 위치를 줘서, 다른 곳으로 옮긴 뒤 다시 맞출 때도 쓴다 */
export async function locateNow() {
  if (locating) return
  if (!('geolocation' in navigator)) return toast('이 기기에서는 위치를 쓸 수 없어요')
  if (await locPermState() === 'denied') return openLocationBlocked()
  if (load(ALLOWED)) return readRegion(false) // 안내 창에서 허용한 적이 있으면 이유는 이미 알렸으니 바로 위치를 읽는다
  askWithWhy(markAsked) // 직접 눌러 답했어도 1시간 동안은 저절로 다시 묻지 않는다
}
