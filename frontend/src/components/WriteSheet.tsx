// 내 OOTD 글 수정 창의 내용 (글 보기의 [수정]). 여는 함수는 src/sheets.tsx의 writeSheet
// 12/2 친구 개편: 새 글은 커뮤니티의 '오늘 코디 올리기'(CommunityOotd.tsx)로만 올린다. 그래서 이 창은 글 수정만 한다.
// 12/4 OOTD API 연결: PATCH /api/community/posts/{id} (multipart). 바꾼 것만 보낸다(설명만, 사진만, 둘 다). 사진을 빼는 기능은 없다(명세)
// 공개 범위(전체 공개·팔로워만)와 챌린지 참여는 없앴다: 글은 늘 친구에게만 보이고 챌린지는 커뮤니티에서 빠졌다
import { useEffect, useRef, useState } from 'react'
import { CAPTION_MAX, charCount } from '../api/ootd'
import { shrinkPostPhoto } from '../image'
import type { OotdPostView } from '../queries/ootd'
import { useUpdatePost } from '../queries/ootd'
import { askPermission, closeAll, toast } from '../ui'

/** 글 수정 창의 내용: 사진과 설명을 고친다 (12/3, 정책 #180: 사진·본문 모두 수정 가능).
 *  - [사진 바꾸기]로 새 사진을 고르면 미리 보여 주고, 저장할 때 비율 그대로 긴 변 1280px JPEG로 줄여 글의 사진을 바꾼다(image.ts shrinkPostPhoto)
 *  - 설명은 공백만으로는 저장할 수 없어(정책) 비우면 [저장]이 꺼진다. 500자(글자 수 기준)까지
 *  - 아무것도 안 바꿨으면 서버에 보내지 않고 닫는다. 보내는 동안 [저장]을 막는다
 *  - 저장하지 않고 닫으면 새로 고른 사진의 메모리(blob 주소)를 돌려준다
 *  창을 여는 함수 writeSheet는 src/sheets.tsx에 있다 (코드 리뷰 29번) */
export function Write({ edit }: { edit: OotdPostView }) {
  const update = useUpdatePost()
  const [cap, setCap] = useState(edit.caption)
  // 새로 고른 사진: 보낼 파일과 미리보기 blob 주소. 안 바꿨으면 null
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null)
  const file = useRef<HTMLInputElement>(null)
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url) }, [photo])
  const pick = (f?: File) => {
    if (!f) return
    setPhoto({ file: f, url: URL.createObjectURL(f) })
  }
  const tooLong = charCount(cap) > CAPTION_MAX
  const changed = cap !== edit.caption || !!photo
  // 사진을 줄이는 중인지 (보내기 전 잠깐)
  const [shrinking, setShrinking] = useState(false)
  const busy = shrinking || update.isPending
  const save = async () => {
    if (!cap.trim() || tooLong || busy) return
    if (!changed) { closeAll(); return }
    let small: File | undefined
    if (photo) { setShrinking(true); small = await shrinkPostPhoto(photo.file).finally(() => setShrinking(false)) }
    update.mutate(
      { postId: edit.postId, ...(cap !== edit.caption ? { caption: cap } : {}), ...(small ? { photo: small } : {}) },
      { onSuccess: () => { closeAll(); toast('글을 수정했어요') } },
    )
  }
  return (
    <>
      <h3>글 수정</h3><p>친구들에게 보이는 사진과 설명을 고칠 수 있어요</p>
      <div className="wr-photo">
        <img src={photo?.url ?? edit.imageUrl} alt="글 사진" style={{ objectPosition: '50% 40%' }} />
        <button className="btn" onClick={() => askPermission('photos', () => file.current?.click(), '사진을 바꾸려면 사진 보관함과 파일에 접근해야 해요. 고른 사진만 올라가요.')}>사진 바꾸기</button>
      </div>
      <input type="file" ref={file} accept="image/*" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} />
      <label className="field2"><span>설명</span><textarea maxLength={CAPTION_MAX * 2} placeholder="이 코디 이야기를 적어 주세요" value={cap} onChange={(e) => setCap(e.target.value)} /></label>
      {tooLong && <p className="note">설명은 {CAPTION_MAX}자까지 쓸 수 있어요</p>}
      <button className="btn solid full" disabled={!cap.trim() || tooLong || busy} onClick={() => { void save() }}>{busy ? '저장하는 중' : '저장'}</button>
    </>
  )
}
