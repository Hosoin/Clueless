// 코디 부탁 보기: 친구 부탁이면 후보 옷으로 조합을 골라 보내고, 내 부탁이면 받은 조합을 보고 입을 것을 정한다 (담당: C)
// - 주소: /community/ask/:id (id = 서버 부탁 id 문자열)
// - 12/4 코디 부탁 API(#219) 연결 (api/outfitRequests.ts, queries/outfitRequests.ts)
//   상세: GET /outfit-requests/{id} → 후보 옷(items, 지금도 공개 중인 것만), 도착한 조합(proposals, 보낸 것만), 내 제안 칸(proposalId)
//   후보 사진: items[].imageUrl (<img src>, 세션 쿠키). 사진이 없으면 옷 이름을 적는다
//   볼 수 없는 부탁(없음·취소·친구가 아님·초대받지 않음)은 404로 와서 '찾을 수 없어요'와 [돌아가기]
// - 내 부탁인지는 부탁한 사람 id(requesterId)와 내 회원 id(/api/auth/me)로 정한다
// - 내 부탁: 도착한 조합을 사진으로 비교하고 [이걸로 입기]·[이걸로 바꾸기]로 채택한다 (PUT /selection, 하나만, 바꿀 수 있음).
//   채택해도 캘린더에 자동으로 넣지 않고, 넣을지 물은 뒤 고른 날짜에 넣는다(askCalendar → PUT /api/calendar/{date}, 채택 조합의 옷장 옷 id).
//   마감 전이면 [부탁 고치기](AskEditSheet, PATCH)와 [부탁 취소](DELETE)가 있다
// - 친구 부탁: 종류마다 후보를 가로로 넘기며 한 벌 이상 고르고 [제안하기] (PUT /proposals/{내 제안 칸}).
//   처음 보낼 때 쓴 한마디는 그 조합의 첫 댓글이 된다. 보낸 뒤에는 [조합 고치기]로 옷을 바꾼다(채택됐거나 마감되면 막음).
//   다른 친구의 조합도 아래에 보인다 (정책 #181: 초대된 친구끼리 서로의 조합·한마디를 본다)
// - 마감(입을 날 다음 날 0시, 서버의 closed): 마감되면 읽기만 된다. 고르기·보내기·채택·고치기·취소·댓글 쓰기를 숨긴다.
//   화면에서는 열려 있어도 서버가 409를 줄 수 있어, 그때는 상세를 다시 받아 읽기 전용으로 바뀐다 (queries/outfitRequests.ts)
// - 조합 댓글(PropThread): GET/POST /proposals/{id}/comments, PATCH/DELETE /comments/{id}. 버튼은 서버의 canEdit·canDelete대로
//   (정책: 내 댓글만 수정·삭제. 부탁한 사람도 남의 댓글은 지우지 못한다. 마감 뒤에는 서버가 둘 다 false)
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router'
import { Back, CheckIc } from '../components/Icons'
import { Face } from '../components/Face'
import { CATS } from '../data/seed'
import { agoLabel, requestLeftLabel, wearDayLabel } from '../rules'
import { REQUEST_COMMENT_MAX } from '../api/outfitRequests'
import type { RequestDetail, RequestItem, RequestProposal } from '../api/outfitRequests'
import { ApiError, errorText } from '../api/error'
import {
  useAddProposalComment, useCancelRequest, useDeleteProposalComment, useEditProposalComment, useProposalComments, useRequest, useSelectProposal, useSubmitProposal,
} from '../queries/outfitRequests'
import { useMyIdQuery } from '../queries/ootd'
import { useFriends } from '../queries/friends'
import { useSetCalendarDay } from '../queries/calendar'
import { useSessionStore } from '../stores/session'
import { formatDateKey, todayDateKey } from '../data/dates'
import { closeAll, openModal, toast } from '../ui'
import { go, toLogin } from '../nav'
import { askEditSheet } from '../sheets'

/** 조합 사진 판: 옷 사진을 한 줄로 붙여 보여 준다 (3벌이면 3칸, 4벌 이상이면 4칸). 사진이 없는 옷은 이름을 적는다 */
function Board({ items }: { items: RequestItem[] }) {
  return <div className={`cm-board ${items.length === 3 ? 'n3' : ''}`}>{items.map((it) => (
    <div key={it.requestItemId} className="cm-tile">{it.imageUrl ? <img src={it.imageUrl} alt={it.name ?? ''} /> : <span className="ph-txt">{it.name ?? '옷'}</span>}</div>
  ))}</div>
}

