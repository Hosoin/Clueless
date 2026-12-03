// 커뮤니티 글 보기: 사진·설명·좋아요, 댓글·답글·댓글 좋아요 (담당: C)
// 댓글도 친구끼리만 주고받는다. 이름은 친구 닉네임으로 보여 주고, 모양은 커뮤니티 목업의 댓글(동그라미·이름·@상대·시간·좋아요·답글 달기·하트)을 따른다 (12/2)
// 12/2 친구 개편: 친구 글과 내 글만 볼 수 있다(친구가 아닌 사람의 글 주소로 오면 커뮤니티로 돌려보냄). 12/3부터 친구는 서버 친구 목록(useFriends)
// 팔로우·글 저장 버튼과 챌린지 표시, 내 글의 공개 범위 표시는 없앴다.
// '이 코디의 옷 · 내 옷장과 비교' 목록도 뺐다: 커뮤니티 테이블 초안(ootd_posts)에 글과 옷을 잇는 칸이 없다 (12/2)
// 12/3 팀 정책(이슈 #180): 내 댓글은 [수정]·[삭제], 내 글이면 친구 댓글도 [삭제]할 수 있다(수정은 안 됨). 댓글은 100자, 공백만은 안 된다.
//   답글·댓글 좋아요는 정책 밖이라 화면에서 숨겼다
import { Fragment, useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router'
import { Back, Cmt, Heart } from '../components/Icons'
import { Face } from '../components/Face'
import { writeSheet } from '../sheets'
import type { Comment } from '../data/types'
import { go, toLogin } from '../nav'
import { deleteMyPost } from '../actions'
import { nameOf } from '../rules'
import { useMockStore } from '../stores/mock'
import { useFriends } from '../queries/friends'
import { errorText } from '../api/error'
import { useSessionStore } from '../stores/session'
import { useViewStore } from '../stores/view'
import { closeAll, openModal, showIn, toast } from '../ui'


/** 글 보기 화면 (주소의 :id로 글을 찾고, 없으면 들어온 탭으로 돌아감) */
export default function Post() {
  const nav = useNavigate()
  const { id } = useParams()
  // toggleCommentLike(댓글 좋아요)는 댓글 하트를 숨기면서(12/3) 쓰지 않아 빼 두었다. 하트를 되살리면 여기에도 다시 넣는다
  const { posts, liked, addComment, deleteComment, editComment, setReplyTo, toggleLike } = useMockStore()
  const { loggedIn, me } = useSessionStore()
  // 서버 친구 목록 (12/3 친구 API #177). 친구 글인지·쓴 사람 이름은 이것으로 정한다. 글·댓글은 아직 가짜 데이터다
  const friendList = useFriends()
  const friends = friendList.data ?? []
  const postFrom = useViewStore((s) => s.postFrom)
  const p = posts.find((x) => x.id === Number(id))
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  // 답글을 다는 상대 아이디 ('@이름'으로 부를 사람). 댓글에 달면 그 댓글 쓴 사람, 답글에 달면 그 답글 쓴 사람이다.
  // 어느 댓글 밑에 달지는 p.replyTo(댓글 순서)가 정한다. 답글은 한 단계만 들여 쓰고 상대는 '@이름'으로 표시한다
  const [reWho, setReWho] = useState<string | null>(null)
  const [focusIn, setFocusIn] = useState(0)
  // 고치고 있는 내 댓글의 순서와 고치는 글자 (안 고치면 null). 한 번에 댓글 하나만 고친다
  const [editing, setEditing] = useState<number | null>(null)
  const [editText, setEditText] = useState('')
  useEffect(() => { if (focusIn) { showIn(input.current); input.current?.focus({ preventScroll: true }) } }, [focusIn])
  if (!p) return <Navigate to={postFrom} replace />
  // 친구 글인데 친구 목록을 아직 불러오는 중(또는 실패)이면 돌려보내지 않고 기다린다 (목록 없이 판단하면 친구 글도 쫓겨난다)
  if (!p.mine && !friendList.data) {
    return <section className="screen on" id="s-post"><div className="pad">{friendList.isError
      ? <div className="empty">{errorText(friendList.error)}<br /><button className="btn mt8" onClick={() => void friendList.refetch()}>다시 불러오기</button></div>
      : <p className="note">불러오는 중이에요</p>}</div></section>
  }
  // 친구 글·내 글이 아니면 볼 수 없다 (커뮤니티는 친구끼리만). 주소를 직접 쳐서 들어온 경우를 막는다
  if (!p.mine && !friends.some((f) => f.user === p.user)) return <Navigate to="/community" replace />
  const mine = !!p.mine
  const who = mine ? me.nick : friends.find((f) => f.user === p.user)?.nick ?? p.user
  // 댓글 목록은 글을 만들 때 채워 둔다 (stores/mock.ts의 withComments). 그리는 중에는 읽기만 한다 (코드 리뷰 23번)
  const cm = p.cmList ?? [], reTo = p.replyTo != null ? cm[p.replyTo] : undefined
  const back = () => { setReplyTo(p.id, null); nav(postFrom) }
  /** 화면에 보일 이름: 내 아이디·옛 예시의 내 닉네임이면 '나'가 아니라 내 닉네임, 친구면 친구 닉네임 */
  const nm = (u: string) => (u === me.nick ? me.nick : nameOf(u, friends, me))
  /** 답글 달기: c를 쓴 사람에게 i번째 댓글 밑으로 답글을 단다.
   *  [답글 달기] 버튼을 숨기면서(12/3, 대댓글 안 함) 쓰지 않아 주석으로 막았다. 버튼을 되살리면 함께 푼다
  const startReply = (i: number, c: Comment) => {
    if (needLogin('로그인하면 답글을 쓸 수 있어요')) return
    setReplyTo(p.id, i); setReWho(c.u); setFocusIn((n) => n + 1) // 값이 바뀌면 입력칸으로 옮겨 간다 (그리는 중 Date.now를 부르지 않게 1씩 올림)
  } */
  const cancelReply = () => { setReplyTo(p.id, null); setReWho(null) }
  /** 로그인이 필요한 일(댓글·답글·좋아요·글 삭제)을 로그인 없이 하려 하면 알림을 띄우고 로그인 화면으로 보낸다.
   *  로그인이 끝나면 이 글로 돌아온다. 결과: 막았으면 true (코드 리뷰 21번: 글 좋아요에도 적용) */
  const needLogin = (msg: string) => { if (loggedIn) return false; toast(msg); toLogin(`/post/${p.id}`); return true }
  const send = () => {
    if (needLogin('로그인하면 댓글을 쓸 수 있어요')) return
    const t = text.trim(); if (!t) return toast('댓글 내용을 적어 주세요')
    // 쓴 사람은 내 아이디로 남긴다(화면 이름은 nm). 답글이면 부른 상대를 to로 (나에게 단 답글은 부르지 않음)
    const to = reTo && reWho && reWho !== me.handle && reWho !== me.nick ? reWho : undefined
    const nc: Comment = { u: me.handle, t, ago: '방금', me: true, likes: 0, liked: false, replies: [], ...(to ? { to } : {}) }
    if (!addComment(p.id, p.replyTo ?? undefined, nc)) return
    setText(''); setReWho(null)
    toast(reTo ? '답글을 달았어요' : '댓글을 달았어요'); setFocusIn(Date.now())
  }
  /** 댓글 한 줄 (목업 모양, 12/2): 왼쪽 프로필 동그라미, 이름과 내용(답글이면 '@상대'), 아래 줄에 시간·좋아요 수·답글 달기·삭제, 오른쪽 하트.
   *  j가 있으면 i번째 댓글의 j번째 답글이라 들여 쓰고 동그라미를 작게 그린다. 답글에도 [답글 달기]가 있어 같은 줄에 이어 단다 */
  const row = (c: Comment, i: number, j?: number) => {
    const re = j !== undefined, name = nm(c.u)
    return (
      <div className={`cmt${re ? ' re' : ''}`} key={re ? `${i}-${j}` : i}>
        <Face mine={c.me} name={name} className={`cm-av ${re ? 'sm' : 'cmt-av'} ${c.me ? 'me' : ''}`} />
        <div className="cb">
          {editing === i && !re ? (
            /* 내 댓글 고치기: 그 자리에서 고치고 [저장]·[취소]. 100자, 공백만이면 [저장]이 꺼진다 (정책 #180) */
            <div className="cmt-edit">
              <input autoFocus maxLength={100} value={editText} onChange={(e) => setEditText(e.target.value)} aria-label="댓글 고치기" />
              <button className="link xs ink" disabled={!editText.trim()} onClick={() => {
                if (editComment(p.id, i, editText)) { setEditing(null); toast('댓글을 고쳤어요') }
              }}>저장</button>
              <button className="link xs" onClick={() => setEditing(null)}>취소</button>
            </div>
          ) : <p><b>{name}</b>{c.to && <em className="at">@{nm(c.to)}</em>}{c.t}</p>}
          {/* 댓글 좋아요 수·[답글 달기]는 숨김 (12/3): 팀 커뮤니티 정책(이슈 #180·#181)에서 댓글 좋아요와 대댓글을 하지 않기로 함.
              코드와 가짜 데이터는 그대로 두고 화면에서만 가린다. 다시 보이려면 아래 주석을 푼다 */}
          <span>{c.ago}{/* c.likes > 0 && <i>좋아요 {c.likes}</i> */}
            {/* <button className="link xs" onClick={() => startReply(i, c)}>답글 달기</button> */}
            {/* 내 댓글: [수정]·[삭제]. 내 글이면 친구 댓글도 [삭제]만 (정책 #180: 글 작성자는 남의 댓글을 지울 수 있지만 고칠 수는 없다) */}
            {c.me && !re && editing !== i && <button className="link xs" onClick={() => { setEditing(i); setEditText(c.t) }}>수정</button>}
            {(c.me || mine) && editing !== i && <button className="link xs" onClick={() => {
              if (deleteComment(p.id, i, j)) { if (editing !== null && editing >= i) setEditing(null); toast('댓글을 지웠어요') }
            }}>삭제</button>}
          </span>
        </div>
        {/* 댓글 하트(댓글 좋아요)는 숨김 (12/3, 위와 같은 이유)
        <button className="clike" aria-pressed={c.liked} aria-label="댓글 좋아요" onClick={() => {
          if (needLogin('로그인하면 좋아요를 누를 수 있어요')) return
          toggleCommentLike(p.id, i, j)
        }}><Heart on={c.liked} /></button> */}
      </div>
    )
  }
  return (
    <section className="screen on" id="s-post">
      {/* 제목 줄 (커뮤니티 목업): 뒤로 가기, 가운데 '○○의 코디', 내 글이면 오른쪽 [수정] */}
      <div className="pc-bar-top">
        <button className="bk" aria-label="뒤로" onClick={back}><Back /></button>
        <p className="tt">{mine ? '내 코디' : `${who}의 코디`}</p>
        {mine ? <button className="rt" onClick={() => writeSheet(p)}>수정</button> : <span className="rt" />}
      </div>
      <div className="pad">
        {/* 사진: 안쪽 여백 안에, 커뮤니티 격자 카드와 같은 3:4 비율·같은 보이는 위치(pos)로. 그래야 격자에서 보던 모습이 그대로 보인다.
            예전에는 화면 가로를 꽉 채운 넓은 칸에 넣어서 세로로 긴 사진의 위아래가 잘렸다 (12/2) */}
        <div className="pc-photo"><img src={p.img} alt="" style={{ objectPosition: p.pos }} /></div>
        {/* 쓴 사람 + 설명 한 줄, 오른쪽에 좋아요·댓글 수. 아래 줄에 올린 때와 입은 옷 수 */}
        <div className="pc-cap">
          <p><b>{who}</b>{p.body}</p>
          <button className={`pc-heart ${liked.has(p.id) ? 'on' : ''}`} aria-pressed={liked.has(p.id)} aria-label="좋아요" onClick={() => { if (needLogin('로그인하면 좋아요를 누를 수 있어요')) return; toggleLike(p.id) }}><Heart on={liked.has(p.id)} />{p.likes}</button>
          <button className="pc-heart" aria-label="댓글 쓰기" onClick={() => setFocusIn(Date.now())}><Cmt />{cm.length}</button>
        </div>
        {/* 입은 옷은 보여 주지 않는다 (12/2): 오늘 코디는 사진과 한 줄만 올리고, 테이블 초안(ootd_posts)에도 글과 옷을 잇는 칸이 없다 */}
        <p className="pc-sub">{p.ago}</p>
        {/* 댓글 수는 보이는 댓글 목록의 개수로 센다 (12/3 버그: 가짜 데이터의 숫자 cmts와 실제 예시 댓글 수가 달라 '댓글 5'인데 목록이 비어 있었다.
            정책 #180도 목록과 집계가 일치해야 한다고 한다). 서버를 연결하면 응답의 commentCount를 쓴다 */}
        <p className="secttl">댓글 {cm.length}</p>
        {/* 답글(대댓글)은 숨김 (12/3): 예시 댓글에 들어 있는 답글도 보이지 않게 댓글 줄만 그린다. 다시 보이려면 아래 주석의 답글 부분을 되살린다
            {cm.map((c, i) => <Fragment key={i}>{row(c, i)}{c.replies.map((r, j) => row(r, i, j))}</Fragment>)} */}
        {cm.map((c, i) => <Fragment key={i}>{row(c, i)}</Fragment>)}
        {mine && (
          // 예시 '내 글'은 로그인하지 않아도 커뮤니티에 보인다. '수정'은 로그인 화면으로 보내는데 삭제만 바로 지워져서,
          // 삭제도 needLogin을 거쳐 로그인 화면으로 보낸다 (코드 리뷰 11/27 6번)
          <button className="link danger" style={{ marginTop: 10 }} onClick={() => !needLogin('로그인하면 글을 삭제할 수 있어요') && openModal(() => (
            <>
              <h3>이 글을 삭제할까요?</h3><p className="sub">삭제하면 되돌릴 수 없어요</p>
              {/* [취소]·[삭제]를 한 줄에 나란히 (12/2: 위아래로 쌓여 있던 것을 바꿈) */}
              <div className="row2 mt18">
                <button className="btn" onClick={closeAll}>취소</button>
                {/* 창 안의 버튼이라 nav()가 아니라 go(): 창을 열 때 쌓은 방문 기록 칸을 MY로 바꿔 끼워, MY에서 뒤로가기가 꼬이지 않게 (코드 리뷰 17번) */}
                <button className="btn solid" onClick={() => { deleteMyPost(p.id); closeAll(); go('/my'); toast('글을 삭제했어요') }}>삭제</button>
              </div>
            </>
          ))}>이 글 삭제</button>
        )}
      </div>
      {/* 댓글 입력 줄 (커뮤니티 목업): 화면 아래, 하단 탭 바로 위에 붙어 있다(cm-dock). 내 프로필 동그라미, 둥근 입력칸, [게시].
          글자를 쓰기 전에는 [게시]가 흐리게 꺼져 있고, 답글을 다는 중이면 그 위에 '○○님에게 답글 남기는 중 · 취소'가 뜬다.
          예전 '내 옷으로 따라 입기' 줄이 있던 자리다 (12/2: 글과 옷을 잇는 데이터가 테이블 초안에 없어 따라 입기는 뺐다) */}
      <div className="cm-dock pc-bar">
        {reTo && <p className="cmto">{nm(reWho ?? reTo.u)}님에게 답글 남기는 중<button className="link xs" onClick={cancelReply}>취소</button></p>}
        <div className="cmform">
          <Face mine name={me.nick} className="cm-av cmt-av me" />
          <input ref={input} maxLength={100} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) send() }}
            placeholder={!loggedIn ? '로그인하면 댓글을 쓸 수 있어요' : reTo ? '답글 달기' : '댓글 달기'} aria-label={reTo ? '답글 쓰기' : '댓글 쓰기'} />
          <button className="send" disabled={!text.trim()} onClick={send}>게시</button>
        </div>
      </div>
    </section>
  )
}
