// 옷장 여러 벌 한 번에 삭제하기: 고른 옷들을 한꺼번에 지우는 확인 창.
// 옷장 화면(Closet.tsx)의 '선택' 모드에서 연다. 창을 여는 함수만 있는 파일이다 (lightbox.tsx와 같은 이유로 컴포넌트와 나눔).
//
// 서버에는 여러 벌을 한 번에 지우는 API가 없어서, 한 벌짜리 삭제 API(deleteItem)를 옷마다 보낸다.
// 한꺼번에 너무 많이 보내지 않게 동시에 SEND_AT_ONCE개씩만 보낸다.
// 결과 정리 규칙 (한 벌짜리 창과 같다):
// - 이미 없는 옷(404)은 실패가 아니라 '이미 사라진 옷'으로 보고 삭제된 것으로 센다
// - 로그인이 풀렸으면(401) 남은 요청을 멈추고 로그인 화면으로 보낸다
// - 그 밖에 실패한 옷은 선택된 채로 남겨서 바로 다시 시도할 수 있게 한다
// 보내는 동안의 상태(버튼 막기)는 창 내용(ClosetModals.tsx의 BulkDelete)의 useMutation이 맡고, 끝나면 옷장 캐시를 무효화해 목록을 다시 받는다
import * as itemsApi from '../api/items'
import type { ClosetListItem } from '../api/items'
import { ApiError, errorText } from '../api/error'
import { toLogin } from '../nav'
import { invalidateItems } from '../queries/items'
import type { Render } from '../stores/ui'
import { closeAll, isModalOpen, openModal, toast } from '../ui'
import { BulkDelete } from './ClosetModals'

/** 동시에 보내는 요청 수 */
const SEND_AT_ONCE = 4

/** 여러 벌 처리 결과. failed는 실패해서 다시 시도할 옷의 id, firstError는 알림에 보여 줄 첫 실패 문구 */
type BulkResult = { done: number; failed: string[]; firstError: string; needLogin: boolean }

/** items마다 send를 보낸다. 동시에 SEND_AT_ONCE개씩, 로그인이 풀리면(401) 남은 옷은 보내지 않는다 */
async function sendEach(items: ClosetListItem[], send: (id: string) => Promise<void>): Promise<BulkResult> {
  const r: BulkResult = { done: 0, failed: [], firstError: '', needLogin: false }
  const queue = [...items]
  const worker = async () => {
    for (let it = queue.shift(); it && !r.needLogin; it = queue.shift()) {
      try {
        await send(it.id); r.done++
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) { r.done++; continue } // 이미 없는 옷: 옷장에서 사라졌다는 목표는 이뤘으니 목록만 다시 불러오면 된다
        if (e instanceof ApiError && e.status === 401) { r.needLogin = true; continue }
        r.failed.push(it.id); r.firstError ||= errorText(e)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(SEND_AT_ONCE, items.length) }, worker))
  // 로그인이 풀려 보내지 못한 옷도 실패로 남긴다 (로그인 뒤 다시 고를 필요 없게 하려는 게 아니라, 성공으로 세지 않으려고)
  if (r.needLogin) r.failed.push(...queue.map((it) => it.id))
  return r
}

/** 결과를 알리고 창을 닫는다. 로그인이 풀렸으면 알림 대신 로그인 화면으로. 끝나면 onDone(남은 실패 id)으로 옷장 화면이 선택을 정리한다.
 *  stillOpen: 이 창이 아직 열려 있는지. 기다리는 사이 사용자가 창을 닫았으면(바깥 누르기·뒤로가기) 다시 닫지 않는다.
 *  창을 닫았어도 이미 보낸 요청은 서버에 반영됐으므로 목록 갱신과 알림은 그대로 한다 */
function finish(r: BulkResult, verb: string, onDone: (failed: string[]) => void, stillOpen: boolean) {
  if (stillOpen) closeAll()
  onDone(r.failed)
  if (r.needLogin) return toLogin('/closet')
  if (!r.failed.length) return toast(`${r.done}벌을 ${verb}`)
  toast(r.done ? `${r.done}벌은 ${verb}. ${r.failed.length}벌은 하지 못했어요 (${r.firstError})` : r.firstError)
}

/** '아이보리 니트, 블랙 슬랙스 외 3벌'처럼 앞의 두 벌 이름만 보여 준다 */
function namesOf(items: ClosetListItem[]) {
  const named = items.map((it) => it.name || '이름 없는 옷')
  return named.length <= 2 ? named.join(', ') : `${named.slice(0, 2).join(', ')} 외 ${named.length - 2}벌`
}

/**
 * 고른 옷 삭제 확인 창을 연다. 삭제하는 동안에는 버튼을 막고(같은 요청이 두 번 가면 두 번째는 404), 끝나면 결과를 알린다.
 * onDone(failed): 끝났을 때 부른다. 옷장 화면이 실패한 옷만 선택된 채로 남긴다 (목록은 옷장 캐시 무효화로 다시 받는다)
 */
export function confirmBulkDelete(items: ClosetListItem[], onDone: (failed: string[]) => void) {
  /** 실제로 지우고 결과를 알린다. sendEach는 실패를 던지지 않고 결과에 담아 돌려준다. 끝나면 성공·실패와 상관없이 옷장 캐시를 무효화한다.
   *  기다리는 사이 사용자가 창을 닫았으면(self가 더는 열린 창이 아님) 창을 다시 닫지 않는다 */
  const run = async () => {
    const r = await sendEach(items, itemsApi.deleteItem)
    void invalidateItems()
    finish(r, '삭제했어요', onDone, isModalOpen(self))
  }
  const names = items.length === 1 ? items[0].name || '이 옷' : namesOf(items)
  const self: Render = () => <BulkDelete count={items.length} names={names} run={run} />
  openModal(self)
}


