// 친구에게 보여 줄 옷: 내 옷 중 친구가 볼 수 있는 옷을 고른다 (담당: C)
// - 들어오는 곳: 커뮤니티 첫 화면 위쪽의 옷걸이 버튼
// - 친구가 돼도 옷장 전체가 자동으로 보이지 않는다. 여기서 고른 옷만 친구 프로필의 '옷장'에 보인다 (커뮤니티 목업 결정)
// - 누르는 즉시 저장한다 (useMockStore의 shared, 서버 closet_items.share_yn에 해당). 새로 등록한 옷은 늘 비공개로 시작한다
//   ('새로 등록한 옷도 보여 주기' 스위치는 테이블 초안에 저장할 칸이 없어 12/2에 뺐다)
// - 내 옷은 홈 코디 줄과 같은 가짜 옷(useMockStore의 items)이다. 커뮤니티 API가 생기면 서버 옷장으로 바꾼다
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useShallow } from 'zustand/react/shallow'
import { Back, CheckIc } from '../components/Icons'
import { CATS } from '../data/seed'
import { useMockStore } from '../stores/mock'

/** 친구에게 보여 줄 옷 화면 */
export default function CommunityShare() {
  const nav = useNavigate()
  const { items, shared, setShared } = useMockStore(useShallow((s) => ({
    items: s.items, shared: s.shared, setShared: s.setShared,
  })))
  // 종류 거르기('전체' 또는 종류 이름). 이 화면에서만 써서 useState에 둔다
  const [cat, setCat] = useState('전체')
  const cats = ['전체', ...CATS.filter((c) => items.some((it) => it.cat === c))]
  const list = cat === '전체' ? items : items.filter((it) => it.cat === cat)
  const count = items.filter((it) => shared.has(it.id)).length
  // 지금 보이는 옷이 모두 공개면 '모두 해제', 아니면 '모두 선택'
  const allOn = list.length > 0 && list.every((it) => shared.has(it.id))
  return (
    <section className="screen on" id="s-share">
      <button className="backrow" onClick={() => nav(-1)}><Back />뒤로</button>
      <div className="head pt4">
        <h2 className="cm-title">친구에게 보여 줄 옷</h2>
        <p className="sub">고른 옷만 친구가 볼 수 있어요 · <b>{count}벌</b></p>
      </div>
      <div className="tabs cm-tabs left">{cats.map((c) => <button key={c} className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>{c}</button>)}</div>
      <div className="pad">
        <div className="cm-count"><span>{list.length}벌</span><button className="link" onClick={() => setShared(list.map((it) => it.id), !allOn)}>{allOn ? '모두 해제' : '모두 선택'}</button></div>
        <div className="cm-grid">
          {list.map((it) => {
            const on = shared.has(it.id)
            return (
              <button key={it.id} className={`cm-tile sel ${on ? 'on' : 'mute'}`} aria-pressed={on} aria-label={`${it.name} ${on ? '공개' : '비공개'}`} onClick={() => setShared([it.id], !on)}>
                {it.img ? <img src={it.img} alt="" /> : <span className="ph-txt">{it.name}</span>}
                <span className="ck"><CheckIc /></span>
              </button>
            )
          })}
        </div>
      </div>
    </section>
  )
}
