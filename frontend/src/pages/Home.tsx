// 홈: 오늘의 코디를 돌려 맞추고, 아래로 내리면 트렌드 (담당: A)
// - 제목 아래 스타일 칩(추천·미니멀·캐주얼…)으로 원하는 스타일을 고르면 추천 이유 문구가 그 스타일로 바뀐다
// - Figma v4 2-1: 옷 줄을 위에서부터 아우터 → 덧입기 → 상의 → 하의 순서의 카드 줄로 보여 준다. 줄마다 좌우 화살표·밀기로 바꾸고, 사진을 누르면 고르기
// - 하단 탭 바로 위에 [스타일 추천][다음 추천 코디] 줄을 고정해 둔다(11/30 시안). 옷 줄이 몇 개든 위치가 같고 스크롤해도 늘 보인다.
//   [스타일 추천]을 누르면 위로 스타일 목록(추천·미니멀·캐주얼…)이 펼쳐지고, 기본 선택은 '추천'. 제목 아래 STYLE 칩 줄은 이 목록으로 옮겼다
// - 카드 바로 아래에 [이 코디로 입을래요][아바타로 보기] (11/26 화면과 같은 버튼). 겹쳐 입기는 카드 위 작은 글자 버튼
// - [아바타로 보기]를 누르면 같은 화면이 'My Avatar' 보기로 바뀐다 (S.view = 'avatar'). 제목 옆 '닫기'로 돌아옴
import { useEffect, useRef, useState } from 'react'
import { Arrow, ChevUp, SpinIc, StyleIc, TabIcon } from '../components/Icons'
import { Ph, PhPair } from '../components/Ph'
import { COLORS, STYLES, TRENDS } from '../data/seed'
import type { Item, Look } from '../data/types'
import {
  EXTRA, K, NAME, S, TEMP, applyOutfit, beginHomeSpin, byId, comboKey, current, emit, finishHomeSpin, firstFresh, fit, frameHomeSpin, hexOf,
  isExtra, isPast, isSavedLook, isWornToday, enableExtra, restoreHomeSelection, selectItem, setFresh, setHomeView, layersFor, lists, matchText, present, registerModuleReset, rowKey, saveLook, showsOutfit, stepFit, useApp,
  wearComboToday, wearList, wearToday, worn, wornKey, wornNote, iga, eun, euro, type Combo, type RowKey,
} from '../store'
import { askPermission, closeAll, closeModal, openModal, openSheet, showIn, toast } from '../ui'

declare global {
  interface Window { renderAvatar?: (el: HTMLElement, outfit: unknown) => void }
}

/** 카드 줄을 위에서부터 놓는 순서: 겉에 입는 옷이 위 (코트 → 재킷 → 덧입기 → 상의 → 하의) */
const ROW_ORDER: RowKey[] = ['o', 'j', 'm', 't', 'b']
const rowsOf = (c: Combo): [RowKey, string][] => [
  ['t', c.t ? c.t.cat : '상의'],
  ...EXTRA.filter((k) => S.on[k]).map((k): [RowKey, string] => [k, NAME[k]]),
  ...(c.dress ? [] : [['b', '하의'] as [RowKey, string]]),
]

/** 홈에서 고른 스타일 (null = '추천', 스타일 없이 기본 추천).
 *  탭을 옮겨 다녀도 유지되도록 컴포넌트 밖에 둔다 (트렌드의 tSel과 같은 방식).
 *  지금은 프로토타입이라 추천 이유 문구만 바뀌고, 스타일에 맞춘 실제 추천은 백엔드 연동 때 붙인다 */
let pickedStyle: string | null = null

/* ---------- 제목 옆 위치 ('in Seoul') ----------
   누르면 기기 위치(브라우저 geolocation)로 가까운 도시를 찾아 바꾼다. 날씨는 아직 가짜 데이터(store.ts WEATHER)라
   도시를 바꿔도 날씨는 그대로이고, 날씨 API를 붙일 때 이 도시를 넘겨 쓴다.
   - 좌표를 도시 이름으로 바꾸는 외부 API는 쓰지 않는다(API 규칙, 좌표가 밖으로 나가지 않게). 아래 주요 도시 중 가장 가까운 곳으로 정한다.
   - 앱에 들어와 홈이 처음 그려지면 저절로 위치 권한을 확인한다(autoLocate). 앱을 켤 때마다 한 번이고, 탭을 옮겼다 돌아와서는 다시 하지 않는다.
     · 아직 허용하지 않음(prompt): 앱 안내 창 → '허용'을 누르면 브라우저·폰 위치 권한 창. 실제 동의는 브라우저·폰 창에서 받는다
       (앱 안내 창은 이유를 알리는 창일 뿐, ui.tsx askPermission). 앱 안내 창에서 '허용 안 함'을 눌러도 다음에 앱을 켜면 다시 묻는다
     · 막아 둠(denied): 브라우저가 더는 묻지 않으므로, 설정에서 켜는 방법을 알리는 창을 띄운다
     · 이미 허용함(granted): 창 없이 조용히 도시를 맞춘다
     예전에는 '한 번 물어봤다'는 표시(localStorage의 clueless.locAsked)가 있으면 다시 묻지 않아서, 한 번 넘긴 뒤로는 앱에 들어와도 창이 뜨지 않았다.
   - 'in Seoul'을 누르면: 막아 뒀으면 안내 알림, 아니면 위치를 읽는다(허용 전이면 브라우저가 권한 창을 띄움) */
