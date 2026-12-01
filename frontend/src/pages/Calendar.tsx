// 캘린더: 달력 + 저장한 코디 (담당: B)
// - 달력에서 지난날을 누르면 그날 입은 코디를 보고 수정하기·삭제하기, 이 코디 저장하기를 할 수 있다
// - 날짜를 누르면 화면이 맨 아래까지 자동으로 내려가 그날 칸과 버튼이 모두 보인다 (ui.tsx의 slideToEnd)
// - 오늘·앞날을 누르면 입을 코디를 계획하고, 다른 코디로 바꾸기·삭제하기를 할 수 있다
// - 예전 '입은 기록' 탭은 없앴다. 입은 기록은 날짜를 눌러 달력에서 바로 고치고 지운다 (11/25 Figma 수정안)
// 서버 연결 (12/1, BE '캘린더·저장 코디 FE 연동 명세', api/calendar.ts)
// - 달력·그날·저장한 코디는 앱의 가짜 데이터(S.history·S.plans·S.saved)가 아니라 서버에서 불러온다. 옷은 서버 옷(문자열 id)이다
// - 입은 코디/입을 코디는 서버가 정한 상태(WORN: 오늘·지난날, PLANNED: 앞날)를 그대로 따른다 (앱에서 다시 판단하지 않음)
// - 고치거나 지우거나 저장한 뒤에는 바뀐 달·그날·저장 목록을 다시 불러온다 (명세 권장)
// - 불러온 값은 이 화면 모듈에 잠깐 두고(S에 두지 않음), 로그아웃하거나 하단 [캘린더] 탭을 다시 누르면 비워서 새로 불러온다
// - 서버에 보내는 중에는 버튼을 막아 두 번 보내지 않는다 (저장 POST는 보낼 때마다 새 코디가 생김)
import { useEffect } from 'react'
import { useNavigate } from 'react-router'
import * as cal from '../api/calendar'
import type { CalendarDetail, CalendarMonth, OutfitPiece, SavedOutfit } from '../api/calendar'
import { errorText } from '../api/error'
import { getItems } from '../api/items'
import type { ClosetListItem } from '../api/items'
import { Arrow } from '../components/Icons'
import { CATS } from '../data/seed'
import { S, TODAY0, agoOf, dayLabel, dkey, emit, registerModuleReset, registerTabReset, setCalendarView, useApp } from '../store'
import { closeAll, closeModal, openModal, openSheet, slideToEnd, toast } from '../ui'

/** 요일 머리글 (일요일부터) */
const WD = ['일', '월', '화', '수', '목', '금', '토']
/** 달력에 보이는 달(1일)과 고른 날. 화면 밖에 두어 탭을 옮겨 다녀도 유지된다 */
let calMonth = new Date(TODAY0.getFullYear(), TODAY0.getMonth(), 1), calSel = new Date(TODAY0)
/** calSel·calMonth를 정할 때의 오늘. 자정이 지나 TODAY0가 바뀌었는지 알아보려고 둔다 */
let calDay = dkey(TODAY0)

/** 서버에서 불러온 값 한 칸: 불러오는 중 / 실패(화면에 보여 줄 문구) / 받은 값 */
type Load<T> = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ok'; data: T }
/** 달(YYYY-MM)별 달력 */
const months = new Map<string, Load<CalendarMonth>>()
/** 날짜(YYYY-MM-DD)별 그날 구성. 기록이 없으면 data가 null */
const days = new Map<string, Load<CalendarDetail | null>>()
/** 저장한 코디 목록 (아직 안 불렀으면 null) */
let saved: Load<SavedOutfit[]> | null = null
/** 서버에 쓰는 중인지 (버튼 연타 막기) */
let busy = false

/** 불러온 값을 모두 비운다 (다음에 그릴 때 새로 불러옴) */
const clearLoaded = () => { months.clear(); days.clear(); saved = null; busy = false }
/** 보던 달·고른 날을 이번 달·오늘로. 로그아웃할 때와, 하단 [캘린더] 탭을 다시 누를 때(store.ts resetTab) 부른다.
 *  불러온 값도 비워서 다른 기기에서 바꾼 내용까지 새로 받는다 */
const resetCalendar = () => { calMonth = new Date(TODAY0.getFullYear(), TODAY0.getMonth(), 1); calSel = new Date(TODAY0); calDay = dkey(TODAY0); clearLoaded() }
registerModuleReset(resetCalendar)
registerTabReset('/calendar', resetCalendar)
/** 앱을 켜 둔 채 날짜가 바뀌었으면(store.ts의 rollDay) 오늘을 고르고 있던 경우에만 새 오늘과 그 달로 옮긴다.
 *  다른 날을 골라 두었으면 그대로 둔다. 같은 날에 다시 불러도 아무것도 바꾸지 않는다 (코드 리뷰 19번) */
