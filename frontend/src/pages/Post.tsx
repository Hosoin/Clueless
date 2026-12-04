// OOTD 글 보기: 사진·설명·좋아요, 댓글 (담당: C)
// - 12/4 OOTD API 연결 (api/ootd.ts, queries/ootd.ts). 주소 /post/:id의 id는 서버 글 id(문자열)다.
//   글: GET /api/community/posts/{id} · 사진: 응답의 imageUrl(<img src>, 세션 쿠키로 받음)
//   좋아요: PUT/DELETE /posts/{id}/like · 댓글: GET/POST /posts/{id}/comments, PATCH/DELETE /comments/{commentId} · 글 삭제: DELETE /posts/{id}
// - 볼 수 있는 글은 서버가 정한다(내 글과 지금 친구의 글). 볼 수 없거나 지워진 글은 404로 와서 '글을 찾을 수 없어요'와 [돌아가기]를 보여 준다.
//   예전에는 앱이 친구 목록으로 직접 걸렀다
// - 로그인하지 않았으면 서버가 글을 주지 않으므로(401) 로그인 안내를 보여 준다
// - 댓글 버튼은 서버가 주는 canEdit·canDelete로 보인다 (정책 #180: 내 댓글은 [수정]·[삭제], 내 글이면 친구 댓글도 [삭제]만).
//   댓글은 100자, 공백만은 안 된다. 오래된 순 20개씩, 더 있으면 [댓글 더 보기]
// - 답글(대댓글)·댓글 좋아요는 정책 밖이라 없다 (12/3). 예전 가짜 데이터용 답글 코드는 서버 연결과 함께 뺐다
// - 글 [수정]은 글 수정 창(WriteSheet, sheets.tsx의 writeSheet). [이 글 삭제]는 확인 창을 거쳐 지우고 들어온 화면으로 돌아간다
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router'
import { Back, Cmt, Heart } from '../components/Icons'
import { Face } from '../components/Face'
import { writeSheet } from '../sheets'
import { go, toLogin } from '../nav'
import { agoLabel } from '../rules'
import { COMMENT_MAX } from '../api/ootd'
import type { OotdComment } from '../api/ootd'
import { ApiError, errorText } from '../api/error'
import { useAddComment, useDeleteComment, useDeletePost, useEditComment, useLike, useOotdComments, useOotdPost } from '../queries/ootd'
import { useSessionStore } from '../stores/session'
import { useViewStore } from '../stores/view'
import { closeAll, openModal, showIn, toast } from '../ui'

/** 글 삭제 확인 창의 내용. 지우는 동안 버튼을 막고, 지우면 창을 닫고 들어온 화면으로 돌아간다 */
function DeletePost({ postId, back }: { postId: string; back: string }) {
  const del = useDeletePost()
  return (
    <>
      <h3>이 글을 삭제할까요?</h3><p className="sub">삭제하면 되돌릴 수 없어요</p>
      <div className="row2 mt18">
        <button className="btn" onClick={closeAll}>취소</button>
        {/* 창 안의 버튼이라 nav()가 아니라 go(): 창을 열 때 쌓은 방문 기록 칸을 바꿔 끼워 뒤로가기가 꼬이지 않게 (코드 리뷰 17번) */}
        <button className="btn solid" disabled={del.isPending} onClick={() => del.mutate(postId, { onSuccess: () => { closeAll(); go(back); toast('글을 삭제했어요') } })}>삭제</button>
      </div>
    </>
  )
}

