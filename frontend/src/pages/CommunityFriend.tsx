// 친구 프로필: 친구 이름·공개한 옷 수, 이 친구에게 코디 골라 달라고 하기, 친구 끊기 (담당: C)
// - 주소: /community/friends/:user 또는 MY에서 연 /my/friends/:user (user는 상대 회원 id = 친구 API의 friendId, 12/3).
//   친구 목록(GET /api/friends, queries/friends.ts의 useFriends)에 없으면(끊었거나 잘못된 주소) 같은 쪽 친구 화면으로 돌려보낸다.
//   목록을 불러오는 중에는 돌려보내지 않고 기다린다
// - 12/3 친구 API(#177) 연결: 이름과 '옷 N벌 공개'(sharedItemCount)는 서버 값이다
// - 12/4 '옷장' 탭은 주석으로 숨겼다(#231): 친구가 공개한 옷 목록·사진 API가 아직 없어 늘 '볼 수 없어요'만 보였다. 지금은 OOTD만 보인다.
//   되살릴 때는 '옷장 탭 (숨김)'이라고 적힌 주석 네 곳(useState 가져오기, 탭 상태, 탭 버튼, 탭 내용)을 풀고 OOTD 표시(span)를 지운다
// - 12/4 OOTD API 연결: OOTD 탭은 서버 글 목록(useOotdFeed)에서 이 친구 글(authorId = 친구 id)만 고른다.
//   작성자로 거르는 API가 없어 받은 페이지(20개씩) 안에서 고르고, 더 받을 페이지가 있으면 [더 보기]
// - '친구 끊기': 확인 창에서 한 번 더 묻고 서버에 끊는다(DELETE /api/friends/{friendId}). 끊으면 친구 목록을 다시 받아,
//   이 친구가 목록에서 빠지면 아래 Navigate가 친구 화면으로 돌려보낸다
// 옷장 탭 (숨김): import { useState } from 'react'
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
  // 옷장 탭 (숨김): 옷장 / OOTD 탭. 이 화면에서만 쓰고 다른 친구로 가면 다시 옷장부터 보여 주면 돼서 useState에 둔다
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
      {/* '옷장' 탭은 숨김 (12/4, #231): 친구가 공개한 옷 목록·사진 API(COMMUNITY_API_LIST 2절 GET /friends/{friendId}/closet/items 등)가 아직 없다.
          공개한 옷 수는 위 '옷 N벌 공개'(sharedItemCount)로 보인다. 되살릴 때는 파일 맨 위 설명대로 '옷장 탭 (숨김)' 주석을 푼다.
          탭이 하나뿐이라 누를 수 없는 표시(span)로 둔다: 눌러도 아무 일 없는 버튼이 키보드 포커스만 받지 않게 (#231 리뷰 7번) */}
      <div className="tabs cm-tabs">
        {/* 옷장 탭 (숨김): 풀면 아래 span 대신 두 탭 버튼을 쓴다
        <button className={tab === 'closet' ? 'on' : ''} onClick={() => setTab('closet')}>옷장 {f.sharedCount}</button>
        <button className={tab === 'ootd' ? 'on' : ''} onClick={() => setTab('ootd')}>OOTD{feed.posts ? ` ${posts.length}${feed.hasMore ? '+' : ''}` : ''}</button> */}
        <span className="tab-only">OOTD{feed.posts ? ` ${posts.length}${feed.hasMore ? '+' : ''}` : ''}</span>
      </div>
      <div className="pad">
        {/* 옷장 탭 (숨김): 풀면 아래 OOTD 내용 앞에 이 분기를 다시 둔다 (닫는 괄호는 OOTD 내용 끝의 ')}' 앞에 ')' 하나 더)
        {tab === 'closet' ? (
          <p className="empty">친구가 공개한 옷은 아직 볼 수 없어요</p>
        ) : !feed.posts ? (… 아래 OOTD 내용 …)} */}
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
