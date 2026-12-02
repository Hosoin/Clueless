// 내 글 수정 창의 내용 (글 보기의 [수정]). 여는 함수는 src/sheets.tsx의 writeSheet
// 12/2 친구 개편: 새 글은 커뮤니티의 '오늘 코디 올리기'(CommunityOotd.tsx)로만 올린다. 그래서 이 창은 글 수정만 한다.
// 공개 범위(전체 공개·팔로워만)와 챌린지 참여는 없앴다: 글은 늘 친구에게만 보이고 챌린지는 커뮤니티에서 빠졌다
import { useState } from 'react'
import type { Post } from '../data/types'
import { useMockStore } from '../stores/mock'
import { closeAll, toast } from '../ui'

/** 글 수정 창의 내용: 설명을 고친다. 비워 두고 저장하면 원래 설명을 그대로 둔다. 창을 여는 함수 writeSheet는 src/sheets.tsx에 있다 (코드 리뷰 29번) */
export function Write({ edit }: { edit: Post }) {
  const updatePost = useMockStore((s) => s.updatePost)
  const [cap, setCap] = useState(edit.body)
  const save = () => {
    const body = cap.trim() || edit.body
    updatePost(edit.id, { body, t: body.slice(0, 26) }) // 피드 카드 제목(t)은 설명 앞 26자
    closeAll(); toast('글을 수정했어요')
  }
  return (
    <>
      <h3>글 수정</h3><p>친구들에게 보이는 설명을 고칠 수 있어요</p>
      <label className="field2"><span>설명</span><textarea maxLength={120} placeholder="이 코디 이야기를 적어 주세요" value={cap} onChange={(e) => setCap(e.target.value)} /></label>
      <button className="btn solid full" onClick={save}>저장</button>
    </>
  )
}
