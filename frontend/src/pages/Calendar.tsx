// 캘린더: 달력 + 저장한 코디 (담당: B)
// - 달력에서 지난날을 누르면 그날 입은 코디를 보고 수정하기·삭제하기, 이 코디 저장하기를 할 수 있다
// - 날짜를 누르면 화면이 맨 아래까지 자동으로 내려가 그날 칸과 버튼이 모두 보인다 (ui.tsx의 slideToEnd)
// - 오늘·앞날을 누르면 입을 코디를 계획하고, 다른 코디로 바꾸기·삭제하기를 할 수 있다
// - 예전 '입은 기록' 탭은 없앴다. 입은 기록은 날짜를 눌러 달력에서 바로 고치고 지운다 (11/25 Figma 수정안)
// 서버 연결 (12/1, BE '캘린더·저장 코디 FE 연동 명세', api/calendar.ts)
// - 달력·그날·저장한 코디는 서버에서 불러온다. TanStack Query 훅(queries/calendar.ts)이 캐시에 담아 주고, 옷은 서버 옷(문자열 id)이다
// - 입은 코디/입을 코디는 서버가 정한 상태(WORN: 오늘·지난날, PLANNED: 앞날)를 그대로 따른다 (앱에서 다시 판단하지 않음)
// - 고치거나 지우거나 저장하면 요청 훅이 바뀐 쪽 캐시(달·그날 또는 저장 목록)를 무효화해 다시 받는다 (명세 권장)
// - 로그아웃하면 캐시가 통째로 비워지고, 하단 [캘린더] 탭을 다시 누르면 무효화되어 새로 받는다 (actions.ts)
// - 보던 달·고른 날은 탭을 옮겨 다녀도 남도록 보기 저장소(stores/view.ts의 calMonth·calSel)에 둔다
// - 서버에 보내는 중에는 버튼을 막아 두 번 보내지 않는다 (useCalendarBusy. 저장 POST는 보낼 때마다 새 코디가 생김)
// - 저장한 코디는 [수정]으로 내 옷을 빼고 더할 수 있다 (12/4, PUT /api/saved-outfits/{id}, EditSaved). 기본 옷은 서버가 바꾸지 않아 그대로 둔다
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import type { CalendarDetail, OutfitPiece, SavedOutfit } from '../api/calendar'
import { errorText } from '../api/error'
import { Arrow } from '../components/Icons'
import { useCalendarBusy, useCalendarDay, useCalendarMonth, useDeleteCalendarDay, useDeleteSavedOutfit, useSaveDayAsOutfit, useSavedOutfits, useSetCalendarDay, useUpdateSavedOutfit } from '../queries/calendar'
import { useIsDeletedItem, useItemsByCategory } from '../queries/items'
import { NO_SAVE_MOCK, agoOf, dateOf, dayLabel, dkey } from '../rules'
import { useClockStore } from '../stores/clock'
import { useViewStore } from '../stores/view'
import { closeAll, closeModal, openModal, openSheet, slideToEnd, toast } from '../ui'

/** 요일 머리글 (일요일부터) */
const WD = ['일', '월', '화', '수', '목', '금', '토']

// ---- 그리기 부품 ----
/** 지운 옷 안내 문구. 옷장에서 지운 옷은 사진 자리에 이 문구만 두고, 이름은 그대로 보여 준다 (12/3, queries/items.ts useIsDeletedItem) */
const GONE = '옷장에서 삭제된 옷입니다.'
/** 옷 사진 두 칸 이상을 나란히 (예전 PhPair와 같은 모양). 사진이 없거나 숨긴 옷이면 종류 글자만, 지운 옷이면 점선 칸에 안내 */
function PiecePair({ items, caption }: { items: OutfitPiece[]; caption: (p: OutfitPiece) => string }) {
  const gone = useIsDeletedItem()
  return (
    <div className="pair">
      {items.map((p) => (
        <div className="slot" key={p.id}>
          {gone(p.id) ? <span className="ph gone">{GONE}</span>
            : <span className="ph">{p.previewUrl ? <img src={p.previewUrl} alt="" /> : <p className="lbl">{p.category}</p>}</span>}
          <p className="cap">{caption(p)}</p>
        </div>
      ))}
    </div>
  )
}
/** 작은 사진 묶음 (예전 Thumbs와 같은 모양). 칸이 작아 안내 문장이 들어가지 않아서, 지운 옷은 빈 점선 칸에 안내를 읽어 주는 이름만 단다 */
function PieceThumbs({ items }: { items: OutfitPiece[] }) {
  const gone = useIsDeletedItem()
  return (
    <span className="thumbs">{items.map((p) => gone(p.id)
      ? <span className="ph gone" key={p.id} role="img" aria-label={GONE} title={GONE} />
      : <span className="ph" key={p.id}>{p.previewUrl && <img src={p.previewUrl} alt="" />}</span>)}</span>
  )
}
/** 불러오는 중·실패 안내. 실패하면 다시 불러오기 버튼. query는 useQuery의 결과 (받은 값이 있으면 아무것도 그리지 않음) */
const LoadNote = ({ query }: { query: { isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown } }) =>
  query.isPending ? <p className="note">불러오는 중이에요</p>
    : query.isError ? <div className="empty">{errorText(query.error)}<br /><button className="btn mt8" onClick={() => void query.refetch()}>다시 불러오기</button></div>
      : null
