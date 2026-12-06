// 홈: 오늘의 코디를 돌려 맞추고, 아래에서 패션 클릭 추이 랭킹을 확인한다 (담당: A)
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Arrow, SpinIc } from '../components/Icons'
import { Ph } from '../components/Ph'
import { COLORS, TRENDS } from '../data/seed'
import type { Item } from '../data/types'
import {
  EXTRA, K, NAME, S, TEMP, applyOutfit, byId, comboKey, comboToLook, current, clampPos, emit, firstFresh, fit, hexOf,
  isPast, isRecent, keepSel, layersFor, lists, matchText, outfitKey, rowKey, saveLook, stepFit, useApp,
  wearList, wearToday, worn, wornKey, wornNote, iga, eun, type Combo, type ExtraKey, type RowKey,
} from '../store'
import { closeAll, openModal, openSheet, showIn, toast } from '../ui'

declare global {
  interface Window { renderAvatar?: (el: HTMLElement, outfit: unknown) => void }
}

const rowsOf = (c: Combo): [RowKey, string][] => [
  ['t', c.t ? c.t.cat : '상의'],
  ...EXTRA.filter((k) => S.on[k]).map((k): [RowKey, string] => [k, NAME[k]]),
  ...(c.dress ? [] : [['b', '하의'] as [RowKey, string]]),
]