/** 글 보기 화면 */
export default function Post() {
  const nav = useNavigate()
  const { id = '' } = useParams()
  const loggedIn = useSessionStore((s) => s.loggedIn)
  const me = useSessionStore((s) => s.me)
  const postFrom = useViewStore((s) => s.postFrom)
  const post = useOotdPost(id)
  const cm = useOotdComments(id)
  const like = useLike(), add = useAddComment(), edit = useEditComment(), del = useDeleteComment()
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  // 댓글 입력칸으로 옮겨 갈 때 1씩 올린다 (그리는 중에 Date.now를 부르지 않게)
  const [focusIn, setFocusIn] = useState(0)
  // 고치고 있는 내 댓글의 id와 고치는 글자 (안 고치면 null). 한 번에 댓글 하나만 고친다
  const [editing, setEditing] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  // '3시간 전'을 셀 지금 시각 (화면을 열 때 한 번)
  const [now] = useState(() => Date.now())
  useEffect(() => { if (focusIn) { showIn(input.current); input.current?.focus({ preventScroll: true }) } }, [focusIn])
  // 댓글을 쓴 뒤 받을 페이지가 더 있으면 끝까지 이어 받는다. 댓글은 오래된 순이라, 20개가 넘으면 방금 쓴 댓글이
  // [댓글 더 보기] 뒤에 숨었다 (#227 리뷰 10번). 다시 받는 중에는 기다린다(다음 페이지 받기가 다시 받기를 끊지 않게)
  // 이어 받는 중인지는 ref에 둔다: 그리기마다 도는 effect가 끝나거나 실패하면 끄는데, effect 안에서 state를 바꾸면 다시 그려지기 때문.
  // 다시 받는 중이면 기다리고, 끝까지 받았거나(더 없음) 실패하면 끈다. 실패해도 '더 있음'이 그대로라
  // 예전에는 실패 → 다시 그림 → 다시 요청이 끝없이 이어졌다 (#227 재리뷰 1번)
  const followNew = useRef(false)
  useEffect(() => {
    if (!followNew.current || cm.fetching) return
    if (cm.isError || !cm.hasMore) { followNew.current = false; return }
    cm.loadMore()
  })
  // 뒤로: 앱 안에서 들어왔으면(방문 기록이 앞에 있으면) 진짜 뒤로 간다. 예전에는 들어온 화면(postFrom)으로 새로 이동해서
  // 기록이 '친구 프로필 → 글 → 친구 프로필'로 쌓였고, 친구 프로필의 뒤로(nav(-1))가 다시 글로 와 둘 사이를 끝없이 오갔다 (12/4).
  // 링크로 바로 열었거나 새로고침해서 앞 기록이 없으면(라우터가 적는 순번 idx가 0) 들어온 화면으로 가되, 기록을 쌓지 않게 바꿔 끼운다.
  // idx는 react-router가 history.state에 적는 값이고, 창을 열 때 쌓는 칸(ui.tsx pushOverlay)도 그대로 둔다
  const back = () => ((window.history.state?.idx ?? 0) > 0 ? nav(-1) : nav(postFrom, { replace: true }))
  const bar = (title: string, right: ReactNode = <span className="rt" />) => (
    <div className="pc-bar-top">
      <button className="bk" aria-label="뒤로" onClick={back}><Back /></button>
      <p className="tt">{title}</p>{right}
    </div>
  )

  // 로그인 전: 서버가 글을 주지 않는다. 로그인하면 이 글로 돌아온다
  if (!loggedIn) {
    return (
      <section className="screen on" id="s-post">{bar('코디')}
        <div className="pad"><p className="cm-guest">로그인하면 친구들의 코디를 볼 수 있어요</p>
          <button className="btn solid full" onClick={() => toLogin(`/post/${encodeURIComponent(id)}`)}>로그인하기</button></div>
      </section>
    )
  }
  // 불러오는 중·실패. 404(지워졌거나 친구 글이 아님)는 다시 불러와도 같아서 [돌아가기]만.
  // 404는 전에 받은 글(data)이 남아 있어도 먼저 보여 준다: 보는 동안 글이 지워지거나 친구를 끊으면, 다시 받기가 404여도
  // TanStack Query가 예전 글을 두어서 [게시]를 누를 때마다 404 알림만 반복됐다 (#227 리뷰 3번)
  const gone = post.error instanceof ApiError && post.error.status === 404
  if (gone || !post.data) {
    return (
      <section className="screen on" id="s-post">{bar('코디')}
        <div className="pad">{gone || post.isError
          ? <div className="empty">{errorText(post.error)}<br />
            {gone ? <button className="btn mt8" onClick={back}>돌아가기</button> : <button className="btn mt8" onClick={() => void post.refetch()}>다시 불러오기</button>}</div>
          : <p className="note">불러오는 중이에요</p>}</div>
      </section>
    )
  }

  const p = post.data
  const who = p.mine ? me.nick : p.authorNickName ?? '이름 없음'
  const comments = cm.comments ?? []
  const send = () => {
    const t = text
    if (!t.trim()) return toast('댓글 내용을 적어 주세요')
    add.mutate({ postId: p.postId, body: t }, { onSuccess: () => { setText(''); followNew.current = true; toast('댓글을 달았어요') } })
  }
  /** 댓글 한 줄 (목업 모양, 12/2): 왼쪽 프로필 동그라미, 이름과 내용, 아래 줄에 시간과 [수정]·[삭제] */
  const row = (c: OotdComment) => {
    const name = c.authorNickName ?? '이름 없음'
    const isMine = c.canEdit // 서버가 '고칠 수 있음'을 준 댓글 = 내가 쓴 댓글
    return (
      <div className="cmt" key={c.commentId}>
        <Face mine={isMine} name={isMine ? me.nick : name} className={`cm-av cmt-av ${isMine ? 'me' : ''}`} />
        <div className="cb">
          {editing === c.commentId ? (
            /* 내 댓글 고치기: 그 자리에서 고치고 [저장]·[취소]. 100자, 공백만이면 [저장]이 꺼진다 (정책 #180) */
            <div className="cmt-edit">
              <input autoFocus maxLength={COMMENT_MAX} value={editText} onChange={(e) => setEditText(e.target.value)} aria-label="댓글 고치기" />
              <button className="link xs ink" disabled={!editText.trim() || edit.isPending} onClick={() => edit.mutate(
                { commentId: c.commentId, body: editText, postId: p.postId },
                { onSuccess: () => { setEditing(null); toast('댓글을 고쳤어요') } },
              )}>저장</button>
              <button className="link xs" onClick={() => setEditing(null)}>취소</button>
            </div>
          ) : <p><b>{isMine ? me.nick : name}</b>{c.body}</p>}
          <span>{agoLabel(c.createdAt, now)}
            {c.canEdit && editing !== c.commentId && <button className="link xs" onClick={() => { setEditing(c.commentId); setEditText(c.body) }}>수정</button>}
            {c.canDelete && editing !== c.commentId && <button className="link xs" disabled={del.isPending} onClick={() => del.mutate(
              { commentId: c.commentId, postId: p.postId }, { onSuccess: () => toast('댓글을 지웠어요') },
            )}>삭제</button>}
          </span>
        </div>
      </div>
    )
  }
  return (
    <section className="screen on" id="s-post">
      {/* 제목 줄 (커뮤니티 목업): 뒤로 가기, 가운데 '○○의 코디', 내 글이면 오른쪽 [수정] */}
      {bar(p.mine ? '내 코디' : `${who}의 코디`, p.mine ? <button className="rt" onClick={() => writeSheet(p)}>수정</button> : undefined)}
      <div className="pad">
        {/* 사진: 커뮤니티 격자 카드와 같은 3:4 비율. 서버 사진은 보여 줄 위치 정보가 없어 조금 위쪽(40%)을 보여 준다 */}
        <div className="pc-photo"><img src={p.imageUrl} alt="" style={{ objectPosition: '50% 40%' }} /></div>
        {/* 쓴 사람 + 설명, 오른쪽에 좋아요·댓글 수 */}
        <div className="pc-cap">
          <p><b>{who}</b>{p.caption}</p>
          <button className={`pc-heart ${p.likedByMe ? 'on' : ''}`} aria-pressed={p.likedByMe} aria-label="좋아요" disabled={like.isPending}
            onClick={() => like.mutate({ postId: p.postId, on: !p.likedByMe })}><Heart on={p.likedByMe} />{p.likeCount}</button>
          <button className="pc-heart" aria-label="댓글 쓰기" onClick={() => setFocusIn((n) => n + 1)}><Cmt />{p.commentCount}</button>
        </div>
        <p className="pc-sub">{agoLabel(p.createdAt, now)}</p>
        {/* 댓글 수는 서버의 commentCount (정책 #180: 목록과 집계가 일치). 목록은 20개씩 받는다 */}
        <p className="secttl">댓글 {p.commentCount}</p>
        {cm.comments === undefined
          ? (cm.isError
            ? <div className="empty">{errorText(cm.error)}<br /><button className="btn mt8" onClick={() => void cm.refetch()}>다시 불러오기</button></div>
            : <p className="note">불러오는 중이에요</p>)
          : comments.map(row)}
        {cm.hasMore && <button className="link" disabled={cm.loadingMore} onClick={cm.loadMore}>{cm.loadingMore ? '불러오는 중' : '댓글 더 보기'}</button>}
        {p.mine && (
          <button className="link danger" style={{ marginTop: 10 }} onClick={() => openModal(() => <DeletePost postId={p.postId} back={postFrom} />)}>이 글 삭제</button>
        )}
      </div>
      {/* 댓글 입력 줄 (커뮤니티 목업): 화면 아래, 하단 탭 바로 위에 붙어 있다(cm-dock). 내 프로필 동그라미, 둥근 입력칸, [게시]. 보내는 동안 [게시]를 막는다 */}
      <div className="cm-dock pc-bar">
        <div className="cmform">
          <Face mine name={me.nick} className="cm-av cmt-av me" />
          <input ref={input} maxLength={COMMENT_MAX} value={text} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && !add.isPending) send() }}
            placeholder="댓글 달기" aria-label="댓글 쓰기" />
          <button className="send" disabled={!text.trim() || add.isPending} onClick={send}>게시</button>
        </div>
      </div>
    </section>
  )
}
