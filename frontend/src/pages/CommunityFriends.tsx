// 커뮤니티 친구: 친구 코드로 찾아 친구 요청, 받은 요청 수락·거절, 친구 목록, 보낸 요청 취소 (담당: C)
// - 12/3 친구 API(#177) 연결: 모두 서버(closet-service)에 요청한다 (queries/friends.ts, api/friends.ts). 예전의 가짜 친구(useMockStore)는 쓰지 않는다
//   1) 찾기: 친구 코드(영문·숫자 8자리, 대소문자 구분)를 넣고 [찾기] → POST /api/friends/lookup. 닉네임과 관계를 보여 준다
//      관계 없음이면 [친구 요청](POST /api/friend-requests), 내가 보낸 신청이 대기 중이면 '요청 보냄', 상대가 보낸 신청이 있으면
//      '받은 요청에서 수락해 주세요', 이미 친구면 '친구'. 없는 코드는 '그 친구 코드를 가진 사람이 없어요'
//   2) 받은 요청: GET /api/friend-requests?direction=incoming. [수락]·[거절] → PATCH /api/friend-requests/{relationId}
//   3) 친구 목록: GET /api/friends. 닉네임과 친구가 공개한 옷 수
//   4) 보낸 요청: GET /api/friend-requests?direction=outgoing. [취소] → DELETE /api/friend-requests/{relationId}
// - 내 친구 코드는 /api/auth/me의 friendTag로 위쪽에 보여 준다 (닉네임은 겹칠 수 있어 코드로만 찾는다)
// - 두 곳에서 연다: 커뮤니티 위쪽 친구 버튼(/community/friends)과 MY의 '친구' 숫자(/my/friends, 12/2). MY에서 열면 하단 탭은 MY 그대로이고
//   뒤로 가기·친구 프로필도 MY 안(/my/friends/:user)에서 열린다. 어느 쪽인지는 주소 앞부분(base)으로 정한다
// - 친구 줄을 누르면 친구 프로필(CommunityFriend.tsx). 친구에게 보여 줄 옷은 커뮤니티 첫 화면 위쪽의 옷걸이 버튼으로 간다
// - 12/4: 맨 위에서 당겨 새로고침하면 친구 목록·받은/보낸 요청을 다시 받는다 (PullRefresh, queries/community.ts). 앱으로 돌아올 때도 다시 받는다.
//   받은·보낸 요청을 불러오지 못하면 그 칸에 오류와 [다시 불러오기]를 보여 준다. 예전에는 칸이 통째로 사라져 '요청이 없음'처럼 보였다
import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { Back, NextIc, SearchIc } from '../components/Icons'
import { Face } from '../components/Face'
import { isFriendTag } from '../api/friends'
import type { FriendLookup } from '../api/friends'
import { errorText } from '../api/error'
import { useAnswerFriendRequest, useCancelFriendRequest, useFriendRequests, useFriends, useLookupFriend, useMyFriendTag, useSendFriendRequest } from '../queries/friends'
import { refreshCommunity } from '../queries/community'
import { PullRefresh } from '../components/PullRefresh'
import { wagwa } from '../rules'
import { toast } from '../ui'