export default function Home() {
  useApp()
  const nav = useNavigate()
  const scrRef = useRef<HTMLElement>(null)
  const foldRef = useRef<HTMLDivElement>(null)
  clampPos()
  const L = lists()
  const c = current(), o = S.outfits[S.oi], same = comboKey(c) === outfitKey(o), rows = rowsOf(c)
  const ps = wearList(c), m = matchText(ps)
  const tr = same ? TRENDS.find((t) => t.k === o.ref) : TRENDS.find((t) => t.up && ps.some((it) => it.tags.includes(t.k)))
  const rec = ps.filter(isPast), hidden = S.fresh ? S.items.filter(isPast).length : 0
  const layers = EXTRA.filter((k) => c[k]).length, okN = layersFor(TEMP)
  const wx = `오늘 ${TEMP}°라 상의 위로 ${okN}겹까지 겹쳐 입기 좋아요${layers > okN ? ` (지금 ${layers}겹)` : ''}`
  const note = [rec.length ? wornNote(rec[0]) : hidden ? `최근 ${S.RECENT}일 안에 입은 옷 ${hidden}벌은 빼고 보여드려요` : '', wx].filter(Boolean).join(' · ')
  const isChosen = S.chosenKey === comboKey(c)
  const next = EXTRA.find((k) => !S.on[k] && L[k].length)

  /* 첫 화면 한 장(아래 탭을 뺀 높이)에 코디 사진과 버튼이 모두 들어오게 */
  useLayoutEffect(() => {
    const fit = () => {
      const scr = scrRef.current, fold = foldRef.current; if (!scr || !fold) return
      const navh = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--navh')) || 66
      fold.style.height = Math.max(520, scr.clientHeight - navh) + 'px'
    }
    fit()
    window.addEventListener('resize', fit)
    window.visualViewport?.addEventListener('resize', fit)
    return () => { window.removeEventListener('resize', fit); window.visualViewport?.removeEventListener('resize', fit) }
  })

  // 화보 배치: 가장 바깥 아우터를 왼쪽에 크게, 나머지는 오른쪽에 위에서부터 (아우터가 없으면 상의가 크게)
  const order = rows.map(([k]) => k)
  const bigK: RowKey = order.includes('o') ? 'o' : order.includes('j') ? 'j' : 't'
  const rest = order.filter((k) => k !== bigK)
  const piece = (k: RowKey, big = false) => (
    <Piece key={k} k={k} item={c[k]} big={big} canStep={L[k].length > 1} rolling={S.spinKeys.has(k)}
      off={(EXTRA as RowKey[]).includes(k) ? () => keepSel(() => { S.on[k as ExtraKey] = false }) : undefined} />
  )

  return (
    <section className="screen on" id="s-home" ref={scrRef}>
      <div id="h-fold" ref={foldRef} className="pad">
        <div className="hhead">
          <div className="h1row" style={{ alignItems: 'flex-end' }}>
            <h1>Today’s <i>Look</i></h1>
            <span className="hcount2">{S.spinning ? '맞추는 중' : same ? <><b>{String(S.oi + 1).padStart(2, '0')}</b> / {String(S.outfits.length).padStart(2, '0')}</> : null}</span>
          </div>
          <div className="seg" id="h-view">
            {(['rows', 'avatar'] as const).map((v) => (
              <button key={v} className={S.view === v ? 'on' : ''} onClick={() => { S.view = v; emit() }}>{v === 'rows' ? '룩북' : '아바타'}</button>
            ))}
          </div>
        </div>
        {S.view === 'rows' ? (
          <div className={`look ${rest.length ? '' : 'one'} ${S.spinning ? 'spinning' : ''}`} style={{ gridTemplateRows: `repeat(${Math.max(1, rest.length)}, minmax(0, 1fr))` }}>
            {piece(bigK, true)}
            {rest.map((k) => piece(k))}
          </div>
        ) : (
          <>
            <Avatar c={c} />
            <div className="arows">
              {rows.map(([k, label]) => (
                <div className="arow" key={k}>
                  <p className="k">{label}{(EXTRA as RowKey[]).includes(k) && <button className="link xs" onClick={() => keepSel(() => { S.on[k as ExtraKey] = false })}>빼기</button>}</p>
                  <button className="n pickname" onClick={() => openPicker(k)}>{c[k] ? c[k]!.name : '없음'} <span>고르기</span></button>
                  <button className="arrow" aria-label={`이전 ${label}`} disabled={L[k].length <= 1} onClick={() => stepFit(k, -1)}><Arrow dir={-1} /></button>
                  <button className="arrow" aria-label={`다음 ${label}`} disabled={L[k].length <= 1} onClick={() => stepFit(k, 1)}><Arrow dir={1} /></button>
                </div>
              ))}
            </div>
          </>
        )}
        <div className="why">
          <p>{S.spinning ? '옷장을 돌려 오늘의 코디를 찾는 중이에요' : same ? o.reason : m.t}</p>
          {next && <button className="link" onClick={() => keepSel(() => { S.on[next] = true; S.pos[next] = 0 })}>+ 겹쳐 입기</button>}
        </div>
        <div className="hdock2">
          <button className="btn full spinbtn" id="h-spin" disabled={S.spinning} onClick={() => spinTo(same ? firstFresh(S.oi + 1) : S.oi)}>
            <SpinIc /><span>{S.spinning ? '맞추는 중' : same ? '다음 추천 코디' : '추천 코디로 맞추기'}</span>
          </button>
          <div className="row2">
            <button className="btn" disabled={isChosen} onClick={() => {
              wearToday(ps); S.chosenKey = comboKey(c); toast('오늘 코디로 정했어요. 캘린더에 남겨요'); emit()
            }}>{isChosen ? '오늘 코디로 정했어요' : '이 코디로 입을래요'}</button>
            <button className="btn" onClick={() => saveModal(c, () => { S.kView = 'saved'; nav('/calendar') })}>저장</button>
          </div>
        </div>
      </div>
      <div className="pad hmore">
        <div className="match hm" style={{ marginTop: 0 }}>
          <span className={`dot ${m.hit || S.spinning ? '' : 'grey'}`} />
          <p>{same ? `${o.reason} · ${m.t}` : m.t}</p>
        </div>
        <div className="ref">
          {S.pref.mode === 'taste'
            ? <>내 취향 <b>{S.pref.styles.join('·')}</b>에 맞춰 골랐어요</>
            : tr ? <>예시 코디 키워드 <b>{tr.k}</b></> : '오래 안 입은 옷 위주로 골랐어요'}
        </div>
        <p className="note">{note}</p>
        <div className="toggles"><button className="tg" aria-pressed={S.fresh} onClick={() => keepSel(() => { S.fresh = !S.fresh })}>최근 입은 옷 빼고 추천</button></div>
      </div>
      <Trend />
    </section>
  )
}

