// 화면 위에 뜨는 것들의 상태: 알림(toast), 아래 창(sheet), 가운데 창(modal). Zustand 저장소다.
// 여닫는 함수(toast, openSheet, openModal, closeAll …)는 src/ui.tsx에 있고, 그리는 일은 components/Overlays.tsx가 한다.
// 화면 코드는 이 저장소를 직접 고치지 않고 ui.tsx의 함수를 부른다 (뒤로가기 기록 처리가 함께 붙어 있어서).
import type { ComponentType } from 'react'
import { create } from 'zustand'
import { devtools } from 'zustand/middleware'

/**
 * 창 안에 그릴 내용. Overlays.tsx가 <Render />처럼 컴포넌트로 그린다.
 * 그래서 창 내용 안에서도 useQuery·useMutation·저장소 훅을 쓸 수 있고, 읽은 값이 바뀌면 창이 저절로 다시 그려진다.
 * 창을 열 때마다 새 함수를 넘기므로, 같은 창을 다시 열면 창 안의 useState도 처음 값으로 시작한다
 */
export type Render = ComponentType

/** 알림 안의 버튼 하나 (예: 피팅 완성 알림의 [보기]). 누르면 run을 부르고 알림을 닫는다 */
export type ToastAction = { label: string; run: () => void }

type UiState = {
  /** 알림 글, 보이는 중인지, 숨기기 타이머 */
  toast: string
  /** 알림 안의 버튼. 없으면 null (보통 알림은 글만) */
  toastAction: ToastAction | null
  toastOn: boolean
  toastTimer: ReturnType<typeof setTimeout> | 0
  /** 아래 창 내용(null이면 닫힘)과 높게 띄울지 */
  sheet: Render | null
  sheetTall: boolean
  /** 가운데 창 내용(null이면 닫힘)과 창에 더할 클래스 (예: 옷 크게 보기 'lb') */
  modal: Render | null
  modalCls: string
}

/** 처음 상태. 로그아웃할 때(actions.ts의 clearMe) 이 값으로 되돌린다 */
const initial: UiState = { toast: '', toastAction: null, toastOn: false, toastTimer: 0, sheet: null, sheetTall: false, modal: null, modalCls: '' }

export const useUiStore = create<UiState>()(devtools(() => ({ ...initial }), { name: 'ui', enabled: import.meta.env.DEV }))

/** 알림 타이머를 멈추고 처음 상태로 되돌린다 */
export function resetUiStore() {
  const { toastTimer } = useUiStore.getState()
  if (toastTimer) clearTimeout(toastTimer)
  useUiStore.setState({ ...initial })
}
