# Backend

Java 21 JDK와 Gradle Wrapper를 사용하는 두 개의 Spring Boot 하위 프로젝트입니다. 아래 명령은 모두 `backend/` 디렉터리에서 실행합니다. Gradle을 별도로 설치할 필요는 없습니다.

**팀원용 문서:** [백엔드 로컬 실행 가이드](docs/LOCAL_SETUP.md) · [로그인·내 정보·로그아웃 API 명세](docs/AUTH_API.md)

개발 VM의 추천 서비스 최초 배포·단독 재배포·롤백은 [추천 서비스 배포 가이드](docs/RECOMMENDATION_DEPLOYMENT.md)를 참고하세요. 기존 옷장 서비스 배포 절차와는 별도로 동작합니다.

## 서비스와 책임

| 하위 프로젝트 | 책임 범위 | 로컬 포트 |
| --- | --- | --- |
| `closet-service` | Google 로그인 및 옷장·의류 서비스 로직 | `8081` |
| `recommendation-service` | 추천 관련 API와 서비스 로직 | `8082` |

옷장 서비스는 Google 로그인과 의류 분석·미리보기·최종 저장·부분 편집·목록/상세 조회·삭제 API를 제공합니다. 두 서비스는 서로 독립적으로 실행하며, 각각의 기본 애플리케이션 설정에 PostgreSQL 연결 정보가 있습니다.

## 로컬 준비와 빌드

Java 21 **JDK**를 설치하고 `JAVA_HOME`과 `PATH`가 해당 JDK를 가리키도록 설정합니다.

```sh
java -version
./gradlew :closet-service:build :recommendation-service:build
```

최초 빌드에는 Gradle 배포본과 의존성을 다운로드할 인터넷 연결이 필요합니다.

Windows에서는 `./gradlew` 대신 `gradlew.bat`을 사용합니다.

```bat
gradlew.bat :closet-service:build :recommendation-service:build
```

## 개발 PostgreSQL 설정

`backend/.env`가 없다면 `.env.example`을 복사하고, 이미 있다면 기존 파일을 사용합니다. 템플릿에는 개발 DB의 `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`와 기본 CA 경로가 채워져 있습니다. `closet-service`와 `recommendation-service`의 `bootRun`과 `livePostgresTest`는 `backend/`를 작업 디렉터리로 사용하며 이 파일 한 개를 읽습니다. 실행 JAR과 일반 `build`·`test`는 이를 자동으로 읽지 않습니다. 일반 `build`·`test`에는 원격 DB와 자격증명이 필요 없습니다.

- `DB_PASSWORD`: 발급받은 개발 DB 비밀번호를 입력합니다. 템플릿의 빈 값으로는 원격 연결을 확인할 수 없습니다.
- `DB_CA_CERT`: 저장소에 포함된 개발 DB의 공개 CA 인증서(`backend/certs/ca.crt`)를 사용하므로 별도 복사 없이 템플릿의 `DB_CA_CERT=certs/ca.crt`를 그대로 사용하면 됩니다. 다른 경로를 사용한다면 `backend/` 기준 상대 경로 또는 절대 경로를 지정하세요.

`.env`는 셸 스크립트가 아닌 Spring의 `.properties` 형식입니다. `KEY=value`로 작성하고 `export`나 값을 감싸는 따옴표를 사용하지 마세요. `.env`와 `backend/certs/ca.crt` 이외의 `backend/certs/` 항목은 Git에서 제외됩니다. 실제 비밀번호나 개인 키는 커밋하거나 공유하지 마세요.

파일 없이도 기존 OS 환경변수와 외부 Spring 설정을 사용할 수 있습니다. OS 환경변수는 `.env`보다 우선합니다. `SPRING_CONFIG_IMPORT`, `SPRING_CONFIG_LOCATION`, `SPRING_CONFIG_ADDITIONAL_LOCATION` 중 하나를 지정하면 `.env`를 자동으로 읽지 않습니다.