const CITIES: [string, number, number][] = [
  ['Seoul', 37.57, 126.98], ['Incheon', 37.46, 126.71], ['Suwon', 37.26, 127.03], ['Chuncheon', 37.88, 127.73], ['Daejeon', 36.35, 127.38],
  ['Daegu', 35.87, 128.6], ['Ulsan', 35.54, 129.31], ['Busan', 35.18, 129.08], ['Gwangju', 35.16, 126.85], ['Jeonju', 35.82, 127.15], ['Jeju', 33.5, 126.53],
]
const PLACE_KEY = 'clueless.place'
const lsGet = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* 저장소를 못 쓰면 이 탭에서만 기억 */ } }
// 예전 '한 번 물어봤다' 표시. 이제 읽지 않으므로 남아 있으면 지운다 (기기에 쓸모없는 값을 남기지 않게)
try { localStorage.removeItem('clueless.locAsked') } catch { /* 저장소를 못 쓰면 지울 것도 없음 */ }
/** 지금 보여 주는 도시 이름. 저장된 값이 목록에 없으면 Seoul */
let place = CITIES.find(([n]) => n === lsGet(PLACE_KEY))?.[0] ?? 'Seoul'
let locating = false // 위치를 읽는 중(연타 막기)
/** 이번에 앱을 켠 동안 홈에서 저절로 위치를 확인했는지. 탭을 옮겼다 돌아올 때마다 다시 묻지 않게 컴포넌트 밖에 둔다.
 *  새로고침하거나 앱을 다시 켜면 false로 돌아가 다시 확인한다 */
let autoTried = false

/** 브라우저가 알려 주는 위치 권한 상태: granted(이미 허용) / prompt(아직 안 정함) / denied(막아 둠).
 *  지원하지 않는 브라우저(예전 Safari 등)는 prompt로 본다 (안내 창을 띄우고, 이미 허용했으면 브라우저가 묻지 않고 바로 위치를 준다) */
const locPermState = async (): Promise<PermissionState> =>
  (await navigator.permissions?.query({ name: 'geolocation' }).then((r) => r.state).catch(() => 'prompt' as const)) ?? 'prompt'

/** 위치를 읽어 가까운 도시로 바꾼다. quiet면(홈이 저절로 확인할 때) 도시가 바뀌었을 때만 알리고, 실패해도 알리지 않는다 */
function readPlace(quiet: boolean) {
  locating = true
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      locating = false
      const city = nearestCity(pos.coords.latitude, pos.coords.longitude)
      if (!city) { if (!quiet) toast('아직 한국 주요 도시만 지원해요'); return }
      const changed = city !== place
      place = city; lsSet(PLACE_KEY, city); emit()
      if (!quiet || changed) toast(`위치를 바꿨어요 · ${city}`)
    },
    (err) => {
      locating = false
      if (quiet) return
      toast(err.code === err.PERMISSION_DENIED ? '위치 권한을 허용하지 않았어요' : '위치를 찾지 못했어요. 잠시 뒤 다시 눌러 주세요')
    },
    { timeout: 10_000, maximumAge: 10 * 60_000 }, // 10초 안에 못 찾으면 실패, 10분 안에 읽은 위치는 다시 쓴다
  )
}

/** 막아 둔(denied) 사람에게 보여 주는 안내 창. 브라우저가 권한 창을 다시 띄우지 않으므로 직접 켜는 방법을 알린다 */
function openLocationBlocked() {
  openModal(() => (
    <>
      <h3>위치 권한이 꺼져 있어요</h3>
      <p className="sub">오늘 날씨에 맞는 코디를 추천하려면 지금 계신 도시가 필요해요. 브라우저 주소창 왼쪽의 자물쇠나 폰 설정에서 위치를 허용한 뒤 다시 열어 주세요.</p>
      <div className="row2 mt18"><button className="btn solid" onClick={closeModal}>확인</button></div>
    </>
  ))
}

/** 홈이 처음 그려질 때 한 번 부른다 (앱을 켤 때마다). 허용 전이면 권한 창을, 막아 뒀으면 켜는 방법을 띄우고, 허용해 둔 상태면 조용히 도시를 맞춘다 */
async function autoLocate() {
  if (autoTried || locating || !('geolocation' in navigator)) return
  autoTried = true
  const state = await locPermState()
  if (state === 'granted') return readPlace(true)
  if (state === 'denied') return openLocationBlocked()
  askPermission('location', () => readPlace(false),
    '오늘 날씨에 맞는 코디를 추천하려고 지금 계신 도시를 확인해요. 가까운 도시 이름만 쓰고 정확한 위치는 저장하지 않아요.')
}

/** 좌표에서 가장 가까운 주요 도시. 150km 안에 없으면(해외 등) null. 위도 1도 ≈ 111km, 경도 1도 ≈ 89km(위도 37° 기준)로 어림한다 */
function nearestCity(lat: number, lon: number): string | null {
  let best: string | null = null, bestKm = Infinity
  for (const [n, la, lo] of CITIES) {
    const km = Math.hypot((lat - la) * 111, (lon - lo) * 89)
    if (km < bestKm) { best = n; bestKm = km }
  }
  return bestKm <= 150 ? best : null
}

/** 'in Seoul'을 눌렀을 때: 막아 뒀으면 안내하고, 아니면 위치를 읽어 도시를 바꾼다 (허용 전이면 브라우저가 권한 창을 띄운다) */
async function locatePlace() {
  if (locating) return
  if (!('geolocation' in navigator)) return toast('이 기기에서는 위치를 쓸 수 없어요')
  if (await locPermState() === 'denied') return toast('위치 권한이 꺼져 있어요. 기기 설정에서 허용해 주세요')
  readPlace(false)
}

