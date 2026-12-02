// 옷 크게 보기 창과 그 안에서 여는 창(이름 바꾸기, 옷 삭제 확인)을 여는 함수.
// lightbox는 앱 안의 옷(Item, 가짜 옷장 stores/mock.ts)용이고, openClosetItem은 옷장 화면의 서버 옷(상세 API로 불러옴)용이다.
// 창을 여는 함수만 있는 파일이다. 창 내용 컴포넌트는 ClosetModals.tsx에 있다
// (컴포넌트와 함수를 한 파일에서 같이 내보내면 개발 중 화면 자동 갱신이 잘 안 돼서 나눴다, 코드 리뷰 29번).
// 로그인이 풀린 401은 queries/client.ts가 창을 닫고 로그인 화면으로 보낸다. 여기서는 404·그 밖의 실패만 알린다
import type { ClosetDetail, ClosetListItem } from '../api/items'
import { ApiError, errorText } from '../api/error'
import { deleteSeedItem } from '../actions'
import { isUnauthorized } from '../queries/client'
import { fetchItem, invalidateItems } from '../queries/items'
import { iga } from '../rules'
import { useMockStore } from '../stores/mock'
import type { Render } from '../stores/ui'
import { closeAll, isModalOpen, openModal, toast } from '../ui'
import { ClosetDetailView, DeleteClosetItem, EditClosetField, SeedItemDetail } from './ClosetModals'

/* ---------- 가짜 옷장의 옷 ---------- */

/** 사진 크게 보기 (가짜 옷장의 옷). id로 받아 창 안에서 저장소의 옷을 읽는다 */
export function lightbox(id: number) {
  openModal(() => <SeedItemDetail id={id} onEditName={(it) => editName(id, it.name)} onEditMemo={(it) => editMemo(id, it.memo || '')} onDelete={(it) => confirmDelete(id, it.name)} />, 'lb')
}

/**
 * 이름 바꾸기 창. 50자까지(서버가 받는 이름 길이). 이름은 비울 수 없어서, 비우고 저장하면 바꾸지 않고 알려 준다.
 * 취소·저장 뒤에는 크게 보기로 돌아간다.
 * 입력하는 동안에는 화면을 다시 그릴 필요가 없어서 draft 변수에만 담아 두고, 저장할 때 한 번 반영한다.
 */
function editName(id: number, name: string) {
  let draft = name
  openModal(() => (
    <>
      <h3>이름 바꾸기</h3>
      <label className="field2 alias-field"><span>이름</span>
        <input defaultValue={draft} maxLength={50} autoFocus onChange={(e) => { draft = e.target.value }} /></label>
      <div className="row2">
        <button className="btn" onClick={() => lightbox(id)}>취소</button>
        <button className="btn solid" onClick={() => {
          if (!useMockStore.getState().setItemName(id, draft)) return toast('이름을 입력해 주세요')
          toast('이름을 바꿨어요'); lightbox(id)
        }}>저장</button>
      </div>
    </>
  ))
}

/**
 * 메모 붙이기·바꾸기 창. 50자까지. 비우고 저장하면 메모를 지운다(이름과 달리 메모는 없어도 된다).
 * 취소·저장 뒤에는 크게 보기로 돌아간다. 입력하는 동안에는 draft 변수에만 담아 두고, 저장할 때 한 번 반영한다.
 */
function editMemo(id: number, memo: string) {
  let draft = memo
  openModal(() => (
    <>
      <h3>메모</h3>
      <p className="sub">이 옷에 대해 남겨 두고 싶은 말을 적어요. 비우면 메모가 지워져요</p>
      <label className="field2 alias-field"><span>메모</span>
        <input defaultValue={draft} maxLength={50} placeholder="예: 출근할 때 입기 좋음" autoFocus onChange={(e) => { draft = e.target.value }} /></label>
      <div className="row2">
        <button className="btn" onClick={() => lightbox(id)}>취소</button>
        <button className="btn solid" onClick={() => {
          useMockStore.getState().setItemMemo(id, draft)
          toast(draft.trim() ? '메모를 저장했어요' : '메모를 지웠어요'); lightbox(id)
        }}>저장</button>
      </div>
    </>
  ))
}

/** 옷 삭제: 추천 코디·저장한 코디·입은 기록·입을 계획에서도 함께 빠짐 (actions.ts deleteSeedItem) */
function confirmDelete(id: number, name: string) {
  openModal(() => (
    <>
      <h3>이 옷을 삭제할까요?</h3>
      <p className="sub">{name}{iga(name)} 옷장에서 사라지고, 저장한 코디, 입은 기록, 입을 계획에서도 빠져요. 되돌릴 수 없어요.</p>
      <div className="row2 mt18">
        <button className="btn" onClick={() => lightbox(id)}>취소</button>
        <button className="btn solid danger" onClick={() => { deleteSeedItem(id); closeAll(); toast('옷을 삭제했어요') }}>삭제</button>
      </div>
    </>
  ))
}

/* ---------- 옷장 화면의 서버 옷 ---------- */

/**
 * 옷장 화면의 서버 옷 크게 보기. 상세 API(GET /api/closet/items/{id})로 불러와서 보여 준다 (queries/items.ts의 fetchItem).
 * - 누르면 화면을 어둡게 하고 가운데에 로딩 링만 돌린다(창 틀 없이, luxe.css .modal.wait). 상세가 오면 다 채운 창을 연다.
 *   링이 도는 동안 바깥을 누르거나 뒤로가기를 하면 취소된다 (가운데 창으로 띄워서 닫는 방법이 다른 창과 같다)
 * - item은 목록에서 누른 옷이다. 링의 읽어 주는 문구에 이름을 쓴다
 * - 그 사이 사용자가 창을 닫았거나 다른 창으로 바뀌었으면 결과를 버린다. 안 그러면 닫은 창이 갑자기 다시 열린다
 * - 불러오지 못하면 창을 닫고 알림을 띄운다. 404(이미 없는 옷)면 옷장 목록도 다시 받게 한다
 */
export function openClosetItem(item: ClosetListItem) {
  const Loading = () => <span className="spin-ring" role="status" aria-label={`${item.name ?? '옷'} 정보를 불러오는 중`} />
  openModal(Loading, 'wait')
  fetchItem(item.id).then((d) => {
    if (isModalOpen(Loading)) showClosetDetail(d, 'lb from-wait')
  }).catch((e) => {
    if (!isModalOpen(Loading) || isUnauthorized(e)) return
    closeAll(); toast(errorText(e))
    if (e instanceof ApiError && e.status === 404) void invalidateItems()
  })
}

/** 서버 옷 상세 창을 연다. cls: 링(openClosetItem)에서 바로 넘어올 때는 'lb from-wait'로, 링 자리에서 창이 늘어나 보이지 않고 새로 떠오르게 한다 */
function showClosetDetail(d: ClosetDetail, cls = 'lb') {
  openModal(() => <ClosetDetailView d={d} onEdit={(field) => editClosetField(d, field)} onDelete={() => openModal(() => <DeleteClosetItem d={d} onCancel={() => showClosetDetail(d)} />)} />, cls)
}

/** 서버 옷의 이름·메모 변경 창을 연다. 저장하는 사이 사용자가 창을 닫았으면(self가 더는 열린 창이 아님) 상세를 다시 열지 않는다 */
function editClosetField(d: ClosetDetail, field: 'name' | 'memo') {
  const self: Render = () => <EditClosetField d={d} field={field} onCancel={() => showClosetDetail(d)} onSaved={(next) => { if (isModalOpen(self)) showClosetDetail(next) }} />
  openModal(self)
}
