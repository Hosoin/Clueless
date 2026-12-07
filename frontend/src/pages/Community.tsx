// 커뮤니티: 친구 줄 · 골라 달라는 부탁 · 내 부탁 · 오늘의 친구들 (담당: C)
// 12/2 개편: 모르는 사람의 인기 피드(인기·최신·팔로잉 탭, 챌린지 띠)를 친구끼리 코디를 골라 주는 곳으로 바꿨다 (커뮤니티 목업 v2).
// - 위: 'Community' 제목(탭 이름과 같게, 친구 화면 제목 'Friends'와 구분), 오른쪽에 옷걸이 버튼(친구에게 보여 줄 옷 CommunityShare.tsx, 12/2 피드백으로 친구 화면 안에서 꺼냄)과
//   친구 버튼(받은 친구 요청이 있으면 점, CommunityFriends.tsx), 아래에 친구 동그라미 줄(누르면 친구 프로필 CommunityFriend.tsx)
// - 골라 달라는 부탁: 친구가 나에게 보낸 코디 부탁. 누르면 골라 주기·보낸 조합 보기(CommunityAsk.tsx).
//   오른쪽 상태: 아직 안 골랐으면 '골라 주기'(마감됐으면 '마감'), 조합을 보냈으면 '보냈어요'.
//   마감된 부탁도 목록에 남는다(서버가 준다, 읽기만 가능)
// - 내 부탁: 내가 올린 부탁과 상태(제안 N개 도착·결정함). 누르면 받은 조합 보기(CommunityAsk.tsx)
// - 오늘의 친구들: 친구와 내 글을 2열 격자로(PostCard). 누르면 글 보기(Post.tsx, 좋아요·댓글).
//   12/4 OOTD API 연결: 서버 글 목록(GET /api/community/posts, useOotdFeed)을 그대로 보여 준다. 누구 글을 보여 줄지(나와 지금 친구)는 서버가 정하고
//   최신순 20개씩 온다. 더 있으면 아래 [더 보기]
// - 오른쪽 아래 + 버튼: '오늘 코디 올리기'(CommunityOotd.tsx) / '코디 골라 달라고 하기'(CommunityAskWrite.tsx) 창
// - 12/3 친구 API(#177) 연결: '누가 친구인지'는 서버 친구 목록(useFriends)으로 정한다. 친구 줄·받은 부탁·받은 조합을
//   모두 이 목록으로 거르고, 친구 버튼의 점은 서버의 받은 요청(useFriendRequests('incoming'))으로 띄운다.
// - 12/4 코디 부탁 API(#219) 연결: '골라 달라는 부탁'은 GET /outfit-requests?box=received, '내 부탁'은 box=sent. 마감은 서버의 closed·deadlineAt.
//   목록에는 내가 보냈는지만 있어(proposalId) 내 조합이 채택됐는지는 부탁 보기에서 본다
// 로그인하지 않으면 친구·부탁 대신 로그인 안내를 보여 주고, + 버튼은 로그인 화면으로 보낸다
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { CameraIc, CheckIc, HangerIc, NextIc, PeopleIc, Plus } from '../components/Icons'
import { Face } from '../components/Face'
import { PostCard } from '../components/PostCard'
import { useOotdFeed } from '../queries/ootd'
import { errorText } from '../api/error'
import { nameOf, requestLeftLabel, wearDayLabel } from '../rules'
import { useRequests } from '../queries/outfitRequests'
import type { RequestSummary } from '../api/outfitRequests'
import { go, toLogin } from '../nav'
import { useFriendRequests, useFriends } from '../queries/friends'
import { refreshCommunity } from '../queries/community'
import { PullRefresh } from '../components/PullRefresh'
import { useSessionStore } from '../stores/session'
import { closeAll, openSheet } from '../ui'

