// 홈: 오늘의 코디를 맞추고, 아래로 내리면 트렌드 (담당: A)
// - 상태는 홈 저장소(stores/home.ts)에 있다: 고른 옷·겹옷 줄·보기·고른 스타일·받은 서버 추천·트렌드. 탭을 옮겨 다녀도 남는다.
//   줄에 놓일 옷은 가짜 옷장(stores/mock.ts)과 설정(stores/settings.ts)으로 계산한다 (stores/home.ts의 useHomeCombo, rules.ts)
// - 코디 추천 서버 연결 (12/1, BE '코디 추천·선택 API' 명세, api/outfits.ts):
//   [코디 추천받기]·[다음 추천 코디]를 누르면 서버에 추천을 하나 받는다(내 지역 격자 locate.tsx의 loadGrid + 고른 스타일). 받은 코디는 서버 옷이라
//   카드에 사진·종류·이름만 보여 준다. [이 코디로 입을래요]는 그 추천을 고른다(서버의 오늘 캘린더에 반영).
//   둘 다 TanStack Query의 useMutation으로 보낸다(queries/outfits.ts). 실패해도 자동으로 다시 요청하지 않는다(다시 보내면 새 추천·횟수 소비)
// - 오늘의 추천 흐름 (12/2 개편, 같은 날 다시 고침):
//   1) 홈에 들어오면(홈 탭 누르기·다른 탭에서 돌아오기·앱 열기) 늘 초기화면부터 보여 준다. 남은 추천 횟수에 따라 문구가 바뀐다
//      - 5회 남음: '오늘의 추천 코디 5개를 볼 수 있어요!' + [코디 추천받기]
//      - 1~4회 남음: 'N개 더 받을 수 있어요' + [코디 추천받기] + [추천받은 코디 보기]
//      - 0회: '모두 받았어요' + [추천받은 코디 목록 보기] (추천받기 버튼 없음)
//   2) [코디 추천받기]를 누르면 카드 줄마다 내 옷장 사진이 1초 동안 돌다가(로딩 표시 대신) 한꺼번에 받은 추천으로 멈추고 코디 보기로 간다
//      (12/1에 지운 가짜 코디 돌리기 spinTo의 애니메이션을 서버 추천에 맞게 되살림: Spin, SpinImg)
//   3) 코디 보기: 카드 양옆 ‹ › 화살표로 오늘 받은 추천을 넘겨 본다(애니메이션 없이 바로). 1번에서 ‹, 마지막에서 ›는 막는다
//   4) 하루 5회(한국 시간). 다 쓰면 더 받을 수 없다(하단 [코디 추천받기]도 숨김). 서버가 429로 답해도 0회로 본다
//   오늘 받은 추천은 이 기기에 계정·날짜별로 저장하고(todayRecs.ts), 홈에 들어올 때마다 서버의 오늘 목록(GET /api/outfits/today,
//   queries/outfits.ts의 useTodayOutfits)으로 맞춘다 (12/4). 그래서 다른 기기에서 받은 추천도 보이고, 남은 횟수도 서버 값을 따른다.
//   서버 목록이 오기 전에는 이 기기에 남은 묶음을 먼저 보여 준다. 다음 날이면 처음 안내로 돌아간다
// - Figma v4 2-1: 추천 코디의 옷을 카드 줄로 보여 준다(줄마다 사진 · 종류 · 이름). 손으로 맞추던 화살표·밀기 줄은 12/2에 첫 화면에서 뺐다
// - 하단 탭 바로 위에 [스타일 추천][다음 추천 코디] 줄을 고정해 둔다(11/30 시안). 옷 줄이 몇 개든 위치가 같고 스크롤해도 늘 보인다.
//   [스타일 추천]을 누르면 위로 스타일 목록(추천·미니멀·캐주얼…)이 펼쳐지고, 기본 선택은 '추천'
// - 카드 바로 아래에 [이 코디로 입을래요][아바타로 보기] (11/26 화면과 같은 버튼). 겹쳐 입기는 카드 위 작은 글자 버튼
// - [아바타로 보기]를 누르면 같은 화면이 'My Avatar' 보기로 바뀐다 (홈 저장소의 view = 'avatar'). 제목 옆 '닫기'로 돌아옴
//   사용자 성별(gender.ts)을 아직 안 골랐으면(첫 설정 전에 가입한 계정 등) 먼저 가운데 창에서 묻고 들어간다 (12/1).
//   고른 성별은 서버 회원 정보(sex)에도 저장한다 (12/2, gender.ts의 changeGender).
//   성별은 MY › 설정에서 바꾼다(맨 아래 안내 문구)
//   아바타 보기(12/1 재구성): 흰 카드 왼쪽에 아바타 칸(점선), 오른쪽에 보고 있는 추천 코디의 옷 사진을 세로로. 카드 바로 아래 [이 코디로 입을래요]
// - 가상 피팅 (12/3, BE #179, api/fitting.ts): 아바타 칸에서 [아바타에 입혀 보기]를 누르면 서버가 이 추천 코디를 마네킹에 입힌 사진을 만든다.
//   1장 15~30초라 맡겨 두고 다른 화면에 가도 된다. 끝났는지는 앱 맨 바깥의 FittingWatcher가 확인해 어느 화면에서든 알려 주고,
//   완성 사진은 피팅 저장소(stores/fitting.ts)에 남아 이 추천을 다시 보면 바로 보인다. 하루 5장, 같은 코디를 다시 입히면 횟수를 쓰지 않는다.
//   예전 아바타 그림(public/avatar.js의 renderAvatar)은 가짜 옷장 코디를 그리던 것이라 서버 추천과 맞지 않아 아바타 보기에서 쓰지 않는다.
//   남자 마네킹도 서버에 있어서 '남자 아바타 준비 중' 안내를 없앴다
import { useEffect, useRef, useState } from 'react'
import { ChevUp, SaveIc, SpinIc, StyleIc, TabIcon } from '../components/Icons'
import { Ph, PhPair } from '../components/Ph'
import { openClosetItem } from '../components/lightbox'
import { STYLES, TRENDS } from '../data/seed'
import type { Item, Look } from '../data/types'
import { formatDateKey } from '../data/dates'
import { wearToday } from '../actions'
import {
  EXTRA, NO_SAVE_MOCK, comboKey, findItem, iga, eun, euro, isPast, isWornToday, layersFor, matchText, present,
  wearList, wornNote,
} from '../rules'
import { sidoEnglish } from '../api/region'
import { autoLocate, loadGrid, locateNow } from '../locate'
import { closeAll, closeModal, openModal, showIn, toast } from '../ui'
import { go } from '../nav'
import { scrollToTop } from '../scrollMode'
import { RECOMMEND_STYLES } from '../api/outfits'
import type { Recommendation, RecommendStyle } from '../api/outfits'
import { TREND_CATEGORIES } from '../api/trends'
import type { TrendCategory } from '../api/trends'
import { ApiError, errorText } from '../api/error'
import { isUnauthorized } from '../queries/client'
import { useOutfitsBusy, useRecommend, useRecommendBusy, useSelectOutfit, useTodayOutfits } from '../queries/outfits'
import { useCalendarBusy, useSaveRecommendation } from '../queries/calendar'
import { useClosetCount, useIsDeletedItem } from '../queries/items'
import { useFashionTrends, useTrendExpired } from '../queries/trends'
import { useWeather } from '../queries/weather'
import { useFittingRequesting, useFittingSlow, useFittingStatus, useRequestFitting } from '../queries/fitting'
import { fitProblem } from '../api/fitting'
import { fittingPhotoModal } from '../sheets'
import { resultKey, useFittingStore } from '../stores/fitting'
import { useClockStore } from '../stores/clock'
import { useHomeCombo, useHomeStore } from '../stores/home'
import { isSavedLook, useMockStore } from '../stores/mock'
import { useSessionStore } from '../stores/session'
import { useSettingsStore } from '../stores/settings'
import { useViewStore } from '../stores/view'
import { loadTodayRecs, setTodayRecIndex } from '../todayRecs'
import { GENDER_LABEL, changeGender, loadGender } from '../gender'
import type { Gender } from '../gender'

/** 하루에 받을 수 있는 추천 횟수 (명세: 한국 시간 하루 5회). 배지의 'N / 5'에 쓴다 */
const DAILY_RECS = 5

/**
 * 성별을 아직 안 골랐으면 가운데 창에서 먼저 묻고, 고르면 서버와 이 기기에 저장한 뒤 enter(아바타 보기로 들어가기)를 부른다.
 * 이미 골랐으면 묻지 않고 바로 enter. 첫 설정에서 고르게 바뀌기 전(12/1)에 가입한 계정, 다른 기기에서 처음 연 경우를 위한 창이다
 */