| OS 환경변수 | 값 |
| --- | --- |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` | `.env`의 접속 주소, 포트, DB 이름, 계정을 각각 덮어쓸 때 사용 |
| `SPRING_DATASOURCE_URL` | JDBC URL 전체를 지정할 때 사용 (`verify-full`에서는 서버 인증서와 일치하는 호스트명 또는 IP 사용) |
| `SPRING_DATASOURCE_USERNAME` | `DB_USER` 대신 계정을 직접 지정할 때 사용 |
| `SPRING_DATASOURCE_PASSWORD` / `DB_PASSWORD` | 계정 비밀번호 |
| `DB_CA_CERT` | CA 인증서(PEM) 경로 (`dev-no-ca`에서는 불필요) |

`bootRun`과 `livePostgresTest`에서는 OS 환경변수로 지정한 상대 경로도 `backend/` 기준입니다. `java -jar`로 직접 실행하면 상대 경로는 실행 프로세스의 작업 디렉터리 기준입니다. 배포에서는 마운트된 인증서의 절대 경로(예: `/etc/ssl/clueless/ca.crt`)를 사용하세요.

기본 연결은 `verify-full`로 CA 체인과 호스트 이름을 검증합니다. `prod` 또는 `production` 프로필에서도 이 기본값을 유지합니다. 두 모드 모두 클라이언트 인증서·개인 키를 사용하지 않으며 `spring.sql.init.mode=never`로 SQL 스크립트 자동 실행을 끕니다.

CA 파일 없이 연결만 확인하려면 **격리된 개발 환경에서만** `SPRING_PROFILES_ACTIVE=dev-no-ca`를 실행 환경에 설정하세요. `sslmode=require`는 TLS를 강제하지만 서버 인증서와 호스트 이름을 검증하지 않아 중간자 공격을 막지 못합니다. 운영/공용 네트워크에서는 사용하지 말고 검증 후 프로필을 해제하세요.

## 로컬 시작

위 개발 DB 설정을 준비한 뒤 `backend/`에서 실행합니다. 두 서비스를 함께 사용하려면 **별도 터미널**에서 각각 실행합니다.

터미널 1 — 옷장 서비스:

```sh
./gradlew :closet-service:bootRun
```

터미널 2 — 추천 서비스:

```sh
./gradlew :recommendation-service:bootRun
```

Windows에서는 각각 다음 명령을 사용합니다.

```bat
gradlew.bat :closet-service:bootRun
```

```bat
gradlew.bat :recommendation-service:bootRun
```

시작 로그에서 오류 없이 기동되었는지, 포트가 각각 `8081`과 `8082`인지 확인한 뒤, 별도 터미널에서 테스트 API를 호출합니다.

```sh
curl -i http://localhost:8081/test
curl -i http://localhost:8082/test
```

두 요청 모두 HTTP `200`과 plain text 응답(`Content-Type: text/plain`, 문자셋 포함 가능)을 반환해야 합니다.

| 요청 | 응답 본문 |
| --- | --- |
| `GET http://localhost:8081/test` | `closet-service 테스트 요청` |
| `GET http://localhost:8082/test` | `recommendation-service 테스트 요청` |

`/test`는 인증 없이 사용할 수 있는 기동 확인용 API입니다. 옷장 서비스의 루트 경로(`/`)는 미인증 시 `401`을 반환할 수 있으므로 기동 확인에는 `/test`를 사용하세요.

## API 문서 (Swagger)

`SWAGGER_ENABLED=true`일 때만 열립니다 (기본 꺼짐, 운영에서는 켜지 않음).

| 서비스 | 화면 | OpenAPI JSON |
| --- | --- | --- |
| 옷장 (8081) | `/swagger/closet/ui.html` | `/swagger/closet/api-docs` |
| 코디 추천 (8082) | `/swagger/outfits/ui.html` | `/swagger/outfits/api-docs` |

- 로컬: `SWAGGER_ENABLED=true ./gradlew :closet-service:bootRun` → `http://localhost:8081/swagger/closet/ui.html`
- 같은 주소에서 Google 로그인 뒤 열면 세션 쿠키가 같이 갑니다. 값을 바꾸는 요청은 `GET /api/auth/me` 응답 헤더 `X-CSRF-TOKEN`을 **Authorize → csrf**에 넣습니다.
- 컨트롤러가 요청 본문을 직접 읽어 springdoc이 형식을 모르므로, 요청·응답 예시와 오류 코드는 각 서비스의 `config/OpenApiDocs.java`에 적습니다. **API를 추가·변경하면 여기도 같이 고칩니다** (`SwaggerDocsTests`가 경로 불일치를 잡음).
- VM(Caddy)에서 보려면 사이트 블록에 두 경로를 추가합니다 (추천 경로와 같은 방식):
  ```caddyfile
  handle /swagger/closet/* {
      reverse_proxy closet-service:8081
  }
  handle /swagger/outfits/* {
      reverse_proxy recommendation-service:8082
  }
  ```
  편집 뒤 `caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile`로 확인하고 Caddy만 reload합니다.
- 컨테이너에 값이 전달돼야 켜집니다. 추천 서비스는 `compose.recommendation.yaml`이 `SWAGGER_ENABLED`를 넘깁니다(기본 false). 옷장 서비스도 VM의 옷장 compose `environment`(또는 `env_file`)에 `SWAGGER_ENABLED`가 있어야 합니다.

## 옷장 서비스 Google 로그인

`GOOGLE_CLIENT_ID`와 `GOOGLE_CLIENT_SECRET`을 모두 설정한 뒤 `/oauth2/authorization/google`로 시작합니다. 로컬 콜백 주소는 `http://localhost:8081/login/oauth2/code/google`입니다. 요청 범위는 `openid profile email`입니다.

검증된 Google ID 토큰의 `sub`로 사용자를 식별합니다. 별도의 UserInfo 요청 없이 토큰의 `name`을 `public.user_info.user_name`에, `email_verified`가 불리언 `true`인 경우에만 `email`을 저장합니다. 이름이나 검증된 이메일이 없어도 로그인할 수 있습니다. 신규 사용자에게만 개인정보를 사용하지 않은 표시용 랜덤 닉네임(한글 조합과 숫자, 최대 12자)을 부여합니다. 닉네임은 고유 식별자가 아니므로 중복될 수 있습니다. 재로그인 시에는 비어 있는 이름과 이메일만 채울 수 있으며, 닉네임이 `NULL`인 기존 행도 그대로 둡니다.

