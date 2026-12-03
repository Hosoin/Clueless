#!/bin/bash
# ML 자동 배포 (VM에서 cron으로 5분마다): main에 ml/ 변경이 머지되고 GitHub CI(ml-tests)가 통과하면 다시 빌드·재시작한다.
# GitHub이 VM에 들어오지 않고 VM이 가져가는 방식이라 SSH 포트·Azure 자격 증명·GitHub 비밀값이 필요 없다 (저장소가 공개라 CI 결과도 토큰 없이 읽음).
# 새 컨테이너가 3분 안에 준비되지 않으면 바로 전 이미지로 되돌린다. 기록: ~/clueless-ml/deploy.log
# 설치 (azureuser crontab, 한 번만):
#   */5 * * * * /home/azureuser/clueless-ml/Clueless/ml/deploy/auto_deploy.sh >> /home/azureuser/clueless-ml/deploy.log 2>&1
set -uo pipefail
# git이 이 파일을 바꿔도 실행 중인 스크립트가 꼬이지 않게 복사본으로 다시 실행
if [ -z "${AUTO_DEPLOY_COPY:-}" ]; then
  copy=$(mktemp /tmp/ml_auto_deploy.XXXXXX); cp "$0" "$copy"; AUTO_DEPLOY_COPY="$copy" exec flock -n /tmp/ml_auto_deploy.lock bash "$copy"
fi
trap 'rm -f "$AUTO_DEPLOY_COPY"' EXIT
DIR=/home/azureuser/clueless-ml
REPO=Hosoin/Clueless
READY_URL=http://172.16.0.4:8000/ready
cd "$DIR" || exit 1
log() { echo "$(date '+%F %T') $*"; }
G() { git -C Clueless "$@"; }

G fetch -q origin main || { log "fetch 실패"; exit 0; }
new=$(G rev-parse origin/main); cur=$(G rev-parse HEAD)
[ "$new" = "$cur" ] && exit 0
[ "$(cat .auto_deploy_skip 2>/dev/null)" = "$new" ] && exit 0  # CI 실패·배포 실패한 커밋은 다시 시도하지 않음 (다음 머지를 기다림)
if G diff --quiet "$cur" "$new" -- ml; then  # ml/ 변경이 없으면 코드만 맞추고 재시작하지 않음
  G reset -q --hard "$new"; exit 0
fi
# CI(ml-tests의 test 작업) 결과: 진행 중이면 다음 차례에, 실패면 배포하지 않음
ci=$(curl -fsS -m 20 "https://api.github.com/repos/$REPO/commits/$new/check-runs" | python3 -c '
import json, sys
runs = [r for r in json.load(sys.stdin).get("check_runs", []) if r["name"] == "test" and r["app"]["slug"] == "github-actions"]
print("none" if not runs else "pending" if any(r["status"] != "completed" for r in runs) else "success" if all(r["conclusion"] == "success" for r in runs) else "failure")') || exit 0
case "$ci" in
  success) ;;
  pending|none) exit 0 ;;
  *) log "${new:0:7} CI 실패 → 배포 안 함"; echo "$new" > .auto_deploy_skip; exit 0 ;;
esac

log "${cur:0:7} → ${new:0:7} 배포 시작: $(G log --oneline -1 "$new" | cut -c9-80)"
docker image tag clueless-ml:latest clueless-ml:previous 2>/dev/null
G reset -q --hard "$new"
if docker compose build -q ml >> build.log 2>&1 && docker compose up -d ml >/dev/null 2>&1; then
  for _ in $(seq 1 36); do
    [ "$(curl -s -o /dev/null -w '%{http_code}' "$READY_URL")" = 200 ] && { log "${new:0:7} 배포 완료 (ready 200)"; docker image prune -f >/dev/null; docker builder prune -f >/dev/null; exit 0; }  # 안 쓰는 빌드 캐시도 지운다 (디스크 29GB, 의존성이 바뀐 빌드 한 번에 약 5GB씩 늘었다)
    sleep 5
  done
fi
log "${new:0:7} 배포 실패 → 이전 이미지로 되돌림"
G reset -q --hard "$cur"
docker image tag clueless-ml:previous clueless-ml:latest && docker compose up -d --no-build ml >/dev/null 2>&1
echo "$new" > .auto_deploy_skip
