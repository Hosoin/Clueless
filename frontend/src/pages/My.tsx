// MY: 내 프로필(닉네임#코드·소개), 친구 수, 내가 올린 오늘 코디(OOTD) (담당: C)
// 12/2 개편 (MY 시안 v2): 친구끼리만 쓰는 커뮤니티에 맞춰 나에 대한 것만 남겼다.
// - 뺀 것: 팔로워·팔로잉 숫자, [저장한 글] 탭(글 저장 기능 없앰), @아이디, 내 글의 공개 범위 표시, 탭 줄
// - 닉네임 아래에 친구 코드와 [복사]: 친구가 커뮤니티 친구 화면에서 이 값으로 나를 찾는다.
//   12/3 친구 API(#177)부터 서버가 발급한 8자리 코드(/api/auth/me의 friendTag). 예전에는 '닉네임#4자리 가짜 코드'였다
// - 숫자: 친구(서버 친구 목록 수, 불러오기 전에는 '-'. 누르면 MY 탭 안에서 친구 화면 /my/friends, 12/2) · 내 OOTD. 아래는 내가 올린 코디 격자(하트 수), 누르면 글 보기
// - 12/4 OOTD API 연결: 내 OOTD는 서버 글 목록(GET /api/community/posts, useOotdFeed)에서 내 글만 고른다. 작성자로 거르는 API가 없어
//   받은 페이지(20개씩, 나와 친구 글 섞임) 안에서만 고르고, 더 받을 페이지가 있으면 숫자 뒤에 '+'와 아래에 [더 보기]를 둔다
// - 친구에게 보낸 조합의 결과는 MY가 아니라 커뮤니티 첫 화면의 '골라 달라는 부탁' 상태로 본다
// - 12/4 프로필 편집의 닉네임을 서버에 저장한다(PATCH /api/auth/me의 nickName, api/auth.ts의 updateProfile).
//   예전에는 세션 저장소(메모리)만 바꿔서, 새로고침하거나 다른 기기·친구 화면에서는 예전 닉네임이 보였다.
//   사진·소개는 서버에 칸이 없어 세션 저장소(메모리)에만 둔다. 새로고침하면 사라진다
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Gear, Heart } from '../components/Icons'
import { Face } from '../components/Face'
import { JPEG_QUALITY, PROFILE_SIDE, resizeImage } from '../image'
import { openPost, toLogin } from '../nav'
import { updateMyProfile } from '../actions'
import { isServerSession, updateProfile } from '../api/auth'
import { loadGender, toServerSex } from '../gender'
import { useOotdFeed } from '../queries/ootd'
import { refreshCommunity } from '../queries/community'
import { useFriends, useMyFriendTag } from '../queries/friends'
import { useSessionStore } from '../stores/session'
import { errorText } from '../api/error'
import { askPermission, closeAll, openSheet, toast } from '../ui'

/** 친구 코드를 클립보드에 복사한다. 브라우저가 막으면(권한·http 등) 코드를 알림으로 보여 줘 직접 적게 한다 */
async function copyCode(code: string) {
  try { await navigator.clipboard.writeText(code); toast('친구 코드를 복사했어요') } catch { toast(`복사하지 못했어요. 친구 코드: ${code}`) }
}