/** 스타일을 골랐을 때 추천 이유 문구. 예: '미니멀 · 무채색과 깔끔한 선으로 맞춰 봤어요' */
const styleReason = (name: string) => {
  const desc = STYLES.find(([n]) => n === name)?.[1] ?? name
  return `${name} · ${desc}${euro(desc)} 맞춰 봤어요`
}

/** 지금 맞춘 코디를 오늘 입은 옷으로 남기고, 같은 코디면 버튼을 '정했어요'로 바꿔 둔다 */
function chooseToday(c: Combo) {
  wearComboToday(wearList(c), comboKey(c)); toast('오늘 코디로 정했어요. 캘린더에 남겨요')
}

export default function Home() {
  useApp()
  const scrRef = useRef<HTMLElement>(null)
  // 돌리는 중에 다른 탭으로 가면 타이머를 멈추고 바로 추천 코디에 맞춰 둔다 (나간 뒤에도 emit()이 계속 불리지 않게)
  useEffect(() => () => finishSpin(), []) // finishSpin은 돌릴 때마다 바뀌므로 나가는 시점의 것을 부름
  // 홈이 처음 그려질 때 위치 권한을 저절로 확인한다 (앱을 켠 동안 한 번만, autoLocate 설명 참고)
  useEffect(() => { void autoLocate() }, [])
  // 스타일 목록(위로 펼쳐지는 창)이 열려 있는지. 열려 있는 동안 Esc로 닫는다. 화면을 나가면 컴포넌트와 함께 사라져 닫힌 채로 돌아온다
  const [styleOpen, setStyleOpen] = useState(false)
  useEffect(() => {
    if (!styleOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setStyleOpen(false) }
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey)
  }, [styleOpen])
  // 선택한 옷은 줄 순서가 아니라 고유 ID로 유지한다.
  const L = lists()
  // same: 지금 줄이 마지막으로 맞춘 추천 코디 그대로인지. 뺀 옷이 든 코디도 맞춘 그대로면 같은 코디로 본다 (store.ts showsOutfit)
  const c = current(), o = S.outfits[S.oi], same = showsOutfit(c), rows = rowsOf(c)
  const ps = wearList(c), m = matchText(ps)
  const tr = same ? TRENDS.find((t) => t.k === o.ref) : TRENDS.find((t) => t.up && ps.some((it) => it.tags.includes(t.k)))
  const rec = ps.filter(isPast), hidden = S.fresh ? S.items.filter(isPast).length : 0
  const layers = EXTRA.filter((k) => c[k]).length, okN = layersFor(TEMP)
  const wx = `지금 ${TEMP}°라 상의 위로 ${okN}겹까지 겹쳐 입기 좋아요${layers > okN ? ` (지금 ${layers}겹)` : ''}`
  const note = [rec.length ? wornNote(rec[0]) : hidden ? `최근 ${S.RECENT}일 안에 입은 옷 ${hidden}벌은 빼고 보여드려요` : '', wx].filter(Boolean).join(' · ')
  const isChosen = S.chosenKey === comboKey(c)
  const next = EXTRA.find((k) => !S.on[k] && L[k].length)
  const isAvatar = S.view === 'avatar'
  // 추천 이유: 돌리는 중 → 안내, 추천 코디 그대로 → (스타일을 골랐으면 스타일 문구, 아니면 추천 이유), 직접 바꿨으면 → 어울림 판단
  const why = S.spinning ? '옷장을 돌려 오늘의 코디를 찾는 중이에요' : same ? (pickedStyle ? styleReason(pickedStyle) : o.reason) : m.t
  const setView = (v: typeof S.view) => { setHomeView(v); scrRef.current?.scrollTo(0, 0) }
  // 룩북과 아바타 보기에서 같이 쓰는 '이 코디로 입을래요' 버튼.
  // 돌아가는 중(S.spinning)에도 막는다. 안 막으면 지나가던 아무 코디나 오늘 입은 기록과 chosenKey에 남고,
  // 돌기가 끝나 줄이 추천 코디로 바뀐 뒤에도 캘린더에는 틀린 코디가 그대로 남는다 (코드 리뷰 11/27 1번)
  const wearBtn = (
    <button className="btn" disabled={isChosen || S.spinning} onClick={() => chooseToday(c)}>{isChosen ? '오늘 코디로 정했어요' : '이 코디로 입을래요'}</button>
  )


  // 카드 줄: 겉옷이 위로 오게 ROW_ORDER 순서로 다시 놓는다. 줄 이름은 rowsOf가 정한 것(상의·원피스·덧입기·아우터·하의)을 쓴다
  const label = Object.fromEntries(rows) as Record<RowKey, string>
  const order = ROW_ORDER.filter((k) => k in label)
  // 돌아가는 중에는 화살표·밀기·빼기를 막는다. 돌기는 시작할 때 잡아 둔 줄 위치·목록으로 멈출 자리를 정하므로,
  // 중간에 줄을 바꾸면 멈춘 자리가 추천 코디가 아닐 수 있다 (코드 리뷰 11/27 1번)
  const piece = (k: RowKey) => (
    <Piece key={k} k={k} label={label[k]} item={c[k]} canStep={L[k].length > 1 && !S.spinning} rolling={S.spinKeys.has(k)}
      off={isExtra(k) ? () => enableExtra(k, false) : undefined} />
  )
  // 추천 이유 칸 아래 줄: 어떤 기준으로 골랐는지 (취향 / 참고한 유행)
  const ref = S.pref.mode === 'taste'
    ? <>내 취향 <b>{S.pref.styles.join('·')}</b>에 맞춰 골랐어요</>
    : tr ? <>참고한 유행 <b>{tr.k}</b> · {tr.why}</> : '참고한 유행 없음 · 오래 안 입은 옷 위주로 골랐어요'

  return (
    <section className="screen on" id="s-home" ref={scrRef}>
      <div id="h-fold" className="pad">
        <div className="hhead">
          <div className={`h1row ${isAvatar ? '' : 'hloc-row'}`}>
            {isAvatar ? <h1>My <i>Avatar</i></h1> : <h1>Today’s <i>Look</i></h1>}
            {/* 아바타 보기에서는 '닫기'로 사진 보기로 돌아간다 */}
            {isAvatar && <button className="link" onClick={() => setView('rows')}>닫기</button>}
            {/* 위치: 작고 누운 얇은 글씨 + 밑줄(밑줄이 있어야 눌러서 바꿀 수 있다는 걸 알아차린다). 누르면 위치 권한을 한 번 묻고 도시를 바꾼다 */}
            {!isAvatar && <button className="hloc" aria-label={`현재 위치 ${place}, 눌러서 내 위치로 바꾸기`} onClick={locatePlace}>in {place}</button>}
            {/* 추천 방식 표시('요즘 유행대로'): 화면에서 잠시 숨김 (11/27). 설정의 추천 방식 줄과 함께 숨겼다
            {!isAvatar && <span className="hmode">{S.pref.mode === 'taste' ? '내 취향대로' : '요즘 유행대로'}</span>} */}
          </div>
          {isAvatar && <p className="avsub">홈에서 고른 코디를 입혀 봤어요. 여기서 바꾸면 홈 코디도 같이 바뀌어요</p>}
        </div>
        {!isAvatar ? (
          <>
          <div className={`lookcard ${S.spinning ? 'spinning' : ''}`}>
            <div className="lc-head">
              <span className="lc-badge">{S.spinning ? '맞추는 중' : same ? `추천 코디 ${S.oi + 1} / ${S.outfits.length}` : '직접 맞춘 코디'}</span>
              {/* 겹쳐 입기: 줄을 하나 더하는 일이라 자주 누르지 않아서 카드 위에 작은 글자 버튼으로 둔다.
                  줄 구성을 바꾸므로 돌아가는 중에는 막는다 (코드 리뷰 11/27 1번) */}
              {next && <button className="link layerlink" disabled={S.spinning} onClick={() => { const first = L[next][0]; if (first) selectItem(next, first.id) }}>+ 겹쳐 입기</button>}
            </div>
            {order.map((k) => piece(k))}
          </div>
          {/* 카드 바로 아래: 11/26 화면과 같은 두 버튼. 맞추기·스타일 버튼은 하단 고정 줄로 옮겼다 */}
          <div className="hdock2">
            <div className="row2">
              {wearBtn}
              <button className="btn avbtn" disabled={S.spinning} onClick={() => setView('avatar')}><TabIcon name="my" />아바타로 보기</button>
            </div>
          </div>
          </>
        ) : (
          <>
            <Avatar c={c} />
            <div className="arows">
              {rows.map(([k, label]) => (
                <div className="arow" key={k}>
                  <p className="k">{label}{isExtra(k) && <button className="link xs" onClick={() => enableExtra(k, false)}>빼기</button>}</p>
                  <button className="n pickname" onClick={() => openPicker(k)}>{c[k] ? c[k]!.name : '없음'} <span>고르기</span></button>
                  <button className="arrow" aria-label={`이전 ${label}`} disabled={L[k].length <= 1} onClick={() => stepFit(k, -1)}><Arrow dir={-1} /></button>
                  <button className="arrow" aria-label={`다음 ${label}`} disabled={L[k].length <= 1} onClick={() => stepFit(k, 1)}><Arrow dir={1} /></button>
                </div>
              ))}
            </div>
            {/* 아바타 보기에서는 입기 버튼 하나만 (디자인 2-3) */}
            <div className="hdock2">{wearBtn}</div>
          </>
        )}
      </div>
      {/* 아바타 보기는 한 화면짜리라 아래 안내와 트렌드는 사진 보기에서만 보여 준다 */}
      {!isAvatar && <>
      <div className="pad hmore">
        {/* 이 코디를 고른 이유: 추천 이유 · 참고한 유행(또는 취향) · 최근 입은 옷·겹쳐 입기 안내를 한 칸에 모은다.
            첫 화면에는 옷 줄과 버튼만 보이게 하려고 카드 아래(아래로 내려야 보이는 자리)에 둔다 (11/27 피드백) */}
        <div className="why">
          <p className="eyebrow">Why this look</p>
          <p className="why-main">{why}</p>
          <p>{ref}</p>
          {note && <p>{note}</p>}
        </div>
        <div className="toggles"><button className="tg" aria-pressed={S.fresh} disabled={S.spinning} onClick={() => setFresh(!S.fresh)}>최근 입은 옷 빼고 추천</button></div>
      </div>
      <Trend />
      {/* 하단 고정 버튼 줄(11/30 시안): .screen(스크롤 칸)의 마지막 자식이라 sticky로 하단 탭 바로 위에 붙는다.
          옷 줄이 3개든 5개든 위치가 같다. 돌아가는 중(S.spinning)에는 버튼을 막는다(코드 리뷰 11/27 1번 이유와 같음).
          [스타일 추천]: 누르면 위로 스타일 목록이 펼쳐진다. 기본 선택은 '추천'(pickedStyle === null).
          스타일을 고르면 목록이 닫히고 추천 이유 문구만 바뀐다(예전 칩과 같은 동작, pickedStyle 설명 참고).
          [다음 추천 코디]: 예전 맞추기 버튼과 같은 동작(추천 코디 그대로면 다음 코디, 직접 바꿨으면 지금 추천 코디로 되돌려 맞춤) */}
      <div className="hdock3">
        {styleOpen && <>
          {/* 목록 밖(위쪽 화면)을 누르면 닫히는 막. 목록과 버튼 줄은 이 막 위에 있다 */}
          <div className="styleup-scrim" onClick={() => setStyleOpen(false)} />
          <div className="styleup" role="listbox" aria-label="스타일 추천">
            <p className="hstyle-k">STYLE · 트렌드 기반 원하는 스타일로 추천받기</p>
            {[[null, '기본 · 오래 안 입은 옷과 유행 기반'], ...STYLES.map(([n, d]) => [n, d] as const)].map(([st, desc], i) => (
              <button key={st ?? '추천'} role="option" aria-selected={pickedStyle === st} className={`su-row ${pickedStyle === st ? 'on' : ''}`} style={{ animationDelay: `${i * 28}ms` }}
                onClick={() => { pickedStyle = st; emit(); setStyleOpen(false) }}><b>{st ?? '추천'}</b><span>{desc}</span></button>
            ))}
          </div>
        </>}
        <button className={`btn stylebtn ${styleOpen ? 'open' : ''}`} id="h-style" aria-haspopup="listbox" aria-expanded={styleOpen} aria-label={`스타일 추천, 지금 ${pickedStyle ?? '추천'}`} disabled={S.spinning} onClick={() => setStyleOpen(!styleOpen)}>
          {/* 버튼 글자는 지금 고른 스타일 이름('추천', '미니멀' …) */}
          <StyleIc /><span>{pickedStyle ?? '추천'}</span><ChevUp />
        </button>
        <button className="btn spinbtn" id="h-spin" disabled={S.spinning} onClick={() => { setStyleOpen(false); spinTo(same ? firstFresh(S.oi + 1) : S.oi) }}>
          <SpinIc /><span>{S.spinning ? '맞추는 중' : same ? '다음 추천 코디' : '추천 코디로 맞추기'}</span>
        </button>
      </div>
      </>}
    </section>
  )
}

