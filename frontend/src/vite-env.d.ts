/// <reference types="vite/client" />
// 이 앱이 읽는 Vite 환경 변수(import.meta.env)의 타입. 값과 설명의 견본은 frontend/.env.example에 있다.
// 환경 변수를 추가하면 여기, .env.example, docs/API_CONVENTION.md의 표를 같이 고친다.

interface ImportMetaEnv {
  /** closet-service 주소. 비우면 같은 출처의 /api로 요청한다 (src/api/client.ts) */
  readonly VITE_CLOSET_API_URL?: string
  /** Google 로그인을 시작할 백엔드 주소(화면 이동용 전체 주소). 비우면 VITE_CLOSET_API_URL, 그것도 비면 http://localhost:8081 (src/api/auth.ts) */
  readonly VITE_CLOSET_LOGIN_URL?: string
  /** 'true'면 closet-service 대신 가짜 데이터를 쓴다. 옷(src/api/items.ts)과 캘린더·저장한 코디(src/api/calendar.ts)가 읽는다 (src/api/client.ts의 MOCK) */
  readonly VITE_MOCK_CLOSET?: string
  /** 카카오 지도 JavaScript 키. 위치를 시/군/구 이름으로 바꿀 때 쓴다. 비우면 위치 권한은 묻고 이름만 가짜 지역 (src/api/region.ts) */
  readonly VITE_KAKAO_JS_KEY?: string
  /** 'true'면 키가 있어도 위치 권한만 묻고 이름은 가짜 지역(서울특별시 마포구)을 쓴다 (src/api/client.ts의 MOCK) */
  readonly VITE_MOCK_REGION?: string
  /** 'true'면 날씨 API(GET /api/weather)를 부르지 않고 가짜 날씨를 쓴다 (src/api/weather.ts) */
  readonly VITE_MOCK_WEATHER?: string
  /** 'true'면 코디 추천·선택 API를 부르지 않고 가짜 추천을 쓴다 (src/api/outfits.ts, client.ts의 MOCK.recommendation) */
  readonly VITE_MOCK_RECOMMENDATION?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