/** + 버튼 창의 내용: 무엇을 올릴지 고른다. 고르면 창을 닫고 그 화면으로 간다 */
function UploadPick() {
  return (
    <div className="cm-pick">
      <button className="cm-row" onClick={() => { closeAll(); go('/community/ootd') }}>
        <span className="cm-ic"><CameraIc /></span>
        <span className="mid"><b>오늘 코디 올리기</b><small>입은 옷과 한 줄로 친구들에게 공유</small></span>
      </button>
      <button className="cm-row" onClick={() => { closeAll(); go('/community/ask') }}>
        <span className="cm-ic"><HangerIc /></span>
        <span className="mid"><b>코디 골라 달라고 하기</b><small>후보 옷을 올리면 친구가 조합해 줘요</small></span>
      </button>
    </div>
  )
}

/** 목록을 불러오지 못했을 때 그 칸에 보여 줄 오류와 [다시 불러오기] (친구 화면의 LoadNote와 같은 모양) */
function FailNote({ error, retry }: { error: unknown; retry: () => void }) {
  return <div className="pad"><div className="empty">{errorText(error)}<br /><button className="btn mt8" onClick={retry}>다시 불러오기</button></div></div>
}

/** 커뮤니티 첫 화면 */
export default function Community() {
  const nav = useNavigate()
  // 부탁 마감을 셀 지금 시각 (화면을 열 때 한 번 정한다. 그리는 중에 Date.now를 부르지 않게)
  const [now] = useState(() => Date.now())
  // 서버 친구 목록 (불러오는 중이면 빈 목록으로 보고 그린다: 친구 글·부탁이 잠깐 비었다가 채워짐)
  const friends = useFriends().data ?? []
  // 받은 친구 요청 수 (친구 버튼의 점)
  const inCount = useFriendRequests('incoming').data?.length ?? 0
  const loggedIn = useSessionStore((s) => s.loggedIn)
  const me = useSessionStore((s) => s.me)
  const who = (user: string) => nameOf(user, friends, me)
  // 오늘의 친구들: 서버 글 목록 (나와 지금 친구 글, 최신순 20개씩)
  const feed = useOotdFeed()
  // 받은 부탁·보낸 부탁: 서버 목록 (12/4 코디 부탁 API #219). 지금 친구의 부탁만, 취소한 부탁은 빼고 서버가 준다
  const received = useRequests('received'), sent = useRequests('sent')
  const toMe = received.data ?? [], mine = sent.data ?? []
  // 처음부터 불러오지 못했는지. 실패하면 칸을 숨기지 않고 오류와 [다시 불러오기]를 보여 준다
  // ('부탁 없음'과 구분되게, #224 친구 요청함과 같은 규칙. #227 리뷰 4번). 전에 받은 목록이 있으면 그대로 보여 준다
  const receivedFailed = received.isError && !received.data, sentFailed = sent.isError && !sent.data
  /** 받은 부탁의 오른쪽 상태. 목록의 proposalId는 '아직 안 보낸 내 제안 칸'이라, 있으면 아직 안 고른 것이다 (명세: 보낸 뒤에는 null) */
  const askState = (a: RequestSummary) => (a.proposalId ? (a.closed ? 'closed' : 'todo') : 'sent')
  /** 내 부탁의 상태 글: 채택함 / 도착한 조합 수 / 기다리는 중 */
  const status = (a: RequestSummary) => (a.selectedProposalId ? '코디로 결정' : a.proposalCount ? `제안 ${a.proposalCount}개 도착` : '제안을 기다리는 중')
  /** 로그인해야 하는 버튼: 로그인 안 했으면 로그인 화면으로 보내고(끝나면 커뮤니티로 돌아옴) true */
  const needLogin = () => { if (loggedIn) return false; toLogin('/community'); return true }
  return (
    <section className="screen on" id="s-com">
      {/* 당겨서 새로고침: 친구 목록·받은 친구 요청(친구 버튼의 점), 받은·보낸 코디 부탁, OOTD 피드를 다시 받는다 (queries/community.ts) */}
      <PullRefresh onRefresh={refreshCommunity} />
      <div className="head cm-head">
        <h1>Commu<i>nity</i></h1>
        <div className="cm-head-acts">
          <button className="cm-iconbtn" aria-label="친구에게 보여 줄 옷" onClick={() => { if (!needLogin()) nav('/community/share') }}><HangerIc /></button>
          <button className="cm-iconbtn" aria-label={inCount ? `친구, 받은 요청 ${inCount}개` : '친구'} onClick={() => { if (!needLogin()) nav('/community/friends') }}>
            <PeopleIc />{loggedIn && inCount > 0 && <span className="dot" />}
          </button>
        </div>
      </div>
      {loggedIn ? (
        <>
          {/* 친구 줄: 가로로 넘겨 본다. 누르면 친구 프로필 */}
          <div className="cm-friends">
            {friends.map((f) => (
              <button key={f.user} onClick={() => nav(`/community/friends/${encodeURIComponent(f.user)}`)}>
                <Face name={f.nick} className="cm-av lg" /><span>{f.nick}</span>
              </button>
            ))}
          </div>
          {(toMe.length > 0 || receivedFailed) && (
            <div className="cm-block">
              <p className="cm-label">골라 달라는 부탁</p>
              {receivedFailed && <FailNote error={received.error} retry={() => void received.refetch()} />}
              {toMe.map((a) => {
                const name = a.requesterNickName ?? who(a.requesterId)
                return (
                  <button key={a.requestId} className="cm-row" onClick={() => nav(`/community/ask/${a.requestId}`)}>
                    <Face name={name} className="cm-av" />
                    <span className="mid"><b>{a.title}</b><small>{[name, a.targetDate && wearDayLabel(a.targetDate), requestLeftLabel(a, now)].filter(Boolean).join(' · ')}</small></span>
                    {askState(a) === 'sent' ? <span className="end">보냈어요</span> : askState(a) === 'closed' ? <span className="end">마감</span> : <span className="end ink">골라 주기</span>}
                  </button>
                )
              })}
            </div>
          )}
          {(mine.length > 0 || sentFailed) && (
            <div className="cm-block tight">
              <p className="cm-label">내 부탁</p>
              {sentFailed && <FailNote error={sent.error} retry={() => void sent.refetch()} />}
              {/* 목록에는 후보 옷 사진이 없어(명세) 예전의 옷 사진 묶음 대신 결정 표시를 둔다 */}
              {mine.map((a) => (
                <button key={a.requestId} className="cm-row" onClick={() => nav(`/community/ask/${a.requestId}`)}>
                  <Face mine name={me.nick} className="cm-av me" />
                  <span className="mid"><b>{a.title}</b><small>{[status(a), a.targetDate && wearDayLabel(a.targetDate), requestLeftLabel(a, now)].filter(Boolean).join(' · ')}</small></span>
                  {a.selectedProposalId ? <span className="cm-pill"><CheckIc />결정</span> : <span className="end"><NextIc /></span>}
                </button>
              ))}
            </div>
          )}
          <div className="cm-block">
            <p className="cm-label">오늘의 친구들</p>
            <div className="pad">
              {/* 칸을 맞춘 2열 격자 (사진 비율과 제목 두 줄을 고정해 줄이 가지런하게, 예전 피드와 같은 모양) */}
              <div className="feed">
                {!feed.posts ? (feed.isError
                  ? <div className="empty span-all">{errorText(feed.error)}<br /><button className="btn mt8" onClick={() => void feed.refetch()}>다시 불러오기</button></div>
                  : <p className="note span-all">불러오는 중이에요</p>)
                : feed.posts.length ? feed.posts.map((p) => <PostCard key={p.postId} p={p} name={p.mine ? me.nick : p.authorNickName ?? '이름 없음'} from="/community" />)
                  : <div className="empty span-all">아직 친구들이 올린 코디가 없어요</div>}
              </div>
              {/* 더 받을 글이 있으면 다음 20개 */}
              {feed.hasMore && <button className="btn full mt16" disabled={feed.loadingMore} onClick={feed.loadMore}>{feed.loadingMore ? '불러오는 중' : '더 보기'}</button>}
            </div>
          </div>
        </>
      ) : (
        <div className="pad">
          <p className="cm-guest">친구를 맺고 오늘 입은 코디를 나누거나,<br />입을 옷을 골라 달라고 부탁해 보세요</p>
          <button className="btn solid full" onClick={() => toLogin('/community')}>로그인하기</button>
        </div>
      )}
      <button className="cm-fab" aria-label="올리기" onClick={() => { if (!needLogin()) openSheet(() => <UploadPick />) }}><Plus /></button>
    </section>
  )
}
