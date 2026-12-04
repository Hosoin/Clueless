# VM 구조

개발·운영 VM(`vm-1jo-clueless-server`) 한 대에 올라가 있는 서비스, 네트워크, 폴더 구성을 한곳에 정리한 문서입니다. 서비스별 설치·배포 절차는 각 배포 문서에 있고, 여기서는 전체 그림과 연결 관계만 다룹니다. 확정된 내용(1~10)과 제안·미결 사항(11)을 나눠 적습니다.

- 기준일: 2026-12-03. VM에서 `docker ps`, `docker network inspect`, Caddyfile, `crontab -l`, 폴더 목록을 직접 확인해 작성함
- 비밀값(`.env`, 인증서·키, 비밀번호 해시)의 내용은 적지 않고 위치만 적음
- 이미지 태그(커밋 해시)는 배포할 때마다 바뀌므로 현재 값은 `docker ps`로 확인

## 1. 서버

| 항목 | 값 |
| --- | --- |
| OS | Ubuntu 24.04.5 LTS |
| 크기 | 8 vCPU, 31GiB RAM (`Standard_D8as_v5`, 한국 중부) |
| 디스크 | 29GB (2026-12-03 기준 약 54% 사용) |
| 도메인 | `api-closet-service.p-e.kr` |
| 접속 계정 | `azureuser` (SSH 키 공유 방식) |
| 시스템 서비스 | Docker(`docker.service`, `containerd.service`). 그 밖의 앱은 모두 컨테이너로 실행 |

## 2. 구성도

```mermaid
graph LR
  U[사용자 브라우저] -->|443 HTTPS| CD[Caddy]
  U -->|80 HTTP| FE[clueless-frontend]
  CD -->|"/monitor/* (로그인)"| ND[clueless-netdata]
  CD -->|/api/outfits/*| RS[recommendation-service :8082]
  CD -->|"/api/* /oauth2/* /login/* /test"| CS[closet-service :8081]
  CD -->|그 외| FE
  CS -->|사설 IP :5432| PG[(PostgreSQL 16)]
  RS -.->|사설 IP :5432| PG
  RS -.->|사설 IP :8000| ML[clueless-ml]
  subgraph 모니터링
    ND --- SP[docker-socket-proxy]
    DU[disk-usage] --- SP
    AZ[azure-collector]
  end
```

- 실선은 Caddyfile·포트 설정으로 확인한 연결, 점선은 서비스 역할로 추정한 연결입니다.
- PostgreSQL과 ML은 다른 컨테이너와 Docker 네트워크를 공유하지 않고, **VM의 사설 IP(`172.16.0.4`)에 연 포트**로 접속합니다.

## 3. 포트

| 포트 | 열린 곳 | 받는 컨테이너 | 외부 공개 |
| --- | --- | --- | --- |
| 22 | 모든 주소 | (SSH) | 공개 |
| 443 | 모든 주소 | Caddy | 공개 |
| 80 | 모든 주소 | clueless-frontend | 공개 |
| 8081 | `127.0.0.1` | closet-service | VM 안에서만 |
| 5432 | `172.16.0.4` (사설 IP) | PostgreSQL | VM과 같은 가상 네트워크에서만 |
| 8000 | `172.16.0.4` (사설 IP) | ML | VM과 같은 가상 네트워크에서만 |
| 8082, 19999, 2375 | 포트 공개 없음 | recommendation, Netdata, 소켓 프록시 | Docker 네트워크 안에서만 |

`127.0.0.1:6010`, `6011`은 SSH 접속(MobaXterm 화면 전달)이 잠깐 여는 포트입니다. 외부 접근을 막는 최종 경계는 Azure 네트워크 보안 그룹(NSG)이므로, 포트를 새로 열 때는 NSG 규칙도 같이 확인합니다.

## 4. 컨테이너