/** 옷 이름 (서버가 비워 보내면 종류로 대신) */
const nameOf = (p: OutfitPiece) => p.name ?? p.category
/** 저장 시각(UTC)을 '12월 1일'처럼 한국 날짜로 */
const savedDay = (iso: string) => new Date(iso).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' })

/** 캘린더 화면: 달력 / 저장한 코디 */
export default function Calendar() {
  const kView = useViewStore((s) => s.kView), setCalendarView = useViewStore((s) => s.setCalendarView)
  // 저장한 코디 개수는 목록과 같은 캐시를 읽는다 (같은 쿼리 키라 요청은 한 번만 간다). 달력 보기에서는 부르지 않는다
  const saved = useSavedOutfits(kView === 'saved')
  return (
    <section className="screen on" id="s-cal">
      <div className="head"><h1>My <i>Calendar</i></h1></div>
      <div className="pad">
        <div className="seg" id="k-seg">
          {([['cal', '달력'], ['saved', '저장한 코디']] as const).map(([v, l]) => (
            <button key={v} className={kView === v ? 'on' : ''} onClick={() => setCalendarView(v)}>{l}</button>
          ))}
        </div>
        {kView === 'saved' && <>
          {saved.data && <p className="ccount">저장한 코디 {saved.data.length}개</p>}
          <p className="note">달력에서 입은 날을 누르면 그 코디를 저장할 수 있어요</p>
        </>}
        {kView === 'saved' ? <SavedList /> : <Month />}
      </div>
    </section>
  )
}

/** 한 달 달력. 입은 날(WORN)은 그날 대표 사진, 앞날의 계획(PLANNED)은 점선 사진.
 *  날을 누르면 아래(Day)에 그날을 보여 주고, 화면을 맨 아래까지 짧게 내려 준다(slideToEnd) */
function Month() {
  const { calMonth, calSel, moveCalendarMonth, selectCalendarDay } = useViewStore()
  useClockStore((s) => s.today) // 자정이 지나면 '오늘' 표시를 다시 그리려고 읽는다
  const month = useCalendarMonth(calMonth)
  const [y, m] = calMonth.split('-').map(Number)
  const first = new Date(y, m - 1, 1), count = new Date(y, m, 0).getDate()
  // 날짜 → 그날 상태·대표 사진 (기록 없는 날은 없음)
  const byDate = new Map((month.data?.days ?? []).map((d) => [d.date, d]))
  return (
    <div>
      <div className="calhead">
        <button className="arrow" aria-label="이전 달" onClick={() => moveCalendarMonth(-1)}><Arrow dir={-1} /></button>
        <p>{y}년 {m}월</p>
        <button className="arrow" aria-label="다음 달" onClick={() => moveCalendarMonth(1)}><Arrow dir={1} /></button>
      </div>
      {!month.data && <LoadNote query={month} />}
      <div className="calgrid">
        {WD.map((w, i) => <span key={w} className={`wd ${i ? '' : 'sun'}`}>{w}</span>)}
        {Array.from({ length: first.getDay() }, (_, i) => <span key={'o' + i} className="cday out" />)}
        {Array.from({ length: count }, (_, i) => {
          const n = i + 1, d = new Date(y, m - 1, n), dk = dkey(d), rec = byDate.get(dk), worn = rec?.status === 'WORN'
          return (
            <button key={n} className={`cday ${agoOf(d) === 0 ? 'today' : ''} ${dk === calSel ? 'sel' : ''}`}
              aria-label={`${m}월 ${n}일${rec ? worn ? ', 입은 코디 있음' : ', 입을 코디 있음' : ''}`}
              onClick={() => {
                selectCalendarDay(dk)
                // 아래의 그날 칸(Day)이 화면 밖이라 스크롤해야만 보인다는 피드백(11/27).
                // 새 날짜 내용이 그려진 다음 프레임에, 하단 탭이 보이든 숨었든 늘 화면 맨 아래까지 내려 준다.
                // 그날 칸 끝까지만 내리면 하단 탭이 보이는 채로 멈춰 맨 아래 버튼이 탭에 가렸다 (11/27 버그)
                requestAnimationFrame(() => slideToEnd(document.querySelector<HTMLElement>('#s-cal .calday')))
              }}>
              <span className="n">{n}</span>
              {rec && <span className={`th ${worn ? '' : 'plan'}`}>{rec.previewUrl && <img src={rec.previewUrl} alt="" />}</span>}
            </button>
          )
        })}
      </div>
      <div className="callegend"><span><i className="lw" />입은 코디</span><span><i className="lp" />입을 코디</span></div>
      <Day />
    </div>
  )
}

