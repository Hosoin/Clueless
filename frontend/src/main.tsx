// 앱 시작점: 글꼴과 스타일(proto.css 위에 luxe.css)을 불러오고, App을 HashRouter로 감싸 #root에 그린다.
// QueryClientProvider: 서버 데이터 캐시(queries/client.ts의 queryClient)를 앱 전체에 넘긴다. 화면은 useQuery·useMutation으로 쓴다.
// StrictMode는 개발 중에만 화면을 두 번 그려 보며 실수를 찾아 준다 (배포 빌드에는 영향 없음).
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from './queries/client'
import '@fontsource/noto-sans-kr/400.css'
import '@fontsource/noto-sans-kr/500.css'
import '@fontsource/noto-sans-kr/700.css'
import '@fontsource/dm-serif-display/400.css'
import '@fontsource/dm-serif-display/400-italic.css'
import '@fontsource/bodoni-moda/400.css'
import '@fontsource/bodoni-moda/500.css'
import '@fontsource/bodoni-moda/400-italic.css'
import '@fontsource/noto-sans-kr/300.css'
import './styles/proto.css'
import './styles/luxe.css'
import './styles/dark.css' // 다크 모드 색 (<html data-theme="dark">일 때만, theme.ts)
import { applyTheme, loadTheme } from './theme'
// 첫 화면을 그리기 전에 저장해 둔 색 모드를 적용한다 (밝은 화면이 잠깐 보였다 어두워지지 않게)
applyTheme(loadTheme())
import { applyScrollMode } from './scrollMode'
// 모바일 브라우저에서는 페이지 전체가 스크롤되게 한다 (주소창·버튼 막대가 접히도록, scrollMode.ts).
// 첫 화면을 그리기 전에 정해야 폰 틀이 고정됐다 풀리며 화면이 흔들리지 않는다
applyScrollMode()
import App from './App'

// HashRouter: Capacitor로 앱에 넣었을 때도 화면 이동이 깨지지 않게 주소에 #을 쓴다
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <HashRouter>
        <App />
      </HashRouter>
    </QueryClientProvider>
  </StrictMode>,
)
