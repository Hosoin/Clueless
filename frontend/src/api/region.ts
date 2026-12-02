// 지금 있는 지역(시/도 + 시/군/구) 불러오기. 첫 설정(Onboard.tsx)의 '내 지역' 단계에서 부른다.
//  1. 브라우저 위치 권한(navigator.geolocation)으로 위도·경도를 받는다. https 또는 localhost에서만 동작한다
//  2. 카카오 지도 JavaScript SDK의 좌표 → 행정구역 변환(Geocoder.coord2RegionCode)으로 '서울특별시 마포구' 같은 이름을 얻는다
//  3. 같은 위도·경도를 기상청 단기예보 격자(nx, ny)로 바꾼다. 날씨 API(GET /api/weather?nx&ny, api/weather.ts)가 이 격자를 받는다
//  4. 위도·경도는 이 함수 밖으로 내보내지 않는다. 밖으로 나가는 것은 시/군/구 이름과 격자(5km 칸)뿐이고,
//     상태(세션 저장소의 region)에는 이름만 남긴다 (정확한 위치는 저장하지 않음). 격자는 날씨와 코디 추천 요청에 쓰려고
//     이 기기(localStorage)에만 남긴다 (locate.tsx의 applyRegion·loadGrid, 12/1)
// 카카오 키는 JavaScript 키(VITE_KAKAO_JS_KEY)를 쓴다. 브라우저에 보이도록 만든 키이고, 카카오 콘솔에 등록한 사이트 주소에서만 동작해서
// 공개 저장소·빌드 결과에 보여도 다른 사이트에서는 쓸 수 없다. REST API 키는 어디서나 쓸 수 있어 프론트에 넣지 않는다.
// SDK는 npm 라이브러리가 아니라 버튼을 눌렀을 때 <script>로 한 번만 불러온다 (첫 화면을 무겁게 하지 않으려고)
// 위치 동의: 실제 동의는 1번의 브라우저·폰 위치 권한 창에서 받는다. 앱이 먼저 띄우는 안내 창(ui.tsx의 askPermission('location'))은
// 왜 필요한지 알리는 창일 뿐 권한을 주지 않는다. 그래서 가짜 데이터 상태(VITE_MOCK_REGION=true)이거나 키가 없어도 1번은 그대로 해서
// 실제 권한 창과 거절했을 때의 흐름을 볼 수 있게 하고, 2·3번(지역 이름과 격자)만 MOCK_LOCATED로 바꾼다
import { MOCK, mock } from './client'

/** 불러온 지역. sido: 시/도(예: 서울특별시), sigungu: 시/군/구(예: 마포구). 세종처럼 시/군/구가 없는 곳은 sigungu가 빈 문자열 */
export type Region = { sido: string; sigungu: string }

/** 기상청 단기예보 격자 좌표. 한반도를 5km 칸으로 나눈 번호(nx: 1~149, ny: 1~253). 날씨 API에 그대로 보낸다 */
export type Grid = { nx: number; ny: number }

/** fetchRegion의 결과. region: 화면과 세션 저장소의 region에 쓰는 이름, grid: 날씨를 부를 때만 쓰는 격자 */
export type Located = { region: Region; grid: Grid }

/** 화면에 보여 줄 지역 이름. 시/군/구가 없으면 시/도만 ('세종특별자치시') */
export const regionLabel = (r: Region) => (r.sigungu ? `${r.sido} ${r.sigungu}` : r.sido)

/** 시/도의 영어 이름 (홈 제목 옆 'in Seoul'). 카카오가 주는 이름은 '강원도'·'강원특별자치도'처럼 바뀐 적이 있어서
 *  전체 이름이 아니라 앞 글자로 찾는다. '충청북도'·'충청남도'처럼 앞 두 글자가 같은 곳은 세 글자까지 본다 */