/** 고른 날: 입은 날(WORN)이면 입은 코디(수정·삭제·저장), 입을 날(PLANNED)이면 입을 코디(바꾸기·삭제),
 *  기록이 없으면 지난날은 안내만, 오늘·앞날은 저장한 코디로 계획하기 */
function Day() {
  const dk = useViewStore((s) => s.calSel), d = dateOf(dk), ago = agoOf(d)
  const day = useCalendarDay(dk)
  const busy = useCalendarBusy()
  const saveDay = useSaveDayAsOutfit()
  if (day.data === undefined) return <div className="calday"><LoadNote query={day} /></div>
  const rec = day.data
  return (
    <div className="calday">
      {rec?.status === 'WORN' ? <><p className="k">입은 코디</p><PiecePair items={rec.items} caption={nameOf} />
            {/* 수정하기: 빠진 옷 더하기·안 입은 옷 빼기 창, 삭제하기: 그날 기록을 통째로 지움 */}
            <div className="row2"><button className="btn" disabled={busy} onClick={() => editDay(rec)}>수정하기</button>
              <button className="btn" disabled={busy} onClick={() => askDeleteDay(dk, '입은 기록을 지웠어요')}>삭제하기</button></div>
            {/* 이 코디 저장하기: 그날 구성을 새 저장 코디로 (POST). 보낼 때마다 새 코디가 생겨서 저장 중에는 버튼을 막는다.
                기본 옷만 남은 날(입은 기록 고치기에서 내 옷을 다 뺀 날)은 서버가 409로 거절하므로 보내기 전에 막고 안내한다 (12/3 정책, 홈과 같은 문구) */}
            <button className="btn solid full mt8" disabled={busy} onClick={() => {
              if (rec.items.every((p) => p.mock)) return toast(NO_SAVE_MOCK)
              saveDay.mutate(dk, { onSuccess: () => toast('코디를 저장했어요. 저장한 코디에서 볼 수 있어요') })
            }}>이 코디 저장하기</button></>
        : rec ? <><p className="k pink">입을 코디</p><PiecePair items={rec.items} caption={nameOf} />
            <div className="row2"><button className="btn" disabled={busy} onClick={() => planSheet(dk)}>다른 코디로 바꾸기</button>
              <DeleteDayButton date={dk} msg="계획을 지웠어요" /></div></>
        : ago > 0 ? <p className="k">이날 입은 기록이 없어요</p>
        : <><p className="k">아직 입을 코디를 정하지 않았어요</p><button className="btn solid full" disabled={busy} onClick={() => planSheet(dk)}>저장한 코디로 계획하기</button></>}
    </div>
  )
}

/** 그날 기록을 바로 지우는 버튼 (입을 코디의 '삭제하기'). 끝나면 창을 닫고 알린다. 그 달·그날은 요청 훅이 다시 받게 한다 */
function DeleteDayButton({ date, msg, label = '삭제하기', className = 'btn' }: { date: string; msg: string; label?: string; className?: string }) {
  const busy = useCalendarBusy()
  const del = useDeleteCalendarDay()
  return <button className={className} disabled={busy} onClick={() => del.mutate(date, { onSuccess: () => { closeAll(); toast(msg) } })}>{label}</button>
}

