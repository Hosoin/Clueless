// 커뮤니티: 피드 (담당: C)
import { Cmt, Heart } from '../components/Icons'
import { Face } from '../components/Face'
import { writeSheet } from '../sheets'
import { openPost } from '../nav'
import { owned } from '../rules'
import { useMockStore } from '../stores/mock'
import { useSessionStore } from '../stores/session'
import { useSettingsStore } from '../stores/settings'
import { useViewStore } from '../stores/view'

/** 커뮤니티 화면: 인기·최신·팔로잉 탭, 챌린지 참여 글만 보기, 2열 피드 */
export default function Community() {
  const { posts, items, liked, followingSet } = useMockStore()
  const { cmTab, chOnly, setCommunityTab, toggleChallenge } = useViewStore()
  const nick = useSessionStore((s) => s.me.nick), cmpOn = useSettingsStore((s) => s.cmpOn)
  let list = posts.filter((p) => !chOnly || p.ch)
  if (cmTab === '인기') list = [...list].sort((a, b) => b.likes - a.likes)
  if (cmTab === '최신') list = [...list].sort((a, b) => a.min - b.min)
  if (cmTab === '팔로잉') list = list.filter((p) => followingSet.has(p.user))
  return (
    <section className="screen on" id="s-com">
      <div className="head">
        <div className="h1row"><h1>Commu<i>nity</i></h1><button className="btn sm" id="cm-write" onClick={() => writeSheet()}>코디 올리기</button></div>
        <div className="tabs">{['인기', '최신', '팔로잉'].map((t) => <button key={t} className={t === cmTab ? 'on' : ''} onClick={() => setCommunityTab(t)}>{t}</button>)}</div>
      </div>
      <div className="pad">
        <button className={`challenge ${chOnly ? 'on' : ''}`} onClick={toggleChallenge}>
          <div><p className="e">이번 주 챌린지</p><p className="t">1년 안 입은 옷 꺼내 입기</p></div>
          <p className="c">{chOnly ? '참여한 글만 보는 중' : '312명 참여'}</p>
        </button>
        {/* 칸을 맞춘 2열 격자 (사진 비율과 제목 두 줄을 고정해 줄이 가지런하게) */}
        <div className="feed">
          {list.length ? list.map((p) => {
            const n = cmpOn && !p.mine ? owned(p, items) : 0, who = p.mine ? nick : p.user
            return (
              <button className="post" key={p.id} onClick={() => openPost(p.id, '/community')}>
                <div className="img"><img src={p.img} alt="" style={{ objectPosition: p.pos }} /></div>
                <p className="who"><Face mine={p.mine} name={who} className="uav" />{who}</p>
                <p className="t">{p.t}</p>
                {n > 0 && <p className="m">내 옷장에 비슷한 옷 {n}벌</p>}
                <span className="acts"><span><Heart on={liked.has(p.id)} />{p.likes}</span><span><Cmt />{p.cmts}</span></span>
              </button>
            )
          }) : <div className="empty span-all">{cmTab === '팔로잉' ? '팔로우한 사람의 글이 아직 없어요' : '아직 글이 없어요'}</div>}
        </div>
      </div>
    </section>
  )
}
