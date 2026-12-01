// 옷 크게 보기 창과 그 안에서 여는 창(이름 바꾸기, 옷 삭제 확인).
// lightbox는 앱 안의 옷(Item, 가짜 데이터)용이고, openClosetItem은 옷장 화면의 서버 옷(상세 API로 불러옴)용이다.
// 창을 여는 함수만 있는 파일이다. 옷 사진 칸 컴포넌트(Ph.tsx)와 한 파일에 있으면 개발 중 화면 자동 갱신이 잘 안 돼서 나눴다 (코드 리뷰 29번)
import * as itemsApi from '../api/items'
import type { ClosetDetail, ClosetListItem } from '../api/items'
import { ApiError, errorText } from '../api/error'
import { COLORS } from '../data/seed'
import type { Item } from '../data/types'
import { toLogin } from '../nav'
import { deleteItem, emit, hexOf, iga, setExcluded, setMemo, setName, worn } from '../store'
import { O, closeAll, openModal, toast } from '../ui'

/** 추천 제외를 바꾼 뒤 알림 문구. 앱 안 옷(lightbox)과 서버 옷(setClosetExcluded)이 같은 문구를 쓴다 */
const EXCLUDED_TOAST = '이 옷은 추천에 넣지 않을게요. 옷장의 추천 제외에서 되돌릴 수 있어요'
const INCLUDED_TOAST = '다시 추천에 넣을게요'

/** 사진 크게 보기 */
export function lightbox(it: Item) {
  openModal(() => (
    <>
      {/* 누르는 곳이 아니라 보여 주기만 하는 사진이라 버튼이 아닌 div (코드 리뷰 34번). .ph의 확대 커서는 끈다 */}
      <div className="ph big">
        {it.img && <img src={it.img} alt="" />}
        <span className="chip" style={{ background: hexOf(it) }} />
        <p className="lbl">{it.img ? '' : '사진 자리'}</p>
      </div>
      <h3>{it.name}</h3>
      <dl>
        <dt>이름</dt><dd>{it.name}<button className="link alias-edit" onClick={() => editName(it)}>변경</button></dd>
        <dt>메모</dt><dd>{it.memo || '없음'}<button className="link alias-edit" onClick={() => editMemo(it)}>변경</button></dd>
        <dt>종류</dt><dd>{it.cat}</dd>
        <dt>색</dt><dd>{it.color}{it.hex ? ' (사진에서 뽑은 색)' : ''}</dd>
        <dt>마지막</dt><dd>{worn(it)}</dd>
        <dt>AI 추천</dt><dd>{it.ex ? '추천에서 뺀 옷' : it.rec ? `오늘의 코디에 ${it.rec}번 추천됨` : '곧 추천 예정'}</dd>
      </dl>
      {it.credit && <p className="credit">사진 {it.credit} · Unsplash</p>}
      <div className="row2">
        <button className="btn" onClick={() => {
          setExcluded(it, !it.ex); closeAll()
          toast(it.ex ? EXCLUDED_TOAST : INCLUDED_TOAST)
        }}>{it.ex ? '다시 추천받기' : '추천에서 빼기'}</button>
        <button className="btn solid" onClick={closeAll}>닫기</button>
      </div>
      <button className="link danger lb-del" onClick={() => confirmDelete(it)}>옷장에서 삭제</button>
    </>
  ), 'lb')
}

/**
 * 이름 바꾸기 창. 50자까지(서버가 받는 이름 길이). 이름은 비울 수 없어서, 비우고 저장하면 바꾸지 않고 알려 준다.
 * 취소·저장 뒤에는 크게 보기로 돌아간다.
 * 입력하는 동안에는 화면을 다시 그릴 필요가 없어서 draft 변수에만 담아 두고, 저장할 때 한 번 반영한다.
 */
function editName(it: Item) {
  let draft = it.name
  openModal(() => (
    <>
      <h3>이름 바꾸기</h3>
      <label className="field2 alias-field"><span>이름</span>
        <input defaultValue={draft} maxLength={50} autoFocus onChange={(e) => { draft = e.target.value }} /></label>
      <div className="row2">
        <button className="btn" onClick={() => lightbox(it)}>취소</button>
        <button className="btn solid" onClick={() => {
          if (!setName(it, draft)) return toast('이름을 입력해 주세요')
          toast('이름을 바꿨어요'); lightbox(it)
        }}>저장</button>
      </div>
    </>
  ))
}

/**
 * 메모 붙이기·바꾸기 창. 50자까지. 비우고 저장하면 메모를 지운다(이름과 달리 메모는 없어도 된다).
 * 취소·저장 뒤에는 크게 보기로 돌아간다. 입력하는 동안에는 draft 변수에만 담아 두고, 저장할 때 한 번 반영한다.
 */
