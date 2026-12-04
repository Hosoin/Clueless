// 옷 크게 보기·이름 바꾸기·삭제 확인 창의 내용 (컴포넌트만 둔다).
// 창을 여는 함수는 lightbox.tsx·closetBulk.tsx에 있다. 컴포넌트와 함수를 한 파일에서 같이 내보내면 개발 중 화면 자동 갱신이 잘 안 돼서 나눴다 (코드 리뷰 29번).
// 창 사이를 옮겨 다니는 일(취소하면 상세로 돌아가기 등)은 여는 함수가 props(onEdit, onCancel …)로 넘겨준다.
// - 가짜 옷: 저장소 훅(useMockStore)으로 옷을 읽어서, 이름·메모를 바꾸면 창이 새 값으로 다시 그려진다
// - 서버 옷: TanStack Query의 useMutation 훅(queries/items.ts)으로 저장·삭제한다. 성공하면 옷장 캐시가 무효화되어 목록을 다시 받는다.
//   보내는 중(isPending)에는 버튼을 막아 같은 요청이 두 번 가지 않게 한다 (API_CONVENTION 3장)
import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import type { ClosetDetail } from '../api/items'
import type { Item } from '../data/types'
import { COLORS } from '../data/seed'
import { useSavedOutfits } from '../queries/calendar'
import { EXCLUDE_TOAST, invalidateItems, itemChangeFailed, useDeleteItem, useLiveItem, usePendingExcludes, useSetExcluded, useSetShared, useUpdateItem } from '../queries/items'
import { TidyBadge, TidyNote, TidyRow } from './TidyBadge'
import { hexOf, iga, worn } from '../rules'
import { useMockStore } from '../stores/mock'
import { closeAll, toast } from '../ui'

/** 가짜 옷 크게 보기 창의 내용. 옷이 지워졌으면 아무것도 그리지 않는다.
 *  onEditName·onEditMemo: '변경'을 눌렀을 때, onDelete: '옷장에서 삭제'를 눌렀을 때 (여는 함수가 다음 창을 연다) */
export function SeedItemDetail({ id, onEditName, onEditMemo, onDelete }: { id: number; onEditName: (it: Item) => void; onEditMemo: (it: Item) => void; onDelete: (it: Item) => void }) {
  const it = useMockStore((s) => s.items.find((x) => x.id === id))
  if (!it) return null
  return (
    <>
      {/* 누르는 곳이 아니라 보여 주기만 하는 사진이라 버튼이 아닌 div (코드 리뷰 34번). .ph의 확대 커서는 끈다 */}
      <div className="ph big">
        {it.img && <img src={it.img} alt="" />}
        <span className="chip" style={{ background: hexOf(it) }} />
        <p className="lbl">{it.img ? '' : '사진 자리'}</p>
      </div>
      <h3>{it.name}</h3>
      <dl>
        <dt>이름</dt><dd>{it.name}<button className="link alias-edit" onClick={() => onEditName(it)}>변경</button></dd>
        <dt>메모</dt><dd>{it.memo || '없음'}<button className="link alias-edit" onClick={() => onEditMemo(it)}>변경</button></dd>
        <dt>종류</dt><dd>{it.cat}</dd>
        <dt>색</dt><dd>{it.color}{it.hex ? ' (사진에서 뽑은 색)' : ''}</dd>
        <dt>마지막</dt><dd>{worn(it)}</dd>
        <dt>AI 추천</dt><dd>{it.ex ? '추천에서 뺀 옷' : it.rec ? `오늘의 코디에 ${it.rec}번 추천됨` : '곧 추천 예정'}</dd>
      </dl>
      {it.credit && <p className="credit">사진 {it.credit} · Unsplash</p>}
      <div className="row2">
        <button className="btn" onClick={() => {
          // 바꾼 뒤의 값을 먼저 정해 둔다. 저장소는 새 옷 객체를 만들어서, 여기 it은 바꾸기 전 값 그대로다
          const next = !it.ex
          useMockStore.getState().setItemExcluded(it.id, next); closeAll()
          toast(next ? EXCLUDE_TOAST.excluded : EXCLUDE_TOAST.included)
        }}>{it.ex ? '다시 추천받기' : '추천에서 빼기'}</button>
        <button className="btn solid" onClick={closeAll}>닫기</button>
      </div>
      <button className="link danger lb-del" onClick={() => onDelete(it)}>옷장에서 삭제</button>
    </>
  )
}

