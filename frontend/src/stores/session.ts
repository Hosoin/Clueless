// 로그인한 사람에 대한 상태: 로그인 여부, 첫 설정 진행, 내 프로필, 추천 취향, 내 지역. Zustand 저장소다.
// - 로그인 확인 응답(GET /api/auth/me)은 앱을 켤 때 한 번 받아 여기에 옮겨 둔다 (Layout.tsx). 프로필의 아이디·소개·사진·팔로워는
//   아직 서버에 없는 가짜 값이라, 서버 값과 가짜 값을 함께 다루려고 TanStack Query 캐시가 아니라 여기에 둔다
// - 내 지역(시/도·시/군/구)과 기상청 격자는 위치 권한으로 정한 값이다. 날씨 자체는 서버 데이터라 queries/weather.ts가 맡는다
// - 로그아웃하면 actions.ts의 clearMe가 reset()으로 비운다
import { create } from 'zustand'
import { devtools } from 'zustand/middleware'
import { ME } from '../data/seed'
import type { Grid, Region } from '../api/region'

/** 첫 설정 진행 상태: 지금 단계와 고른 값. 지역은 고르는 즉시 region에 넣으므로 여기에 두지 않는다 */
export type Onboarding = { step: 'mode' | 'taste' | 'gender' | 'region' | 'nick'; mode: 'trend' | 'taste'; styles: string[]; nick: string }
/** 내 프로필. nick은 서버 닉네임, 나머지(handle·bio·photo)는 아직 가짜 데이터다. handle은 화면에 보이지 않고 내 글(Post.user)을 가리키는 아이디로만 쓴다 (12/2 MY 개편). photo가 없으면 닉네임 첫 글자 */
export type Profile = typeof ME & { photo: string | null }
/** 추천 방식(유행대로·취향대로)과 좋아하는 스타일 */
export type Preference = { mode: 'trend' | 'taste'; styles: string[] }

type SessionData = {
  /** 로그인했는지 (Google은 서버 세션, 카카오·Apple은 가짜) */
  loggedIn: boolean
  /** 첫 설정을 마쳤는지 */
  onboarded: boolean
  /** 첫 설정 진행 상태. 첫 설정 중이 아니면 null */
  ob: Onboarding | null
  me: Profile
  pref: Preference
  /** 내 지역 이름. 안 불러왔으면 null. 위도·경도는 두지 않는다 */
  region: Region | null
  /** 내 지역의 기상청 격자. 날씨와 코디 추천 요청에 보낸다. 앱을 켤 때 이 기기에 남겨 둔 값(locate.tsx loadGrid)으로 시작한다 */
  grid: Grid | null
}

type SessionActions = {
  /** 가짜 로그인(카카오·Apple)을 시작한다. 첫 설정이 필요하면 진행 상태를 만들고 true */
  beginLoginSetup: () => boolean
  /** 서버(Google) 로그인 결과를 넣는다. nick: 화면에 쓸 닉네임, styles: 서버에 저장된 좋아하는 스타일 (Layout.tsx가 /me를 받은 뒤 부름).
   *  스타일이 비어 있으면 첫 설정을 아직 안 마친 계정이라 진행 상태를 만든다. 화면 이동은 Layout.tsx가 한다 */
  acceptServerSession: (nick: string, styles: string[]) => void
  updateOnboarding: (patch: Partial<Onboarding>) => void
  /** 첫 설정을 마친다. 고른 스타일이 있으면 늘 저장한다 (추천 방식 단계를 숨긴 11/27부터는 방식이 기본값이어도 스타일을 고른다) */
  finishOnboarding: (nick: string, mode: Preference['mode'], styles: string[]) => void
  /** 프로필 편집 창에서 저장한 값. 내 글의 아이디도 바꿔야 해서 actions.ts의 updateMyProfile로 부른다 */
  setProfile: (profile: Pick<Profile, 'nick' | 'handle' | 'bio' | 'photo'>) => void
  setPreferenceMode: (mode: Preference['mode']) => void
  setPreferenceStyles: (styles: string[]) => void
  /** 내 지역과 격자를 넣는다 (locate.tsx의 applyRegion·restoreLast) */
  setLocation: (region: Region | null, grid: Grid | null) => void
  reset: () => void
}

/** 처음 상태 (앱을 켤 때, 로그아웃할 때). grid는 이 기기에 남은 값을 locate.tsx가 넣으므로 여기서는 null로 시작한다 */
const initial = (): SessionData => ({
  loggedIn: false, onboarded: false, ob: null,
  me: { ...ME, photo: null }, pref: { mode: 'trend', styles: [] },
  region: null, grid: null,
})

export const useSessionStore = create<SessionData & SessionActions>()(devtools((set, get) => ({
  ...initial(),
  beginLoginSetup: () => {
    const { onboarded, pref, me } = get()
    set({ loggedIn: true, ...(onboarded ? {} : { ob: { step: 'mode', mode: pref.mode, styles: [...pref.styles], nick: me.nick } }) })
    return !onboarded
  },
  acceptServerSession: (nick, styles) => set((s) => ({
    loggedIn: true, me: { ...s.me, nick },
    ...(styles.length ? { pref: { ...s.pref, styles: [...styles] }, onboarded: true, ob: null }
      : s.ob ? {} : { onboarded: false, ob: { step: 'mode', mode: s.pref.mode, styles: [], nick } }),
  })),
  updateOnboarding: (patch) => set((s) => (s.ob ? { ob: { ...s.ob, ...patch } } : {})),
  finishOnboarding: (nick, mode, styles) => set((s) => ({
    me: { ...s.me, nick }, pref: { mode, styles: styles.length ? [...styles] : s.pref.styles }, onboarded: true, ob: null,
  })),
  setProfile: (profile) => set((s) => ({ me: { ...s.me, ...profile } })),
  setPreferenceMode: (mode) => set((s) => ({ pref: { ...s.pref, mode } })),
  setPreferenceStyles: (styles) => set((s) => ({ pref: { ...s.pref, styles: [...styles] } })),
  setLocation: (region, grid) => set({ region: region && { ...region }, grid }),
  reset: () => set(initial()),
}), { name: 'session', enabled: import.meta.env.DEV }))
