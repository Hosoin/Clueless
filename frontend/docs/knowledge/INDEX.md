# 프론트엔드 지식 베이스 (INDEX)

프론트엔드 작업을 시작하기 전에 이 파일을 먼저 읽고, 아래 표에서 **지금 작업에 해당하는 플레이북만** 골라 읽습니다. 전부 읽지 않습니다.

- 범위: `frontend/`의 화면·컴포넌트, 상태, API 연동, 스타일, 라우팅, 빌드·배포, Git 흐름.
- 백엔드는 프론트 연동에 필요한 계약(요청·응답 모양, 에러, 인증)만 [`API_CONTRACTS.md`](playbooks/API_CONTRACTS.md)에 요약합니다. 원문은 `backend/docs/FE_API_HANDOFF.md`입니다.
- 플레이북은 **절차 / 규칙 / 금지**를 담습니다. 긴 설명은 기존 문서(`README.md`, `CLAUDE.md`, `docs/*.md`)에 두고 링크만 겁니다.
- 확실하지 않은 내용에는 `[확인 필요]`를 붙입니다. 확인되면 표시를 지우고 내용을 고칩니다.

## 플레이북 목록

| 파일 | 담은 것 | 이럴 때 읽기 (트리거) |
| --- | --- | --- |
| [`ARCHITECTURE.md`](playbooks/ARCHITECTURE.md) | 폴더 역할, 의존 방향, 새 코드 둘 곳, 라우팅, 새 화면 추가 절차 | 새 파일·화면·폴더를 만들 때, 코드를 어디에 둘지 모를 때, import 방향이 헷갈릴 때 |
| [`UI_AND_STYLING.md`](playbooks/UI_AND_STYLING.md) | CSS 층(proto·luxe·dark), 다크 모드, 모바일·홈 화면 앱, 창·알림, 문구(조사) | 화면 모양·CSS·다크 모드를 고칠 때, 창·알림·스크롤을 다룰 때, 화면 문구를 쓸 때 |
| [`STATE_AND_DATA.md`](playbooks/STATE_AND_DATA.md) | TanStack Query와 Zustand 나누기, 쿼리 키·무효화, 가짜 데이터 저장소, 기기 저장 키 | 서버 데이터를 읽거나 바꿀 때, 저장소 상태를 더할 때, 로그아웃·탭 이동 뒤 값이 이상할 때 |
| [`API_INTEGRATION.md`](playbooks/API_INTEGRATION.md) | 새 API를 붙이는 절차, `closetFetch`, CSRF·401·재시도, 에러 문구, 가짜 데이터 스위치, 프록시·환경 변수 | 새 엔드포인트를 연결할 때, 요청 함수를 고칠 때, 에러 문구를 정할 때, 환경 변수를 더할 때 |
| [`API_CONTRACTS.md`](playbooks/API_CONTRACTS.md) | 도메인별 BE 계약 요약 (로그인, 옷장, 캘린더·저장 코디, 추천, 피팅, 날씨, 패션 트렌드, 친구)과 열린 BE PR이 바꿀 것 | 특정 API의 요청·응답·에러를 확인할 때, BE PR이 프론트에 주는 영향을 볼 때 |
| [`GIT_AND_DEPLOY.md`](playbooks/GIT_AND_DEPLOY.md) | 브랜치 따기, 커밋 범위, PR·CI, 실제 배포 브랜치, VM 배포, AI 작업 순서 | 브랜치를 만들 때, 커밋·푸시·PR 전에, 배포 영향을 따질 때 |
| [`DECISIONS.md`](playbooks/DECISIONS.md) | 날짜별 설계·정책 결정과 이유 (되돌리지 말 것) | 기존 동작을 바꾸려 할 때 "왜 이렇게 했는지" 확인, 정책(커뮤니티·기본 옷·저장)을 다룰 때 |
| [`TROUBLESHOOTING.md`](playbooks/TROUBLESHOOTING.md) | 증상 → 원인 → 해결 (API·프록시, 모바일·다크 모드, 상태, Git) | 버그를 고칠 때, 같은 문제가 전에 있었는지 찾을 때 |
| [`CODE_REVIEW.md`](playbooks/CODE_REVIEW.md) | PR 리뷰 절차, 결론·심각도 기준, 체크리스트, **결과 양식** | PR을 리뷰할 때, 리뷰 결과를 PR 코멘트로 남길 때 |

## 기존 문서 (자세한 설명)

| 문서 | 내용 |
| --- | --- |
| `frontend/CLAUDE.md` | 작업 규칙, 용어 사전, 재사용 목록, 네이밍, 코드 스타일 |
| `frontend/README.md` | 폴더 트리, 데이터 흐름, 실행·배포 방법 |
| `frontend/GIT_CONVENTION.md` | 브랜치·커밋·PR·머지 규칙 |
| `frontend/docs/API_CONVENTION.md` | 백엔드 통신 규칙 전문, BE 확인 필요 표 |
| `frontend/docs/STATE_MANAGEMENT.md` | 상태관리 구조와 이유 |
| `frontend/docs/LIBRARIES.md` | 의존성과 라이브러리 결정 |
| `backend/docs/FE_API_HANDOFF.md` | BE가 쓴 API 명세 (원문) |

## 갱신 규칙

- 작업이 끝나면 보고하기 전에, 이번 작업에서 새로 정한 규칙·API 계약 변경·설계 결정·해결한 문제를 해당 플레이북에 적고 이 표를 고칩니다.
- 플레이북 하나가 200줄을 넘으면 주제별로 나누고 이 표에 줄을 더합니다.
- 바꿀 것이 없으면 보고에 "Frontend Knowledge 변경 사항 없음"이라고 씁니다.

마지막 갱신: 2026-12-07 (#257: 실시간 알림 위쪽 알림 문구·[보기]·리뷰 반영, #253: 실시간 알림 SSE 연결(BE #251)·nginx 전용 블록, #249: 아이폰 입력칸 자동 확대 막기, #248: MY 프로필 편집 닉네임 서버 저장, #243: 홈 오늘 추천을 서버 GET /api/outfits/today로 맞춤·리뷰 반영, #236: 옷 등록 사진 찍는 방법 안내, 패션 트렌드(BE #234) 연결, #220: 가상 피팅 연결·리뷰 반영, #237: 옷 사진 정리 상태 tidyStatus, #244: 저장한 코디 고치기)