/** MY 화면. 로그인하지 않았으면 로그인 안내 */
export default function My() {
  const nav = useNavigate()
  // 서버 글 목록 (나와 친구 글, 최신순). 여기서 내 글만 고른다
  const feed = useOotdFeed()
  // 친구 수(서버 친구 목록)와 내 친구 코드(/api/auth/me의 friendTag), 12/3 친구 API #177
  const friendCount = useFriends().data?.length
  const code = useMyFriendTag().data
  const loggedIn = useSessionStore((s) => s.loggedIn)
  const me = useSessionStore((s) => s.me)
  // 내 OOTD: 받은 글 중 내 글 (서버가 이미 최신순으로 준다)
  const mine = (feed.posts ?? []).filter((p) => p.mine)
  return (
    <section className="screen on" id="s-my">
      <div className="head"><div className="h1row"><h1>My <i>Page</i></h1><button className="gear" onClick={() => nav('/settings')}><Gear />설정</button></div></div>
      {!loggedIn ? (
        <div className="pad">
          <div className="prof"><div className="avatar off">?</div><div><p className="nm">로그인이 필요해요</p><p className="em">로그인하면 친구와 오늘 코디를 나눌 수 있어요</p></div></div>
          <div className="login"><button className="btn solid" onClick={() => toLogin('/my')}>로그인하기</button></div>
        </div>
      ) : (
        <>
          <div className="my-prof">
            <Face mine name={me.nick} className="avatar my-av" />
            <div className="mid">
              <p className="nm">{me.nick}</p>
              {/* 친구 코드가 아직 발급되지 않았으면(null) 복사 버튼 없이 안내만 */}
              <p className="my-code"><span>{code ?? '친구 코드 없음'}</span>{code && <button onClick={() => { void copyCode(code) }}>복사</button>}</p>
              {me.bio && <p className="bio">{me.bio}</p>}
            </div>
          </div>
          <button className="my-edit" onClick={() => openSheet(() => <Profile />)}>프로필 편집</button>
          <div className="my-stats">
            <button onClick={() => nav('/my/friends')}><b>{friendCount ?? '-'}</b><span>친구</span></button>
            {/* 아직 받지 않은 페이지에 내 글이 더 있을 수 있으면 '+' */}
            <div><b>{feed.posts ? `${mine.length}${feed.hasMore ? '+' : ''}` : '-'}</b><span>내 OOTD</span></div>
          </div>
          <p className="cm-label my-sec">내 OOTD</p>
          {!feed.posts ? (
            <div className="pad">{feed.isError
              ? <div className="empty">{errorText(feed.error)}<br /><button className="btn mt8" onClick={() => void feed.refetch()}>다시 불러오기</button></div>
              : <p className="note">불러오는 중이에요</p>}</div>
          ) : mine.length ? (
            <div className="pgrid my-grid">{mine.map((p) => (
              <button key={p.postId} aria-label={p.caption} onClick={() => openPost(p.postId, '/my')}>
                <img src={p.imageUrl} alt="" loading="lazy" style={{ objectPosition: '50% 40%' }} /><span><Heart on={p.likedByMe} />{p.likeCount}</span>
              </button>
            ))}</div>
          ) : !feed.hasMore && (
            <div className="empty">아직 올린 코디가 없어요<br /><button className="btn cta solid" onClick={() => nav('/community/ootd')}>오늘 코디 올리기</button></div>
          )}
          {feed.posts && feed.hasMore && <div className="pad"><button className="btn full" disabled={feed.loadingMore} onClick={feed.loadMore}>{feed.loadingMore ? '불러오는 중' : '더 보기'}</button></div>}
        </>
      )}
    </section>
  )
}

/** 프로필 편집 창: 사진·닉네임·소개. 저장을 눌러야 세션 저장소의 내 프로필에 넣는다 (actions.ts updateMyProfile).
 *  닉네임을 바꿨으면 먼저 서버에 저장하고(updateProfile), 성공해야 이 기기에도 넣고 창을 닫는다. 실패하면 창을 열어 둔 채 이유를 보여 준다.
 *  - 서버는 저장할 때마다 성별(sex)을 꼭 받는다. 이 기기에 고른 성별(gender.ts)을 보내고, 없으면 보내지 않고
 *    창을 열어 둔 채 닉네임 칸 아래에 '설정에서 성별을 먼저 골라 달라'고 알린다. 창을 닫으면 같이 고친 사진·소개까지 사라져서
 *    (리뷰 #248-1: 새 기기에서 로그인하면 성별이 없어 사진·닉네임을 바꿔도 아무것도 저장되지 않았다)
 *  - 닉네임이 그대로면 서버를 부르지 않는다 (사진·소개는 서버에 칸이 없어 세션 저장소(메모리)에만 둔다. 새로고침하면 사라진다)
 *  - 서버 로그인이 아니면(가짜 로그인·둘러보기) 성별을 묻지 않고 서버도 부르지 않는다. 예전처럼 세션 저장소에만 넣는다
 *  고치는 동안은 창 안의 useState에만 두고, 처음 값은 창을 열 때의 내 프로필이다.
 *  @아이디 칸은 12/2에 뺐다: 친구는 '닉네임#코드'로 찾고, 아이디(handle)는 내 글을 가리키는 값으로만 남아 그대로 둔다.
 *  닉네임 옆 #코드는 바뀌지 않는 값이라 칸 밖에 글자로만 보여 준다 */