function askGender(enter: () => void) {
  if (loadGender()) return enter()
  openModal(() => <GenderAsk enter={enter} />)
}

/**
 * 성별 묻는 창의 내용. 누르면 서버에 먼저 저장하고(changeGender), 성공해야 창을 닫고 아바타 보기로 들어간다.
 * 서버가 실패하면 창을 열어 둔 채 이유를 알린다(다시 누르면 다시 저장). 저장하는 동안은 두 버튼을 막아 요청이 여러 번 가지 않게 한다
 */
function GenderAsk({ enter }: { enter: () => void }) {
  const [saving, setSaving] = useState(false)
  const pick = async (g: Gender) => {
    setSaving(true)
    try {
      await changeGender(g)
    } catch (e) {
      setSaving(false); return toast(errorText(e))
    }
    closeModal(); enter()
  }
  return (
    <>
      <h3>성별을 골라 주세요</h3><p className="sub">아바타에 이 성별로 코디를 입혀요. MY › 설정에서 바꿀 수 있어요</p>
      <div className="row2 mt18">
        {(['female', 'male'] as const).map((g) => (
          <button key={g} className="btn" disabled={saving} onClick={() => { void pick(g) }}>{GENDER_LABEL[g]}</button>
        ))}
      </div>
    </>
  )
}
/** 옷장이 비었을 때 [코디 추천받기]를 누르면 여는 창 (12/3). 추천 서버를 부르지 않고 바로 옷 등록으로 안내한다 */
function askAddClothes() {
  openModal(() => (
    <>
      <h3>옷장에 옷을 등록해 주세요</h3><p className="sub">옷장에 옷을 등록하면 코디를 추천받을 수 있어요</p>
      <div className="row2 mt18">
        <button className="btn" onClick={closeModal}>닫기</button>
        <button className="btn solid" onClick={() => { closeAll(); go('/upload') }}>옷 등록하러 가기</button>
      </div>
    </>
  ))
}
/**
 * 기본 옷(목업)과 내 옷 구분 (12/3).
 * 옷장이 비었거나 부족하면 추천이 기본 옷으로 빈 칸을 채운다. 기본 옷은 id가 숫자가 아니고('mock:top/tshirt_white' 등) 내 옷장에 없는 옷이다.
 * - 추천은 기본 옷으로도 받을 수 있지만, 내 옷이 한 벌도 없는 코디는 캘린더(입은 코디·입을 코디)에도 저장한 코디에도 넣을 수 없다.
 *   서버도 내 옷이 하나도 없으면 거절한다(고르기는 원인 안내 없는 실패, 저장은 409). 그래서 앱에서 미리 막고 안내한다 (NO_SAVE_MOCK)
 * - 내 옷이 한 벌이라도 있으면 저장할 수 있다
 *   - 저장 버튼(저장한 코디): 기본 옷까지 함께 저장된다 (BE 12/3 81f4013, useSaveRecommendation)
 *   - '이 코디로 입을래요'(오늘 캘린더): 기본 옷까지 캘린더에 남는다. BE가 캘린더 응답에도 기본 옷을 id('mock:…')와 함께
 *     내려주기로 했다 (12/3 합의, api/calendar.ts의 OutfitPiece.mock)
 */
const isMyItem = (id: string) => /^\d+$/.test(id)
/** 이 추천에 내 옷장 옷이 한 벌이라도 있는지 */
const hasMyItem = (rec: Recommendation) => rec.items.some((it) => isMyItem(it.id))

/** 받은 추천을 오늘 코디로 고를지 묻는 창을 연다. 기본 옷만 있는 코디면 창 대신 안내만 띄운다 */
function askSelect(rec: Recommendation) {
  if (!hasMyItem(rec)) return toast(NO_SAVE_MOCK)
  openModal(() => <SelectRec rec={rec} />)
}
/** 추천 고르기 창의 내용. 저장하기를 누르면 서버에 고르고(useSelectOutfit), 응답(204)이 온 뒤에 완료를 알린다 */
function SelectRec({ rec }: { rec: Recommendation }) {
  const select = useSelectOutfit(), busy = useOutfitsBusy()
  return (
    <>
      <h3>오늘 코디로 정할까요?</h3><p className="sub">캘린더의 오늘에 남겨요</p>
      <div className="row2 mt18">
        <button className="btn" onClick={closeModal}>닫기</button>
        <button className="btn solid" disabled={busy} onClick={() => {
          if (busy) return
          select.mutate(rec.requestId, {
            onSuccess: () => { closeModal(); toast('저장했어요. 캘린더에서 볼 수 있어요') },
            onError: (e) => { closeModal(); if (!isUnauthorized(e)) toast(errorText(e)) },
          })
        }}>저장하기</button>
      </div>
    </>
  )
}

/** '오늘 코디로 정했어요' 가운데 창(아래 트렌드 코디의 입기 버튼). 저장하기를 눌러야 오늘 입은 기록(onSave)이 남고, 닫기는 아무것도 남기지 않는다 */
function askToday(onSave: () => void) {
  openModal(() => (
    <>
      <h3>오늘 코디로 정했어요</h3><p className="sub">캘린더에 남겨요</p>
      <div className="row2 mt18">
        <button className="btn" onClick={closeModal}>닫기</button>
        <button className="btn solid" onClick={() => { onSave(); closeModal(); toast('저장했어요. 캘린더에서 볼 수 있어요') }}>저장하기</button>
      </div>
    </>
  ))
}

/** 코디 카드의 사진 칸 순서: 몸에 주로 보이는 옷(원피스·상의)을 큰 칸에, 그다음 하의·아우터·나머지 */
const CARD_ORDER = ['원피스', '상의', '하의', '아우터']
const cardRank = (cat: string) => { const i = CARD_ORDER.indexOf(cat); return i < 0 ? CARD_ORDER.length : i }