/** 부탁 취소 확인 창 (12/3 정책: '삭제'가 아니라 '취소'). 닫는 버튼은 '취소'와 헷갈리지 않게 '닫기' */
function CancelAsk({ requestId }: { requestId: string }) {
  const cancel = useCancelRequest()
  return (
    <>
      <h3>이 부탁을 취소할까요?</h3><p className="sub">취소하면 친구들이 더는 조합을 보낼 수 없어요</p>
      <div className="row2 mt18">
        <button className="btn" onClick={closeAll}>닫기</button>
        {/* 창 안의 버튼이라 nav()가 아니라 go(): 창을 열 때 쌓은 방문 기록 칸을 커뮤니티로 바꿔 끼워 뒤로가기가 꼬이지 않게 */}
        <button className="btn solid" disabled={cancel.isPending} onClick={() => cancel.mutate(requestId, { onSuccess: () => { closeAll(); go('/community'); toast('부탁을 취소했어요') } })}>부탁 취소</button>
      </div>
    </>
  )
}

/** 코디 부탁 보기 화면 */
export default function CommunityAsk() {
  const nav = useNavigate()
  const { id = '' } = useParams()
  const loggedIn = useSessionStore((s) => s.loggedIn)
  const me = useSessionStore((s) => s.me)
  const myIdQuery = useMyIdQuery()
  const myId = myIdQuery.data ?? null
  const q = useRequest(id)
  const friends = useFriends().data ?? []
  const select = useSelectProposal(), submit = useSubmitProposal()
  // 골라 주기에서 고른 후보 칸 id(고른 순서)와 한마디. 보내기 전까지 이 화면에서만 쓴다
  const [pick, setPick] = useState<string[]>([])
  const [say, setSay] = useState('')
  // 보낸 내 조합을 고치는 중인지 (정책 #181: 자기 조합은 수정 가능). 고치는 동안 고르기 칸을 다시 보여 준다
  const [fixing, setFixing] = useState(false)
  // 마감 남은 때를 셀 기준 시각: 화면을 연 시각과 상세를 마지막으로 받은 시각 중 늦은 것 (그리는 중에 Date.now를 부르지 않게)
  const [opened] = useState(() => Date.now())
  const back = () => nav(-1)

  if (!loggedIn) {
    return (
      <section className="screen on" id="s-ask"><button className="backrow" onClick={back}><Back />뒤로</button>
        <div className="pad"><p className="cm-guest">로그인하면 코디 부탁을 볼 수 있어요</p>
          <button className="btn solid full" onClick={() => toLogin(`/community/ask/${encodeURIComponent(id)}`)}>로그인하기</button></div>
      </section>
    )
  }
  // 볼 수 없게 된 부탁(취소·친구 해제 등)은 404로 온다. 전에 받은 내용(data)이 남아 있어도 404면 그것부터 보여 준다:
  // TanStack Query는 다시 받기가 실패해도 예전 data를 두어서, 예전 부탁과 [제안하기]가 남고 누를 때마다 404만 반복됐다 (#227 리뷰 3번)
  const gone = q.error instanceof ApiError && q.error.status === 404
  if (gone || !q.data || myId === null) {
    // 내 회원 id(/api/auth/me)만 실패해도 오류와 [다시 불러오기]를 보여 준다 (#227 리뷰 2번)
    const failed = gone || (!q.data && q.isError) || (myId === null && myIdQuery.isError)
    const err = gone || q.isError ? q.error : myIdQuery.error
    return (
      <section className="screen on" id="s-ask"><button className="backrow" onClick={back}><Back />뒤로</button>
        <div className="pad">{failed
          ? <div className="empty">{errorText(err)}<br />{gone
            ? <button className="btn mt8" onClick={() => nav('/community', { replace: true })}>커뮤니티로</button>
            : <button className="btn mt8" onClick={() => { void q.refetch(); void myIdQuery.refetch() }}>다시 불러오기</button>}</div>
          : <p className="note">불러오는 중이에요</p>}</div>
      </section>
    )
  }

  const a: RequestDetail = q.data
  const mine = a.requesterId === myId
  const now = Math.max(opened, q.dataUpdatedAt)
  const closed = a.closed
  const left = requestLeftLabel(a, now)
  const itemOf = new Map(a.items.map((it) => [it.requestItemId, it]))
  /** 조합의 옷: 후보 칸 id → 후보 옷 (지금 공개가 아닌 옷은 서버가 이미 빼서 준다) */
  const clothes = (ids: string[]) => ids.map((x) => itemOf.get(x)).filter((it): it is RequestItem => !!it)
  /** 사람 이름: 서버가 준 닉네임, 없으면 친구 목록의 닉네임 */
  const nameOf = (userId: string, nick: string | null) => (userId === myId ? '나' : nick ?? friends.find((f) => f.user === userId)?.nick ?? '이름 없음')
  const requester = mine ? me.nick : a.requesterNickName ?? friends.find((f) => f.user === a.requesterId)?.nick ?? '이름 없음'
  /** 조합 카드 하나. extra는 이름 줄 오른쪽(버튼·표시), cls는 강조(chosen)·흐림(faded) */
  const card = (p: RequestProposal, extra: ReactNode, cls = '') => (
    <div className={`cm-prop ${cls}`}>
      <Board items={clothes(p.requestItemIds)} />
      <div className="by"><Face name={nameOf(p.recipientId, p.recipientNickName)} mine={p.recipientId === myId} className={`cm-av sm ${p.recipientId === myId ? 'me' : ''}`} /><b>{nameOf(p.recipientId, p.recipientNickName)}</b>{extra}</div>
      <PropThread requestId={a.requestId} proposalId={p.proposalId} closed={closed} now={now} />
    </div>
  )
  const head = (
    <div className="cm-ask">
      {!mine && <p className="cm-askby"><Face name={requester} className="cm-av sm" />{requester} · {agoLabel(a.createdAt, now)}</p>}
      <h2 className="cm-title">{a.title}</h2>
      <p className="sub">{[a.occasion, a.targetDate && wearDayLabel(a.targetDate)].filter(Boolean).join(' · ')}</p>
      {a.note && <p className="cm-quote">{a.note}</p>}
      {/* 마감 (정책 #181, 12/4 정정): 입을 날 다음 날 0시. 서버의 closed·deadlineAt으로 '3일 남음'·'마감' */}
      <p className={`cm-due ${closed ? 'off' : ''}`}>{closed ? '제안 받기가 마감됐어요' : `제안 마감까지 ${left}`}</p>
    </div>
  )

  // ── 내 부탁: 받은 조합 보고 정하기 ──
  if (mine) {
    const chosen = a.proposals.find((p) => p.proposalId === a.selectedProposalId)
    const decidedToast = !a.targetDate ? '코디로 결정했어요' : a.targetDate === todayDateKey() ? '오늘의 코디로 결정했어요' : `${formatDateKey(a.targetDate)} 코디로 결정했어요`
    const choose = (p: RequestProposal) => select.mutate({ requestId: a.requestId, proposalId: p.proposalId }, {
      onSuccess: () => { toast(decidedToast); askCalendar(a.targetDate, clothes(p.requestItemIds).map((it) => it.closetItemId)) },
    })
    return (
      <section className="screen on" id="s-ask">
        <div className="cm-toprow">
          <button className="backrow" onClick={back}><Back />뒤로</button>
          {/* 부탁 고치기: 제목·상황·메모, 조합이 오기 전이면 입을 날·후보 옷도. 마감된 부탁은 고치지 않는다 */}
          {!closed && <button className="link" onClick={() => askEditSheet(a)}>부탁 고치기</button>}
        </div>
        {head}
        <div className="pad">
          {chosen && <p className="cm-done"><b>{nameOf(chosen.recipientId, chosen.recipientNickName)}의 조합</b>을 {!a.targetDate ? '' : a.targetDate === todayDateKey() ? '오늘의 ' : `${wearDayLabel(a.targetDate)} `}코디로 결정했어요</p>}
          {a.proposals.length ? (
            <>
              <p className="cm-label flat">도착한 조합 {a.proposals.length}</p>
              {a.proposals.map((p) => <div key={p.proposalId}>{card(p,
                p.proposalId === a.selectedProposalId ? <span className="cm-pill"><CheckIc />코디로 결정</span>
                  : !closed ? <button className="link ink" disabled={select.isPending} onClick={() => choose(p)}>{a.selectedProposalId ? '이걸로 바꾸기' : '이걸로 입기'}</button> : null,
                p.proposalId === a.selectedProposalId ? 'chosen' : a.selectedProposalId ? 'faded' : '')}</div>)}
            </>
          ) : (
            <>
              <p className="empty">아직 도착한 조합이 없어요<br />친구가 골라 주면 여기에 모여요</p>
              <p className="cm-label flat">올린 후보</p>
              <div className="cm-grid">{a.items.map((it) => (
                <div key={it.requestItemId} className="cm-tile">{it.imageUrl ? <img src={it.imageUrl} alt={it.name ?? ''} /> : <span className="ph-txt">{it.name ?? '옷'}</span>}</div>
              ))}</div>
            </>
          )}
          {/* 부탁 취소 (정책 #181): 마감 전에만. 확인 창을 거친다 */}
          {!closed && <button className="link danger" style={{ marginTop: 10 }} onClick={() => openModal(() => <CancelAsk requestId={a.requestId} />)}>부탁 취소</button>}
        </div>
      </section>
    )
  }

  // ── 친구 부탁: 골라 주기 ──
  const myProp = a.proposals.find((p) => p.proposalId === a.proposalId)
  /** 다른 친구가 보낸 조합 */
  const others = a.proposals.filter((p) => p !== myProp)
  // 후보를 종류별로 나눈다 (CATS 순서, 그 밖의 종류는 뒤에)
  const order = [...CATS, ...a.items.map((it) => it.category).filter((c) => !(CATS as readonly string[]).includes(c))]
  const groups = [...new Set(order)].map((c) => [c, a.items.filter((it) => it.category === c)] as const).filter(([, l]) => l.length)
  const canPick = !closed && !!a.proposalId && (!myProp || fixing)
  const send = () => {
    if (!a.proposalId || !pick.length) return
    submit.mutate({ requestId: a.requestId, proposalId: a.proposalId, requestItemIds: pick, ...(fixing ? {} : { comment: say }) }, {
      onSuccess: () => { setPick([]); setSay(''); setFixing(false); toast(fixing ? '조합을 고쳤어요' : `${requester}에게 보냈어요`) },
    })
  }
  return (
    <section className="screen on" id="s-ask">
      <button className="backrow" onClick={back}><Back />뒤로</button>
      {head}
      {myProp && !fixing ? (
        <div className="pad">
          <p className="cm-label flat">내가 보낸 조합</p>
          {/* 내 조합이 채택됐으면 표시 (알림 대신 여기서 확인). 채택됐거나 마감되면 고칠 수 없다 */}
          {card(myProp, myProp.selectedAt ? <span className="cm-pill"><CheckIc />코디로 결정</span>
            : !closed ? <button className="link ink" onClick={() => { setPick([...myProp.requestItemIds.filter((x) => itemOf.has(x))]); setFixing(true) }}>조합 고치기</button> : null)}
          <p className="cm-label flat">다른 친구의 조합</p>
          {others.map((p) => <div key={p.proposalId}>{card(p, p.selectedAt ? <span className="cm-pill"><CheckIc />코디로 결정</span> : null)}</div>)}
          {!others.length && <p className="empty">아직 없어요</p>}
        </div>
      ) : (
        <>
          {!canPick ? (
            <p className="empty">{closed ? '제안 받기가 마감된 부탁이에요' : '이 부탁에는 조합을 보낼 수 없어요'}<br />다른 친구의 조합은 아래에서 볼 수 있어요</p>
          ) : <>
            <div className="pad cm-pickhead"><p className="cm-label flat">{fixing ? '내 조합 고치기' : '내 조합 고르기'}</p>{fixing && <button className="link" onClick={() => { setFixing(false); setPick([]) }}>취소</button>}</div>
            {groups.map(([c, list]) => {
              const n = list.filter((it) => pick.includes(it.requestItemId)).length
              return (
                <div key={c} className="cm-lane">
                  <p className="cm-lane-h"><b>{c}</b><span>{n ? `${n}벌 골랐어요` : ''}</span></p>
                  <div className="cm-lane-scroll">{list.map((it) => {
                    const on = pick.includes(it.requestItemId)
                    return (
                      <button key={it.requestItemId} className={`cm-tile sel ${on ? 'on' : ''}`} aria-pressed={on} aria-label={it.name ?? '옷'}
                        onClick={() => setPick((prev) => (prev.includes(it.requestItemId) ? prev.filter((x) => x !== it.requestItemId) : [...prev, it.requestItemId]))}>
                        {it.imageUrl ? <img src={it.imageUrl} alt="" /> : <span className="ph-txt">{it.name ?? '옷'}</span>}<span className="ck"><CheckIc /></span>
                      </button>
                    )
                  })}</div>
                </div>
              )
            })}
            {/* 한마디는 처음 보낼 때만 (서버가 첫 제출 때만 댓글로 남긴다). 고칠 때는 옷만 바꾼다 */}
            {!fixing && <div className="pad"><label className="field2"><span>한마디 (선택)</span><input maxLength={REQUEST_COMMENT_MAX} value={say} onChange={(e) => setSay(e.target.value)} placeholder="예: 코트까지 하면 단정해" /></label></div>}
          </>}
          {/* 다른 친구가 이미 보낸 조합: 보내기 전에도 볼 수 있다 (팀 정책 이슈 #181) */}
          {others.length > 0 && (
            <div className="pad cm-others">
              <p className="cm-label flat">다른 친구의 조합 <em>{others.length}</em></p>
              {others.map((p) => (
                <div key={p.proposalId} className={`cm-mini ${p.selectedAt ? 'chosen' : ''}`}>
                  <div className="mini-thumbs">{clothes(p.requestItemIds).map((it) => <span key={it.requestItemId}>{it.imageUrl && <img src={it.imageUrl} alt={it.name ?? ''} />}</span>)}</div>
                  <div className="mini-by">
                    <Face name={nameOf(p.recipientId, p.recipientNickName)} className="cm-av sm" /><b>{nameOf(p.recipientId, p.recipientNickName)}</b>
                    {p.selectedAt && <span className="cm-pill"><CheckIc />코디로 결정</span>}
                  </div>
                  <PropThread requestId={a.requestId} proposalId={p.proposalId} closed={closed} now={now} compact />
                </div>
              ))}
            </div>
          )}
          {canPick && (
            <div className="row2 cm-dock cm-tray">
              <span className="slots">{(pick.length ? clothes(pick) : []).map((it) => <span key={it.requestItemId} className="slot f">{it.imageUrl && <img src={it.imageUrl} alt="" />}</span>)}
                {!pick.length && [0, 1, 2].map((k) => <span key={`e${k}`} className="slot" />)}</span>
              <button className="btn solid" disabled={!pick.length || submit.isPending} onClick={send}>{submit.isPending ? '보내는 중' : fixing ? '수정하기' : '제안하기'}</button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

/**
 * 채택한 뒤 캘린더에 넣을지 묻는다 (정책 #181: 채택해도 자동으로 넣지 않고, 동의하면 날짜를 직접 고른다. 날짜는 입을 날과 따로 고를 수 있다).
 * [넣기]를 누르면 고른 날의 캘린더를 채택 조합의 옷(closetItemIds, 옷장 옷 id)으로 바꾼다 (PUT /api/calendar/{date}, 그날 기록은 통째로 바뀜).
 * 보여 줄 옷이 하나도 없으면(모두 비공개로 바뀜) 넣지 않는다 (정책: 실제 옷 0개는 캘린더 등록 금지)
 */
function askCalendar(date: string | null, closetItemIds: string[]) {
  if (!closetItemIds.length) return
  openModal(() => <CalendarAsk date={date} ids={closetItemIds} />)
}
/** 캘린더 묻기 창의 내용: [나중에]·[넣기] → 날짜 고르기 (기본값은 부탁의 입을 날, 없으면 오늘) */
function CalendarAsk({ date, ids }: { date: string | null; ids: string[] }) {
  const setDay = useSetCalendarDay()
  const [picking, setPicking] = useState(false)
  const [day, setDayValue] = useState(date || todayDateKey())
  if (!picking) return (
    <>
      <h3>캘린더에도 넣을까요?</h3><p className="sub">고른 날짜에 이 코디를 입을 코디로 넣어요</p>
      <div className="row2 mt18">
        <button className="btn" onClick={closeAll}>나중에</button>
        <button className="btn solid" onClick={() => setPicking(true)}>넣기</button>
      </div>
    </>
  )
  return (
    <>
      <h3>어느 날 입을까요?</h3><p className="sub">그날 이미 넣은 코디가 있으면 이 코디로 바뀌어요</p>
      <label className="field2 mt16"><span>날짜</span><input type="date" value={day} onChange={(e) => e.target.value && setDayValue(e.target.value)} /></label>
      <div className="row2 mt18">
        <button className="btn" onClick={closeAll}>취소</button>
        <button className="btn solid" disabled={setDay.isPending} onClick={() => setDay.mutate({ date: day, input: { closetItemIds: ids } }, {
          onSuccess: () => { closeAll(); toast(`${formatDateKey(day)} 캘린더에 넣었어요`) },
        })}>넣기</button>
      </div>
    </>
  )
}

/**
 * 조합에 달린 한마디·댓글 (팀 정책 이슈 #181).
 * - 한마디는 그 조합의 일반 댓글이다. 부탁한 사람과 초대된 친구 누구나 여러 개 달 수 있다(100자, 좋아요·대댓글 없음)
 * - [수정]·[삭제]는 서버의 canEdit·canDelete대로 (내 댓글만, 마감 뒤에는 없음). 부탁한 사람도 남의 댓글은 지울 수 없다
 * - 마감됐으면 [댓글 달기]를 숨긴다. now: '3분 전'을 셀 기준 시각(부모 화면이 정함). compact: 친구 부탁 화면 아래의 작은 카드용
 */
function PropThread({ requestId, proposalId, closed, now, compact = false }: { requestId: string; proposalId: string; closed: boolean; now: number; compact?: boolean }) {
  const cm = useProposalComments(proposalId)
  const add = useAddProposalComment(), edit = useEditProposalComment(), del = useDeleteProposalComment()
  const [writing, setWriting] = useState(false), [text, setText] = useState('')
  const [editing, setEditing] = useState<string | null>(null), [editText, setEditText] = useState('')
  // 댓글을 쓴 뒤 받을 페이지가 더 있으면 끝까지 이어 받아 방금 쓴 댓글이 보이게 한다 (글 보기와 같은 이유, #227 리뷰 10번)
  // 이어 받는 중인지는 ref에 둔다: 그리기마다 도는 effect가 끝나거나 실패하면 끄는데, effect 안에서 state를 바꾸면 다시 그려지기 때문.
  // 다시 받는 중이면 기다리고, 끝까지 받았거나(더 없음) 실패하면 끈다. 실패해도 '더 있음'이 그대로라
  // 예전에는 실패 → 다시 그림 → 다시 요청이 끝없이 이어졌다 (#227 재리뷰 1번, 글 보기와 같음)
  const followNew = useRef(false)
  useEffect(() => {
    if (!followNew.current || cm.fetching) return
    if (cm.isError || !cm.hasMore) { followNew.current = false; return }
    cm.loadMore()
  })
  const list = cm.comments ?? []
  return (
    <div className={`cm-thread ${compact ? 'sm' : ''}`}>
      {cm.isError && !cm.comments && <p className="th-meta">{errorText(cm.error)} <button className="link xs" onClick={() => void cm.refetch()}>다시 불러오기</button></p>}
      {list.map((c) => (
        <div key={c.commentId} className="th-row">
          {editing === c.commentId ? (
            <div className="th-edit">
              <input autoFocus maxLength={REQUEST_COMMENT_MAX} value={editText} onChange={(e) => setEditText(e.target.value)} aria-label="댓글 고치기" />
              <button className="link xs ink" disabled={!editText.trim() || edit.isPending} onClick={() => edit.mutate(
                { commentId: c.commentId, body: editText, proposalId, requestId }, { onSuccess: () => { setEditing(null); toast('댓글을 고쳤어요') } },
              )}>저장</button>
              <button className="link xs" onClick={() => setEditing(null)}>취소</button>
            </div>
          ) : <p><b>{c.canEdit ? '나' : c.authorNickName ?? '이름 없음'}</b>{c.body}</p>}
          {editing !== c.commentId && (
            <span className="th-meta">{agoLabel(c.createdAt, now)}
              {c.canEdit && <button className="link xs" onClick={() => { setEditing(c.commentId); setEditText(c.body) }}>수정</button>}
              {c.canDelete && <button className="link xs" disabled={del.isPending} onClick={() => del.mutate({ commentId: c.commentId, proposalId, requestId }, { onSuccess: () => toast('댓글을 지웠어요') })}>삭제</button>}
            </span>
          )}
        </div>
      ))}
      {cm.hasMore && <button className="link xs" disabled={cm.loadingMore} onClick={cm.loadMore}>댓글 더 보기</button>}
      {!closed && (writing ? (
        <div className="th-edit">
          <input autoFocus maxLength={REQUEST_COMMENT_MAX} value={text} onChange={(e) => setText(e.target.value)} placeholder="이 조합에 댓글 달기" aria-label="이 조합에 댓글 달기" />
          <button className="link xs ink" disabled={!text.trim() || add.isPending} onClick={() => add.mutate(
            { proposalId, body: text, requestId }, { onSuccess: () => { followNew.current = true; setText(''); setWriting(false); toast('댓글을 달았어요') } },
          )}>등록</button>
          <button className="link xs" onClick={() => { setWriting(false); setText('') }}>취소</button>
        </div>
      ) : <button className="link xs th-add" onClick={() => setWriting(true)}>댓글 달기</button>)}
    </div>
  )
}