function editMemo(it: Item) {
  let draft = it.memo || ''
  openModal(() => (
    <>
      <h3>메모</h3>
      <p className="sub">이 옷에 대해 남겨 두고 싶은 말을 적어요. 비우면 메모가 지워져요</p>
      <label className="field2 alias-field"><span>메모</span>
        <input defaultValue={draft} maxLength={50} placeholder="예: 출근할 때 입기 좋음" autoFocus onChange={(e) => { draft = e.target.value }} /></label>
      <div className="row2">
        <button className="btn" onClick={() => lightbox(it)}>취소</button>
        <button className="btn solid" onClick={() => {
          setMemo(it, draft)
          toast(draft.trim() ? '메모를 저장했어요' : '메모를 지웠어요'); lightbox(it)
        }}>저장</button>
      </div>
    </>
  ))
}

/** 옷 삭제: 추천 코디·저장한 코디·입은 기록·입을 계획에서도 함께 빠짐 */
function confirmDelete(it: Item) {
  openModal(() => (
    <>
      <h3>이 옷을 삭제할까요?</h3>
      <p className="sub">{it.name}{iga(it.name)} 옷장에서 사라지고, 저장한 코디, 입은 기록, 입을 계획에서도 빠져요. 되돌릴 수 없어요.</p>
      <div className="row2 mt18">
        <button className="btn" onClick={() => lightbox(it)}>취소</button>
        <button className="btn solid danger" onClick={() => { deleteItem(it); closeAll(); toast('옷을 삭제했어요') }}>삭제</button>
      </div>
    </>
  ))
}

/**
 * 옷장 화면의 서버 옷 크게 보기. 상세 API(GET /api/closet/items/{id})로 불러와서 보여 준다.
 * - 누르면 화면을 어둡게 하고 가운데에 로딩 링만 돌린다(창 틀 없이, luxe.css .modal.wait). 상세가 오면 다 채운 창을 연다.
 *   링이 도는 동안 바깥을 누르거나 뒤로가기를 하면 취소된다 (가운데 창으로 띄워서 닫는 방법이 다른 창과 같다)
 * - item은 목록에서 누른 옷이다. 링의 읽어 주는 문구에 이름을 쓴다
 * - 그 사이 사용자가 창을 닫았거나 다른 창으로 바뀌었으면(O.modal이 달라짐) 결과를 버린다. 안 그러면 닫은 창이 갑자기 다시 열린다
 * - 불러오지 못하면 창을 닫고 알림을 띄운다. 로그인이 풀렸으면(401) 알림 대신 로그인 화면으로 보낸다.
 *   404(이미 없는 옷)면 옷장 목록도 다시 불러오도록 onChanged를 부른다
 * - onChanged: 이 옷이 옷장에서 바뀌었을 때(삭제 성공, 이미 없는 옷, 이름·메모 변경, 추천 제외 변경) 부른다. 옷장 화면이 목록을 다시 불러온다
 */
export function openClosetItem(item: ClosetListItem, onChanged: () => void) {
  const loading = () => <span className="spin-ring" role="status" aria-label={`${item.name ?? '옷'} 정보를 불러오는 중`} />
  openModal(loading, 'wait')
  itemsApi.getItem(item.id).then((d) => {
    if (O.modal === loading) showClosetDetail(d, onChanged, 'lb from-wait')
  }).catch((e) => {
    if (O.modal !== loading) return
    if (goLoginIf401(e)) return
    closeAll(); toast(errorText(e))
    if (e instanceof ApiError && e.status === 404) onChanged()
  })
}

/** 로그인이 풀렸으면(401) 열려 있는 창을 닫고 로그인 화면으로 보낸 뒤 true를 돌려준다. 로그인이 끝나면 옷장으로 돌아온다 (API_CONVENTION 3장 "401").
 *  창을 먼저 닫고 화면을 옮기는 순서는 다른 창 안의 버튼(설정 등)과 같다 */
function goLoginIf401(e: unknown): boolean {
  if (!(e instanceof ApiError) || e.status !== 401) return false
  closeAll(); toLogin('/closet')
  return true
}

/** 서버 옷의 이름(name 하나뿐이다). 앱에서 등록한 옷은 이름이 항상 있어서 대체 문구를 만들지 않는다.
 *  명세상 null일 수 있어 타입은 그대로 두고, null이면 빈 글자로 둔다 */
const closetName = (d: ClosetDetail) => d.name ?? ''

/** 서버 옷 상세 창. 앱 안 옷(lightbox)과 달리 입은 기록·AI 추천 횟수가 없어서 서버가 주는 값만 보여 준다.
 *  아래 버튼 줄은 앱 안 옷 창과 같다: [추천에서 빼기]·[다시 추천받기](setClosetExcluded, 서버에 저장) + [닫기].
 *  cls: 링(openClosetItem)에서 바로 넘어올 때는 'lb from-wait'로, 링 자리에서 창이 늘어나 보이지 않고 새로 떠오르게 한다 */
