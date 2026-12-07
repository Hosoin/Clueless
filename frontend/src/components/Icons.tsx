// 프로토타입과 같은 선 아이콘. 모두 장식이라 화면 읽기 프로그램에는 숨긴다(aria-hidden). 버튼의 이름은 버튼 쪽 글자나 aria-label이 맡는다
import type { ReactNode } from 'react'

/** 화살표. dir이 음수면 왼쪽(이전), 아니면 오른쪽(다음) */
export const Arrow = ({ dir }: { dir: number }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d={dir < 0 ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} />
  </svg>
)
/** 좋아요 하트. on이면 채운 하트 */
export const Heart = ({ on }: { on: boolean }) => (
  <svg className={`ic ${on ? 'fill' : ''}`} viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" /></svg>
)
/** 댓글 말풍선 */
export const Cmt = () => <svg className="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z" /></svg>
/** 글 저장 책갈피. on이면 채운 책갈피 */
export const SaveIc = ({ on }: { on: boolean }) => (
  <svg className={`ic ${on ? 'fill' : ''}`} viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h12v16l-6-4-6 4z" /></svg>
)
/** 뒤로 가기 (왼쪽 꺾쇠) */
export const Back = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
/** 홈 '추천 코디' 돌리기 버튼의 회전 화살표 */
export const SpinIc = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 0 1 14-5.3L20 9" /><path d="M20 4v5h-5" /><path d="M20 12a8 8 0 0 1-14 5.3L4 15" /><path d="M4 20v-5h5" /></svg>
)
/** 카메라. 옷 등록에서 다시 찍어야 하는 사진 표시 */
/** 스타일 추천 버튼 아이콘: 조절 막대(필터) 모양 */
export const StyleIc = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></svg>

/** 위쪽 날씨 칸의 날씨 그림(해·구름·비·눈)이 같이 쓰는 바깥 틀. 글자 옆에 붙는 작은 그림이라 15px, 기온 숫자와 세로 중심이 맞도록 글자 바닥선 아래로 4px 내리고(verticalAlign. 소수 값은 브라우저가 정수로 맞춰서 정수로 썼다) 왼쪽에 틈을 둔다.
 *  선 두께·끝 모양은 다른 선 아이콘(Arrow)과 같고 색은 글자색을 따른다(currentColor) */
const WeatherSvg = ({ children }: { children: ReactNode }) => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    style={{ verticalAlign: '-4px', marginLeft: 4 }}>{children}</svg>
)
/** 날씨 '맑음' 그림: 동그라미(해)와 둘레의 짧은 햇살 8개 */
export const SunIc = () => (
  <WeatherSvg><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M18.7 5.3l-1.8 1.8M7.1 16.9l-1.8 1.8" /></WeatherSvg>
)
/** 날씨 '비' 그림: 구름 윤곽과 그 아래 비스듬한 빗줄기 3개 */
export const RainIc = () => (
  <WeatherSvg><path d={RAIN_CLOUD} /><path d="M8 17.5l-1 3M12.5 17.5l-1 3M17 17.5l-1 3" /></WeatherSvg>
)
/** 비·눈 그림이 같이 쓰는 위쪽 구름 윤곽. 아래에 빗줄기·눈송이를 그릴 자리를 남기려고 위로 올려 그렸다 */
const RAIN_CLOUD = 'M17.5 14.5H7a4 4 0 0 1-.4-7.98A5.5 5.5 0 0 1 17.2 7.5a3.5 3.5 0 0 1 .3 7z'
/** 눈송이 점. 선 그림 사이에서 눈으로 읽히게 속을 채운 작은 동그라미로 그린다(fill은 글자색) */
const Flake = ({ x, y }: { x: number; y: number }) => <circle cx={x} cy={y} r=".9" style={{ fill: 'currentColor' }} />
/** 날씨 '구름 많음' 그림: 왼쪽 위의 작은 해와, 그 앞을 가리는 구름 (12/2).
 *  구름 속을 바탕색(--ivory)으로 채워 뒤의 해 선이 구름 안으로 비치지 않게 한다. 다크 모드도 바탕색 변수를 따라간다 */