function Profile() {
  const me = useSessionStore.getState().me
  const [photo, setPhoto] = useState(me.photo)
  const file = useRef<HTMLInputElement>(null)
  const [nick, setNick] = useState(me.nick), [bio, setBio] = useState(me.bio)
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false) // 서버 저장 중인지 (연타로 요청이 여러 번 가지 않게)
  const save = async () => {
    const n = nick.trim()
    // 서버 규칙과 같게 앞뒤 공백을 뺀 2~12자 (입력칸 maxLength 12, 짧으면 서버가 400)
    if (n.length < 2) return setErr('닉네임은 2자 이상이에요')
    if (n !== me.nick && isServerSession()) {
      const gender = loadGender()
      if (!gender) return setErr("닉네임을 바꾸려면 설정의 '내 정보 › 성별'을 먼저 골라 주세요")
      setSaving(true)
      try {
        await updateProfile({ sex: toServerSex(gender), nickName: n })
      } catch (e) {
        setSaving(false); return setErr(errorText(e))
      }
      // 내 글·코디 부탁·댓글에 서버가 넣어 준 닉네임(예전 값)이 캐시에 남아 있으니 커뮤니티 데이터를 다시 받는다. 기다리지 않는다
      void refreshCommunity()
    }
    updateMyProfile({ nick: n, handle: me.handle, bio: bio.trim(), photo })
    closeAll(); toast('프로필을 바꿨어요')
  }
  return (
    <>
      <h3>프로필 편집</h3><p>친구에게 보이는 정보예요</p>
      <div className="pfphoto">
        <Face name={nick} photo={photo} className="avatar" />
        {/* 두 버튼을 한 줄에 붙여 같은 높이로 맞춘다 (MY 시안: 사진 바꾸기·사진 지우기 간격 4px) */}
        <div className="my-pf-acts">
          <button className="btn" onClick={() => askPermission('photos', () => file.current?.click(), '프로필 사진을 고르려면 사진 보관함과 파일에 접근해야 해요. 고른 사진만 올라가요.')}>사진 바꾸기</button>
          {photo && <button className="link" onClick={() => setPhoto(null)}>사진 지우기</button>}
        </div>
        <input type="file" ref={file} accept="image/*" hidden onChange={(e) => {
          const f = e.target.files?.[0]; e.target.value = ''; if (!f) return
          // 폰 원본(수 MB)을 그대로 data URL로 들고 있지 않게, 256×256 정사각형 JPEG로 줄이고(가운데 기준으로 자름) 저장한다 (코드 리뷰 18번).
          // 줄이기에 실패하면(브라우저가 못 여는 형식 등) resizeImage가 원본을 돌려주므로 지금처럼 원본이 들어간다
          resizeImage(f, PROFILE_SIDE, JPEG_QUALITY, 'cover').then((small) => {
            const r = new FileReader(); r.onload = () => setPhoto(String(r.result)); r.readAsDataURL(small)
          })
        }} />
      </div>
      <label className="field2"><span>닉네임</span>
        {/* 12/3 친구 API부터 친구는 닉네임이 아니라 8자리 친구 코드로 찾아서, 닉네임 뒤의 '#코드'를 뺐다 */}
        <span className="my-nick"><input maxLength={12} value={nick} onChange={(e) => setNick(e.target.value)} /></span>
        <em>{err || '닉네임을 바꿔도 친구 코드는 그대로예요'}</em></label>
      <label className="field2"><span>소개</span><textarea maxLength={60} value={bio} onChange={(e) => setBio(e.target.value)} /></label>
      <button className="btn solid full" disabled={saving} onClick={() => { void save() }}>{saving ? '저장하는 중' : '저장'}</button>
    </>
  )
}