function showClosetDetail(d: ClosetDetail, onChanged: () => void, cls = 'lb') {
  // 칩 색: 옷의 색 코드 → 없으면 색 이름의 대표 색 → 없으면 선 색
  const chip = d.hex || (d.color && COLORS[d.color]) || 'var(--line)'
  openModal(() => (
    <>
      <div className="ph big">
        {d.previewUrl && <img src={d.previewUrl} alt="" />}
        <span className="chip" style={{ background: chip }} />
        <p className="lbl">{d.previewUrl ? '' : '사진 자리'}</p>
      </div>
      <h3>{closetName(d)}</h3>
      <dl>
        {/* 이름과 메모는 항상 보여 주고(메모가 없으면 '없음'), '변경'으로 서버에 고친다 (editClosetField) */}
        <dt>이름</dt><dd>{closetName(d)}<button className="link alias-edit" onClick={() => editClosetField(d, 'name', onChanged)}>변경</button></dd>
        <dt>메모</dt><dd>{d.memo || '없음'}<button className="link alias-edit" onClick={() => editClosetField(d, 'memo', onChanged)}>변경</button></dd>
        <dt>종류</dt><dd>{d.cat}{d.sub ? ` · ${d.sub}` : ''}</dd>
        <dt>색</dt><dd>{d.color || '고르지 않음'}</dd>
        {d.styles.length > 0 && <><dt>스타일</dt><dd>{d.styles.join(', ')}</dd></>}
        {d.tags.length > 0 && <><dt>태그</dt><dd>{d.tags.join(', ')}</dd></>}
        <dt>AI 추천</dt><dd>{d.isExcluded ? '추천에서 뺀 옷' : '추천에 포함'}</dd>
      </dl>
      <div className="row2">
        <button className="btn" disabled={isClosetExcludeBusy(d.id)} onClick={() => setClosetExcluded(d.id, !d.isExcluded, onChanged)}>
          {d.isExcluded ? '다시 추천받기' : '추천에서 빼기'}</button>
        <button className="btn solid" onClick={closeAll}>닫기</button>
      </div>
      <button className="link danger lb-del" onClick={() => confirmDeleteClosetItem(d, onChanged)}>옷장에서 삭제</button>
    </>
  ), cls)
}

/** 추천 제외를 바꾸는 중인 서버 옷 id. 같은 옷에 요청이 두 번 가지 않게 막고, 버튼을 비활성화하는 데 쓴다 */
const excludeBusy = new Set<string>()

/** 이 서버 옷의 추천 제외를 바꾸는 중인지. 상세 창과 옷장의 추천 제외 탭이 버튼 상태에 쓴다 */
export const isClosetExcludeBusy = (id: string) => excludeBusy.has(id)

/**
 * 서버 옷을 추천에서 빼거나(excluded: true) 다시 넣는다(false). 수정 API(PATCH)의 recommend_yn으로 서버에 저장한다.
 * 상세 창의 버튼과 옷장 '추천 제외' 탭의 [다시 추천받기]가 같이 쓴다.
 * - 성공하면 열린 창을 닫고 알림을 띄운 뒤 onChanged로 목록을 다시 불러오게 한다 (옷이 지금 목록에서 빠지거나 다른 탭으로 옮겨 가므로)
 * - 같은 옷을 바꾸는 중이면 다시 보내지 않는다. 바꾸는 동안 emit()으로 다시 그려 버튼에 반영한다
 * - 로그인이 풀렸으면(401) 로그인 화면으로 보내고, 이미 없는 옷(404)이면 창을 닫고 목록을 다시 불러온다.
 *   그 밖의 실패는 창을 그대로 두고 알림만 띄워 다시 누를 수 있게 한다
 */
export async function setClosetExcluded(id: string, excluded: boolean, onChanged: () => void): Promise<void> {
  if (excludeBusy.has(id)) return
  excludeBusy.add(id); emit()
  try {
    await itemsApi.updateItem(id, { excluded })
  } catch (e) {
    if (goLoginIf401(e)) return
    if (e instanceof ApiError && e.status === 404) { closeAll(); toast('이미 없는 옷이에요'); onChanged(); return }
    return toast(errorText(e))
  } finally {
    excludeBusy.delete(id); emit()
  }
  closeAll(); toast(excluded ? EXCLUDED_TOAST : INCLUDED_TOAST); onChanged()
}