function followToday() {
  const now = dkey(TODAY0)
  if (now === calDay) return false
  if (dkey(calSel) === calDay) { calSel = new Date(TODAY0); calMonth = new Date(TODAY0.getFullYear(), TODAY0.getMonth(), 1) }
  calDay = now
  return true
}

// ---- 불러오기 ----
/** 한 칸을 불러와 map에 넣는다. 이미 있으면(불러오는 중 포함) 다시 부르지 않는다. force면 새로 부른다 */
function loadInto<T>(map: Map<string, Load<T>>, key: string, fetcher: () => Promise<T>, force = false) {
  if (!force && map.has(key)) return
  map.set(key, { state: 'loading' }); emit()
  fetcher().then((data) => map.set(key, { state: 'ok', data }), (e) => map.set(key, { state: 'error', message: errorText(e) })).finally(emit)
}
const monthKey = (d: Date) => dkey(d).slice(0, 7)
const loadMonth = (m: string, force = false) => loadInto(months, m, () => cal.getCalendarMonth(m), force)
const loadDay = (date: string, force = false) => loadInto(days, date, () => cal.getCalendarDay(date), force)
/** 저장한 코디 목록을 불러온다. 이미 있으면 다시 부르지 않는다 (force면 새로) */
function loadSaved(force = false) {
  if (!force && saved) return
  saved = { state: 'loading' }; emit()
  cal.getSavedOutfits().then((data) => { saved = { state: 'ok', data } }, (e) => { saved = { state: 'error', message: errorText(e) } }).finally(emit)
}
/** 날짜 date를 바꾼 뒤: 그 달과 그날을 새로 불러온다 */
function refreshDay(date: string) { loadMonth(date.slice(0, 7), true); loadDay(date, true) }

/**
 * 서버에 쓰기를 한 번 보낸다. 보내는 동안 busy로 버튼을 막고, 성공하면 done, 실패하면 이유를 알림으로 띄운다.
 * 자동으로 다시 보내지 않는다 (저장 POST는 보낼 때마다 새 코디가 생기므로)
 */
async function send(work: () => Promise<unknown>, done: () => void) {
  if (busy) return
  busy = true; emit()
  try { await work(); done() } catch (e) { toast(errorText(e)) } finally { busy = false; emit() }
}

// ---- 그리기 부품 ----
/** 옷 사진 두 칸 이상을 나란히 (예전 PhPair와 같은 모양). 사진이 없거나 숨긴 옷이면 종류 글자만 */
function PiecePair({ items, caption }: { items: OutfitPiece[]; caption: (p: OutfitPiece) => string }) {
  return (
    <div className="pair">
      {items.map((p) => (
        <div className="slot" key={p.id}>
          <span className="ph">{p.previewUrl ? <img src={p.previewUrl} alt="" /> : <p className="lbl">{p.category}</p>}</span>
          <p className="cap">{caption(p)}</p>
        </div>
      ))}
    </div>
  )
}
/** 작은 사진 묶음 (예전 Thumbs와 같은 모양) */
const PieceThumbs = ({ items }: { items: OutfitPiece[] }) => (
  <span className="thumbs">{items.map((p) => <span className="ph" key={p.id}>{p.previewUrl && <img src={p.previewUrl} alt="" />}</span>)}</span>
)
/** 불러오는 중·실패 안내. 실패하면 다시 불러오기 버튼 */
const LoadNote = ({ load, retry }: { load: Load<unknown> | undefined | null; retry: () => void }) =>
  !load || load.state === 'loading' ? <p className="note">불러오는 중이에요</p>
    : load.state === 'error' ? <div className="empty">{load.message}<br /><button className="btn mt8" onClick={retry}>다시 불러오기</button></div>
      : null
/** 옷 이름 (서버가 비워 보내면 종류로 대신) */
const nameOf = (p: OutfitPiece) => p.name ?? p.category
/** 저장 시각(UTC)을 '12월 1일'처럼 한국 날짜로 */
const savedDay = (iso: string) => new Date(iso).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' })

