// 코디 골라 달라고 하기: 누구에게 → 언제·어떤 상황 → 후보 옷, 세 단계로 부탁을 쓴다 (담당: C)
// - 한 화면에 질문 하나씩 (커뮤니티 목업 v2). 위쪽 진행 막대와 'n / 3', 뒤로 가기는 이전 단계(첫 단계에서는 닫기)
// - 주소에 ?to=친구아이디가 있으면 그 친구를 골라 둔 채 시작한다 (친구 프로필의 [코디 골라 달라고 하기])
// - 부탁할 친구는 서버 친구 목록(useFriends, 12/3 친구 API #177)에서 고른다. 부탁 자체는 아직 가짜 데이터(createAsk)다
// - 후보 옷은 '친구에게 보여 줄 옷'(useMockStore의 shared, 서버 closet_items.share_yn)으로 고른 옷에서만 1벌 이상 고른다. 친구는 이 후보 안에서만 조합을 만든다
//   (12/2: 처음에는 내 옷 전체에서 골라 보여 주기 설정과 따로 놀았다). 보여 준 옷이 없으면 [보여 줄 옷 고르기]로 보낸다
// - 팀 정책(이슈 #181, 12/3): 제목만 필수(100자 이하), 입을 날·상황·메모는 선택(메모 200자 이하), 후보는 1벌 이상.
//   예전에는 상황·입을 날도 꼭 골라야 했고 후보는 2벌 이상, 제목 30자·메모 80자였다. 고른 상황·날짜 칩을 다시 누르면 고르기를 푼다
// - 입을 날은 [오늘]·[내일]·[달력에서 고르기]. 부탁에는 날짜(YYYY-MM-DD)를 저장해 나중에 캘린더에 넣을 수 있게 한다. 지난 날짜는 고를 수 없다
// - 부탁 제목은 2단계의 '제목' 칸에 직접 쓴다. 꼭 써야 [다음]이 켜진다 (12/2: 처음에는 날과 상황으로 '내일 하객 코디 골라 줘'처럼 자동으로 만들었는데,
//   사람이 쓴 예시 부탁과 섞여 어색하다는 피드백으로 바꿈)
// - 다 쓰면 useMockStore의 createAsk로 올리고 커뮤니티로 돌아간다
import { useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useShallow } from 'zustand/react/shallow'
import { Back, CheckIc, CloseIc } from '../components/Icons'
import { Face } from '../components/Face'
import { CATS } from '../data/seed'
import { dateKeyDaysAgo, todayDateKey } from '../data/dates'
import { wearDayShort } from '../rules'
import { useMockStore } from '../stores/mock'
import { useFriends } from '../queries/friends'
import { useSessionStore } from '../stores/session'
import { toast } from '../ui'

/** 고를 수 있는 상황 */
const SITUATIONS = ['출근', '데이트', '하객', '여행', '모임', '면접', '운동'] as const
/** 부탁 제목의 최대 글자 수 (커뮤니티 목록 한 줄에 들어가게) */
const TITLE_MAX = 100
/** 직접 입력한 상황의 최대 글자 수 (부탁 아래 '상황 · 날짜' 줄에 들어가게) */
const SIT_MAX = 10
/** 단계 수 */
const STEPS = 3

