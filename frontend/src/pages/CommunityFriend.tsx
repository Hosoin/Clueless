// 친구 프로필: 친구 이름·공개한 옷 수, 이 친구에게 코디 골라 달라고 하기, 친구 끊기 (담당: C)
// - 주소: /community/friends/:user 또는 MY에서 연 /my/friends/:user (user는 상대 회원 id = 친구 API의 friendId, 12/3).
//   친구 목록(GET /api/friends, queries/friends.ts의 useFriends)에 없으면(끊었거나 잘못된 주소) 같은 쪽 친구 화면으로 돌려보낸다.
//   목록을 불러오는 중에는 돌려보내지 않고 기다린다
// - 12/3 친구 API(#177) 연결: 이름과 '옷 N벌 공개'(sharedItemCount)는 서버 값이다. 친구가 공개한 옷 사진은
//   아직 API가 없어서 비워 두고 '아직 볼 수 없어요'만 보여 준다 (가짜 예시 옷으로 채우지 않기로 함)
// - 12/4 '옷장' 탭은 주석으로 숨겼다: 친구 공개 옷 목록 API가 아직 없음. 지금은 OOTD 탭만 보인다
// - 12/4 OOTD API 연결: OOTD 탭은 서버 글 목록(useOotdFeed)에서 이 친구 글(authorId = 친구 id)만 고른다.
//   작성자로 거르는 API가 없어 받은 페이지(20개씩) 안에서 고르고, 더 받을 페이지가 있으면 [더 보기]
// - '친구 끊기': 확인 창에서 한 번 더 묻고 서버에 끊는다(DELETE /api/friends/{friendId}). 끊으면 친구 목록을 다시 받아,
//   이 친구가 목록에서 빠지면 아래 Navigate가 친구 화면으로 돌려보낸다
// import { useState } from 'react' // 옷장 탭을 숨기며 쓰지 않음 (탭 주석을 풀 때 함께 푼다)
import { Navigate, useLocation, useNavigate, useParams } from 'react-router'
import { Back } from '../components/Icons'
import { Face } from '../components/Face'
import { errorText } from '../api/error'
import { useFriends, useRemoveFriend } from '../queries/friends'
import { useOotdFeed } from '../queries/ootd'
import { PostCard } from '../components/PostCard'
import { closeModal, openModal, toast } from '../ui'

/**
 * '친구 끊기' 확인 창의 내용. 실수로 끊지 않게 바로 끊지 않고 한 번 더 묻는다 (글 삭제 창과 같은 모양: 제목·설명·[취소][친구 끊기]).
 * 끊는 동안은 버튼을 막고, 끝나면 창을 닫고 알린다. 화면 이동은 친구 목록이 다시 오면 CommunityFriend가 한다(replace라 뒤로 가기로 돌아오지 않음)
 */
function Unfriend({ user, nick }: { user: string; nick: string }) {
  const remove = useRemoveFriend()
  return (
    <>
      <h3>{nick}님과 친구를 끊을까요?</h3>
      <p className="sub">서로 공개한 옷과 OOTD를 더 볼 수 없어요.<br />다시 친구가 되려면 친구 요청을 보내야 해요</p>
      <div className="row2 mt18">
        <button className="btn" onClick={closeModal}>취소</button>
        <button className="btn solid" disabled={remove.isPending} onClick={() => remove.mutate(user, { onSuccess: () => { closeModal(); toast(`${nick}님과 친구를 끊었어요`) } })}>친구 끊기</button>
      </div>
    </>
  )
}

