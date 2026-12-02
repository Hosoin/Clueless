// 설정 (담당: C)
// 2026-11-30: 설정 화면을 '계정'(로그인 계정·로그아웃·회원 탈퇴)만 남기고 알림·추천·커뮤니티 블록은 주석으로 숨겼다.
// 같은 날 '화면'(다크 모드 스위치, theme.ts)을 계정 위에 더했다.
// 2026-12-02: '취향'에 좋아하는 스타일 바꾸기를 되살렸다. 첫 설정과 같은 목록(StyleGrid)에서 3개까지 고르고, 저장하면 서버(PATCH /api/auth/me)에 넣는다.
// 홈의 [스타일 추천]이 '추천'이면 서버가 저장된 스타일로 코디를 고르므로(OUTFIT_API.md), 여기서 바꾼 값이 다음 추천부터 반영된다.
// 2026-12-02: 서버가 내 정보 저장(PATCH /api/auth/me)마다 성별(sex)을 꼭 받게 바뀌어(PROFILE_UPDATE_FE.md), 스타일 저장에 성별을 함께 보내고
// '성별'을 바꾸면 서버에도 저장한다. 서버는 성별을 돌려주지 않아 이 기기에 고른 값(avatarGender.ts)을 보낸다.
// 같은 날 '아바타 › 아바타 성별'을 '내 정보 › 성별'로 바꿨다: 첫 설정에서 받는 값이 아바타용이 아니라 사용자 성별이라서.
// 다시 쓰려면 '숨김' 표시가 있는 주석을 풀고, 아래 import의 주석 처리한 항목도 되살린다 (noUnusedLocals 때문에 안 쓰는 import·상태는 같이 주석 처리함)
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { logout, updateProfile } from '../api/auth'
import { errorText } from '../api/error'
import { Back } from '../components/Icons'
import { StyleGrid } from '../components/StyleGrid'
import { toLogin } from '../nav'
import { loadTheme, setTheme } from '../theme'
import { GENDER_LABEL, changeAvatarGender, loadAvatarGender, saveAvatarGender, toServerSex } from '../avatarGender'
import type { AvatarGender } from '../avatarGender'
import { clearMe } from '../actions'
// 숨긴 블록을 되살릴 때: euro는 '../rules', setRecentDays·setDefaultScope·setClosetComparison은 '../stores/settings'의 useSettingsStore,
// setPreferenceMode는 '../stores/session'의 useSessionStore에서 가져온다
import { useSessionStore } from '../stores/session'
import { closeAll, openSheet, toast } from '../ui'

/** 좋아하는 스타일 창을 연다 ('좋아하는 스타일' 줄을 누를 때). 이 화면 안에서만 써서 내보내지 않는다 (코드 리뷰 29번)
 *  onGender: 창 안에서 성별까지 골라 저장했을 때 설정 화면의 '성별' 칸도 맞추려고 받는다 */
function styleSheet(onGender: (g: AvatarGender) => void) { openSheet(() => <StylePick onGender={onGender} />) }

/**
 * 좋아하는 스타일 창의 내용. 고르는 동안은 창 안의 상태(pick)에만 두고, 저장을 눌러야 서버와 세션 저장소의 pref.styles에 넣는다.
 * - 서버에 먼저 저장하고 성공해야 화면 값을 바꾼다. 실패하면 창을 열어 둔 채 이유를 알린다 (다시 누르면 다시 저장).
 * - 가짜 로그인(카카오·Apple)은 updateProfile이 서버에 보내지 않고 바로 끝나서, 이 기기의 화면 값만 바뀐다.
 * - 0개로는 저장할 수 없다: 서버 스타일이 비면 다음에 앱을 열 때 첫 설정으로 보내기 때문이다 (Layout.tsx).
 * - 고른 것이 지금 값과 같으면 보낼 게 없어 저장 버튼을 막는다.
 * - 서버는 저장할 때마다 성별(sex)을 꼭 받는다. 이 기기에 고른 성별이 있으면 그 값을 함께 보낸다.
 *   없으면(다른 기기에서 처음 연 경우 등) 서버 값을 읽을 수 없고 아무 값이나 넣으면 안 되므로, 이 창 안에서 성별도 고르게 한다.
 *   그때 고른 성별은 저장에 성공한 뒤에만 이 기기에 남기고 설정 화면의 '성별' 칸(onGender)도 바꾼다.
 */