/** 코디 부탁 쓰기 화면 */
export default function CommunityAskWrite() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const { items, shared, createAsk } = useMockStore(useShallow((s) => ({ items: s.items, shared: s.shared, createAsk: s.createAsk })))
  // 부탁할 친구 목록: 서버 친구 목록 (12/3 친구 API #177). 불러오는 중이면 빈 목록
  const friendList = useFriends()
  const friends = friendList.data ?? []
  // 후보로 고를 수 있는 옷: 친구에게 보여 주기로 고른 옷만
  const pool = items.filter((it) => shared.has(it.id))
  const handle = useSessionStore((s) => s.me.handle)
  // 쓰는 동안의 값. 이 화면을 떠나면 버려도 되는 값이라 useState에 둔다
  const [step, setStep] = useState(1)
  // 고른 친구 id. ?to=로 온 친구는 친구 목록을 불러오기 전이라도 일단 넣어 두고, 화면·보내기에는 지금 친구인 사람만 쓴다(to)
  const [toPicked, setTo] = useState<string[]>(() => { const t = params.get('to'); return t ? [t] : [] })
  const to = toPicked.filter((u) => friends.some((f) => f.user === u))
  const [sit, setSit] = useState('') // 고른 상황 (목록 중 하나). 직접 입력이면 ''
  // [직접 입력]을 골랐는지와 적은 글자. 목록에 없는 상황(졸업식·소개팅 등)을 적는다 (12/2)
  const [isOtherSit, setIsOtherSit] = useState(false)
  const [otherSit, setOtherSit] = useState('')
  /** 부탁에 저장할 상황: 직접 입력이면 적은 글자(앞뒤 공백 뺌), 아니면 고른 칩 */
  const situation = isOtherSit ? otherSit.trim() : sit
  const [date, setDate] = useState('') // 입을 날 (YYYY-MM-DD). 안 골랐으면 ''
  const picker = useRef<HTMLInputElement>(null)
  const today = todayDateKey(), tomorrow = dateKeyDaysAgo(-1)
  // 달력에서 고른 날 (오늘·내일이 아닐 때만 칩에 날짜로 보여 준다)
  const custom = date && date !== today && date !== tomorrow ? date : ''
  const [note, setNote] = useState('')
  const [title, setTitle] = useState('') // 부탁 제목(묻는 말). 꼭 쓴다
  const [cands, setCands] = useState<number[]>([])
  const cats = CATS.filter((c) => pool.some((it) => it.cat === c))
  const [pickedCat, setCat] = useState('')
  // 고른 종류 탭. 아직 안 골랐거나 그 종류의 보여 준 옷이 없으면 첫 종류
  const cat = cats.includes(pickedCat as typeof cats[number]) ? pickedCat : (cats[0] ?? '')
  /** 목록에 v를 넣거나 뺀다. setTo·setCands에 함수로 넘겨, 빠르게 연달아 눌러도 직전 값 위에서 바꾸게 한다 */
  const toggle = <T,>(v: T) => (list: T[]) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const back = () => (step > 1 ? setStep(step - 1) : nav(-1))
  const send = () => {
    createAsk({ user: handle, mine: true, to, q: title.trim(), sit: situation, date, note: note.trim(), ago: '방금', cands, props: [], chosen: null })
    const names = friends.filter((f) => to.includes(f.user)).map((f) => f.nick).join(', ')
    nav('/community', { replace: true }); toast(`${names}에게 부탁했어요`)
  }
  const ok = step === 1 ? to.length > 0 : step === 2 ? !!title.trim() : cands.length >= 1
  return (
    <section className="screen on" id="s-askw">
      <div className="cm-stepbar">
        <button className="bk" aria-label={step > 1 ? '이전 단계' : '닫기'} onClick={back}>{step > 1 ? <Back /> : <CloseIc />}</button>
        <span>{step} / {STEPS}</span>
      </div>
      <div className="cm-progress"><i style={{ width: `${(step / STEPS) * 100}%` }} /></div>
      {step === 1 && (
        <div className="cm-step">
          <h2 className="cm-title">누구에게<br />부탁할까요?</h2><p className="sub">여러 명에게 보낼 수 있어요</p>
          {!friendList.data ? <p className="note">{friendList.isError ? '친구 목록을 불러오지 못했어요' : '불러오는 중이에요'}</p> : friends.length ? friends.map((f) => (
            <button key={f.user} className={`cm-pickrow ${to.includes(f.user) ? 'on' : ''}`} aria-pressed={to.includes(f.user)} onClick={() => setTo(toggle(f.user))}>
              <Face name={f.nick} className="cm-av" /><span className="nm">{f.nick}</span><span className="cm-radio"><CheckIc /></span>
            </button>
          )) : <p className="empty">먼저 친구를 맺어야 부탁할 수 있어요</p>}
        </div>
      )}
      {step === 2 && (
        <div className="cm-step">
          <h2 className="cm-title">언제, 어디에<br />입을 옷인가요?</h2><p className="sub">제목만 꼭 써 주세요. 상황과 날짜를 알려 주면 친구가 고르기 쉬워요</p>
          <div className="chips2 wrap">
            {SITUATIONS.map((s) => <button key={s} className={!isOtherSit && sit === s ? 'on' : ''} onClick={() => { setSit(!isOtherSit && sit === s ? '' : s); setIsOtherSit(false) }}>{s}</button>)}
            <button className={isOtherSit ? 'on' : ''} onClick={() => { setIsOtherSit(!isOtherSit); setSit('') }}>직접 입력</button>
          </div>
          {/* [직접 입력]을 누르면 칸이 생기고 바로 쓸 수 있게 커서를 둔다. 상황은 선택이라 비워 둬도 된다 */}
          {isOtherSit && (
            <label className="field2 mt16"><span>어떤 상황인가요?</span>
              <input autoFocus maxLength={SIT_MAX} value={otherSit} onChange={(e) => setOtherSit(e.target.value)} placeholder="예: 졸업식, 소개팅, 가족 모임" /></label>
          )}
          <p className="cm-sublabel">언제 (선택)</p>
          <div className="chips2 wrap">
            <button className={date === today ? 'on' : ''} onClick={() => setDate(date === today ? '' : today)}>오늘</button>
            <button className={date === tomorrow ? 'on' : ''} onClick={() => setDate(date === tomorrow ? '' : tomorrow)}>내일</button>
            {/* 달력에서 고르기: 투명한 날짜 칸을 칩 위에 덮어, 폰에서는 칩을 누르면 바로 날짜 선택 창이 뜬다.
                컴퓨터 브라우저는 칸을 눌러도 창이 안 뜰 때가 있어 showPicker()도 부른다. 오늘 전 날짜는 막는다(min) */}
            <span className={`cm-datechip ${custom ? 'on' : ''}`}>
              {custom ? wearDayShort(custom) : '달력에서 고르기'}
              <input ref={picker} type="date" min={today} value={custom} aria-label="달력에서 날짜 고르기"
                onClick={() => { try { picker.current?.showPicker() } catch { /* 지원하지 않으면 칸을 누른 것으로 열린다 */ } }}
                onChange={(e) => { if (e.target.value && e.target.value >= today) setDate(e.target.value) }} />
            </span>
          </div>
          <label className="field2 mt16"><span>제목</span>
            <input maxLength={TITLE_MAX} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 연말 모임, 뭐 입지?" /></label>
          <label className="field2"><span>친구에게 한마디 (선택)</span>
            <textarea maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="예: 너무 튀지 않게! 신발은 검정 로퍼" /></label>
        </div>
      )}
      {step === 3 && (
        <>
          <div className="cm-step"><h2 className="cm-title">후보 옷을<br />골라 주세요</h2><p className="sub">친구에게 보여 준 옷 중에서 골라요</p></div>
          <div className="tabs cm-tabs left">{cats.map((c) => {
            const n = pool.filter((it) => it.cat === c && cands.includes(it.id)).length
            return <button key={c} className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>{c}{n > 0 && <em>{n}</em>}</button>
          })}</div>
          <div className="pad">
            {pool.length < 1 && (
              <div className="empty">친구에게 보여 준 옷이 아직 없어요<br />후보는 보여 준 옷에서 골라요
                <button className="btn cta solid" onClick={() => nav('/community/share')}>보여 줄 옷 고르기</button></div>
            )}
            <div className="cm-grid">{pool.filter((it) => it.cat === cat).map((it) => {
              const on = cands.includes(it.id)
              return (
                <button key={it.id} className={`cm-tile sel ${on ? 'on' : ''}`} aria-pressed={on} aria-label={it.name} onClick={() => setCands(toggle(it.id))}>
                  {it.img ? <img src={it.img} alt="" /> : <span className="ph-txt">{it.name}</span>}
                  <span className="ck"><CheckIc /></span>
                </button>
              )
            })}</div>
          </div>
        </>
      )}
      <div className="row2 cm-dock">
        {step < STEPS
          ? <button className="btn solid" disabled={!ok} onClick={() => setStep(step + 1)}>다음</button>
          : <button className="btn solid" disabled={!ok} onClick={send}>{ok ? `${cands.length}벌로 부탁하기` : '후보 옷을 골라 주세요'}</button>}
      </div>
    </section>
  )
}