/** 중요한 날을 미리 계획: 저장한 코디를 최근 저장한 순서로 전부 펼쳐 보여 줌. 고르면 그날에 그 코디를 넣는다 (PUT, savedOutfitId) */
function planSheet(date: string) {
  openSheet(() => <PlanSheet date={date} />, true)
}
function PlanSheet({ date }: { date: string }) {
  const d = dateOf(date)
  const saved = useSavedOutfits()
  const busy = useCalendarBusy()
  const setDay = useSetCalendarDay()
  const list = saved.data?.filter((o) => o.items.length)
  return (
    <>
      <div className="pkhead"><h3>{d.getMonth() + 1}월 {d.getDate()}일에 입을 코디</h3><button className="link" onClick={closeAll}>닫기</button></div>
      {!list ? <LoadNote query={saved} /> : <>
        <p>저장한 코디 {list.length}개 중에서 골라요</p>
        {list.length ? (
          <div className="pick pickall">
            {list.map((o) => (
              <button key={o.savedOutfitId} disabled={busy} onClick={() => setDay.mutate({ date, input: { savedOutfitId: o.savedOutfitId } }, {
                onSuccess: () => { closeAll(); toast(`${d.getMonth() + 1}월 ${d.getDate()}일에 입을 코디로 정했어요`) },
              })}>
                <PieceThumbs items={o.items} />
                <p>{o.items.map(nameOf).join(' + ')}</p>
              </button>
            ))}
          </div>
        ) : <p className="note" style={{ padding: '8px 0 16px' }}>아직 저장한 코디가 없어요. 달력에서 입은 날을 누르고 "이 코디 저장하기"를 눌러 보세요</p>}
      </>}
    </>
  )
}

/** 저장한 코디 목록: 코디마다 사진, 저장한 날. '이 코디로 입기'는 오늘 날짜에 그 코디를 넣는다 (PUT, savedOutfitId).
 *  [수정]은 내 옷 구성을 고치는 아래 창(EditSaved), [삭제]는 저장한 코디를 지운다 */
function SavedList() {
  const nav = useNavigate()
  const today = useClockStore((s) => s.today)
  const saved = useSavedOutfits(), todayRec = useCalendarDay(today)
  const busy = useCalendarBusy()
  const setDay = useSetCalendarDay(), delSaved = useDeleteSavedOutfit()
  if (!saved.data) return <div className="saved"><LoadNote query={saved} /></div>
  if (!saved.data.length) return <div className="saved"><div className="empty">아직 저장한 코디가 없어요<br /><button className="btn cta" onClick={() => nav('/')}>코디 맞춰 보기</button></div></div>
  // 오늘 기록과 옷 구성이 같은 코디는 '오늘 코디로 정했어요'로 보여 준다 (오늘 기록을 보고 판단해서 탭을 옮겨도 맞게 보임).
  const todayIds = todayRec.data ? todayRec.data.items.map((p) => p.id).sort().join() : ''
  return (
    <div className="saved">
      {saved.data.map((o) => {
        const done = todayIds !== '' && o.items.map((p) => p.id).sort().join() === todayIds
        return (
          <div className="so" key={o.savedOutfitId}>
            <div className="meta"><p className="nm">{o.items.map(nameOf).join(' + ')}</p><p className="dt">{savedDay(o.savedAt)}</p></div>
            <PiecePair items={o.items} caption={(p) => p.category} />
            <div className="acts">
              <button className="btn solid" disabled={done || busy} onClick={() => setDay.mutate({ date: today, input: { savedOutfitId: o.savedOutfitId } }, {
                onSuccess: () => toast('오늘 코디로 정했어요'),
              })}>{done ? '오늘 코디로 정했어요' : '이 코디로 입기'}</button>
              <button className="link" disabled={busy} onClick={() => editSaved(o)}>수정</button>
              <button className="link" disabled={busy} onClick={() => delSaved.mutate(o.savedOutfitId, { onSuccess: () => toast('코디를 삭제했어요') })}>삭제</button>
            </div>
          </div>
        )
      })}
    </div>
  )
}

