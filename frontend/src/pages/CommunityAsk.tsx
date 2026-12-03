// 코디 부탁 보기: 친구 부탁이면 후보 옷으로 조합을 골라 보내고, 내 부탁이면 받은 조합을 보고 입을 것을 정한다 (담당: C)
// - 주소: /community/ask/:id. 없는 부탁이면 커뮤니티로 돌려보낸다
// - 친구 부탁(골라 주기): 종류마다 후보를 가로로 넘기며 고른다. 후보 중 한 벌 이상을 겹치지 않게 고르면 된다
//   (12/3 코디 부탁 정책: '후보 중 한 벌 이상 중복 없이'. 예전에는 종류마다 하나씩, 상의·하의는 꼭 골라야 했다).
//   아래 줄에 고른 옷이 작게 쌓이고 한 벌이라도 고르면 [제안하기]가 켜진다.
// - 친구 여부·이름은 서버 친구 목록(useFriends, 12/3 친구 API #177)으로 정한다. 부탁·조합은 아직 가짜 데이터(useMockStore)다
// - 보이는 범위 (12/3 코디 부탁 정책): 취소한 부탁과 지금 친구가 아닌 사람의 부탁은 직접 링크로 와도 커뮤니티로 돌려보낸다.
//   내 부탁에서는 지금 친구가 보낸 조합만 보이고, 내가 비공개로 돌리거나 지운 옷은 후보·조합에서 '숨긴 옷' 칸으로만 보인다(isHiddenCand)
//   다른 친구의 조합은 보내기 전에도 아래에 보인다 (팀 정책 이슈 #181, 12/3: 초대된 친구들은 서로의 조합과 한마디를 본다.
//   예전 목업은 따라 고르지 않게 내가 보낸 뒤에만 보여 줬다)
// - 내 부탁: 받은 조합을 사진으로 비교하고 [이걸로 입기]로 정한다. 정하면 그 조합을 강조하고 나머지는 흐리게 두고,
//   다른 조합의 [이걸로 바꾸기]로 바로 바꾼다 (정책 #181: 채택은 최대 1개, 다른 조합으로 바꿀 수 있다. 예전의 [다시 고르기]는 뺐다)
//   정해도 친구에게 알림은 가지 않는다(서버 알림 기능이 없음). 캘린더에도 아직 넣지 않는다: 후보가 예시 옷이라 서버 캘린더가 모르는 옷이다.
//   커뮤니티 API와 진짜 옷장이 연결되면 a.date 날짜로 캘린더 API(PUT /api/calendar/{date})에 넣는다
// - 내 부탁은 맨 아래 '부탁 취소'로 내린다 (12/3). 팀 정책(GitHub 이슈 #181)상 작성자는 부탁을 '취소'할 수 있고,
//   취소하면 친구들이 더는 조합을 보낼 수 없다. 서버에서는 기록을 지우지 않는 취소다(DELETE /outfit-requests/{id}, 물리 삭제 아님).
//   확인 창을 거쳐 취소하고 커뮤니티로 돌아간다. 취소한 기록을 화면에 어떻게 보여 줄지는 FE·BE가 아직 합의 전이라 지금은 목록에서 뺀다
// - 마감·조합 고치기·캘린더 묻기 (12/3, 정책 #181): 머리에 마감까지 남은 때를 보이고, 마감된 친구 부탁은 새 제안을 받지 않는다.
//   보낸 내 조합은 [조합 고치기]로 옷을 바꿀 수 있다(채택됐거나 마감되면 막음). 채택하면 캘린더에 넣을지 묻는다(askCalendar)
// - 한마디·댓글 (12/3, 정책 #181): 조합마다 아래에 댓글 줄과 [댓글 달기]. 처음 보낼 때 쓴 한마디가 첫 댓글이 된다 (PropThread)
// 아직 API가 없어 useMockStore의 asks를 바꾼다 (proposeAsk, chooseProposal, cancelAsk). 커뮤니티 API가 생기면 취소는 서버 요청으로 바꾼다
import { useState } from 'react'
import type { ReactNode } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router'
import { useShallow } from 'zustand/react/shallow'
import { Back, CheckIc } from '../components/Icons'
import { Face } from '../components/Face'
import { CATS } from '../data/seed'
import type { Item, Proposal } from '../data/types'
import { askDeadline, askLeftLabel, clothOf, isHiddenCand, nameOf, propComments, wearDayLabel } from '../rules'
import { useMockStore } from '../stores/mock'
import { useFriends } from '../queries/friends'
import { errorText } from '../api/error'
import { useSessionStore } from '../stores/session'
import { formatDateKey, todayDateKey } from '../data/dates'
import { closeAll, openModal, toast } from '../ui'
import { go } from '../nav'
import { askEditSheet } from '../sheets'