const CAP: Record<RowKey, string> = { t: 'Top', m: 'Layer', j: 'Outer', o: 'Outer', b: 'Bottom' }

/** 화보 한 칸: 누르면 고르기, 좌우로 밀거나 화살표로 바꾸기, 아래에 종류와 이름 */
function Piece({ k, item, big, canStep, rolling, off }: { k: RowKey; item: Item | null; big: boolean; canStep: boolean; rolling: boolean; off?: () => void }) {
  const x0 = useRef<number | null>(null), swiped = useRef(false)
  const cap = item?.cat === '원피스' ? 'Dress' : CAP[k]
  return (
    <div className={`pc ${big ? 'big' : ''} ${rolling ? 'rolling' : ''}`}
      onPointerDown={(e) => { x0.current = e.clientX }}
      onPointerUp={(e) => {
        if (x0.current === null) return
        const dx = e.clientX - x0.current; x0.current = null
        if (Math.abs(dx) < 30) return
        swiped.current = true; setTimeout(() => (swiped.current = false), 50)
        stepFit(k, dx < 0 ? 1 : -1)
      }}
      onClickCapture={(e) => { if (swiped.current) e.stopPropagation() }}>
      <button className="ph" aria-label={`${NAME[k]} 고르기`} onClick={() => openPicker(k)}>
        {item?.img && <SpinImg src={item.img} rolling={rolling} />}
        {!item?.img && <p className="lbl">{item ? item.name : '옷이 없어요'}</p>}
      </button>
      <div className="pnav">
        <button aria-label={`이전 ${NAME[k]}`} disabled={!canStep} onClick={() => stepFit(k, -1)}><Arrow dir={-1} /></button>
        <button aria-label={`다음 ${NAME[k]}`} disabled={!canStep} onClick={() => stepFit(k, 1)}><Arrow dir={1} /></button>
      </div>
      <div className="cap"><span>{cap}{off && <button onClick={off}>빼기</button>}</span><p>{item ? item.name : ''}</p></div>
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
    const f = (it: Item | null) => it ? { id: it.id, name: it.name, category: it.cat, color: it.color, colorHex: hexOf(it), pattern: it.pattern, image: it.img || null } : null
    const data = { top: f(c.t), layer: f(c.m), jacket: f(c.j), coat: f(c.o), bottom: f(c.b), isDress: c.dress }
    if (typeof window.renderAvatar === 'function') {
      try { window.renderAvatar(el, data) } catch (e) { el.innerHTML = `<p class="avph">avatar.js 오류: ${(e as Error).message}</p>` }
    } else el.innerHTML = '<p class="avph">아바타 자리 (avatar.js의 renderAvatar가 아직 없어요)</p>'
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="astage" ref={ref} />
}

/* 추천 코디로 맞추기: 줄마다 옷이 빠르게 돌다가 위에서부터 차례로 추천 코디에 멈춤 */
function spinTo(i: number) {
  if (S.spinning) return
  const start = { ...S.pos }, onStart = { ...S.on }
  applyOutfit(i)
  const target = { ...S.pos }, onTarget = { ...S.on }
  Object.assign(S.pos, start)
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { Object.assign(S.pos, target); return emit() }
  Object.assign(S.on, onStart) // 도는 동안에는 줄 구성(겹 수)을 그대로 두고, 멈춘 뒤 한 번만 바꿈
  const L = lists()
  const stop: Record<RowKey, number> = { t: 6, m: 7, j: 8, o: 9, b: 10 } // 줄마다 멈추는 차례 (전체 약 1초)
  S.spinning = true
  let tick = 0
  const run = () => {
    tick++
    let done = true
    for (const k of K) {
      const n = L[k].length; if (!n) continue
      if (tick < stop[k] && n > 1) {
        done = false; S.spinKeys.add(k)
        S.pos[k] = (S.pos[k] + 1) % n
        if (k === 't' && L.t[S.pos.t].cat === '원피스') S.pos.t = (S.pos.t + 1) % n // 도는 동안 줄 수가 바뀌지 않게
      } else { S.pos[k] = target[k]; S.spinKeys.delete(k) }
    }
    if (done) { Object.assign(S.on, onTarget); S.spinning = false; S.spinKeys.clear(); emit(); return }
    emit()
    setTimeout(run, 45 + tick * 8)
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
      {(EXTRA as RowKey[]).includes(k) && <button className="btn full" style={{ margin: '10px 0 0' }} onClick={() => { closeAll(); keepSel(() => { S.on[k as ExtraKey] = false }) }}>{label} 빼기</button>}
      <div className="grid3 pkg">
        {list.length ? list.map(({ it, f }) => (
          <button key={it.id} className={`pki ${c[k]?.id === it.id ? 'on' : ''}`} onClick={() => {
            S.pos[k] = lists()[k].findIndex((x) => x.id === it.id)
            if ((EXTRA as RowKey[]).includes(k)) S.on[k as ExtraKey] = true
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

/** 저장: 같은 코디가 이미 있으면 알려 줌 */
function saveModal(c: Combo, goSaved: () => void) {
  if (!c.t || (!c.b && !c.dress)) return toast('상의와 하의를 하나씩 골라 주세요')
  const dup = saveLook(comboToLook(c))
  const ps = wearList(c)
  openModal(() => (
    <>
      <h3>{dup ? '이미 저장한 코디예요' : '코디를 저장했어요'}</h3>
      <p className="sub">{ps.map((p) => p.name).join(' + ')}</p>
      <div className="pair">{ps.map((p) => <div className="slot" key={p.id}><Ph item={p} label={p.cat} /><p className="cap">{p.cat}</p></div>)}</div>
      <div className="col"><button className="btn solid" onClick={goSaved}>저장한 코디 보러가기</button><button className="btn" onClick={closeAll}>계속 맞춰보기</button></div>
    </>
  ))
  emit()
}

/* ---------- 홈 아래 트렌드 ---------- */
type TrendEntry = { keyword: string; changePercent: number }
const trendMessages = {
  LOADING: '랭킹을 불러오고 있어요',
  ERROR: '랭킹을 불러오지 못했어요',
  DISABLED: '아직 제공하지 않는 기능이에요',
  PREPARING: '랭킹을 준비하고 있어요',
  READY: '',
  STALE: '갱신이 지연되어 이전 기준의 랭킹을 보여드려요',
  EXPIRED: '이전 데이터가 만료되어 랭킹을 표시할 수 없어요',
} as const

const trendCategories = { men: '남성의류', women: '여성의류' } as const
type TrendCategory = keyof typeof trendCategories
type TrendData = {
  status: Exclude<keyof typeof trendMessages, 'LOADING' | 'ERROR'>
  asOf: string | null
  expiresAt: string | null
} & Record<TrendCategory, { rising: TrendEntry[]; asOf?: string | null }>

// 실제 클릭 추이 랭킹만 표시한다. 위의 프로토타입 코디는 이 API와 별개다.
function Trend() {
  const [data, setData] = useState<TrendData | null>(null)
  const [failed, setFailed] = useState(false)
  const retry = useRef<() => void>(null)
  const [category, setCategory] = useState<TrendCategory>('men')
  const [keyword, setKeyword] = useState<string | null>(null)
  useEffect(() => {
    let pending: AbortController | undefined
    let requestTimeout = 0, expiryTimeout = 0
    let expiry: { snapshot: number; wall: number; monotonic: number } | undefined
    const remaining = () => expiry ? Math.min(expiry.wall - Date.now(), expiry.monotonic - performance.now()) : 0
    const expired = (current: TrendData): TrendData => ({ ...current, status: 'EXPIRED', men: { ...current.men, rising: [] }, women: { ...current.women, rising: [] } })
    const expire = () => {
      if (expiry) expiry.monotonic = 0
      setData((current) => current?.status === 'READY' || current?.status === 'STALE' ? expired(current) : current)
    }

    const refresh = () => {
      // 백그라운드에서 만료 콜백이 지연되어도 화면 복귀 시 응답을 기다리지 않는다.
      if (expiry && remaining() <= 0) expire()
      if (pending || document.visibilityState !== 'visible') return
      const controller = new AbortController()
      const started = performance.now()
      pending = controller
      requestTimeout = window.setTimeout(() => { setFailed(true); controller.abort() }, 5000)
      fetch('/api/fashion/trends', { signal: controller.signal, headers: { Accept: 'application/json' } })
        .then(async (response) => {
          if (!response.ok) throw new Error('랭킹 조회 실패')
          const result = await response.json() as TrendData
          if (controller.signal.aborted) return
          setFailed(false)
          const snapshot = Date.parse(result.expiresAt ?? '')
          if (expiry && snapshot < expiry.snapshot) return
          if (result.status === 'READY' || result.status === 'STALE') {
            const serverDate = Date.parse(response.headers.get('Date') ?? '')
            // 로컬 시계 오차와 응답 지연으로 수명이 늘지 않게 HTTP Date의 초 단위 오차와 왕복 시간을 뺀다.
            const ttl = snapshot - serverDate - 1000 - (performance.now() - started)
            const left = snapshot === expiry?.snapshot ? Math.min(ttl, remaining()) : ttl
            window.clearTimeout(expiryTimeout)
            if (Number.isFinite(snapshot)) expiry = { snapshot, wall: Date.now() + left, monotonic: performance.now() + left }
            if (!(left > 0)) {
              setData(expired(result))
              return
            }
            expiryTimeout = window.setTimeout(expire, left)
          } else {
            window.clearTimeout(expiryTimeout)
            if (expiry) expiry.monotonic = 0
          }
          setData(result)
        })
        .catch(() => { if (!controller.signal.aborted) setFailed(true) })
        .finally(() => { window.clearTimeout(requestTimeout); pending = undefined })
    }
    retry.current = refresh
    refresh()
    const interval = window.setInterval(refresh, 5 * 60 * 1000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      retry.current = null
      document.removeEventListener('visibilitychange', refresh)
      window.clearInterval(interval)
      window.clearTimeout(expiryTimeout)
      window.clearTimeout(requestTimeout)
      pending?.abort()
    }
  }, [])

  const status = data?.status ?? (failed ? 'ERROR' : 'LOADING')
  const showRanking = status === 'READY' || status === 'STALE'
  const categoryData = data?.[category]
  const entries = showRanking ? categoryData?.rising ?? [] : []
  // 구버전에는 카테고리 날짜가 없지만, null은 새 응답에서 비교 가능한 날짜가 없다는 뜻이다.
  const asOf = categoryData?.asOf === undefined ? data?.asOf : categoryData.asOf
  const selected = entries.find((entry) => entry.keyword === keyword) ?? entries[0]
  return (
    <>
      <div className="tdiv" id="h-trend">
        <p className="eyebrow">패션 클릭 추이</p><h2>Fashion <i>Trends</i></h2>
        <p className="lead">기준일까지 7일과 그 직전 7일의 평균 클릭 추이를 비교한 카테고리별 상승 순위예요</p>
      </div>
      <div className="pad">
        <p className="note">출처: 네이버 쇼핑인사이트 · 과거 데이터로 계산한 자체 순위이며 예측이나 네이버 공식 순위가 아니에요</p>
        {asOf && <p className="note">데이터 기준일: <time dateTime={asOf}>{asOf}</time> (한국시간)</p>}
        {trendMessages[status] && <p className="empty" role="status">{trendMessages[status]}</p>}
        {(status === 'ERROR' || status === 'PREPARING' || status === 'EXPIRED') && (
          <button className="btn" onClick={() => retry.current?.()}>다시 확인</button>
        )}
        {showRanking && <>
          <div className="seg" id="t-seg">
            {(Object.keys(trendCategories) as TrendCategory[]).map((tab) => (
              <button key={tab} className={category === tab ? 'on' : ''} aria-pressed={category === tab}
                onClick={() => { setCategory(tab); setKeyword(null) }}>{trendCategories[tab]}</button>
            ))}
          </div>
          <div className="list" style={{ marginTop: 16 }}>
            {entries.map((entry, rank) => (
              <button key={entry.keyword} className={`li trow ${entry === selected ? 'sel' : ''}`} aria-pressed={entry === selected}
                onClick={() => setKeyword(entry.keyword)}>
                <p className="num">0{rank + 1}</p><p className="name">{entry.keyword}</p>
                <p className="up">+{entry.changePercent.toLocaleString('ko-KR')}%</p>
              </button>
            ))}
            {!entries.length && <p className="empty">상승한 키워드가 없어요</p>}
          </div>
          {selected && <TrendCloset key={`${category}:${selected.keyword}`} keyword={selected.keyword} />}
        </>}
      </div>
    </>
  )
}

// 선택한 키워드와 내 옷장 태그가 맞을 때 기존 코디 액션을 그대로 사용한다.
function TrendCloset({ keyword }: { keyword: string }) {
  useApp()
  const resultRef = useRef<HTMLDivElement>(null)
  const [showResult, setShowResult] = useState(false)
  const mine = S.items.filter((i) => i.tags.includes(keyword))
  const short = keyword.split(' ').pop()
  const title = mine.length ? `내 옷장에 ${keyword}${iga(keyword)} ${mine.length}벌 있어요` : `내 옷장에 아직 ${keyword}${eun(keyword)} 없어요`
  const it = mine.find((x) => !isRecent(x)) || mine[0]
  const look = !it ? null : it.cat === '상의' ? { top: it.id, bottom: 6, outer: 10 } : it.cat === '하의' ? { top: 1, bottom: it.id, outer: 10 } : it.cat === '아우터' ? { top: 3, bottom: 7, outer: it.id } : { top: it.id, bottom: null, outer: 10 }
  const ps = look ? ([byId(look.top), byId(look.outer), byId(look.bottom)].filter(Boolean) as Item[]) : []
  useEffect(() => { if (showResult) showIn(resultRef.current) }, [showResult])
  return (
    <div style={{ marginTop: 22 }}>
      <p style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>{title}</p>
      <div className="grid3" style={{ marginTop: 12 }}>
        {mine.slice(0, 3).map((x) => <div key={x.id}><Ph item={x} label={x.name} style={{ height: 104 }} /><p className="cap">{x.name}</p></div>)}
      </div>
      {mine.length > 0 && !showResult && <button className="btn solid full" style={{ marginTop: 16 }} onClick={() => setShowResult(true)}>이 {short}로 코디 받기</button>}
      {showResult && look && (
        <div className="so" style={{ marginTop: 16 }} ref={resultRef}>
          <div className="meta"><p className="nm">{keyword}로 맞춘 예시 코디</p><button className="link" style={{ minHeight: 32 }} onClick={() => setShowResult(false)}>닫기</button></div>
          <div className="pair">{ps.map((p) => <div className="slot" key={p.id}><Ph item={p} label={p.cat} /><p className="cap">{p.cat}</p></div>)}</div>
          <p style={{ margin: 0, fontSize: 13 }}>{ps.map((p) => p.name).join(' + ')}</p>
          <TrendActs ps={ps} look={look} />
        </div>
      )}
    </div>
  )
}
function TrendActs({ ps, look }: { ps: Item[]; look: { top: number; bottom: number | null; outer: number } }) {
  const [wornNow, setWorn] = useState(false), [savedNow, setSaved] = useState(false)
  return (
    <div className="acts">
      <button className="btn solid" disabled={wornNow} onClick={() => { wearToday(ps); setWorn(true); toast('오늘 코디로 정했어요'); emit() }}>{wornNow ? '오늘 코디로 정했어요' : '이 코디로 입을래요'}</button>
      <button className="btn" disabled={savedNow} onClick={() => {
        if (saveLook(look)) return toast('이미 저장한 코디예요')
        setSaved(true); toast('저장했어요. 캘린더의 저장한 코디에서 볼 수 있어요'); emit()
      }}>{savedNow ? '저장했어요' : '저장하기'}</button>
    </div>
  )
}