/** 서버 옷의 이름(name 하나뿐이다). 앱에서 등록한 옷은 이름이 항상 있어서 대체 문구를 만들지 않는다.
 *  명세상 null일 수 있어 타입은 그대로 두고, null이면 빈 글자로 둔다 */
const closetName = (d: ClosetDetail) => d.name ?? ''

/** 서버 옷 상세 창의 내용. 앱 안 옷(SeedItemDetail)과 달리 AI 추천 횟수가 없어서 서버가 주는 값만 보여 준다.
 *  입은 횟수는 서버가 캘린더로 센 wearCount다 ('3번 입음', 0이면 '아직 안 입음').
 *  아래 버튼 줄은 앱 안 옷 창과 같다: [추천에서 빼기]·[다시 추천받기](서버에 저장) + [닫기].
 *  '친구 공개' 줄 (12/4, BE #229 옷 상세 공개 설정): 상세의 shareYn을 보여 주고 [공개하기]·[비공개로]로 바꾼다(PATCH { shareYn }).
 *  추천 제외(recommend_yn)와 따로다. 진행 중인 코디 부탁의 후보 옷이면 409 → '진행 중인 코디 부탁에 포함된 옷은…' 알림, 없는 옷(404)이면 창을 닫는다.
 *  서버가 공개 여부를 주지 않으면(null) 줄만 '알 수 없음'으로 두고 버튼은 숨긴다.
 *  onEdit(field): 이름·메모 '변경', onDelete: '옷장에서 삭제' */
export function ClosetDetailView({ d: opened, onEdit, onDelete }: { d: ClosetDetail; onEdit: (field: 'name' | 'memo') => void; onDelete: () => void }) {
  // 창을 열 때 받은 상세(opened)로 시작하고, 사진 정리 중이면 몇 초마다 다시 받아 창을 연 채로도 사진·상태가 바뀐다 (12/4, BE #235)
  const d = useLiveItem(opened)
  const setExcluded = useSetExcluded()
  const setShared = useSetShared()
  // 같은 옷의 추천 제외를 바꾸는 중이면(옷장의 '다시 추천받기'에서 보낸 것 포함) 버튼을 막는다
  const busy = usePendingExcludes().has(d.id)
  /** 친구 공개 바꾸기. 성공하면 창을 닫고 알린다.
   *  목록·상세 캐시의 그 옷 값은 훅(useSetShared)이 바로 고치고, 서버에서 다시 받는 것은 끝난 뒤 이 창이 한다(onSettled) */
  const toggleShare = () => {
    if (setShared.isPending || d.isShared === null) return
    const shared = !d.isShared
    setShared.mutate({ id: d.id, shared }, {
      onSuccess: () => { closeAll(); toast(shared ? '친구에게 공개했어요. 코디 부탁의 후보로도 쓸 수 있어요' : '친구에게 보이지 않게 했어요') },
      onError: itemChangeFailed,
      onSettled: () => { void invalidateItems() }, // 한 벌이라 바로 다시 받는다 (여러 벌은 ShareGrid가 다 보낸 뒤 한 번)
    })
  }
  // 칩 색: 옷의 색 코드 → 없으면 색 이름의 대표 색 → 없으면 선 색
  const chip = d.hex || (d.color && COLORS[d.color]) || 'var(--line)'
  const toggle = () => {
    if (busy) return
    const excluded = !d.isExcluded
    setExcluded.mutate({ id: d.id, excluded }, {
      onSuccess: () => { closeAll(); toast(excluded ? EXCLUDE_TOAST.excluded : EXCLUDE_TOAST.included) },
      onError: itemChangeFailed,
    })
  }
  return (
    <>
      <div className="ph big">
        {d.previewUrl && <img src={d.previewUrl} alt="" />}
        {/* 사진 정리 상태: 다듬는 중이면 흐리게 + [다듬는 중], 실패면 [원본 사진] (TidyBadge) */}
        <TidyBadge tidy={d.tidy} large />
        <span className="chip" style={{ background: chip }} />
        <p className="lbl">{d.previewUrl ? '' : '사진 자리'}</p>
      </div>
      <h3>{closetName(d)}</h3>
      <TidyNote tidy={d.tidy} />
      <dl>
        {/* 이름과 메모는 항상 보여 주고(메모가 없으면 '없음'), '변경'으로 서버에 고친다 */}
        <dt>이름</dt><dd>{closetName(d)}<button className="link alias-edit" onClick={() => onEdit('name')}>변경</button></dd>
        <dt>메모</dt><dd>{d.memo || '없음'}<button className="link alias-edit" onClick={() => onEdit('memo')}>변경</button></dd>
        <dt>종류</dt><dd>{d.cat}{d.sub ? ` · ${d.sub}` : ''}</dd>
        <dt>색</dt><dd>{d.color || '고르지 않음'}</dd>
        {/* 사진 정리 상태 줄: 모름(null)·정리 대상 아님(NONE, 정리 기능 전 옷 대부분)이면 뺀다 (#237 리뷰 2번) */}
        {d.tidy && d.tidy !== 'NONE' && <><dt>사진</dt><dd><TidyRow tidy={d.tidy} /></dd></>}
        {d.styles.length > 0 && <><dt>스타일</dt><dd>{d.styles.join(', ')}</dd></>}
        {d.tags.length > 0 && <><dt>태그</dt><dd>{d.tags.join(', ')}</dd></>}
        <dt>입은 횟수</dt><dd>{d.wearCount > 0 ? `${d.wearCount}번 입음` : '아직 안 입음'}</dd>
        <dt>AI 추천</dt><dd>{d.isExcluded ? '추천에서 뺀 옷' : '추천에 포함'}</dd>
        <dt>친구 공개</dt><dd>{d.isShared === null ? '알 수 없음' : d.isShared ? '친구에게 공개' : '비공개'}
          {d.isShared !== null && <button className="link alias-edit" disabled={setShared.isPending} onClick={toggleShare}>{d.isShared ? '비공개로' : '공개하기'}</button>}</dd>
      </dl>
      <div className="row2">
        <button className="btn" disabled={busy} onClick={toggle}>{d.isExcluded ? '다시 추천받기' : '추천에서 빼기'}</button>
        <button className="btn solid" onClick={closeAll}>닫기</button>
      </div>
      <button className="link danger lb-del" onClick={onDelete}>옷장에서 삭제</button>
    </>
  )
}

