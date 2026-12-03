# VM 모니터링

운영 VM(`vm-1jo-clueless-server`)의 상태를 외부에서 볼 수 있는 대시보드와, Docker 저장소·Azure 비용 정보를 모으는 구성을 정리한 문서입니다. 확정된 구성(1~10)과 제안·미결 사항(11)을 나눠 적습니다.

- 작성일: 2026-12-03 (구축 작업 기록 포함)
- 이 문서에는 서버 내부 구조(컨테이너 이름, 경로, 포트)가 들어 있습니다. 저장소가 공개이므로 커밋하기 전에 공개해도 되는 내용인지 확인하세요. 비밀번호, 해시, 키, 토큰, 구독 ID, IP 주소, 로그인 계정 이름은 적지 않습니다.

## 1. 한눈에 보기


| 항목            | 내용                                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| 대시보드 주소       | 서비스 도메인의 `/monitor/clueless.html` (로그인 필요. 계정은 운영 담당에게 받음) |
| Netdata 원본 화면 | 서비스 도메인의 `/monitor/` (같은 로그인) |
| 서버 작업 폴더      | `~/clueless-monitoring/`                                                                              |
| 모니터링 컨테이너     | `clueless-netdata`, `clueless-docker-socket-proxy`, `clueless-disk-usage`, `clueless-azure-collector` |
| 기존 서비스 영향     | 없음. 변경할 때마다 `/`, `/test`, `/api/auth/me`, `/api/outfits/` 응답이 그대로인지 확인함                               |


```mermaid
graph LR
  U[브라우저] -->|443 + 로그인| CD[Caddy /monitor/*]
  CD --> ND[clueless-netdata]
  ND -->|읽기 전용| SP[docker-socket-proxy]
  SP --> DS[(Docker)]
  DU[clueless-disk-usage] -->|읽기 전용| SP
  DU -->|docker-df.json| DATA[(dashboard/data)]
  AZ[clueless-azure-collector] -->|관리 ID| ARM[Azure API]
  AZ -->|azure.json| DATA
  ND -->|clueless.html, data 서빙| CD
```

## 2. 사전 점검 (2026-12-03)

- **읽기 전용 스냅샷 대시보드:** 서버를 건드리지 않고 `df`, `free`, `docker ps`, `docker stats` 결과로 한 장짜리 현황 페이지를 만듦(claude.ai 아티팩트, 비공개).
- **VM 전체 구조:** 컨테이너, 네트워크, 포트, 폴더, 자동 실행 작업은 [VM_ARCHITECTURE.md](VM_ARCHITECTURE.md)에 정리함.

## 3. 접근 방식 결정


| 검토한 방식                                     | 결정                                         |
| ------------------------------------------ | ------------------------------------------ |
| Netdata / Uptime Kuma / Prometheus+Grafana | **Netdata** (메모리·디스크·컨테이너별 사용량을 바로 볼 수 있음) |
| SSH 터널 / 공개 주소 + 로그인                       | **공개 주소 + Caddy basic auth**               |
| Caddyfile 수정 방식                            | **서버에서 직접 수정**                             |


- Caddy 설정(`~/clueless-backend/backend/Caddyfile.closet`)과 compose 파일은 저장소 폴더 안에 있지만 **git이 추적하지 않는 서버 전용 파일**임을 확인함.
- 백엔드 배포 스크립트는 `--no-deps`로 closet·recommendation만 다시 만들고 Caddy는 건드리지 않음.

## 4. Netdata

`~/clueless-monitoring/compose.yaml`

- **Netdata** `netdata/netdata:v2.12.3`: 외부 포트 없음, `clueless` 네트워크로 Caddy와 연결, 메모리 상한 1GB, 사용 통계 전송 끔, `/var/log`는 마운트하지 않음.
- **Docker 소켓 프록시** `tecnativa/docker-socket-proxy:v0.5.0`: Netdata에 소켓을 직접 주지 않음. 소켓에 `:ro`를 붙여도 API 호출은 막히지 않기 때문. 허용: 컨테이너 조회(`CONTAINERS`), 용량 조회(`SYSTEM`). 쓰기(POST)는 403.
- 확인: Caddy → Netdata 200, 컨테이너가 이름으로 보임, 컨테이너 중지 요청 403, 19999·2375 포트가 외부에 열려 있지 않음.

## 5. Caddy `/monitor/` 경로와 로그인

- `Caddyfile.closet`에 `/monitor/*` → `netdata:19999`, basic auth 블록을 다른 경로 규칙보다 앞에 둠. 비밀번호는 사용자가 정하고 `caddy hash-password`로 만든 해시만 넣음. 계정 이름과 비밀번호는 저장소에 적지 않음.
- 적용 절차: 백업 → 컨테이너 안에서 `caddy validate` → **파일 내용만 덮어쓰기(inode 유지)** → `caddy reload` → 기존 경로 응답 비교(다르면 자동 복원).
- 백업: `~/caddy-backups/monitor-20261203T064732Z/Caddyfile.closet`