export default function Home() {
  const home = useHomeStore()
  const { srvRec, recPicked, recLimitDay, pickedStyle, appliedKey, fresh, view, oi } = home
  const { c } = useHomeCombo()
  const items = useMockStore((s) => s.items), outfits = useMockStore((s) => s.outfits)
  const recentDays = useSettingsStore((s) => s.recentDays)
  const pref = useSessionStore((s) => s.pref), region = useSessionStore((s) => s.region)
  const today = useClockStore((s) => s.today)
  const weather = useWeather()
  const recommend = useRecommend(), busy = useOutfitsBusy()
  // 내 옷 수: 홈에 들어오면 옷장 목록을 받는다(앱을 열 때 Layout.tsx가 미리 받아 두면 캐시를 그대로 씀). 로그인 전에는 부르지 않는다
  const loggedIn = useSessionStore((s) => s.loggedIn)
  const closetCount = useClosetCount(loggedIn)
  // 서버의 오늘 추천 목록. 받으면 이 기기의 묶음(todayRecs.ts)을 맞춰 두므로, 받은 시각(synced)이 바뀌면 아래에서 묶음을 다시 읽는다.
  // 서버가 센 남은 횟수(srvLeft)도 남은 횟수 계산에 같이 쓴다 (옷 0벌 추천은 카드에서 빠져도 횟수는 쓴 것이라).
  // 단 오늘 보낸 조회의 값만: 홈을 연 채 자정을 넘기면 쿼리에 어제 목록이 남아 있어, 어제 남은 횟수로 버튼이 막혔다 (리뷰 #243 재리뷰 1)
  const todayQ = useTodayOutfits(loggedIn)
  const synced = todayQ.dataUpdatedAt, srvLeft = todayQ.data?.day === today ? todayQ.data.remaining : undefined
  // 추천을 받는 중인지 (하단 버튼·빈 카드의 '맞추는 중'용). busy는 고르기·저장까지 포함해 버튼 연타를 막는 데 쓴다
  const receiving = useRecommendBusy()
  const scrRef = useRef<HTMLElement>(null)
  // 앱에 들어와 홈이 처음 그려질 때 위치 권한을 저절로 확인하고 지역·날씨를 맞춘다 (앱을 켤 때마다 한 번, locate.tsx의 autoLocate)
  useEffect(() => { void autoLocate() }, [])
  // 스타일 목록(위로 펼쳐지는 창)이 열려 있는지. 열려 있는 동안 Esc로 닫는다. 화면을 나가면 컴포넌트와 함께 사라져 닫힌 채로 돌아온다
  const [styleOpen, setStyleOpen] = useState(false)
  /** 코디 카드 줄에서 지금 보고 있는 칸 번호 (0부터. 받은 추천 수와 같으면 '다음 코디' 빈 카드).
   *  null이면 들어온 자리(entry)를 쓴다. 컴포넌트 상태라 다른 탭에 갔다 오면 null로 돌아가 들어온 자리부터 보인다 (12/3) */
  const [pos, setPos] = useState<number | null>(null)
  // 하단 [홈] 탭을 다시 누르면(actions.ts resetTab) 펼친 스타일 목록을 닫고 들어온 자리로 돌아간다. 아바타 보기는 resetTab이 홈 저장소의 view로 끝낸다
  // tabResets['/']가 바뀌면 그리는 중에 바로 바꾼다 (effect에서 바꾸면 한 번 더 그려야 해서. Closet.tsx와 같은 방식)
  const tabReset = useViewStore((s) => s.tabResets['/'] ?? 0)
  const [seenReset, setSeenReset] = useState(tabReset)
  if (seenReset !== tabReset) { setSeenReset(tabReset); setStyleOpen(false); setPos(null) }
  useEffect(() => {
    if (!styleOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setStyleOpen(false) }
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey)
  }, [styleOpen])

  // 오늘 받은 추천 묶음 (이 기기에 저장, todayRecs.ts). 새 추천이 도착하거나(srvRec가 바뀜), 서버 오늘 목록을 받았거나(synced),
  // 날짜가 바뀌면 다시 읽는다. 그리는 중에 바로 다시 읽는다 (effect에서 바꾸면 한 번 더 그려야 해서. 위 tabReset과 같은 방식)
  const [day, setDay] = useState(() => loadTodayRecs(today))
  const [seenDay, setSeenDay] = useState({ srvRec, today, synced })
  if (seenDay.srvRec !== srvRec || seenDay.today !== today || seenDay.synced !== synced) {
    const next = loadTodayRecs(today)
    if (seenDay.today !== today) setPos(null) // 날짜가 바뀌면 보던 칸도 처음으로 (어제 추천은 사라진다)
    else if (seenDay.synced !== synced && pos !== null) {
      // 서버 목록이 오면 앞에 다른 기기 추천이 끼어 번호가 밀린다. 번호를 그대로 두면 다른 카드가 보이므로(리뷰 #243-2:
      // [b1, b2]에서 b2를 보다가 [b1, a1, a2, b2]가 오면 a1이 보였다) 보던 추천을 requestId로 찾아 새 번호로 옮긴다.
      // 빈 카드('다음 코디')를 보고 있었으면 새 목록의 빈 카드 자리로. 처음 자리(null)로 돌리지 않는 것은, 추천 직후 다시 받는 조회가
      // 끝날 때마다 방금 받은 카드에서 빈 카드로 튕기지 않게 하려고. 홈에 막 들어왔을 때는 pos가 null이라 서버 목록 기준 들어온 자리가 된다
      const seen = day.recs[pos]?.requestId
      const k = seen ? next.recs.findIndex((r) => r.requestId === seen) : next.recs.length
      setPos(k < 0 ? null : k)
    }
    setSeenDay({ srvRec, today, synced }); setDay(next)
  }
  const got = day.recs.length
  const limited = recLimitDay === today // 서버가 오늘 5회를 다 썼다고 답했는지 (429)
  /** 오늘 남은 추천 횟수. 받은 개수, 마지막 추천의 remaining(다른 기기에서 받은 것까지 반영), 서버 오늘 목록의 remaining 중 가장 작은 값.
   *  서버 값을 같이 보는 것은 옷 0벌 추천이 카드에서 빠져 받은 개수가 실제 횟수보다 적을 수 있어서 (리뷰 #243-3).
   *  서버가 429로 답했거나 오늘 목록 조회가 0회라고 했으면 0 (queries/outfits.ts의 useTodayOutfits가 recLimitDay를 둠) */
  const remaining = limited ? 0 : Math.max(0, Math.min(DAILY_RECS - got, day.recs[got - 1]?.remaining ?? DAILY_RECS, srvLeft ?? DAILY_RECS))
  /** 오늘 더 받을 수 없는지 (5개를 다 받았거나 서버가 0회라고 함) */
  const done = remaining <= 0
  /** 카드 줄의 칸 수: 받은 추천 + (더 받을 수 있거나 받는 중이면) '다음 코디' 빈 카드 하나 */
  const slots = got + (!done || receiving ? 1 : 0)
  /** 홈에 들어왔을 때 보여 줄 칸 (12/3 요청): 더 받을 수 있으면 다음 코디 빈 카드(예: 1개 받았으면 2번째 자리),
   *  다 받았으면 마지막으로 본 추천 */
  const entry = !done ? got : Math.min(day.idx, Math.max(0, got - 1))
  const at = Math.min(pos ?? entry, Math.max(0, slots - 1))
  /** 지금 보고 있는 추천. 빈 카드를 보고 있거나 오늘 아직 안 받았으면 null */
  const shown = day.recs[at] ?? null
  /** 추천을 받을 때 고른 스타일 이름 ('추천'으로 받았으면 '추천') */
  const styleOf = (r: Recommendation) => day.styles[r.requestId] ?? '추천'

  // 코디 카드 줄(가로 스크롤). 손으로 넘기면 보고 있는 칸(pos)을 바꾸고, 버튼으로 칸이 바뀌면 그 칸으로 스크롤한다
  const trackRef = useRef<HTMLDivElement>(null)
  const firstScroll = useRef(true)
  /** 코드가 부드럽게 넘기는 중인 칸 번호. 넘어가는 동안 지나치는 칸을 '보고 있는 칸'으로 잘못 잡지 않게 그동안 손 넘기기 처리를 쉰다 */
  const autoTo = useRef<number | null>(null)
  /** 손으로 넘겨서 바뀐 칸 번호. 이 칸으로 바뀐 것은 코드가 다시 스크롤하지 않는다.
   *  (12/3 버그: 손으로 미는 도중 카드가 절반쯤 넘어가 보는 칸이 바뀌면, 코드가 그 칸으로 부드럽게 넘기기를 다시 걸어
   *   손가락 움직임과 부딪쳐 카드가 움찔했다) */
  const userTo = useRef<number | null>(null)
  /** 칸 i의 왼쪽 끝 스크롤 위치 (줄의 왼쪽 여백만큼 빼서 카드가 여백 자리에 맞게) */
  const leftOf = (el: HTMLDivElement, i: number) => {
    const card = el.children[i] as HTMLElement | undefined
    return card ? card.offsetLeft - el.offsetLeft - parseFloat(getComputedStyle(el).paddingLeft || '0') : 0
  }
  useEffect(() => {
    const el = trackRef.current; if (!el) return
    if (userTo.current === at) { userTo.current = null; firstScroll.current = false; return }
    userTo.current = null
    const left = leftOf(el, at)
    if (Math.abs(el.scrollLeft - left) < 4) { firstScroll.current = false; return }
    // 처음 그릴 때(탭에서 돌아왔을 때)는 바로 그 자리에, 그 뒤에는 부드럽게 넘긴다
    const reduce = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const smooth = !firstScroll.current && !reduce
    firstScroll.current = false
    autoTo.current = smooth ? at : null
    el.scrollTo({ left, behavior: smooth ? 'smooth' : 'auto' })
    // 넘기기가 끝났다는 신호(scrollend)를 못 받는 브라우저도 있어 잠시 뒤 쉬기를 푼다
    if (smooth) { const t = window.setTimeout(() => { autoTo.current = null }, 900); return () => clearTimeout(t) }
  }, [at, slots])
  /** 점을 눌렀을 때: 그 칸으로 부드럽게 넘긴다(아래 effect가 스크롤). 받은 코디면 마지막으로 본 번호로 적어 둔다 */
  const goCard = (k: number) => {
    if (k >= slots || k === at) return
    setPos(k)
    if (k < got) { setTodayRecIndex(k); setDay(loadTodayRecs(today)) }
  }
  /** 손으로 넘길 때: 가장 가까운 칸을 보고 있는 칸으로 둔다. 받은 추천이면 마지막으로 본 번호로 적어 둔다(todayRecs.ts) */
  const onTrackScroll = () => {
    const el = trackRef.current; if (!el || el.children.length < 2) return
    if (autoTo.current !== null) {
      // 코드가 넘기는 중: 목표 칸에 닿으면 쉬기를 풀고, 그 전에는 무시한다
      if (Math.abs(el.scrollLeft - leftOf(el, autoTo.current)) < 4) autoTo.current = null
      return
    }
    const step = leftOf(el, 1) - leftOf(el, 0)
    const i = Math.max(0, Math.min(slots - 1, Math.round(el.scrollLeft / step)))
    if (i === at) return
    userTo.current = i
    setPos(i)
    if (i < got) { setTodayRecIndex(i); setDay(loadTodayRecs(today)) }
  }

  // 받은 추천이 있을 때 '이 코디를 고른 이유'를 보여 준다. 아래 값은 그 칸에 쓴다
  const o = outfits[oi], same = comboKey(c) === appliedKey
  const ps = wearList(c)
  const tr = same ? TRENDS.find((t) => t.k === o?.ref) : TRENDS.find((t) => t.up && ps.some((it) => it.tags.includes(t.k)))
  const rec = ps.filter((it) => isPast(it, recentDays)), hidden = fresh ? items.filter((it) => isPast(it, recentDays)).length : 0
  const layers = EXTRA.filter((k) => c[k]).length, okN = layersFor(weather.now)
  const wx = `지금 ${weather.now}°라 상의 위로 ${okN}겹까지 겹쳐 입기 좋아요${layers > okN ? ` (지금 ${layers}겹)` : ''}`
  const note = [rec.length ? wornNote(rec[0]) : hidden ? `최근 ${recentDays}일 안에 입은 옷 ${hidden}벌은 빼고 보여드려요` : '', wx].filter(Boolean).join(' · ')
  // 아바타 보기는 받은 추천을 보고 있을 때만 (빈 카드·처음 안내에서는 사진 보기로 그린다)
  const isAvatar = view === 'avatar' && !!shown
  // 제목 옆에 보여 줄 위치(시/도 영어 이름). 아바타 보기이거나 지역을 모르면(또는 목록에 없는 이름이면) null이라 숨긴다
  const place = !isAvatar && region ? sidoEnglish(region) : null
  // 추천 이유: 서버가 준 이유. 비어 있으면 기본 문구
  const why = shown ? (shown.reasons.join(' ') || '오늘 날씨와 내 옷장으로 고른 코디예요') : ''
  // 보기를 바꾸면 맨 위로. 기기에 따라 화면 칸 또는 페이지 전체를 올린다 (scrollMode.ts)
  const setView = (v: typeof view) => { home.setHomeView(v); scrollToTop(scrRef.current) }
  /**
   * [코디 추천받기]를 눌렀을 때 (하단 고정 줄). 오늘 남은 횟수가 없으면 아무것도 하지 않는다 (버튼도 꺼짐).
   * 서버에 코디 추천을 하나 받는다 (queries/outfits.ts의 useRecommend). 내 지역 격자와 고른 스타일('추천'이면 보내지 않음)을 보낸다.
   * - 옷장이 비었으면(0벌) 추천 서버를 부르지 않고 옷 등록을 안내한다 (12/3, askAddClothes). 서버까지 갔다 오지 않고 앱에서 바로 끊는다.
   *   옷 수를 아직 모르면(받는 중·실패) 막지 않고 서버에 맡긴다 (서버도 빈 옷장이면 EMPTY_CLOSET으로 알려 줌)
   * - 내 지역을 모르면(격자 없음) 보내지 않고 위치를 켜 달라고 알린다 (명세: location 필수)
   * - 누르면 '다음 코디' 빈 카드로 넘어가 '맞추는 중'을 보여 주고, 받으면 그 자리에 코디 카드가 나온다 (12/3: 사진 돌리기 애니메이션 없앰)
   * - 실패하면 빈 카드에 그대로 머문다(이유는 useRecommend가 알림). 자동으로 다시 보내지 않는다 (다시 보내면 새 추천·횟수 소비)
   */
  const nextRec = () => {
    setStyleOpen(false)
    if (busy || done) return
    if (closetCount === 0) return askAddClothes()
    const grid = loadGrid()
    if (!grid) return toast('위치를 켜면 오늘 날씨에 맞는 코디를 추천받을 수 있어요')
    const style = (RECOMMEND_STYLES as readonly string[]).includes(pickedStyle ?? '') ? pickedStyle as RecommendStyle : null
    setPos(got)
    recommend.mutate({ grid, style })
  }
  // 받은 추천 카드 아래 '이 코디로 입을래요' 버튼(아바타 보기에서도 같이 씀). 지금 보는 추천을 고른다(useSelectOutfit). 이미 골랐으면 막는다.
  // 아바타 보기에서는 하나뿐인 주요 버튼이라 검은 버튼(solid)으로 그린다 (12/1 시안)
  const recDone = !!shown && (day.picked === shown.requestId || recPicked === shown.requestId)
  const wearBtn = (
    <button className={`btn ${isAvatar ? 'solid full' : ''}`} disabled={!shown || recDone || busy} onClick={() => { if (shown) askSelect(shown) }}>{recDone ? '오늘 코디로 정했어요' : '이 코디로 입을래요'}</button>
  )

  // 추천 이유 칸 아래 줄: 어떤 기준으로 골랐는지 (취향 / 참고한 유행)
  const ref = pref.mode === 'taste'
    ? <>내 취향 <b>{pref.styles.join('·')}</b>에 맞춰 골랐어요</>
    : tr ? <>참고한 유행 <b>{tr.k}</b> · {tr.why}</> : '참고한 유행 없음 · 오래 안 입은 옷 위주로 골랐어요'

  // 하단 왼쪽 스타일 칸: 다 받은 뒤에는 고르는 버튼 대신 지금 보는 카드의 스타일을 보여 준다 (12/3)
  const cardStyle = done && got ? styleOf(day.recs[Math.min(at, got - 1)]) : null

  return (
    <section className="screen on" id="s-home" ref={scrRef}>
      <div id="h-fold" className="pad">
        <div className="hhead">
          <div className={`h1row ${place ? 'hloc-row' : ''}`}>
            {isAvatar ? <h1>My <i>Avatar</i></h1> : <h1>Today’s <i>Look</i></h1>}
            {/* 아바타 보기에서는 '닫기'로 사진 보기로 돌아간다 */}
            {isAvatar && <button className="link" onClick={() => setView('rows')}>닫기</button>}
            {/* 위치('in Seoul'): 내 지역의 시/도를 영어로. 작고 누운 얇은 글씨 + 밑줄(눌러서 바꿀 수 있다는 표시).
                누르면 위치를 다시 맞춘다 (locate.tsx의 locateNow). 지역을 모르면 숨기고, 위쪽 날씨 칸의 '위치 켜기'가 그 역할을 맡는다 */}
            {place && <button className="hloc" aria-label={`현재 위치 ${place}, 눌러서 내 위치로 다시 맞추기`} onClick={() => { void locateNow() }}>in {place}</button>}
          </div>
        </div>
        {!isAvatar ? (
          <>
          {/* 코디 카드 줄 (12/3 개편): 오늘 받은 추천을 한 장씩 카드로 놓고 옆으로 밀어 넘겨 본다. 다음 카드가 살짝 보여 밀 수 있다는 걸 알린다.
              더 받을 수 있으면 맨 뒤에 '다음 코디' 빈 카드가 있고, [코디 추천받기]를 누르면 그 자리에 새 코디가 나온다.
              오늘 하나도 안 받았으면 처음 안내 카드 하나만 */}
          {(got > 0 || receiving) && (
            <div className="rail-head">
              <span className="lab">오늘의 추천 코디</span>
              <span className="cnt">{at < got ? String(at + 1).padStart(2, '0') : <span>{String(at + 1).padStart(2, '0')}</span>} <span>/ {String(DAILY_RECS).padStart(2, '0')}</span></span>
            </div>
          )}
          {!got && !receiving ? (
            <div className="lookintro">
              <p className="eyb">Five looks</p>
              <h2>오늘 입을 코디 {DAILY_RECS}벌</h2>
              <p className="lead">오늘 날씨와 내 옷장의 옷으로<br />코디 {DAILY_RECS}벌을 하나씩 맞춰 드려요.</p>
              <div className="li-slots" aria-hidden="true">{Array.from({ length: DAILY_RECS }, (_, k) => <span key={k}>{String(k + 1).padStart(2, '0')}</span>)}</div>
            </div>
          ) : (
            <div className="looktrack" ref={trackRef} onScroll={onTrackScroll}>
              {day.recs.map((r, i) => <LookCard key={r.requestId} rec={r} n={i + 1} style={styleOf(r)} />)}
              {(!done || receiving) && (
                /* key에 번호를 넣어 새 추천이 오면 빈 카드를 새로 만든다. 같은 칸을 다시 쓰면 브라우저가 맞춰 두던 이 칸을 따라
                   한 칸 뒤로 넘어가 버려서, 방금 받은 코디를 못 보고 다음 빈 카드가 보였다 (12/3) */
                <div key={`ghost-${got}`} className="lookcard ghost" aria-busy={receiving}>
                  <span className="gno">{String(got + 1).padStart(2, '0')}</span>
                  {receiving ? <p>내 옷장에서<br />코디를 맞추는 중이에요</p> : <>
                    <span className="gst">다음 코디 · <b>{pickedStyle ?? '추천'}</b></span>
                    <p>왼쪽 아래에서 스타일을 고르고<br /><b>코디 추천받기</b>를 누르면 여기 나와요</p>
                  </>}
                </div>
              )}
            </div>
          )}
          {/* 점: 받은 코디 = 채운 점, 보고 있는 칸 = 긴 막대, 아직 안 받은 자리 = 빈 점.
              점을 누르면 그 칸의 카드로 넘어간다 (12/3): 받은 코디 칸과 '다음 코디' 빈 카드 칸만 누를 수 있고,
              그 뒤의 아직 없는 칸은 막는다. 점은 작아서 누르기 쉽게 버튼 칸을 크게 잡고 점만 가운데에 그린다 */}
          {(got > 0 || receiving) && (
            <div className="lookdots" role="group" aria-label="추천 코디 넘기기">
              {Array.from({ length: DAILY_RECS }, (_, k) => (
                <button key={k} type="button" className={k === at ? 'cur' : k < got ? 'got' : ''} disabled={k >= slots}
                  aria-label={k < got ? `${k + 1}번째 코디 보기` : `${k + 1}번째 코디 자리`} aria-current={k === at ? 'true' : undefined}
                  onClick={() => goCard(k)}><i /></button>
              ))}
            </div>
          )}
          {/* 카드 바로 아래: [이 코디로 입을래요][아바타로 보기]. 받은 추천이 하나라도 있으면 자리를 두고, 빈 카드를 보고 있으면 끈다 */}
          {got > 0 && (
            <div className="hdock2">
              <div className="row2">
                {wearBtn}
                <button className="btn avbtn" disabled={!shown || busy} onClick={() => askGender(() => setView('avatar'))}><TabIcon name="my" />아바타로 보기</button>
              </div>
            </div>
          )}
          </>
        ) : (
          <>
            {/* 흰 카드: 왼쪽 아바타 칸(가상 피팅) + 오른쪽 이 추천 코디의 옷 사진 줄 (12/1 시안). isAvatar면 shown이 늘 있다 */}
            {shown && (
              <div className="avcard">
                <FittingStage rec={shown} />
                {/* 옷 사진은 룩북 카드와 같은 순서(겉옷이 위). 내 옷은 누르면 옷 상세, 기본 옷(목업)은 상세가 없어 누를 수 없다 */}
                <div className="avcol">
                  {[...shown.items].sort((a, b) => cardRank(a.category) - cardRank(b.category)).slice(0, 5).map((it) => {
                    const name = it.name ?? it.sub_category ?? it.category
                    const inner = <>
                      <span className="ph">{it.preview_url ? <img src={it.preview_url} alt="" /> : <b>{name}</b>}</span>
                      <span className="k">{it.category}</span>
                    </>
                    return isMyItem(it.id)
                      ? <button key={it.id} className="avpc" aria-label={`${it.category} ${name} 자세히 보기`} onClick={() => openClosetItem({ id: it.id, name, previewUrl: it.preview_url })}>{inner}</button>
                      : <div key={it.id} className="avpc">{inner}</div>
                  })}
                </div>
              </div>
            )}
            {/* 아바타 보기에서는 입기 버튼 하나만 */}
            <div className="hdock2">{wearBtn}</div>
            {/* 맨 아래 여백: 성별을 바꾸는 곳 안내 (12/1) */}
            <p className="avnote">성별은 MY › 설정에서 바꿀 수 있어요</p>
          </>
        )}
      </div>
      {/* 아바타 보기는 한 화면짜리라 아래 안내와 트렌드는 사진 보기에서만 보여 준다 */}
      {!isAvatar && <>
      <div className="pad hmore">
        {/* 이 코디를 고른 이유: 추천 이유 · 참고한 유행(또는 취향) · 최근 입은 옷·겹쳐 입기 안내를 한 칸에 모은다.
            첫 화면에는 카드와 버튼만 보이게 하려고 카드 아래(아래로 내려야 보이는 자리)에 둔다 (11/27 피드백).
            받은 추천 카드를 보고 있을 때만 (빈 카드·처음 안내에는 고른 코디가 없다) */}
        {shown && (
          <div className="why">
            <p className="eyebrow">Why this look</p>
            <p className="why-main">{why}</p>
            <p>{ref}</p>
            {note && <p>{note}</p>}
          </div>
        )}
        <div className="toggles"><button className="tg" aria-pressed={fresh} onClick={() => home.setFresh(!fresh)}>최근 입은 옷 빼고 추천</button></div>
      </div>
      <Trend />
      {/* 하단 고정 버튼 줄(11/30 시안): .screen(스크롤 칸)의 마지막 자식이라 sticky로 하단 탭 바로 위에 붙는다.
          [스타일 추천]: 누르면 위로 스타일 목록이 펼쳐진다. 기본 선택은 '추천'(pickedStyle === null).
          스타일을 고르면 목록이 닫히고 다음 코디 빈 카드의 '다음 코디 · ○○'와 다음 서버 추천 요청의 스타일이 바뀐다.
          오늘 다 받았으면 고르는 버튼 대신 지금 보는 카드의 스타일을 보여 준다 (12/3).
          [코디 추천받기]: 서버에 코디 추천을 하나 받는다 (nextRec). 오늘 하나도 안 받았으면 둘레가 퍼지며 눌러야 할 곳을 알린다.
          다 받았으면 버튼을 끄고 그 자리에 안내 문구를 보여 준다 (12/3: 따로 있던 '모두 받았어요' 화면 대신) */}
      <div className="hdock3">
        {styleOpen && <>
          {/* 목록 밖(위쪽 화면)을 누르면 닫히는 막. 목록과 버튼 줄은 이 막 위에 있다 */}
          <div className="styleup-scrim" onClick={() => setStyleOpen(false)} />
          <div className="styleup" role="listbox" aria-label="스타일 추천">
            <p className="hstyle-k">STYLE · 트렌드 기반 원하는 스타일로 추천받기</p>
            {[[null, '기본 · 오래 안 입은 옷과 유행 기반'], ...STYLES.map(([n, d]) => [n, d] as const)].map(([st, desc], i) => (
              <button key={st ?? '추천'} role="option" aria-selected={pickedStyle === st} className={`su-row ${pickedStyle === st ? 'on' : ''}`} style={{ animationDelay: `${i * 28}ms` }}
                onClick={() => { home.setPickedStyle(st); setStyleOpen(false); if (!done) setPos(got) }}><b>{st ?? '추천'}</b><span>{desc}</span></button>
            ))}
          </div>
        </>}
        {/* 다 받았는데 이 기기에 받은 코디가 없으면(다른 기기에서 받음 등) 보여 줄 스타일도, 고를 일도 없어 칸을 숨기고
            오른쪽 안내가 줄을 다 쓰게 한다. 전에는 넓은 [추천] 버튼이 남아 안내 문구가 버튼 밖으로 삐져나왔다 (12/3) */}
        {done && !receiving && !got ? null : cardStyle ? (
          <div className="stylebtn fixed" aria-label={`이 코디의 스타일 ${cardStyle}`}><small>Style</small><b>{cardStyle}</b></div>
        ) : (
          <button className={`btn stylebtn ${styleOpen ? 'open' : ''}`} id="h-style" aria-haspopup="listbox" aria-expanded={styleOpen} aria-label={`스타일 추천, 지금 ${pickedStyle ?? '추천'}`} disabled={receiving} onClick={() => setStyleOpen(!styleOpen)}>
            {/* 버튼 글자는 지금 고른 스타일 이름('추천', '미니멀' …) */}
            <StyleIc /><span>{pickedStyle ?? '추천'}</span><ChevUp />
          </button>
        )}
        {done && !receiving ? (
          <button className="btn spinbtn done" id="h-spin" disabled>
            <CheckIc /><span className="txt">오늘의 추천 코디를 모두 받았어요<small>내일 다시 {DAILY_RECS}벌을 받을 수 있어요</small></span>
          </button>
        ) : (
          /* 추천을 받는 중에만 막고 아이콘을 돌린다(.busy). 저장·고르기 중에는 모양을 바꾸지 않고, 눌러도 nextRec이 무시한다 */
          <button className={`btn spinbtn ${receiving ? 'busy' : ''} ${!got && !receiving ? 'first' : ''}`} id="h-spin" disabled={receiving} onClick={nextRec}>
            <SpinIc /><span>{receiving ? '맞추는 중' : '코디 추천받기'}</span>{got > 0 && !receiving && <small>남은 {remaining}번</small>}
          </button>
        )}
      </div>
      </>}
    </section>
  )
}