/** 카드 한 줄: [이전] 사진 · 줄 이름 · 옷 이름 [다음]. 사진·이름을 누르면 고르기 창, 좌우로 밀거나 화살표로 옷을 바꾼다.
 *  canStep이 false면(옷이 한 벌뿐이거나 코디가 돌아가는 중) 화살표·밀기를 막고, 돌아가는 중에는 '빼기'도 막는다 */
function Piece({ k, label, item, canStep, rolling, off }: { k: RowKey; label: string; item: Item | null; canStep: boolean; rolling: boolean; off?: () => void }) {
  const x0 = useRef<number | null>(null), swiped = useRef(false)
  return (
    <div className={`pc ${rolling ? 'rolling' : ''}`}
      onPointerDown={(e) => { x0.current = e.clientX }}
      onPointerUp={(e) => {
        if (x0.current === null) return
        const dx = e.clientX - x0.current; x0.current = null
        if (Math.abs(dx) < 30 || !canStep) return
        swiped.current = true; setTimeout(() => (swiped.current = false), 50)
        stepFit(k, dx < 0 ? 1 : -1)
      }}
      // 누른 채 세로로 스크롤하는 등 브라우저가 누르기를 취소하면 시작 위치를 지운다.
      // 남겨 두면 다음에 살짝 탭할 때 예전 위치와의 차이로 계산돼 옆 옷으로 넘어간다 (코드 리뷰 22번)
      onPointerCancel={() => { x0.current = null }}
      onClickCapture={(e) => { if (swiped.current) e.stopPropagation() }}>
      <button className="pstep" aria-label={`이전 ${NAME[k]}`} disabled={!canStep} onClick={() => stepFit(k, -1)}><Arrow dir={-1} /></button>
      <button className="ph" aria-label={`${NAME[k]} 고르기`} onClick={() => openPicker(k)}>
        {item?.img && <SpinImg src={item.img} rolling={rolling} />}
        {!item?.img && <span className="lbl">{item ? item.name : '옷이 없어요'}</span>}
      </button>
      <div className="cap">
        <span>{label}{off && <button disabled={S.spinning} onClick={off}>빼기</button>}</span>
        <button className="pc-name" onClick={() => openPicker(k)}>{item ? item.name : '옷이 없어요'}</button>
      </div>
      <button className="pstep" aria-label={`다음 ${NAME[k]}`} disabled={!canStep} onClick={() => stepFit(k, 1)}><Arrow dir={1} /></button>
    </div>
  )
}