로그인 성공 시 백엔드는 `FRONTEND_LOGIN_SUCCESS_URL`에 지정한 FE 주소로 `302` 리디렉션합니다. 미설정 시 `http://localhost:5173/home`을 사용하고, 운영 설정 예시는 `FRONTEND_LOGIN_SUCCESS_URL=https://dev.example.com/`입니다. 이 값은 Google 콘솔에 등록하는 백엔드 콜백(로컬: `http://localhost:8081/login/oauth2/code/google`)이나 CORS 설정을 바꾸지 않습니다. FE는 아래 API를 같은 오리진(또는 같은 오리진의 프록시)으로 세션 쿠키와 함께 호출하는 것을 권장합니다. 로컬 CORS 범위는 의류 최종 저장 및 부분 편집 절을 참고하세요.

| 요청 | 결과 |
| --- | --- |
| `GET /api/auth/me` | 본인 세션의 사용자 정보로 `200` 및 `{"id":"5000000000","userName":null,"nickName":null,"email":null}` 형태의 JSON을 반환합니다. `id`는 문자열, `userName`·`nickName`·`email`은 각각 문자열 또는 JSON `null`입니다. 세션이 없거나 사용자 행이 없으면 `401`. 응답은 `Cache-Control: no-store`와 `X-CSRF-TOKEN` 헤더를 포함합니다. |
| `POST /api/auth/logout` | 같은 세션 쿠키와 `/api/auth/me`의 `X-CSRF-TOKEN` 응답 헤더 값을 `X-CSRF-TOKEN` 요청 헤더에 그대로 보냅니다. 성공하면 클루리스 세션을 폐기하고 `204`를 반환하며 이후 `/api/auth/me`는 `401`입니다. 토큰이 없거나 틀리면 `403`이고 로그아웃되지 않습니다. `GET` 요청은 로그아웃하지 않으며 Google 세션은 유지됩니다. |

기존 응답의 `nickname` 키는 `nickName`으로 교체되었습니다. FE는 `nickname` 대신 `nickName`을 읽어야 합니다.

## 의류 API 설정 및 스키마

- [의류 전용 빈 설정 템플릿](closet-service/.env.example)의 항목을 환경변수 또는 `bootRun`이 읽는 Git 제외 `backend/.env`에 설정합니다. 배포 JAR은 `.env`를 자동으로 읽지 않습니다. `ML_API_URL`은 `/v1/garments/analyze`를 제외한 기본 주소이며 기본적으로 HTTPS와 루프백 HTTP만 허용합니다. `ML_API_KEY`는 서버 간 인증 키입니다. Blob 연결 문자열·키·서명 URL은 로그, 이슈, 커밋에 남기지 마세요.
- **격리된 개발 환경에서만** 옷장 서비스의 실행 환경에 `SPRING_PROFILES_ACTIVE=dev`, `ML_API_URL=http://172.16.0.4:8000`(경로·끝 슬래시 없이 정확히 이 주소), `ML_API_KEY`를 설정하면 지정된 ML 개발 서버에 HTTP로 요청합니다. `dev`가 유일한 활성 프로필이어야 하며 프로필 미설정, 운영 또는 다른 프로필과 함께 활성화한 경우 이 예외는 적용되지 않습니다. 이 HTTP 연결은 이미지와 API 키를 암호화하지 않습니다. 운영에서는 HTTPS를 사용하세요.
- `AZURE_STORAGE_CONNECTION_STRING`은 Blob 조회와 분석 미리보기용 SAS 발급에 사용합니다. SAS 발급에는 계정 키 인증이 필요합니다. `BLOB_DRAFTS_CONTAINER`는 ML이 쓰는 `closet-drafts` 컨테이너와 일치해야 하고, `BLOB_CONTAINER_NAME`은 기존 등록 의류 이미지의 컨테이너 설정입니다. 분석과 ML 크롭 프리뷰에는 후자 설정이 필요하지 않습니다.
- fresh DB에는 최신 [`db/closet/schema.sql`](db/closet/schema.sql)만 적용합니다. 기존 DB는 [`010`까지의 마이그레이션](db/closet/migrations) 적용을 확인한 뒤 로컬 DB에 [`011_outfit_recs_history_details.sql`](db/closet/migrations/011_outfit_recs_history_details.sql)을 수동으로 한 번 적용합니다. 이미 적용한 migration을 재실행하거나 fresh schema에 migration을 중복 적용하지 않습니다. 기존 등록 행은 `CONFIRMED`/`Y`로 보존되고, `002`부터 모든 신규 INSERT는 `status`를 명시해야 합니다. Spring은 SQL을 자동 적용하지 않습니다.
- 코디 요청 API 실행 전에는 기존 DB의 012 적용 상태를 확인한 뒤 [`013_community_outfit_requests.sql`](db/closet/migrations/013_community_outfit_requests.sql)을 수동으로 한 번 적용합니다. 013은 커뮤니티·코디 요청 테이블과 제약을 준비하고 기존 커뮤니티 데이터를 유지합니다. fresh DB는 최신 `schema.sql`만 사용하며 migration을 중복 적용하지 않습니다. Spring이 자동 적용하지 않으므로 서비스 배포 전에 대상 DB에서 반영 여부를 확인합니다.
- **배포 전 확인:** 비재촬영 응답에는 ML이 업로드한 `crop_blob` 키가 필요합니다(`closet-drafts/<UUID>.webp`). 현재 `main`의 base64 PNG만 반환하는 ML로는 비재촬영 분석이 `502`로 끝납니다. confirm은 ML 임시 크롭(`closet-drafts`, 1일 뒤 삭제)을 `BLOB_CONTAINER_NAME`의 `items/{user}/{item}.webp`로 복사하고 `image_blob`을 그 경로로 바꿉니다. 복사에 실패하면 `503`이고 확정도 되돌립니다(임시 크롭이 이미 지워졌으면 사진 없이 확정). 그래서 confirm에는 `BLOB_CONTAINER_NAME`이 필요합니다.