/** 체크 표시 (오늘 추천을 다 받은 버튼) */
const CheckIc = () => <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M8 12.5l2.8 2.8L16.5 9.5" /></svg>

/** 받은 추천 코디 한 장: 옷 사진 묶음(큰 칸 하나 + 나머지) · Look 번호 · 스타일 태그 · 저장 버튼 · 옷 이름들.
 *  서버 옷이라 사진·종류·이름만 보여 준다. 사진이 없으면 칸에 옷 이름을 적는다 */
function LookCard({ rec, n, style }: { rec: Recommendation; n: number; style: string }) {
  const its = [...rec.items].sort((a, b) => cardRank(a.category) - cardRank(b.category))
  const nameOf = (it: Recommendation['items'][number]) => it.name ?? it.sub_category ?? it.category
  const gone = useIsDeletedItem()
  // 저장 버튼: 오늘 받은 추천을 저장한 코디로 (기본 옷 포함). saved는 이 카드에서 저장했거나 이미 저장돼 있던(409) 표시라
  // 채운 아이콘으로 바꾸고 다시 보내지 않는다. 서버 저장 목록에는 추천 id가 없어서, 앱을 새로 열면 빈 아이콘으로 돌아간다
  const saveRec = useSaveRecommendation(), busy = useCalendarBusy()
  const [saved, setSaved] = useState(false)
  const save = () => {
    if (saved) return toast('이미 저장한 코디예요. 저장한 코디에서 볼 수 있어요')
    if (!hasMyItem(rec)) return toast(NO_SAVE_MOCK)
    if (busy) return
    // 가짜 데이터 상태에서만 쓰는 옷 목록 (서버로는 requestId만 간다)
    const pieces = rec.items.map((it) => ({ id: it.id, name: it.name, category: it.category, previewUrl: it.preview_url, mock: !isMyItem(it.id) }))
    saveRec.mutate({ requestId: rec.requestId, pieces }, {
      onSuccess: () => { setSaved(true); toast('코디를 저장했어요. 캘린더의 저장한 코디에서 볼 수 있어요') },
      onError: (e) => { if (e instanceof ApiError && e.status === 409) setSaved(true) },
    })
  }
  return (
    <div className="lookcard">
      <div className={`lc-photos n${Math.min(its.length, 5)}`}>
        {/* 옷을 누르면 옷장 화면과 같은 옷 상세 창을 연다 (12/3, components/lightbox.tsx의 openClosetItem).
            추천 옷의 id는 내 옷장 옷 id(숫자)라 그대로 상세를 불러온다. 기본 옷(목업, id가 숫자가 아님)은 내 옷장 옷이 아니라 상세가 없어 누를 수 없다 */}
        {/* 추천을 받은 뒤 옷장에서 지운 옷(12/3, queries/items.ts useIsDeletedItem)은 사진 자리에 안내만 두고 종류 표시·이름 줄은 그대로 둔다.
            지운 옷은 상세가 없어(404) 누를 수 없게 div로 그린다 */}
        {its.slice(0, 5).map((it) => {
          if (gone(it.id)) return <div key={it.id} className="lc-slot gone">옷장에서 삭제된 옷입니다.<span className="cat">{it.category}</span></div>
          const inner = <>
            {it.preview_url ? <img src={it.preview_url} alt="" /> : <span className="lbl">{nameOf(it)}</span>}
            <span className="cat">{it.category}</span>
          </>
          return isMyItem(it.id)
            ? <button key={it.id} type="button" className="lc-slot" aria-label={`${nameOf(it)} 자세히 보기`} onClick={() => openClosetItem({ id: it.id, name: nameOf(it), previewUrl: it.preview_url })}>{inner}</button>
            : <div key={it.id} className="lc-slot">{inner}</div>
        })}
      </div>
      <div className="lc-meta">
        <span className="no">Look {String(n).padStart(2, '0')}</span>
        <span className="lc-right">
          <span className="st">{style}</span>
          {/* 저장 (12/3): 마음에 드는 코디를 나중에 입으려고 '저장한 코디'에 넣는 버튼 (POST /api/saved-outfits { requestId }).
              내 옷과 기본 옷이 섞인 코디는 기본 옷까지 함께 저장된다. 기본 옷만 있는 코디는 막고 안내한다 (hasMyItem).
              저장하면 채운 아이콘(SaveIc on)으로 바뀐다 */}
          <button className="lc-save" aria-label={saved ? '저장한 코디' : '이 코디 저장하기'} aria-pressed={saved} onClick={save}><SaveIc on={saved} /></button>
        </span>
      </div>
      <p className="lc-names">{its.map(nameOf).join(' · ')}</p>
    </div>
  )
}

