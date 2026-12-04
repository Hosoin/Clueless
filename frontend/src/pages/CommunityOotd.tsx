// 오늘 코디 올리기: 착용 사진 한 장과 한 줄 설명으로 친구들에게 올린다 (담당: C)
// - 사진은 [앨범에서 고르기]로 한 장 꼭 붙인다. 사진과 설명이 다 있어야 [올리기]가 켜진다
//   (팀 정책 이슈 #180: 사진 정확히 1장(5MB 이하)과 공백이 아닌 본문(500자 이하)이 모두 필수, 12/3)
// - 사진은 올리기 전에 비율 그대로 긴 변 1280px JPEG로 줄인다(12/4). 줄인 뒤에도 5MB가 넘으면 보내지 않고 알린다. 서버도 같은 기준으로 다시 검사한다
// - 입은 옷은 넣지 않는다 (12/2): 처음에는 입은 기록의 옷을 불러와 글에 붙였는데, 오늘 기록이 없으면 어제 옷이 들어가는 등 어색했고
//   테이블 초안에도 글과 옷을 잇는 칸이 없어서 뺐다. 글 보기에도 입은 옷은 보이지 않는다
// - 올리면 커뮤니티 '오늘의 친구들' 맨 앞과 MY의 '내 OOTD'에 내 글로 보인다. 글은 늘 친구에게만 보여 공개 범위를 고르지 않는다
// - 12/4 OOTD API 연결: POST /api/community/posts (multipart: caption·photo). 서버가 사진을 다시 검사해서(실제 이미지인지, 5 MiB)
//   사진이 아니면 415, 너무 크면 413 문구를 알린다. 보내는 동안 [올리기]를 막는다(같은 요청을 다시 보내면 글이 하나 더 생김)
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Back } from '../components/Icons'
import { CAPTION_MAX, charCount } from '../api/ootd'
import { shrinkPostPhoto } from '../image'
import { useCreatePost } from '../queries/ootd'
import { askPermission, toast } from '../ui'

/** 오늘 코디 올리기 화면 */
export default function CommunityOotd() {
  const nav = useNavigate()
  const create = useCreatePost()
  const file = useRef<HTMLInputElement>(null)
  // 고른 사진: 보낼 파일과 미리보기 blob 주소
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null)
  const [line, setLine] = useState('')
  // 사진을 바꾸거나 화면을 나가면 미리보기 메모리를 돌려준다 (서버에 올린 뒤에는 서버 사진을 쓰므로 blob 주소가 필요 없다)
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url) }, [photo])
  const pick = (f?: File) => {
    if (!f) return
    setPhoto({ file: f, url: URL.createObjectURL(f) })
  }
  // 설명은 글자(코드 포인트) 수로 500자까지 (서버와 같은 기준. 입력칸 maxLength는 이모지를 2로 세서 넉넉히 두고 여기서 막는다)
  const tooLong = charCount(line) > CAPTION_MAX
  // 사진을 줄이는 중인지 (보내기 전 잠깐. 이때도 버튼을 막아 두 번 올라가지 않게)
  const [shrinking, setShrinking] = useState(false)
  const busy = shrinking || create.isPending
  const ok = !!photo && !!line.trim() && !tooLong && !busy
  const post = async () => {
    if (!photo || !line.trim() || tooLong || busy) return // 버튼이 꺼져 있어 오지 않지만, 사진·설명이 없는 글은 올리지 않는다
    // 사진은 비율 그대로 긴 변 1280px JPEG로 줄여 보낸다 (image.ts shrinkPostPhoto). 원본은 5MB를 넘어도 고를 수 있다
    setShrinking(true)
    const small = await shrinkPostPhoto(photo.file).finally(() => setShrinking(false))
    // 입은 옷은 넣지 않는다 (위 파일 설명). 설명은 서버가 앞뒤 공백을 지우지 않아 적은 그대로 보낸다
    create.mutate({ caption: line, photo: small }, { onSuccess: () => { nav('/community', { replace: true }); toast('친구들에게 올렸어요') } })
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
            <div className="cm-shot"><img src={photo.url} alt="고른 사진" /></div>
            <div className="cm-shot-acts">
              <button className="link" onClick={() => file.current?.click()}>다른 사진</button>
              <button className="link" onClick={() => setPhoto(null)}>빼기</button>
            </div>
          </>
        ) : (
          <button className="btn solid full" onClick={() => askPermission('photos', () => file.current?.click(), '착용 사진을 붙이려면 사진 보관함과 파일에 접근해야 해요. 고른 사진만 올라가요.')}>앨범에서 고르기</button>
        )}
        <label className="field2 mt16"><span>설명</span>
          <textarea maxLength={CAPTION_MAX * 2} value={line} onChange={(e) => setLine(e.target.value)} placeholder="예: 출근길 바람 막으려고 코트 꺼냄" /></label>
        {tooLong && <p className="note">설명은 {CAPTION_MAX}자까지 쓸 수 있어요</p>}
      </div>
      {/* [올리기] 줄은 화면(section)에 바로 둔다: 내용이 짧아도 하단 탭 바로 위에 붙게 (luxe.css의 .cm-dock, 12/2) */}
      <div className="row2 cm-dock"><button className="btn solid" disabled={!ok} onClick={() => { void post() }}>{busy ? '올리는 중' : '올리기'}</button></div>
    </section>
  )
}
