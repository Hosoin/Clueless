// 오늘 코디 올리기: 입은 기록의 옷을 불러와 사진 한 장과 한 줄 설명으로 친구들에게 올린다 (담당: C)
// - 옷은 오늘 입은 기록, 없으면 가장 최근 입은 기록을 쓴다 (useMockStore의 history. 홈의 '이 코디로 입을래요'가 남김)
// - 사진은 [앨범에서 고르기]로 한 장 꼭 붙인다. 사진과 한 줄이 다 있어야 [올리기]가 켜진다
//   (12/2: 처음에는 사진을 고르지 않으면 첫 번째 옷 사진을 썼는데, 커뮤니티 테이블 초안 ootd_posts가 사진·본문을 필수로 해서 맞춤)
// - 올리면 커뮤니티 '오늘의 친구들' 맨 앞과 MY의 '내 OOTD'에 내 글로 보인다. 글은 늘 친구에게만 보여 공개 범위를 고르지 않는다
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useShallow } from 'zustand/react/shallow'
import { Back } from '../components/Icons'
import { todayDateKey } from '../data/dates'
import type { Item } from '../data/types'
import { dayLabel, findItem, hexOf } from '../rules'
import { useMockStore } from '../stores/mock'
import { useSessionStore } from '../stores/session'
import { askPermission, toast } from '../ui'

/** 한 줄 설명 최대 글자 수 (피드 카드 제목이 두 줄을 넘지 않게) */
const LINE_MAX = 40

/** 오늘 코디 올리기 화면 */
export default function CommunityOotd() {
  const nav = useNavigate()
  const { items, history, createPost } = useMockStore(useShallow((s) => ({ items: s.items, history: s.history, createPost: s.createPost })))
  const handle = useSessionStore((s) => s.me.handle)
  const file = useRef<HTMLInputElement>(null)
  const [photo, setPhoto] = useState<string | null>(null) // 고른 사진의 blob 주소
  const [line, setLine] = useState('')
  // 올리지 않고 나가면 고른 사진의 메모리를 돌려준다. 올린 사진은 글이 계속 쓰므로 posted로 막는다
  const posted = useRef(false)
  useEffect(() => () => { if (photo && !posted.current) URL.revokeObjectURL(photo) }, [photo])
  // 오늘 입은 기록, 없으면 가장 최근 기록 (달력 표시용으로 옮긴 기록 visible:false는 뺀다)
  const today = todayDateKey()
  const records = history.filter((h) => h.visible !== false)
  const rec = records.find((h) => h.date === today) ?? [...records].sort((a, b) => b.date.localeCompare(a.date))[0]
  const worn = rec ? rec.ids.map((id) => findItem(items, id)).filter((it): it is Item => !!it) : []
  const pick = (f?: File) => { if (!f) return; if (photo) URL.revokeObjectURL(photo); setPhoto(URL.createObjectURL(f)) }
  const post = () => {
    const text = line.trim(); if (!text || !worn.length) return
    if (!photo) return // 버튼이 꺼져 있어 오지 않지만, 사진 없는 글은 올리지 않는다
    posted.current = true
    createPost({ mine: true, user: handle, img: photo, pos: '50% 40%', min: 0, ago: '방금', likes: 0, cmts: 0,
      t: text.slice(0, 26), body: text, wear: worn.map((it) => [it.name, hexOf(it), it.id, 'same']), cmList: [] })
    nav('/community', { replace: true }); toast('친구들에게 올렸어요')
  }
  return (
    <section className="screen on" id="s-ootd">
      <button className="backrow" onClick={() => nav(-1)}><Back />뒤로</button>
      <div className="head pt4">
        <h2 className="cm-title">오늘 코디를<br />한 줄로 남겨 볼까요</h2>
        <p className="sub">착용 사진 한 장과 한 줄을 남겨 주세요</p>
      </div>
      <div className="pad">
        {!worn.length ? (
          <div className="empty">아직 입은 기록이 없어요<br />홈에서 [이 코디로 입을래요]를 누르면 여기서 올릴 수 있어요
            <button className="btn cta" onClick={() => nav('/')}>홈으로</button></div>
        ) : (
          <>
            <input type="file" ref={file} accept="image/*" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} />
            {photo ? (
              <>
                <div className="cm-shot"><img src={photo} alt="고른 사진" /></div>
                <div className="cm-shot-acts">
                  <button className="link" onClick={() => file.current?.click()}>다른 사진</button>
                  <button className="link" onClick={() => { URL.revokeObjectURL(photo); setPhoto(null) }}>빼기</button>
                </div>
              </>
            ) : (
              <button className="btn solid full" onClick={() => askPermission('photos', () => file.current?.click(), '착용 사진을 붙이려면 사진 보관함과 파일에 접근해야 해요. 고른 사진만 올라가요.')}>앨범에서 고르기</button>
            )}
            <p className="cm-sublabel">{rec && rec.date === today ? '오늘' : dayLabel(rec!.date)} 입은 옷</p>
            <div className="cm-worn">{worn.map((it) => <div key={it.id} className="cm-tile">{it.img && <img src={it.img} alt={it.name} />}</div>)}</div>
            <label className="field2 mt16"><span>한 줄 설명</span>
              <input maxLength={LINE_MAX} value={line} onChange={(e) => setLine(e.target.value)} placeholder="예: 출근길 바람 막으려고 코트 꺼냄" /></label>
            <div className="row2 cm-dock"><button className="btn solid" disabled={!photo || !line.trim()} onClick={post}>올리기</button></div>
          </>
        )}
      </div>
    </section>
  )
}