| 컨테이너 | 이미지 | 실행 방식 (compose 프로젝트 · 위치) | 역할 |
| --- | --- | --- | --- |
| `clueless-closet-dev-caddy-1` | `caddy:2` | `clueless-closet-dev` · `~/clueless-backend/backend` | HTTPS, 경로별 라우팅, 접속 로그 |
| `clueless-closet-dev-closet-service-1` | `clueless-closet:<커밋>` | `clueless-closet-dev` · `~/clueless-backend/backend` | 백엔드 API (Spring Boot) |
| `clueless-closet-dev-recommendation-service-1` | `clueless-recommendation:<커밋>` | `clueless-closet-dev` · `~/clueless-backend/backend` | 코디 추천 API |
| `clueless-frontend` | `clueless-frontend:latest` | **compose 아님** (단독 `docker run`) | 프론트엔드 정적 파일 (nginx) |
| `clueless-ml-ml-1` | `clueless-ml:latest` | `clueless-ml` · `~/clueless-ml` | ML API (메모리 한도 3GiB) |
| `clueless-postgres-db-1` | `postgres:16` | `clueless-postgres` · `~/clueless-postgres` | 데이터베이스 |
| `clueless-netdata` | `netdata/netdata:v2.12.3` | `clueless-monitoring` · `~/clueless-monitoring` | 모니터링 수집, 대시보드 서빙 |
| `clueless-docker-socket-proxy` | `tecnativa/docker-socket-proxy:v0.5.0` | `clueless-monitoring` | Docker 읽기 전용 창구 |
| `clueless-disk-usage` | `docker:29.9.3-cli` | `clueless-monitoring` | Docker 정리 가능 용량 수집 |
| `clueless-azure-collector` | `python:3.12-slim` | `clueless-monitoring` | Azure 비용·VM 상태 수집 |

compose 프로젝트가 4개로 나뉘어 있어서, 배포·재시작은 프로젝트 폴더별로 따로 합니다. 백엔드 배포 스크립트(`deploy-closet.sh`, `deploy-recommendation.sh`)는 `--no-deps`로 해당 서비스만 다시 만들고 Caddy는 건드리지 않습니다.

## 5. Caddy 라우팅

`api-closet-service.p-e.kr` 하나에서 경로로 나눕니다. 위에서부터 먼저 맞는 규칙이 처리합니다.

| 순서 | 경로 | 전달 대상 | 비고 |
| --- | --- | --- | --- |
| 1 | `/monitor`, `/monitor/*` | `netdata:19999` | 로그인(basic auth) 필요. [VM_MONITORING.md](VM_MONITORING.md) |
| 2 | `/api/outfits/*` | `recommendation-service:8082` | `/api/*`보다 먼저 와야 함 |
| 3 | `/api/*`, `/oauth2/*`, `/login/oauth2/*`, `/login/success`, `/test` | `closet-service:8081` | |
| 4 | 그 외 | `clueless-frontend:80` | |

- 설정 파일: `~/clueless-backend/backend/Caddyfile.closet` (컨테이너의 `/etc/caddy/Caddyfile`로 읽기 전용 마운트)
- 인증서는 ACME로 발급하며 HTTP 챌린지는 쓰지 않습니다. 그래서 80번은 Caddy가 아니라 프론트엔드가 씁니다.
- 접속 로그: 컨테이너 안 `/data/closet-access.json`. 요청·응답 헤더와 본문은 일부러 기록하지 않습니다.
- 새 백엔드 경로를 추가하면 3번 규칙에도 넣어야 합니다. 빠지면 요청이 프론트엔드로 가서 HTML이 돌아옵니다.

## 6. Docker 네트워크

| 네트워크 | 붙어 있는 컨테이너 | 용도 |
| --- | --- | --- |
| `clueless-closet-dev_default` | Caddy, closet-service, recommendation-service, frontend | 웹 요청 라우팅 |
| `clueless` | Caddy, Netdata | Caddy → Netdata (`/monitor/`) |
| `clueless-monitoring_monitoring` | Netdata, 소켓 프록시, disk-usage | **내부 전용**(인터넷 연결 없음) |
| `clueless-monitoring_egress` | azure-collector | Azure API 접근 전용 |
| `clueless-ml_default` | ML | 다른 컨테이너와 공유하지 않음 |
| `clueless-postgres_default` | PostgreSQL | 다른 컨테이너와 공유하지 않음 |

## 7. 폴더 구조

VM 홈 폴더(`~` = `/home/azureuser`) 기준입니다.

