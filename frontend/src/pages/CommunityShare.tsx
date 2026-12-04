// 친구에게 보여 줄 옷: 내 옷 중 친구가 볼 수 있는 옷을 고른다 (담당: C)
// - 들어오는 곳: 커뮤니티 첫 화면 위쪽의 옷걸이 버튼
// - 친구가 돼도 옷장 전체가 자동으로 보이지 않는다. 여기서 고른 옷만 친구가 볼 수 있고, 코디 부탁의 후보로도 이 옷만 쓸 수 있다
// - 12/4 서버 연결 (BE #229, #231): 고르는 칸은 components/ShareGrid.tsx에 있다(부탁 쓰기의 아래 창과 같이 씀).
//   누르는 즉시 PATCH /api/closet/items/{id} { shareYn }으로 저장하고, 진행 중인 코디 부탁의 후보 옷은 바꿀 수 없다(409)
import { useNavigate } from 'react-router'
import { Back } from '../components/Icons'
import { ShareGrid } from '../components/ShareGrid'

/** 친구에게 보여 줄 옷 화면 */
export default function CommunityShare() {
  const nav = useNavigate()
  return (
    <section className="screen on" id="s-share">
      <button className="backrow" onClick={() => nav(-1)}><Back />뒤로</button>
      <div className="head pt4">
        <h2 className="cm-title">친구에게 보여 줄 옷</h2>
        <p className="sub">고른 옷만 친구가 볼 수 있고, 코디 부탁의 후보로 쓸 수 있어요</p>
      </div>
      <ShareGrid />
    </section>
  )
}