/** 아바타 칸 비었을 때의 사람 모양 (피팅 전·만드는 중) */
const Figure = () => <svg className="fitfig" viewBox="0 0 48 64" aria-hidden="true"><circle cx="24" cy="10" r="7" /><path d="M10 22h28l-6 16v22M16 60V38l-6-16" /></svg>

/**
 * 아바타 보기의 왼쪽 칸: 이 추천 코디를 마네킹에 입힌 사진 (가상 피팅, BE #179).
 * 입력: rec = 보고 있는 추천 코디. 마네킹 성별은 사용자 성별(gender.ts, 아바타 보기에 들어올 때 askGender로 정함)
 * 보여 주는 것 (위에서부터 먼저 맞는 것)
 *  1) 이 추천·성별로 완성된 사진이 있으면 사진. 누르면 크게 보기 창. 사진을 못 불러오면(서버에서 지워짐 등) 4)로 돌아가 다시 입힐 수 있게
 *  2) 이 추천을 만드는 중이면 '옷 사진 정리 중'(waitingFor TIDY) 또는 '입히는 중' + 다른 화면에 가도 된다는 안내.
 *     확인을 시작한 지 2분이 지났으면(3초마다 묻기를 멈춤) '아직 만드는 중이에요' + [다시 확인] (명세 OUTFIT_API.md §3-1 133줄).
 *     상태는 FittingWatcher와 같은 쿼리를 읽어서 요청이 늘지 않는다. 이 칸이 처음 그려질 때(아바타 보기에 들어올 때) 한 번 묻는다
 *  3) 입힐 수 없는 코디(하의·원피스 없음·같이 있음, 상의 3벌·다른 종류 2벌 이상 — fitProblem), 다른 코디를 만드는 중, 오늘 5번을 다 씀이면 이유만
 *  4) [아바타에 입혀 보기]
 */
