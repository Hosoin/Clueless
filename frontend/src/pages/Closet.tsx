// 옷장: 내 옷 / 추천 제외 (담당: B)
// - Figma v4 3-1: 종류·정렬은 칩, 색은 18색 전부를 한 줄로 좌우로 넘겨 고른다. 옷은 3칸 격자
// - 정렬은 '최근 넣은 순'만 쓴다. 나머지 기준은 아직 준비 중이라 누르면 알림만 띄운다 (11/27 팀 결정)
// - 옷 목록은 서버(closet-service)에서 불러온다 (api/items.ts의 getItems). 앱의 가짜 데이터(S.items)가 아니다.
//   종류·색 거르기와 '추천 제외' 탭은 서버에 필터로 요청하고, 정렬(최근 넣은 순)은 서버가 정한 순서 그대로 보여 준다.
//   종류·색·탭은 탭을 옮겨 다녀도 유지되도록 store의 S(cTab, cColor, cView)에 둔다. 목록 자체는 이 화면 안에만 둔다
// - 카드를 누르면 상세(openClosetItem)가 열리고, 거기서 삭제할 수 있다. 삭제하면 목록을 다시 불러온다
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import * as itemsApi from '../api/items'
import type { ClosetFilter, ClosetList, ClosetListItem } from '../api/items'
import { ApiError, errorText } from '../api/error'
import { Plus } from '../components/Icons'
import { openClosetItem } from '../components/lightbox'
import { CATS, COLORS } from '../data/seed'
import type { Category } from '../data/types'
import { S, setClosetColor, setClosetSort, setClosetTab, setClosetView, useApp } from '../store'
import { toLogin } from '../nav'
import { toast } from '../ui'

/** 정렬 버튼 (S.cSort는 이 순서의 번호) */
const SORTS = ['최근 넣은 순', '오래 안 입은 옷', '최근 입은 옷', 'AI 추천 많은 순']
/** 지금 쓰는 정렬 번호. 0(최근 넣은 순)만 열어 두고, 나머지는 누르면 '준비 중' 알림만 띄운다.
 *  서버 목록에는 입은 날·AI 추천 횟수가 없어서 다른 정렬은 서버 정렬 기준이 생길 때 연결한다 */
const READY_SORTS = [0]

/** 목록 요청 상태. loading이면 목록 자리에 '불러오는 중', error면 문구와 '다시 불러오기' 버튼을 보여 준다 */
type Load = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ok'; list: ClosetList }

/** 옷 사진 칸: 사진이 없으면(null) 사진 자리 글자 (옷 id가 서버 id라 Ph 컴포넌트는 쓰지 않는다).
 *  따로 누르는 동작은 없다. 누르면 바깥의 카드(div)가 받아서 상세를 연다. 사진뿐 아니라 이름을 눌러도 열리게 카드 전체가 받는다.
 *  키보드로 Enter·Space를 눌러도 클릭이 카드까지 올라가서 열린다 */
function Photo({ item }: { item: ClosetListItem }) {
  return (
    <button className="ph" style={{ height: 136 }} aria-label={`${item.name ?? '옷'} 크게 보기`}>
      {item.previewUrl ? <img src={item.previewUrl} alt="" /> : <p className="lbl">사진 자리</p>}
    </button>
  )
}

