// 커뮤니티 글 보기: 이 코디의 옷 · 내 옷장과 비교, 댓글·답글·댓글 좋아요, 내 옷으로 따라 입기 (담당: C)
// 댓글도 친구끼리만 주고받는다. 이름은 친구 닉네임으로 보여 주고, 모양은 커뮤니티 목업의 댓글(동그라미·이름·@상대·시간·좋아요·답글 달기·하트)을 따른다 (12/2)
// 12/2 친구 개편: 친구 글과 내 글만 볼 수 있다(친구가 아닌 사람의 글 주소로 오면 커뮤니티로 돌려보냄).
// 팔로우·글 저장 버튼과 챌린지 표시, 내 글의 공개 범위 표시는 없앴다
import { Fragment, useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router'
import { Back, Cmt, Heart } from '../components/Icons'
import { Face } from '../components/Face'
import { writeSheet } from '../sheets'
import type { Comment, Post as PostT } from '../data/types'
import { go, toLogin } from '../nav'
import { deleteMyPost, setCombo } from '../actions'
import { findItem, nameOf, owned } from '../rules'
import { useHomeStore } from '../stores/home'
import { useMockStore } from '../stores/mock'
import { useSessionStore } from '../stores/session'
import { useSettingsStore } from '../stores/settings'
import { useViewStore } from '../stores/view'
import { closeAll, openModal, showIn, toast } from '../ui'


/** 글 보기 화면 (주소의 :id로 글을 찾고, 없으면 들어온 탭으로 돌아감) */
export default function Post() {
  const nav = useNavigate()
  const { id } = useParams()
  const { posts, items, liked, friends, addComment, deleteComment, setReplyTo, toggleCommentLike, toggleLike } = useMockStore()
  const { loggedIn, me } = useSessionStore()
  const cmpOn = useSettingsStore((s) => s.cmpOn), postFrom = useViewStore((s) => s.postFrom)
  const p = posts.find((x) => x.id === Number(id))
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  // 답글을 다는 상대 아이디 ('@이름'으로 부를 사람). 댓글에 달면 그 댓글 쓴 사람, 답글에 달면 그 답글 쓴 사람이다.
  // 어느 댓글 밑에 달지는 p.replyTo(댓글 순서)가 정한다. 답글은 한 단계만 들여 쓰고 상대는 '@이름'으로 표시한다
  const [reWho, setReWho] = useState<string | null>(null)
  const [focusIn, setFocusIn] = useState(0)
  useEffect(() => { if (focusIn) { showIn(input.current); input.current?.focus({ preventScroll: true }) } }, [focusIn])
  if (!p) return <Navigate to={postFrom} replace />
  // 친구 글·내 글이 아니면 볼 수 없다 (커뮤니티는 친구끼리만). 주소를 직접 쳐서 들어온 경우를 막는다
  if (!p.mine && !friends.some((f) => f.user === p.user)) return <Navigate to="/community" replace />
  const mine = !!p.mine
  const who = mine ? me.nick : friends.find((f) => f.user === p.user)?.nick ?? p.user
  // 댓글 목록은 글을 만들 때 채워 둔다 (stores/mock.ts의 withComments). 그리는 중에는 읽기만 한다 (코드 리뷰 23번)
  const cm = p.cmList ?? [], reTo = p.replyTo != null ? cm[p.replyTo] : undefined
  const back = () => { setReplyTo(p.id, null); nav(postFrom) }
  /** 화면에 보일 이름: 내 아이디·옛 예시의 내 닉네임이면 '나'가 아니라 내 닉네임, 친구면 친구 닉네임 */
  const nm = (u: string) => (u === me.nick ? me.nick : nameOf(u, friends, me))
  /** 답글 달기: c를 쓴 사람에게 i번째 댓글 밑으로 답글을 단다 */
  const startReply = (i: number, c: Comment) => {
    if (needLogin('로그인하면 답글을 쓸 수 있어요')) return
    setReplyTo(p.id, i); setReWho(c.u); setFocusIn((n) => n + 1) // 값이 바뀌면 입력칸으로 옮겨 간다 (그리는 중 Date.now를 부르지 않게 1씩 올림)
  }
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
          <p><b>{name}</b>{c.to && <em className="at">@{nm(c.to)}</em>}{c.t}</p>
          <span>{c.ago}{c.likes > 0 && <i>좋아요 {c.likes}</i>}
            <button className="link xs" onClick={() => startReply(i, c)}>답글 달기</button>
            {c.me && <button className="link xs" onClick={() => {
              if (deleteComment(p.id, i, j)) toast('댓글을 지웠어요')
            }}>삭제</button>}
          </span>
        </div>
        <button className="clike" aria-pressed={c.liked} aria-label="댓글 좋아요" onClick={() => {
          if (needLogin('로그인하면 좋아요를 누를 수 있어요')) return
          toggleCommentLike(p.id, i, j)
        }}><Heart on={c.liked} /></button>
      </div>
    )
  }
  const status = (w: PostT['wear'][number]) => {
    if (mine || !cmpOn) return null
    const it = w[2] ? findItem(items, w[2]) : undefined
    if (!it) return <p className="s no">내 옷장에 없어요</p>
    return w[3] === 'same' ? <p className="s">내 옷장에 있어요</p> : <p className="s">비슷한 옷: {it.name}</p>
  }
  return (
    <section className="screen on" id="s-post">
      <div className="dimg"><img src={p.img} alt="" style={{ objectPosition: p.pos }} /><button className="back" aria-label="뒤로" onClick={back}><Back /></button></div>
      <div className="pad">
        <div className="urow"><Face mine={mine} name={who} className={`uav ${mine ? 'me' : ''}`} />
          <div><p className="nm">{who}</p><p className="sub">{p.ago}</p></div>
          {mine && <button className="btn" onClick={() => writeSheet(p)}>수정</button>}
        </div>
        <p className="dcap">{p.body}</p>
        <div className="dacts">
          <button aria-pressed={liked.has(p.id)} onClick={() => { if (needLogin('로그인하면 좋아요를 누를 수 있어요')) return; toggleLike(p.id) }}><Heart on={liked.has(p.id)} />{p.likes}</button>
          <button aria-label="댓글 쓰기" onClick={() => setFocusIn(Date.now())}><Cmt />{p.cmts}</button>
        </div>
        <p className="secttl">{mine || !cmpOn ? '이 코디의 옷' : '이 코디의 옷 · 내 옷장과 비교'}</p>
        <div className="list">{p.wear.map((w, i) => <div className="mrow" key={i}><span className="sw" style={{ background: w[1] }} /><p className="n">{w[0]}</p>{status(w)}</div>)}</div>
        <p className="secttl">댓글 {p.cmts}</p>
        {cm.map((c, i) => <Fragment key={i}>{row(c, i)}{c.replies.map((r, j) => row(r, i, j))}</Fragment>)}
        {reTo && <p className="cmto">{nm(reWho ?? reTo.u)}님에게 답글 남기는 중<button className="link xs" onClick={cancelReply}>취소</button></p>}
        {/* 입력 줄 (목업 모양): 내 프로필 동그라미, 둥근 입력칸, [게시]. 글자를 쓰기 전에는 [게시]가 흐리게 꺼져 있다 */}
        <div className="cmform">
          <Face mine name={me.nick} className="cm-av cmt-av me" />
          <input ref={input} maxLength={100} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) send() }}
            placeholder={!loggedIn ? '로그인하면 댓글을 쓸 수 있어요' : reTo ? '답글 달기' : '댓글 달기'} aria-label={reTo ? '답글 쓰기' : '댓글 쓰기'} />
          <button className="send" disabled={!text.trim()} onClick={send}>게시</button>
        </div>
        {mine ? (
          // 예시 '내 글'은 로그인하지 않아도 커뮤니티에 보인다. '수정'은 로그인 화면으로 보내는데 삭제만 바로 지워져서,
          // 삭제도 needLogin을 거쳐 로그인 화면으로 보낸다 (코드 리뷰 11/27 6번)
          <button className="link danger" style={{ marginTop: 10 }} onClick={() => !needLogin('로그인하면 글을 삭제할 수 있어요') && openModal(() => (
            <>
              <h3>이 글을 삭제할까요?</h3><p className="sub">삭제하면 되돌릴 수 없어요</p>
              <div className="col mt18">
                {/* 창 안의 버튼이라 nav()가 아니라 go(): 창을 열 때 쌓은 방문 기록 칸을 MY로 바꿔 끼워, MY에서 뒤로가기가 꼬이지 않게 (코드 리뷰 17번) */}
                <button className="btn solid" onClick={() => { deleteMyPost(p.id); closeAll(); go('/my'); toast('글을 삭제했어요') }}>삭제</button>
                <button className="btn" onClick={closeAll}>취소</button>
              </div>
            </>
          ))}>이 글 삭제</button>
        ) : (
          <div className="row2 stick">
            <button className="btn solid" disabled={!owned(p, items)} onClick={() => {
              setCombo(p.wear.map((w) => w[2]).filter((x): x is number => !!x && !!findItem(items, x))); useHomeStore.getState().setHomeView('rows'); nav('/'); toast('내 옷장에서 비슷한 옷으로 맞췄어요')
            }}>{owned(p, items) ? '내 옷으로 따라 입기' : '내 옷장에 맞는 옷이 없어요'}</button>
          </div>
        )}
      </div>
    </section>
  )
}
