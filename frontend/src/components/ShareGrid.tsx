// 친구에게 보여 줄 옷 고르기 칸 (12/4, BE #229 옷 상세 공개 설정). 두 곳이 같이 쓴다:
//  - '친구에게 보여 줄 옷' 화면(pages/CommunityShare.tsx): 커뮤니티 옷걸이 버튼
//  - 코디 부탁 쓰기 3단계에서 공개한 옷이 없을 때 여는 아래 창(ShareSheet, sheets.tsx의 shareSheet).
//    화면을 옮기지 않고 창으로 열어서, 쓰던 부탁(친구·제목·입을 날·메모)이 사라지지 않는다 (#231 리뷰 1번. 예전에는 화면을 옮겨 다 사라졌다)
// 동작
//  - 서버 옷장(종류별 목록, useItemsByCategory)의 shareYn(isShared)으로 그리고, 옷을 누르면 바로 PATCH { shareYn }으로 저장한다(useSetShared)
//  - [모두 선택]·[모두 해제]: 한꺼번에 바꾸는 API가 없어 바꿀 옷만 한 벌씩 차례로 보낸다(서버가 옷마다 부탁 잠금을 따로 검사).
//    성공한 옷은 바로 캐시에 반영되고(useSetShared), 다 보낸 뒤 옷장 캐시를 한 번만 다시 받는다(#231 리뷰 3번)
//  - 진행 중인 코디 부탁의 후보 옷은 409 → '진행 중인 코디 부탁에 포함된 옷은 공개 설정을 바꿀 수 없어요'(api/items.ts). 실패한 옷이 여럿이면 수를 한 번 알린다.
//    로그인이 풀린 401은 로그인 화면으로 가므로 알리지 않는다(#231 리뷰 4번)
//  - 서버가 shareYn을 주지 않으면(BE #229 전의 예전 서버) 공개 여부를 모르니 고를 수 없다고 안내한다
//  - 캘린더·저장 코디에서 쓰는 옷을 비공개로 바꿀 때의 사용처 안내는 BE가 아직 없어(#229 '후속 범위') 하지 않는다
import { useState } from 'react'
import { CheckIc } from './Icons'
import { errorText } from '../api/error'
import { invalidateItems, useItemsByCategory, useSetShared } from '../queries/items'
import { isUnauthorized } from '../queries/client'
import { go } from '../nav'
import { closeAll, toast } from '../ui'

/** 공개 설정 칸: 종류 탭, '공개 N벌 / M벌'(둘 다 지금 고른 종류 탭 기준)과 [모두 선택·해제], 옷 격자.
 *  모든 상태(격자, 불러오는 중, 옷 없음, 공개 여부 모름)의 바깥을 .share-grid로 감싼다: 아래 창 안에서는 창 자체의 여백이 있어 탭·격자의 여백을 빼려고(luxe.css) */
export function ShareGrid() {
  const closet = useItemsByCategory()
  const setShared = useSetShared()
  // 지금 바꾸는 중인 옷 id들 (같은 옷을 두 번 보내지 않게, 그 칸을 흐리게)
  const [pending, setPending] = useState<Set<string>>(new Set())
  // 종류 거르기('전체' 또는 종류 이름). 이 칸에서만 써서 useState에 둔다
  const [cat, setCat] = useState('전체')
  const groups = (closet.data ?? []).filter(([, list]) => list.length > 0)
  const all = groups.flatMap(([, list]) => list)
  const cats = ['전체', ...groups.map(([c]) => c)]
  const list = cat === '전체' ? all : (groups.find(([c]) => c === cat)?.[1] ?? [])
  // 지금 탭에서 공개한 옷 수 (뒤의 '/ M벌'도 지금 탭의 옷 수라 같은 범위로 센다, #231 재리뷰 2번)
  const count = list.filter((it) => it.isShared === true).length
  // 서버가 공개 여부를 주는지 (주지 않으면 null이라 모름)
  const known = all.every((it) => it.isShared === true || it.isShared === false)
  // 지금 보이는 옷이 모두 공개면 '모두 해제', 아니면 '모두 선택'
  const allOn = list.length > 0 && list.every((it) => it.isShared === true)

  /** 옷들의 공개 여부를 바꾼다. 이미 그 값인 옷은 부르는 쪽이 빼서 넘긴다. 다 보낸 뒤 옷장을 한 번 다시 받고, 실패한 옷이 있으면 이유와 수를 한 번 알린다 */
  const change = async (ids: string[], shared: boolean) => {
    const targets = ids.filter((id) => !pending.has(id))
    if (!targets.length) return
    setPending((p) => new Set([...p, ...targets]))
    const failed: unknown[] = []
    for (const id of targets) {
      try { await setShared.mutateAsync({ id, shared }) } catch (e) { failed.push(e) }
    }
    // 서버 값으로 맞춘 뒤에 칸을 푼다 (그 전에 풀면 잠깐 예전 값이 보였다)
    await invalidateItems()
    setPending((p) => { const n = new Set(p); targets.forEach((id) => n.delete(id)); return n })
    if (!failed.length || isUnauthorized(failed[0])) return
    toast(targets.length === 1 ? errorText(failed[0]) : `${failed.length}벌은 바꾸지 못했어요. ${errorText(failed[0])}`)
  }

  // 아래 세 상태(불러오는 중·옷 없음·공개 여부 모름)도 .share-grid로 감싼다: 아래 창 안에서 여백이 두 번 들어가지 않게 (#231 재리뷰 2 2번)
  if (!closet.data) {
    return <div className="share-grid"><div className="pad">{closet.isError
      ? <div className="empty">{errorText(closet.error)}<br /><button className="btn mt8" onClick={() => void closet.refetch()}>다시 불러오기</button></div>
      : <p className="note">불러오는 중이에요</p>}</div></div>
  }
  if (!all.length) {
    // 창 안에서도 쓰므로 nav()가 아니라 창을 닫고 go()
    return <div className="share-grid"><div className="pad"><div className="empty">옷장에 옷이 아직 없어요<br /><button className="btn cta solid" onClick={() => { closeAll(); go('/upload') }}>옷 등록하기</button></div></div></div>
  }
  if (!known) return <div className="share-grid"><div className="pad"><p className="empty">아직 공개 설정을 쓸 수 없어요<br />잠시 후 다시 시도해 주세요</p></div></div>
  return (
    <div className="share-grid">
      <div className="tabs cm-tabs left">{cats.map((c) => <button key={c} className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>{c}</button>)}</div>
      <div className="pad">
        <div className="cm-count"><span>공개 {count}벌 / {list.length}벌</span>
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
    </div>
  )
}

/** 부탁 쓰기에서 여는 아래 창의 내용: 제목·설명 + 공개 설정 칸 + [다 골랐어요]. 닫으면 부탁 쓰기 3단계로 그대로 돌아간다 */
export function ShareSheet() {
  return (
    <>
      <h3>친구에게 보여 줄 옷</h3><p>공개한 옷만 친구가 볼 수 있고, 코디 부탁의 후보로 쓸 수 있어요</p>
      <ShareGrid />
      <button className="btn solid full mt16" onClick={closeAll}>다 골랐어요</button>
    </>
  )
}
