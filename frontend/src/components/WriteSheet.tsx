// 내 글 수정 창의 내용 (글 보기의 [수정]). 여는 함수는 src/sheets.tsx의 writeSheet
// 12/2 친구 개편: 새 글은 커뮤니티의 '오늘 코디 올리기'(CommunityOotd.tsx)로만 올린다. 그래서 이 창은 글 수정만 한다.
// 공개 범위(전체 공개·팔로워만)와 챌린지 참여는 없앴다: 글은 늘 친구에게만 보이고 챌린지는 커뮤니티에서 빠졌다
import { useEffect, useRef, useState } from 'react'
import type { Post } from '../data/types'
import { useMockStore } from '../stores/mock'
import { askPermission, closeAll, toast } from '../ui'

/** 설명(본문) 최대 글자 수와 사진 최대 용량 (팀 정책 이슈 #180: 500자, 5MB. 올리기 화면 CommunityOotd.tsx와 같은 기준) */
const BODY_MAX = 500
const PHOTO_MAX = 5 * 1024 * 1024

/** 글 수정 창의 내용: 사진과 설명을 고친다 (12/3, 정책 #180: 사진·본문 모두 수정 가능).
 *  - [사진 바꾸기]로 새 사진을 고르면 미리 보여 주고, 저장할 때 글의 사진을 바꾼다. 5MB가 넘으면 고르지 않고 알린다
 *  - 설명은 공백만으로는 저장할 수 없어(정책) 비우면 [저장]이 꺼진다. 예전에는 비우고 저장하면 원래 설명이 몰래 남았다
 *  - 저장하지 않고 닫으면 새로 고른 사진의 메모리(blob 주소)를 돌려준다
 *  창을 여는 함수 writeSheet는 src/sheets.tsx에 있다 (코드 리뷰 29번) */
export function Write({ edit }: { edit: Post }) {
  const updatePost = useMockStore((s) => s.updatePost)
  const [cap, setCap] = useState(edit.body)
  const [photo, setPhoto] = useState<string | null>(null) // 새로 고른 사진의 blob 주소. 안 바꿨으면 null
  const file = useRef<HTMLInputElement>(null)
  const saved = useRef(false)
  useEffect(() => () => { if (photo && !saved.current) URL.revokeObjectURL(photo) }, [photo])
  const pick = (f?: File) => {
    if (!f) return
    if (f.size > PHOTO_MAX) return toast('사진은 5MB까지 올릴 수 있어요')
    if (photo) URL.revokeObjectURL(photo)
    setPhoto(URL.createObjectURL(f))
  }
  const body = cap.trim()
  const save = () => {
    if (!body) return
    saved.current = true
    updatePost(edit.id, { body, t: body.slice(0, 26), ...(photo ? { img: photo } : {}) }) // 피드 카드 제목(t)은 설명 앞 26자
    closeAll(); toast('글을 수정했어요')
  }
  return (
    <>
      <h3>글 수정</h3><p>친구들에게 보이는 사진과 설명을 고칠 수 있어요</p>
      <div className="wr-photo">
        <img src={photo ?? edit.img} alt="글 사진" style={{ objectPosition: photo ? '50% 40%' : edit.pos }} />
        <button className="btn" onClick={() => askPermission('photos', () => file.current?.click(), '사진을 바꾸려면 사진 보관함과 파일에 접근해야 해요. 고른 사진만 올라가요.')}>사진 바꾸기</button>
      </div>
      <input type="file" ref={file} accept="image/*" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} />
      <label className="field2"><span>설명</span><textarea maxLength={BODY_MAX} placeholder="이 코디 이야기를 적어 주세요" value={cap} onChange={(e) => setCap(e.target.value)} /></label>
      <button className="btn solid full" disabled={!body} onClick={save}>저장</button>
    </>
  )
}
