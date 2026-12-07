// TanStack Query 설정: 서버에서 받은 데이터를 담아 두는 캐시(QueryClient) 하나를 앱 전체가 같이 쓴다.
// main.tsx가 <QueryClientProvider client={queryClient}>로 앱을 감싸고, 화면은 queries/의 훅(useItems 등)으로 데이터를 읽는다.
// 규칙 (docs/STATE_MANAGEMENT.md)
// - 다시 시도: 서버에 닿지 못함(NETWORK_ERROR)·서버 오류(5xx)만 한 번. 400번대(401·403·404·422)는 같은 요청을 다시 보내도 결과가 같아서,
//   시간 초과(TIMEOUT)는 이미 오래 기다렸으니 다시 시도하지 않는다
// - 저장 요청(useMutation)은 자동으로 다시 보내지 않는다. 저장한 코디 POST처럼 보낼 때마다 새로 생기는 요청이 있어서다
// - 로그인이 풀리면(401) 한곳(여기)에서 로그인 화면으로 보낸다. 로그인이 끝나면 보던 화면으로 돌아온다 (API_CONVENTION 3장)
// - 창 포커스 때 저절로 다시 받지 않는다(refetchOnWindowFocus: false). 다시 받는 때는 하단 탭을 다시 누를 때와 값을 바꾼 뒤(무효화)다.
//   예외 (12/4): 앱이 다시 보이게 되면 커뮤니티 데이터는 받은 지 STALE_MS(30초)가 지났으면, 나머지는 5분 넘게 떠나 있었을 때만 다시 받는다 (queries/refetchOnReturn.ts).
//   커뮤니티 첫 화면·친구 화면은 당겨서 새로고침도 된다 (components/PullRefresh.tsx, queries/community.ts)
import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { ApiError } from '../api/error'
import { toLogin } from '../nav'
import { closeAll } from '../ui'

/** 로그인이 풀린 실패(401)인지 */
export const isUnauthorized = (e: unknown) => e instanceof ApiError && e.status === 401
/** 다시 보내면 될 수도 있는 실패인지: 서버에 닿지 못함·서버 오류(5xx). 시간 초과와 400번대는 아니다 */
const isRetryable = (e: unknown) => e instanceof ApiError && (e.code === 'NETWORK_ERROR' || e.status >= 500)
/** 지금 화면 주소 (HashRouter라 # 뒤). 로그인한 뒤 돌아올 곳이고, 실시간 알림의 '이미 그 화면인지'도 이것으로 본다 (queries/notifications.ts) */
export const currentPath = () => window.location.hash.replace(/^#/, '') || '/'
/** 로그인이 풀렸을 때: 열린 창을 닫고 로그인 화면으로. 실시간 알림 연결이 401로 닫혔을 때도 쓴다 (queries/notifications.ts) */
export const goLogin = () => { closeAll(); toLogin(currentPath()) }

/** 받은 지 이 시간(밀리초) 안이면 화면을 다시 열어도 새로 받지 않는다(staleTime). 앱 복귀 때 커뮤니티를 다시 받을지 판단하는 기준도 같은 값이다 (queries/community.ts) */
export const STALE_MS = 30_000

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: (e) => { if (isUnauthorized(e)) goLogin() } }),
  mutationCache: new MutationCache({ onError: (e) => { if (isUnauthorized(e)) goLogin() } }),
  defaultOptions: {
    queries: {
      retry: (count, e) => count < 1 && isRetryable(e),
      // 받은 지 30초 안이면 화면을 다시 열어도 새로 받지 않고 캐시를 그대로 쓴다 (탭을 빠르게 오갈 때 요청이 몰리지 않게)
      staleTime: STALE_MS,
      refetchOnWindowFocus: false,
    },
    mutations: { retry: false },
  },
})
