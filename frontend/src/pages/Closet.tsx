// 옷장: 내 옷 / 추천 제외 (담당: B)
// - Figma v4 3-1: 종류는 칩, 색은 18색 전부를 한 줄로 좌우로 넘겨 고른다. 옷은 3칸 격자
// - 정렬은 개수 줄('총 N벌') 오른쪽의 드롭다운에서 고른다 (12/1 변경: 칩 줄이 길어 한 줄을 차지해서).
//   12/2부터 서버 정렬(GET /api/closet/items의 sort)에 연결했다: 최근 넣은 순·오래 안 입은 순·최근 입은 순·AI 추천 많은 순.
//   '자주 입은 순'은 서버에 기준이 없어 '준비 중'으로 두었다가, BE가 most_worn을 추가해(12/2, #155) 연결했다
// - 옷 목록은 서버(closet-service)에서 불러온다. TanStack Query 훅 useItems(queries/items.ts)가 캐시에 담아 준다. 앱의 가짜 데이터(stores/mock.ts)가 아니다.
//   종류·색 거르기, 정렬, '추천 제외' 탭은 모두 서버에 요청하고, 서버가 정한 순서 그대로 보여 준다 (앱에서 다시 정렬하지 않음).
//   필터·정렬마다 캐시가 따로라서, 한 번 본 조합으로 돌아오면 바로 보여 주고 뒤에서 새로 받는다.
//   종류·색·정렬·탭은 탭을 옮겨 다녀도 유지되도록 보기 저장소(stores/view.ts의 cTab, cColor, cSort, cView)에 둔다
// - 카드를 누르면 상세(openClosetItem)가 열리고, 거기서 삭제·추천 제외 변경을 할 수 있다. 바꾸면 옷장 캐시가 무효화되어 목록을 다시 받는다
// - '추천 제외' 탭의 [다시 추천받기]는 상세를 열지 않고 바로 서버에 저장한다 (useSetExcluded). 저장하면 목록을 다시 받는다
// - '선택'을 누르면 여러 벌을 골라 한꺼번에 삭제할 수 있다 (closetBulk.tsx). 고르는 동안 카드를 누르면 상세 대신 선택이 바뀌고,
//   화면 아래(하단 탭 바로 위)에 [삭제] 버튼이 붙는다
// - 사용자 성별(gender.ts)이 남자면 종류 칩에서 '원피스'를 뺀다 (12/1 요청, isHiddenForGender). 옷 데이터는 그대로라 원피스가 있으면 '전체'에는 보인다
import { useState } from 'react'
import type { MouseEvent } from 'react'
import { useNavigate } from 'react-router'
import type { ClosetFilter, ClosetListItem, ClosetSort } from '../api/items'
import { errorText } from '../api/error'
import { ChevUp, Plus } from '../components/Icons'
import { TidyBadge } from '../components/TidyBadge'
import { tidyLabel, tidyText } from '../rules'
import { openClosetItem } from '../components/lightbox'
import { confirmBulkDelete } from '../components/closetBulk'
import { CATS, COLORS } from '../data/seed'
import type { Category } from '../data/types'
import { EXCLUDE_TOAST, itemChangeFailed, usePendingExcludes, useItems, useSetExcluded } from '../queries/items'

import { useViewStore } from '../stores/view'
import { isHiddenForGender } from '../gender'
import { toast } from '../ui'

/**
 * 정렬 기준: [화면 이름, 서버에 보낼 sort 값]. 보기 저장소의 cSort는 이 순서의 번호라서 순서를 바꾸지 않는다 (바꾸면 저장된 번호가 다른 정렬을 가리킴).
 * - undefined: 서버 기본 정렬(최근 넣은 순)이라 sort를 보내지 않는다
 * - null: 서버에 없는 정렬이라 고를 수 없다. 드롭다운에 '준비 중'으로 흐리게 보인다.
 *   지금은 없다 ('자주 입은 순'이 null이었다가 12/2 most_worn으로 연결됨). 서버보다 화면 메뉴를 먼저 만들 때 쓴다
 */
