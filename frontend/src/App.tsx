// 화면 주소(Route) ↔ 화면 연결표. 모든 화면은 Layout(폰 틀·하단 탭) 안에 들어간다.
import { Route, Routes } from 'react-router'
import { Layout } from './components/Layout'
import Home from './pages/Home'
import Upload from './pages/Upload'
import Closet from './pages/Closet'
import Calendar from './pages/Calendar'
import Community from './pages/Community'
import CommunityFriends from './pages/CommunityFriends'
import CommunityFriend from './pages/CommunityFriend'
import CommunityShare from './pages/CommunityShare'
import CommunityOotd from './pages/CommunityOotd'
import CommunityAskWrite from './pages/CommunityAskWrite'
import CommunityAsk from './pages/CommunityAsk'
import Post from './pages/Post'
import My from './pages/My'
import Settings from './pages/Settings'
import Withdraw from './pages/Withdraw'
import Login from './pages/Login'
import Onboard from './pages/Onboard'

// 화면 주소. 새 화면은 여기에 Route를 하나 추가한다.
export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="closet" element={<Closet />} />
        <Route path="upload" element={<Upload />} />
        <Route path="calendar" element={<Calendar />} />
        <Route path="community" element={<Community />} />
        {/* 커뮤니티 안의 화면 (12/2 친구 개편). 하단 탭은 모두 '커뮤니티'에 불이 들어온다 (Layout.tsx의 tabOf) */}
        <Route path="community/friends" element={<CommunityFriends />} />
        <Route path="community/friends/:user" element={<CommunityFriend />} />
        <Route path="community/share" element={<CommunityShare />} />
        <Route path="community/ootd" element={<CommunityOotd />} />
        <Route path="community/ask" element={<CommunityAskWrite />} />
        <Route path="community/ask/:id" element={<CommunityAsk />} />
        <Route path="post/:id" element={<Post />} />
        <Route path="my" element={<My />} />
        {/* MY의 '친구' 숫자로 여는 친구 화면·친구 프로필. 커뮤니티와 같은 화면을 MY 탭 안에서 연다 (12/2) */}
        <Route path="my/friends" element={<CommunityFriends />} />
        <Route path="my/friends/:user" element={<CommunityFriend />} />
        <Route path="settings" element={<Settings />} />
        <Route path="withdraw" element={<Withdraw />} />
        <Route path="login" element={<Login />} />
        <Route path="onboard" element={<Onboard />} />
      </Route>
    </Routes>
  )
}
