// 여러 화면에서 여는 창을 여는 함수 모음. 창 내용 컴포넌트는 components/에 두고, 여기에는 여는 함수만 둔다.
// 컴포넌트와 함수를 한 파일에서 같이 내보내면 개발 중 화면 자동 갱신이 잘 안 돼서 나눴다 (코드 리뷰 29번)
import { Write } from './components/WriteSheet'
import { AskEdit } from './components/AskEditSheet'
import { ShareSheet } from './components/ShareGrid'
import { FittingPhoto } from './components/FittingPhoto'
import type { RequestDetail } from './api/outfitRequests'
import type { OotdPostView } from './queries/ootd'
import { toLogin } from './nav'
import { useSessionStore } from './stores/session'
import { openModal, openSheet, toast } from './ui'

/** 내 OOTD 글 수정 창을 연다 (글 보기의 [수정]). 로그인하지 않았으면 알림을 띄우고 로그인 화면으로 보낸다.
 *  새 글 올리기는 12/2부터 커뮤니티의 '오늘 코디 올리기' 화면(/community/ootd)이 한다. 12/4부터 서버 글(OotdPostView)을 받는다 */
export function writeSheet(edit: OotdPostView) {
  if (!useSessionStore.getState().loggedIn) { toast('로그인하면 글을 고칠 수 있어요'); return toLogin(`/post/${encodeURIComponent(edit.postId)}`) }
  openSheet(() => <Write edit={edit} />)
}

/** 내 코디 부탁 고치기 창을 연다 (코디 부탁 보기의 [부탁 고치기], 정책 #181). 12/4부터 서버 부탁 상세를 받는다. 후보 옷 격자가 들어가 높게(tall) 연다 */
export function askEditSheet(ask: RequestDetail) {
  openSheet(() => <AskEdit ask={ask} />, true)
}

/** 친구에게 보여 줄 옷 고르기 창을 연다 (코디 부탁 쓰기 3단계에서 공개한 옷이 없을 때, #231 리뷰 1번).
 *  화면을 옮기지 않아 쓰던 부탁 내용이 남는다. 옷 격자가 들어가 높게(tall) 연다 */
export function shareSheet() {
  openSheet(() => <ShareSheet />, true)
}

/** 아바타 피팅 사진을 크게 보는 창을 연다 (홈 아바타 보기의 사진, 피팅 완성 알림의 [보기]). 옷 크게 보기와 같은 창 모양(lb) */
export function fittingPhotoModal(src: string) {
  openModal(() => <FittingPhoto src={src} />, 'lb')
}