/** 친구 프로필 화면 */
export default function CommunityFriend() {
  const nav = useNavigate()
  const { user = '' } = useParams()
  // MY에서 열었으면 친구 화면 주소도 MY 쪽으로 (하단 탭이 MY에 머물게)
  const base = useLocation().pathname.startsWith('/my') ? '/my' : '/community'
  const friends = useFriends()
  // 서버 글 목록. OOTD 탭에서 이 친구 글만 고른다
  const feed = useOotdFeed()
  // 옷장 / OOTD 탭. 12/4 '옷장' 탭을 숨겨서 OOTD만 보여 준다(아래 주석). 친구 옷장 API가 생기면 이 줄과 탭·내용 주석을 함께 푼다
  // const [tab, setTab] = useState<'closet' | 'ootd'>('closet')
  if (!friends.data) {
    return (
      <section className="screen on" id="s-friend">
        <button className="backrow" onClick={() => nav(-1)}><Back />뒤로</button>
        <div className="pad">{friends.isError
          ? <div className="empty">{errorText(friends.error)}<br /><button className="btn mt8" onClick={() => void friends.refetch()}>다시 불러오기</button></div>
          : <p className="note">불러오는 중이에요</p>}</div>
      </section>
    )
  }
  const f = friends.data.find((x) => x.user === user)
  if (!f) return <Navigate to={`${base}/friends`} replace />
  // 이 친구가 올린 글 (친구 id = 글의 authorId)
  const posts = (feed.posts ?? []).filter((p) => p.authorId === f.user)
  return (
    <section className="screen on" id="s-friend">
      <button className="backrow" onClick={() => nav(-1)}><Back />뒤로</button>
      <div className="cm-prof">
        <Face name={f.nick} className="cm-av xl" />
        <p className="nm">{f.nick}</p>
        <p className="sub">옷 {f.sharedCount}벌 공개</p>
        <button className="btn solid" onClick={() => nav(`/community/ask?to=${encodeURIComponent(f.user)}`)}>코디 골라 달라고 하기</button>
        {/* 친구 끊기: 되돌리기 번거로운 일이라 큰 버튼 대신 작은 회색 글씨로 아래에 둔다 (12/3 요청) */}
        <button className="link cm-unfriend" onClick={() => openModal(() => <Unfriend user={f.user} nick={f.nick} />)}>친구 끊기</button>
      </div>
      {/* '옷장' 탭은 숨김 (12/4): 친구가 공개한 옷 목록·사진 API(COMMUNITY_API_LIST 2절 GET /friends/{friendId}/closet/items 등)가 아직 없어
          늘 '볼 수 없어요'만 보였다. 공개한 옷 수는 위 '옷 N벌 공개'(친구 목록의 sharedItemCount)로 보인다. API가 생기면 아래 주석을 푼다
        <button className={tab === 'closet' ? 'on' : ''} onClick={() => setTab('closet')}>옷장 {f.sharedCount}</button>
        <button className={tab === 'ootd' ? 'on' : ''} onClick={() => setTab('ootd')}>OOTD…</button> */}
      <div className="tabs cm-tabs">
        <button className="on">OOTD{feed.posts ? ` ${posts.length}${feed.hasMore ? '+' : ''}` : ''}</button>
      </div>
      <div className="pad">
        {/* 옷장 탭 내용 (숨김):
          {tab === 'closet' ? <p className="empty">친구가 공개한 옷은 아직 볼 수 없어요</p> : …OOTD…} */}
        {!feed.posts ? (feed.isError
          ? <div className="empty">{errorText(feed.error)}<br /><button className="btn mt8" onClick={() => void feed.refetch()}>다시 불러오기</button></div>
          : <p className="note">불러오는 중이에요</p>
        ) : (
          <>
            <div className="feed">
              {posts.length ? posts.map((p) => <PostCard key={p.postId} p={p} name={f.nick} from={`${base}/friends/${encodeURIComponent(f.user)}`} />)
                : !feed.hasMore && <div className="empty span-all">아직 올린 코디가 없어요</div>}
            </div>
            {feed.hasMore && <button className="btn full mt16" disabled={feed.loadingMore} onClick={feed.loadMore}>{feed.loadingMore ? '불러오는 중' : '더 보기'}</button>}
          </>
        )}
      </div>
    </section>
  )
}