## AI 정리 사진 (확정 뒤 비동기)

- confirm은 사진이 있으면 `tidy_status = 'PENDING'`만 남기고 바로 응답합니다. `TIDY_WORKER_ENABLED=true`인 서버의 `ClosetTidyWorker`가 5초마다 4벌까지 동시에(정리 자체가 20초 안팎이라 사실상 쉬지 않고, ML 429를 받으면 30초 쉼) ML `POST /v1/garments/tidy`(20초 안팎, 1장 약 $0.023)를 불러 옷장 화면용 WebP를 `items/{user}/tidy/{item}-{token}.webp`에 저장하고 `DONE`으로 바꿉니다. 아바타용 사진은 저장하지 않습니다(가상 피팅이 옷 사진을 직접 가공, ML이 주는 `avatar_png_base64`는 무시). 확정 때 복사한 원본(`items/{user}/{item}.webp`)은 그대로 둡니다. 서버가 여러 대여도 `FOR UPDATE SKIP LOCKED`로 같은 옷을 두 번 처리하지 않습니다.
- `GET /api/closet/preview`는 `DONE`이면 정리 사진, 아니면 원래 크롭을 돌려줍니다. ML 품질 검사 실패(`passed=false`)는 `FAILED`로 두고 크롭을 계속 씁니다. ML 처리량 한도(`429`)는 시도 횟수를 세지 않고 다시 대기, 그 밖의 실패는 3번까지 다시 시도한 뒤 `FAILED`입니다. 처리 중 서버가 꺼진 `RUNNING`은 10분 뒤 다시 가져갑니다.
- 같은 작업자가 확정하지 않고 2일 넘은 임시 등록(`DRAFT`)을 한 시간마다 지웁니다(임시 사진은 1일 뒤 이미 지워짐). `TIDY_WORKER_ENABLED=true`인 서버가 DB마다 한 대는 있어야 지워집니다. 로컬 실행은 기본값(꺼짐)이라 팀 DB를 지우지 않습니다.
- 상태 칸(`tidy_status`, `tidy_attempts`, `tidy_blob`, `avatar_blob`(쓰지 않음), `tidy_at`, `tidy_token`)은 `009` 마이그레이션이 추가합니다. 배포 전에 적용하세요.

## 가상 피팅 (추천 서비스, 뒤에서 처리)

- `POST /api/outfits/fitting` → `jobId`(202) 또는 같은 코디면 바로 `DONE`(200), `GET /api/outfits/fitting/{jobId}`로 3초마다 상태, `GET …/{jobId}/image`로 사진(WebP 1024×1536). 자세한 값은 Swagger.
- 옷은 내 확정 옷 id 또는 추천에 섞인 기본 옷 id(`mock:…`). 기본 옷 정보는 Blob `mockups/v1/manifest.json`에서 읽는다.
- 하루 5장(서울 자정 기준, 같은 코디 재사용·실패는 안 셈), 같은 사용자는 한 번에 하나. 옷 사진을 정리 중이면 최대 5분 기다렸다가 정리 사진으로 만든다.
- `FITTING_WORKER_ENABLED=true`인 서버의 `FittingWorker`가 3초마다 4장까지 동시에(Azure 피팅 배포 한도와 같게, 429를 받으면 20초 쉼) ML `POST /v1/outfits/fitting`을 부른다(`FOR UPDATE SKIP LOCKED` + 시도별 `token`). 429는 시도로 세지 않고 다시 대기, 그 밖은 3번까지. 10분 넘게 안 끝나면 `FAILED`.
- 결과 사진은 `BLOB_CONTAINER_NAME`의 `fittings/{user}/{job}-{token}.webp`. 추천 서비스에도 `AZURE_STORAGE_CONNECTION_STRING`(계정 키 포함, 옷 사진 읽기 링크 발급용)·`BLOB_CONTAINER_NAME`·`BLOB_DRAFTS_CONTAINER`가 필요하다(`compose.recommendation.yaml`). 없으면 `503 FITTING_UNAVAILABLE`.
- 테이블은 `014` 마이그레이션(`outfit_fittings`, 013 다음). 배포 전에 DB 상태를 먼저 보고 둘 중 하나로:
  1. **피팅 표가 이미 있는 DB** (개발 DB: 12/3에 예전 이름 `013_outfit_fittings.sql`로 적용됨) → 아래 확인이 **열 16개·인덱스 4개**이면 014는 반영된 것으로 보고 **건너뜀** (다시 실행하면 `CREATE TABLE`이 실패)
  2. **표가 없는 DB** (확인 결과 열 0개) → `014_outfit_fittings.sql` 실행
  ```sql
  SELECT count(*) AS columns FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'outfit_fittings';  -- 16
  SELECT count(*) AS indexes FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'outfit_fittings';                  -- 4 (pkey·queue·user·cache)
  ```