```
~/
├─ clueless-backend/          백엔드 저장소 clone (main)
│  └─ backend/                compose 파일, Caddyfile.closet, 배포 스크립트, .env, certs/
├─ clueless-frontend/
│  ├─ Clueless/               저장소 clone (frontend-dev) — 프론트 이미지 빌드용
│  └─ kakao-js-key            카카오 지도 키
├─ clueless-ml/
│  ├─ Clueless/               저장소 clone (main) — ML 자동 배포가 사용
│  ├─ docker-compose.yml, .env
│  ├─ build.log, deploy.log   자동 배포 기록
│  └─ trend/                  유행 데이터(trend.json)와 실행 기록
├─ clueless-postgres/         DB compose, pg_hba.conf, postgres.env, pki/, tls/
├─ clueless-monitoring/       모니터링 compose, 대시보드, Azure 수집기
├─ bin/be-log                 백엔드 로그 보는 스크립트
├─ TERMINAL_WORKFLOW.md       터미널 작업 절차 메모
│
├─ closet-release-<커밋>.*    백엔드 배포용 빌드 폴더 (배포마다 생김)
├─ closet-validation.*        HTTPS compose 검증용 임시 폴더
├─ backup/, deployment-backups/, caddy-backups/,
│  recommendation-deploy-backups/, closet-deploy-backup.*   각종 백업
└─ Caddyfile.*, compose.*.bak.*, recommend-compose-before-*  홈에 흩어진 설정 백업
```

| 구분 | 위치 | 알아둘 점 |
| --- | --- | --- |
| 저장소 clone | `clueless-backend`, `clueless-frontend/Clueless`, `clueless-ml/Clueless` | 같은 저장소를 세 번 clone함. 브랜치가 서로 다름(main / frontend-dev / main) |
| 서버 전용 설정 | `backend/Caddyfile.closet`, `backend/compose.closet*.yaml` | 저장소 폴더 안에 있지만 **git이 추적하지 않음.** 변경 이력은 백업 폴더에만 남음 |
| 비밀값 | `backend/.env`, `backend/certs/`, `clueless-ml/.env`, `clueless-postgres/postgres.env`, `pki/`, `tls/`, `kakao-js-key` | 저장소나 채팅에 올리지 않음 |
| 정리 대상 | `closet-release-*`, 각종 백업 | 계속 쌓임. 보관 개수를 정해 정리 필요 |

## 8. 자동 실행 작업

| 언제 (서버 시각 UTC) | 한국 시각 | 내용 |
| --- | --- | --- |
| 5분마다 | 5분마다 | ML 자동 배포(`clueless-ml/Clueless/ml/deploy/auto_deploy.sh`). main의 `ml/` 변경이 CI를 통과하면 다시 빌드·재시작 |
| 매일 21:15 | 매일 06:15 | 유행 데이터 갱신(`python -m ml.trend`) |
| 10분마다 | 10분마다 | Docker 정리 가능 용량 수집 (`clueless-disk-usage` 컨테이너) |
| 5분 / 6시간마다 | 같음 | Azure VM 상태 / 비용 수집 (`clueless-azure-collector` 컨테이너) |

cron은 `azureuser` 계정에 있습니다(`crontab -l`). ML 자동 배포는 빌드할 때마다 새 이미지를 만들어서 디스크 사용량이 늘어나는 원인 중 하나입니다.

## 9. 서비스별 문서

| 내용 | 문서 |
| --- | --- |
| 백엔드 재배포 (팀원용) | [backend/docs/DEPLOYMENT.md](../backend/docs/DEPLOYMENT.md) |
| 백엔드 최초 설치, compose·Caddyfile 예시, 롤백 | [backend/docs/DEPLOYMENT_DETAILS.md](../backend/docs/DEPLOYMENT_DETAILS.md) |
| 추천 서비스 배포, Caddy 경로 추가 | [backend/docs/RECOMMENDATION_DEPLOYMENT.md](../backend/docs/RECOMMENDATION_DEPLOYMENT.md) |
| ML 배포, 자동 배포 | [ml/deploy/README.md](../ml/deploy/README.md) |
| 모니터링 대시보드, Azure 비용 수집 | [VM_MONITORING.md](VM_MONITORING.md) |

## 10. 알아둘 점

