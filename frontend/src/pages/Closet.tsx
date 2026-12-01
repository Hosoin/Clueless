// 옷장: 내 옷 / 추천 제외 (담당: B)
// - Figma v4 3-1: 종류는 칩, 색은 18색 전부를 한 줄로 좌우로 넘겨 고른다. 옷은 3칸 격자
// - 정렬은 개수 줄('총 N벌') 오른쪽의 드롭다운에서 고른다 (12/1 변경: 칩 줄이 길어 한 줄을 차지해서).
//   '최근 넣은 순'만 쓴다. 나머지 기준은 서버에 기준 값이 없어 목록에 '준비 중'으로 흐리게 두고 고를 수 없게 했다 (11/27 팀 결정)
// - 옷 목록은 서버(closet-service)에서 불러온다 (api/items.ts의 getItems). 앱의 가짜 데이터(S.items)가 아니다.
//   종류·색 거르기와 '추천 제외' 탭은 서버에 필터로 요청하고, 정렬(최근 넣은 순)은 서버가 정한 순서 그대로 보여 준다.
//   종류·색·탭은 탭을 옮겨 다녀도 유지되도록 store의 S(cTab, cColor, cView)에 둔다. 목록 자체는 이 화면 안에만 둔다
// - 카드를 누르면 상세(openClosetItem)가 열리고, 거기서 삭제·추천 제외 변경을 할 수 있다. 바꾸면 목록을 다시 불러온다
// - '추천 제외' 탭의 [다시 추천받기]는 상세를 열지 않고 바로 서버에 저장한다 (setClosetExcluded). 저장하면 목록을 다시 불러온다
// - '선택'을 누르면 여러 벌을 골라 한꺼번에 삭제할 수 있다 (closetBulk.tsx). 고르는 동안 카드를 누르면 상세 대신 선택이 바뀌고,
//   화면 아래(하단 탭 바로 위)에 [삭제] 버튼이 붙는다
// - 아바타 성별(avatarGender.ts)이 남자면 종류 칩에서 '원피스'를 뺀다 (12/1 요청, isHiddenForGender). 옷 데이터는 그대로라 원피스가 있으면 '전체'에는 보인다
import { useCallback, useEffect, useState } from 'react'
import type { MouseEvent } from 'react'
import { useNavigate } from 'react-router'
import * as itemsApi from '../api/items'
import type { ClosetFilter, ClosetList, ClosetListItem } from '../api/items'
import { ApiError, errorText } from '../api/error'
import { ChevUp, Plus } from '../components/Icons'
import { isClosetExcludeBusy, openClosetItem, setClosetExcluded } from '../components/lightbox'
import { confirmBulkDelete } from '../components/closetBulk'
import { CATS, COLORS } from '../data/seed'
import type { Category } from '../data/types'
import { S, registerTabReset, setClosetColor, setClosetSort, setClosetTab, setClosetView, useApp } from '../store'
import { toLogin } from '../nav'
import { isHiddenForGender } from '../avatarGender'

/** 정렬 기준 (S.cSort는 이 순서의 번호). '자주 입은 순'은 입은 횟수가 많은 옷부터 (12/1 추가) */
const SORTS = ['최근 넣은 순', '오래 안 입은 순', '최근 입은 순', '자주 입은 순', 'AI 추천 많은 순']
/** 지금 쓰는 정렬 번호. 0(최근 넣은 순)만 고를 수 있고, 나머지는 드롭다운에 '준비 중'으로 흐리게 보인다.
 *  서버 목록에는 입은 날·입은 횟수·AI 추천 횟수가 없어서 다른 정렬은 서버 정렬 기준이 생길 때 여기에 번호를 더한다 */
const READY_SORTS = [0]

/** 목록 요청 상태. loading이면 목록 자리에 '불러오는 중', error면 문구와 '다시 불러오기' 버튼을 보여 준다 */
type Load = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ok'; list: ClosetList }

/** 옷 사진 칸: 사진이 없으면(null) 사진 자리 글자 (옷 id가 서버 id라 Ph 컴포넌트는 쓰지 않는다).
 *  따로 누르는 동작은 없다. 누르면 바깥의 카드(div)가 받아서 상세를 연다. 사진뿐 아니라 이름을 눌러도 열리게 카드 전체가 받는다.
 *  키보드로 Enter·Space를 눌러도 클릭이 카드까지 올라가서 열린다 */
