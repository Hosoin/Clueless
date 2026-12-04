// 친구에게 보여 줄 옷: 내 옷 중 친구가 볼 수 있는 옷을 고른다 (담당: C)
// - 들어오는 곳: 커뮤니티 첫 화면 위쪽의 옷걸이 버튼, 코디 부탁 쓰기에서 공개한 옷이 없을 때 [보여 줄 옷 고르기]
// - 친구가 돼도 옷장 전체가 자동으로 보이지 않는다. 여기서 고른 옷만 친구가 볼 수 있고, 코디 부탁의 후보로도 이 옷만 쓸 수 있다
// - 12/4 서버 연결 (BE #229): 서버 옷장(종류별 목록, useItemsByCategory)의 shareYn으로 그리고, 누르는 즉시
//   PATCH /api/closet/items/{id} { shareYn: 'Y' | 'N' }로 저장한다(useSetShared). 새로 등록한 옷은 서버에서 늘 비공개로 시작한다
// - 진행 중인 코디 부탁(입을 날이 오늘 이후, 취소 안 됨)의 후보 옷은 공개·비공개를 바꿀 수 없다(409, 정책 #181).
//   그때는 '진행 중인 코디 부탁의 후보라 바꿀 수 없어요'를 알린다
// - [모두 선택]·[모두 해제]: 한꺼번에 바꾸는 API가 없어 바꿀 옷만 하나씩 보낸다. 바꾸지 못한 옷이 있으면 몇 벌인지 한 번만 알린다
// - 서버가 shareYn을 주지 않으면(BE #229 전의 예전 서버) 공개 여부를 모르니 고를 수 없다고 안내한다
// - 캘린더·저장 코디에서 쓰는 옷을 비공개로 바꿀 때의 사용처 안내는 BE가 아직 없어(#229 '후속 범위') 하지 않는다
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Back, CheckIc } from '../components/Icons'
import { errorText } from '../api/error'
import { useItemsByCategory, useSetShared } from '../queries/items'
import { toast } from '../ui'

/** 친구에게 보여 줄 옷 화면 */
export default function CommunityShare() {
  const nav = useNavigate()
  const closet = useItemsByCategory()
  const setShared = useSetShared()
  // 지금 바꾸는 중인 옷 id들 (같은 옷을 두 번 보내지 않게, 그 칸을 흐리게)
  const [pending, setPending] = useState<Set<string>>(new Set())
  // 종류 거르기('전체' 또는 종류 이름). 이 화면에서만 써서 useState에 둔다
  const [cat, setCat] = useState('전체')
  const groups = (closet.data ?? []).filter(([, list]) => list.length > 0)
  const all = groups.flatMap(([, list]) => list)
  const cats = ['전체', ...groups.map(([c]) => c)]
  const list = cat === '전체' ? all : (groups.find(([c]) => c === cat)?.[1] ?? [])
  const count = all.filter((it) => it.isShared === true).length
  // 서버가 공개 여부를 주는지 (주지 않으면 null이라 모름)
  const known = all.every((it) => it.isShared === true || it.isShared === false)
  // 지금 보이는 옷이 모두 공개면 '모두 해제', 아니면 '모두 선택'
  const allOn = list.length > 0 && list.every((it) => it.isShared === true)

  /** 옷들의 공개 여부를 바꾼다. 이미 그 값인 옷은 보내지 않는다. 실패한 옷이 있으면 이유와 수를 한 번 알린다 */
  const change = async (ids: string[], shared: boolean) => {
    const targets = ids.filter((id) => !pending.has(id))
    if (!targets.length) return
    setPending((p) => new Set([...p, ...targets]))
    // 한 벌씩 차례로 보낸다 (서버가 옷마다 부탁 잠금을 따로 검사해서, 한꺼번에 보내면 순서가 꼬일 수 있다)
    const failed: unknown[] = []
    for (const id of targets) {
      try { await setShared.mutateAsync({ id, shared }) } catch (e) { failed.push(e) }
    }
    setPending((p) => { const n = new Set(p); targets.forEach((id) => n.delete(id)); return n })
    if (!failed.length) return
    const first = failed[0]
    toast(targets.length === 1 ? errorText(first) : `${failed.length}벌은 바꾸지 못했어요. ${errorText(first)}`)
  }

  return (
    <section className="screen on" id="s-share">
      <button className="backrow" onClick={() => nav(-1)}><Back />뒤로</button>
      <div className="head pt4">
        <h2 className="cm-title">친구에게 보여 줄 옷</h2>
        <p className="sub">고른 옷만 친구가 볼 수 있고, 코디 부탁의 후보로 쓸 수 있어요{known && all.length > 0 && <> · <b>{count}벌</b></>}</p>
      </div>
      {!closet.data ? (
        <div className="pad">{closet.isError
          ? <div className="empty">{errorText(closet.error)}<br /><button className="btn mt8" onClick={() => void closet.refetch()}>다시 불러오기</button></div>
          : <p className="note">불러오는 중이에요</p>}</div>
      ) : !all.length ? (
        <div className="pad"><div className="empty">옷장에 옷이 아직 없어요<br /><button className="btn cta solid" onClick={() => nav('/upload')}>옷 등록하기</button></div></div>
      ) : !known ? (
        /* 서버가 공개 여부를 주지 않는다 (BE #229 전의 예전 서버) */
        <div className="pad"><p className="empty">아직 공개 설정을 쓸 수 없어요<br />잠시 후 다시 시도해 주세요</p></div>
      ) : (
        <>
          <div className="tabs cm-tabs left">{cats.map((c) => <button key={c} className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>{c}</button>)}</div>
          <div className="pad">
            <div className="cm-count"><span>{list.length}벌</span>
              <button className="link" disabled={pending.size > 0} onClick={() => { void change(list.filter((it) => it.isShared !== !allOn).map((it) => it.id), !allOn) }}>{allOn ? '모두 해제' : '모두 선택'}</button></div>
            <div className="cm-grid">
              {list.map((it) => {
                const on = it.isShared === true, name = it.name ?? '이름 없는 옷', busy = pending.has(it.id)
                return (
                  <button key={it.id} className={`cm-tile sel ${on ? 'on' : 'mute'}`} aria-pressed={on} aria-label={`${name} ${on ? '공개' : '비공개'}`}
                    disabled={busy} style={busy ? { opacity: 0.5 } : undefined} onClick={() => { void change([it.id], !on) }}>
                    {it.previewUrl ? <img src={it.previewUrl} alt="" /> : <span className="ph-txt">{name}</span>}
                    <span className="ck"><CheckIc /></span>
                  </button>
                )
              })}
            </div>
          </div>
        </>
      )}
    </section>
  )
}