/** 돌아가는 줄의 사진은 바뀔 때마다 옆에서 밀려 들어오게 */
function SpinImg({ src, rolling }: { src: string; rolling: boolean }) {
  const ref = useRef<HTMLImageElement>(null), prev = useRef(src)
  useEffect(() => {
    if (prev.current !== src && rolling && ref.current?.animate)
      ref.current.animate([{ transform: 'translateX(38%)', opacity: 0.35 }, { transform: 'none', opacity: 1 }], { duration: 110, easing: 'linear' })
    prev.current = src
  }, [src, rolling])
  return <img ref={ref} src={src} alt="" />
}

/** 아바타: 그리는 일은 public/avatar.js의 window.renderAvatar가 맡음. 줄이 멈출 때만 갈아입힘 */
function Avatar({ c }: { c: Combo }) {
  const ref = useRef<HTMLDivElement>(null)
  const key = S.spinning ? `spin-${S.spinKeys.size}` : comboKey(c)
  useEffect(() => {
    const el = ref.current; if (!el) return
    const f = (it: Item | null) => it ? { id: it.id, name: it.name, category: it.cat, color: it.color, colorHex: hexOf(it), image: it.img || null } : null
    const data = { top: f(c.t), layer: f(c.m), jacket: f(c.j), coat: f(c.o), bottom: f(c.b), isDress: c.dress }
    if (typeof window.renderAvatar === 'function') {
      // 오류 메시지는 HTML로 넣지 않고 글자(textContent)로만 넣는다. 메시지에 데이터가 섞여 있어도 태그로 해석되지 않게 (코드 리뷰 20번)
      try { window.renderAvatar(el, data) } catch (e) {
        const p = document.createElement('p'); p.className = 'avph'; p.textContent = `avatar.js 오류: ${e instanceof Error ? e.message : String(e)}`; el.replaceChildren(p)
      }
    } else el.innerHTML = '<p class="avph">아바타 자리 (avatar.js의 renderAvatar가 아직 없어요)</p>'
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="astage" ref={ref} />
}

/** 돌리기 타이머 id. 화면을 나갈 때 멈추려고 둔다 (돌고 있지 않으면 0) */
let spinTimer = 0
/** 돌리기를 바로 끝낸다: 타이머를 멈추고 줄을 멈출 자리(추천 코디)에 둔다. 돌고 있지 않으면 아무것도 안 함 */
let finishSpin = () => {}

/* 추천 코디로 맞추기: 줄마다 옷이 빠르게 돌다가 위에서부터 차례로 추천 코디에 멈춤 */
function spinTo(i: number) {
  if (S.spinning) return
  const start = { ...S.pick }, onStart = { ...S.on }
  applyOutfit(i)
  const target = { ...S.pick }, onTarget = { ...S.on }
  restoreHomeSelection(start, onStart)
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return finishHomeSpin(target, onTarget)
  // 도는 동안에는 줄 구성(겹 수)을 그대로 두고, 멈춘 뒤 한 번만 바꿈
  const L = lists()
  const stop: Record<RowKey, number> = { t: 6, m: 7, j: 8, o: 9, b: 10 } // 줄마다 멈추는 차례 (전체 약 1초)
  beginHomeSpin(onStart)
  // 화면을 나갈 때 Home의 useEffect 정리에서 불림. 다시 그리기는 하지 않는다 (홈이 이미 사라지는 중이고, 돌아오면 이 상태로 그려짐)
  finishSpin = () => {
    clearTimeout(spinTimer); spinTimer = 0
    finishHomeSpin(target, onTarget)
    finishSpin = () => {}
  }
  const spinIndex = Object.fromEntries(K.map((k) => [k, Math.max(0, L[k].findIndex((it) => it.id === start[k]))])) as Record<RowKey, number>
  let tick = 0
  const run = () => {
    tick++
    let done = true
    const frame = { ...S.pick }, active: RowKey[] = []
    for (const k of K) {
      const n = L[k].length; if (!n) continue
      if (tick < stop[k] && n > 1) {
        done = false; active.push(k)
        spinIndex[k] = (spinIndex[k] + 1) % n
        // 도는 동안 줄 수가 바뀌지 않게 원피스는 건너뛴다. 원피스가 연달아 있어도 모두 건너뛰고,
        // 전부 원피스여도 끝없이 돌지 않게 한 바퀴(n칸)까지만 본다 (코드 리뷰 22번)
        if (k === 't') for (let s = 0; s < n && L.t[spinIndex.t].cat === '원피스'; s++) spinIndex.t = (spinIndex.t + 1) % n
        frame[k] = L[k][spinIndex[k]]?.id ?? null
      } else frame[k] = target[k]
    }
    if (done) { finishHomeSpin(target, onTarget); spinTimer = 0; finishSpin = () => {}; return }
    frameHomeSpin(frame, active)
    spinTimer = window.setTimeout(run, 45 + tick * 8)
  }
  run()
}

/* 옷장 판에서 바로 고르기 */
let pkColor: string | null = null, pkSort: 'fit' | 'old' = 'fit'
function openPicker(k: RowKey) {
  if (S.spinning) return
  pkColor = null
  openSheet(() => <Picker k={k} />)
}
function Picker({ k }: { k: RowKey }) {
  const L = lists(), c = current(), label = k === 't' ? '상의·원피스' : NAME[k]
  const colors = [...new Set(L[k].map((i) => i.color))]
  let list = L[k].filter((i) => !pkColor || i.color === pkColor).map((it) => ({ it, f: fit(it, k, c) }))
  list = pkSort === 'fit' ? list.sort((a, b) => b.f.sc - a.f.sc) : list.sort((a, b) => wornKey(b.it) - wornKey(a.it))
  const re = () => emit()
  return (
    <>
      <div className="pkhead"><h3>{label} 고르기</h3><button className="link" onClick={closeAll}>닫기</button></div>
      <p>{L[k].length}벌 중에서 골라요{S.fresh && S.items.some((i) => rowKey(i) === k && isPast(i)) ? ` · 최근 ${S.RECENT}일 안에 입은 옷은 빠져 있어요` : ''}</p>
      <div className="scroller pkc">
        <button className={`pill ${pkColor ? '' : 'on'}`} onClick={() => { pkColor = null; re() }}>모든 색</button>
        {colors.map((cl) => <button key={cl} className={`pill ${pkColor === cl ? 'on' : ''}`} onClick={() => { pkColor = cl; re() }}><i style={{ background: COLORS[cl] || '#ccc' }} />{cl}</button>)}
      </div>
      <div className="sorts">
        <button className={pkSort === 'fit' ? 'on' : ''} onClick={() => { pkSort = 'fit'; re() }}>잘 어울리는 순</button><span />
        <button className={pkSort === 'old' ? 'on' : ''} onClick={() => { pkSort = 'old'; re() }}>오래 안 입은 순</button>
      </div>
      {isExtra(k) && <button className="btn full" style={{ margin: '10px 0 0' }} onClick={() => { closeAll(); enableExtra(k, false) }}>{label} 빼기</button>}
      <div className="grid3 pkg">
        {list.length ? list.map(({ it, f }) => (
          <button key={it.id} className={`pki ${c[k]?.id === it.id ? 'on' : ''}`} onClick={() => {
            selectItem(k, it.id)
            closeAll()
          }}>
            <Ph item={it} as="span" />
            <span className="n">{it.name}</span><span className={`w ${f.sc >= 2 ? 'pink' : ''}`}>{f.why || worn(it)}</span>
          </button>
        )) : <p className="note">이 색의 옷이 없어요</p>}
      </div>
    </>
  )
}

/* ---------- 홈 아래 트렌드 ---------- */
let tSel = 0, tUp = true, tResult = false
registerModuleReset(() => {
  if (spinTimer) clearTimeout(spinTimer)
  spinTimer = 0; finishSpin = () => {}
  pickedStyle = null; pkColor = null; pkSort = 'fit'; tSel = 0; tUp = true; tResult = false
})

/** 트렌드 코디("이 ○○로 코디 받기")에 함께 붙일 옷 하나를 고른다.
 *  입력: prefer = 원래 짝지어 둔 옷 id, cat = 필요한 종류(상의·하의·아우터)
 *  결과: 붙일 옷 id. 고를 옷이 없으면 null(그 칸은 비운 채로 코디를 만든다)
 *  - 짝지어 둔 옷이 옷장에 그대로 있으면 그 옷을 쓴다. 기본 옷장에서는 화면이 전과 같게 보이도록
 *  - 그 옷이 지워졌거나 추천에서 뺀 옷(ex)이면, 지금 옷장에 남은 같은 종류의 옷으로 바꾼다.
 *    전에는 id를 고정으로 적어서, 지운 옷이 코디에 들어가 저장되고 캘린더에서 byId(id)!가 터질 수 있었다
 *  - 최근 입은 옷은 되도록 피하고, 그런 옷밖에 없으면 그거라도 쓴다.
 *    오늘 입은 옷은 최근 입은 옷으로 치지 않는다(isPast). isRecent(오늘 포함)를 쓰면 트렌드 코디를 입자마자
 *    방금 입은 옷이 '최근 입은 옷'이 되어 코디가 다른 옷으로 바뀌었다. 홈 추천 줄(pool)과 같은 기준이다 */
function pairFor(prefer: number, cat: Item['cat']) {
  const usable = (i?: Item | null): i is Item => !!i && !i.ex && i.cat === cat
  const p = byId(prefer)
  if (usable(p)) return p.id
  const pool = S.items.filter(usable)
  return (pool.find((i) => !isPast(i)) || pool[0])?.id ?? null
}
function Trend() {
  useApp()
  const resultRef = useRef<HTMLDivElement>(null)
  const t = TRENDS[tSel], mine = S.items.filter((i) => i.tags.includes(t.k))
  const short = t.k.split(' ').pop() ?? t.k // 마지막 낱말 (예: 와이드 데님 → 데님)
  const title = mine.length ? (mine.length > 1 ? `내 옷장에 ${t.k}${iga(t.k)} ${mine.length}벌이나 있어요` : `내 옷장에 ${t.k}${iga(t.k)} 1벌 있어요`) : `내 옷장에 아직 ${t.k}${eun(t.k)} 없어요`
  const it = mine.find((x) => !isPast(x)) || mine[0] // 오늘 입은 옷은 빼지 않음 (위 pairFor 설명과 같은 이유)
  // 고른 옷의 종류에 따라 나머지 칸을 채운다. 숫자는 원래 짝지어 둔 옷(6 인디고 와이드 데님, 10 카멜 롱 코트,
  // 1 아이보리 오버핏 니트, 3 블랙 오버핏 니트, 7 블랙 플리츠 스커트, 15 화이트 하이넥 셔링 티, 16 차콜 와이드 슬랙스)이고,
  // 없으면 pairFor가 남은 옷으로 바꾼다. 15·16은 홈 추천 코디(seed.ts)의 뷔스티에 조합과 같은 짝이다
  const look: Look | null = !it ? null
    : it.cat === '상의' ? { top: it.id, bottom: pairFor(6, '하의'), outer: pairFor(10, '아우터') }
    : it.cat === '하의' ? { top: pairFor(1, '상의'), bottom: it.id, outer: pairFor(10, '아우터') }
    : it.cat === '아우터' ? { top: pairFor(3, '상의'), bottom: pairFor(7, '하의'), outer: it.id }
    // 덧입기(뷔스티에·조끼 등)는 상의 위에 겹쳐 입는 옷이라 덧입기 칸(mid)에 두고, 속에 입을 상의와 하의를 채운다.
    // 전에는 원피스와 같은 분기로 가서 상의 칸에 들어가고 하의가 비어, 입기·저장하면 덧입기가 상의로 남았다 (코드 리뷰 11/27 2번)
    : it.cat === '덧입기' ? { top: pairFor(15, '상의'), mid: it.id, bottom: pairFor(16, '하의'), outer: pairFor(10, '아우터') }
    : { top: it.id, bottom: null, outer: pairFor(10, '아우터') } // 원피스는 위아래가 한 벌이라 상의 칸에 두고 하의는 비움
  // 썸네일·입기에 쓰는 옷 목록. 입는 순서(상의 → 덧입기 → 아우터 → 하의)로 둔다. mid를 빼면 덧입기가 화면에 안 보인다
  const ps = look ? ([byId(look.top), byId(look.mid), byId(look.outer), byId(look.bottom)].filter(present)) : []
  const mm = matchText(ps)
  const pick = (i: number) => { tSel = i; tResult = false; emit() }
  // 트렌드 코디를 이미 보여 준 상태인지. 코디 받기를 막 눌렀을 때(false → true)만 그 위치로 스크롤하려고 둔다.
  // tResult는 탭을 옮겨도 남는 모듈 변수라, 처음 값을 false로 두면 홈에 돌아올 때마다 '막 열린 것'으로 보고
  // 트렌드 코디 위치로 스크롤해 버렸다. 그래서 돌아왔을 때 이미 열려 있던 결과는 '보여 준 것'으로 시작한다
  const shown = useRef(tResult)
  // 결과를 열고 닫을 때만 실행한다. 의존성이 없으면 홈이 다시 그려질 때마다(돌리는 중 약 45ms마다) 불렸다 (코드 리뷰 22번)
  useEffect(() => { if (tResult && !shown.current) showIn(resultRef.current); shown.current = tResult }, [tResult]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div className="tdiv" id="h-trend"><p className="eyebrow">이번 달 유행</p><h2>Trend <i>Forecast</i></h2><p className="lead">한 달 동안 인기가 오를 옷과 내릴 옷이에요</p></div>
      <div className="pad">
        <div className="seg" id="t-seg">
          {[true, false].map((up) => (
            <button key={String(up)} className={tUp === up ? 'on' : ''} onClick={() => { tUp = up; pick(TRENDS.findIndex((x) => x.up === up)) }}>{up ? '상승 랭킹' : '하락 랭킹'}</button>
          ))}
        </div>
        <div className="list mt16">
          {TRENDS.map((x, i) => [x, i] as const).filter(([x]) => x.up === tUp).map(([x, i], rank) => (
            <button key={x.k} className={`li trow ${i === tSel ? 'sel' : ''}`} onClick={() => pick(i)}>
              <p className="num">0{rank + 1}</p><p className="name">{x.k}</p><p className={x.up ? 'up' : 'down'}>{x.up ? '상승' : '하락'}</p>
            </button>
          ))}
        </div>
        <p className="note">Google 트렌드 검색 관심도로 예측했어요</p>
        <div style={{ marginTop: 22 }}>
          <p style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>{title}</p>
          <div className="grid3" style={{ marginTop: 12 }}>
            {mine.length ? mine.slice(0, 3).map((x) => <div key={x.id}><Ph item={x} label={x.name} style={{ height: 104 }} /><p className="cap">{x.name}</p></div>)
              : <div className="empty span-all" style={{ padding: '20px 0' }}>{t.up ? '비슷한 옷으로 코디를 찾아볼게요' : '지금은 다른 옷에 집중해도 좋아요'}</div>}
          </div>
          {mine.length > 0 && t.up && !tResult && <button className="btn solid full mt16" onClick={() => { tResult = true; emit() }}>이 {short}{euro(short)} 코디 받기</button>}
          {tResult && look && (
            <div className="so mt16" ref={resultRef}>
              <div className="meta"><p className="nm">{t.k}{euro(t.k)} 맞춘 코디</p><button className="link" style={{ minHeight: 32 }} onClick={() => { tResult = false; emit() }}>닫기</button></div>
              <PhPair items={ps} caption={(p) => p.cat} />
              <p style={{ margin: 0, fontSize: 13 }}>{ps.map((p) => p.name).join(' + ')}</p>
              <div className="match mt8"><span className={`dot ${mm.hit ? '' : 'grey'}`} /><p>{mm.t}</p></div>
              <TrendActs ps={ps} look={look} />
            </div>
          )}
        </div>
      </div>
    </>
  )
}
/** 트렌드 코디 아래 버튼: 오늘 입기, 저장하기. look은 칸이 비어 있을 수 있어서(고를 옷이 없을 때) Look 타입으로 받는다 */
function TrendActs({ ps, look }: { ps: Item[]; look: Look }) {
  // 화면 안 상태로 두면 탭을 옮길 때 풀려서, 오늘 입은 기록·저장한 코디를 보고 그때그때 판단한다
  const wornNow = isWornToday(ps), savedNow = isSavedLook(look)
  return (
    <div className="acts">
      <button className="btn solid" disabled={wornNow} onClick={() => { wearToday(ps); toast('오늘 코디로 정했어요'); emit() }}>{wornNow ? '오늘 코디로 정했어요' : '이 코디로 입을래요'}</button>
      <button className="btn" disabled={savedNow} onClick={() => {
        if (saveLook(look)) return toast('이미 저장한 코디예요')
        toast('저장했어요. 캘린더의 저장한 코디에서 볼 수 있어요'); emit()
      }}>{savedNow ? '저장했어요' : '저장하기'}</button>
    </div>
  )
}