function Photo({ item, picked }: { item: ClosetListItem; picked?: boolean }) {
  return (
    <button className="ph" style={{ height: 136 }} aria-label={`${item.name ?? '옷'} ${picked === undefined ? '크게 보기' : '선택'}`} aria-pressed={picked}>
      {item.previewUrl ? <img src={item.previewUrl} alt="" /> : <p className="lbl">사진 자리</p>}
      {picked !== undefined && <Pick on={picked} />}
    </button>
  )
}

/** 선택 모드에서 사진 왼쪽 위에 붙는 동그란 체크 표시. 골랐으면 먹색 바탕에 체크 */
const Pick = ({ on }: { on: boolean }) => <i className={`cpick ${on ? 'on' : ''}`} aria-hidden="true" />

/** 옷장 화면: 내 옷(종류 탭·정렬·색 거르기) / 추천 제외 */
export default function Closet() {
  useApp()
  const nav = useNavigate()
  // 종류 칩: 목록 응답에 종류별 개수가 없어서 개수 없이 5가지 종류를 모두 보여 준다. 덧입기는 서버 종류 그대로 따로 둔다
  // 남자면 '원피스' 칩을 뺀다. 전에 '원피스'를 골라 둔 채 성별을 바꿨으면 그 탭은 없는 것으로 보고 '전체'를 보여 준다
  const cats: readonly Category[] = CATS.filter((c) => !isHiddenForGender(c))
  const category = (cats as readonly string[]).includes(S.cTab) ? (S.cTab as Category) : undefined
  const color = S.cColor ?? undefined
  const view = S.cView
  /** 목록을 다시 불러오게 하는 숫자. 삭제하거나 '다시 시도'를 누르면 올린다 */
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((n) => n + 1), [])
  // 지금 조건의 요청 이름. 결과(done)에 이 이름을 같이 저장해 두고, 이름이 같을 때만 그 결과를 쓴다.
  // 이름이 다르면(탭·색을 바꿨거나 다시 불러오는 중) 아직 결과가 없는 것이라 '불러오는 중'이다.
  // effect 안에서 '불러오는 중'으로 상태를 바꾸지 않고 그리는 중에 계산해서, 연달아 다시 그리는 일을 막는다
  // base는 탭·종류·색만 담은 이름이고 key는 거기에 다시 불러오기 횟수(tick)를 더한 것이다.
  // 삭제·추천 제외 변경 뒤 같은 조건으로 다시 불러올 때(base가 같음)는 '불러오는 중'으로 바꾸지 않고 전에 받은 목록을 그대로 둔다.
  // 목록을 '불러오는 중' 한 줄로 바꾸면 화면 길이가 확 줄어 스크롤이 맨 위로 튀었다 (12/1). 새 목록이 오면 그때 바꿔 끼운다
  const base = `${view}|${category ?? ''}|${color ?? ''}`
  const key = `${base}|${tick}`
  const [done, setDone] = useState<{ key: string; base: string; load: Load } | null>(null)
  const load: Load = done && done.key === key ? done.load
    : done && done.base === base && done.load.kind === 'ok' ? done.load
    : { kind: 'loading' }
  /** 여러 벌 선택 모드인지, 고른 옷의 id. 목록이 바뀌어도(탭·색 변경) id는 그대로 두고, 지금 보이는 옷 중에 고른 것만 쓴다(picked) */
  const [selecting, setSelecting] = useState(false)
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set())

  useEffect(() => {
    // 내 옷은 종류·색 필터, 추천 제외 탭은 recommend_yn=N만 보낸다 (추천 제외 탭에는 종류·색 칩이 없다)
    const filter: ClosetFilter = view === 'ex' ? { recommend: 'N' } : { category, color }
    // 빠르게 탭을 옮기면 먼저 보낸 요청의 응답이 나중에 도착할 수 있다. 그 결과가 새 목록을 덮지 않게 isStale로 버린다
    let isStale = false
    itemsApi.getItems(filter).then(
      (list) => { if (!isStale) setDone({ key, base, load: { kind: 'ok', list } }) },
      (e) => {
        if (isStale) return
        setDone({ key, base, load: { kind: 'error', message: errorText(e) } })
        // 로그인이 풀렸으면(401) 세션이 끝난 것이라 로그인 화면으로 보낸다. 끝나면 옷장으로 돌아온다 (API_CONVENTION 3장)
        if (e instanceof ApiError && e.status === 401) toLogin('/closet')
      },
    )
    return () => { isStale = true }
  }, [key, base, view, category, color])

  /** 서버 목록에는 없는 색 이름이 올 일은 없다(서버가 18색으로 맞춤). 칩은 앱의 18색을 전부 보여 준다 (11/27) */
  const colors = Object.keys(COLORS)
  const items = load.kind === 'ok' ? load.list.items : []
  const total = load.kind === 'ok' ? load.list.totalCount : 0
  // 목록 바로 위에 보여 주는 개수. 서버가 필터를 적용한 뒤의 개수(total_count)다
  const count = load.kind === 'loading' ? '불러오는 중이에요' : load.kind === 'error' ? '' : view === 'ex' ? `추천에서 뺀 옷 ${total}벌` : `총 ${total}벌`
  const picked = items.filter((i) => sel.has(i.id))
  const allPicked = items.length > 0 && picked.length === items.length
  const startSelect = () => { setSel(new Set()); setSelecting(true) }
  const stopSelect = () => { setSelecting(false); setSel(new Set()) }
  const toggle = (id: string) => setSel((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })
  // 선택 모드면 카드를 눌러도 상세를 열지 않고 선택만 바꾼다
  const open = (item: ClosetListItem) => selecting ? toggle(item.id) : openClosetItem(item, reload)
  /** 여러 벌 삭제가 끝나면: 목록을 다시 불러오고, 실패한 옷만 선택된 채로 남긴다. 모두 됐으면 선택 모드를 끝낸다 */
  const afterBulk = (failed: string[]) => {
    reload()
    if (failed.length) setSel(new Set(failed)); else stopSelect()
  }
  /** 정렬 드롭다운이 펼쳐졌는지. 고르거나 바깥(가림막)을 누르면 닫힌다 */
  const [sortOpen, setSortOpen] = useState(false)
  // 하단 [옷장] 탭을 다시 누르면(store.ts resetTab) 선택 모드와 정렬 목록도 닫는다. 거르기·탭은 resetTab이 S에서 되돌린다
  useEffect(() => registerTabReset('/closet', () => { setSelecting(false); setSel(new Set()); setSortOpen(false) }), [])
  /** 정렬 드롭다운: 지금 정렬 이름과 아래 화살표 버튼. 누르면 바로 아래로 기준 목록이 펼쳐진다.
   *  '내 옷'에서만 보인다(추천 제외 목록은 정렬하지 않음). 선택 모드에서는 개수 줄 오른쪽을 [전체 선택][취소]가 쓰므로 숨긴다 */
  const sortMenu = view === 'items' && !selecting && (
    <div className="csort-dd">
      <button className={`csort-btn ${sortOpen ? 'open' : ''}`} aria-haspopup="listbox" aria-expanded={sortOpen} onClick={() => setSortOpen((o) => !o)}>
        {SORTS[S.cSort] ?? SORTS[0]}<ChevUp />
      </button>
      {sortOpen && <>
        {/* 가림막: 목록 바깥 아무 곳이나 누르면 닫힌다 (투명) */}
        <div className="csort-scrim" onClick={() => setSortOpen(false)} />
        <ul className="csort-menu" role="listbox" aria-label="정렬">
          {SORTS.map((s, i) => {
            const ready = READY_SORTS.includes(i)
            return (
              <li key={s}>
                <button role="option" aria-selected={i === S.cSort} className={i === S.cSort ? 'on' : ''} disabled={!ready}
                  onClick={() => { setClosetSort(i); setSortOpen(false) }}>
                  {s}{!ready && <span>준비 중</span>}
                </button>
              </li>
            )
          })}
        </ul>
      </>}
    </div>
  )
  /** 개수 줄: 평소에는 개수 바로 오른쪽에 [선택], 맨 오른쪽에 [정렬 드롭다운], 선택 모드에서는 고른 개수와 [전체 선택][취소] */
  const countRow = (
    <div className="crow">
      <p className="ccount" id="c-count">{selecting ? `${picked.length}벌 선택` : count}</p>
      {selecting ? <>
        <button className="link" disabled={!items.length} onClick={() => setSel(allPicked ? new Set() : new Set(items.map((i) => i.id)))}>{allPicked ? '전체 해제' : '전체 선택'}</button>
        <button className="link" onClick={stopSelect}>취소</button>
      </> : load.kind === 'ok' && items.length > 0 && <button className="link" onClick={startSelect}>선택</button>}
      {sortMenu}
    </div>
  )
  /** 선택 모드의 '다시 추천받기'처럼 행 안의 다른 버튼은 막는다 (선택만 바뀌게) */
  const stop = (e: MouseEvent) => e.stopPropagation()

  /** 불러오기 실패·로딩 자리. 목록 대신 보여 준다 */
  const status = load.kind === 'error' ? (
    <div className="empty span-all">{load.message}<br />
      <button className="btn mt8" onClick={reload}>다시 불러오기</button>
    </div>
  ) : load.kind === 'loading' ? <div className="empty span-all">불러오는 중이에요</div> : null

  return (
    <section className={`screen on ${selecting ? 'selecting' : ''}`} id="s-closet">
      <div className="head"><div className="h1row"><h1>My <i>Wardrobe</i></h1><button className="addbtn" onClick={() => nav('/upload')}><Plus />옷 추가</button></div></div>
      <div className="pad">
        {/* 내 옷과 추천 제외를 오가면 고르던 것은 버린다 (다른 목록의 옷이 보이지 않게 골라진 채 남지 않게) */}
        <div className="seg" id="c-seg">
          <button className={view === 'items' ? 'on' : ''} onClick={() => { stopSelect(); setClosetView('items') }}>내 옷</button>
          <button className={view === 'ex' ? 'on' : ''} onClick={() => { stopSelect(); setClosetView('ex') }}>추천 제외</button>
        </div>
        {view === 'items' ? (
          <div>
            {/* 종류 칩: 줄이 길면 좌우로 넘긴다 */}
            <div className="scroller ccat" aria-label="종류">
              {['전체', ...cats].map((t) => <button key={t} className={`pill ${t === (category ?? '전체') ? 'on' : ''}`} aria-pressed={t === (category ?? '전체')} onClick={() => setClosetTab(t)}>{t}</button>)}
            </div>
            <div className="scroller" aria-label="색으로 거르기">
              <button className={`pill ${S.cColor ? '' : 'on'}`} onClick={() => setClosetColor(null)}>모든 색</button>
              {colors.map((c) => <button key={c} className={`pill ${S.cColor === c ? 'on' : ''}`} onClick={() => setClosetColor(c)}><i style={{ background: COLORS[c] }} />{c}</button>)}
            </div>
            {/* 개수 안내는 제목 밑이 아니라 지금 보는 목록 바로 위에 둠 */}
            {countRow}
            <div className="grid3 cgrid">
              {status ?? (items.length ? items.map((i) => (
                <div className={`card ${sel.has(i.id) && selecting ? 'picked' : ''}`} key={i.id} onClick={() => open(i)}>
                  <Photo item={i} picked={selecting ? sel.has(i.id) : undefined} />
                  <p className="t">{i.name}</p>
                </div>
              )) : <div className="empty span-all">조건에 맞는 옷이 없어요</div>)}
            </div>
          </div>
        ) : (
          <div>
            <p className="note mt16">여기 있는 옷은 오늘의 코디 추천에 넣지 않아요</p>
            {countRow}
            <div className="mt8">
              {status ?? (items.length ? items.map((i) => (
                <div className={`erow ${sel.has(i.id) && selecting ? 'picked' : ''}`} key={i.id} onClick={() => open(i)}>
                  <button className="ph" aria-label={`${i.name ?? '옷'} ${selecting ? '선택' : '크게 보기'}`} aria-pressed={selecting ? sel.has(i.id) : undefined}>
                    {i.previewUrl && <img src={i.previewUrl} alt="" />}
                    {selecting && <Pick on={sel.has(i.id)} />}
                  </button>
                  <p>{i.name}</p>
                  {/* 행 전체가 상세를 여는 버튼이라, 이 버튼을 눌렀을 때는 상세가 같이 열리지 않게 클릭을 위로 올리지 않는다.
                      저장하는 동안에도 disabled를 쓰지 않는다: 비활성 버튼의 클릭은 브라우저에 따라 행으로 넘어가 상세가 열릴 수 있어서,
                      글자만 바꾸고 다시 누르면 setClosetExcluded가 무시한다 */}
                  {!selecting && <button className="btn" aria-busy={isClosetExcludeBusy(i.id)} onClick={(e) => { stop(e); setClosetExcluded(i.id, false, reload) }}>
                    {isClosetExcludeBusy(i.id) ? '바꾸는 중' : '다시 추천받기'}</button>}
                </div>
              )) : <div className="empty">추천에서 뺀 옷이 없어요</div>)}
            </div>
          </div>
        )}
      </div>
      {/* 선택 모드의 삭제 버튼: 화면 칸의 마지막 자식 + sticky라 하단 탭 바로 위에 붙는다 (홈의 .hdock3과 같은 방식, luxe.css) */}
      {selecting && (
        <div className="hdock3 cdock">
          <button className="btn solid danger" disabled={!picked.length} onClick={() => confirmBulkDelete(picked, afterBulk)}>삭제{picked.length ? ` ${picked.length}벌` : ''}</button>
        </div>
      )}
    </section>
  )
}