const SORTS: readonly (readonly [label: string, sort: ClosetSort | undefined | null])[] = [
  ['최근 넣은 순', undefined],
  ['오래 안 입은 순', 'least_recently_worn'],
  ['최근 입은 순', 'recently_worn'],
  ['자주 입은 순', 'most_worn'],
  ['AI 추천 많은 순', 'most_recommended'],
]


/** 옷 사진 칸: 사진이 없으면(null) 사진 자리 글자 (옷 id가 서버 id라 Ph 컴포넌트는 쓰지 않는다).
 *  사진 위에 AI 정리 상태(TidyBadge)를 겹쳐 그린다. 정리 중인 옷이 있으면 목록은 몇 초마다 다시 받는다(useItems).
 *  따로 누르는 동작은 없다. 누르면 바깥의 카드(div)가 받아서 상세를 연다. 사진뿐 아니라 이름을 눌러도 열리게 카드 전체가 받는다.
 *  키보드로 Enter·Space를 눌러도 클릭이 카드까지 올라가서 열린다 */
function Photo({ item, picked }: { item: ClosetListItem; picked?: boolean }) {
  return (
    <button className="ph" style={{ height: 136 }} aria-label={`${item.name ?? '옷'} ${picked === undefined ? '크게 보기' : '선택'}${tidyLabel(item.tidy)}`} aria-pressed={picked}>
      {item.previewUrl ? <img src={item.previewUrl} alt="" /> : <p className="lbl">사진 자리</p>}
      {/* 사진 정리 상태 (12/4, BE #235): 다듬는 중이면 흐리게 + [다듬는 중], 실패(FAILED)면 [원본 사진]. 완료·정리 대상 아님(NONE)은 표시 없음.
          화면 낭독기는 버튼의 aria-label만 읽어서 상태 글자(tidyLabel)를 거기에도 붙인다 */}
      <TidyBadge tidy={item.tidy} />
      {picked !== undefined && <Pick on={picked} />}
    </button>
  )
}

/** 선택 모드에서 사진 왼쪽 위에 붙는 동그란 체크 표시. 골랐으면 먹색 바탕에 체크 */
const Pick = ({ on }: { on: boolean }) => <i className={`cpick ${on ? 'on' : ''}`} aria-hidden="true" />