/**
 * 서버 옷의 이름·메모 변경 창 (50자까지). 저장하면 수정 API(PATCH)로 서버에 보낸다(useUpdateItem).
 * - 이름은 비울 수 없어 비우고 저장하면 알리고 바꾸지 않는다. 메모는 비우면 지운다
 * - 바뀐 것이 없으면 서버에 보내지 않고 onCancel(상세로 돌아가기)
 * - 저장하는 동안에는 버튼을 비활성화한다 (같은 요청이 두 번 가지 않게)
 * - 성공하면 알리고 onSaved(바뀐 상세)를 부른다. 여는 함수가 아직 이 창이 열려 있으면 바뀐 값으로 상세를 다시 연다
 */
export function EditClosetField({ d, field, onCancel, onSaved }: {
  d: ClosetDetail; field: 'name' | 'memo'; onCancel: () => void; onSaved: (next: ClosetDetail) => void
}) {
  const isName = field === 'name'
  const before = (isName ? d.name : d.memo) ?? ''
  const [draft, setDraft] = useState(before)
  const update = useUpdateItem()
  const save = async () => {
    if (update.isPending) return
    const v = draft.trim()
    if (isName && !v) return toast('이름을 입력해 주세요')
    if (v === before) return onCancel()
    try {
      await update.mutateAsync({ id: d.id, edit: isName ? { name: v } : { memo: v || null } })
    } catch (e) { return itemChangeFailed(e) }
    toast(isName ? '이름을 바꿨어요' : v ? '메모를 저장했어요' : '메모를 지웠어요')
    onSaved(isName ? { ...d, name: v } : { ...d, memo: v || null })
  }
  return (
    <>
      <h3>{isName ? '이름 바꾸기' : '메모'}</h3>
      {!isName && <p className="sub">이 옷에 대해 남겨 두고 싶은 말을 적어요. 비우면 메모가 지워져요</p>}
      <label className="field2 alias-field"><span>{isName ? '이름' : '메모'}</span>
        <input value={draft} maxLength={50} placeholder={isName ? undefined : '예: 출근할 때 입기 좋음'} autoFocus onChange={(e) => setDraft(e.target.value)} /></label>
      <div className="row2">
        <button className="btn" disabled={update.isPending} onClick={onCancel}>취소</button>
        <button className="btn solid" disabled={update.isPending} onClick={() => void save()}>저장</button>
      </div>
    </>
  )
}