- ML 서버에 `FITTING_DEPLOYMENT`(피팅 전용 이미지 배포)를 넣어야 옷 사진 정리와 생성 한도를 나눠 쓴다.

## 저장 코디 스키마 전환 (미배포 로컬 계약)

> 목업 저장 최신 로컬 계약: `requestId` POST는 `history_details`가 있는 신규 추천의 목업 스냅샷도 복사한다. legacy(`history_details IS NULL`)도 `outfit_recs.mockups`의 ID를 today 조회와 같은 v1 규칙으로 복원해 목업 상세 객체(ID·이름·카테고리·검증된 Blob 키)를 `saved_outfits.mockups`에 저장하고 GET 목록에 표시한다. 스냅샷과 목업 ID 집합이 불일치하거나 목업 데이터 검증에 실패하면 일부만 저장하지 않고 `503`으로 전체 요청을 실패시킨다. 실제 의류 1벌 이상 제약은 유지한다. `calendarDate` POST는 실제 의류만 복사한다. 중복은 실제 의류 ID 집합과 목업 ID 집합이 **모두** 같은 경우이며 순서는 무관하다. PUT은 실제 의류 구성만 전체 교체하고 기존 목업을 보존하며, 보존된 목업까지 포함해 중복을 판정한다. 캘린더 배정·조회는 실제 의류만 다룬다. 기존 저장 코디의 목업은 복원/backfill하지 않는다.
>
> `GET /api/saved-outfits`의 `items`는 실제 의류(`mock: false`) 다음에 저장한 목업(`mock: true`, `id: "mock:…"`)을 반환한다. 이미지 키는 camelCase `previewUrl`이며 today 응답의 snake_case `preview_url`과 구분한다. 목업 URL은 `/api/closet/mockup?key=…`이고 실제 의류 URL은 `/api/closet/preview?id=…`(또는 null)이다.
>
> **실행 전 DB:** 기존 DB는 011 적용 상태를 확인하고 `012_saved_outfits_mockups.sql`을 **목업 저장 코드 실행 전에 한 번** 적용한다(`saved_outfits.mockups jsonb NOT NULL DEFAULT '[]'`). 사용자에게서 적용 완료 보고를 받았으나 이번 작업에서 실제 DB 구조·적용 여부는 확인하지 않았다. legacy 목업 복원 보완 자체에는 추가 SQL이 필요 없다. fresh DB는 최신 `schema.sql`만 사용하며 이미 적용한 migration은 재실행하지 않는다.


