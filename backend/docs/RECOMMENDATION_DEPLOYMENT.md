# 개발 VM 추천 서비스 배포

이 절차는 `recommendation-service`만 빌드·교체한다. 기존 `closet-service`, Caddy, DB, ML 컨테이너를 재생성하지 않으며 스크립트에서 `git pull`도 하지 않는다. 옷장 서비스 배포는 기존 [백엔드 배포 quickstart](DEPLOYMENT.md)를 계속 사용한다.

모든 명령은 VM의 `~/clueless-backend/backend`에서 실행한다. 추천 배포에는 `compose.recommendation.yaml`, `.env`, `certs/ca.crt`와 기존 Compose 네트워크 `clueless-closet-dev_default`가 필요하다. `compose.closet.yaml`과 `compose.closet-https.yaml`은 이 배포 스크립트에서 사용하지 않는다. 옷장 및 Caddy 서비스가 이미 연결된 네트워크에 추천 컨테이너만 추가한다.

## 런타임 설정

추천 서비스는 `backend/recommendation-service/src/main/resources/application.yml`의 설정에 따라 DB TLS 연결에 다음 값을 사용한다.

- `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`
- `ML_API_URL`, `ML_API_KEY`, `SPRING_PROFILES_ACTIVE` (옷장 서비스와 같은 값)
- `DB_CA_CERT`는 컨테이너 안의 `/run/certs/db-ca.crt`로 설정된다. Compose는 `./certs/ca.crt`를 읽기 전용으로 마운트한다.
- `CLOSET_API_BASE_URL`은 추천 컨테이너에서 접근 가능한 주소여야 한다. 기본값은 같은 Compose 네트워크의 `http://closet-service:8081`이며, `localhost`를 쓰면 추천 컨테이너 자신을 가리키므로 사용하지 않는다.

Compose는 `backend/.env`의 DB 변수로 보간한다. `.env`의 비밀번호와 인증서는 Git에 추가하거나 이미지에 복사하지 않는다. CA 경로는 컨테이너 내부 경로를 사용하고, `certs/ca.crt` 파일이 존재해야 한다.