function FittingStage({ rec }: { rec: Recommendation }) {
  // 성별을 모르면 보내지 않는다(null): 서버가 프로필 성별을 쓰고, 그것도 없으면 SEX_REQUIRED 안내가 뜬다.
  // 예전에는 'female'로 보내 남자 사용자도 여자 마네킹으로 만들어질 수 있었다 (리뷰 #220-9)
  const avatar = loadGender()
  const result = useFittingStore((s) => s.done[resultKey(rec.requestId, avatar)])
  const job = useFittingStore((s) => s.job)
  const limited = useFittingStore((s) => s.limitDay) === useClockStore((s) => s.today)
  const request = useRequestFitting(), requesting = useFittingRequesting()
  const mine = !!job && job.requestId === rec.requestId && job.avatar === avatar
  // 다른 코디의 작업이어도 같은 쿼리를 읽는다: 아바타 보기에 들어올 때 한 번 물어서, 끝났으면 FittingWatcher가 처리해 버튼이 다시 나온다
  const { data, refetch, isFetching } = useFittingStatus(job?.jobId ?? null, job?.startedAt ?? 0)
  const slow = useFittingSlow(job?.jobId ?? null, job?.startedAt ?? 0)
  // 완성 사진을 불러오지 못한 주소. 그 주소면 사진 대신 다시 입히기 버튼을 보여 준다 (주소가 바뀌면 저절로 풀린다)
  const [broken, setBroken] = useState<string | null>(null)

  if (result && broken !== result.imageSrc) {
    return (
      <button className="astage fitimg" aria-label="아바타 피팅 사진 크게 보기" onClick={() => fittingPhotoModal(result.imageSrc)}>
        <img src={result.imageSrc} alt="이 코디를 입힌 아바타" onError={() => setBroken(result.imageSrc)} />
      </button>
    )
  }
  if (mine && slow) {
    return (
      <div className="astage fitwait">
        <Figure />
        <p>아직 만드는 중이에요</p>
        <button className="btn" disabled={isFetching} onClick={() => void refetch()}>{isFetching ? '확인하는 중' : '다시 확인'}</button>
        <small>앱을 다시 열거나 돌아오면<br />이어서 확인해요</small>
      </div>
    )
  }
  if (mine) {
    return (
      <div className="astage fitwait" aria-busy="true">
        <Figure />
        <p><SpinIc />{data?.waitingFor === 'TIDY' ? '옷 사진을 정리하는 중이에요' : '아바타에 입히는 중이에요'}</p>
        <small>15~30초쯤 걸려요.<br />다른 화면에 가도 완성되면 알려 드려요</small>
      </div>
    )
  }
  // 입혀 볼 수 없는 코디(구성 조건, fitProblem)면 그 이유를 버튼 대신 보여 준다
  const why = fitProblem(rec)
    ?? (job ? '다른 코디를 입히는 중이에요. 끝나면 입혀 볼 수 있어요'
    : limited ? '오늘 아바타 피팅 5번을 모두 썼어요' : null)
  return (
    <div className="astage fitwait">
      <Figure />
      {broken && <p>사진을 불러오지 못했어요</p>}
      {why ? <small>{why}</small> : <>
        <button className="btn solid" disabled={requesting} onClick={() => request.mutate({ rec, avatar })}>{requesting ? '맡기는 중' : '아바타에 입혀 보기'}</button>
        <small>AI가 이 코디를 마네킹에 입혀 줘요<br />하루 5번 · 15~30초</small>
      </>}
    </div>
  )
}