- 신규 설치는 최신 [`schema.sql`](db/closet/schema.sql)을 사용합니다. 기존 DB는 007 적용 상태를 확인한 뒤에만 [`008_saved_outfit_id.sql`](db/closet/migrations/008_saved_outfit_id.sql)을 적용합니다. 008은 **empty-only**이며 저장 코디/구성 데이터가 있으면 중단합니다. 임의 삭제로 통과시키지 마세요.
- `saved_outfits.id`는 내부 PK, 별도 자동 생성 UNIQUE bigint `outfit_id`는 외부 `savedOutfitId` 문자열입니다. `saved_outfit_items.saved_outfit_id`는 `outfit_id`를 참조하며 `source_request_id`는 제거됩니다. 목록은 `saved_at DESC, outfit_id DESC` 순입니다.
- 신구 앱/DB는 호환되지 않습니다. 쓰기 중단 → 백업·카탈로그·적용 롤/앱 롤·시퀀스 권한 확인 → 008과 신규 앱 전환·검증 → 클라이언트 ID 캐시 무효화·목록 재조회 → 쓰기 재개 순서로 진행합니다. 이전 앱만 단독 롤백하지 마세요.
- 저장 구성 중복 방지(미배포 로컬 계약): 같은 회원의 실제 저장되는 전체 `closet_item_id` 집합과 목업 ID 집합이 순서와 무관하게 같으면 POST는 `409`입니다. `calendarDate`·`requestId` 각각 및 교차 요청에 동일하게 적용하며 부분 교집합은 허용합니다. PUT은 다른 저장 코디와 전체 집합이 같으면 `409`, 자기 현재 구성 그대로는 `204`입니다. 중복 방지 자체에는 추가 SQL이 필요 없지만, 목업 저장에는 위 012가 먼저 필요합니다. 기존 데이터는 삭제하지 않습니다. Postman에서는 첫 저장 `201`(이미 있으면 `409`), 재요청 `409`와 저장 행 수 유지를 확인합니다. [FE 확인 순서](docs/FE_API_HANDOFF.md#postman-확인-순서)를 참고하세요.
- 상세 중단·복구 조건은 [DB 전환 절차](docs/OUTFIT_API.md#5-db-계약-및-반영-주의)를 따릅니다. 원격 DB 적용·배포 완료를 의미하지 않습니다.

## 의류 분석

`POST /api/closet/analyze` (`POST /api/closet/items/analyze`도 같은 운영 API)는 로그인 세션 쿠키와 같은 세션의 `/api/auth/me`에서 받은 `X-CSRF-TOKEN`을 요구합니다. FE는 같은 오리진 또는 같은 오리진의 프록시로 호출하세요.

`multipart/form-data`의 `image` 파일 항목 하나로 JPEG·PNG·WebP(최대 10 MiB)를 보냅니다. multipart `Content-Type`과 boundary는 클라이언트가 자동 설정하도록 둡니다.

| 분석 결과 | `200 OK` 응답 및 저장 |
| --- | --- |
| 재촬영 필요 | `{"retake":true,"retake_reason":…}`만 반환합니다. DB 저장과 ID 발급은 없습니다. `retake_reason`은 `worn`(사람이 입고 찍음 → "옷만 펴 놓거나 옷걸이에 걸어 찍어 주세요"), `low_contrast`(옷을 거의 찾지 못함: 너무 가까이 찍었거나 배경과 옷 색이 같음 → "옷 전체가 보이게, 옷과 다른 색 바닥에서"), `small`(옷이 너무 작게 찍힘 → "옷이 화면에 꽉 차게"), `bg_fail`(배경과 옷이 구분되지 않음 → "옷과 다른 색 바닥에서") 또는 `null`(이유 모름, 기본 안내)입니다. |
| 재촬영 불필요 | 본인의 `DRAFT`를 저장한 뒤 `id`, `previewImg`, `category`, `sub_category`, `color`, `hex`, `styles`, `name`, `retake`를 반환합니다. `id`는 bigint의 **문자열**이며 `retake`는 `false`입니다. 예측값이 없으면 `sub_category`, `color`, `hex`는 JSON `null`, `styles`는 빈 배열일 수 있습니다. |

`previewImg`는 WebP Blob 하나를 읽는 HTTPS 전용 SAS URL(발급 후 5분 유효)입니다. 재사용할 영구 주소가 아니며 로깅·공유하지 마세요. 잘못된 multipart는 `400`, 초과 크기는 `413`, 지원하지 않는 형식은 `415`, ML이 읽지 못한 이미지는 `422`입니다. 연동 오류는 `502`/`503`/`504`로 응답하며 상위 응답 내용이나 접속 정보를 반환하지 않습니다.

**색상 계약(미배포 로컬 변경):** FE의 `COLORS` 18색(화이트·아이보리·베이지·카멜·브라운·블랙·차콜·그레이·네이비·데님·스카이·카키·그린·버건디·레드·핑크·옐로·퍼플)을 표준으로 사용합니다. 분석·confirm·PATCH에서 색상명은 이 표준으로 정규화하며 `검정`은 `블랙`으로 처리합니다. 개별 의류의 HEX는 표준 팔레트 HEX로 덮어쓰지 않고 유지합니다. 알 수 없는 ML 색상은 미선택(`color: null`)으로 처리하고 confirm에서 유효한 색으로 보완해야 합니다. 임의의 사용자 색상은 `400`입니다. FE는 18색 상수로 선택지를 표시하므로 목록 응답에 `color_options`는 없습니다.

## 의류 최종 저장 및 부분 편집

| 요청 | 처리 |
| --- | --- |
| `POST /api/closet/items/{id}/confirm` | 본인의 보이는 `DRAFT`를 `CONFIRMED`로 변경합니다. `{}`를 보내면 분석 값을 그대로 사용합니다. 분석에서 색을 선택하지 못했다면 `color`를 입력해야 합니다. |
| `PATCH /api/closet/items/{id}` | 본인의 보이는 `CONFIRMED` 의류의 지정 필드만 갱신합니다. `{}`는 변경 없이 의류를 확인합니다. |

두 요청은 로그인 세션 쿠키와 같은 세션의 `X-CSRF-TOKEN`을 요구하며, `Content-Type: application/json`의 JSON 객체(최대 64 KiB)를 받습니다. 성공은 `204 No Content`로 본문이 없습니다. 존재하지 않거나 다른 사용자 소유, 숨김, 해당 요청에 맞지 않는 상태의 의류는 모두 `404`입니다(확정 재호출 포함). 잘못된 ID·필드·본문은 `400`, 초과 본문은 `413`, DB 오류는 `503`입니다.

필드: `name`(최대 50자), `category`(상의·덧입기·하의·아우터·원피스), `sub_category`, `color`, `styles`·`tags`(문자열 배열), `memo`(문자열), `hex`(`#RRGGBB`). 생략한 필드는 유지합니다. `sub_category`와 `hex`는 `null`, 목록은 `[]`, 메모는 `""`로 지울 수 있습니다. `status`, 소유자 정보, 이미지 키 및 ML 메타데이터는 편집할 수 없습니다.

**미배포 로컬 변경 계약:** `recommend_yn`은 PATCH에서만 추가로 편집할 수 있습니다. 정확한 문자열 `"Y"` 또는 `"N"`만 허용하며, 생략하면 기존 값을 유지합니다. `null`, 소문자(`"y"`/`"n"`), 공백이 포함된 값은 `400`입니다. DB 기본값은 `"Y"`이며 기존 DB에는 마이그레이션 `004_closet_item_recommend_yn.sql`이 필요합니다. confirm의 허용 필드는 기존과 같으며 `recommend_yn`을 보내면 `400`입니다. 이 변경의 원격 DB 적용·배포는 확인되지 않았습니다.

같은 오리진이나 프록시를 권장합니다. 직접 호출 시 로컬 FE `http://localhost:5173`에는 `/api/auth/me`의 `X-CSRF-TOKEN` 헤더 조회와 위 confirm/PATCH만 CORS로 허용됩니다. 그 경우에도 `credentials: 'include'`와 CSRF 헤더가 필요합니다.

## 의류 목록 조회

`GET /api/closet/items?category=상의&color=블랙&recommend_yn=N` — 로그인 세션 쿠키가 필요하며 CSRF 토큰은 필요하지 않습니다. 본인의 `CONFIRMED`, `disp_yn = 'Y'` 의류만 반환합니다. `sort`를 생략하면 기존 `created_at DESC, id DESC`(최근 넣은 순)입니다.

- `category`, `color`, `recommend_yn`은 각각 선택 사항이며, 전달한 조건은 AND로 결합합니다. 한글 쿼리는 URL 인코딩해서 전송합니다.
- 기존 정렬 `recently_worn`(최근 입은 순, 미착용은 끝), `least_recently_worn`(오래 안 입은 순, 미착용은 처음), `most_recommended`(추천 많은 순, 0회는 끝)와 상세 `wearCount`는 전날 배포·사용자 테스트가 완료됐습니다. 이번에 추가한 `most_worn`(자주 입은 순, 미착용은 끝)만 현재 개발서버 반영 전인 로컬 계약입니다. `GET /api/closet/items?sort=most_worn`은 상세 `wearCount`와 같은 본인의 활성 캘린더 최종 구성에서 KST 오늘까지의 서로 다른 착용일 수 내림차순입니다. 모든 동률은 최근 넣은 순(`created_at DESC, id DESC`)을 따르며 응답 필드는 변경되지 않습니다. `sort` 빈 값·미지원 값·중복은 `400`입니다. [정렬·집계 기준 및 FE 연동](docs/FE_API_HANDOFF.md#11-옷장-목록-조회-및-정렬)을 참고하세요.
- 종류/색상 필터의 **전체**는 해당 파라미터 생략입니다. `recommend_yn` 생략은 추천 포함/제외 모두, `N`은 추천에서 제외한 의류, `Y`는 추천에 포함한 의류입니다. 추천 제외는 숨김/삭제가 아닙니다.
- 응답은 `{"total_count":1,"items":[{"id":"5000000001","name":"블랙 티셔츠","preview_url":"/api/closet/preview?id=5000000001"}]}` 형태입니다(설명용 예시, 실제 데이터/검증 결과 아님). `id`는 문자열이며 각 항목은 `id`, `name`, `preview_url`만 포함합니다. `preview_url`은 상세 조회와 같은 상대 경로 또는 JSON `null`입니다.
- 0건도 `200`과 `{"total_count":0,"items":[]}`를 반환합니다. 색상 선택지는 FE 18색 상수를 사용하며 `color_options`는 반환하지 않습니다.

## 의류 상세 조회 및 삭제

상세 조회(`wearCount` 포함)는 전날 배포·사용자 테스트가 완료됐습니다. 삭제는 아래에 기술한 미배포 로컬 계약이며 배포 완료를 의미하지 않습니다.

| 요청 | 처리 |
| --- | --- |
| `GET /api/closet/items/{id}` | 로그인 세션 본인의 `CONFIRMED`, `disp_yn = 'Y'` 의류만 `200` JSON으로 반환합니다. CSRF 토큰은 필요하지 않습니다. |
| `DELETE /api/closet/items/{id}` | 로그인 세션 쿠키와 같은 세션의 `X-CSRF-TOKEN`이 필요합니다. 본인의 `CONFIRMED`, `disp_yn = 'Y'` 의류만 `disp_yn = 'N'`으로 논리 삭제하고 `204 No Content`를 반환합니다. 물리 삭제가 아니며 재삭제는 `404`입니다. |

상세 응답 필드는 `id`(문자열), `name`, `category`, `sub_category`, `color`, `color_hex`, `styles`, `tags`, `memo`, `recommend_yn`, `preview_url`, `wearCount`입니다. `wearCount`는 본인의 활성 캘린더 최종 구성에 포함된 서로 다른 착용일 수(KST 오늘까지)이며, 착용 이력이 없으면 JSON 숫자 `0`입니다. 상세의 색상 코드 키는 `color_hex`이며 분석 응답·편집 요청의 `hex`와 구분합니다. 존재하지 않거나 타인 소유, 숨김, `DRAFT` 등 상태가 맞지 않는 대상은 두 요청 모두 `404`입니다.

`preview_url`은 이미지 참조가 없으면 JSON `null`, 있으면 `/api/closet/preview?id={id}` 형태의 상대 경로입니다. 직접 SAS URL이 아닙니다. FE는 같은 세션이 전달되는 오리진/프록시에서 `<img src="...">`로 사용합니다. 상세 JSON GET 자체는 이미지를 내려받지 않으며, `img`가 별도의 이미지 GET을 발생시킵니다. 이미지 참조가 있어도 실제 Blob이 없으면 이미지 GET은 `404`일 수 있습니다. 로컬 계약에 대한 직접 cross-origin CORS 허용·배포 상태는 별도로 확인해야 합니다.

## 등록 의류 이미지 미리보기

`GET /api/closet/preview?id=<id>`는 세션 쿠키를 요구하고 CSRF 토큰은 필요하지 않습니다. 본인의 보이는 `CONFIRMED` 의류에 이미지가 있으면 `200`과 JPEG·PNG·WebP 바이트를 반환합니다. 대상·이미지가 없으면 `404`이며, `DRAFT`는 이 경로로 조회할 수 없습니다. 응답은 `Cache-Control: no-store`를 사용하고 Blob URL이나 SAS로 리디렉션하지 않습니다.

## 분석 요청만 로컬에서 확인하기 (선택)

`./gradlew :closet-service:runLocalGarmentAnalysis`를 실행하고 Postman에서 `POST http://127.0.0.1:18081/api/closet/items/analyze`에 운영 API와 같은 `image` 파일을 보냅니다. **이 테스트용 실행기만** 세션·CSRF 없이 호출할 수 있습니다. `ML_API_URL`/`ML_API_KEY`를 설정하면 해당 ML을 실제 호출하고 원본 JSON을 반환합니다. 이 실행기는 Spring 프로필을 사용하지 않아 `dev` 전용 HTTP 예외가 적용되지 않습니다. DB 삽입·Blob 조회·SAS 발급은 하지 않으며, 키를 Postman에 입력할 필요가 없습니다. 포트를 프록시나 터널로 공개하지 마세요. 실행기는 배포 JAR에 포함되지 않습니다. 외부 연동 없이 확인할 때는 기본 Gradle 테스트를 사용하세요.

## 로컬 종료

실행한 각 터미널에서 `Ctrl+C`를 눌러 종료합니다. 재실행 시 포트 사용 중 오류가 나면 이전 서비스 프로세스가 종료되었는지 먼저 확인합니다.

## 격리 PostgreSQL에서 의류 스키마 테스트 (선택)

새로 만든 루프백 PostgreSQL 클러스터에 빈 `closet_draft_fresh_test`, `closet_draft_migration_test` DB를 준비하고 해당 클러스터의 `closet_test` 사용자로 접속할 수 있게 합니다. 새 스키마와 기존 스키마의 업그레이드 경로를 각각 테스트합니다. 개발·운영 DB에서는 실행하지 마세요.

```sh
# 55432는 예시입니다. 격리 클러스터의 실제 포트로 바꾸세요.
CLOSET_DRAFT_TEMP_POSTGRES_PORT=55432 ./gradlew :closet-service:test --rerun --tests '*ClosetDraftPostgresTest'
```

## 개발 PostgreSQL 연결 확인 (선택)

위 연결 설정을 적용한 뒤 `backend/`에서 실행합니다.

```sh
./gradlew :closet-service:livePostgresTest :recommendation-service:livePostgresTest
```

격리된 개발 환경에서 CA 없이 확인할 때는 아래 명령을 사용합니다.

```sh
SPRING_PROFILES_ACTIVE=dev-no-ca ./gradlew :closet-service:livePostgresTest :recommendation-service:livePostgresTest
```

테스트는 각 서비스가 자동 구성한 Hikari `DataSource`의 연결 설정을 사용하므로 테스트용 `DB_*` 변수를 별도로 중복 설정할 필요가 없습니다. JDBC URL은 단일 PostgreSQL 호스트를 사용하고 URL 파라미터는 넣지 마세요. 테스트는 PostgreSQL 16, 현재 사용자·DB, 실제 세션의 TLS 및 `public.user_info`/`public.closet_items`의 `SELECT` 권한을 읽기 전용 트랜잭션에서 확인합니다. `/test` 응답은 HTTP 기동만 확인하며 DB 연결 성공을 의미하지 않습니다.
