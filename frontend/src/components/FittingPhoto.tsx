// 아바타 피팅 사진 크게 보기 창의 내용. 여는 함수는 sheets.tsx의 fittingPhotoModal (컴포넌트와 함수를 나눠 둔다, 코드 리뷰 29번).
// 홈 아바타 보기의 사진을 누를 때와, 어느 화면에서든 뜨는 '피팅 사진이 완성됐어요' 알림의 [보기]를 누를 때 연다.
import { closeModal } from '../ui'

/** 피팅 사진(세로 1024×1536)과 닫기 버튼. src는 <img src>에 바로 쓰는 주소(세션 쿠키로 받는 서버 사진 또는 가짜 사진) */
export function FittingPhoto({ src }: { src: string }) {
  return (
    <>
      <h3>아바타 피팅</h3>
      <p className="sub">AI가 내 옷 사진을 마네킹에 입혀 본 사진이에요. 실제 핏과 다를 수 있어요</p>
      <img className="fitbig" src={src} alt="코디를 입힌 아바타" />
      <button className="btn full mt18" onClick={closeModal}>닫기</button>
    </>
  )
}