function StylePick({ onGender }: { onGender: (g: AvatarGender) => void }) {
  const saved = useSessionStore((s) => s.pref.styles)
  const setPreferenceStyles = useSessionStore((s) => s.setPreferenceStyles)
  const [pick, setPick] = useState(() => [...saved])
  const [saving, setSaving] = useState(false) // 저장 요청 중인지 (연타로 요청이 여러 번 가지 않게)
  // 창을 열 때 이 기기에 성별이 있었는지. 없었으면 아래에 성별 고르기를 보여 주고, 고르는 동안 사라지지 않게 처음 값으로 정한다
  const [hadGender] = useState(() => loadAvatarGender() !== null)
  const [gender, setGender] = useState<AvatarGender | null>(loadAvatarGender)
  // 고른 순서만 다르고 같은 스타일이면 바뀐 게 없다고 본다
  const same = pick.length === saved.length && pick.every((x) => saved.includes(x))
  const save = async () => {
    if (!gender) return // 버튼이 막혀 있어 오지 않지만, 성별 없이 보내면 서버가 400으로 거절하므로 한 번 더 막는다
    setSaving(true)
    try {
      await updateProfile({ sex: toServerSex(gender), preferredStyles: pick })
    } catch (e) {
      setSaving(false); return toast(errorText(e))
    }
    if (!hadGender) { saveAvatarGender(gender); onGender(gender) } // 이 창에서 처음 고른 성별은 서버 저장이 끝난 뒤에 이 기기에도 남긴다
    setPreferenceStyles(pick); closeAll(); toast('좋아하는 스타일을 바꿨어요')
  }
  return (
    <>
      <h3>좋아하는 스타일</h3><p>3개까지 고를 수 있어요. 홈에서 '추천'으로 코디를 받을 때 써요</p>
      <StyleGrid picked={pick} onChange={setPick} className="mt0" />
      {/* 이 기기에 성별이 없을 때만: 서버가 성별 없이는 저장하지 않아서 여기서 함께 고른다. 설정 화면 '성별'과 같은 칩 모양 */}
      {!hadGender && (
        <div className="setrow mt16"><div><p>성별</p><p className="sub2">저장하려면 성별도 골라 주세요</p></div>
          <div className="chips2" role="radiogroup" aria-label="성별">{(['female', 'male'] as const).map((g) => (
            <button key={g} className={gender === g ? 'on' : ''} role="radio" aria-checked={gender === g} onClick={() => setGender(g)}>{GENDER_LABEL[g]}</button>
          ))}</div></div>
      )}
      {/* 성별을 새로 골랐으면 스타일이 그대로여도 저장할 수 있다 (성별만 저장) */}
      <button className="btn solid full mt16" disabled={!pick.length || !gender || (same && hadGender) || saving} onClick={save}>{saving ? '저장하는 중' : '저장'}</button>
    </>
  )
}

// 숨김(알림·커뮤니티 블록이 쓰던 것): 되살릴 때 아래 주석을 푼다. 안의 주석은 원래 설명이다
// /** 켜고 끄는 스위치. 누르면 set(!on)을 부르고 '○○ 켰어요/껐어요' 알림을 띄운다 */
// function Switch({ label, on, set }: { label: string; on: boolean; set: (v: boolean) => void }) {
//   return <button className="sw2" role="switch" aria-checked={on} aria-label={label} onClick={() => { set(!on); toast(`${label} ${!on ? '켰어요' : '껐어요'}`) }} />
// }