/**
 * 서버 옷의 이름·메모 변경 창 (50자까지). 저장하면 수정 API(itemsApi.updateItem, PATCH)로 서버에 보내고,
 * 성공하면 바뀐 값으로 상세를 다시 열고 onChanged로 옷장 목록을 다시 불러오게 한다.
 * - 이름은 비울 수 없어 비우고 저장하면 알리고 바꾸지 않는다. 메모는 비우면 지운다
 * - 바뀐 것이 없으면 서버에 보내지 않고 상세로 돌아간다
 * - 저장하는 동안에는 버튼을 비활성화한다 (같은 요청이 두 번 가지 않게). 입력하는 동안에는 draft 변수에만 담고 저장할 때 한 번 쓴다
 * - 로그인이 풀렸으면(401) 로그인 화면으로 보내고, 이미 없는 옷(404)이면 창을 닫고 목록을 다시 불러온다.
 *   그 밖의 실패는 창을 그대로 두고 알림만 띄워 다시 누를 수 있게 한다
 * - 저장하는 사이 사용자가 창을 닫았으면(O.modal이 달라짐) 상세를 다시 열지 않는다
 */
function editClosetField(d: ClosetDetail, field: 'name' | 'memo', onChanged: () => void) {
  const isName = field === 'name'
  const before = (isName ? d.name : d.memo) ?? ''
  let draft = before
  let isBusy = false
  const save = async () => {
    if (isBusy) return
    const v = draft.trim()
    if (isName && !v) return toast('이름을 입력해 주세요')
    if (v === before) return showClosetDetail(d, onChanged)
    isBusy = true; emit()
    try {
      await itemsApi.updateItem(d.id, isName ? { name: v } : { memo: v || null })
    } catch (e) {
      isBusy = false; emit()
      if (goLoginIf401(e)) return
      if (e instanceof ApiError && e.status === 404) { closeAll(); toast('이미 없는 옷이에요'); onChanged(); return }
      return toast(errorText(e))
    }
    toast(isName ? '이름을 바꿨어요' : v ? '메모를 저장했어요' : '메모를 지웠어요')
    onChanged()
    if (O.modal === render) showClosetDetail(isName ? { ...d, name: v } : { ...d, memo: v || null }, onChanged)
  }
  const render = () => (
    <>
      <h3>{isName ? '이름 바꾸기' : '메모'}</h3>
      {!isName && <p className="sub">이 옷에 대해 남겨 두고 싶은 말을 적어요. 비우면 메모가 지워져요</p>}
      <label className="field2 alias-field"><span>{isName ? '이름' : '메모'}</span>
        <input defaultValue={draft} maxLength={50} placeholder={isName ? undefined : '예: 출근할 때 입기 좋음'} autoFocus onChange={(e) => { draft = e.target.value }} /></label>
      <div className="row2">
        <button className="btn" disabled={isBusy} onClick={() => showClosetDetail(d, onChanged)}>취소</button>
        <button className="btn solid" disabled={isBusy} onClick={save}>저장</button>
      </div>
    </>
  )
  openModal(render)
}

/**
 * 서버 옷 삭제 확인 창. 삭제 API(DELETE)가 성공하면 창을 닫고 onChanged로 목록을 다시 불러오게 한다.
 * - 삭제 중에는 '삭제' 버튼을 비활성화한다. 또 누르면 같은 요청이 두 번 가서 두 번째는 404가 되기 때문이다 (API_CONVENTION 3장)
 * - 로그인이 풀렸으면(401) 알림 대신 로그인 화면으로 보낸다
 * - 이미 없는 옷(404)이면 실패가 아니라 '사라진 옷'이므로 같은 방식으로 정리한다
 * - 그 밖의 실패는 창을 그대로 두고 알림만 띄워서 다시 누를 수 있게 한다
 */
function confirmDeleteClosetItem(d: ClosetDetail, onChanged: () => void) {
  let isBusy = false // 삭제 요청을 보내는 중인지. 창은 emit()으로 다시 그려야 버튼의 비활성화가 반영된다
  const remove = async () => {
    if (isBusy) return
    isBusy = true; emit()
    try {
      await itemsApi.deleteItem(d.id)
      closeAll(); toast('옷을 삭제했어요'); onChanged()
    } catch (e) {
      isBusy = false; emit()
      if (goLoginIf401(e)) return
      if (e instanceof ApiError && e.status === 404) { closeAll(); toast('이미 없는 옷이에요'); onChanged() }
      else toast(errorText(e))
    }
  }
  openModal(() => (
    <>
      <h3>이 옷을 삭제할까요?</h3>
      <p className="sub">{d.name ? `${d.name}${iga(d.name)} ` : '이 옷이 '}옷장에서 사라져요. 되돌릴 수 없어요.</p>
      <div className="row2 mt18">
        <button className="btn" onClick={() => showClosetDetail(d, onChanged)}>취소</button>
        <button className="btn solid danger" disabled={isBusy} onClick={remove}>삭제</button>
      </div>
    </>
  ))
}