const SIDO_EN: [string, string][] = [
  ['서울', 'Seoul'], ['부산', 'Busan'], ['대구', 'Daegu'], ['인천', 'Incheon'], ['광주', 'Gwangju'], ['대전', 'Daejeon'],
  ['울산', 'Ulsan'], ['세종', 'Sejong'], ['경기', 'Gyeonggi'], ['강원', 'Gangwon'], ['충청북', 'Chungbuk'], ['충청남', 'Chungnam'],
  ['전라북', 'Jeonbuk'], ['전북', 'Jeonbuk'], ['전라남', 'Jeonnam'], ['경상북', 'Gyeongbuk'], ['경상남', 'Gyeongnam'], ['제주', 'Jeju'],
]

/** 지역의 시/도 영어 이름. 목록에 없는 이름이면 null (화면은 문구를 숨긴다) */
export const sidoEnglish = (r: Region) => SIDO_EN.find(([ko]) => r.sido.startsWith(ko))?.[1] ?? null

/**
 * 지역을 불러오지 못한 이유. 화면은 kind로 안내를 고르지 않고 message를 그대로 보여 준다.
 * - denied: 사용자가 브라우저·폰의 위치 권한을 거절함 → 설정에서 켜야 다시 물을 수 있다
 * - insecure: https가 아닌 주소(예: http://192.168.x.x)라 브라우저가 위치를 주지 않음
 * - unavailable: 기기가 위치를 알아내지 못함 (GPS·와이파이 꺼짐 등)
 * - timeout: 위치를 10초 안에 받지 못함
 * - lookup: 카카오 SDK를 불러오지 못했거나, 좌표를 지역 이름으로 바꾸지 못함 (등록 안 된 사이트 주소, 국외 좌표 등)
 */
export class RegionError extends Error {
  kind: 'denied' | 'insecure' | 'unavailable' | 'timeout' | 'lookup'
  constructor(kind: RegionError['kind'], message: string) {
    super(message)
    this.kind = kind
  }
}

/** 카카오 JavaScript 키. 비어 있으면 가짜 데이터로 동작한다 */
const KAKAO_JS_KEY: string = import.meta.env.VITE_KAKAO_JS_KEY ?? ''

/** 가짜 데이터 상태에서 돌려줄 지역. 격자는 기상청이 정한 마포구 격자(59, 127)라서, 이름은 가짜여도 날씨는 실제 마포구 날씨가 온다 */
const MOCK_LOCATED: Located = { region: { sido: '서울특별시', sigungu: '마포구' }, grid: { nx: 59, ny: 127 } }

/** 위치·SDK를 기다리는 시간(밀리초). 넘으면 timeout·lookup으로 알린다 */
const WAIT_MS = 10_000

/* 카카오 지도 SDK 중 이 파일이 쓰는 부분의 타입. SDK가 타입 파일을 주지 않아 쓰는 것만 적는다 */
type KakaoRegionRow = { region_type: 'H' | 'B'; region_1depth_name: string; region_2depth_name: string }
type KakaoMaps = {
  load: (done: () => void) => void
  services: {
    Status: { OK: string }
    Geocoder: new () => { coord2RegionCode: (lng: number, lat: number, done: (rows: KakaoRegionRow[], status: string) => void) => void }
  }
}
declare global { interface Window { kakao?: { maps: KakaoMaps } } }

/** SDK를 불러오는 중이거나 불러온 결과. 여러 번 눌러도 <script>를 한 번만 넣으려고 둔다. 실패하면 비워서 다음에 다시 시도한다 */
let sdk: Promise<KakaoMaps> | null = null

