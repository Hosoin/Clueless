// 내 코디 부탁 고치기 창의 내용 (코디 부탁 보기의 [부탁 고치기]). 여는 함수는 src/sheets.tsx의 askEditSheet
// 12/3 팀 정책(이슈 #181): 작성자는 보낸 부탁을 고칠 수 있다. 첫 조합이 오기 전에는 후보 옷도 바꿀 수 있고, 온 뒤에는 후보가 고정된다.
//   후보가 고정돼도 제목·메모는 고칠 수 있다. 입을 날은 마감 기준이고 고쳐도 마감이 늘어나면 안 돼서 이 창에서는 고치지 않는다
// 아직 API가 없어 useMockStore의 updateAsk를 부른다. API가 생기면 PATCH /api/community/outfit-requests/{id}로 바꾼다
import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { CheckIc } from './Icons'
import type { Ask } from '../data/types'
import { useMockStore } from '../stores/mock'
import { closeAll, toast } from '../ui'
import { isHiddenCand } from '../rules'

/** 제목·상황·메모 최대 글자 수 (부탁 쓰기 CommunityAskWrite.tsx와 같은 기준: 정책 #181 제목 100자·메모 200자, 상황은 칩 이름 길이에 맞춘 10자) */
const TITLE_MAX = 100
const SIT_MAX = 10
const NOTE_MAX = 200

/** 부탁 고치기 창: 제목(필수)·상황·메모, 조합이 아직 없으면 후보 옷(친구에게 보여 줄 옷 중 1벌 이상).
 *  [저장]은 제목이 비었거나 후보가 비면 꺼진다 */
export function AskEdit({ ask }: { ask: Ask }) {
  const { items, shared, updateAsk } = useMockStore(useShallow((s) => ({ items: s.items, shared: s.shared, updateAsk: s.updateAsk })))
  const [q, setQ] = useState(ask.q), [sit, setSit] = useState(ask.sit), [note, setNote] = useState(ask.note)
  // 숨긴 옷(내가 비공개로 돌리거나 지운 옷)은 고르기 칸에서 빼고, 저장할 때 원래 후보 기록에는 그대로 남긴다
  // (12/3 코디 부탁 정책: 비공개 옷은 고를 수 없고, 원본 옷의 공개 철회·삭제는 후보 고정의 예외라 정보만 숨긴다)
  const hiddenCands = ask.cands.filter((x) => isHiddenCand(items, shared, x))
  const [cands, setCands] = useState(() => ask.cands.filter((x) => !hiddenCands.includes(x)))
  // 조합이 하나라도 왔으면 후보는 고정 (정책 #181)
  const locked = ask.props.length > 0
  // 후보로 고를 수 있는 옷: 친구에게 보여 줄 옷만 (정책: 비공개 옷은 선택할 수 없음)
  const pool = items.filter((it) => shared.has(it.id))
  const ok = !!q.trim() && cands.length > 0
  const save = () => {
    if (!updateAsk(ask.id, { q, sit: sit.trim(), note: note.trim(), ...(locked ? {} : { cands: [...cands, ...hiddenCands] }) })) return toast('부탁을 고치지 못했어요')
    closeAll(); toast('부탁을 고쳤어요')
  }
  return (
    <>
      <h3>부탁 고치기</h3><p>친구들에게 보이는 내용을 고칠 수 있어요</p>
      <label className="field2"><span>제목</span><input maxLength={TITLE_MAX} value={q} onChange={(e) => setQ(e.target.value)} placeholder="예: 연말 모임, 뭐 입지?" /></label>
      <label className="field2"><span>상황 (선택)</span><input maxLength={SIT_MAX} value={sit} onChange={(e) => setSit(e.target.value)} placeholder="예: 모임, 하객, 면접" /></label>
      <label className="field2"><span>친구에게 한마디 (선택)</span><textarea maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} placeholder="예: 너무 튀지 않게!" /></label>
      <p className="ae-k">후보 옷 {cands.length}벌{hiddenCands.length > 0 && ` · 숨긴 옷 ${hiddenCands.length}벌`}</p>
      {locked ? <p className="ae-note">조합이 도착해서 후보 옷은 바꿀 수 없어요</p> : (
        <div className="cm-grid ae-grid">{pool.map((it) => {
          const on = cands.includes(it.id)
          return (
            <button key={it.id} className={`cm-tile sel ${on ? 'on' : ''}`} aria-pressed={on} aria-label={it.name}
              onClick={() => setCands((list) => (list.includes(it.id) ? list.filter((x) => x !== it.id) : [...list, it.id]))}>
              {it.img ? <img src={it.img} alt="" /> : <span className="ph-txt">{it.name}</span>}
              <span className="ck"><CheckIc /></span>
            </button>
          )
        })}</div>
      )}
      <button className="btn solid full mt16" disabled={!ok} onClick={save}>저장</button>
    </>
  )
}