/** 조합 사진 판: 옷 사진을 한 줄로 붙여 보여 준다 (3벌이면 3칸, 4벌 이상이면 4칸).
 *  null은 숨긴 옷(내가 비공개로 돌리거나 지운 옷) 자리라 사진 대신 '숨긴 옷'만 적는다 */
function Board({ items }: { items: (Item | null)[] }) {
  return <div className={`cm-board ${items.length === 3 ? 'n3' : ''}`}>{items.map((it, i) => it
    ? <div key={it.id} className="cm-tile">{it.img && <img src={it.img} alt={it.name} />}</div>
    : <div key={`h${i}`} className="cm-tile hid"><span>숨긴 옷</span></div>)}</div>
}

/** 코디 부탁 보기 화면 */
export default function CommunityAsk() {
  const nav = useNavigate()
  const { id } = useParams()
  const { asks, items, shared, proposeAsk, updateProposal, chooseProposal, cancelAsk } = useMockStore(useShallow((s) => ({
    asks: s.asks, items: s.items, shared: s.shared, proposeAsk: s.proposeAsk, updateProposal: s.updateProposal, chooseProposal: s.chooseProposal, cancelAsk: s.cancelAsk,
  })))
  const me = useSessionStore((s) => s.me)
  // 서버 친구 목록 (12/3 친구 API #177). 친구 여부·이름은 이것으로 정한다
  const friendList = useFriends()
  const friends = friendList.data ?? []
  // 골라 주기에서 고른 옷 id(고른 순서)와 한마디. 보내기 전까지 이 화면에서만 쓴다
  const [pick, setPick] = useState<number[]>([])
  const [say, setSay] = useState('')
  // 보낸 내 조합을 고치는 중인지 (12/3, 정책 #181: 자기 조합은 수정 가능). 고치는 동안 고르기 칸을 다시 보여 준다
  const [fixing, setFixing] = useState(false)
  // 마감을 셀 때 쓰는 지금 시각. 화면을 열 때 한 번 정한다 (그리는 중에 Date.now를 부르지 않게)
  const [now] = useState(() => Date.now())
  const a = asks.find((x) => x.id === Number(id))
  const isFriend = (user: string) => friends.some((f) => f.user === user)
  // 친구 부탁인데 친구 목록을 아직 불러오는 중(또는 실패)이면 돌려보내지 않고 기다린다. 목록 없이 판단하면 친구 부탁도 '친구 아님'으로 보여 쫓겨난다
  if (a && !a.mine && !a.canceled && !friendList.data) {
    return <section className="screen on" id="s-ask"><div className="pad">{friendList.isError
      ? <div className="empty">{errorText(friendList.error)}<br /><button className="btn mt8" onClick={() => void friendList.refetch()}>다시 불러오기</button></div>
      : <p className="note">불러오는 중이에요</p>}</div></section>
  }
  // 없거나 취소한 부탁, 지금 친구가 아닌 사람의 부탁은 볼 수 없다 (코디 부탁 정책: 취소·친구 해제 뒤에는 직접 링크로도 못 봄)
  if (!a || a.canceled || (!a.mine && !isFriend(a.user))) return <Navigate to="/community" replace />
  const who = (user: string) => nameOf(user, friends, me)
  /** 내 부탁에서 숨길 옷인지 (내가 비공개로 돌리거나 지운 옷). 친구 부탁의 옷은 친구 옷장이라 여기서는 숨기지 않는다 */
  const hidden = (x: number) => !!a.mine && isHiddenCand(items, shared, x)
  /** 조합·후보 사진 칸에 놓을 옷. 숨긴 옷은 null(그 자리에 '숨긴 옷') */
  const clothes = (ids: number[]) => ids.map((x) => (hidden(x) ? null : clothOf(items, x) ?? null))
  /** 지금 친구가 보낸 조합인지 (내 조합은 늘 보인다). 친구를 끊으면 그 친구의 조합은 보이지 않는다 */
  const seen = (p: Proposal) => !!p.mine || isFriend(p.user)
  /** 조합 카드 하나. extra는 이름 줄 오른쪽(버튼·표시), cls는 강조(chosen)·흐림(faded) */
  const card = (p: Proposal, extra: ReactNode, cls = '') => (
    <div className={`cm-prop ${cls}`}>
      <Board items={clothes(p.ids)} />
      <div className="by"><Face name={who(p.user)} mine={p.mine} className={`cm-av sm ${p.mine ? 'me' : ''}`} /><b>{p.mine ? '나' : who(p.user)}</b>{extra}</div>
      {/* 한마디·댓글 (정책 #181: 한마디는 그 조합의 일반 댓글. 누구나 여러 개) */}
      <PropThread askId={a.id} pi={a.props.indexOf(p)} p={p} who={who} />
    </div>
  )
  const dl = askDeadline(a), closed = dl != null && now >= dl, left = askLeftLabel(a, now)
  const head = (
    <div className="cm-ask">
      {!a.mine && <p className="cm-askby"><Face name={who(a.user)} className="cm-av sm" />{who(a.user)} · {a.ago}</p>}
      <h2 className="cm-title">{a.q}</h2>
      {/* 상황·입을 날은 선택이라(정책 #181) 있는 것만 잇는다 */}
      <p className="sub">{[a.sit, a.date && wearDayLabel(a.date), a.mine && `${a.to.map(who).join(', ')}에게`].filter(Boolean).join(' · ')}</p>
      {a.note && <p className="cm-quote">{a.note}</p>}
      {/* 마감 (정책 #181): 입을 날까지, 없으면 올린 뒤 120시간. '3일 남음'·'마감' */}
      {left && <p className={`cm-due ${closed ? 'off' : ''}`}>{closed ? '제안 받기가 마감됐어요' : `제안 마감까지 ${left}`}</p>}
    </div>
  )

  // ── 내 부탁: 받은 조합 보고 정하기 ──
  if (a.mine) {
    const chosen = a.chosen
    /** 화면에 보일 조합과 원래 순서 (끊은 친구의 조합은 뺀다) */
    const shown = a.props.map((p, i) => [p, i] as const).filter(([p]) => seen(p))
    // 정했을 때 알림: 오늘이면 '오늘의 코디로', 다른 날이면 '12월 5일 코디로', 입을 날이 없으면 '코디로' (친구에게 알림은 보내지 않는다)
    const decidedToast = !a.date ? '코디로 결정했어요' : a.date === todayDateKey() ? '오늘의 코디로 결정했어요' : `${formatDateKey(a.date)} 코디로 결정했어요`
    return (
      <section className="screen on" id="s-ask">
        <div className="cm-toprow">
          <button className="backrow" onClick={() => nav(-1)}><Back />뒤로</button>
          {/* 부탁 고치기 (12/3, 정책 #181): 제목·상황·메모, 조합이 오기 전이면 후보 옷도. 마감된 부탁은 고치지 않는다 */}
          {!closed && <button className="link" onClick={() => askEditSheet(a)}>부탁 고치기</button>}
        </div>
        {head}
        <div className="pad">
          {chosen != null && seen(a.props[chosen]) && <p className="cm-done"><b>{who(a.props[chosen].user)}의 조합</b>을 {!a.date ? '' : a.date === todayDateKey() ? '오늘의 ' : `${wearDayLabel(a.date)} `}코디로 결정했어요</p>}
          {/* 지금 친구가 보낸 조합만 보여 준다(끊은 친구의 조합은 숨김). 채택·바꾸기에는 원래 순서(i)를 쓴다 */}
          {shown.length ? (
            <>
              <p className="cm-label flat">도착한 조합 {shown.length}</p>
              {shown.map(([p, i]) => <div key={i}>{card(p,
                chosen === i ? <span className="cm-pill"><CheckIc />코디로 결정</span>
                  : <button className="link ink" onClick={() => { chooseProposal(a.id, i); toast(decidedToast); askCalendar(a.date) }}>{chosen == null ? '이걸로 입기' : '이걸로 바꾸기'}</button>,
                chosen === i ? 'chosen' : chosen != null ? 'faded' : '')}</div>)}
            </>
          ) : (
            <>
              <p className="empty">아직 도착한 조합이 없어요<br />친구가 골라 주면 여기에 모여요</p>
              <p className="cm-label flat">올린 후보</p>
              <div className="cm-grid">{clothes(a.cands).map((it, k) => it
                ? <div key={it.id} className="cm-tile">{it.img && <img src={it.img} alt={it.name} />}</div>
                : <div key={`h${k}`} className="cm-tile hid"><span>숨긴 옷</span></div>)}</div>
            </>
          )}
          {/* 부탁 취소 (12/3, 정책 이슈 #181): 커뮤니티 글의 '이 글 삭제'(Post.tsx)와 같은 모양의 빨간 글자 링크와 확인 창.
              정책상 '삭제'가 아니라 '취소'라 문구도 취소로 쓴다. 확인 창의 닫는 버튼은 '취소'와 헷갈리지 않게 '닫기'로 둔다.
              창 안의 버튼이라 nav()가 아니라 go(): 창을 열 때 쌓은 방문 기록 칸을 커뮤니티로 바꿔 끼워 뒤로가기가 꼬이지 않게 한다 */}
          <button className="link danger" style={{ marginTop: 10 }} onClick={() => openModal(() => (
            <>
              <h3>이 부탁을 취소할까요?</h3><p className="sub">취소하면 친구들이 더는 조합을 보낼 수 없어요</p>
              <div className="row2 mt18">
                <button className="btn" onClick={closeAll}>닫기</button>
                <button className="btn solid" onClick={() => { closeAll(); go('/community'); cancelAsk(a.id); toast('부탁을 취소했어요') }}>부탁 취소</button>
              </div>
            </>
          ))}>부탁 취소</button>
        </div>
      </section>
    )
  }

  // ── 친구 부탁: 골라 주기 ──
  const mine = a.props.find((p) => p.mine)
  /** 다른 친구가 보낸 조합 (보내기 전 화면 아래쪽 작은 카드에 쓴다) */
  const others = a.props.filter((p) => !p.mine && seen(p))
  // 후보를 종류별로 나눈다 (CATS 순서). 종류를 모르는 옷은 건너뛴다
  const groups = CATS.map((c) => [c, clothes(a.cands).filter((it): it is Item => !!it && it.cat === c)] as const).filter(([, l]) => l.length)
  // 한 벌이라도 고르면 보낼 수 있다 (정책: 후보 중 한 벌 이상, 중복 없이)
  const need = pick.length > 0
  const picked = pick
  const send = () => {
    // 처음 보내며 쓴 한마디는 이 조합의 첫 댓글이 된다 (정책 #181)
    const first = say.trim()
    proposeAsk(a.id, { user: me.handle, ids: picked, say: '', ago: '방금', mine: true, cmts: first ? [{ u: me.handle, t: first, ago: '방금' }] : [] })
    setPick([]); setSay(''); toast(`${who(a.user)}에게 보냈어요`)
  }
  /** 내 조합이 채택됐는지 (채택된 조합은 고칠 수 없다, 정책 #181) */
  const mineChosen = !!mine && a.chosen != null && a.props[a.chosen] === mine
  /** [조합 고치기]: 지금 조합의 옷이 골라진 채로 고르기 칸을 연다 */
  const startFix = () => {
    if (!mine) return
    setPick([...mine.ids])
    setFixing(true)
  }
  /** [수정하기]: 고른 옷으로 내 조합을 바꾼다 (채택됐거나 마감됐으면 저장소가 막는다) */
  const saveFix = () => {
    if (!updateProposal(a.id, picked)) return toast('이 조합은 고칠 수 없어요')
    setFixing(false); setPick([]); toast('조합을 고쳤어요')
  }
  return (
    <section className="screen on" id="s-ask">
      <button className="backrow" onClick={() => nav(-1)}><Back />뒤로</button>
      {head}
      {mine && !fixing ? (
        <div className="pad">
          <p className="cm-label flat">내가 보낸 조합</p>
          {/* 친구가 내 조합으로 정했으면 표시 (알림 대신 여기와 커뮤니티 첫 화면에서 확인) */}
          {card(mine, mineChosen ? <span className="cm-pill"><CheckIc />코디로 결정</span>
            : !closed ? <button className="link ink" onClick={startFix}>조합 고치기</button> : null)}
          <p className="cm-label flat">다른 친구의 조합</p>
          {others.map((p, i) => <div key={i}>{card(p, null)}</div>)}
          {!others.length && <p className="empty">아직 없어요</p>}
        </div>
      ) : (
        <>
          {/* 내가 할 일(조합 고르기)을 먼저 보여 준다. 다른 친구의 조합은 맨 아래 작은 카드로 (12/3 디자인 피드백:
              위에 큰 사진으로 두니 고르기가 밀려 내려가고 둘이 섞여 보였다) */}
          {closed && !fixing ? (
            /* 마감된 부탁: 새 제안을 받지 않는다 (정책 #181). 고르기 칸 대신 안내만 */
            <p className="empty">제안 받기가 마감된 부탁이에요<br />다른 친구의 조합은 아래에서 볼 수 있어요</p>
          ) : <>
          <div className="pad cm-pickhead"><p className="cm-label flat">{fixing ? '내 조합 고치기' : '내 조합 고르기'}</p>{fixing && <button className="link" onClick={() => { setFixing(false); setPick([]) }}>취소</button>}</div>
          {groups.map(([c, list]) => (
            <div key={c} className="cm-lane">
              <p className="cm-lane-h"><b>{c}</b><span>{list.filter((it) => pick.includes(it.id)).length ? `${list.filter((it) => pick.includes(it.id)).length}벌 골랐어요` : ''}</span></p>
              <div className="cm-lane-scroll">{list.map((it) => {
                const on = pick.includes(it.id)
                return (
                  <button key={it.id} className={`cm-tile sel ${on ? 'on' : ''}`} aria-pressed={on} aria-label={it.name}
                    onClick={() => setPick((prev) => (prev.includes(it.id) ? prev.filter((x) => x !== it.id) : [...prev, it.id]))}>
                    {it.img && <img src={it.img} alt="" />}<span className="ck"><CheckIc /></span>
                  </button>
                )
              })}</div>
            </div>
          ))}
          {/* 고칠 때는 옷만 바꾼다 (한마디는 처음 보낼 때만) */}
          {!fixing && <div className="pad"><label className="field2"><span>한마디 (선택)</span><input maxLength={100} value={say} onChange={(e) => setSay(e.target.value)} placeholder="예: 코트까지 하면 단정해" /></label></div>}
          </>}
          {/* 다른 친구가 이미 보낸 조합: 보내기 전에도 볼 수 있다 (팀 정책 이슈 #181). 작은 옷 사진 한 줄 + 이름 + 한마디 카드 */}
          {others.length > 0 && (
            <div className="pad cm-others">
              <p className="cm-label flat">다른 친구의 조합 <em>{others.length}</em></p>
              {others.map((p, i) => (
                <div key={i} className={`cm-mini ${a.chosen != null && a.props[a.chosen] === p ? 'chosen' : ''}`}>
                  <div className="mini-thumbs">{clothes(p.ids).map((it, k) => <span key={it?.id ?? `h${k}`}>{it?.img && <img src={it.img} alt={it.name} />}</span>)}</div>
                  <div className="mini-by">
                    <Face name={who(p.user)} className="cm-av sm" /><b>{who(p.user)}</b>
                    {a.chosen != null && a.props[a.chosen] === p && <span className="cm-pill"><CheckIc />코디로 결정</span>}
                  </div>
                  <PropThread askId={a.id} pi={a.props.indexOf(p)} p={p} who={who} compact />
                </div>
              ))}
            </div>
          )}
          {(!closed || fixing) && (
            <div className="row2 cm-dock cm-tray">
              <span className="slots">{(pick.length ? pick : [0, 0, 0]).map((x, k) => { const it = x ? clothOf(items, x) : null; return <span key={x || `e${k}`} className={`slot ${it ? 'f' : ''}`}>{it?.img && <img src={it.img} alt="" />}</span> })}</span>
              <button className="btn solid" disabled={!need} onClick={fixing ? saveFix : send}>{fixing ? '수정하기' : '제안하기'}</button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

/**
 * 채택한 뒤 캘린더에 넣을지 묻는다 (12/3, 정책 #181: 채택해도 자동으로 넣지 않고, 동의하면 날짜를 직접 고른다).
 * 지금은 커뮤니티 옷이 가짜 예시 옷이라 서버 캘린더가 모르는 옷이어서, 날짜까지 고르면 '서버에 연결되면 넣을 수 있다'고만 알린다.
 * 커뮤니티 API가 연결되면 [넣기]에서 캘린더 저장(queries/calendar.ts의 useSetCalendarDay, PUT /api/calendar/{date})에
 * 채택 조합의 원본 옷 id(closetItemIds)를 보내고, 그날 기록이 있으면 바꿀지 한 번 더 묻는다
 */
function askCalendar(date: string) {
  openModal(() => <CalendarAsk date={date} />)
}
/** 캘린더 묻기 창의 내용: [나중에]·[넣기] → 날짜 고르기 (기본값은 부탁의 입을 날, 없으면 오늘) */
function CalendarAsk({ date }: { date: string }) {
  const [picking, setPicking] = useState(false)
  const [day, setDay] = useState(date || todayDateKey())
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
      <h3>어느 날 입을까요?</h3><p className="sub">날짜를 골라 주세요</p>
      <label className="field2 mt16"><span>날짜</span><input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} /></label>
      <div className="row2 mt18">
        <button className="btn" onClick={closeAll}>취소</button>
        <button className="btn solid" onClick={() => { closeAll(); toast('커뮤니티가 서버에 연결되면 캘린더에 넣을 수 있어요') }}>넣기</button>
      </div>
    </>
  )
}

/**
 * 조합에 달린 한마디·댓글 (12/3, 팀 정책 이슈 #181).
 * - 한마디는 따로 된 메모가 아니라 그 조합의 일반 댓글이다. 부탁한 사람과 초대된 친구 누구나 여러 개 달 수 있다(100자, 좋아요·대댓글 없음)
 * - 내 댓글만 [수정]·[삭제]. 부탁한 사람이라도 남의 댓글은 지울 수 없다 (정책: OOTD 글 작성자의 남의 댓글 삭제 권한을 코디 부탁에 적용하지 않음)
 * - compact: 친구 부탁 화면 아래의 작은 카드용(글자를 조금 작게)
 * 아직 API가 없어 useMockStore의 addPropComment 등을 부른다. API가 생기면 /proposals/{id}/comments·/comments/{id}로 바꾼다
 */
function PropThread({ askId, pi, p, who, compact = false }: { askId: number; pi: number; p: Proposal; who: (u: string) => string; compact?: boolean }) {
  const me = useSessionStore((s) => s.me)
  const { addPropComment, editPropComment, deletePropComment } = useMockStore(useShallow((s) => ({
    addPropComment: s.addPropComment, editPropComment: s.editPropComment, deletePropComment: s.deletePropComment,
  })))
  const [writing, setWriting] = useState(false), [text, setText] = useState('')
  const [editing, setEditing] = useState<number | null>(null), [editText, setEditText] = useState('')
  const list = propComments(p)
  const isMe = (u: string) => u === me.handle
  return (
    <div className={`cm-thread ${compact ? 'sm' : ''}`}>
      {list.map((c, i) => (
        <div key={i} className="th-row">
          {editing === i ? (
            <div className="th-edit">
              <input autoFocus maxLength={100} value={editText} onChange={(e) => setEditText(e.target.value)} aria-label="댓글 고치기" />
              <button className="link xs ink" disabled={!editText.trim()} onClick={() => { if (editPropComment(askId, pi, i, editText)) { setEditing(null); toast('댓글을 고쳤어요') } }}>저장</button>
              <button className="link xs" onClick={() => setEditing(null)}>취소</button>
            </div>
          ) : <p><b>{isMe(c.u) ? '나' : who(c.u)}</b>{c.t}</p>}
          {editing !== i && (
            <span className="th-meta">{c.ago}
              {isMe(c.u) && <>
                <button className="link xs" onClick={() => { setEditing(i); setEditText(c.t) }}>수정</button>
                <button className="link xs" onClick={() => { if (deletePropComment(askId, pi, i)) { if (editing !== null && editing >= i) setEditing(null); toast('댓글을 지웠어요') } }}>삭제</button>
              </>}
            </span>
          )}
        </div>
      ))}
      {writing ? (
        <div className="th-edit">
          <input autoFocus maxLength={100} value={text} onChange={(e) => setText(e.target.value)} placeholder="이 조합에 댓글 달기" aria-label="이 조합에 댓글 달기" />
          <button className="link xs ink" disabled={!text.trim()} onClick={() => {
            if (addPropComment(askId, pi, { u: me.handle, t: text, ago: '방금' })) { setText(''); setWriting(false); toast('댓글을 달았어요') }
          }}>등록</button>
          <button className="link xs" onClick={() => { setWriting(false); setText('') }}>취소</button>
        </div>
      ) : <button className="link xs th-add" onClick={() => setWriting(true)}>댓글 달기</button>}
    </div>
  )
}
