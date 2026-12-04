// OOTD 글 카드 (2열 격자의 한 칸): 사진, 쓴 사람, 설명 앞부분, 좋아요·댓글 수. 누르면 글 보기(Post.tsx)로 간다.
// 커뮤니티의 '오늘의 친구들'과 친구 프로필의 'OOTD' 탭이 같이 쓴다 (12/2, 예전 Community.tsx의 카드를 그대로 옮김)
// 12/4 OOTD API 연결: 서버 글(OotdPostView)을 받는다. 서버 글에는 제목이 따로 없어 설명(caption)을 두 줄까지 보여 준다(.post .t가 줄임)
import type { OotdPostView } from '../queries/ootd'
import { Cmt, Heart } from './Icons'
import { Face } from './Face'
import { openPost } from '../nav'

/** 글 카드. name: 보여 줄 쓴 사람 이름(내 글이면 내 닉네임), from: 글 보기에서 돌아올 화면 주소 */
export function PostCard({ p, name, from }: { p: OotdPostView; name: string; from: string }) {
  return (
    <button className="post" onClick={() => openPost(p.postId, from)}>
      <div className="img"><img src={p.imageUrl} alt="" loading="lazy" style={{ objectPosition: '50% 40%' }} /></div>
      <p className="who"><Face mine={p.mine} name={name} className={`uav ${p.mine ? 'me' : ''}`} />{name}</p>
      <p className="t">{p.caption}</p>
      <span className="acts"><span><Heart on={p.likedByMe} />{p.likeCount}</span><span><Cmt />{p.commentCount}</span></span>
    </button>
  )
}
