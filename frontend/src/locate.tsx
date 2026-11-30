// 내 지역(시/도·시/군/구)과 그 지역 날씨를 맞추는 공통 함수. 여러 화면이 같이 쓴다.
//  - autoLocate: 앱에 들어와 홈이 처음 그려질 때 (Home.tsx). 앱을 켤 때마다 한 번이고, 탭을 옮겼다 돌아와서는 다시 하지 않는다
//  - locateNow: 위치를 지금 다시 맞춘다. 지역을 모를 때 위쪽 날씨 칸의 '위치 켜기'(Layout.tsx), 홈 제목 옆 'in Seoul'(Home.tsx)을 누를 때
//  - applyRegion: 지역을 정했을 때 S.region에 넣고 그 위치의 날씨(격자로 부름)를 불러온다 (첫 설정 Onboard.tsx도 씀)
// 위치 권한 흐름 (실제 동의는 브라우저·폰의 위치 권한 창에서 받는다. 앱 안내 창은 이유를 알리는 창일 뿐이다, ui.tsx askPermission)
//  · 아직 허용하지 않음(prompt): 앱 안내 창 → '허용'을 누르면 브라우저·폰 위치 권한 창 → 시/군/구 이름(api/region.ts)
//    앱 안내 창에서 '허용 안 함'을 눌러도 다음에 앱을 켜면 다시 묻는다
//  · 막아 둠(denied): 브라우저가 더는 묻지 않으므로, 설정에서 켜는 방법을 알리는 창을 띄운다
//  · 이미 허용함(granted): 홈에서는 창 없이 조용히 지역과 날씨를 맞춘다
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
registerModuleReset(() => { locating = false; autoTried = false })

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
  fetchWeather(grid).then((w) => { if (S.region === asked) setWeather(w) }).catch(() => { /* 날씨는 그대로 */ })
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

/** 막아 둔(denied) 사람에게 보여 주는 안내 창. 브라우저가 권한 창을 다시 띄우지 않으므로 직접 켜는 방법을 알린다 */
function openLocationBlocked() {
  openModal(() => (
    <>
      <h3>위치 권한이 꺼져 있어요</h3>
      <p className="sub">오늘 날씨에 맞는 코디를 추천하려면 지금 계신 지역(시/군/구)이 필요해요. 브라우저 주소창 왼쪽의 자물쇠나 폰 설정에서 위치를 허용한 뒤 다시 열어 주세요.</p>
      <div className="row2 mt18"><button className="btn solid" onClick={closeModal}>확인</button></div>
    </>
  ))
}

/** 앱 안내 창의 설명. 첫 설정의 '내 지역'과 같은 뜻으로 맞춘다 (ui.tsx의 PERM.location 기본 설명을 날씨 칸에 맞게 바꿈) */
const WHY = '오늘 날씨에 맞는 코디를 추천하려고 지금 계신 지역을 확인해요. 시/군/구까지만 쓰고 정확한 위치는 저장하지 않아요.'

/** 홈이 처음 그려질 때 한 번 부른다 (앱을 켤 때마다). 허용 전이면 권한 창을, 막아 뒀으면 켜는 방법을 띄우고, 허용해 둔 상태면 조용히 지역을 맞춘다 */
export async function autoLocate() {
  if (autoTried || locating || !('geolocation' in navigator)) return
  autoTried = true
  const state = await locPermState()
  if (state === 'granted') return readRegion(true)
  if (state === 'denied') return openLocationBlocked()
  askPermission('location', () => { void readRegion(false) }, WHY)
}

/** 위쪽 날씨 칸의 '위치 켜기'나 홈 제목 옆 'in Seoul'을 눌렀을 때. 막아 뒀으면 켜는 방법을, 아니면 앱 안내 창 → 위치 권한 창 순서로 묻는다.
 *  이미 허용해 뒀으면 브라우저는 다시 묻지 않고 바로 위치를 줘서, 다른 곳으로 옮긴 뒤 다시 맞출 때도 쓴다 */
export async function locateNow() {
  if (locating) return
  if (!('geolocation' in navigator)) return toast('이 기기에서는 위치를 쓸 수 없어요')
  if (await locPermState() === 'denied') return openLocationBlocked()
  askPermission('location', () => { void readRegion(false) }, WHY)
}
