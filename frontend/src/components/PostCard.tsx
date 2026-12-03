// 커뮤니티 글 카드 (2열 격자의 한 칸): 사진, 쓴 사람, 제목, 좋아요·댓글 수. 누르면 글 보기(Post.tsx)로 간다.
// 커뮤니티의 '오늘의 친구들'과 친구 프로필의 'OOTD' 탭이 같이 쓴다 (12/2, 예전 Community.tsx의 카드를 그대로 옮김)
import type { Post } from '../data/types'
import { Cmt, Heart } from './Icons'
import { Face } from './Face'
import { openPost } from '../nav'

/** 글 카드. name: 보여 줄 쓴 사람 이름(친구 닉네임 등), liked: 내가 좋아요를 눌렀는지, from: 글 보기에서 돌아올 화면 주소 */
export function PostCard({ p, name, liked, from }: { p: Post; name: string; liked: boolean; from: string }) {
  return (
    // 댓글 수는 글 보기와 같게 실제 댓글 목록 개수로 센다(목록이 없으면 cmts). 12/3: 가짜 숫자와 목록이 달라 서로 안 맞았다
    <button className="post" onClick={() => openPost(p.id, from)}>
      <div className="img"><img src={p.img} alt="" style={{ objectPosition: p.pos }} /></div>
      <p className="who"><Face mine={p.mine} name={name} className={`uav ${p.mine ? 'me' : ''}`} />{name}</p>
      <p className="t">{p.t}</p>
      <span className="acts"><span><Heart on={liked} />{p.likes}</span><span><Cmt />{p.cmList?.length ?? p.cmts}</span></span>
    </button>
  )
}