/** 캘린더 화면: 달력 / 저장한 코디 */
export default function Calendar() {
  useApp()
  const today = dkey(TODAY0)
  useEffect(() => { if (followToday()) emit() }, [today])
  const list = saved?.state === 'ok' ? saved.data : null
  return (
    <section className="screen on" id="s-cal">
      <div className="head"><h1>My <i>Calendar</i></h1></div>
      <div className="pad">
        <div className="seg" id="k-seg">
          {([['cal', '달력'], ['saved', '저장한 코디']] as const).map(([v, l]) => (
            <button key={v} className={S.kView === v ? 'on' : ''} onClick={() => setCalendarView(v)}>{l}</button>
          ))}
        </div>
        {S.kView === 'saved' && <>
          {list && <p className="ccount">저장한 코디 {list.length}개</p>}
          <p className="note">달력에서 입은 날을 누르면 그 코디를 저장할 수 있어요</p>
        </>}
        {S.kView === 'saved' ? <SavedList /> : <Month />}
      </div>
    </section>
  )
}

/** 한 달 달력. 입은 날(WORN)은 그날 대표 사진, 앞날의 계획(PLANNED)은 점선 사진.
 *  날을 누르면 아래(Day)에 그날을 보여 주고, 화면을 맨 아래까지 짧게 내려 준다(slideToEnd) */