- **문서와 서버가 어긋난 부분:** `DEPLOYMENT_DETAILS.md`의 기본 이미지(`clueless-closet:20acac8`)와 "배포 스크립트 미커밋" 설명은 현재와 다릅니다. 지금 closet-service는 `2ace782`입니다.
- **서버 저장소에 커밋 안 된 수정:** `~/clueless-backend`에 수정 8건이 있습니다(`.gitignore`, `compose.recommendation.yaml`, `deploy-recommendation.sh` 등). 다음 `git pull` 때 충돌할 수 있으니 백엔드 팀과 정리가 필요합니다.
- **프론트 컨테이너는 compose로 관리되지 않습니다.** 다시 띄우는 명령이 문서에 없으면, 컨테이너를 지웠을 때 같은 설정으로 복구하기 어렵습니다.
- **파일 하나로 마운트한 설정**(Caddyfile 등)은 내용만 덮어써야 컨테이너에 반영됩니다. 자세한 내용은 [VM_MONITORING.md](VM_MONITORING.md) 10장.
- **같은 저장소를 세 번 clone**해서 각자 다른 브랜치를 보고 있습니다. 어느 폴더가 어느 서비스의 소스인지 위 표를 기준으로 확인합니다.

## 11. 쿠버네티스(AKS)로 옮길 경우 (제안, 미결)

> 쿠버네티스 사용은 아직 정해지지 않았습니다. 옮기게 되면 지금 구조가 무엇으로 바뀌는지 정리합니다. 모니터링 부분은 [VM_MONITORING.md](VM_MONITORING.md) 11장에 따로 있습니다.

| 지금 (VM 한 대) | 쿠버네티스에서 | 비고 |
| --- | --- | --- |
| compose 프로젝트 4개 | 서비스별 Deployment + Service, 네임스페이스로 구분 | 컨테이너 이름 대신 Service 이름으로 서로 찾음 |
| Caddy (HTTPS, 경로 라우팅) | Ingress 컨트롤러 + cert-manager | 5장의 경로 규칙을 Ingress 규칙으로 옮김. 순서 대신 경로 길이로 우선순위가 정해지므로 `/api/outfits/*`가 먼저 맞는지 확인 필요 |
| 사설 IP 포트(5432, 8000) | ClusterIP Service | VM 주소에 묶이지 않음 |
| PostgreSQL 컨테이너 | Azure Database for PostgreSQL(관리형) 권장, 또는 StatefulSet + 영구 볼륨 | DB를 클러스터 안에 두면 백업·업그레이드를 직접 맡아야 함 |
| `.env`, 인증서 파일 | Kubernetes Secret, 또는 Azure Key Vault + CSI 드라이버 | 파일을 서버에 직접 두지 않음 |
| `Caddyfile.closet`, compose 등 서버 전용 파일 | 저장소의 매니페스트(Helm 또는 Kustomize) | git이 추적하지 않는 설정이 없어짐 |
| ML 자동 배포 cron | CI/CD(GitHub Actions)에서 이미지를 레지스트리(ACR)에 올리고 배포 | VM에서 직접 빌드하지 않아 디스크 문제도 줄어듦 |
| 유행 데이터 cron | CronJob | |
| 배포 폴더·`rollback-` 태그 | 레지스트리의 이미지 태그 + Deployment 롤백(`kubectl rollout undo`) | 서버에 이미지를 쌓아 둘 필요가 없어짐 |
| 프론트 단독 컨테이너 | Deployment, 또는 Azure Static Web Apps | |
| SSH 키 공유 | `kubectl` 접근 권한(Azure 계정 + RBAC) | 사람마다 권한을 나눌 수 있음 |

옮기기 전에 지금 정리해 두면 좋은 것:
- 서버 전용 설정(Caddyfile, compose)을 저장소로 옮겨 버전 관리하기
- 프론트 컨테이너 실행 명령을 문서나 compose로 남기기
- 비밀값 목록과 출처를 정리하기 (값은 적지 않음)

## 12. 이 문서를 갱신할 때

VM 구조가 바뀌면(컨테이너·경로·포트·폴더 추가, 배포 방식 변경) 해당 장을 고치고 기준일을 바꿉니다. 아래 명령으로 다시 확인할 수 있습니다.

```bash
docker ps -a --format "table {{.Names}}\t{{.Image}}\t{{.Ports}}\t{{.Label \"com.docker.compose.project\"}}"
for n in $(docker network ls --format '{{.Name}}' | grep -vE '^(bridge|host|none)$'); do echo "$n: $(docker network inspect -f '{{range .Containers}}{{.Name}} {{end}}' $n)"; done
docker exec clueless-closet-dev-caddy-1 cat /etc/caddy/Caddyfile   # 해시가 보이면 문서에 옮기지 않음
ss -tln
crontab -l
ls ~
```
