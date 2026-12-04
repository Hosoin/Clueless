// 옷 사진 AI 정리(가공) 상태 표시 (12/4, BE #235 tidyStatus, 시안 컨펌). 옷장 목록 카드와 옷 크게 보기 창이 같이 쓴다.
//  - 다듬는 중(PENDING·RUNNING): 사진을 살짝 흐리게(.tidy-veil) + 왼쪽 아래 [◌ 다듬는 중]
//  - 실패(FAILED·NONE): 서버가 원래 사진을 계속 쓰므로 오류처럼 보이지 않게 흐린 글씨 [원본 사진]만. 다시 시도 API가 없어 버튼은 두지 않는다.
//    NONE(정리 대상 아님)도 정리된 사진이 없다는 점은 같아 '가공 실패'와 같이 보여 준다 (12/4 사용자 결정)
//  - 완료(DONE)·모름(null, 응답에 칸이 없는 BE #235 배포 전 서버): 사진 위에는 아무것도 그리지 않는다
// 크게 보기 창에는 '사진' 줄(TidyRow)과, 다듬는 중·실패일 때 이름 아래 안내 문구(TidyNote)를 더한다.
// 색은 앱 색 변수만 쓴다(luxe.css의 .tidy-*)
import type { TidyStatus } from '../api/items'

/** 가공 실패로 보는 상태: FAILED, NONE (12/4 사용자 결정) */
const failed = (t: TidyStatus | null | undefined) => t === 'FAILED' || t === 'NONE'

/** 사진 아이콘 (실패 = 원본 사진) */
const ImageIc = () => (
  <svg className="tidy-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="M4 17l5-4.5 4 3.5 3-2.5 4 3.5" /></svg>
)
/** 체크 아이콘 (완료) */
const CheckSmIc = () => <svg className="tidy-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" /></svg>

/** 사진 칸(.ph) 안에 겹쳐 그리는 상태 표시. large: 크게 보기 창의 큰 사진용(조금 크게) */
export function TidyBadge({ tidy, large = false }: { tidy: TidyStatus | null | undefined; large?: boolean }) {
  if (tidy === 'PENDING' || tidy === 'RUNNING') {
    return (
      <>
        <i className="tidy-veil" aria-hidden="true" />
        <span className={`tidy-pill${large ? ' lg' : ''}`} role="status"><i className="tidy-ring" aria-hidden="true" />다듬는 중</span>
      </>
    )
  }
  if (failed(tidy)) return <span className={`tidy-pill muted${large ? ' lg' : ''}`}><ImageIc />원본 사진</span>
  return null
}

/** 크게 보기 창의 '사진' 줄 내용. 모르면(null) 부르는 쪽이 줄째 뺀다 */
export function TidyRow({ tidy }: { tidy: TidyStatus }) {
  if (tidy === 'DONE') return <span className="tidy-dd"><CheckSmIc />정리 완료</span>
  if (failed(tidy)) return <span className="tidy-dd soft"><ImageIc />원본 그대로</span>
  return <span className="tidy-dd"><i className="tidy-ring" aria-hidden="true" />정리 중</span>
}

/** 크게 보기 창에서 이름 아래 안내 문구. 다듬는 중·실패일 때만 */
export function TidyNote({ tidy }: { tidy: TidyStatus | null }) {
  if (tidy === 'PENDING' || tidy === 'RUNNING') return <p className="sub tidy-note">사진을 깔끔하게 다듬는 중이에요. 끝나면 자동으로 바뀌어요</p>
  if (failed(tidy)) return <p className="sub tidy-note">사진을 다듬지 못해 원본 그대로 보여요. 옷 정보와 코디 추천은 그대로 쓸 수 있어요</p>
  return null
}