## 6. 대시보드 (`/monitor/clueless.html`)

- Netdata API(`allmetrics` 필터 약 11KB, `data`, `alarms`, `info`)를 5초마다 읽어 그림. 파일은 Netdata 웹 폴더에 읽기 전용으로 마운트.
- 검증 중 고친 버그: CPU가 항상 100%로 나옴(`allmetrics`에 `idle`이 들어 있어서), 디스크 예약 공간 이름 불일치.
- **디자인 피드백 반영:** 디자이너 HTML(Tailwind CDN, Google Fonts, Material Symbols)을
  - Tailwind 3.4.17로 미리 변환한 CSS, 인라인 SVG 아이콘, 한글 시스템 글꼴로 바꿔 **외부 요청을 없앰**
  - 연결이 안 되면 **가짜 데이터로 "정상"을 보여 주던 미리보기 모드를 제거**함(장애를 숨기는 문제). 대신 "연결 안 됨"과 빨간 띠를 보여 주고 계속 재시도.
- **발표용 탭:** 개요 / 컨테이너 / Docker 저장소 / Azure 비용 / 리소스별 비용. ←/→, PageUp/PageDown, 숫자 1~5, 주소의 `#탭이름`으로 이동. 문제가 있으면 탭 옆에 숫자 표시.

## 7. Docker 저장소

- **수집:** `clueless-disk-usage`(`docker:29.9.3-cli`)가 10분마다 프록시를 거쳐 `docker system df`를 실행해 `dashboard/data/docker-df.json`에 저장. 프록시보다 먼저 요청해 실패하는 문제가 있어, 실패하면 30초 뒤 재시도하고 `depends_on`을 둠.
- **표시:** 정리 가능 용량(이미지·멈춘 컨테이너·빌드 캐시, 볼륨 제외)과 **명령 복사 버튼**. 정리는 대시보드에서 실행하지 않고 SSH로 직접 실행.
- 정리 순서. 복사 버튼은 1번과 3번만 복사하고, 2번은 사람이 1번 결과를 보고 이름을 골라 직접 칩니다.
  ```bash
  # 1. 멈춘 컨테이너 확인. STATUS의 "Exited (...) N hours ago"가 멈춘 지 얼마나 됐는지
  docker ps -a --filter status=exited --filter status=created --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}'
  # 2. 정리해도 되는 컨테이너만 지우기 (장애 조사 중인 컨테이너는 남김)
  docker rm <컨테이너 이름> [<컨테이너 이름> ...]
  # 3. 이미지·빌드 캐시 정리 (2번에서 컨테이너를 지워야 그 컨테이너가 붙잡던 이미지가 풀림)
  docker image prune -f
  docker builder prune -f
  ```