/** 카카오 지도 SDK(services 라이브러리 포함)를 불러온다. autoload=false로 넣고 kakao.maps.load로 준비가 끝난 뒤 쓴다 */
function loadKakao(): Promise<KakaoMaps> {
  if (sdk) return sdk
  sdk = new Promise<KakaoMaps>((ok, fail) => {
    const lookupFail = () => fail(new RegionError('lookup', '지역 이름을 불러오지 못했어요. 잠시 후 다시 해 주세요'))
    const timer = setTimeout(lookupFail, WAIT_MS)
    const ready = () => {
      const maps = window.kakao?.maps
      if (!maps) { clearTimeout(timer); return lookupFail() }
      maps.load(() => { clearTimeout(timer); ok(maps) })
    }
    if (window.kakao?.maps) return ready()
    const s = document.createElement('script')
    s.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(KAKAO_JS_KEY)}&libraries=services&autoload=false`
    s.async = true
    s.onload = ready
    s.onerror = () => { clearTimeout(timer); s.remove(); lookupFail() }
    document.head.appendChild(s)
  })
  sdk.catch(() => { sdk = null }) // 실패한 결과를 남겨 두면 다시 눌러도 계속 실패하므로 비운다
  return sdk
}

/** 저절로 위치를 확인할 때(홈에 들어올 때) 다시 쓰는 '얼마 전에 받은 위치'의 한도: 10분. 시/군/구만 쓰므로 그사이 크게 옮기는 일은 드물고, 배터리·시간을 아낀다 */
const REUSE_POSITION_MS = 10 * 60 * 1000

/**
 * 브라우저에서 지금 위치(위도·경도)를 받는다. 이 요청이 브라우저·폰 자체의 위치 권한 창을 띄운다.
 * - fresh: true면 전에 받아 둔 위치를 쓰지 않고 늘 새로 받는다 (maximumAge 0).
 *   사용자가 직접 '위치 다시 맞추기'를 눌렀을 때 쓴다. 예전에는 늘 10분 안의 위치를 다시 써서,
 *   다른 동네로 옮긴 직후 'in Seoul'을 눌러도 10분 동안 예전 지역(예: 마포구)이 나왔다 (12/2 버그)
 */
function currentPosition(fresh: boolean): Promise<{ lat: number; lng: number }> {
  return new Promise((ok, fail) => {
    // http(로컬 주소 제외)에서는 브라우저가 권한 창 없이 바로 거절하므로, 이유를 알 수 있게 먼저 막는다
    if (!window.isSecureContext || !navigator.geolocation) {
      return fail(new RegionError('insecure', '이 주소에서는 위치를 쓸 수 없어요. https 주소로 열어 주세요'))
    }
    navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (e) => {
        if (e.code === e.PERMISSION_DENIED) fail(new RegionError('denied', '위치 권한이 꺼져 있어요. 브라우저나 폰 설정에서 위치 권한을 켜 주세요'))
        else if (e.code === e.TIMEOUT) fail(new RegionError('timeout', '위치를 확인하는 데 오래 걸려요. 다시 해 주세요'))
        else fail(new RegionError('unavailable', '지금 위치를 알 수 없어요. 위치 서비스가 켜져 있는지 확인해 주세요'))
      },
      // 시/군/구만 쓰므로 정밀한 GPS는 필요 없다 (배터리·시간 절약). 저절로 확인할 때만 10분 안에 받은 위치를 그대로 쓴다
      { enableHighAccuracy: false, timeout: WAIT_MS, maximumAge: fresh ? 0 : REUSE_POSITION_MS },
    )
  })
}

/**
 * 위도·경도를 기상청 단기예보 격자(nx, ny)로 바꾼다. 기상청 단기예보 API 활용 가이드의 변환식(람베르트 정각원추도법)을 그대로 옮겼다.
 * 아래 숫자는 기상청이 정한 지도 기준값이라 바꾸지 않는다 (지구 반경 6371.00877km, 격자 간격 5km, 표준위도 30°·60°, 기준점 위도 38°·경도 126° = 격자 43, 136)
 * - 입력: 위도(lat)·경도(lng), 도 단위
 * - 결과: 정수 격자. 예) 서울 마포구 근처 → 59, 127 / 부산 → 97, 74 근처
 * 한반도 밖 좌표는 격자 범위(1~149, 1~253)를 벗어나고, 그대로 보내면 날씨 API가 400을 준다 (weather.ts가 그 전에 막는다)
 */
export function toGrid(lat: number, lng: number): Grid {
  const RE = 6371.00877 / 5 // 지구 반경을 격자 칸 수로
  const DEG = Math.PI / 180
  const slat1 = 30 * DEG, slat2 = 60 * DEG, olon = 126 * DEG, olat = 38 * DEG
  const XO = 43, YO = 136 // 기준점(위도 38°, 경도 126°)의 격자 위치
  let sn = Math.tan(Math.PI * 0.25 + slat2 * 0.5) / Math.tan(Math.PI * 0.25 + slat1 * 0.5)
  sn = Math.log(Math.cos(slat1) / Math.cos(slat2)) / Math.log(sn)
  let sf = Math.tan(Math.PI * 0.25 + slat1 * 0.5)
  sf = (Math.pow(sf, sn) * Math.cos(slat1)) / sn
  const ro = (RE * sf) / Math.pow(Math.tan(Math.PI * 0.25 + olat * 0.5), sn)
  const ra = (RE * sf) / Math.pow(Math.tan(Math.PI * 0.25 + lat * DEG * 0.5), sn)
  let theta = lng * DEG - olon
  if (theta > Math.PI) theta -= 2 * Math.PI
  if (theta < -Math.PI) theta += 2 * Math.PI
  theta *= sn
  // 기상청 식은 +0.5 후 내림(= 반올림)으로 정수 격자를 만든다
  return { nx: Math.floor(ra * Math.sin(theta) + XO + 0.5), ny: Math.floor(ro - ra * Math.cos(theta) + YO + 0.5) }
}

/** 좌표를 시/도·시/군/구로 바꾼다. 행정동(H) 결과를 먼저 쓰고, 없으면 법정동(B) 결과를 쓴다 (시/군/구는 둘이 같다) */
function toRegion(maps: KakaoMaps, lat: number, lng: number): Promise<Region> {
  return new Promise((ok, fail) => {
    new maps.services.Geocoder().coord2RegionCode(lng, lat, (rows, status) => {
      const row = status === maps.services.Status.OK ? rows.find((r) => r.region_type === 'H') ?? rows[0] : undefined
      if (!row?.region_1depth_name) return fail(new RegionError('lookup', '이 위치의 지역 이름을 찾지 못했어요'))
      ok({ sido: row.region_1depth_name, sigungu: row.region_2depth_name ?? '' })
    })
  })
}

/**
 * 지금 있는 지역을 불러온다. 앱의 권한 안내 창(ui.tsx의 askPermission('location'))에서 '허용'을 누른 뒤에 부른다.
 *   그 '허용'은 다음으로 넘어가겠다는 뜻일 뿐 권한을 주지 않는다 (앱이 그린 창이라서)
 * - 이 함수가 브라우저·폰의 위치 권한 창을 띄운다. 여기서 허용해야 실제로 동의한 것이다
 * - fresh: true면 위치를 늘 새로 받는다 (사용자가 직접 누른 'in Seoul'·'위치 켜기'·첫 설정의 '내 위치 불러오기').
 *   false(기본)면 10분 안에 받은 위치를 다시 쓴다 (홈에 들어올 때 저절로 확인)
 * - 결과: Located. region(시/도, 시/군/구)과 날씨용 격자(grid). 위도·경도는 돌려주지 않는다
 * - 실패하면 RegionError를 던진다. 화면에는 message를 그대로 보여 준다 (권한 거절은 denied)
 * - 가짜 데이터 상태이거나 카카오 키가 없어도 위치 권한은 실제로 묻고, 허용하면 MOCK_LOCATED(마포구 이름·격자)를 돌려준다.
 *   이름이 가짜인데 격자만 실제 위치면 '마포구'라고 쓰고 다른 곳 날씨를 보여 주게 되어, 격자도 마포구로 맞춘다.
 *   권한을 건너뛰면 로컬에서 동의 흐름(허용·거절)을 확인할 수 없어서다
 */
export async function fetchRegion({ fresh = false }: { fresh?: boolean } = {}): Promise<Located> {
  // 위치를 먼저 받는다. SDK를 먼저 불러오면 사용자가 위치를 거절해도 쓸데없이 SDK를 받게 된다
  const { lat, lng } = await currentPosition(fresh)
  if (MOCK.region || !KAKAO_JS_KEY) return mock(MOCK_LOCATED, 300)
  return { region: await toRegion(await loadKakao(), lat, lng), grid: toGrid(lat, lng) }
}
