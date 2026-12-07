// 옷 사진 AI 정리(가공) 상태 표시 (12/4, BE #235 tidyStatus, 시안 컨펌). 옷장 목록 카드와 옷 크게 보기 창이 같이 쓴다.
//  - 다듬는 중(PENDING·RUNNING): 사진을 살짝 흐리게(.tidy-veil) + 왼쪽 아래 [◌ 다듬는 중]
//  - 실패(FAILED): 서버가 원래 사진을 계속 쓰므로 오류처럼 보이지 않게 흐린 글씨 [원본 사진]만. 다시 시도 API가 없어 버튼은 두지 않는다
//  - 완료(DONE)·정리 대상 아님(NONE)·모름(null, 응답에 칸이 없는 BE #235 배포 전 서버): 아무것도 그리지 않는다.
//    NONE은 사진이 없는 옷뿐 아니라 정리 기능 전에 확정한 옷 전부다(BE 009 마이그레이션이 기존 옷을 NONE으로 채움).
//    처음에는 실패와 같게 보였으나, 그러면 기존 옷 거의 전부에 [원본 사진]이 붙어 표시하지 않기로 바꿨다 (#237 리뷰 2번, 12/4)
// 카드 버튼은 aria-label로 이름을 읽어 줘서 안의 배지 글자는 읽히지 않는다. 그래서 rules.ts의 tidyLabel을 버튼 aria-label에 붙인다(#237 리뷰 4번)
// 크게 보기 창에는 '사진' 줄(TidyRow)과, 다듬는 중·실패일 때 이름 아래 안내 문구(TidyNote)를 더한다.
// 추천 제외 목록은 사진이 40px라 배지 대신 이름 아래 작은 글자(rules.ts의 tidyText, pages/Closet.tsx)로 보인다.
// 색은 앱 색 변수만 쓴다(luxe.css의 .tidy-*)
// 어떤 상태를 어떻게 볼지(isTidying·isTidyFailed)는 rules.ts 한곳에서 정한다
import type { TidyStatus } from '../api/items'
import { isTidyFailed, isTidying } from '../rules'

/** 사진 아이콘 (실패 = 원본 사진) */
const ImageIc = () => (
  <svg className="tidy-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="M4 17l5-4.5 4 3.5 3-2.5 4 3.5" /></svg>
)
/** 체크 아이콘 (완료) */
const CheckSmIc = () => <svg className="tidy-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" /></svg>

/** 사진 칸(.ph) 안에 겹쳐 그리는 상태 표시. large: 크게 보기 창의 큰 사진용(조금 크게) */
export function TidyBadge({ tidy, large = false }: { tidy: TidyStatus | null | undefined; large?: boolean }) {
  if (isTidying(tidy)) {
    return (
      <>
        <i className="tidy-veil" aria-hidden="true" />
        <span className={`tidy-pill${large ? ' lg' : ''}`}><i className="tidy-ring" aria-hidden="true" />다듬는 중</span>
      </>
    )
  }
  if (isTidyFailed(tidy)) return <span className={`tidy-pill muted${large ? ' lg' : ''}`}><ImageIc />원본 사진</span>
  return null
}

/** 크게 보기 창의 '사진' 줄 내용. 정리 대상 아님(NONE)이면 아무것도 그리지 않는다.
 *  부르는 쪽(ClosetModals.tsx)도 모름(null)·NONE이면 '사진' 줄째 뺀다 */
export function TidyRow({ tidy }: { tidy: TidyStatus }) {
  if (tidy === 'DONE') return <span className="tidy-dd"><CheckSmIc />정리 완료</span>
  if (isTidyFailed(tidy)) return <span className="tidy-dd soft"><ImageIc />원본 그대로</span>
  if (isTidying(tidy)) return <span className="tidy-dd"><i className="tidy-ring" aria-hidden="true" />정리 중</span>
  return null
}

/** 크게 보기 창에서 이름 아래 안내 문구. 다듬는 중·실패일 때만 */
export function TidyNote({ tidy }: { tidy: TidyStatus | null }) {
  if (isTidying(tidy)) return <p className="sub tidy-note">사진을 깔끔하게 다듬는 중이에요. 끝나면 자동으로 바뀌어요</p>
  if (isTidyFailed(tidy)) return <p className="sub tidy-note">사진을 다듬지 못해 원본 그대로 보여요. 옷 정보와 코디 추천은 그대로 쓸 수 있어요</p>
  return null
}