/** 신청 시각(UTC)을 '방금'·'3시간 전'·'2일 전'처럼 짧게 */
const agoText = (iso: string, now: number) => {
  const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000))
  return m < 1 ? '방금' : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.floor(m / 60)}시간 전` : `${Math.floor(m / 1440)}일 전`
}

/** 목록을 불러오는 중·실패했을 때 한 줄 안내 (실패하면 [다시 불러오기]) */
function LoadNote({ query }: { query: { isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown } }) {
  if (query.isPending) return <p className="note">불러오는 중이에요</p>
  if (query.isError) return <div className="empty">{errorText(query.error)}<br /><button className="btn mt8" onClick={() => void query.refetch()}>다시 불러오기</button></div>
  return null
}

/** 친구 화면 */
export default function CommunityFriends() {
  const nav = useNavigate()
  // MY에서 열었는지 (주소가 /my/friends). 돌아갈 곳과 친구 프로필 주소 앞부분이 달라진다
  const fromMy = useLocation().pathname.startsWith('/my')
  const base = fromMy ? '/my' : '/community'
  const friends = useFriends(), incoming = useFriendRequests('incoming'), outgoing = useFriendRequests('outgoing')
  const myTag = useMyFriendTag().data
  const lookup = useLookupFriend(), send = useSendFriendRequest(), answer = useAnswerFriendRequest(), cancel = useCancelFriendRequest()
  const [q, setQ] = useState('')
  // 신청 시각을 '3시간 전'으로 셀 기준 시각: 화면을 연 시각과 그 요청함을 마지막으로 받은 시각(dataUpdatedAt) 중 늦은 것.
  // 화면을 연 채로 다시 받기(당겨서 새로고침·앱 복귀)를 하므로, 화면을 연 시각만 쓰면 몇 시간 뒤에도 시간이 그대로이고
  // 새로 받은 요청은 기준보다 늦게 생겨 '방금'으로 보였다 (#224 리뷰 6번). 그리는 중에 Date.now를 부르지 않으려고 쿼리 시각을 쓴다
  const [opened] = useState(() => Date.now())
  const inNow = Math.max(opened, incoming.dataUpdatedAt), outNow = Math.max(opened, outgoing.dataUpdatedAt)
  // 찾은 사람 (찾은 코드와 결과). 코드를 바꾸면 결과를 지운다
  const [found, setFound] = useState<{ tag: string; who: FriendLookup } | null>(null)
  const tag = q.trim()
  const busy = lookup.isPending || send.isPending || answer.isPending || cancel.isPending
  /** [찾기]: 형식이 맞을 때만 서버에 묻는다. 없는 코드(404)·형식 오류(400)는 알림으로 */
  const find = () => {
    if (!isFriendTag(tag)) return toast('친구 코드는 영문·숫자 8자리예요')
    if (tag === myTag) return toast('내 친구 코드예요')
    lookup.mutate(tag, { onSuccess: (who) => setFound({ tag, who }), onError: (e) => { setFound(null); toast(errorText(e)) } })
  }
  /** [친구 요청]: 보낸 뒤 찾은 결과를 '요청 보냄'으로 바꾼다 (요청함은 훅이 다시 받는다) */
  const request = () => {
    if (!found) return
    const nick = found.who.nickName ?? '이름 없음'
    send.mutate(found.tag, { onSuccess: () => { setFound({ ...found, who: { ...found.who, relationStatus: 'OUTGOING_PENDING' } }); toast(`${nick}에게 친구 요청을 보냈어요`) } })
  }
  const flist = friends.data ?? [], inList = incoming.data ?? [], outList = outgoing.data ?? []
  // 요청함을 한 번도 받지 못하고 실패했는지. 전에 받은 목록이 있으면(다시 받기만 실패) 그 목록을 그대로 보여 준다
  const inFailed = incoming.isError && !incoming.data, outFailed = outgoing.isError && !outgoing.data
  return (
    <section className="screen on" id="s-friends">
      {/* 당겨서 새로고침: 친구 목록·받은/보낸 요청을 다시 받는다 */}
      <PullRefresh onRefresh={refreshCommunity} />
      <button className="backrow" onClick={() => nav(base)}><Back />{fromMy ? 'MY' : '커뮤니티'}</button>
      <div className="head pt4"><h1>Fri<i>ends</i></h1></div>
      <div className="pad">
        <form className="cm-search" onSubmit={(e) => { e.preventDefault(); find() }}>
          <SearchIc />
          <input value={q} maxLength={8} onChange={(e) => { setQ(e.target.value); setFound(null) }} placeholder="친구 코드 8자리" aria-label="친구 코드로 친구 찾기" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
          <button type="submit" className="link ink" disabled={busy || !tag}>찾기</button>
        </form>
        <p className="cm-note">내 코드 <b>{myTag ?? '아직 없어요'}</b> · 친구 코드는 대소문자를 구분해요</p>
        {/* 찾기 결과: 관계에 따라 버튼·안내가 다르다 */}
        {found && found.tag === tag && (
          <div className="cm-row static">
            <Face name={found.who.nickName ?? '?'} className="cm-av" />
            <span className="mid"><b>{found.who.nickName ?? '이름 없음'}</b><small>{found.tag}</small></span>
            {found.who.relationStatus === 'NONE' ? <button className="end ink" disabled={busy} onClick={request}>친구 요청</button>
              : <span className="end">{found.who.relationStatus === 'FRIENDS' ? '친구' : found.who.relationStatus === 'OUTGOING_PENDING' ? '요청 보냄' : '받은 요청에 있어요'}</span>}
          </div>
        )}
      </div>
      {/* 받은 요청: 있을 때만 칸을 보여 준다. 불러오지 못했으면 칸을 두고 오류와 [다시 불러오기] (받은 요청이 있는데 안 보이는 일을 막으려고) */}
      {(inList.length > 0 || inFailed) && (
        <div className="cm-block">
          <p className="cm-label">받은 요청</p>
          {inFailed ? <div className="pad"><LoadNote query={incoming} /></div> : inList.map((r) => (
            <div key={r.relationId} className="cm-row static">
              <Face name={r.nickName ?? '?'} className="cm-av" />
              <span className="mid"><b>{r.nickName ?? '이름 없음'}</b><small>{agoText(r.requestedAt, inNow)}</small></span>
              <span className="cm-acts">
                <button disabled={busy} onClick={() => answer.mutate({ relationId: r.relationId, action: 'reject' }, { onSuccess: () => toast('요청을 거절했어요') })}>거절</button>
                <button className="ink" disabled={busy} onClick={() => answer.mutate({ relationId: r.relationId, action: 'accept' }, { onSuccess: () => { const n = r.nickName ?? '친구'; toast(`${n}${wagwa(n)} 친구가 됐어요`) } })}>수락</button>
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="cm-block">
        <p className="cm-label">친구 {flist.length}</p>
        {!friends.data ? <div className="pad"><LoadNote query={friends} /></div>
          : flist.length ? flist.map((f) => (
            <button key={f.user} className="cm-row" onClick={() => nav(`${base}/friends/${encodeURIComponent(f.user)}`)}>
              <Face name={f.nick} className="cm-av" />
              <span className="mid"><b>{f.nick}</b><small>{f.sharedCount ? `옷 ${f.sharedCount}벌 공개` : '공개한 옷 없음'}</small></span>
              <span className="end"><NextIc /></span>
            </button>
          )) : <p className="empty">아직 친구가 없어요. 위에서 친구 코드로 찾아 보세요</p>}
      </div>
      {/* 보낸 요청: 받은 요청과 같은 방식 */}
      {(outList.length > 0 || outFailed) && (
        <div className="cm-block">
          <p className="cm-label">보낸 요청</p>
          {outFailed ? <div className="pad"><LoadNote query={outgoing} /></div> : outList.map((r) => (
            <div key={r.relationId} className="cm-row static">
              <Face name={r.nickName ?? '?'} className="cm-av" />
              <span className="mid"><b>{r.nickName ?? '이름 없음'}</b><small>수락을 기다리는 중 · {agoText(r.requestedAt, outNow)}</small></span>
              <span className="cm-acts"><button disabled={busy} onClick={() => cancel.mutate(r.relationId, { onSuccess: () => toast('친구 요청을 취소했어요') })}>취소</button></span>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