- `docker container prune --filter "until=…"`은 쓰지 않습니다. `until`은 컨테이너를 **만든 시각** 기준이라, 하루 넘게 돌다가 방금 멈춘 컨테이너도 바로 지워집니다. 그러면 장애를 조사할 때 필요한 컨테이너 상태·로그·쓰기 레이어가 사라집니다. ([Docker 문서: container prune 필터](https://docs.docker.com/reference/cli/docker/container/prune/#filtering---filter))
- `[VM 반영 필요]` 대시보드(`~/clueless-monitoring/dashboard/clueless.html`)의 복사 버튼은 아직 예전 명령(`docker container prune -f --filter "until=24h"` → image → builder)을 복사합니다. 위 1·3번으로 바꿔야 합니다.
- `docker image prune -f`만 실행했을 때 지워지는 게 없던 원인: 이름 없는 이미지 4개를 멈춘 컨테이너 4개가 붙잡고 있었음. 용량 대부분은 태그가 붙은 이전 버전 이미지와 빌드 캐시였음.
- **이전 버전 이미지 규칙(팀 결정):** 서비스별로 바로 이전 버전 1개만 남김. 배포 스크립트가 만든 `rollback-[[ORCA_RICH_MD:e4b644aba63a762c87894ec8bb0fa2df:inline-html:%3CID%3E]]` 태그도 함께 지워야 공간이 비워짐.

## 8. Azure 비용·리소스

- **인증:** VM 시스템 할당 관리 ID. 키나 비밀번호를 저장하지 않음.
- **역할(리소스 그룹 범위, 읽기 전용):** 읽기 권한자, Cost Management 읽기 권한자. 역할 할당은 관리자에게 요청해 받음.
- **수집기:** `~/clueless-monitoring/azure/collector.py`(파이썬 표준 라이브러리만 사용), `clueless-azure-collector`(`python:3.12-slim`, root가 아닌 사용자, 읽기 전용 파일시스템, 별도 `egress` 네트워크). VM 상태 5분, 비용 6시간마다 수집해 `dashboard/data/azure.json`에 저장. 결과 파일과 로그에 토큰·구독 ID·리소스 ID를 쓰지 않음.
- **표시:** 누적 비용(처음 비용이 생긴 날부터), 일별 비용 막대, 서비스별·리소스별 누적 비용(0원 리소스 포함, 삭제된 리소스 표시), VM 상태, **프로젝트 예산 100만 원** 대비 사용률과 예상 소진일(최근 7일 평균 기준). 예산 금액은 대시보드의 `PROJECT_BUDGET` 값.
- **적용 중 발견한 문제와 수정**
  1. 세 항목 모두 `error`: 리소스 그룹 이름의 한글을 API 주소에 그대로 넣어서 요청 전에 실패 → URL 인코딩.
  2. 비용 조회 `429`(요청 한도 초과): 1년 범위 조회 2개를 연달아 보냄 → 조회 사이 12초 간격, Azure가 알려 주는 시간만큼 기다린 뒤 1회 재시도, 두 번째부터는 첫 비용 날짜부터만 조회.
  3. 이전 형식 데이터가 남아 있으면 화면이 비던 문제 → 빈 값을 채워 그림.
- **처음 확인된 실제 값(12/3 기준):** 11/24부터 누적 약 ₩77,073(예산의 약 7.7%), 최근 7일 하루 평균 약 ₩8,760. Foundry Models가 이번 달 비용의 약 18%.

## 9. 서버 파일과 백업


| 위치                                                           | 내용                                     |
| ------------------------------------------------------------ | -------------------------------------- |
| `~/clueless-monitoring/compose.yaml`                         | 모니터링 컨테이너 4개                           |
| `~/clueless-monitoring/compose.yaml.bak.*`                   | 단계별 백업                                 |
| `~/clueless-monitoring/dashboard/clueless.html` (+ `.bak.*`) | 대시보드                                   |
| `~/clueless-monitoring/dashboard/data/`                      | `docker-df.json`, `azure.json` (수집 결과) |
| `~/clueless-monitoring/azure/collector.py` (+ `.bak.*`)      | Azure 수집기                              |
| `~/caddy-backups/monitor-20261203T064732Z/`                  | `/monitor` 추가 전 Caddyfile              |


되돌리기: 해당 `.bak.*`를 `cat 백업 > 원본`으로 덮어쓴 뒤 `docker compose up -d --remove-orphans`(compose) 또는 `caddy reload`(Caddyfile).

## 10. 운영할 때 알아둘 점

- 파일 하나로 마운트한 설정(Caddyfile, 대시보드, 수집기)은 **내용만 덮어써야** 컨테이너에 반영됨. 파일을 새로 만들어 교체하면 컨테이너는 예전 파일을 계속 봄.
- 관리 ID 토큰을 쓰는 작업(수집기 실행·재시작)은 Claude Code 권한 규칙에 막혀 사용자가 직접 실행함.
- 모니터링이 같은 VM에 있어서 **VM이 꺼지면 대시보드도 함께 멈춤.** VM 다운 감지는 Azure Monitor 알림이 맡아야 함.

## 11. 쿠버네티스(AKS)로 옮길 경우 (제안, 미결)

> 쿠버네티스 사용은 아직 정해지지 않았습니다. 옮기게 되면 지금 구성을 그대로 가져갈 수 없는 부분과 대신 쓸 방법을 정리합니다.

### 11-1. 구성 요소별 대응


| 지금 (VM + Docker Compose)                   | 쿠버네티스에서                                                                                                                                                   | 비고                                                                 |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Netdata 컨테이너 1개                            | Netdata Helm 차트(노드마다 DaemonSet + 부모 노드), 또는 kube-prometheus-stack(Prometheus + Grafana), 또는 Azure Monitor Container Insights + Managed Prometheus/Grafana | 노드가 여러 대가 되므로 노드마다 수집기가 있어야 함                                      |
| Docker 소켓 프록시                              | **필요 없음**                                                                                                                                                 | 쿠버네티스는 Docker가 아닌 containerd를 쓰고, 컨테이너 상태는 쿠버네티스 API와 kubelet에서 읽음 |
| 대시보드의 `EXPECTED` 컨테이너 목록                   | kube-state-metrics의 Deployment 원하는 개수 대비 실제 개수                                                                                                            | 컨테이너 이름이 바뀌어도 목록을 고칠 필요가 없어짐                                       |
| `clueless-disk-usage` (`docker system df`) | **필요 없음.** 노드 디스크 사용률과 PVC 사용량을 지표로 봄                                                                                                                     | 이미지 정리는 kubelet이 디스크 기준으로 자동으로 함                                   |
| 정리 명령 복사 버튼                                | 노드 이미지 정리 대신 사용하지 않는 리소스(완료된 Job, 오래된 ReplicaSet) 정리 안내로 바뀜                                                                                               |                                                                    |
| `clueless-azure-collector` (VM 관리 ID)      | CronJob 또는 Deployment + **Workload Identity**(사용자 할당 관리 ID 연결)                                                                                            | 역할은 지금처럼 읽기 전용, 리소스 그룹 범위                                          |
| Caddy `/monitor/` + basic auth             | Ingress(인증 설정 포함) 또는 내부 전용 + `kubectl port-forward`                                                                                                       | port-forward는 지금의 SSH 터널과 같은 방식                                    |
| 대시보드 HTML 파일 마운트                           | ConfigMap으로 마운트                                                                                                                                           | 아래 주의 사항 참고                                                        |
| `dashboard/data/*.json` 공유 폴더              | 수집기가 JSON을 HTTP로 내보내거나 Prometheus 지표로 바꿈                                                                                                                  | 여러 Pod가 같은 폴더를 쓰는 방식은 쿠버네티스에 맞지 않음                                 |


### 11-2. 비용 화면에 생기는 차이

- AKS는 노드용 리소스를 **별도의 리소스 그룹(`MC_…`)** 에 만듦. 지금 수집기는 리소스 그룹 하나만 조회하므로, 노드 VM·디스크 비용을 보려면 그 리소스 그룹도 조회 범위와 역할에 넣어야 함.
- 서비스(네임스페이스)별 비용을 보려면 AKS 비용 분석 기능이나 OpenCost가 필요함. Azure 비용 데이터는 리소스 단위라서 Pod·네임스페이스로 나눠 주지 않음.

### 11-3. 지금 구성에서 그대로 쓸 수 있는 것

- **대시보드 화면과 계산 로직:** 데이터 형식(`azure.json`, Netdata API)만 맞추면 그대로 쓸 수 있음. 데이터 출처가 Prometheus로 바뀌면 데이터를 읽는 부분만 바꾸면 됨.
- **Azure 수집기 코드:** 토큰을 받는 방식만 VM 관리 ID에서 Workload Identity로 바꾸면 됨(조회·해석 로직은 같음).
- **원칙:** 이미지 버전 고정, 읽기 전용 권한, 비밀값을 파일·로그에 남기지 않기, 외부 요청 없는 대시보드.

### 11-4. 옮길 때 주의할 점

- ConfigMap을 `subPath`로 파일 하나만 마운트하면 ConfigMap을 바꿔도 Pod에 반영되지 않음. 지금 VM에서 겪은 "파일 하나 마운트" 문제와 같은 종류라서, **폴더째 마운트**하거나 Pod를 다시 시작해야 함.
- 대시보드를 인터넷에 열 때는 Ingress 인증과 HTTPS 인증서(cert-manager 등)를 같이 설정해야 함. 지금은 Caddy가 둘 다 해 주고 있음.
- 모니터링을 같은 클러스터에 두면 클러스터 전체 장애 때 같이 멈춤. VM 때와 마찬가지로 클러스터 밖에서 감지하는 알림(Azure Monitor)이 필요함.

## 12. 남은 일

- [x] 수집기 재시작 후 Azure 비용 탭 "수집됨", 리소스별 비용 탭이 채워지는지 확인
- [ ] 탭을 바꿀 때 주소의 `#이름`이 따라 바뀌는지 서버에서 확인 (로컬 시험 환경에서는 확인 못 함)
- [ ] Azure Monitor 알림 규칙 설정 (VM 중지·CPU 등, VM 밖에서 감지)
- [ ] 이전 버전 이미지 정리 (서비스별 이전 버전 1개만 남기기), 필요하면 배포 스크립트에 정리 단계 추가(백엔드 팀과 상의)
- [x] VM 구조 문서 다시 작성 (모니터링 구성 포함) → [VM_ARCHITECTURE.md](VM_ARCHITECTURE.md)
- [ ] 대시보드 빌드 도구와 수집기 원본을 임시 폴더에서 저장소나 VM으로 옮기기
- [ ] 서버 저장소(`~/clueless-backend`)의 커밋 안 된 수정(`.gitignore`, `compose.recommendation.yaml`, `deploy-recommendation.sh`)을 백엔드 팀에 공유
- [x] Foundry Models 비용이 어느 리소스에서 나가는지 리소스별 비용 탭으로 확인
- [ ] 쿠버네티스 사용 여부 결정. 사용하면 11장을 기준으로 모니터링 이전 계획 작성