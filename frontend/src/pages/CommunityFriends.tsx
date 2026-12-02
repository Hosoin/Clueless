// 커뮤니티 친구: 닉네임#코드로 찾아 친구 요청, 받은 요청 수락·거절, 친구 목록, 보낸 요청 취소, 친구에게 보여 줄 옷 (담당: C)
// - 닉네임은 다른 사람과 겹칠 수 있어서(서버도 중복 허용) '닉네임#코드'로 찾는다. 내 코드는 위쪽에 보여 준다
// - 아직 친구 API가 없어 찾기는 입력한 닉네임·코드로 가짜 사람을 만들어 요청을 보낸다 (useMockStore의 friendOut)
// - 두 곳에서 연다: 커뮤니티 위쪽 친구 버튼(/community/friends)과 MY의 '친구' 숫자(/my/friends, 12/2). MY에서 열면 하단 탭은 MY 그대로이고
//   뒤로 가기·친구 프로필도 MY 안(/my/friends/:user)에서 열린다. 어느 쪽인지는 주소 앞부분(base)으로 정한다
// - 친구 줄을 누르면 친구 프로필(CommunityFriend.tsx). 친구에게 보여 줄 옷은 커뮤니티 첫 화면 위쪽의 옷걸이 버튼으로 간다(12/2, 이 화면 맨 아래 줄은 뺌)
import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useShallow } from 'zustand/react/shallow'
import { Back, NextIc, SearchIc } from '../components/Icons'
import { Face } from '../components/Face'
import { MY_CODE } from '../data/seed'
import { useMockStore } from '../stores/mock'
import { useSessionStore } from '../stores/session'
import { toast } from '../ui'

/** 찾기 칸의 글자를 닉네임과 코드로 나눈다. '지우#4821' → ['지우', '4821']. 코드가 없거나 4자리 숫자가 아니면 code는 '' */
const parseQuery = (q: string) => {
  const [nick = '', code = ''] = q.split('#').map((x) => x.trim())
  return { nick, code: /^\d{4}$/.test(code) ? code : '' }
}

/** 친구 화면 */
export default function CommunityFriends() {
  const nav = useNavigate()
  // MY에서 열었는지 (주소가 /my/friends). 돌아갈 곳과 친구 프로필 주소 앞부분이 달라진다
  const fromMy = useLocation().pathname.startsWith('/my')
  const base = fromMy ? '/my' : '/community'
  const { friends, friendIn, friendOut, acceptFriend, rejectFriend, sendFriendReq, cancelFriendReq } = useMockStore(useShallow((s) => ({
    friends: s.friends, friendIn: s.friendIn, friendOut: s.friendOut,
    acceptFriend: s.acceptFriend, rejectFriend: s.rejectFriend, sendFriendReq: s.sendFriendReq, cancelFriendReq: s.cancelFriendReq,
  })))
  const myNick = useSessionStore((s) => s.me.nick)
  const [q, setQ] = useState('')
  const { nick, code } = parseQuery(q)
  // 찾은 사람이 이미 친구이거나 요청을 보낸 사람인지 (닉네임·코드가 같으면 같은 사람으로 본다)
  const known = [...friends, ...friendOut].find((f) => f.nick === nick && f.code === code)
  /** 찾은 사람에게 친구 요청을 보낸다. 가짜 아이디는 '닉네임.코드'로 만든다 (진짜 API가 생기면 서버가 준 아이디를 쓴다) */
  const request = () => {
    if (!sendFriendReq({ user: `${nick}.${code}`, nick, code, why: '' })) return toast('이미 친구이거나 요청을 보낸 사람이에요')
    setQ(''); toast(`${nick}에게 친구 요청을 보냈어요`)
  }
  return (
    <section className="screen on" id="s-friends">
      <button className="backrow" onClick={() => nav(base)}><Back />{fromMy ? 'MY' : '커뮤니티'}</button>
      <div className="head pt4"><h1>Fri<i>ends</i></h1></div>
      <div className="pad">
        <label className="cm-search"><SearchIc /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="닉네임#코드" aria-label="닉네임#코드로 친구 찾기" /></label>
        <p className="cm-note">내 코드 <b>{myNick}#{MY_CODE}</b> · 닉네임은 겹칠 수 있어서 코드로 찾아요</p>
        {/* 찾기 결과: 코드까지 적어야 한 사람으로 정해진다 */}
        {q.trim() && (code && nick ? (
          <div className="cm-row static">
            <Face name={nick} className="cm-av" />
            <span className="mid"><b>{nick}</b><small>#{code}</small></span>
            {known ? <span className="end">{friends.some((f) => f.user === known.user) ? '친구' : '요청 보냄'}</span>
              : <button className="end ink" onClick={request}>친구 요청</button>}
          </div>
        ) : <p className="cm-note">#과 숫자 4자리 코드까지 입력해 주세요</p>)}
      </div>
      {friendIn.length > 0 && (
        <div className="cm-block">
          <p className="cm-label">받은 요청</p>
          {friendIn.map((r) => (
            <div key={r.user} className="cm-row static">
              <Face name={r.nick} className="cm-av" />
              <span className="mid"><b>{r.nick}</b><small>{r.why}</small></span>
              <span className="cm-acts">
                <button onClick={() => { rejectFriend(r.user); toast('요청을 거절했어요') }}>거절</button>
                <button className="ink" onClick={() => { acceptFriend(r.user); toast(`${r.nick}와 친구가 됐어요`) }}>수락</button>
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="cm-block">
        <p className="cm-label">친구 {friends.length}</p>
        {friends.length ? friends.map((f) => (
          <button key={f.user} className="cm-row" onClick={() => nav(`${base}/friends/${encodeURIComponent(f.user)}`)}>
            <Face name={f.nick} className="cm-av" />
            <span className="mid"><b>{f.nick}</b><small>{f.shared.length ? `옷 ${f.shared.length}벌 공개` : '공개한 옷 없음'}</small></span>
            <span className="end"><NextIc /></span>
          </button>
        )) : <p className="empty">아직 친구가 없어요. 위에서 닉네임#코드로 찾아 보세요</p>}
      </div>
      {friendOut.length > 0 && (
        <div className="cm-block">
          <p className="cm-label">보낸 요청</p>
          {friendOut.map((r) => (
            <div key={r.user} className="cm-row static">
              <Face name={r.nick} className="cm-av" />
              <span className="mid"><b>{r.nick}</b><small>수락을 기다리는 중</small></span>
              <span className="cm-acts"><button onClick={() => { cancelFriendReq(r.user); toast('친구 요청을 취소했어요') }}>취소</button></span>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