/* 저장한 코디 고치기 (12/4): 입은 기록 고치기(EditDay)와 같은 모양. 내 옷은 빼고 더하고, 저장하면 남길 내 옷 전체를 보낸다
   (PUT /api/saved-outfits/{id} { closetItemIds }, useUpdateSavedOutfit).
   - 기본 옷(목업, mock)은 이 API로 바꿀 수 없어 서버가 그대로 둔다. 그래서 목록에 두되 [빼기] 대신 '그대로 남아요'로 보여 준다
   - 내 옷이 0벌이면 서버가 400으로 거절해 저장을 막는다. 코디를 통째로 없애려면 목록의 [삭제]를 쓴다
   - 바뀐 게 없으면 서버에 보내지 않고 닫는다. 다른 저장한 코디와 구성이 같아지면 서버가 409('같은 구성으로 저장한 코디가 이미 있어요')
   - 지운 옷은 사진 자리를 점선 칸으로 보인다(useIsDeletedItem). 이 코디에 원래 있던 지운 옷은 서버가 남길 수 있게 해서(서버는 숨김) 막지 않는다.
     '옷 더하기'는 지금 옷장 목록이라 지운 옷이 새로 들어갈 일은 없다
   - 저장했는데 404(다른 기기에서 이 코디를 지움 등)면 훅이 목록을 다시 받고, 목록에 이 코디가 없으면 창을 닫는다 (#244 리뷰 2번) */
function editSaved(o: SavedOutfit) {
  openSheet(() => <EditSaved o={o} />)
}
function EditSaved({ o }: { o: SavedOutfit }) {
  /** 남길 옷(기본 옷 포함). 창 안에서만 고치다가 저장할 때 내 옷만 서버에 보낸다 */
  const [pieces, setPieces] = useState(o.items)
  const closetByCat = useItemsByCategory()
  const busy = useCalendarBusy()
  const update = useUpdateSavedOutfit()
  const gone = useIsDeletedItem()
  // 이 코디가 저장 목록에서 사라졌으면(다른 기기에서 지움 → 404 뒤 다시 받음) 고칠 대상이 없으니 창을 닫는다
  const list = useSavedOutfits()
  const removed = !!list.data && !list.data.some((x) => x.savedOutfitId === o.savedOutfitId)
  useEffect(() => { if (removed) closeAll() }, [removed])
  const mine = pieces.filter((p) => !p.mock)
  const has = new Set(pieces.map((p) => p.id))
  // 처음과 내 옷 구성이 같은지 (순서 무관). 같으면 보내지 않고 닫는다
  const key = (ps: OutfitPiece[]) => ps.filter((p) => !p.mock).map((p) => p.id).sort().join()
  const same = key(pieces) === key(o.items)
  const finish = () => same
    ? closeAll()
    : update.mutate({ savedOutfitId: o.savedOutfitId, closetItemIds: mine.map((p) => p.id) }, { onSuccess: () => { closeAll(); toast('저장한 코디를 고쳤어요') } })
  return (
    <>
      <h3>저장한 코디 고치기</h3><p>빼고 싶은 옷은 빼고, 넣고 싶은 옷은 아래에서 골라 주세요</p>
      <div className="list" style={{ marginBottom: 14 }}>
        {pieces.map((p) => (
          <div className="erow" key={p.id}>{gone(p.id) ? <span className="ph gone" role="img" aria-label={GONE} title={GONE} /> : <span className="ph">{p.previewUrl && <img src={p.previewUrl} alt="" />}</span>}<p>{nameOf(p)}<span>{p.mock ? '기본 옷 · 그대로 남아요' : p.category}</span></p>
            {!p.mock && <button className="btn" onClick={() => setPieces(pieces.filter((x) => x.id !== p.id))}>빼기</button>}</div>
        ))}
        {!mine.length && <p className="note" style={{ padding: '12px 0' }}>내 옷을 1벌 이상 남겨 주세요. 코디를 없애려면 목록에서 삭제해 주세요</p>}
      </div>
      <h4>옷 더하기</h4>
      {!closetByCat.data ? <LoadNote query={closetByCat} />
        : closetByCat.data.map(([c, items]) => {
          const rest = items.filter((i) => !has.has(i.id))
          return rest.length ? (
            <div key={c}><p className="optcat">{c}</p>
              <div className="opts">{rest.map((i) => <button key={i.id} className="opt" onClick={() => {
                setPieces([...pieces, { id: i.id, name: i.name, category: c, previewUrl: i.previewUrl }])
              }}>{i.name ?? c}</button>)}</div></div>
          ) : null
        })}
      <div className="row2">
        <button className="btn" onClick={closeAll}>취소</button>
        <button className="btn solid" disabled={busy || !mine.length} onClick={finish}>저장</button>
      </div>
    </>
  )
}