/** 옷장 화면: 내 옷(종류 탭·정렬·색 거르기) / 추천 제외 */
export default function Closet() {
  const nav = useNavigate()
  const { cTab, cColor, cView: view, cSort, setClosetColor, setClosetSort, setClosetTab, setClosetView } = useViewStore()
  // 종류 칩: 목록 응답에 종류별 개수가 없어서 개수 없이 5가지 종류를 모두 보여 준다. 덧입기는 서버 종류 그대로 따로 둔다
  // 남자면 '원피스' 칩을 뺀다. 전에 '원피스'를 골라 둔 채 성별을 바꿨으면 그 탭은 없는 것으로 보고 '전체'를 보여 준다
  const cats: readonly Category[] = CATS.filter((c) => !isHiddenForGender(c))
  const category = (cats as readonly string[]).includes(cTab) ? (cTab as Category) : undefined
  const color = cColor ?? undefined
  // 지금 정렬. 저장된 번호가 목록 밖이거나 고를 수 없는 정렬(준비 중)을 가리키면 최근 넣은 순(0)으로 본다
  const sortIdx = SORTS[cSort] && SORTS[cSort][1] !== null ? cSort : 0
  const sort = SORTS[sortIdx][1] ?? undefined
  // 내 옷은 종류·색 필터와 정렬, 추천 제외 탭은 recommend_yn=N만 보낸다 (추천 제외 탭에는 종류·색 칩과 정렬 드롭다운이 없다).
  // 필터가 곧 캐시 이름(쿼리 키)의 일부라서, 빠르게 탭·정렬을 바꿔도 늦게 온 응답이 다른 조합의 목록을 덮지 않는다
  const filter: ClosetFilter = view === 'ex' ? { recommend: 'N' } : { category, color, sort }
  const list = useItems(filter)
  const setExcluded = useSetExcluded(), pendingExcludes = usePendingExcludes()

  /** 여러 벌 선택 모드인지, 고른 옷의 id. 목록이 바뀌어도(탭·색 변경) id는 그대로 두고, 지금 보이는 옷 중에 고른 것만 쓴다(picked) */
  const [selecting, setSelecting] = useState(false)
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set())

  /** 서버 목록에는 없는 색 이름이 올 일은 없다(서버가 18색으로 맞춤). 칩은 앱의 18색을 전부 보여 준다 (11/27) */
  const colors = Object.keys(COLORS)
  const items = list.data?.items ?? []
  const total = list.data?.totalCount ?? 0
  // 목록 바로 위에 보여 주는 개수. 서버가 필터를 적용한 뒤의 개수(total_count)다.
  // isPending은 이 필터로 받은 적이 없을 때만 true다. 다시 받는 중(isFetching)에는 전에 받은 목록과 개수를 그대로 보여 준다.
  // 그래서 삭제 뒤 다시 받을 때 목록이 '불러오는 중' 한 줄로 줄어들어 스크롤이 맨 위로 튀지 않는다 (12/1 버그)
  const count = list.isPending ? '불러오는 중이에요' : list.isError && !list.data ? '' : view === 'ex' ? `추천에서 뺀 옷 ${total}벌` : `총 ${total}벌`
  const picked = items.filter((i) => sel.has(i.id))
  const allPicked = items.length > 0 && picked.length === items.length
  const startSelect = () => { setSel(new Set()); setSelecting(true) }
  const stopSelect = () => { setSelecting(false); setSel(new Set()) }
  const toggle = (id: string) => setSel((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next })
  // 선택 모드면 카드를 눌러도 상세를 열지 않고 선택만 바꾼다
  const open = (item: ClosetListItem) => selecting ? toggle(item.id) : openClosetItem(item)
  /** 여러 벌 삭제가 끝나면: 실패한 옷만 선택된 채로 남긴다. 모두 됐으면 선택 모드를 끝낸다.
   *  목록은 삭제 요청이 옷장 캐시를 무효화해 다시 받는다 (closetBulk.tsx) */
  const afterBulk = (failed: string[]) => {
    if (failed.length) setSel(new Set(failed)); else stopSelect()
  }
  /** 정렬 드롭다운이 펼쳐졌는지. 고르거나 바깥(가림막)을 누르면 닫힌다 */
  const [sortOpen, setSortOpen] = useState(false)
  // 하단 [옷장] 탭을 다시 누르면(actions.ts resetTab) 선택 모드와 정렬 목록도 닫는다. 거르기·탭은 resetTab이 보기 저장소에서 되돌린다.
  // resetTab이 tabResets['/closet']을 1 늘리므로, 그 값이 바뀌면 화면 안 상태(useState)를 처음 값으로 돌린다.
  // effect에서 바꾸면 한 번 더 그려야 해서, 그리는 중에 '마지막으로 본 값'과 비교해 바로 바꾼다 (React 문서의 '값이 바뀔 때 상태 맞추기')
  const tabReset = useViewStore((s) => s.tabResets['/closet'] ?? 0)
  const [seenReset, setSeenReset] = useState(tabReset)
  if (seenReset !== tabReset) { setSeenReset(tabReset); setSelecting(false); setSel(new Set()); setSortOpen(false) }
  /** 정렬 드롭다운: 지금 정렬 이름과 아래 화살표 버튼. 누르면 바로 아래로 기준 목록이 펼쳐진다.
   *  '내 옷'에서만 보인다(추천 제외 목록은 정렬하지 않음). 선택 모드에서는 개수 줄 오른쪽을 [전체 선택][취소]가 쓰므로 숨긴다 */
  const sortMenu = view === 'items' && !selecting && (
    <div className="csort-dd">
      <button className={`csort-btn ${sortOpen ? 'open' : ''}`} aria-haspopup="listbox" aria-expanded={sortOpen} onClick={() => setSortOpen((o) => !o)}>
        {SORTS[sortIdx][0]}<ChevUp />
      </button>
      {sortOpen && <>
        {/* 가림막: 목록 바깥 아무 곳이나 누르면 닫힌다 (투명) */}
        <div className="csort-scrim" onClick={() => setSortOpen(false)} />
        <ul className="csort-menu" role="listbox" aria-label="정렬">
          {SORTS.map(([label, s], i) => {
            const ready = s !== null // 서버에 없는 정렬(null)은 고를 수 없다
            return (
              <li key={label}>
                <button role="option" aria-selected={i === sortIdx} className={i === sortIdx ? 'on' : ''} disabled={!ready}
                  onClick={() => { setClosetSort(i); setSortOpen(false) }}>
                  {label}{!ready && <span>준비 중</span>}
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
      </> : list.isSuccess && items.length > 0 && <button className="link" onClick={startSelect}>선택</button>}
      {sortMenu}
    </div>
  )
  /** 선택 모드의 '다시 추천받기'처럼 행 안의 다른 버튼은 막는다 (선택만 바뀌게) */
  const stop = (e: MouseEvent) => e.stopPropagation()

  /** 불러오기 실패·로딩 자리. 목록 대신 보여 준다 (실패해도 전에 받은 목록이 있으면 그 목록을 그대로 보여 준다) */
  const status = list.isError && !list.data ? (
    <div className="empty span-all">{errorText(list.error)}<br />
      <button className="btn mt8" onClick={() => void list.refetch()}>다시 불러오기</button>
    </div>
  ) : list.isPending ? <div className="empty span-all">불러오는 중이에요</div> : null
  /** 추천 제외 탭의 [다시 추천받기]: 상세를 열지 않고 바로 서버에 저장한다. 같은 옷을 바꾸는 중이면 다시 보내지 않는다.
   *  저장하면 옷장 캐시가 무효화되어 이 옷이 추천 제외 목록에서 빠진다 (queries/items.ts) */
  const include = (id: string) => {
    if (pendingExcludes.has(id)) return
    setExcluded.mutate({ id, excluded: false }, { onSuccess: () => toast(EXCLUDE_TOAST.included), onError: itemChangeFailed })
  }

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
              <button className={`pill ${cColor ? '' : 'on'}`} onClick={() => setClosetColor(null)}>모든 색</button>
              {colors.map((c) => <button key={c} className={`pill ${cColor === c ? 'on' : ''}`} onClick={() => setClosetColor(c)}><i style={{ background: COLORS[c] }} />{c}</button>)}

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
                  {/* 사진 정리 상태: 사진이 40px라 배지 대신 이름 아래 작은 글자 (.erow p span, tidyText) */}
                  <p>{i.name}{tidyText(i.tidy) && <span>{tidyText(i.tidy)}</span>}</p>
                  {/* 행 전체가 상세를 여는 버튼이라, 이 버튼을 눌렀을 때는 상세가 같이 열리지 않게 클릭을 위로 올리지 않는다.
                      저장하는 동안에도 disabled를 쓰지 않는다: 비활성 버튼의 클릭은 브라우저에 따라 행으로 넘어가 상세가 열릴 수 있어서,
                      글자만 바꾸고 다시 누르면 include가 무시한다 */}
                  {!selecting && <button className="btn" aria-busy={pendingExcludes.has(i.id)} onClick={(e) => { stop(e); include(i.id) }}>
                    {pendingExcludes.has(i.id) ? '바꾸는 중' : '다시 추천받기'}</button>}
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
