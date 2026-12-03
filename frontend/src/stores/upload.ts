// 옷 등록 화면의 상태: 올린 사진 묶음(batch), 확인 창에서 보는 사진 순서, 분석·저장 진행. Zustand 저장소다.
// 화면을 나갔다 돌아와도 이어서 정리할 수 있게 Upload.tsx의 useState가 아니라 여기에 둔다.
// 분석·저장 흐름은 Upload.tsx에 있고, 사진 한 장(Tile)은 늘 patchTile로 새 객체를 만들어 바꾼다 (불변 업데이트).
// 그래서 함수 사이에서는 사진 객체 대신 id로 주고받고, 필요할 때 getTile(id)로 지금 값을 다시 읽는다
import { create } from 'zustand'
import { devtools } from 'zustand/middleware'
import type { AnalyzeFailKind, RetakeReason } from '../api/items'
import type { Category } from '../data/types'

/**
 * 사진 한 장의 분석 단계.
 * - resizing: 사진을 줄이는 중. 보낼 사진이 아직 없어서 분석을 시작하지 않는다
 * - waiting: 분석 차례를 기다리는 중 / analyzing: 서버에 보내 결과를 기다리는 중 (둘 다 타일에 '확인 중' 표시)
 * - done: 분석이 끝나 AI 값이 채워짐. 확인 창에서 고칠 수 있다
 * - retake: 서버가 다시 찍어야 한다고 함 (옷이 잘 안 보임). 서버에 저장되지 않았다
 * - failed: 분석 요청이 실패함. error에 화면에 보여 줄 문구가 있다. 다시 시도할 수 있다
 */
export type Status = 'resizing' | 'waiting' | 'analyzing' | 'done' | 'retake' | 'failed'
/**
 * 올린 사진 한 장의 정리 상태.
 * - status: 분석 단계 (위 Status). error: 실패했을 때 보여 줄 문구 (실패가 아니면 null)
 * - failKind: 실패했을 때 사용자가 할 수 있는 일 (api/items.ts의 AnalyzeFailKind). 확인 창과 사진 칸이 이 값으로 버튼을 고른다
 * - retakeReason: 서버가 다시 찍으라고 한 이유 (api/items.ts의 RetakeReason, 모르면 null). status가 retake일 때만 읽는다.
 *   확인 창이 이 값으로 안내 문구를 고른다 (bg_fail이면 배경을 바꿔 찍게)
 * - name·cat·sub·color·material: 옷장에 넣을 값. 분석이 끝나면 AI 값으로 채워지고, 확인 창에서 바꿀 수 있다.
 *   종류·세부 종류·색을 바꾸면 name은 비워서, 옷장에 넣을 때 "색 세부 종류"로 새로 만든다 (AI 이름과 실제 값이 어긋나지 않게).
 *   재질은 이름에 들어가지 않아서 바꿔도 name을 비우지 않는다. 서버 분석은 재질을 주지 않아서 올린 사진은 재질이 null이다
 * - hex: "사진에서 색 뽑기"를 했을 때만 있는 실제 색. 서버가 주는 hex는 지금 쓰지 않는다
 * - file: 서버로 보낼 사진 (1024×1024px JPEG, 남는 곳은 흰 여백). 예시 사진은 앱 안 이미지라 보낼 파일이 없어서 null
 * - draftId: 서버가 DRAFT로 저장한 옷의 id. 확정 저장(confirm)에 쓸 값이다. 예시 사진과 가짜 데이터는 서버 id가 아니다
 * - memo: 확인 창에서 쓴 메모 (선택, 50자까지). 비어 있으면 메모 없이 넣는다
 * - isNamed: 사용자가 확인 창의 이름 칸에 직접 쓴 이름인지. true면 종류·세부 종류·색을 바꿔도 이름을 비우지 않는다
 */
export type Tile = {
  id: number; img: string | null; file: Blob | null; status: Status; error: string | null; failKind: AnalyzeFailKind | null; retakeReason: RetakeReason | null; draftId: string | null
  name: string | null; cat: Category | null; sub: string | null; color: string | null; material: string | null; hex: string | null
  isNamed: boolean; memo: string
}

type UploadData = {
  /** 지금 올려 둔 사진들 */
  batch: Tile[]
  /** 확인 창에서 보고 있는 사진의 순서 (0부터). 창을 닫았다가 '이어서 확인하기'를 누르면 여기서 다시 연다 */
  cur: number
  /** 이 묶음에서 확인 창을 저절로 연 적이 있는지. 사용자가 창을 닫은 뒤에 다른 사진 분석이 끝나도 다시 열지 않으려고 둔다 */
  autoOpened: boolean
  /** 분석 차례 돌리기(runAnalysis)가 돌고 있는지. 두 번 돌면 같은 사진을 두 번 보내게 되어 하나만 돌게 막는다 */
  analyzing: boolean
  /** 지금 옷 등록 화면이 열려 있는지. 화면을 나가면 다음 사진을 보내지 않는다 */
  onScreen: boolean
  /** 몇 번째 사진 묶음인지. 새 묶음을 받거나 로그아웃한 뒤에 늦게 끝난 이전 묶음의 결과(줄이기·분석·저장)를 버리려고 비교한다 */
  batchSeq: number
  /** 사진에서 색을 뽑는 중인지 */
  scanning: boolean
  /** 옷장에 넣는 중인지(서버에 확정 저장을 보내는 중). 넣는 동안은 확인 창의 버튼을 막아 같은 옷을 두 번 저장하지 않게 한다 */
  isPutting: boolean
  /** 사진 칸 id를 정할 때 1씩 늘리는 수 */
  uid: number
}

/** 처음 상태 (앱을 켤 때, 로그아웃할 때). batchSeq는 되돌리지 않고 늘려야 해서 reset이 따로 다룬다 */
const initial = (): Omit<UploadData, 'batchSeq'> => ({ batch: [], cur: 0, autoOpened: false, analyzing: false, onScreen: false, scanning: false, isPutting: false, uid: 100 })

export const useUploadStore = create<UploadData & {
  /** 사진 한 장의 값을 바꾼다 (새 객체로). 이미 목록에서 빠진 사진이면 아무것도 하지 않는다 */
  patchTile: (id: number, patch: Partial<Tile>) => void
  /** 처음 상태로. 보내던 분석의 결과가 늦게 와도 버리도록 batchSeq는 하나 늘리고, 남은 사진 주소(blob:)는 해제한다 */
  reset: () => void
}>()(devtools((set, get) => ({
  ...initial(), batchSeq: 0,
  patchTile: (id, patch) => set((s) => ({ batch: s.batch.map((t) => (t.id === id ? { ...t, ...patch } : t)) })),
  reset: () => {
    get().batch.forEach((t) => { if (t.img?.startsWith('blob:')) URL.revokeObjectURL(t.img) })
    // analyzing은 되돌리지 않는다: 보내던 분석의 차례 돌리기가 끝나면서 스스로 false로 바꾼다. 여기서 false로 하면 돌리기가 두 개 돌 수 있다
    set((s) => ({ ...initial(), analyzing: s.analyzing, batchSeq: s.batchSeq + 1 }))
  },
}), { name: 'upload', enabled: import.meta.env.DEV }))

/** 지금 묶음에서 id의 사진 (목록에서 빠졌으면 undefined) */
export const getTile = (id: number) => useUploadStore.getState().batch.find((t) => t.id === id)