/** 그날 기록을 지울지 묻는 창. 달력의 삭제하기와 수정하기 창의 '이날 안 입었어요'가 같이 쓴다. 지우면 msg를 알린다 */
function askDeleteDay(date: string, msg: string) {
  openModal(() => (
    <>
      <h3>{dayLabel(date)} 기록을 지울까요?</h3><p className="sub">이날 기록만 지워지고, 저장한 코디는 그대로 남아요</p>
      <div className="col mt18"><DeleteDayButton date={date} msg={msg} label="지우기" className="btn solid" /><button className="btn" onClick={closeModal}>취소</button></div>
    </>
  ))
}

/* 입은 기록 고치기(달력의 수정하기): 안 입은 옷은 빼고, 빠뜨린 옷은 더하고, 그날 통째로 안 입었으면 기록을 지움.
   저장하면 남길 옷 전체를 보낸다 (PUT, closetItemIds. 명세: 일부만 바꿀 때도 전체를 보냄). 다 빼고 저장하면 그날 기록을 지운다 */
function editDay(rec: CalendarDetail) {
  openSheet(() => <EditDay rec={rec} />)
}
function EditDay({ rec }: { rec: CalendarDetail }) {
  const date = rec.date
  /** 남길 옷. 창 안에서만 고치다가 저장할 때 서버에 보낸다 */
  const [pieces, setPieces] = useState(rec.items)
  // 더할 수 있는 옷: 서버 옷장(추천 제외 포함 전체)을 종류별로 (queries/items.ts의 useItemsByCategory)
  const closetByCat = useItemsByCategory()
  const busy = useCalendarBusy()
  const setDay = useSetCalendarDay(), del = useDeleteCalendarDay()
  // 남길 옷 전체(기본 옷 'mock:…' 포함)를 서버에 보낸다 (BE #186: PUT이 기본 옷까지 보낸 목록으로 통째 교체).
  // 기본 옷만 남은 경우도 서버가 허용하므로 pieces가 비었을 때만 그날 기록을 지운다 (서버는 빈 목록을 400으로 거절)
  const finish = () => pieces.length
    ? setDay.mutate({ date, input: { closetItemIds: pieces.map((p) => p.id) } }, { onSuccess: () => { closeAll(); toast('입은 기록을 고쳤어요') } })
    : del.mutate(date, { onSuccess: () => { closeAll(); toast('입은 기록을 지웠어요') } })
  const has = new Set(pieces.map((p) => p.id))
  const gone = useIsDeletedItem()
  return (
    <>
      <h3>입은 기록 고치기</h3><p>{dayLabel(date)} 입은 옷이에요. 안 입은 옷은 빼 주세요</p>
      <div className="list" style={{ marginBottom: 14 }}>
        {pieces.length ? pieces.map((p) => (
          <div className="erow" key={p.id}>{gone(p.id) ? <span className="ph gone" role="img" aria-label={GONE} title={GONE} /> : <span className="ph">{p.previewUrl && <img src={p.previewUrl} alt="" />}</span>}<p>{nameOf(p)}<span>{p.category}</span></p>
            <button className="btn" onClick={() => setPieces(pieces.filter((x) => x.id !== p.id))}>빼기</button></div>
        )) : <p className="note" style={{ padding: '12px 0' }}>남은 옷이 없어요. 저장하면 이 기록이 지워져요</p>}
      </div>
      <h4>빠뜨린 옷 더하기</h4>
      {!closetByCat.data ? <LoadNote query={closetByCat} />
        : closetByCat.data.map(([c, items]) => {
          const rest = items.filter((i) => !has.has(i.id))
          return rest.length ? (
            <div key={c}><p className="optcat">{c}</p>
              <div className="opts">{rest.map((i) => <button key={i.id} className="opt" onClick={() => {
                setPieces([...pieces, { id: i.id, name: i.name, category: c, previewUrl: i.previewUrl }])
              }}>{i.name ?? c}</button>)}</div></div>
          ) : null
        })}
      <div className="row2">
        <button className="btn" disabled={busy} onClick={() => askDeleteDay(date, '입은 기록을 지웠어요')}>이날 안 입었어요</button>
        <button className="btn solid" disabled={busy} onClick={finish}>저장</button>
      </div>
    </>
  )
}