function Month() {
  const y = calMonth.getFullYear(), m = calMonth.getMonth(), mk = monthKey(calMonth)
  useEffect(() => { loadMonth(mk) }, [mk])
  const first = new Date(y, m, 1), count = new Date(y, m + 1, 0).getDate()
  const move = (d: number) => { calMonth = new Date(y, m + d, 1); emit() }
  const load = months.get(mk)
  // 날짜 → 그날 상태·대표 사진 (기록 없는 날은 없음)
  const byDate = new Map((load?.state === 'ok' ? load.data.days : []).map((d) => [d.date, d]))
  return (
    <div>
      <div className="calhead">
        <button className="arrow" aria-label="이전 달" onClick={() => move(-1)}><Arrow dir={-1} /></button>
        <p>{y}년 {m + 1}월</p>
        <button className="arrow" aria-label="다음 달" onClick={() => move(1)}><Arrow dir={1} /></button>
      </div>
      {load?.state !== 'ok' && <LoadNote load={load} retry={() => loadMonth(mk, true)} />}
      <div className="calgrid">
        {WD.map((w, i) => <span key={w} className={`wd ${i ? '' : 'sun'}`}>{w}</span>)}
        {Array.from({ length: first.getDay() }, (_, i) => <span key={'o' + i} className="cday out" />)}
        {Array.from({ length: count }, (_, i) => {
          const n = i + 1, d = new Date(y, m, n), rec = byDate.get(dkey(d)), worn = rec?.status === 'WORN'
          return (
            <button key={n} className={`cday ${agoOf(d) === 0 ? 'today' : ''} ${dkey(d) === dkey(calSel) ? 'sel' : ''}`}
              aria-label={`${m + 1}월 ${n}일${rec ? worn ? ', 입은 코디 있음' : ', 입을 코디 있음' : ''}`}
              onClick={() => {
                calSel = new Date(y, m, n); emit()
                // 아래의 그날 칸(Day)이 화면 밖이라 스크롤해야만 보인다는 피드백(11/27).
                // emit()으로 새 날짜 내용이 그려진 다음 프레임에, 하단 탭이 보이든 숨었든 늘 화면 맨 아래까지 내려 준다.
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
  const d = calSel, dk = dkey(d), ago = agoOf(d)
  useEffect(() => { loadDay(dk) }, [dk])
  const load = days.get(dk)
  if (load?.state !== 'ok') return <div className="calday"><LoadNote load={load} retry={() => loadDay(dk, true)} /></div>
  const rec = load.data
  return (
    <div className="calday">
      {rec?.status === 'WORN' ? <><p className="k">입은 코디</p><PiecePair items={rec.items} caption={nameOf} />
            {/* 수정하기: 빠진 옷 더하기·안 입은 옷 빼기 창, 삭제하기: 그날 기록을 통째로 지움 */}
            <div className="row2"><button className="btn" disabled={busy} onClick={() => editDay(rec)}>수정하기</button>
              <button className="btn" disabled={busy} onClick={() => askDeleteDay(dk, () => removeDay(dk, '입은 기록을 지웠어요'))}>삭제하기</button></div>
            <button className="btn solid full mt8" disabled={busy} onClick={() => saveDay(dk)}>이 코디 저장하기</button></>
        : rec ? <><p className="k pink">입을 코디</p><PiecePair items={rec.items} caption={nameOf} />
            <div className="row2"><button className="btn" disabled={busy} onClick={() => planSheet(d)}>다른 코디로 바꾸기</button>
              <button className="btn" disabled={busy} onClick={() => removeDay(dk, '계획을 지웠어요')}>삭제하기</button></div></>
        : ago > 0 ? <p className="k">이날 입은 기록이 없어요</p>
        : <><p className="k">아직 입을 코디를 정하지 않았어요</p><button className="btn solid full" disabled={busy} onClick={() => planSheet(d)}>저장한 코디로 계획하기</button></>}
    </div>
  )
}

/** 그날 기록을 지운다 (DELETE). 끝나면 창을 닫고 그 달·그날을 다시 불러온다 */
function removeDay(date: string, msg: string) {
  void send(() => cal.deleteCalendarDay(date), () => { closeAll(); toast(msg); refreshDay(date) })
}
/** 그날 구성을 새 저장 코디로 (POST). 보낼 때마다 새 코디가 생겨서 저장 중에는 버튼을 막는다 */
function saveDay(date: string) {
  void send(() => cal.saveCalendarAsOutfit(date), () => { toast('코디를 저장했어요. 저장한 코디에서 볼 수 있어요'); loadSaved(true) })
}

// 중요한 날을 미리 계획: 저장한 코디를 최근 저장한 순서로 전부 펼쳐 보여 줌. 고르면 그날에 그 코디를 넣는다 (PUT, savedOutfitId)
function planSheet(d: Date) {
  const k = dkey(d)
  loadSaved()
  openSheet(() => {
    const list = saved?.state === 'ok' ? saved.data.filter((o) => o.items.length) : null
    return (
      <>
        <div className="pkhead"><h3>{d.getMonth() + 1}월 {d.getDate()}일에 입을 코디</h3><button className="link" onClick={closeAll}>닫기</button></div>
        {!list ? <LoadNote load={saved} retry={() => loadSaved(true)} /> : <>
          <p>저장한 코디 {list.length}개 중에서 골라요</p>
          {list.length ? (
            <div className="pick pickall">
              {list.map((o) => (
                <button key={o.savedOutfitId} disabled={busy} onClick={() => void send(
                  () => cal.setCalendarDay(k, { savedOutfitId: o.savedOutfitId }),
                  () => { closeAll(); toast(`${d.getMonth() + 1}월 ${d.getDate()}일에 입을 코디로 정했어요`); refreshDay(k) },
                )}>
                  <PieceThumbs items={o.items} />
                  <p>{o.items.map(nameOf).join(' + ')}</p>
                </button>
              ))}
            </div>
          ) : <p className="note" style={{ padding: '8px 0 16px' }}>아직 저장한 코디가 없어요. 달력에서 입은 날을 누르고 "이 코디 저장하기"를 눌러 보세요</p>}
        </>}
      </>
    )
  }, true)
}

/** 저장한 코디 목록: 코디마다 사진, 저장한 날. '이 코디로 입기'는 오늘 날짜에 그 코디를 넣는다 (PUT, savedOutfitId) */
function SavedList() {
  const nav = useNavigate()
  const today = dkey(TODAY0)
  useEffect(() => { loadSaved(); loadDay(today) }, [today])
  if (saved?.state !== 'ok') return <div className="saved"><LoadNote load={saved} retry={() => loadSaved(true)} /></div>
  if (!saved.data.length) return <div className="saved"><div className="empty">아직 저장한 코디가 없어요<br /><button className="btn cta" onClick={() => nav('/')}>코디 맞춰 보기</button></div></div>
  // 오늘 기록과 옷 구성이 같은 코디는 '오늘 코디로 정했어요'로 보여 준다 (오늘 기록을 보고 판단해서 탭을 옮겨도 맞게 보임)
  const t = days.get(today), todayIds = t?.state === 'ok' && t.data ? t.data.items.map((p) => p.id).sort().join() : ''
  return (
    <div className="saved">
      {saved.data.map((o) => {
        const done = todayIds !== '' && o.items.map((p) => p.id).sort().join() === todayIds
        return (
          <div className="so" key={o.savedOutfitId}>
            <div className="meta"><p className="nm">{o.items.map(nameOf).join(' + ')}</p><p className="dt">{savedDay(o.savedAt)}</p></div>
            <PiecePair items={o.items} caption={(p) => p.category} />
            <div className="acts">
              <button className="btn solid" disabled={done || busy} onClick={() => void send(
                () => cal.setCalendarDay(today, { savedOutfitId: o.savedOutfitId }),
                () => { toast('오늘 코디로 정했어요'); refreshDay(today) },
              )}>{done ? '오늘 코디로 정했어요' : '이 코디로 입기'}</button>
              <button className="link" disabled={busy} onClick={() => void send(
                () => cal.deleteSavedOutfit(o.savedOutfitId),
                () => { toast('코디를 삭제했어요'); loadSaved(true) },
              )}>삭제</button>
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** 그날 기록을 지울지 묻는 창. 지우기를 누르면 onYes. 달력의 삭제하기와 수정하기 창의 '이날 안 입었어요'가 같이 쓴다 */
function askDeleteDay(date: string, onYes: () => void) {
  openModal(() => (
    <>
      <h3>{dayLabel(date)} 기록을 지울까요?</h3><p className="sub">이날 기록만 지워지고, 저장한 코디는 그대로 남아요</p>
      <div className="col mt18"><button className="btn solid" disabled={busy} onClick={onYes}>지우기</button><button className="btn" onClick={closeModal}>취소</button></div>
    </>
  ))
}

/** 수정하기 창에서 더할 수 있는 옷: 서버 옷장(추천 제외 포함 전체)을 종류별로. 창을 열 때 한 번 불러온다 */
let closetByCat: Load<[string, ClosetListItem[]][]> | null = null
function loadClosetByCat() {
  closetByCat = { state: 'loading' }; emit()
  // 옷장 목록에는 종류가 없어서 종류마다 따로 불러온다 (api/items.ts의 getItems, 필터 category)
  Promise.all(CATS.map(async (c) => [c, (await getItems({ category: c })).items] as [string, ClosetListItem[]]))
    .then((data) => { closetByCat = { state: 'ok', data } }, (e) => { closetByCat = { state: 'error', message: errorText(e) } })
    .finally(emit)
}

/* 입은 기록 고치기(달력의 수정하기): 안 입은 옷은 빼고, 빠뜨린 옷은 더하고, 그날 통째로 안 입었으면 기록을 지움.
   저장하면 남길 옷 전체를 보낸다 (PUT, closetItemIds. 명세: 일부만 바꿀 때도 전체를 보냄). 다 빼고 저장하면 그날 기록을 지운다 */
function editDay(rec: CalendarDetail) {
  let pieces = [...rec.items]
  const date = rec.date
  const finish = () => pieces.length
    ? void send(() => cal.setCalendarDay(date, { closetItemIds: pieces.map((p) => p.id) }), () => { closeAll(); toast('입은 기록을 고쳤어요'); refreshDay(date) })
    : removeDay(date, '입은 기록을 지웠어요')
  loadClosetByCat()
  openSheet(() => {
    const has = new Set(pieces.map((p) => p.id))
    return (
      <>
        <h3>입은 기록 고치기</h3><p>{dayLabel(date)} 입은 옷이에요. 안 입은 옷은 빼 주세요</p>
        <div className="list" style={{ marginBottom: 14 }}>
          {pieces.length ? pieces.map((p) => (
            <div className="erow" key={p.id}><span className="ph">{p.previewUrl && <img src={p.previewUrl} alt="" />}</span><p>{nameOf(p)}<span>{p.category}</span></p>
              <button className="btn" onClick={() => { pieces = pieces.filter((x) => x.id !== p.id); emit() }}>빼기</button></div>
          )) : <p className="note" style={{ padding: '12px 0' }}>남은 옷이 없어요. 저장하면 이 기록이 지워져요</p>}
        </div>
        <h4>빠뜨린 옷 더하기</h4>
        {closetByCat?.state !== 'ok' ? <LoadNote load={closetByCat} retry={loadClosetByCat} />
          : closetByCat.data.map(([c, items]) => {
            const rest = items.filter((i) => !has.has(i.id))
            return rest.length ? (
              <div key={c}><p className="optcat">{c}</p>
                <div className="opts">{rest.map((i) => <button key={i.id} className="opt" onClick={() => {
                  pieces = [...pieces, { id: i.id, name: i.name, category: c, previewUrl: i.previewUrl }]; emit()
                }}>{i.name ?? c}</button>)}</div></div>
            ) : null
          })}
        <div className="row2">
          <button className="btn" disabled={busy} onClick={() => askDeleteDay(date, () => removeDay(date, '입은 기록을 지웠어요'))}>이날 안 입었어요</button>
          <button className="btn solid" disabled={busy} onClick={finish}>저장</button>
        </div>
      </>
    )
  })
}