/* ---------- 홈 아래 트렌드 ---------- */

/** 트렌드 코디("이 ○○로 코디 받기")에 함께 붙일 옷 하나를 고른다.
 *  입력: items = 가짜 옷장, recentDays = 최근 입은 옷 기준, prefer = 원래 짝지어 둔 옷 id, cat = 필요한 종류(상의·하의·아우터)
 *  결과: 붙일 옷 id. 고를 옷이 없으면 null(그 칸은 비운 채로 코디를 만든다)
 *  - 짝지어 둔 옷이 옷장에 그대로 있으면 그 옷을 쓴다. 기본 옷장에서는 화면이 전과 같게 보이도록
 *  - 그 옷이 지워졌거나 추천에서 뺀 옷(ex)이면, 지금 옷장에 남은 같은 종류의 옷으로 바꾼다.
 *    전에는 id를 고정으로 적어서, 지운 옷이 코디에 들어가 저장되고 캘린더에서 byId(id)!가 터질 수 있었다
 *  - 최근 입은 옷은 되도록 피하고, 그런 옷밖에 없으면 그거라도 쓴다.
 *    오늘 입은 옷은 최근 입은 옷으로 치지 않는다(isPast). 오늘을 포함하면 트렌드 코디를 입자마자
 *    방금 입은 옷이 '최근 입은 옷'이 되어 코디가 다른 옷으로 바뀌었다. 홈 추천 줄(pool)과 같은 기준이다 */
function pairFor(items: Item[], recentDays: number, prefer: number, cat: Item['cat']) {
  const usable = (i?: Item | null): i is Item => !!i && !i.ex && i.cat === cat
  const p = findItem(items, prefer)
  if (usable(p)) return p.id
  const pool = items.filter(usable)
  return (pool.find((i) => !isPast(i, recentDays)) || pool[0])?.id ?? null
}
/** 서버 트렌드 상태 중 순위를 보여 주지 않을 때의 안내 문구. LOADING·ERROR는 서버 상태가 아니라 이 화면의 상태다 (명세 §3 '서비스 상태') */
const TREND_TEXT: Record<'LOADING' | 'ERROR' | 'DISABLED' | 'PREPARING' | 'EXPIRED', string> = {
  LOADING: '순위를 불러오고 있어요',
  ERROR: '순위를 불러오지 못했어요',
  DISABLED: '아직 제공하지 않는 기능이에요',
  PREPARING: '순위를 준비하고 있어요',
  EXPIRED: '순위 기준이 오래되어 지금은 보여 드릴 수 없어요',
}

/**
 * 홈 아래 패션 트렌드: 남성의류·여성의류 카테고리별 상승 키워드 순위 (서버, BE #234, queries/trends.ts의 useFashionTrends).
 * 네이버 쇼핑인사이트의 과거 클릭 지수로 계산한 자체 순위라 예측·공식 순위가 아님을 함께 적는다.
 * 보여 주는 것 (명세 §5 'FE 연동 기준')
 *  - READY: 고른 카테고리의 순위(+상승률). 그 카테고리가 비면 '상승한 키워드가 없어요'(정상 빈 상태, 실패·준비 중이 아님)
 *  - STALE: 이전 기준일 안내와 함께 순위 (자정~아침 6시 갱신 전에도 생길 수 있어 '실패'라고 하지 않는다)
 *  - DISABLED·PREPARING·EXPIRED·만료 시점이 지남: 안내만, 순위는 숨김
 *  - 처음 받는 중: '불러오고 있어요', 처음부터 실패: 안내 + [다시 시도]
 *  - 받아 둔 값이 있는데 다시 받기만 실패: 받아 둔 상태를 두고 짧은 안내를 붙인다 (순위는 만료 전까지만, 만료는 늘리지 않음)
 *  - 고른 키워드 아래에는 내 옷장(가짜 옷장)의 같은 태그 옷과 '이 ○○로 코디 받기'(TrendCloset). 이 코디는 클릭 추이 API와 별개다
 * 고른 카테고리·키워드·코디 펼침은 홈 저장소(trend)에 있어 탭을 옮겼다 와도 남는다. 키워드가 순위에 없으면 1위를 고른다
 */
function Trend() {
  const { trend, setTrend } = useHomeStore()
  const { category, keyword } = trend
  const q = useFashionTrends()
  const data = q.data
  const expired = useTrendExpired(data?.deadline ?? null)
  const status = data ? (expired ? 'EXPIRED' : data.status) : q.isError ? 'ERROR' : 'LOADING'
  const showRanking = status === 'READY' || status === 'STALE'
  const entries = showRanking && data ? data[category] : []
  const selected = entries.find((e) => e.keyword === keyword) ?? entries[0]
  const asOf = data?.asOf ? formatDateKey(data.asOf) : null
  return (
    <>
      <div className="tdiv" id="h-trend">
        <p className="eyebrow">패션 클릭 추이</p><h2>Fashion <i>Trends</i></h2>
        <p className="lead">최근 완료된 7일과 직전 7일의 평균 클릭 추이를 비교한 자체 상승 순위예요</p>
      </div>
      <div className="pad">
        {/* 받아 둔 값이 있는데 다시 받기만 실패: 받아 둔 상태(순위·준비 중 등)를 그대로 두고 짧게 알린다 (만료는 늘리지 않음) */}
        {data && q.isError && <p className="note" role="status">최신 정보를 불러오지 못해 받아 둔 내용을 보여 드려요</p>}
        {!showRanking && <>
          <p className="empty" role="status">{TREND_TEXT[status as keyof typeof TREND_TEXT]}</p>
          {/* 처음 받기 실패: 연결 실패·시간 초과·서버 오류를 구분해 한 줄 더 알린다(errorText). 같은 문구면 겹치지 않게 뺀다 */}
          {status === 'ERROR' && errorText(q.error) !== '트렌드 순위를 불러오지 못했어요' && <p className="note" role="status">{errorText(q.error)}</p>}
          {status === 'ERROR' && <button className="btn full" disabled={q.isFetching} onClick={() => void q.refetch()}>{q.isFetching ? '불러오는 중' : '다시 시도'}</button>}
        </>}
        {showRanking && <>
          {status === 'STALE' && <p className="note" role="status">{asOf ? `${asOf} 기준 순위예요` : '이전 기준 순위예요'}. 새 순위는 매일 아침 6시쯤 계산해요</p>}
          <div className="seg" id="t-seg">
            {(Object.keys(TREND_CATEGORIES) as TrendCategory[]).map((c) => (
              <button key={c} className={category === c ? 'on' : ''} aria-pressed={category === c}
                onClick={() => setTrend({ category: c, keyword: null, result: false })}>{TREND_CATEGORIES[c]}</button>
            ))}
          </div>
          <div className="list mt16">
            {entries.map((e, rank) => (
              <button key={e.keyword} className={`li trow ${e === selected ? 'sel' : ''}`} aria-pressed={e === selected}
                onClick={() => setTrend({ keyword: e.keyword, result: false })}>
                <p className="num">0{rank + 1}</p><p className="name">{e.keyword}</p>
                <p className="up">+{e.changePercent.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}%</p>
              </button>
            ))}
            {!entries.length && <p className="empty">상승한 키워드가 없어요</p>}
          </div>
        </>}
        <p className="note">출처: 네이버 쇼핑인사이트{asOf && showRanking ? ` · ${asOf} 기준` : ''}. 과거 클릭 지수로 계산한 자체 순위이며 예측이나 네이버 공식 순위가 아니에요</p>
        {selected && <TrendCloset key={`${category}:${selected.keyword}`} keyword={selected.keyword} />}
      </div>
    </>
  )
}