/** 옷장 화면: 내 옷(종류 탭·정렬·색 거르기) / 추천 제외 */
export default function Closet() {
  useApp()
  const nav = useNavigate()
  // 종류 칩: 목록 응답에 종류별 개수가 없어서 개수 없이 5가지 종류를 모두 보여 준다. 덧입기는 서버 종류 그대로 따로 둔다
  const category = (CATS as readonly string[]).includes(S.cTab) ? (S.cTab as Category) : undefined
  const color = S.cColor ?? undefined
  const view = S.cView
  /** 목록을 다시 불러오게 하는 숫자. 삭제하거나 '다시 시도'를 누르면 올린다 */
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((n) => n + 1), [])
  // 지금 조건의 요청 이름. 결과(done)에 이 이름을 같이 저장해 두고, 이름이 같을 때만 그 결과를 쓴다.
  // 이름이 다르면(탭·색을 바꿨거나 다시 불러오는 중) 아직 결과가 없는 것이라 '불러오는 중'이다.
  // effect 안에서 '불러오는 중'으로 상태를 바꾸지 않고 그리는 중에 계산해서, 연달아 다시 그리는 일을 막는다
  const key = `${view}|${category ?? ''}|${color ?? ''}|${tick}`
  const [done, setDone] = useState<{ key: string; load: Load } | null>(null)
  const load: Load = done && done.key === key ? done.load : { kind: 'loading' }

  useEffect(() => {
    // 내 옷은 종류·색 필터, 추천 제외 탭은 recommend_yn=N만 보낸다 (추천 제외 탭에는 종류·색 칩이 없다)
    const filter: ClosetFilter = view === 'ex' ? { recommend: 'N' } : { category, color }
    // 빠르게 탭을 옮기면 먼저 보낸 요청의 응답이 나중에 도착할 수 있다. 그 결과가 새 목록을 덮지 않게 isStale로 버린다
    let isStale = false
    itemsApi.getItems(filter).then(
      (list) => { if (!isStale) setDone({ key, load: { kind: 'ok', list } }) },
      (e) => {
        if (isStale) return
        setDone({ key, load: { kind: 'error', message: errorText(e) } })
        // 로그인이 풀렸으면(401) 세션이 끝난 것이라 로그인 화면으로 보낸다. 끝나면 옷장으로 돌아온다 (API_CONVENTION 3장)
        if (e instanceof ApiError && e.status === 401) toLogin('/closet')
      },
    )
    return () => { isStale = true }
  }, [key, view, category, color])

  /** 서버 목록에는 없는 색 이름이 올 일은 없다(서버가 18색으로 맞춤). 칩은 앱의 18색을 전부 보여 준다 (11/27) */
  const colors = Object.keys(COLORS)
  const items = load.kind === 'ok' ? load.list.items : []
  const total = load.kind === 'ok' ? load.list.totalCount : 0
  // 목록 바로 위에 보여 주는 개수. 서버가 필터를 적용한 뒤의 개수(total_count)다
  const count = load.kind === 'loading' ? '불러오는 중이에요' : load.kind === 'error' ? '' : view === 'ex' ? `추천에서 뺀 옷 ${total}벌` : `총 ${total}벌`
  const open = (item: ClosetListItem) => openClosetItem(item, reload)

  /** 불러오기 실패·로딩 자리. 목록 대신 보여 준다 */
  const status = load.kind === 'error' ? (
    <div className="empty span-all">{load.message}<br />
      <button className="btn mt8" onClick={reload}>다시 불러오기</button>
    </div>
  ) : load.kind === 'loading' ? <div className="empty span-all">불러오는 중이에요</div> : null

  return (
    <section className="screen on" id="s-closet">
      <div className="head"><div className="h1row"><h1>My <i>Wardrobe</i></h1><button className="addbtn" onClick={() => nav('/upload')}><Plus />옷 추가</button></div></div>
      <div className="pad">
        <div className="seg" id="c-seg">
          <button className={view === 'items' ? 'on' : ''} onClick={() => setClosetView('items')}>내 옷</button>
          <button className={view === 'ex' ? 'on' : ''} onClick={() => setClosetView('ex')}>추천 제외</button>
        </div>
        {view === 'items' ? (
          <div>
            {/* 종류 칩: 줄이 길면 좌우로 넘긴다 */}
            <div className="scroller ccat" aria-label="종류">
              {['전체', ...CATS].map((t) => <button key={t} className={`pill ${t === (category ?? '전체') ? 'on' : ''}`} aria-pressed={t === (category ?? '전체')} onClick={() => setClosetTab(t)}>{t}</button>)}
            </div>
            <div className="scroller csort" aria-label="정렬">
              {SORTS.map((s, i) => <button key={s} className={`pill ${i === S.cSort ? 'on' : ''}`} aria-pressed={i === S.cSort}
                onClick={() => READY_SORTS.includes(i) ? setClosetSort(i) : toast(`'${s}' 정렬은 준비 중이에요`)}>{s}</button>)}
            </div>
            <div className="scroller" aria-label="색으로 거르기">
              <button className={`pill ${S.cColor ? '' : 'on'}`} onClick={() => setClosetColor(null)}>모든 색</button>
              {colors.map((c) => <button key={c} className={`pill ${S.cColor === c ? 'on' : ''}`} onClick={() => setClosetColor(c)}><i style={{ background: COLORS[c] }} />{c}</button>)}
            </div>
            {/* 개수 안내는 제목 밑이 아니라 지금 보는 목록 바로 위에 둠 */}
            <p className="ccount" id="c-count">{count}</p>
            <div className="grid3 cgrid">
              {status ?? (items.length ? items.map((i) => (
                <div className="card" key={i.id} onClick={() => open(i)}>
                  <Photo item={i} />
                  <p className="t">{i.name}</p>
                </div>
              )) : <div className="empty span-all">조건에 맞는 옷이 없어요</div>)}
            </div>
          </div>
        ) : (
          <div>
            <p className="note mt16">여기 있는 옷은 오늘의 코디 추천에 넣지 않아요</p>
            <p className="ccount" id="c-count">{count}</p>
            <div className="mt8">
              {status ?? (items.length ? items.map((i) => (
                <div className="erow" key={i.id} onClick={() => open(i)}>
                  <button className="ph" aria-label={`${i.name ?? '옷'} 크게 보기`}>
                    {i.previewUrl && <img src={i.previewUrl} alt="" />}
                  </button>
                  <p>{i.name}</p>
                  {/* 추천 제외를 바꾸는 API는 아직 연결하지 않았다. 서버 옷은 앱의 가짜 데이터(S.items)가 아니라서 로컬로도 바꿀 수 없다 */}
                  {/* 행 전체가 상세를 여는 버튼이라, 이 버튼을 눌렀을 때는 상세가 같이 열리지 않게 클릭을 위로 올리지 않는다 */}
                  <button className="btn" onClick={(e) => { e.stopPropagation(); toast('다시 추천받기는 준비 중이에요') }}>다시 추천받기</button>
                </div>
              )) : <div className="empty">추천에서 뺀 옷이 없어요</div>)}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