추천 API(#103)는 `CLOSET_API_BASE_URL`의 `POST /api/internal/session/verify`로 로그인 세션을 확인하고 `/api/weather`로 날씨를 받는다. 이 경로는 #103의 closet-service 변경에 들어 있으므로 **closet-service도 #103이 포함된 이미지로 배포**해야 한다.

추천 API(#103)는 ML `POST /v1/outfits/recommend`를 부르므로 `ML_API_URL`, `ML_API_KEY`가 필요하다. 옷장 서비스와 같은 ML 서버·같은 서버 간 키이므로 `backend/.env`의 값을 그대로 보간한다. ML은 VM 내부 HTTP(`http://172.16.0.4:8000`)라 `SPRING_PROFILES_ACTIVE=dev`이고 주소가 정확히 이 값일 때만 허용된다. 없거나 다르면 추천 요청이 `503 ML_UNAVAILABLE`로 끝난다.

## 이미지 교체 전 DB 확인

새 추천 이미지는 `public.outfit_recs.history_details`를 사용한다. **011 이전 DB에 이미지를 먼저 올리면 `GET /api/outfits/today`뿐 아니라 기존 `POST /api/outfits/recommend`도 해당 컬럼 부재로 503을 반환할 수 있다.** 최초 기동과 재배포 모두 이미지 교체 전에 실제 대상 DB에서 다음을 확인한다.

- `010_outfit_recs_mockups.sql` 적용이 완료되어 있는지 확인한다.
- `public.outfit_recs.history_details`가 `jsonb` 타입의 nullable 컬럼으로 존재하는지 확인한다. 다른 DB나 로컬 스키마 확인으로 대체하지 않는다.
- 컬럼이 없으면 DB 변경 승인을 받은 뒤 `backend/db/closet/migrations/011_outfit_recs_history_details.sql`을 **010 이후 수동으로 1회만** 적용하고 타입·nullable 여부를 다시 확인한다. 배포 스크립트는 마이그레이션을 자동 적용하지 않는다.
- fresh schema에는 해당 컬럼이 이미 포함되므로 011을 중복 적용하지 않는다. 기존 DB도 컬럼이 이미 존재하면 011을 재실행하지 않는다.

## 최초 빌드와 기동

먼저 소스 상태를 직접 확인한다. 빌드 스크립트는 현재 checkout을 빌드하며 자동으로 `git pull`하지 않는다. Git short SHA에 작업 트리 변경 여부를 반영해 태그를 붙인다. 미커밋 변경은 `-dirty` 태그로 표시된다.

```sh
cd ~/clueless-backend
git status --short --branch
cd backend

./build-recommendation-image.sh
```

빌드 스크립트가 출력한 이미지 태그를 `deploy-recommendation.sh`에 지정한다. 배포는 로컬 이미지만 사용하며 추천 서비스만 생성한다.

```sh
./deploy-recommendation.sh clueless-recommendation:<빌드된-SHA>
```

Compose는 포트 `8082`를 컨테이너 내부에서만 사용하며 호스트 포트에 게시하지 않는다. 따라서 외부에서 `VM-IP:8082`로 직접 접근할 수 없다.

## Caddy에 추천 경로 추가 (최초 1회)

추천 서비스를 먼저 배포하고 내부 `/test` 확인에 성공한 뒤, `Caddyfile.closet`에 라우트를 추가한다. 이 파일은 저장소에 포함되지 않은 VM 전용 설정이므로 전체 파일을 문서 예제로 덮어쓰지 않는다. 기존 사이트 블록 안에서 `/api/*`를 처리하는 일반 옷장 matcher보다 먼저 아래 전용 경로를 넣는다.

```caddyfile
@recommendation path /api/outfits/*
handle @recommendation {
    reverse_proxy recommendation-service:8082
}
```

기존 `/api/*`, 로그인 경로, `/test`, 프론트엔드 fallback 및 로그 설정은 그대로 보존한다. 추천 서비스와 Caddy는 같은 `clueless-closet-dev` Compose 기본 네트워크를 사용해야 한다. 편집 후 구문을 검사하고 Caddy만 reload한다.

```sh
docker exec clueless-closet-dev-caddy-1 \
  caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
docker exec clueless-closet-dev-caddy-1 \
  caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
```

Caddy reload는 컨테이너 재생성이 아니다. 추천 이미지의 일반 재배포·롤백 스크립트는 Caddy를 reload하거나 재생성하지 않는다.

## `/test` 확인

검증은 **Compose 네트워크 안에서 서비스 DNS 이름으로** 수행한다. 아래 일회성 curl 컨테이너는 추천 서비스나 기존 서비스를 재시작하지 않는다. curl 이미지가 로컬에 없으면 Docker가 내려받을 수 있어야 한다.

```sh
docker run --rm --network clueless-closet-dev_default \
  curlimages/curl:8.12.1 \
  -fsS -w '\nHTTP %{http_code}\n' \
  http://recommendation-service:8082/test
```

응답 본문이 정확히 `recommendation-service 테스트 요청`이고 HTTP 상태가 `200`이어야 기동 확인 완료다. 이 확인은 서비스 기동과 `/test` 응답만 검증한다. 추천·선택 API, 추천 횟수, 인증, DB 읽기/쓰기, ML 연동의 종단 간 검증은 포함하지 않는다. 공개 도메인의 `/test`는 기존 옷장 서비스를 가리킬 수 있으므로 추천 서비스의 성공 판정에 사용하지 않는다.

## 배포 후 추천 API 확인

`/test` 성공만으로 배포 검증을 완료하지 않는다. 인증된 세션으로 `GET /api/outfits/today`를 호출해 정상 응답과 DB 조회를 확인한다. 이 GET 요청에는 CSRF 토큰이 필요하지 않다.

기존 생성 경로도 확인하려면 **승인된 테스트 계정**으로 `POST /api/outfits/recommend`를 호출한다. 이 요청에는 유효한 로그인 세션과 CSRF 토큰이 필요하며, ML 호출·DB 쓰기 및 추천 할당량 소모가 발생할 수 있으므로 승인 없이 실행하지 않는다. 승인되지 않아 POST 검증을 생략했다면 기존 추천 생성 경로가 미검증임을 배포 결과에 명시한다.

## 지정 이미지 재배포와 로그

이미지 빌드는 생략하고 로컬에 있는 태그를 그대로 지정한다. 스크립트는 실행 중인 추천 컨테이너의 이미지 ID를 `clueless-recommendation:rollback-<이미지ID>`로 보존한 뒤 해당 서비스만 교체한다.

```sh
./deploy-recommendation.sh clueless-recommendation:<이미지-태그>
docker compose -p clueless-closet-dev \
  -f compose.recommendation.yaml \
  -f compose.recommendation-image.yaml \
  logs --tail=100 -f recommendation-service
```

`compose.recommendation-image.yaml`은 배포 스크립트가 생성하는 로컬 파일이며 Git에서 제외된다. Compose 구성을 수동으로 확인하거나 로그를 볼 때는 이미지 override를 마지막 `-f`로 포함해 기본 Compose의 placeholder 이미지로 덮이지 않도록 한다. 전체 Compose 설정이나 컨테이너 환경변수를 출력하지 않는다.

## 롤백

배포 스크립트가 출력한 실제 rollback 태그를 그대로 사용한다. 다시 빌드하지 않는다.

```sh
./deploy-recommendation.sh clueless-recommendation:rollback-<이미지ID>
```

롤백 후 위의 Compose 내부 `/test` 검증을 다시 실행한다. 실행 중인 컨테이너가 없어 rollback 태그를 보존하지 못한 최초 기동이라면 자동 rollback 이미지가 없을 수 있다. 롤백은 추천 이미지에만 적용되며 DB 데이터·설정이나 Caddy 설정을 되돌리지는 않는다.