/**
 * 고른 트렌드 키워드와 같은 태그가 붙은 내 옷(가짜 옷장)과 '이 ○○로 코디 받기'. 코디는 홈 저장소(trend.result)로 펼친다.
 * 입력: keyword = 서버 순위의 키워드(띄어쓰기 포함 원문). 옷의 tags에 같은 글자가 있어야 내 옷으로 센다
 */
function TrendCloset({ keyword }: { keyword: string }) {
  const items = useMockStore((s) => s.items)
  const recentDays = useSettingsStore((s) => s.recentDays)
  // 코디를 펼친 키워드(trend.keyword)가 지금 키워드와 같을 때만 펼친다. 키워드를 고르지 않은 채(1위) 펼쳤는데
  // 5분마다 다시 받아 1위가 바뀌면, 누르지도 않은 새 1위 코디가 펼쳐진 채로 바뀌던 문제를 막는다 (리뷰 #238-3)
  const result = useHomeStore((s) => s.trend.result && s.trend.keyword === keyword), setTrend = useHomeStore((s) => s.setTrend)
  const resultRef = useRef<HTMLDivElement>(null)
  const mine = items.filter((i) => i.tags.includes(keyword))
  const short = keyword.split(' ').pop() ?? keyword // 마지막 낱말 (예: 체크 셔츠 → 셔츠)
  const title = mine.length ? (mine.length > 1 ? `내 옷장에 ${keyword}${iga(keyword)} ${mine.length}벌이나 있어요` : `내 옷장에 ${keyword}${iga(keyword)} 1벌 있어요`) : `내 옷장에 아직 ${keyword}${eun(keyword)} 없어요`
  const it = mine.find((x) => !isPast(x, recentDays)) || mine[0] // 오늘 입은 옷은 빼지 않음 (위 pairFor 설명과 같은 이유)
  const pair = (prefer: number, cat: Item['cat']) => pairFor(items, recentDays, prefer, cat)
  // 고른 옷의 종류에 따라 나머지 칸을 채운다. 숫자는 원래 짝지어 둔 옷(6 인디고 와이드 데님, 10 카멜 롱 코트,
  // 1 아이보리 오버핏 니트, 3 블랙 오버핏 니트, 7 블랙 플리츠 스커트, 15 화이트 하이넥 셔링 티, 16 차콜 와이드 슬랙스)이고,
  // 없으면 pairFor가 남은 옷으로 바꾼다. 15·16은 홈 추천 코디(seed.ts)의 뷔스티에 조합과 같은 짝이다
  const look: Look | null = !it ? null
    : it.cat === '상의' ? { top: it.id, bottom: pair(6, '하의'), outer: pair(10, '아우터') }
    : it.cat === '하의' ? { top: pair(1, '상의'), bottom: it.id, outer: pair(10, '아우터') }
    : it.cat === '아우터' ? { top: pair(3, '상의'), bottom: pair(7, '하의'), outer: it.id }
    // 덧입기(뷔스티에·조끼 등)는 상의 위에 겹쳐 입는 옷이라 덧입기 칸(mid)에 두고, 속에 입을 상의와 하의를 채운다.
    // 전에는 원피스와 같은 분기로 가서 상의 칸에 들어가고 하의가 비어, 입기·저장하면 덧입기가 상의로 남았다 (코드 리뷰 11/27 2번)
    : it.cat === '덧입기' ? { top: pair(15, '상의'), mid: it.id, bottom: pair(16, '하의'), outer: pair(10, '아우터') }
    : { top: it.id, bottom: null, outer: pair(10, '아우터') } // 원피스는 위아래가 한 벌이라 상의 칸에 두고 하의는 비움
  // 썸네일·입기에 쓰는 옷 목록. 입는 순서(상의 → 덧입기 → 아우터 → 하의)로 둔다. mid를 빼면 덧입기가 화면에 안 보인다
  const ps = look ? [look.top, look.mid, look.outer, look.bottom].map((id) => findItem(items, id)).filter(present) : []
  const mm = matchText(ps)
  // 트렌드 코디를 이미 보여 준 상태인지. 코디 받기를 막 눌렀을 때(false → true)만 그 위치로 스크롤하려고 둔다.
  // result는 탭을 옮겨도 남는 저장소 값이라, 처음 값을 false로 두면 홈에 돌아올 때마다 '막 열린 것'으로 보고
  // 트렌드 코디 위치로 스크롤해 버렸다. 그래서 돌아왔을 때 이미 열려 있던 결과는 '보여 준 것'으로 시작한다
  const shown = useRef(result)
  // 결과를 열고 닫을 때만 실행한다. 의존성이 없으면 홈이 다시 그려질 때마다 불렸다 (코드 리뷰 22번)
  useEffect(() => { if (result && !shown.current) showIn(resultRef.current); shown.current = result }, [result])
  return (
    <div style={{ marginTop: 22 }}>
      <p style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>{title}</p>
      <div className="grid3" style={{ marginTop: 12 }}>
        {mine.length ? mine.slice(0, 3).map((x) => <div key={x.id}><Ph item={x} label={x.name} style={{ height: 104 }} /><p className="cap">{x.name}</p></div>)
          : <div className="empty span-all" style={{ padding: '20px 0' }}>비슷한 옷이 생기면 이 키워드로 코디를 맞춰 볼게요</div>}
      </div>
      {mine.length > 0 && !result && <button className="btn solid full mt16" onClick={() => setTrend({ keyword, result: true })}>이 {short}{euro(short)} 코디 받기</button>}
      {result && look && (
        <div className="so mt16" ref={resultRef}>
          <div className="meta"><p className="nm">{keyword}{euro(keyword)} 맞춘 코디</p><button className="link" style={{ minHeight: 32 }} onClick={() => setTrend({ result: false })}>닫기</button></div>
          <PhPair items={ps} caption={(p) => p.cat} />
          <p style={{ margin: 0, fontSize: 13 }}>{ps.map((p) => p.name).join(' + ')}</p>
          <div className="match mt8"><span className={`dot ${mm.hit ? '' : 'grey'}`} /><p>{mm.t}</p></div>
          <TrendActs ps={ps} look={look} />
        </div>
      )}
    </div>
  )
}
/** 트렌드 코디 아래 버튼: 오늘 입기, 저장하기. look은 칸이 비어 있을 수 있어서(고를 옷이 없을 때) Look 타입으로 받는다 */
function TrendActs({ ps, look }: { ps: Item[]; look: Look }) {
  // 화면 안 상태로 두면 탭을 옮길 때 풀려서, 오늘 입은 기록·저장한 코디를 보고 그때그때 판단한다
  const history = useMockStore((s) => s.history), saved = useMockStore((s) => s.saved), saveLook = useMockStore((s) => s.saveLook)
  const wornNow = isWornToday(history, ps), savedNow = isSavedLook(saved, look)
  return (
    <div className="acts">
      <button className="btn solid" disabled={wornNow} onClick={() => askToday(() => wearToday(ps))}>{wornNow ? '오늘 코디로 정했어요' : '이 코디로 입을래요'}</button>
      <button className="btn" disabled={savedNow} onClick={() => {
        if (saveLook(look)) return toast('이미 저장한 코디예요')
        toast('저장했어요. 캘린더의 저장한 코디에서 볼 수 있어요')
      }}>{savedNow ? '저장했어요' : '저장하기'}</button>
    </div>
  )
}