/**
 * 서버 옷 삭제 확인 창. 삭제 API(DELETE)가 성공하면 창을 닫는다 (옷장 목록은 요청 훅이 캐시를 무효화해 다시 받는다).
 * - 삭제 중에는 '삭제' 버튼을 비활성화한다. 또 누르면 같은 요청이 두 번 가서 두 번째는 404가 되기 때문이다 (API_CONVENTION 3장)
 * - 이미 없는 옷(404)이면 실패가 아니라 '사라진 옷'이므로 창을 닫는다 (itemChangeFailed)
 * - 그 밖의 실패는 창을 그대로 두고 알림만 띄워서 다시 누를 수 있게 한다. onCancel: 취소(상세로 돌아가기)
 * - 저장한 코디에 들어 있는 옷이면 '※ 저장된 코디에 포함된 옷입니다. 해당 코디는 삭제되지 않습니다.'를 더 보여 준다 (12/3).
 *   서버는 옷을 지워도 저장한 코디는 그대로 둔다(옷만 숨김 처리). 코디까지 사라질까 봐 걱정하지 않게 같이 알려 준다.
 *   ※와 문구를 따로 감싸서, 두 번째 줄도 ※ 뒤 첫 글자 위치에 맞춰 시작하게 한다 (luxe.css .del-note)
 *   지우면 그 코디에서도 빠지므로, 모르고 지우지 않게 미리 알려 주려는 것이다.
 *   목록은 캘린더 화면과 같은 캐시(GET /api/saved-outfits)를 쓴다. 받아 둔 게 있으면 바로, 없으면 받는 대로 나타난다.
 *   목록을 못 받으면 안내만 빠지고 삭제는 그대로 할 수 있다 (안내는 덤이라 삭제를 막지 않는다)
 */
export function DeleteClosetItem({ d, onCancel }: { d: ClosetDetail; onCancel: () => void }) {
  const del = useDeleteItem()
  const saved = useSavedOutfits()
  const inSaved = saved.data?.some((o) => o.items.some((p) => p.id === d.id)) ?? false
  const remove = () => {
    if (del.isPending) return
    del.mutate(d.id, { onSuccess: () => { closeAll(); toast('옷을 삭제했어요') }, onError: itemChangeFailed })
  }
  return (
    <>
      <h3>이 옷을 삭제할까요?</h3>
      <p className="sub">{d.name ? `${d.name}${iga(d.name)} ` : '이 옷이 '}옷장에서 사라져요. 되돌릴 수 없어요.</p>
      {inSaved && <p className="del-note"><span aria-hidden="true">※</span><span>저장된 코디에 포함된 옷입니다.<br />해당 코디는 삭제되지 않습니다.</span></p>}
      <div className="row2 mt18">
        <button className="btn" onClick={onCancel}>취소</button>
        <button className="btn solid danger" disabled={del.isPending} onClick={remove}>삭제</button>
      </div>
    </>
  )
}

/** 여러 벌 삭제 확인 창의 내용. count: 고른 벌 수, names: 앞의 두 벌 이름 글자,
 *  run: 실제로 지우고 결과를 알리는 일 (closetBulk.tsx). 실패를 던지지 않는다. 도는 동안(isPending) 버튼을 막는다 */
export function BulkDelete({ count, names, run }: { count: number; names: string; run: () => Promise<void> }) {
  const del = useMutation({ mutationFn: run })
  return (
    <>
      <h3>{count}벌을 삭제할까요?</h3>
      <p className="sub">{names}{iga(names)} 옷장에서 사라져요. 되돌릴 수 없어요.</p>
      <div className="row2 mt18">
        <button className="btn" disabled={del.isPending} onClick={closeAll}>취소</button>
        <button className="btn solid danger" disabled={del.isPending} onClick={() => { if (!del.isPending) del.mutate() }}>{del.isPending ? '삭제하는 중' : '삭제'}</button>
      </div>
    </>
  )
}
