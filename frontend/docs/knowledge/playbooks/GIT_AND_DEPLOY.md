# Git·PR·배포

규칙 전문은 `frontend/GIT_CONVENTION.md`입니다. 여기에는 **실제로 쓰는 흐름과 사고를 막는 절차**를 적습니다.

## 실제 브랜치 흐름 (2026-12-04 사용자 결정)

- **`frontend-dev`가 실질적인 배포 브랜치**이고 모든 개발 작업이 여기로 모입니다.
- `frontend-dev → frontend` PR(예: #178)은 당분간 신경 쓰지 않습니다.
- **VM도 `frontend-dev`를 기준으로 배포합니다** (2026-12-04 확인).
- `GIT_CONVENTION.md`·`README.md`(VM 배포 절차)·`CLAUDE.md`도 `frontend-dev` 기준으로 고쳤습니다 (2026-12-04). `frontend`·`main`으로 올리는 흐름은 정해지면 그 문서들과 함께 고칩니다.
- 그래서 `frontend-dev`에 들어간 것은 곧 배포될 것으로 보고, BE가 아직 배포하지 않은 API를 부르는 코드는 BE 머지·배포 순서를 확인한 뒤 넣습니다.

## 작업 브랜치 따기 (절차)

```bash
git fetch origin
git switch -c FE/<type>/<짧은-설명> --no-track origin/frontend-dev
```

- **`--no-track`을 꼭 붙입니다.** `origin/frontend-dev`에서 그냥 따면 추적 대상이 `frontend-dev`가 되어, 편집기의 동기화 버튼이나 `git push origin HEAD:frontend-dev`(이름이 달라 `git push`가 거부될 때 Git이 제안하는 명령)로 PR 없이 `frontend-dev`에 올라갈 수 있습니다.
- 처음 올릴 때 `git push -u origin FE/<type>/<짧은-설명>`으로 같은 이름의 원격 브랜치를 추적하게 합니다.
- 이름: `FE/<type>/<영어-소문자-설명>`. type은 커밋 type과 같습니다.
- `frontend-dev`가 앞서 나가면 `git merge origin/frontend-dev`로 반영합니다 (rebase 아님).

## 커밋 (절차)

1. `npm run lint`와 `npm run build`가 통과하는지 봅니다 (`frontend/`에서).
2. **내가 고친 파일만** 커밋합니다. 작업 트리에 남의 변경이 스테이징되어 있을 수 있으니 `git commit -- <경로...>`처럼 경로를 지정하거나, 커밋 전에 `git status`로 스테이징 목록을 봅니다.
   - 커밋하지 않는 것: `.env*`(견본 `.env.example`만 커밋), `.serena/`, `backend/*/bin/`(IDE 빌드 결과), `frontend/dist/`.
3. 메시지: `<type>(<scope>): <subject>` (한국어, 명사형 끝, 50자 이내). 본문은 "왜·어떻게". scope는 `GIT_CONVENTION.md` 표에서 고릅니다.
4. AI가 만든 커밋은 끝에 `Co-Authored-By: Claude …` 줄을 붙입니다.

## PR

- 제목: `[FE] <type>(<scope>): <subject>`, base는 `frontend-dev`.
- 본문: 변경 사항, 테스트 방법, 화면이 바뀌면 스크린샷. AI가 만든 PR은 끝에 `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- 머지는 **Squash and merge**, 머지 화면에서 제목 앞 `[FE] `를 지웁니다. 장수 브랜치끼리는 merge commit.
- CI(`.github/workflows/frontend-ci.yml`의 `check`: `npm ci` → lint → build)는 `frontend-dev`·`frontend`·`main` 대상 PR과 `frontend-dev`·`frontend` push에서 돕니다. 자동 배포 워크플로는 없습니다.
- CI(`check`)가 통과해야 머지됩니다 (2026-12-04부터 Ruleset `frontend-dev CI 필수`, 우회 없음). CI가 늦게 시작하면 결과가 나올 때까지 머지 버튼이 잠깁니다.
- CI는 `frontend/**`가 바뀐 PR에서만 돌아서, `frontend/`를 건드리지 않는 PR은 `check`가 오지 않아 머지할 수 없습니다. 그런 PR이 필요하면 팀장이 정합니다.
- `frontend-dev`에는 PR 필수·승인·force push 금지 규칙이 아직 없습니다. 그래서 위의 `--no-track` 절차를 계속 지킵니다.

## AI(Claude) 작업 규칙

- 푸시·PR 생성·머지는 사용자가 요청했을 때만 합니다. 그전까지는 새 브랜치에 **커밋만** 합니다.
- 사용자가 FE 팀장이라 의존성·저장소 구조·계획 변경도 사용자가 직접 승인합니다. 팀원 확인 단계를 따로 두지 않습니다.
- 코드 리뷰는 Opus 모델 서브에이전트에 맡기고, 절차와 결과 양식은 [`CODE_REVIEW.md`](CODE_REVIEW.md)를 따릅니다.
- 되돌릴 수 없는 Git 작업(강제 푸시, 브랜치 삭제)은 대상 커밋을 확인하고 사용자에게 방법을 고르게 한 뒤 합니다. 강제 푸시는 `--force-with-lease=<브랜치>:<예상 커밋>`으로 합니다.

## 배포 (VM, Docker)

- 절차 전문은 `frontend/README.md`의 "배포하기"입니다. 요약: VM에서 `frontend-dev`를 받고 → `docker build`(빌드 인자 `VITE_CLOSET_LOGIN_URL`, `VITE_KAKAO_JS_KEY`) → `docker run --network <백엔드 네트워크> -p 80:80`.
- nginx가 `/api/outfits`는 `RECOMMENDATION_UPSTREAM`, 그 밖의 `/api`는 `API_UPSTREAM`으로 보냅니다. 실시간 알림 `/api/notifications/stream`은 같은 `API_UPSTREAM`이지만 따로 블록을 두어 버퍼링을 끕니다(12/6). 이 블록을 지우면 알림이 늦거나 연결이 닫힐 때 한꺼번에 옵니다.
- 주소·키 값은 문서와 커밋에 적지 않습니다 (빌드 인자·VM의 파일에만).
- `frontend-dev`에 들어간 커밋은 다음 VM 배포에 그대로 실립니다. 잘못 들어간 커밋을 되돌렸으면 VM에 이미 배포됐는지 확인하고, 배포됐으면 다시 배포합니다.
- [확인 필요] 누가, 언제 VM에 다시 배포하는지 (수동).
