// 첫 로그인 설정: 좋아하는 스타일 → 성별 → 내 지역 → 닉네임 (담당: C)
// - 성별(12/1 추가): 사용자의 성별이다. 여자·남자 중 하나를 골라야 다음으로 넘어간다(기본값 없음). 누르는 즉시 이 기기에 저장한다(gender.ts).
//   홈의 아바타 보기도 이 값을 쓴다. 처음에는 '아바타 성별'로 불렀지만 서버에 회원 성별(sex)로 저장하게 되어 12/2에 문구와 코드 이름(gender.ts)을 '성별'로 바꿨다.
//   서버에는 마지막 '시작하기'에서 닉네임·스타일과 함께 보낸다(sex, 12/2). 남자 아바타는 아직 준비 중이지만 고를 수는 있다
// - 추천 방식(유행대로·취향대로) 단계는 잠시 숨김 (11/27). 방식은 기본값(세션 저장소의 pref.mode)을 그대로 쓴다.
//   다시 보이게 하려면 아래 steps와 step을 예전 줄로 되돌리고 'mode' 화면 주석을 푼다
// - 내 지역: '내 위치 불러오기'를 누르면 앱의 권한 안내 창 → 브라우저 위치 권한 창 → 시/군/구 이름(api/region.ts) 순서로 진행한다.
//   실제 위치 동의는 두 번째인 브라우저·폰 권한 창에서 받는다. 첫 번째 앱 안내 창의 '허용'은 이유를 읽고 넘어가는 버튼일 뿐이다.
//   불러온 지역은 바로 세션 저장소(stores/session.ts)의 region에 넣고 그 지역 날씨도 불러온다 (locate.tsx의 applyRegion). 거절하거나 불러오지 못해도 '건너뛰기'로 넘어갈 수 있다 (꼭 필요한 값이 아니라서)
// - '시작하기'를 누르면 성별·닉네임·좋아하는 스타일을 서버에 저장한다(api/auth.ts의 updateProfile). 서버는 성별(sex)이 빠지면
//   400으로 거절하고 닉네임·스타일도 저장하지 않는다(12/2 BE 변경). 앱은 서버의 스타일이 비었으면
//   첫 설정을 띄우므로(Layout.tsx), 저장하지 않고 나간 계정은 다음에 앱을 열 때 첫 설정을 다시 한다
import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router'
import { updateProfile } from '../api/auth'
import { errorText } from '../api/error'
import { RegionError, fetchRegion, regionLabel } from '../api/region'
import { Back } from '../components/Icons'
import { StyleGrid } from '../components/StyleGrid'
// 추천 방식 단계를 숨긴 동안 쓰지 않음: import { MODES } from '../data/seed'
import { applyRegion, rememberLocationAnswer } from '../locate'
import { GENDER_LABEL, loadGender, saveGender, toServerSex } from '../gender'
import type { Gender } from '../gender'
import { useSessionStore } from '../stores/session'
import { useViewStore } from '../stores/view'
import { askPermission } from '../ui'