/** 설정 화면 */
export default function Settings() {
  const loggedIn = useSessionStore((s) => s.loggedIn)
  const styles = useSessionStore((s) => s.pref.styles) // '좋아하는 스타일' 줄 오른쪽에 보여 줄 지금 값
  const nav = useNavigate()
  const [loggingOut, setLoggingOut] = useState(false) // 로그아웃 요청 중인지 (버튼 연타 막기)
  // 다크 모드 스위치가 켜져 있는지. 실제 값은 theme.ts가 기기에 저장하고, 이 화면은 스위치 모양만 맞춘다
  const [dark, setDark] = useState(() => loadTheme() === 'dark')
  // 성별 (avatarGender.ts). 기기 저장값을 읽어 시작하고, 누르면 서버에 먼저 저장한 뒤 이 기기에도 저장한다
  const [gender, setGender] = useState(loadAvatarGender)
  const [savingGender, setSavingGender] = useState(false) // 성별 저장 요청 중인지 (연타로 요청이 여러 번 가지 않게)
  /** 성별을 바꾼다. 서버 저장이 성공해야 칩을 바꾸고, 실패하면 그대로 둔 채 이유를 알린다. 이미 고른 성별을 다시 누르면 보내지 않는다 */
  const pickGender = async (g: AvatarGender) => {
    if (g === gender || savingGender) return
    setSavingGender(true)
    try {
      await changeAvatarGender(g)
      setGender(g); toast(`성별을 ${GENDER_LABEL[g]}로 바꿨어요`)
    } catch (e) {
      toast(errorText(e))
    } finally {
      setSavingGender(false)
    }
  }
  // 홈 화면 앱에서는 setTheme이 페이지를 새로 불러오므로(맨 위 상태 표시줄 색을 맞추려고, theme.ts) 알림을 띄우지 않는다
  const toggleDark = () => {
    const on = !dark
    if (setTheme(on ? 'dark' : 'light')) return
    setDark(on); toast(`다크 모드를 ${on ? '켰어요' : '껐어요'}`)
  }
  // 숨김: 알림 스위치 상태 (알림 블록을 되살릴 때 푼다)
  // const [noti, setNoti] = useState(true), [cnoti, setCnoti] = useState(true)
  // 추천 방식(취향대로·유행대로) 바꾸기: 아래 줄을 숨겨 둔 동안 쓰지 않는다. 다시 쓸 때 이 줄과 import의 setPreferenceMode를 되살린다
  // const setMode = (m: 'taste' | 'trend') => { setPreferenceMode(m); toast(m === 'taste' ? '내 취향대로 추천할게요' : '요즘 유행대로 추천할게요') }
  return (
    <section className="screen on" id="s-settings">
      <button className="backrow" onClick={() => nav('/my')}><Back />MY</button>
      <div className="head pt4"><h1>Set<i>tings</i></h1></div>
      <div className="pad">
        {/* 숨김(2026-11-30): 알림·추천·커뮤니티 블록. 되살리려면 이 주석 시작과 끝 표시를 지운다.
        <div className="sec"><h3>알림</h3>
          <div className="setrow"><div><p>아침 코디 알림</p><p className="sub2">매일 오전 8시에 오늘의 코디를 알려드려요</p></div><Switch label="아침 코디 알림" on={noti} set={setNoti} /></div>
          <div className="setrow"><div><p>커뮤니티 알림</p><p className="sub2">내 글에 좋아요와 댓글이 달리면 알려드려요</p></div><Switch label="커뮤니티 알림" on={cnoti} set={setCnoti} /></div>
        </div>
        <div className="sec"><h3>추천</h3>
          <div className="setrow"><div><p>최근 입은 옷 빼기 기준</p><p className="sub2">이 기간 안에 입은 옷은 추천에서 빼요</p></div>
            <div className="chips2">{[3, 7, 14].map((n) => <button key={n} className={n === S.RECENT ? 'on' : ''} onClick={() => { setRecentDays(n); toast(`최근 ${n}일 안에 입은 옷은 추천에서 뺄게요`) }}>{n}일</button>)}</div></div>
          (추천 방식 줄: 11/27부터 숨김. 되살릴 때 위의 setMode도 되살린다)
          <div className="setrow"><div><p>추천 방식</p><p className="sub2">오늘의 코디를 고르는 기준이에요</p></div>
            <div className="chips2">{([['taste', '취향대로'], ['trend', '유행대로']] as const).map(([k, l]) => (
              <button key={k} className={S.pref.mode === k ? 'on' : ''} style={{ whiteSpace: 'nowrap' }} onClick={() => { if (k === 'taste' && !S.pref.styles.length) styleSheet(() => setMode('taste')); else setMode(k) }}>{l}</button>
            ))}</div></div>
          (추천 방식 줄 끝)
          (좋아하는 스타일 줄은 12/2부터 아래 '취향' 구역으로 옮겨 보여 준다. 이 블록을 되살려도 다시 넣지 않는다)
        </div>
        <div className="sec"><h3>커뮤니티</h3>
          <div className="setrow"><div><p>내 글 공개 범위</p><p className="sub2">새로 올리는 글에 적용돼요</p></div>
            <div className="chips2">{['전체 공개', '팔로워만'].map((x) => <button key={x} className={x === S.defScope ? 'on' : ''} onClick={() => { setDefaultScope(x); toast(`새 글은 ${x}${euro(x)} 올라가요`) }}>{x}</button>)}</div></div>
          <div className="setrow"><div><p>내 옷장과 비교해 보기</p><p className="sub2">다른 사람 글에 내 옷장의 비슷한 옷을 표시해요</p></div><Switch label="내 옷장과 비교해 보기" on={S.cmpOn} set={setClosetComparison} /></div>
        </div>
        */}
        {/* 화면: 다크 모드. 색만 바꾸고 화면 구조는 그대로다 (styles/dark.css). 로그인하지 않아도 바꿀 수 있다.
            스위치 모양은 숨긴 알림 블록과 같은 sw2를 쓴다 */}
        <div className="sec"><h3>화면</h3>
          <div className="setrow"><div><p>다크 모드</p><p className="sub2">화면을 어두운 색으로 바꿔요</p></div>
            <button className="sw2" role="switch" aria-checked={dark} aria-label="다크 모드" onClick={toggleDark} /></div>
        </div>
        {/* 취향: 좋아하는 스타일 (12/2). 계정마다 서버에 저장하는 값이라 로그인했을 때만 보여 준다.
            숨긴 '추천' 블록 안의 같은 줄과 모양(setrow setlink)이 같다 */}
        {loggedIn && (
          <div className="sec"><h3>취향</h3>
            <button className="setrow setlink" onClick={() => styleSheet(setGender)}><p>좋아하는 스타일</p><span>{styles.join('·') || '고르지 않음'}</span></button>
          </div>
        )}
        {/* 내 정보: 사용자 성별 (12/1 '아바타 성별'로 추가, 12/2 '성별'로 이름 바꿈). 서버 회원 정보(sex)에 저장하고 홈의 아바타 보기도 쓴다(avatarGender.ts).
            안 골랐으면 둘 다 꺼진 채로 보인다 */}
        <div className="sec"><h3>내 정보</h3>
          <div className="setrow"><p>성별</p>
            <div className="chips2" role="radiogroup" aria-label="성별">{(['female', 'male'] as const).map((g) => (
              <button key={g} className={gender === g ? 'on' : ''} role="radio" aria-checked={gender === g} disabled={savingGender} onClick={() => { void pickGender(g) }}>{GENDER_LABEL[g]}</button>
            ))}</div></div>
        </div>
        <div className="sec"><h3>계정</h3>
          {loggedIn ? (
            <><div className="setrow"><p>로그인 계정</p><p style={{ fontSize: 13, color: 'var(--soft)' }}>Google</p></div>
              <button className="link" style={{ padding: 0 }} disabled={loggingOut} onClick={async () => {
                // 요청 중에는 버튼을 막아 연타로 로그아웃 요청이 여러 번 가지 않게 한다
                setLoggingOut(true)
                // 서버 로그인이면 서버 세션도 끝낸다(api/auth.ts의 logout). 서버가 실패하면 로그인 상태를 그대로 두고,
                // 실패 이유에 맞는 문구를 띄운다(연결 안 됨·서버 오류·CSRF 거절 등, API_CONVENTION 3장)
                try { await logout() } catch (e) { setLoggingOut(false); return toast(errorText(e)) }
                // 성공하면 내 정보를 비우고 로그인 화면으로 보낸다. replace로 이동해 뒤로가기로 설정 화면에 돌아오지 않게 한다
                clearMe(); toast('로그아웃했어요'); nav('/login', { replace: true })
              }}>{loggingOut ? '로그아웃하는 중' : '로그아웃'}</button>
              {/* 회원 탈퇴 (Figma v4 5-6): 실수로 누르지 않게 맨 아래에 흐린 글자로 둔다. 누르면 탈퇴 안내 화면으로 */}
              <button className="setrow setlink wd-link" onClick={() => nav('/withdraw')}><p>회원 탈퇴</p></button></>
          ) : <div className="login"><button className="btn solid" onClick={() => toLogin('/settings')}>로그인하기</button></div>}
        </div>
      </div>
    </section>
  )
}