export const PartlyCloudyIc = () => (
  <WeatherSvg>
    <circle cx="8.5" cy="8.5" r="3" /><path d="M8.5 2.5V4M2.5 8.5H4M4.3 4.3l1.05 1.05M12.7 4.3l-1.05 1.05M4.3 12.7l1.05-1.05" />
    <path d="M18 20H10a3.3 3.3 0 0 1-.33-6.58A4.5 4.5 0 0 1 18.3 13.5a3.25 3.25 0 0 1-.3 6.5z" style={{ fill: 'var(--ivory)' }} />
  </WeatherSvg>
)
/** 날씨 '흐림' 그림: 가운데에 놓인 구름 윤곽 하나 (12/2) */
export const CloudIc = () => (
  <WeatherSvg><path d="M17.5 18H7a4 4 0 0 1-.4-7.98A5.5 5.5 0 0 1 17.2 11a3.5 3.5 0 0 1 .3 7z" /></WeatherSvg>
)
/** 날씨 '눈' 그림: 비와 같은 구름 아래 눈송이 점 3개 (12/2) */
export const SnowIc = () => (
  <WeatherSvg><path d={RAIN_CLOUD} /><Flake x={8} y={19} /><Flake x={12.25} y={20.5} /><Flake x={16.5} y={19} /></WeatherSvg>
)
/** 날씨 '비/눈'(진눈깨비) 그림: 구름 아래 빗줄기 2개 사이에 눈송이 점 1개 (12/2) */
export const SleetIc = () => (
  <WeatherSvg><path d={RAIN_CLOUD} /><path d="M8.5 17.5l-1 3M16.5 17.5l-1 3" /><Flake x={12} y={19.5} /></WeatherSvg>
)

/** 위로 펼쳐지는 목록을 알리는 화살표(^). 목록이 열리면 CSS로 뒤집는다 */
export const ChevUp = () => <svg className="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 14l6-6 6 6" /></svg>

export const CameraIc = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
/** 한 바퀴 도는 화살표. 옷 등록에서 실패한 사진 다시 시도 */
export const RetryIc = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 5v6h-6" /></svg>
/** 더하기 */
export const Plus = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4.5v15M4.5 12h15" /></svg>
/* 커뮤니티 (12/2): 친구 화면·코디 부탁에서 쓰는 선 아이콘. 다른 아이콘처럼 선 두께·색은 CSS가 정한다 */
/** 두 사람 (커뮤니티 위쪽 '친구' 버튼) */
export const PeopleIc = () => <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9.5" cy="8.5" r="3.3" /><path d="M3.5 19.5c.7-3.3 3.1-5.5 6-5.5s5.3 2.2 6 5.5" /><path d="M15.5 5.6a3.2 3.2 0 0 1 0 6M17.6 14.3c1.6.8 2.6 2.6 2.9 5.2" /></svg>
/** 돋보기 (친구 찾기 칸) */
export const SearchIc = () => <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6" /><path d="M20 20l-4.5-4.5" /></svg>
/** 오른쪽 꺾쇠 (누르면 다른 화면으로 가는 줄 끝) */
export const NextIc = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
/** 체크 (고른 옷·고른 친구 표시) */
export const CheckIc = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
/** 닫기 X (코디 부탁 쓰기 첫 단계에서 그만두기) */
export const CloseIc = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
/** 옷걸이 (코디 골라 달라고 하기) */
export const HangerIc = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7.5a2 2 0 1 1 2-2c0 1-.8 1.4-1.4 1.8-.4.3-.6.6-.6 1.1v.6" /><path d="M12 9 3.3 15.2c-.8.6-.4 1.8.6 1.8h16.2c1 0 1.4-1.2.6-1.8z" /></svg>
/** 설정 톱니바퀴 */
export const Gear = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
)

// 하단 탭 아이콘
export const TabIcon = ({ name }: { name: 'cal' | 'closet' | 'home' | 'com' | 'my' }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    {name === 'cal' && <><rect x="3.5" y="5" width="17" height="15.5" rx="1.5" /><path d="M3.5 9.5h17M8 3v4M16 3v4" /></>}
    {name === 'closet' && <><path d="M12 7.5a2 2 0 1 1 2-2c0 1-.8 1.4-1.4 1.8-.4.3-.6.6-.6 1.1v.6" /><path d="M12 9 3.3 15.2c-.8.6-.4 1.8.6 1.8h16.2c1 0 1.4-1.2.6-1.8z" /></>}
    {name === 'home' && <path d="M3.5 10.5 12 4l8.5 6.5V20a1 1 0 0 1-1 1H15v-6H9v6H4.5a1 1 0 0 1-1-1z" />}
    {name === 'com' && <><circle cx="9" cy="8" r="3.2" /><path d="M3 19.5c.8-3.2 3.2-5 6-5s5.2 1.8 6 5" /><circle cx="16.5" cy="9" r="2.6" /><path d="M16.5 14c2.3 0 4 1.4 4.5 4" /></>}
    {name === 'my' && <><circle cx="12" cy="8.5" r="4" /><path d="M4.5 20.5c1.2-3.8 4.2-5.5 7.5-5.5s6.3 1.7 7.5 5.5" /></>}
  </svg>
)
