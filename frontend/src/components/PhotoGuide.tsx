// 옷 사진 찍는 방법 안내: 옷 등록(/upload)에서 사진을 고르기 전 빈 화면에 보여 준다 (12/4)
// - 사진은 ML팀이 만든 예시(12/4, 흰 티·데님·아이보리 재킷)다. 종류마다 좋은 예 1장 + 나쁜 예 여러 장
// - ML팀은 ✓/✗와 설명을 그려 넣은 카드(528×808)와 글자 없는 사진(1024×1365)을 같이 줬다.
//   글자 없는 사진을 360×480 WebP로 줄여 쓰고(src/assets/guide, 화면 폭 112~128px라 3배 화면에도 충분), 좋은 예·나쁜 예 표시와 설명은 화면에서 그린다.
//   그래야 다크 모드·글꼴이 앱과 맞고, 문구를 코드에서 바로 고칠 수 있다
// - 모양은 Stitch 시안 B(좋은 예·나쁜 예 대비, 12/4)를 따른다:
//   좋은 예는 '좋은 예' 알약 + 한 줄 설명, 그 아래 카드(사진 + '한 번에 정확히 인식돼요' + 종류별 요령 3줄).
//   나쁜 예는 '나쁜 예' 알약 + '이렇게 찍으면 잘 못 알아봐요', 그 아래 작은 카드를 가로로 넘긴다(오른쪽 끝을 흐리게 해 더 있다는 걸 보임).
//   나쁜 예 설명은 카드 폭(128px)에 맞게 ML팀 카드 문구를 짧게 줄였다
// - 나쁜 예는 두 가지가 섞여 있다. 그래서 '다시 찍어야 해요'가 아니라 '잘 못 알아봐요'로 안내한다
//   · 서버가 '다시 찍기'로 돌려보내는 경우: 입은 채로(worn), 다른 물건과 섞임(cluttered), 옷과 바닥 색이 비슷함(low_contrast),
//     옷이 너무 작음(small), 배경 지우기 실패(bg_fail). ML 기준은 이 다섯 가지뿐이다 (ml/ml/garment.py)
//   · 다시 찍기는 아니지만 종류·색을 잘못 알아보기 쉬운 경우: 구겨짐, 접어 놓음, 너무 가까워 잘림.
//     ML은 접힌 옷 사진도 옷 사진으로 받으니, 막는 게 아니라 더 잘 알아보게 하는 요령이다
// - 옷걸이에 건 사진은 ML·BE가 받는다(backend/README.md). 그래서 아우터 요령은 '바닥에 내려놓기'가 아니라 '펴 놓거나 옷걸이에'로 적는다
// 고른 종류 탭(상의·하의·아우터)은 이 안내 안에서만 쓰는 값이라 useState에 둔다
import { useState } from 'react'
import { CheckIc, CloseIc } from './Icons'
import { eulreul } from '../rules'
import teeGood from '../assets/guide/tee_good.webp'
import teeSameColor from '../assets/guide/tee_same_color.webp'
import teeCluttered from '../assets/guide/tee_cluttered.webp'
import teeCrumpled from '../assets/guide/tee_crumpled.webp'
import teeWorn from '../assets/guide/tee_worn.webp'
import teeTooClose from '../assets/guide/tee_too_close.webp'
import teeTooFar from '../assets/guide/tee_too_far.webp'
import pantsGood from '../assets/guide/pants_good.webp'
import pantsSameColor from '../assets/guide/pants_same_color.webp'
import pantsBedMixed from '../assets/guide/pants_bed_mixed.webp'
import pantsFolded from '../assets/guide/pants_folded.webp'
import pantsWorn from '../assets/guide/pants_worn.webp'
import ivoryGood from '../assets/guide/ivory_good.webp'
import ivorySameColor from '../assets/guide/ivory_same_color.webp'
import ivoryHangerMixed from '../assets/guide/ivory_hanger_mixed.webp'
import ivoryWorn from '../assets/guide/ivory_worn.webp'

/** 나쁜 예 한 장: src(사진), text(카드 아래 짧은 이유), alt(ML팀 카드 원래 문구. 화면엔 안 쓰고 key와 문구 출처로 남김) */
type Bad = { src: string; text: string; alt: string }
/**
 * 종류 하나의 안내.
 * - label: 탭 이름, what: 어떤 옷의 예시인지(좋은 예 사진 대체 글에 씀)
 * - good: 좋은 예 사진, lead: '좋은 예' 알약 옆 한 줄, tips: 좋은 예 카드의 요령 3줄(종류마다 다름)
 * - bad: 나쁜 예 (흔한 실수부터)
 */
type GuideSet = { label: string; what: string; good: string; lead: string; tips: string[]; bad: Bad[] }

