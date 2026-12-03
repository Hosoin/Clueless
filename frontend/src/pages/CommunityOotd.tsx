// 오늘 코디 올리기: 착용 사진 한 장과 한 줄 설명으로 친구들에게 올린다 (담당: C)
// - 사진은 [앨범에서 고르기]로 한 장 꼭 붙인다. 사진과 설명이 다 있어야 [올리기]가 켜진다
//   (팀 정책 이슈 #180: 사진 정확히 1장(5MB 이하)과 공백이 아닌 본문(500자 이하)이 모두 필수, 12/3)
// - 5MB가 넘는 사진은 붙이지 않고 알린다. 서버도 같은 기준으로 다시 검사한다
// - 입은 옷은 넣지 않는다 (12/2): 처음에는 입은 기록의 옷을 불러와 글에 붙였는데, 오늘 기록이 없으면 어제 옷이 들어가는 등 어색했고
//   테이블 초안에도 글과 옷을 잇는 칸이 없어서 뺐다. 글 보기에도 입은 옷은 보이지 않는다
// - 올리면 커뮤니티 '오늘의 친구들' 맨 앞과 MY의 '내 OOTD'에 내 글로 보인다. 글은 늘 친구에게만 보여 공개 범위를 고르지 않는다
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Back } from '../components/Icons'
import { useMockStore } from '../stores/mock'
import { useSessionStore } from '../stores/session'
import { askPermission, toast } from '../ui'

/** 설명(본문) 최대 글자 수 (팀 정책 #180: 500자. 예전에는 피드 카드 제목에 맞춰 40자였다) */
const LINE_MAX = 500
/** 사진 최대 용량 (팀 정책 #180: 5MB). 정확한 바이트 기준은 BE와 협의 전이라 5×1024×1024로 둔다 */
const PHOTO_MAX = 5 * 1024 * 1024

/** 오늘 코디 올리기 화면 */
export default function CommunityOotd() {
  const nav = useNavigate()
  const createPost = useMockStore((s) => s.createPost)
  const handle = useSessionStore((s) => s.me.handle)
  const file = useRef<HTMLInputElement>(null)
  const [photo, setPhoto] = useState<string | null>(null) // 고른 사진의 blob 주소
  const [line, setLine] = useState('')
  // 올리지 않고 나가면 고른 사진의 메모리를 돌려준다. 올린 사진은 글이 계속 쓰므로 posted로 막는다
  const posted = useRef(false)
  useEffect(() => () => { if (photo && !posted.current) URL.revokeObjectURL(photo) }, [photo])
  const pick = (f?: File) => {
    if (!f) return
    if (f.size > PHOTO_MAX) return toast('사진은 5MB까지 올릴 수 있어요')
    if (photo) URL.revokeObjectURL(photo); setPhoto(URL.createObjectURL(f))
  }
  const post = () => {
    const text = line.trim()
    if (!photo || !text) return // 버튼이 꺼져 있어 오지 않지만, 사진·설명이 없는 글은 올리지 않는다
    posted.current = true
    // 입은 옷(wear)은 넣지 않는다 (위 파일 설명)
    createPost({ mine: true, user: handle, img: photo, pos: '50% 40%', min: 0, ago: '방금', likes: 0, cmts: 0,
      t: text.slice(0, 26), body: text, wear: [], cmList: [] })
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
        <label className="field2 mt16"><span>설명</span>
          <textarea maxLength={LINE_MAX} value={line} onChange={(e) => setLine(e.target.value)} placeholder="예: 출근길 바람 막으려고 코트 꺼냄" /></label>
      </div>
      {/* [올리기] 줄은 화면(section)에 바로 둔다: 내용이 짧아도 하단 탭 바로 위에 붙게 (luxe.css의 .cm-dock, 12/2) */}
      <div className="row2 cm-dock"><button className="btn solid" disabled={!photo || !line.trim()} onClick={post}>올리기</button></div>
    </section>
  )
}