/** 첫 설정 화면. 진행 상태는 세션 저장소의 ob에 두고, 마지막 단계에서 서버에 저장(닉네임·스타일)하고 내 프로필·취향에 넣은 뒤 로그인 전에 보던 화면(loginBack)으로 */
export default function Onboard() {
  const { ob, loggedIn, region, updateOnboarding, finishOnboarding } = useSessionStore()
  const nav = useNavigate()
  const [err, setErr] = useState('')
  // 내 지역 단계: 위치를 불러오는 중인지, 불러오지 못한 이유(화면에 그대로 보여 줌). 이 화면에서만 쓰는 값이라 S에 두지 않는다
  const [locating, setLocating] = useState(false)
  const [regionErr, setRegionErr] = useState('')
  // '시작하기'를 눌러 서버에 저장하는 중인지 (버튼 연타로 저장 요청이 여러 번 가지 않게 막는다)
  const [saving, setSaving] = useState(false)
  // 성별 단계에서 고른 값. 이 기기에 이미 골라 둔 값이 있으면 그걸로 시작한다(없으면 null이라 골라야 넘어감)
  const [gender, setGender] = useState<Gender | null>(loadGender)
  // 첫 설정 진행 정보가 없으면: 로그인 전이면 로그인 화면, 첫 설정을 이미 마쳤으면(끝낼 때 비움) 홈으로
  if (!ob) return <Navigate to={loggedIn ? '/' : '/login'} replace />
  // 예전: const steps = ob.mode === 'taste' ? (['mode', 'taste', 'nick'] as const) : (['mode', 'nick'] as const)
  const steps = ['taste', 'gender', 'region', 'nick'] as const
  // 첫 설정은 세션 저장소에서 'mode' 단계로 시작하므로, 숨긴 동안에는 그 단계를 스타일 단계로 본다
  const step = ob.step === 'mode' ? 'taste' : ob.step
  const i = (steps as readonly string[]).indexOf(step), n = steps.length
  const set = updateOnboarding
  const ok = step === 'taste' ? ob.styles.length > 0 : step === 'gender' ? gender !== null : true
  /** 내 지역 불러오기. 앱의 권한 안내 창에서 '허용'을 누르면 위치를 받아 세션 저장소의 region에 넣는다 (이번에 앱을 켠 동안 허용했으면 창 없이 바로).
   *  실패하면 이유를 버튼 아래에 보여 주고, 다시 누르면 다시 시도한다 */
  // 앱 안내 창에 답하면(허용·허용 안 함) 홈과 같은 기록을 남긴다(locate.tsx의 rememberLocationAnswer). 그래야 홈에 와서 같은 창을 또 띄우지 않는다.
  // 허용했는데 폰에서 위치를 막아 둬서 못 읽은 경우도 '허용'으로 남긴다: 홈은 그때 창 없이 조용히 다시 시도하고 못 읽으면 그냥 넘어간다
  const findRegion = () => askPermission('location', async () => {
    rememberLocationAnswer(true)
    setRegionErr(''); setLocating(true)
    try {
      // 사용자가 직접 누른 것이라 전에 받아 둔 위치를 쓰지 않고 새로 받는다 (fresh).
      // 세션 저장소의 region에 넣고 그 지역 날씨도 불러온다 (위쪽 날씨 칸)
      applyRegion(await fetchRegion({ fresh: true }))
    } catch (e) {
      setRegionErr(e instanceof RegionError ? e.message : '지역을 불러오지 못했어요. 다시 해 주세요')
    } finally {
      setLocating(false)
    }
  }, undefined, () => rememberLocationAnswer(false))
  const next = async () => {
    if (step !== 'nick') return set({ step: steps[i + 1] })
    const v = ob.nick.trim()
    if (v.length < 2) return setErr('닉네임은 2자 이상이에요')
    // 성별 단계에서 골라야 넘어오므로 보통 비어 있지 않다. 다만 단계 진행은 세션 저장소에, 성별은 이 기기 저장소에 따로 있어서
    // 성별만 지워진 채(사이트 데이터 지우기 등) 닉네임 단계로 돌아올 수 있다. 서버는 성별 없이는 저장하지 않으므로 성별 단계로 돌려보낸다
    if (!gender) return set({ step: 'gender' })
    // 성별·닉네임·스타일을 서버에 먼저 저장한다(PATCH /api/auth/me). 앱은 다음에 켤 때 서버의 스타일이 비었는지로
    // 첫 설정을 띄울지 정하므로(Layout.tsx), 저장하지 않고 넘어가면 다음 로그인에 첫 설정이 또 뜬다.
    // 실패하면 첫 설정에 그대로 머물고 이유를 닉네임 칸 아래에 보여 준다. 다시 누르면 다시 저장한다.
    // 서버 로그인이 아니면(가짜 로그인) updateProfile은 아무것도 보내지 않는다. 내 지역은 서버에 저장하지 않는다
    setErr(''); setSaving(true)
    try {
      await updateProfile({ sex: toServerSex(gender), nickName: v, preferredStyles: ob.styles })
    } catch (e) {
      setSaving(false); return setErr(errorText(e))
    }
    finishOnboarding(v, ob.mode, ob.styles)
    // 첫 설정이 끝나면 로그인 전에 보던 화면(보기 저장소의 loginBack)으로 돌려보낸다. 기본값은 홈('/')이다.
    // 전에는 늘 홈으로 보내서, 글 화면에서 댓글을 쓰려다 로그인하면 첫 설정을 거친 뒤 그 글이 아니라 홈으로 갔다.
    // 로그아웃하면 onboarded가 풀리므로 다시 로그인할 때마다 같은 일이 생겼다 (코드 리뷰 11/27 5번).
    // Google 로그인은 앱이 새로 열려서 loginBack이 기본값('/')이라 전처럼 홈으로 간다.
    // "오늘의 코디를 골랐어요" 알림은 홈 화면에 바로 코디가 보여서 군더더기라 띄우지 않는다.
    // replace로 이동해 방문 기록에서 첫 설정을 지운다. 쌓아 두면 뒤로가기했을 때 끝낸 첫 설정 화면이 다시 나왔다
    nav(useViewStore.getState().loginBack, { replace: true })
  }
  return (
    <section className="screen on" id="s-onboard">
      <div className="ob-top">{i ? <button className="backrow" onClick={() => set({ step: steps[i - 1] })}><Back />이전</button> : <span />}<p className="ob-step">{i + 1} / {n}</p></div>
      <div className="ob-bar"><i style={{ width: `${((i + 1) / n) * 100}%` }} /></div>
      <div className="ob-main">
        {/* 추천 방식 단계: 잠시 숨김 (11/27)
        {ob.step === 'mode' && (
          <>
            <h2>어떤 코디를<br />추천받을까요?</h2>
            <div className="ob-opts" role="radiogroup" aria-label="추천 방식">
              {(['trend', 'taste'] as const).map((k) => (
                <button key={k} className={`ob-opt ${ob.mode === k ? 'on' : ''}`} role="radio" aria-checked={ob.mode === k} onClick={() => set({ mode: k })}>
                  <i className="ck" /><div><b>{MODES[k][0]}</b><span>{MODES[k][1]}</span>{k === 'taste' && <em>다음 단계에서 좋아하는 스타일을 골라요</em>}</div>
                </button>
              ))}
            </div>
          </>
        )} */}
        {step === 'taste' && (
          <>
            <h2>좋아하는 스타일을<br />골라 주세요</h2><p className="sub">3개까지 고를 수 있어요</p>
            <StyleGrid picked={ob.styles} onChange={(f) => set({ styles: f(ob.styles) })} />
          </>
        )}
        {step === 'gender' && (
          <>
            <h2>성별을<br />골라 주세요</h2><p className="sub">아바타에 코디를 입혀 볼 때도 써요</p>
            {/* 스타일 고르기와 같은 칸 모양(ob-styles·ob-sty)을 쓴다. 누르면 바로 이 기기에 저장한다 */}
            <div className="ob-styles" role="radiogroup" aria-label="성별">
              {(['female', 'male'] as const).map((g) => (
                <button key={g} className={`ob-sty ${gender === g ? 'on' : ''}`} role="radio" aria-checked={gender === g} onClick={() => { setGender(g); saveGender(g) }}>
                  <b>{GENDER_LABEL[g]}</b>
                </button>
              ))}
            </div>
          </>
        )}
        {step === 'region' && (
          <>
            <h2>지금 계신 지역을<br />알려 주세요</h2><p className="sub">오늘 날씨에 맞는 코디를 추천할 때 써요. 시/군/구까지만 저장해요</p>
            {region ? (
              // 불러온 지역. 다른 곳으로 옮겼으면 다시 불러올 수 있다
              <div className="ob-region">
                <b>{regionLabel(region)}</b>
                <button className="link" disabled={locating} onClick={findRegion}>{locating ? '확인 중…' : '다시 불러오기'}</button>
              </div>
            ) : (
              <button className="btn full ob-locate" disabled={locating} onClick={findRegion}>{locating ? '위치 확인 중…' : '내 위치 불러오기'}</button>
            )}
            <p className="ob-err" role="alert">{regionErr}</p>
          </>
        )}
        {step === 'nick' && (
          <>
            <h2>닉네임을<br />정해 주세요</h2><p className="sub">커뮤니티에 올린 코디에 이 이름이 보여요</p>
            <label className="ob-field"><input maxLength={12} value={ob.nick} aria-label="닉네임" onChange={(e) => set({ nick: e.target.value })} /><em>{err}</em></label>
          </>
        )}
      </div>
      <div className="ob-acts">
        {/* 내 지역은 꼭 정하지 않아도 되므로, 아직 안 불러왔으면 '건너뛰기'로 보여 준다. 불러오는 중에는 결과가 엉뚱하게 남지 않게 막는다 */}
        <button className="btn solid full" disabled={!ok || saving || (step === 'region' && locating)} onClick={next}>{step === 'nick' ? (saving ? '저장하는 중' : '시작하기') : step === 'region' && !region ? '건너뛰기' : '다음'}</button>
        {step === 'taste' && <p className="note">나중에 설정에서 바꿀 수 있어요</p>}
        {step === 'gender' && <p className="note">나중에 MY › 설정에서 바꿀 수 있어요</p>}
        {step === 'region' && !region && <p className="note">건너뛰어도 코디 추천은 그대로 쓸 수 있어요</p>}
      </div>
    </section>
  )
}