/** 종류별 안내. 요령·설명 문구는 Stitch 시안 B를 ML 기준에 맞게 다듬음 */
const GUIDE: GuideSet[] = [
  {
    label: '상의', what: '흰 티셔츠', good: teeGood, lead: '단색 바닥에 펴서 옷 전체가 보이게',
    tips: ['옷과 다른 색 단색 바닥', '한 벌만 반듯하게 펴기', '잘리는 부분 없이 전체 담기'],
    bad: [
      { src: teeSameColor, text: '같은 색 바닥', alt: '옷과 같은 색 바닥' },
      { src: teeCluttered, text: '물건과 섞임', alt: '의자에 걸치고 물건과 섞임' },
      { src: teeCrumpled, text: '뭉쳐서 구겨짐', alt: '뭉쳐서 모양이 안 보임' },
      { src: teeWorn, text: '입은 채로 찍음', alt: '입은 채로 찍음' },
      { src: teeTooClose, text: '너무 가까워 잘림', alt: '너무 가까워 옷이 잘림' },
      { src: teeTooFar, text: '너무 멀어 작음', alt: '너무 멀어 옷이 작음' },
    ],
  },
  {
    label: '하의', what: '데님 바지', good: pantsGood, lead: '다리 전체가 일자로 보이게',
    tips: ['옷과 다른 색 단색 바닥', '접지 않고 일자로 펴기', '밑단까지 화면 안에 담기'],
    bad: [
      { src: pantsSameColor, text: '같은 색 바닥', alt: '옷과 같은 색 바닥' },
      { src: pantsBedMixed, text: '다른 옷과 섞임', alt: '침대 위 다른 옷과 섞임' },
      { src: pantsFolded, text: '접거나 뭉쳐 놓음', alt: '다리를 접거나 뭉쳐 놓음' },
      { src: pantsWorn, text: '입은 채로 찍음', alt: '입은 채로 찍음' },
    ],
  },
  {
    label: '아우터', what: '아이보리 재킷', good: ivoryGood, lead: '지퍼를 채우고 소매를 펴서',
    tips: ['밝은 옷엔 어두운 바닥', '소매가 몸판에 안 겹치게', '입지 말고 펴 놓거나 옷걸이에'],
    bad: [
      { src: ivorySameColor, text: '같은 색 바닥', alt: '옷과 같은 색 바닥' },
      { src: ivoryHangerMixed, text: '다른 옷과 겹쳐 걸림', alt: '다른 옷들과 겹쳐 걸림' },
      { src: ivoryWorn, text: '입은 채로 찍음', alt: '입은 채로 찍음' },
    ],
  },
]

/**
 * 사진 찍는 방법 안내.
 * - 위: 제목 + 종류 탭(상의·하의·아우터, 밑줄 탭)
 * - 좋은 예: 알약·한 줄 설명 → 카드(사진 + 요령)
 * - 나쁜 예: 알약·한 줄 설명 → 가로로 넘기는 작은 카드
 * 색만으로 좋고 나쁨을 구분하지 않게 '좋은 예'·'나쁜 예' 글자를 같이 쓴다
 */
export function PhotoGuide() {
  const [tab, setTab] = useState(0)
  const set = GUIDE[tab]
  return (
    <div className="pguide">
      <h2 className="pg-title">이렇게 찍으면 잘 알아봐요</h2>
      {/* 다른 화면의 탭처럼 role 없이 aria-pressed로 고른 탭을 알린다 (tablist를 쓰면 tabpanel·화살표 키 이동까지 갖춰야 해서) */}
      <div className="tabs pg-tabs" aria-label="옷 종류">
        {GUIDE.map((g, i) => (
          <button key={g.label} aria-pressed={tab === i} className={tab === i ? 'on' : ''} onClick={() => setTab(i)}>{g.label}</button>
        ))}
      </div>
      <div className="pg-k"><span className="pg-pill ok"><CheckIc />좋은 예</span><span>{set.lead}</span></div>
      <div className="pg-good">
        <img src={set.good} alt={`좋은 예: ${set.what}${eulreul(set.what)} 단색 바닥에 펴 놓고 전체가 보이게 찍은 사진`} />
        <div>
          <b>한 번에 정확히 인식돼요</b>
          <ul>{set.tips.map((t) => <li key={t}>{t}</li>)}</ul>
        </div>
      </div>
      <div className="pg-k"><span className="pg-pill ng"><CloseIc />나쁜 예</span><span>이렇게 찍으면 잘 못 알아봐요</span></div>
      {/* 가로로 넘겨 보는 나쁜 예. 종류를 바꾸면 처음 카드부터 보이게 key로 새로 그린다. 오른쪽 끝 흐림은 .pg-strip::after
          사진 대체 글은 비운다: 바로 아래 설명과 같은 말이라 화면 읽기 프로그램이 두 번 읽지 않게 */}
      <div className="pg-strip">
        <div className="pg-bads" key={set.label}>
          {set.bad.map((b) => (
            <figure key={b.alt} className="pg-bad">
              <img src={b.src} alt="" loading="lazy" />
              <figcaption>{b.text}</figcaption>
            </figure>
          ))}
        </div>
      </div>
    </div>
  )
}
