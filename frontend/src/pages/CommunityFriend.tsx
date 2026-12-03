// 친구 프로필: 친구가 보여 주는 옷(옷장 탭)과 올린 코디(OOTD 탭), 이 친구에게 코디 골라 달라고 하기 (담당: C)
// - 주소: /community/friends/:user 또는 MY에서 연 /my/friends/:user (user는 친구 아이디, 12/2). 친구가 아니면(끊었거나 잘못된 주소) 같은 쪽 친구 화면으로 돌려보낸다
// - 친구 옷은 아직 API가 없어 예시 옷 사진(exampleItem)으로 그린다. 친구가 고른 옷(Friend.shared)만 보인다
// - '친구 끊기': 확인 창에서 한 번 더 묻고 친구 목록에서 뺀다(removeFriend, 가짜 데이터). 빼면 이 친구를 찾지 못해 아래 Navigate가 친구 화면으로 돌려보낸다
import { useState } from 'react'
import { Navigate, useLocation, useNavigate, useParams } from 'react-router'
import { useShallow } from 'zustand/react/shallow'
import { Back } from '../components/Icons'
import { Face } from '../components/Face'
import { PostCard } from '../components/PostCard'
import { exampleItem } from '../data/seed'
import { useMockStore } from '../stores/mock'
import { closeModal, openModal, toast } from '../ui'

/**
 * '친구 끊기' 확인 창을 연다. 실수로 끊지 않게 바로 끊지 않고 한 번 더 묻는다 (글 삭제 창과 같은 모양: 제목·설명·[취소][친구 끊기]).
 * 끊으면 창을 닫고 알린다. 화면 이동은 하지 않는다: 친구 목록에서 빠지면 CommunityFriend가 친구 화면으로 돌려보낸다(replace라 뒤로 가기로 돌아오지 않음)
 */
function confirmUnfriend(user: string, nick: string) {
  openModal(() => (
    <>
      <h3>{nick}님과 친구를 끊을까요?</h3>
      <p className="sub">서로 공개한 옷과 OOTD를 더 볼 수 없어요.<br />다시 친구가 되려면 친구 요청을 보내야 해요</p>
      <div className="row2 mt18">
        <button className="btn" onClick={closeModal}>취소</button>
        <button className="btn solid" onClick={() => { useMockStore.getState().removeFriend(user); closeModal(); toast(`${nick}님과 친구를 끊었어요`) }}>친구 끊기</button>
      </div>
    </>
  ))
}

/** 친구 프로필 화면 */
export default function CommunityFriend() {
  const nav = useNavigate()
  const { user = '' } = useParams()
  // MY에서 열었으면 글 보기에서 돌아올 주소·친구 화면 주소도 MY 쪽으로 (하단 탭이 MY에 머물게)
  const base = useLocation().pathname.startsWith('/my') ? '/my' : '/community'
  const { friends, posts, liked } = useMockStore(useShallow((s) => ({ friends: s.friends, posts: s.posts, liked: s.liked })))
  // 옷장 / OOTD 탭. 이 화면에서만 쓰고 다른 친구로 가면 다시 옷장부터 보여 주면 돼서 useState에 둔다
  const [tab, setTab] = useState<'closet' | 'ootd'>('closet')
  const f = friends.find((x) => x.user === user)
  if (!f) return <Navigate to={`${base}/friends`} replace />
  const theirs = posts.filter((p) => p.user === f.user).sort((a, b) => a.min - b.min)
  const from = `${base}/friends/${encodeURIComponent(f.user)}`
  return (
    <section className="screen on" id="s-friend">
      <button className="backrow" onClick={() => nav(-1)}><Back />뒤로</button>
      <div className="cm-prof">
        <Face name={f.nick} className="cm-av xl" />
        <p className="nm">{f.nick}</p>
        <p className="sub">#{f.code} · 옷 {f.shared.length}벌 공개 · OOTD {f.ootd}</p>
        <button className="btn solid" onClick={() => nav(`/community/ask?to=${encodeURIComponent(f.user)}`)}>코디 골라 달라고 하기</button>
        {/* 친구 끊기: 되돌리기 번거로운 일이라 큰 버튼 대신 작은 회색 글씨로 아래에 둔다 (12/3 요청) */}
        <button className="link cm-unfriend" onClick={() => confirmUnfriend(f.user, f.nick)}>친구 끊기</button>
      </div>
      <div className="tabs cm-tabs">
        <button className={tab === 'closet' ? 'on' : ''} onClick={() => setTab('closet')}>옷장 {f.shared.length}</button>
        <button className={tab === 'ootd' ? 'on' : ''} onClick={() => setTab('ootd')}>OOTD</button>
      </div>
      <div className="pad">
        {tab === 'closet' ? (
          f.shared.length ? (
            <div className="cm-grid">{f.shared.map((id) => { const it = exampleItem(id); return it && <div key={id} className="cm-tile"><img src={it.img} alt={it.name} /><span className="nm">{it.name}</span></div> })}</div>
          ) : <p className="empty">아직 보여 준 옷이 없어요</p>
        ) : theirs.length ? (
          <div className="feed">{theirs.map((p) => <PostCard key={p.id} p={p} name={f.nick} liked={liked.has(p.id)} from={from} />)}</div>
        ) : <p className="empty">아직 올린 코디가 없어요</p>}
      </div>
    </section>
  )
}
