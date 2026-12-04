// 내 코디 부탁 고치기 창의 내용 (코디 부탁 보기의 [부탁 고치기]). 여는 함수는 src/sheets.tsx의 askEditSheet
// 12/4 코디 부탁 API(#219) 연결: PATCH /api/community/outfit-requests/{id}. 바꾼 칸만 보낸다. 받는 친구는 바꿀 수 없다(명세).
// 팀 정책(이슈 #181, 12/4 정정): 마감 전에만 고친다. 제목·상황·메모는 늘 고칠 수 있고, 입을 날·후보 옷은 조합이 한 번도 오기 전에만 바꾼다
//   (서버는 숨겨진 조합까지 세서 409를 줄 수 있다. 그때는 안내하고 상세를 다시 받는다)
// 후보 옷은 서버 옷장(종류별 목록)에서 '친구에게 공개한 옷'(shareYn 'Y', BE #229)만 보여 준다. 공개 여부를 모르면(서버 미배포) 거르지 않는다
import { useRef, useState } from 'react'
import { CheckIc } from './Icons'
import type { RequestDetail, RequestPatch } from '../api/outfitRequests'
import { NOTE_MAX, TITLE_MAX } from '../api/outfitRequests'
import { charCount } from '../api/ootd'
import { useItemsByCategory } from '../queries/items'
import { useUpdateRequest } from '../queries/outfitRequests'
import { todayDateKey } from '../data/dates'
import { wearDayShort } from '../rules'
import { closeAll, toast } from '../ui'

/** 직접 입력하는 상황의 최대 글자 수 (부탁 쓰기와 같은 10자, 칩 이름 길이에 맞춤) */
const SIT_MAX = 10

/** 부탁 고치기 창: 제목(필수)·상황·메모, 조합이 아직 없으면 입을 날과 후보 옷(1벌 이상).
 *  [저장]은 제목이 비었거나 후보가 비거나 글자가 넘치면 꺼진다. 아무것도 안 바꿨으면 보내지 않고 닫는다 */
export function AskEdit({ ask }: { ask: RequestDetail }) {
  const update = useUpdateRequest()
  const [title, setTitle] = useState(ask.title), [sit, setSit] = useState(ask.occasion ?? ''), [note, setNote] = useState(ask.note ?? '')
  const [date, setDate] = useState(ask.targetDate ?? todayDateKey())
  // 지금 후보(옷장 옷 id, 후보 순서대로)
  const origCands = [...ask.items].sort((x, y) => x.position - y.position).map((it) => it.closetItemId)
  const [cands, setCands] = useState(origCands)
  const picker = useRef<HTMLInputElement>(null)
  // 조합이 하나라도 왔으면 입을 날·후보는 고정 (정책 #181)
  const locked = ask.proposalCount > 0
  const closet = useItemsByCategory(!locked)
  const pool = (closet.data ?? []).flatMap(([, list]) => list).filter((it) => it.isShared !== false)
  const today = todayDateKey()
  const ok = !!title.trim() && charCount(title) <= TITLE_MAX && charCount(note) <= NOTE_MAX && cands.length > 0 && !update.isPending
  const save = () => {
    if (!ok) return
    const patch: RequestPatch = {}
    if (title.trim() !== ask.title) patch.title = title.trim()
    const occ = sit.trim()
    if (occ !== (ask.occasion ?? '')) patch.occasion = occ || null
    const nt = note.trim()
    if (nt !== (ask.note ?? '')) patch.note = nt || null
    if (!locked && date !== ask.targetDate) patch.targetDate = date
    if (!locked && cands.join() !== origCands.join()) patch.closetItemIds = cands
    if (!Object.keys(patch).length) { closeAll(); return }
    update.mutate({ requestId: ask.requestId, patch }, { onSuccess: () => { closeAll(); toast('부탁을 고쳤어요') } })
  }
  return (
    <>
      <h3>부탁 고치기</h3><p>친구들에게 보이는 내용을 고칠 수 있어요</p>
      <label className="field2"><span>제목</span><input maxLength={TITLE_MAX * 2} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 연말 모임, 뭐 입지?" /></label>
      <label className="field2"><span>상황 (선택)</span><input maxLength={SIT_MAX} value={sit} onChange={(e) => setSit(e.target.value)} placeholder="예: 모임, 하객, 면접" /></label>
      <label className="field2"><span>친구에게 한마디 (선택)</span><textarea maxLength={NOTE_MAX * 2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="예: 너무 튀지 않게!" /></label>
      {locked ? <p className="ae-note">조합이 도착해서 입을 날과 후보 옷은 바꿀 수 없어요</p> : (
        <>
          {/* 입을 날: 오늘 이후만. 바꾸면 마감(입을 날 다음 날 0시)도 함께 바뀐다 */}
          <p className="ae-k">입을 날</p>
          <div className="chips2 wrap">
            <span className="cm-datechip on">
              {wearDayShort(date)}
              <input ref={picker} type="date" min={today} value={date} aria-label="입을 날 고르기"
                onClick={() => { try { picker.current?.showPicker() } catch { /* 지원하지 않으면 칸을 누른 것으로 열린다 */ } }}
                onChange={(e) => { if (e.target.value && e.target.value >= today) setDate(e.target.value) }} />
            </span>
          </div>
          <p className="ae-k">후보 옷 {cands.length}벌</p>
          {!closet.data ? <p className="note">{closet.isError ? '옷장을 불러오지 못했어요' : '불러오는 중이에요'}</p> : (
            <div className="cm-grid ae-grid">{pool.map((it) => {
              const on = cands.includes(it.id), name = it.name ?? '이름 없는 옷'
              return (
                <button key={it.id} className={`cm-tile sel ${on ? 'on' : ''}`} aria-pressed={on} aria-label={name}
                  onClick={() => setCands((list) => (list.includes(it.id) ? list.filter((x) => x !== it.id) : [...list, it.id]))}>
                  {it.previewUrl ? <img src={it.previewUrl} alt="" /> : <span className="ph-txt">{name}</span>}
                  <span className="ck"><CheckIc /></span>
                </button>
              )
            })}</div>
          )}
        </>
      )}
      <button className="btn solid full mt16" disabled={!ok} onClick={save}>{update.isPending ? '저장하는 중' : '저장'}</button>
    </>
  )
}
