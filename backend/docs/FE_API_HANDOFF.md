# FE API 연동 요약

**Base URL: `https://api-closet-service.p-e.kr`**

- 상태(공유 기준): main API 구현·배포 공유 완료, `/test` 및 Google OAuth 사용자 로그인 성공 확인. 전체 FE 흐름·실제 ML 연동은 미검증.
- **추가 계약(미배포 로컬 변경):** 아래 표준 18색 정규화, `recommend_yn` PATCH, 의류 DELETE와 이번에 추가한 `most_worn` 정렬은 로컬 계약이다. 기존 세 정렬(`recently_worn`, `least_recently_worn`, `most_recommended`)과 의류 상세 GET(`wearCount` 포함)은 전날 배포·사용자 테스트가 완료됐다. 정렬 중 `most_worn`만 현재 개발서버 반영 전이다. 나머지 로컬 계약의 원격 DB 적용·배포는 확인되지 않았다. DB 기본값은 `"Y"`이고 기존 DB에는 마이그레이션 `004_closet_item_recommend_yn.sql`이 필요하다.
- API 목록·스키마 근거: 기존 공유 본문은 `71902ca`의 `backend/README.md`, `closet-service`의 controllers, `SecurityConfig`, `ClosetDraftService`, `GarmentAnalysisClient`, `ClosetItemService` 및 구현체.
- `204 No Content` 응답에는 본문이 없으므로 `response.json()`을 호출하지 않는다.
- 인증: 세션 쿠키 사용 → 로그인 후 `GET /api/auth/me` → 응답 `X-CSRF-TOKEN` 값을 모든 POST/PUT/PATCH/DELETE(로그아웃 포함)의 요청 헤더로 전달. 로그인·재로그인 등 세션 변경 후 `/me`를 다시 호출해 토큰을 갱신한다.
- 예시의 `Cookie` 헤더는 HTTP 프로토콜 설명용이다. 브라우저 JS에서 직접 설정하지 않고 쿠키 자동 전송(`credentials: 'include'` 등) 또는 프록시로 동일 세션을 유지한다.
- FE 세션 전달·동일 오리진 프록시 구성은 미확정. 직접 cross-origin 호출이 모두 허용된 것은 아니다(현재 로컬 CORS는 `/me`와 confirm/PATCH 중심).
- 아래 전문은 필수 항목 위주 예시이며 ID·세션·토큰·URL·바이너리는 예시/placeholder다. 실제 쿠키, CSRF 토큰, OAuth code/state, SAS URL, 사진, 서버 비밀키를 로그·메신저·커밋에 공유하지 않는다.

## 1. 기동 확인

### 요청
`GET /test` — 인증 불필요.

### 요청 전문
```http
GET /test HTTP/1.1
Host: api-closet-service.p-e.kr

```

### 응답
`200`, plain text. DB·ML 연결 성공을 의미하지 않는다.

### 응답 전문
```http
HTTP/1.1 200 OK
Content-Type: text/plain;charset=UTF-8

closet-service 테스트 요청
```

## 2. Google 로그인 시작

### 요청
브라우저를 `GET /oauth2/authorization/google`로 이동한다(fetch 로그인 대신 페이지 이동).

### 요청 전문
```http
GET /oauth2/authorization/google HTTP/1.1
Host: api-closet-service.p-e.kr

```

### 응답
`302`, Google 인증 화면으로 이동. 성공 후 설정된 FE 성공 URL로 리디렉션한다.

### 응답 전문
```http
HTTP/1.1 302 Found
Location: <Google 인증 URL>
Set-Cookie: JSESSIONID=<session>; <cookie attributes>

```

> 콜백은 Google → 백엔드 `https://api-closet-service.p-e.kr/login/oauth2/code/google`로 처리된다. FE가 직접 호출하거나 실제 code/state를 복사·공유하지 않는다. 실패 시 `401`; 성공 목적지는 기존 `FRONTEND_LOGIN_SUCCESS_URL`의 fragment만 교체한다. 이번 Google 로그인에서 실제 신규 계정 생성 시 `#/onboard`, 기존 계정은 `#/`이며 온보딩 취소 후 재로그인도 홈으로 복귀한다. 신규 가입 쿼리 추가·FE 쿼리 제거 방식은 폐기했다. DB·새 ENV 추가나 Google 콜백 변경은 없으며, 실제 배포·FE 검증 완료를 뜻하지 않는다. 상세는 [인증 API 명세](AUTH_API.md)를 따른다.

## 3. 내 정보·CSRF 토큰

### 요청
`GET /api/auth/me` — 로그인 세션 쿠키.

### 요청 전문
```http
GET /api/auth/me HTTP/1.1
Host: api-closet-service.p-e.kr
Cookie: JSESSIONID=<session>

```

### 응답
`200`. `id`는 문자열, 나머지 세 필드는 문자열 또는 `null`. 키는 `nickName`이다. 세션/사용자 없음은 `401`.

### 응답 전문
```http
HTTP/1.1 200 OK
Content-Type: application/json
X-CSRF-TOKEN: <csrf-token>

{"id":"5000000000","userName":null,"nickName":null,"email":null}
```

## 4. 로그아웃

### 요청
`POST /api/auth/logout` — 같은 세션의 쿠키·CSRF 토큰. 본문 없음.

### 요청 전문
```http
POST /api/auth/logout HTTP/1.1
Host: api-closet-service.p-e.kr
Cookie: JSESSIONID=<session>
X-CSRF-TOKEN: <csrf-token>

```

### 응답
`204`, **본문 없음**. 클루리스 세션만 폐기하며 Google 세션은 유지. 이후 `/me`는 `401`. CSRF 누락/불일치 시 `403`; GET은 로그아웃하지 않는다.

### 응답 전문
```http
HTTP/1.1 204 No Content

```

## 5. 사진 분석

### 요청
`POST /api/closet/analyze` — multipart `image` 파일 **1개**, JPEG/PNG/WebP, 최대 **10 MiB**. 별칭 `/api/closet/items/analyze`도 동일 처리한다.

### 요청 전문
아래는 raw 구조 예시(줄바꿈 CRLF). 실제 FE에서는 `FormData`를 사용하고 `Content-Type`/boundary를 직접 지정하지 않는다.

```http
POST /api/closet/analyze HTTP/1.1
Host: api-closet-service.p-e.kr
Cookie: JSESSIONID=<session>
X-CSRF-TOKEN: <csrf-token>
Content-Type: multipart/form-data; boundary=FEImageBoundary

--FEImageBoundary
Content-Disposition: form-data; name="image"; filename="garment.jpg"
Content-Type: image/jpeg

<사진 바이너리>
--FEImageBoundary--
```

### 응답
`200`의 두 형태:
- `retake: true`: 재촬영 안내. ID 발급·DB 저장 없음. `retake_reason`으로 안내 문구를 고른다:
  | `retake_reason` | 상황 | 안내 (예) |
  |---|---|---|
  | `worn` | 사람이 입고 찍음 | 옷만 펴 놓거나 걸어서 찍어 주세요 |
  | `cluttered` | 의자·가구에 걸치거나 다른 물건과 섞임 — 12/3 추가(#195) | 옷만 바닥에 펴 놓거나 옷걸이에 걸어, 다른 물건 없이 찍어 주세요 |
  | `low_contrast` | 옷을 거의 못 찾음 (너무 가까이, 바닥과 같은 색) — 12/3 추가(#151) | 옷 전체가 보이게, 옷과 다른 색 바닥에서 찍어 주세요 |
  | `small` | 옷이 너무 작음 | 옷이 화면을 채우게 가까이 찍어 주세요 |
  | `bg_fail` | 배경과 옷 구분 실패 | 단색 바닥에서 다시 찍어 주세요 |
  | `null` | 이유 모름 | 다시 찍어 주세요 |
- `retake: false`: DRAFT 저장. `id`는 문자열. `previewImg`는 WebP 한 장의 HTTPS SAS URL(5분 유효)이며 영구 주소가 아니다.

실제 검증 규칙: `category`는 **상의 / 덧입기 / 하의 / 아우터 / 원피스** 중 하나. `sub_category`, `color`, `hex`는 `null` 가능, `styles`는 `[]` 가능. 분석 스타일은 미니멀/클래식/스트리트/캐주얼/페미닌/스포티의 중복 없는 배열. `hex`는 선택된 색과 일치하는 RGB가 있을 때 `#RRGGBB`(대문자), 없으면 `null`. `name`은 생성 문자열(최대 50자). ML의 `retake`는 boolean이어야 하며 비재촬영에는 유효 category·crop Blob 키가 필요하다. 잘못된 ML 스키마는 `502`다.

### 응답 전문
재촬영:
```http
HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"retake":true,"retake_reason":"low_contrast"}
```
비재촬영(예시):
```http
HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"id":"5000000001","previewImg":"<HTTPS SAS URL: 공유 금지>","category":"상의","sub_category":null,"color":null,"hex":null,"styles":[],"name":"상의","retake":false}
```
색이 예측된 경우 `color: "블랙"`, `hex: "#000000"`처럼 반환할 수 있다. `400` 잘못된 multipart, `413` 크기 초과, `415` 형식 불일치, `422` ML 이미지 판독 불가, `502/503/504` 연동 오류.

**색상 계약(미배포 로컬 변경):** FE의 `COLORS` 18색(화이트·아이보리·베이지·카멜·브라운·블랙·차콜·그레이·네이비·데님·스카이·카키·그린·버건디·레드·핑크·옐로·퍼플)을 표준으로 사용합니다. 분석·confirm·PATCH에서 색상명은 이 표준으로 정규화하며 `검정`은 `블랙`으로 처리합니다. 개별 의류의 HEX는 표준 팔레트 HEX로 덮어쓰지 않고 유지합니다. 알 수 없는 ML 색상은 미선택(`color: null`)으로 처리하고 confirm에서 유효한 색으로 보완해야 합니다. 임의의 사용자 색상은 `400`입니다. FE는 18색 상수로 선택지를 표시하므로 목록 응답에 `color_options`는 없습니다.

## 6. 최종 저장

### 요청
`POST /api/closet/items/{id}/confirm` — 본인의 보이는 DRAFT를 확정. `{}`는 분석값 유지(단, 위처럼 `color: null`이면 `{"color":"블랙"}` 등 유효 색 입력 필요). **허용 필드는 기존과 동일하며 `recommend_yn`은 허용하지 않는다(전송 시 `400`).**

### 요청 전문
```http
POST /api/closet/items/5000000001/confirm HTTP/1.1
Host: api-closet-service.p-e.kr
Cookie: JSESSIONID=<session>
X-CSRF-TOKEN: <csrf-token>
Content-Type: application/json

{"color":"블랙"}
```

### 응답
유효한 색이 있는 DRAFT라면 `204`, **본문 없음**. 재확정은 `404`.

### 응답 전문
```http
HTTP/1.1 204 No Content
Cache-Control: no-store

```

## 7. 부분 편집

### 요청
`PATCH /api/closet/items/{id}` — 본인의 보이는 CONFIRMED 의류. 아래처럼 변경할 필드만 전송하며 생략 필드는 유지한다.

### 요청 전문
```http
PATCH /api/closet/items/5000000001 HTTP/1.1
Host: api-closet-service.p-e.kr
Cookie: JSESSIONID=<session>
X-CSRF-TOKEN: <csrf-token>
Content-Type: application/json

{"name":"블랙 티셔츠","color":"블랙","hex":"#000000","tags":["데일리"],"memo":""}
```

### 응답
`204`, **본문 없음**. confirm/PATCH 공통: JSON 객체 최대 64 KiB. 편집 가능 필드는 `name`(최대 50자), `category`(위 5종), `sub_category`, `color`, `hex`, `styles`, `tags`, `memo`뿐이다. `styles`/`tags`는 문자열 배열로 전달한다. `sub_category`/`hex`는 `null`, 배열은 `[]`, 메모는 `""`로 지운다. `hex`는 `#RRGGBB`(대소문자 허용), 이름·색·배열 원소는 공백뿐인 값 불가. PATCH `{}`는 변경 없이 대상 확인.

**PATCH 전용 추가 필드(미배포 로컬 변경):** `recommend_yn`은 정확한 문자열 `"Y"` 또는 `"N"`만 허용한다. 예: `{"recommend_yn":"N"}`. 생략하면 기존 값을 유지하며, DB 기본값은 `"Y"`다. `null`, 소문자(`"y"`/`"n"`), 공백이 포함된 값(예: `" Y"`, `"N "`)은 `400`이다. 위 공통 필드 목록은 기존 계약이며 이 추가 필드는 PATCH에만 적용한다. confirm에는 전송하지 않는다.

**`shareYn` 확장(로컬 구현·미배포):** PATCH에서만 정확한 문자열 `"Y"` 또는 `"N"`을 허용한다(예: `{"shareYn":"N"}`). 생략하면 기존 값을 유지한다. `null`, 소문자, 빈 문자열, 공백이 포함된 문자열, 숫자는 `400`이며 confirm에는 허용하지 않는다. 대상은 로그인한 소유자의 `CONFIRMED`, `disp_yn = 'Y'` 의류만이며, 없는 대상·타인 소유·미확정·숨김은 `404`다.

취소되지 않은 `active` 부탁 중 `targetDate`가 **KST 오늘 이상**이고 해당 의류가 후보로 포함된 부탁이 있으면, 실제 `Y`↔`N` 변경은 `409`다. 다른 편집 필드를 함께 보내도 전체 변경을 원자적으로 롤백한다. 동일값 재전송은 허용하며, `expired`/`cancelled` 부탁은 이 변경을 막지 않는다.

PATCH는 기존 로그인 세션 및 같은 세션의 `/api/auth/me`에서 받은 `X-CSRF-TOKEN` 보호를 유지하고 인증 처리를 다른 보호 API와 일관되게 적용한다. 유효한 로그인 세션이 없으면 `401`, CSRF 누락·불일치는 `403`이다. GET 목록·상세에는 CSRF 토큰이 필요하지 않다. 이 확장은 아직 운영 서버에 배포하지 않았다. 캘린더·저장 코디의 사용처 안내와 숨김 동작 확장은 후속 범위다.

### 응답 전문
```http
HTTP/1.1 204 No Content
Cache-Control: no-store

```

confirm/PATCH 오류: `400` 잘못된 ID/필드/JSON, `413` 본문 초과, `404` 없는 대상·타인 소유·숨김·상태 불일치, `503` DB 오류. 보호 API는 로그인/CSRF 조건도 충족해야 한다.

## 8. 확정 의류 이미지

### 요청
`GET /api/closet/preview?id={id}` — 세션 쿠키 필요, CSRF 불필요. 본인의 보이는 CONFIRMED 대상만 가능(DRAFT는 분석 응답의 임시 `previewImg` 사용).

### 요청 전문
```http
GET /api/closet/preview?id=5000000001 HTTP/1.1
Host: api-closet-service.p-e.kr
Cookie: JSESSIONID=<session>

```

### 응답
`200`, JPEG/PNG/WebP 바이너리. SAS/Blob URL로 리디렉션하지 않는다. 잘못된 ID는 `400`, 대상/이미지 없음은 `404`.

### 응답 전문
```http
HTTP/1.1 200 OK
Content-Type: image/webp
Cache-Control: no-store
X-Content-Type-Options: nosniff

<이미지 바이너리>
```

### 기본 옷(목업) 이미지 — 12/3 추가(#174)
`GET /api/closet/mockup?key=mockups/v1/bottom/denim_black.webp` — 세션 쿠키 필요, CSRF 불필요. 코디 추천 응답에 섞인 기본 옷(`mock: true`)의 `preview_url`에 그대로 들어 있으니 FE가 직접 만들 필요는 없다. 로그인한 누구나 같은 사진(사용자 데이터 아님), 투명 배경 WebP, `Cache-Control: private, max-age=86400`. 정해진 목업 경로가 아니면 `400`, 없으면 `404`.

## 9. 의류 상세 조회

상세 조회(`wearCount` 포함)는 전날 배포·사용자 테스트가 완료됐다.

`GET /api/closet/items/{id}` — 로그인 세션 쿠키 필요, CSRF 불필요. 본인의 `CONFIRMED`, `disp_yn = 'Y'` 의류만 조회한다. 아래 예시는 배포 Base URL에서 사용 가능함을 보장하지 않으며 로컬 서버/동일 오리진 프록시 기준이다.

### 요청 전문
```http
GET /api/closet/items/5000000001 HTTP/1.1
Host: localhost:8081
Cookie: JSESSIONID=<session>

```

### 응답
`200` JSON. **로컬 구현·미배포:** 목록과 상세 응답에 `shareYn`을 문자열 `"Y"` 또는 `"N"`으로 추가한다(키는 camelCase). 아래 상세 예시에 이 확장을 포함했다. 반환 필드는 아래와 같고 `id`는 반드시 문자열이다. 색상 코드 키는 `color_hex`이며 분석 응답·편집 요청의 `hex`와 다르다.

```json
{
  "id": "5000000001",
  "name": "블랙 티셔츠",
  "category": "상의",
  "sub_category": null,
  "color": "블랙",
  "color_hex": "#000000",
  "styles": [],
  "tags": ["데일리"],
  "memo": "",
  "recommend_yn": "Y",
  "shareYn": "Y",
  "preview_url": "/api/closet/preview?id=5000000001",
  "wearCount": 2,
  "tidyStatus": "DONE"
}
```

**`tidyStatus`(로컬 구현·미배포):** 목록과 상세 응답에 AI 정리 사진 상태를 문자열로 추가한다(키는 camelCase). 확정 뒤 정리는 뒤에서 돌기 때문에 화면이 이 값으로 진행 상태를 보여 준다.

| 값 | 뜻 | `preview_url`이 주는 사진 |
|---|---|---|
| `NONE` | 정리 대상 아님 (사진 없음) | 없음 또는 원래 사진 |
| `PENDING` | 대기 중 | 원래 사진 |
| `RUNNING` | 진행 중 (보통 20초 안팎) | 원래 사진 |
| `DONE` | 완료 | 정리 사진 |
| `FAILED` | 실패 (다시 시도하지 않음) | 원래 사진 |

`PENDING`·`RUNNING`인 옷이 있을 때만 목록을 5~10초 간격으로 다시 조회하고, 모두 `NONE`·`DONE`·`FAILED`가 되면 멈춘다. `preview_url` 주소는 상태가 바뀌어도 같으므로, `DONE`으로 바뀐 옷은 사진을 다시 받아야 정리 사진이 보인다.

`preview_url`은 이미지 참조가 없으면 JSON `null`, 있으면 `/api/closet/preview?id={id}` 형태의 상대 경로다. 직접 SAS URL이 아니다. FE는 같은 세션 쿠키가 전달되는 오리진/프록시에서 `<img src="...">`로 사용한다. 상세 JSON GET은 이미지 바이트를 포함하지 않으며 `img`가 별도의 GET을 발생시킨다. 이미지 참조가 있어도 실제 Blob이 없으면 이미지 GET은 `404`일 수 있다. 직접 cross-origin CORS 허용은 별도 확인 대상이다.

`wearCount`는 본인의 활성 캘린더에서 **KST 오늘까지** 최종 구성에 해당 옷이 포함된 서로 다른 날짜 수다. 같은 날 다시 선택해도 1회이고, 나중에 그 날짜의 구성에서 빠지거나 날짜 기록을 삭제하면 차감된다. 미래 계획과 날짜 배정 없이 저장한 코디는 제외한다. 착용 기록이 없으면 JSON 숫자 `0`을 반환한다.

없는 대상·타인 소유·숨김(`disp_yn = 'N'`)·DRAFT 등 상태 불일치는 `404`다.

## 10. 의류 삭제 (미배포 로컬 계약)

`DELETE /api/closet/items/{id}` — 같은 로그인 세션 쿠키와 `/api/auth/me`에서 받은 `X-CSRF-TOKEN`을 전달한다. 본인의 `CONFIRMED`, `disp_yn = 'Y'` 의류만 `disp_yn = 'N'`으로 논리 삭제한다. DB 행이나 이미지의 물리 삭제 계약이 아니다.

### 요청 전문
```http
DELETE /api/closet/items/5000000001 HTTP/1.1
Host: localhost:8081
Cookie: JSESSIONID=<session>
X-CSRF-TOKEN: <csrf-token>

```

### 응답
`204 No Content`, **본문 없음**(`response.json()` 호출 금지). 없는 대상·타인 소유·숨김·DRAFT 등 상태 불일치와 재삭제는 `404`다. CSRF 누락/불일치는 `403`이다. 직접 cross-origin DELETE 허용은 확인되지 않았으므로 동일 오리진/프록시를 사용한다.

## 11. 옷장 목록 조회 및 정렬

기존 세 정렬(`recently_worn`, `least_recently_worn`, `most_recommended`)과 상세 `wearCount`는 전날 배포·사용자 테스트가 완료됐다. 이번에 추가한 `most_worn`만 현재 개발서버 반영 전인 미배포 로컬 계약이며, 해당 정렬의 실제 FE 연결은 별도 작업이다. 정렬과 `wearCount`는 기존 추천·캘린더 테이블을 사용하며 새 마이그레이션은 없다.

### 요청

`GET /api/closet/items` · 본문 없음. 로그인 세션에서 사용자를 식별하므로 `user_id`를 보내지 않는다. GET에는 `X-CSRF-TOKEN`이 필요하지 않다.

| 쿼리 파라미터 | 허용값 | 생략하면 |
|---|---|---|
| `category` | 상의, 덧입기, 하의, 아우터, 원피스 | 모든 카테고리 |
| `color` | FE 18색의 표준 색상명(예: `블랙`). HEX가 아님 | 모든 색 |
| `recommend_yn` | `Y` 추천 포함, `N` 추천 제외 | 둘 다 포함(내 옷 탭) |
| `sort` | `recently_worn`, `least_recently_worn`, `most_worn`, `most_recommended` | 최근 넣은 순 (`created_at DESC, id DESC`) |

필터는 모두 선택 사항이며 함께 보내면 **AND**로 적용한다. 추천 제외 탭은 `?recommend_yn=N`만 추가한다. ‘전체’는 빈 값을 보내는 것이 아니라 키 자체를 생략한다. 한글 값은 URL 인코딩한다. Postman에서는 Params에 입력하면 된다.

| `sort` | FE 메뉴 | 기준 |
|---|---|---|
| 생략 | 최근 넣은 순 | 등록 시각 내림차순, 같은 시각이면 ID 내림차순 |
| `least_recently_worn` | 오래 안 입은 순 | 마지막 착용일 오름차순, 미착용이 처음 |
| `recently_worn` | 최근 입은 순 | 마지막 착용일 내림차순, 미착용이 마지막 |
| `most_worn` | 자주 입은 순 | 상세 `wearCount`와 같은 본인의 활성 캘린더 최종 구성에서 KST 오늘까지의 서로 다른 착용일 수 내림차순, 미착용(0일)이 마지막 |
| `most_recommended` | AI 추천 많은 순 | 본인의 서로 다른 추천 요청에 포함된 횟수 내림차순, 0회가 마지막 |

마지막 착용일은 상세 `wearCount`와 같은 캘린더 조건으로 계산한다. 추천 선택 여부는 포함 횟수에 영향을 주지 않으며 같은 추천 재선택도 횟수를 늘리지 않는다. 모든 동률은 최근 넣은 순으로 처리한다. 정렬은 항목을 제외하지 않으며 30일 제한은 없다. FE의 메뉴 인덱스(`S.cSort`) 대신 위 문자열을 보내며, 자주 입은 순은 `GET /api/closet/items?sort=most_worn`으로 요청한다. 정렬 자체로 인한 목록 응답 형식 변경은 없으며 `wearCount`를 목록에 추가하지 않는다. 별도의 공개 설정 확장(미배포)으로 각 목록 항목에 문자열 `shareYn`(`"Y"`/`"N"`)을 추가한다.

### 요청 전문

```http
GET /api/closet/items?recommend_yn=N&sort=most_recommended HTTP/1.1
Host: localhost:8081
Cookie: JSESSIONID=<session>
```

### 응답

본인 옷 중 `status='CONFIRMED'`이고 `disp_yn='Y'`인 항목만 지정한 순서로 반환한다. `DRAFT`와 논리 삭제된 옷은 제외한다. `total_count`는 필터 적용 후 개수다. 카드에는 이미지와 이름만 표시하며, 문자열 `id`는 상세 화면 진입에 사용한다. `preview_url` 키는 항상 포함되며 값은 이미지 참조가 있으면 상대 경로, 없으면 `null`이다. 색상 버튼은 FE 상수로 표시하므로 `color_options`는 반환하지 않는다.

### 응답 전문

```http
HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"total_count":1,"items":[{"id":"42","name":"블랙 티셔츠","preview_url":"/api/closet/preview?id=42","shareYn":"Y"}]}
```

- 일치하는 옷이 없으면 `200`과 `{"total_count":0,"items":[]}`. 위 응답은 형식 예시다.
- `400`: 빈 값(`?category=` 또는 `?sort=`), 허용하지 않는 값 또는 같은 필터/정렬 파라미터를 여러 번 전달한 경우.
- `401`: 유효한 로그인 세션 없음. `GET /api/auth/me`로 세션 상태를 확인한다.
- `503`: DB 조회 또는 트랜잭션 오류. 조회 결과가 비어 있는 `200` 응답과 구분한다.

## 캘린더의 기본 옷(목업) — 12/3 추가

코디 추천에 섞여 오는 **기본 옷(`mock:bottom/denim_black` 같은 id)** 을 캘린더에서도 내 옷처럼 쓴다. 저장 코디의 기본 옷은 #207(§15·16, 스냅샷 저장)을 따른다. 아래 §12~16의 요청·응답 모양은 그대로이고, 다음만 더해진다.
- **캘린더 쓰기**: `PUT /api/calendar/{date}`의 `closetItemIds`에 기본 옷 id를 섞어 보낼 수 있다 (기본 옷만도 가능). 목록에 없는 기본 옷은 `404`, 같은 id 두 번은 `400`.
- **저장 코디 쓰기**: `PUT /api/saved-outfits/{id}`는 #207대로 **내 옷만** 바꾸고 기본 옷은 그대로 둔다 (`closetItemIds`에 기본 옷 id를 넣으면 `400`).
- **복사**: 추천을 오늘 코디로 선택하면 그 추천의 기본 옷도 오늘 캘린더에, 캘린더에서 저장(`POST /api/saved-outfits` `calendarDate`)하면 저장 코디에(스냅샷으로), 저장 코디를 캘린더에 배정(`savedOutfitId`)하면 다시 캘린더에 같이 들어간다.
- **읽기**: `GET /api/calendar/{date}`의 `items`에 기본 옷이 내 옷 뒤에 붙는다: `{"id":"mock:bottom/denim_black","name":"블랙 데님","category":"하의","previewUrl":"/api/closet/mockup?key=mockups/v1/bottom/denim_black.webp","mock":true}`. **내 옷에는 `mock` 칸이 없다** (지금 응답과 같음). 한 달 보기의 날짜 사진은 내 옷이 우선이고, 내 옷 사진이 없으면 기본 옷 사진.
- FE: `mock: true`면 "기본 옷" 표시, 눌러도 옷장 상세로 가지 않게.
- DB: `015_outfit_calendar_mockups.sql` (`outfit_calendar.mockups`). 저장 코디의 `saved_outfits.mockups`는 012(#207).

## 12. 캘린더 조회 (미배포 로컬 계약)

`closet-service` 기본 포트 **8081**의 GET API다. 로그인 세션 쿠키가 필요하며 `X-CSRF-TOKEN`은 필요하지 않다. 아래는 로컬 계약이며 별도 배포·실제 FE 연결 검증은 수행하지 않았다.

### 월 조회

`GET /api/calendar?month=YYYY-MM` · 예: `http://localhost:8081/api/calendar?month=2026-12`

응답 구조는 `{month, days:[{date, status, previewUrl}]}`다. `date`는 `YYYY-MM-DD`, `status`는 **Asia/Seoul(KST) 기준** 오늘과 과거면 `WORN`, 미래면 `PLANNED`다. 별도 착용 확정 여부를 뜻하지 않는다. FE가 브라우저 시간대로 다시 판정하지 않는다. 빈 월은 `200`과 아래 응답을 반환한다.

```json
{"month":"2026-12","days":[]}
```

예를 들어 오늘이 KST 12월 1일일 때, 1일에는 사진이 있는 상의가 있고 3일에는 사진이 없으면 다음처럼 표시한다.

```json
{"month":"2026-12","days":[{"date":"2026-12-01","status":"WORN","previewUrl":"/api/closet/preview?id=3"},{"date":"2026-12-03","status":"PLANNED","previewUrl":null}]}
```

각 날짜의 `previewUrl`은 대표 이미지 경로 **한 개**다. 이미지가 있는 구성 중 **상의 → 원피스 → 기타**, 같은 우선순위에서는 의류 `id ASC`로 선택한다. 이미지가 없으면 `null`이며 해당 날짜 자체는 `days`에서 제거하지 않는다.

### 날짜 상세

`GET /api/calendar/{date}` · 예: `http://localhost:8081/api/calendar/2026-12-01`

응답 구조는 `{date, status, items:[{id, name, category, previewUrl}]}`다. `id`는 문자열이다. API는 저장된 **전체 구성**을 반환한다. FE의 상의/하의 우선 **최대 2개 표시**는 화면 규칙이지 API 응답 제한이 아니다.

두 응답의 `previewUrl`은 이미지 바이트나 SAS URL이 아니라 기존 세션 보호 경로 `/api/closet/preview?id={id}`이며, 이미지 참조가 없거나 현재 옷장에서 미리 볼 수 없는 의류라면 `null`이다. FE는 이 상대 경로를 **closet-service origin**에 붙이고 같은 세션 쿠키가 전달되게 한다. 추천 서비스(8082) origin에 붙이지 않는다. 실제 이미지 GET의 `404` 가능성 및 cross-origin 쿠키·CORS는 별도 확인 대상이다.

- `401`: 유효한 로그인 세션 없음.
- `400`: 잘못된 월/날짜 형식 또는 유효하지 않은 월/날짜.
- `404`: 상세 조회할 본인의 활성 날짜 기록 없음. 빈 월 조회의 `200`과 구분한다.

## 13. 캘린더 등록·전체 교체 (미배포 로컬 계약)

`PUT /api/calendar/{date}` · **closet-service `http://localhost:8081`** 기준이다. 미배포 계약이며 배포 서버·실제 FE 연결 검증 완료를 뜻하지 않는다. 본인의 로그인 세션 쿠키와 **같은 세션의** `GET /api/auth/me` 응답에서 받은 `X-CSRF-TOKEN`을 보내고, `Content-Type: application/json`을 사용한다. `user_id`는 보내지 않는다. 로컬 FE(`http://localhost:5173`)에서 직접 호출하면 `credentials: 'include'`를 사용한다. 배포 환경에서는 동일 오리진/프록시 구성을 확인한다.

### 요청 규칙

- `{date}`는 유효한 날짜 `yyyy-MM-dd`(예: `2026-12-01`)다. 오늘/과거/미래 상태 판정은 조회와 동일한 **Asia/Seoul(KST)** 기준이다.
- JSON 객체에는 **`savedOutfitId` 또는 `closetItemIds` 중 정확히 하나만** 보낸다. 저장 코디 선택은 `{"savedOutfitId":"42"}`, 옷장 직접 선택은 `{"closetItemIds":["3","4"]}`처럼 보낸다. 두 필드 혼용·둘 다 생략·알 수 없는 필드는 금지한다.
- 모든 ID는 **양의 BIGINT 범위 정수**(`1`~`9223372036854775807`) 또는 해당 값을 표현하는 **십진 문자열(권장)**이다. JS 정밀도 손실을 피하려면 ID를 문자열로 유지한다. 문자열은 부호·공백·앞자리 0 없이 보낸다. 빈 값·음수·0·소수는 허용하지 않는다.
- `closetItemIds`는 본인의 확정 의류 ID로 된 비어 있지 않은 배열이다. 일부만 수정하더라도 **남길 ID를 모두** 보낸다. 중복은 허용하지 않으며, 빈 배열은 삭제가 아니다.
- 숨긴 의류는 직접 새로 추가할 수 없지만 그 날짜에 이미 있으면 유지할 수 있다. `savedOutfitId`로 배정하면 저장 조합에 있던 본인의 숨긴 확정 의류도 복사된다.
- 같은 날 본인의 활성 구성이 없으면 등록하고, 있으면 요청한 구성으로 **전체 교체**한다(부분 추가/병합 아님). 원본 추천 결과와 저장 코디는 변경하지 않는다.

### 응답

- `204 No Content`: 등록/전체 교체 성공. **본문 없음**(`response.json()` 호출 금지). 이후 GET으로 조회한다.
- `400`: 잘못된 날짜·JSON·필드 조합·ID 형식, 빈 배열 또는 중복 ID 등 요청 규칙 위반.
- `401`: 인증된 활성 회원을 확인할 수 없음. CSRF 검사가 먼저 실패하면 `403`을 받을 수 있다.
- `403`: CSRF 토큰 누락/불일치 등 접근 거부. 본인 로그인 세션과 동일한 토큰인지 확인한다.
- `404`: 본인이 사용할 수 있는 저장 코디/의류 등 대상 없음.
- 두 가지가 겹치면 `400`이 먼저다: 형식·중복 검사를 모두 끝낸 뒤에 대상이 있는지 본다 (예: 목록에 없는 기본 옷 ID를 두 번 보내면 `400`).
- `409`: 저장 코디 구성이 비었거나 사용할 수 없는 아이템을 포함해 그 조합을 그대로 복사할 수 없음.
- `413`: JSON 본문이 64 KiB를 초과함. `415`: `Content-Type`이 `application/json`이 아님.
- `503`: DB 처리 실패. 교체 도중 실패하면 이전 구성은 유지된다.

### Postman: PUT → GET

Postman Cookie Jar에 **본인 로그인 세션**을 유지하고, 같은 `http://localhost:8081`의 `/api/auth/me`에서 받은 토큰을 사용한다. 아래 ID는 실제 본인 의류 ID로 바꾼다.

1. `PUT http://localhost:8081/api/calendar/2026-12-01` — Headers: `Content-Type: application/json`, `X-CSRF-TOKEN: <같은 세션의 토큰>` / Body → raw → JSON:
   ```json
   {"closetItemIds":["3","4"]}
   ```
   기대 응답: `204`, 빈 본문. 저장 코디로 등록하려면 본문 전체를 `{"savedOutfitId":"42"}`로 교체한다.
2. 같은 쿠키로 `GET http://localhost:8081/api/calendar/2026-12-01` — 본문·CSRF 헤더 불필요. `200`의 `{date, status, items}`에서 **전체 구성**을 확인한다. 월 표시 확인은 `GET http://localhost:8081/api/calendar?month=2026-12`로 한다. 조회 응답·이미지 경로 계약은 기존 [12. 캘린더 조회](#12-캘린더-조회-미배포-로컬-계약)를 따른다.

## 14. 캘린더 날짜 삭제 (미배포 로컬 계약)

`DELETE /api/calendar/{date}` — **closet-service `http://localhost:8081`**의 미배포 계약이다. 실제 URL에는 중괄호 없이 유효한 날짜(`yyyy-MM-dd`)를 넣는다. 본인의 로그인 세션 쿠키와 **같은 세션의** `GET /api/auth/me` 응답에서 받은 `X-CSRF-TOKEN` 헤더가 필요하며, **Body는 없음**이다. 배포·실제 FE 연결 검증 완료를 뜻하지 않는다.

```http
DELETE /api/calendar/2026-12-01 HTTP/1.1
Host: localhost:8081
Cookie: JSESSIONID=<session>
X-CSRF-TOKEN: <같은 세션의 토큰>

```

- `204 No Content`: 삭제 성공. **본문 없음**(`response.json()` 호출 금지).
- `400`: 잘못된 날짜 형식 또는 유효하지 않은 날짜.
- `401`: 인증된 활성 회원을 확인할 수 없음. CSRF 검사가 먼저 실패하면 `403`을 받을 수 있다.
- `403`: CSRF 토큰 누락/불일치 등 접근 거부.
- `404`: 해당 날짜에 본인의 활성 기록 없음. 타인 기록만 있는 경우·기삭제·재호출도 동일하다.
- `503`: DB 또는 트랜잭션 처리 실패. 정상 삭제(`204`)와 구분한다.

삭제는 **로그인 회원과 지정 날짜에 한정한 소프트 삭제**다. 다른 날짜 기록·저장 코디·추천 선택 및 횟수·옷 원본은 보존한다. 삭제한 날짜는 이후 PUT으로 재등록할 수 있다.

### Postman: DELETE → 조회 → 재등록

본인 세션을 Cookie Jar에 유지하고 같은 `http://localhost:8081/api/auth/me`에서 토큰을 받는다. 본인의 활성 기록이 있는 날짜를 사용한다.

1. `DELETE http://localhost:8081/api/calendar/2026-12-01` — Headers: `X-CSRF-TOKEN: <같은 세션의 토큰>` / Body → **none**. 기대: `204`, 빈 본문.
2. `GET http://localhost:8081/api/calendar/2026-12-01` — 기대: `404`.
3. `GET http://localhost:8081/api/calendar?month=2026-12` — 기대: `200`, `days`에서 해당 날짜 제외.
4. 같은 날짜에 [13. 캘린더 등록·전체 교체](#13-캘린더-등록전체-교체-미배포-로컬-계약)의 PUT을 유효한 본인 구성으로 요청 — 기대: `204`, 이후 상세 GET `200`으로 재등록 확인.

## 15. 저장 코디 목록 조회 (미배포 로컬 계약)

`GET /api/saved-outfits` · **closet-service `http://localhost:8081`** 기준이다. 본인의 로그인 세션 쿠키가 필요하며 **CSRF 헤더·날짜 파라미터·요청 본문·`user_id`는 불필요**하다. 로컬 FE에서 직접 호출하면 `credentials: 'include'`를 사용한다. 배포·실제 FE 연결 검증 완료를 뜻하지 않는다.

### 응답과 표시 규칙

성공은 `200`이며 다음 구조를 반환한다. ID는 JS 정밀도 손실을 피하도록 문자열로 유지하고, `savedAt`은 **ISO 8601 UTC 시각**이다. 아래 값은 형식 예시다.

```json
{
  "outfits": [
    {
      "savedOutfitId": "42",
      "savedAt": "2026-12-01T01:30:00Z",
      "items": [
        {"id": "3", "name": "흰 티셔츠", "category": "상의", "previewUrl": "/api/closet/preview?id=3", "mock": false},
        {"id": "4", "name": "검정 바지", "category": "하의", "previewUrl": null, "mock": false}
      ]
    }
  ]
}
```

- 저장 코디는 **`saved_at DESC, outfit_id DESC` 최신순**이다. 새 저장마다 별도 `savedOutfitId`를 발급하지만 실제 의류·목업 ID 집합이 모두 같은 중복 저장은 거절한다.
- 실제 의류 항목은 **상의·하의 그룹을 먼저**, 그다음 나머지 구성 순이며 각 그룹 안에서는 의류 **`id ASC`**다. 상의가 하의보다 먼저라는 별도 순서는 아니다. **전체 구성을 반환하며 2개 제한이 아니다.**
- 타인 소유 의류와 `DRAFT`는 노출하지 않는다. 본인의 숨긴 **`CONFIRMED` 의류는 구성에 남지만 `previewUrl`은 `null`**이다.
- `previewUrl`은 코디 대표 URL이 아니라 **각 item의 세션 보호 상대 경로**(실제 의류 `/api/closet/preview?id={id}`, 목업 `/api/closet/mockup?key=…`)다. 이미지가 없거나 미리 볼 수 없으면 `null`이다. FE는 closet-service origin(8081)에 붙이고 동일 세션 쿠키를 전달한다. 추천 서비스(8082)로 보내지 않는다.
- 빈 목록은 `200`과 `{"outfits":[]}`다. `401`은 유효한 회원 세션이 없음, `503`은 DB 조회 실패다. 장애를 빈 목록으로 처리하지 않는다.

`savedOutfitId`는 자동 생성되는 UNIQUE bigint `saved_outfits.outfit_id`의 문자열이다. 내부 PK `saved_outfits.id`와 구분하고 숫자로 변환하지 않는다. PUT·DELETE 경로와 캘린더 배정도 이 외부 ID를 사용한다. 신구 앱/DB는 호환되지 않으므로 전환 시 기존 클라이언트 ID 캐시를 무효화하고 목록을 다시 조회한다. 배포 순서는 [DB 전환 절차](OUTFIT_API.md#5-db-계약-및-반영-주의)를 따른다.

### Postman: GET → 날짜 배정 PUT

1. Cookie Jar에 본인 세션을 유지하고 `GET http://localhost:8081/api/saved-outfits`를 요청한다. Body는 **none**, CSRF 헤더는 불필요하다.
2. 응답에서 선택한 `savedOutfitId`(예: `"42"`)를 문자열 그대로 사용한다. 같은 세션의 `/api/auth/me`에서 받은 토큰으로 `PUT http://localhost:8081/api/calendar/2026-12-03`을 호출한다. Headers: `Content-Type: application/json`, `X-CSRF-TOKEN: <같은 세션의 토큰>` / Body:
   ```json
   {"savedOutfitId":"42"}
   ```
   기대 응답은 `204`, 빈 본문이다. 이후 `GET /api/calendar/2026-12-03`으로 확인한다. 날짜와 CSRF는 **배정 PUT**에 필요한 값이지 목록 GET의 입력이 아니다. 전체 교체·오류 계약은 [§13](#13-캘린더-등록전체-교체-미배포-로컬-계약)을 따른다.

저장 코디 자체의 생성·전체 교체·삭제는 아래 §16을 따른다. 추천 선택은 `selected_yn` 및 KST 오늘 캘린더만 갱신하며 저장 목록에 자동 추가하지 않는다. 저장 목록 신규 생성은 명시적 POST로만 수행한다.

## 16. 저장 코디 생성·전체 교체·삭제 (미배포 로컬 계약)

> 목업 저장 최신 로컬 계약: `requestId` POST는 `history_details`가 있는 신규 추천의 목업 스냅샷도 복사한다. legacy(`history_details IS NULL`)도 `outfit_recs.mockups`의 ID를 today 조회와 같은 v1 규칙으로 복원해 목업 상세 객체(ID·이름·카테고리·검증된 Blob 키)를 `saved_outfits.mockups`에 저장하고 GET 목록에 표시한다. 스냅샷과 목업 ID 집합이 불일치하거나 목업 데이터 검증에 실패하면 일부만 저장하지 않고 `503`으로 전체 요청을 실패시킨다. 실제 의류 1벌 이상 제약은 유지한다. `calendarDate` POST는 실제 의류만 복사한다. 중복은 실제 의류 ID 집합과 목업 ID 집합이 **모두** 같은 경우이며 순서는 무관하다. PUT은 실제 의류 구성만 전체 교체하고 기존 목업을 보존하며, 보존된 목업까지 포함해 중복을 판정한다. 캘린더 배정·조회는 실제 의류만 다룬다. 기존 저장 코디의 목업은 복원/backfill하지 않는다.
>
> `GET /api/saved-outfits`의 `items`는 실제 의류(`mock: false`) 다음에 저장한 목업(`mock: true`, `id: "mock:…"`)을 반환한다. 이미지 키는 camelCase `previewUrl`이며 today 응답의 snake_case `preview_url`과 구분한다. 목업 URL은 `/api/closet/mockup?key=…`이고 실제 의류 URL은 `/api/closet/preview?id=…`(또는 null)이다.
>
> **실행 전 DB:** 기존 DB는 011 적용 상태를 확인하고 `012_saved_outfits_mockups.sql`을 **목업 저장 코드 실행 전에 한 번** 적용한다(`saved_outfits.mockups jsonb NOT NULL DEFAULT '[]'`). 사용자에게서 적용 완료 보고를 받았으나 이번 작업에서 실제 DB 구조·적용 여부는 확인하지 않았다. legacy 목업 복원 보완 자체에는 추가 SQL이 필요 없다. fresh DB는 최신 `schema.sql`만 사용하며 이미 적용한 migration은 재실행하지 않는다.


**closet-service `http://localhost:8081`** 기준이다. 모든 쓰기 요청에는 본인의 로그인 세션 쿠키와 같은 세션의 `X-CSRF-TOKEN`이 필요하다. 토큰은 `/api/auth/me`에서 확인하고, 로컬 FE 직접 호출 시 `credentials: 'include'`를 사용한다. 개발서버·실제 FE 연동은 미검증이며 배포 완료를 뜻하지 않는다.

| 동작 | 요청 | 성공 |
|---|---|---|
| 추천 구성 저장 | `POST /api/saved-outfits` · `{"requestId":"123e4567-e89b-42d3-a456-426614174000"}` | `201` · `{"savedOutfitId":"42"}` |
| 활성 날짜의 현재 구성 저장(기존 계약 유지) | `POST /api/saved-outfits` · `{"calendarDate":"2026-12-02"}` | `201` · `{"savedOutfitId":"42"}` |
| 기존 저장 코디 구성 전체 교체 | `PUT /api/saved-outfits/42` · `{"closetItemIds":["3","4"]}` | `204`, 빈 본문 |
| 기존 저장 코디 물리 삭제 | `DELETE /api/saved-outfits/42` · **본문 없음** | `204`, 빈 본문 |

위 ID와 날짜는 형식 예시다. POST·PUT은 `Content-Type: application/json`이며 JSON은 표에 지정한 필드만 정확히 보낸다. POST에는 `requestId` 또는 `calendarDate` 중 정확히 하나만 보낸다. `user_id`, `savedAt` 등 다른 필드를 추가하지 않는다. 잘못된 입력은 `400`, 본문 크기 초과는 `413`, 지원하지 않는 Content-Type은 `415`다. 세션·CSRF 오류는 기존 인증 계약을 따른다.

### 저장·수정·삭제 경계

- **POST:** `requestId`는 추천 중 현재 표시 중인 본인 확정 옷과 추천의 목업 상세(신규 스냅샷 또는 legacy v1 복원값)을 복사해 실제 의류가 한 벌 이상이고 기존 저장과 전체 구성이 다르면 `201`, 하나도 없으면 `409`다. 숨김·삭제 실제 의류 제외나 유효한 목업 혼재만으로 전체 실패하지는 않는다. 단, 목업 스냅샷과 ID 집합 불일치 또는 목업 데이터 검증 실패는 일부 저장하지 않고 `503`으로 전체 취소한다. `calendarDate`는 기존대로 활성 캘린더 현재 전체 구성을 복사한다. 같은 회원의 기존 저장 코디와 **실제 저장되는 전체 `closet_item_id` 집합과 목업 ID 집합**이 순서와 무관하게 같으면 `409`다. `calendarDate`·`requestId` 각각의 재요청과 두 입력 경로 사이의 교차 중복 모두 해당한다. 일부 의류만 겹치는 구성은 저장할 수 있다. 캘린더와 추천 선택 상태는 변경하지 않는다. 필드 혼용·누락·잘못된 UUID는 `400`, 본인 추천 없음은 `404`다. 목업 의류 ID를 별도 저장 입력으로 보내지 않는다. 응답을 받지 못한 뒤 같은 구성을 재전송하면 이미 저장된 경우 `409`이므로 목록을 확인한다. FE에서는 저장 요청 중 버튼을 비활성화하고 재시도 전 목록을 확인한다. `calendarDate`는 활성 날짜가 없으면 `404`, 빈 구성이나 타인·미확정 의류가 섞여 전체를 복사할 수 없으면 `409`다. 추천 출처는 저장하지 않는다(`source_request_id` 컬럼 제거).
- **PUT:** 본인의 기존 저장 코디만 수정하며 없으면 새로 만들지 않는다. `closetItemIds`로 실제 의류 구성 전체를 교체하되 기존 목업·저장 ID·`savedAt`은 유지한다. 남길 의류 ID 전체를 보내고, 빈 배열·중복 ID는 `400`이다. 같은 회원의 다른 저장 코디와 전체 실제 의류 ID 집합과 목업 ID 집합이 순서와 무관하게 같으면 `409`이며, 자기 현재 구성 그대로의 요청은 `204`다. 일부 의류만 겹치는 구성은 허용한다. 본인의 숨긴 `CONFIRMED` 의류는 **해당 저장 코디에 이미 포함된 것만** 유지할 수 있다. 타인 소유·없는 코디/의류, 초안 또는 새로 추가하려는 숨긴 의류는 `404`다.
- **DELETE:** 본인의 저장 코디와 그 구성만 물리 삭제한다. 재삭제는 `404`다. 캘린더 배정, 추천 원본 및 옷장 의류를 삭제하는 API가 아니다.
- 추천 선택·재선택은 저장 목록을 생성·수정·삭제하지 않는다. 기존 저장 행은 그대로 유지하며 편집본을 덮어쓰거나 삭제한 저장 코디를 복구하지 않는다. 추천 출처 저장·보존 계약은 없으며 `source_request_id`는 제거된다.

### Postman 확인 순서

DB 준비: 기존 DB는 010 적용을 확인한 뒤 로컬 DB에 `backend/db/closet/migrations/011_outfit_recs_history_details.sql`을 수동으로 한 번 적용한다. fresh DB는 최신 `backend/db/closet/schema.sql`만 사용한다. 이미 적용한 migration 재실행 및 fresh schema에 migration 중복 적용은 금지한다. 중복 방지 자체에는 추가 SQL이 필요 없지만 목업 저장에는 012가 먼저 필요하며 기존 데이터는 삭제하지 않는다. 이 문서 작업에서 DB 적용은 수행하지 않았다.

1. Cookie Jar에 본인 세션을 유지한다. `/api/auth/me`에서 같은 세션의 CSRF 토큰을 받아 모든 POST·PUT·DELETE에 `X-CSRF-TOKEN`을 설정한다.
2. 같은 쿠키로 `GET http://localhost:8082/api/outfits/today` — Body none, CSRF 불필요. 응답 필드는 `limit`, `remaining`, `recommendations`이며 추천은 `recommendedAt` 오름차순이다. 본인 KST 오늘(자정 이상·다음 자정 미만) 추천만 조회하며 숨김·삭제 의류는 제외한다. 이어 `POST http://localhost:8082/api/outfits/recommend`에 같은 세션의 CSRF와 JSON `{"location":{"nx":60,"ny":127},"style":"캐주얼"}`을 보내고, 다시 today GET으로 조회한다. 실제 응답의 `requestId`만 저장 요청에 사용하며 목업 의류 ID를 별도 저장 입력으로 보내지 않는다.
3. `POST http://localhost:8081/api/saved-outfits`에 CSRF와 JSON `{"requestId":"<실제 추천 UUID>"}`를 보내 첫 요청의 `201`과 문자열 `savedOutfitId`를 확인한다(이미 같은 구성이 있으면 `409`). 같은 요청을 다시 보내 `409`와 저장 행 수 유지, 캘린더·추천 선택 불변을 확인한다. `calendarDate` 각각의 재요청, `calendarDate`↔`requestId` 교차 요청과 순서가 다른 같은 집합도 `409`인지 확인한다. 일부 의류만 겹치는 구성은 저장 가능하다.
4. 반환 ID에 표의 PUT을 보내 `204`·빈 본문을 확인한다. `GET /api/saved-outfits`로 실제 의류 구성 전체 교체와 목업·ID·`savedAt` 유지 여부를 확인한다. 자기 현재 구성을 그대로(순서 변경 포함) 보내면 `204`, 보존된 목업 ID 집합도 같은 다른 저장 코디와 실제 의류 집합이 같도록 보내면 `409`와 기존 구성·행 수 유지를 확인한다.
5. 삭제 전 `GET /api/calendar/2026-12-02`와 저장 목록에서 캘린더 구성·다른 저장 코디를 기록한다. 대상 ID에 DELETE를 **Body → none**으로 보내 `204`·빈 본문을 확인하고, 재삭제 `404` 및 목록에서 대상 제거를 확인한다.
6. DELETE 후 `GET /api/calendar/2026-12-02`와 월 조회 `GET /api/calendar?month=2026-12`를 다시 호출해 캘린더가 유지되는지 확인한다. 삭제 대상과 별개의 저장 코디·옷장 의류도 유지되는지 확인한다. GET에는 CSRF 헤더가 필요하지 않다.

7. 추천 선택 API를 같은 추천으로 다시 호출한 뒤 KST 오늘 캘린더만 해당 추천 구성으로 바뀌고, 저장 목록은 추가·수정되지 않으며 삭제한 저장도 복구되지 않는지 확인한다. 저장을 원하면 활성 캘린더 날짜로 POST를 별도 호출하고 기존 저장과 실제 의류·목업 ID 집합 조합이 다르면 `201`·전체 구성·새 ID, 같으면 `409`·저장 행 수 유지를 확인한다. DB 검증에서는 `source_request_id` 제거와 구성 FK가 `saved_outfits.outfit_id`를 참조하는지 별도로 확인한다.

확정된 추천 조회 경로는 `GET /api/outfits/today`뿐이며 과거 이력 조회는 이 계약에 포함하지 않는다. 011 이전 기존 row는 원래 항목 순서·목업 상세를 완전 복원할 수 없다. 011 적용 후 신규 추천은 목업을 포함한 항목 순서와 상세를 보존한다.

위 순서는 검증 절차이며 개발서버·FE에서 수행 완료했다는 기록이 아니다.

## 17. 홈 패션 클릭 추이 (미배포 로컬 계약)

`GET /api/fashion/trends` — `closet-service`(8081), 로그인·CSRF 불필요. `200` JSON, `Cache-Control: no-store`. 읽기 요청은 외부 API나 DB를 호출하지 않는다. 브라우저는 동일 오리진으로 요청하며 로컬 Vite는 이 경로만 8081로 프록시한다.

- 응답 계약은 `status`, `asOf`, `expiresAt`, `men.rising`, `women.rising`이다. `men.rising`과 `women.rising`은 각각 상승률 내림차순 최대 6개이며, 항목은 `{"keyword":"니트","changePercent":49.52}` 형태다. 양수 상승률만 포함하므로 정상 자료가 있어도 빈 배열일 수 있다. 최상위 `rising`과 `falling`은 폐지되었다.
- `men`은 남성의류 category `50000169`, `women`은 여성의류 category `50000167`의 쇼핑 클릭 추이다. 클릭 사용자의 성별(`gender`)로 나눈 결과가 아니며 상위 API 요청에 `gender` 필터를 보내지 않는다.
- 집계는 기존과 동일하게 일별(`timeUnit: date`) 14일 자료에서 직전 7일 대비 최근 완료 7일의 클릭 지수 평균 증감률을 계산한다. 각 주 7일이 모두 있어야 하며 이전 주 합계가 0인 후보는 제외한다. `asOf`는 최근 완료 7일의 마지막 날짜(KST), `expiresAt`은 성공 갱신 시각부터 24시간 뒤의 절대 만료 시각(UTC)으로 기존 TTL을 유지한다.
- `DISABLED`(설정에서 명시적으로 비활성), `PREPARING`(키가 없거나 정상 갱신 이력이 없음)은 두 날짜 필드가 `null`이며 `men.rising`과 `women.rising`이 모두 비어 있다. `STALE`은 만료 전 이전 순위, `EXPIRED`는 마지막 기준일·만료 시각과 두 빈 목록을 돌려준다. 홈은 HTTP `Date`와 `expiresAt`을 사용해 열린 화면에서도 만료 시 순위를 숨기고, 탭이 보이는 동안 5분마다 및 다시 보일 때 캐시만 조회한다. 조회 실패는 기존 만료 시각을 연장하지 않는다.
- 로컬 HTTP 실응답(`live-response.json`) 대조 결과: `status=READY`, `asOf=2026-12-03`, `expiresAt=2026-12-05T04:50:42.787739Z`, 남성의류·여성의류 각 6개였다. 첫 항목은 각각 `체크 셔츠`(86.0%), `셔츠 원피스`(40.51%)이며 위 계약과 일치한다. 이는 최신 로컬 코드·로컬 응답 검증이며 운영 배포 또는 운영 FE 연동 검증 완료를 뜻하지 않는다.
- 최신 리뷰 보완 계약: 상위 응답 형식이 정상이면 모든 후보의 이전 주 분모가 0이거나 일부 날짜가 누락되어 순위를 계산할 수 없어도 해당 카테고리의 `rising=[]`를 허용하고 상대 카테고리 결과는 유지한다. 최신 기준일이면 `READY`가 가능하다. 반면 malformed 응답·네트워크 실패는 양쪽을 함께 갱신하지 않고 기존 캐시를 유지하며, 만료 규칙은 그대로 적용한다. 이 보완은 로컬 코드에 반영했으며 남성만 빈 경우·여성만 빈 경우·양쪽 모두 빈 경우를 포함한 관련 백엔드 테스트 33개가 통과했다. 경계 사례는 모의 데이터로 검증했고, 위 실응답은 남녀 모두 순위가 있는 실제 조회 결과다.
- 응답 구조 변경은 breaking change이므로 FE·BE를 동시 전환해야 한다. 현재 운영 미배포 상태다.
- 운영 설정·활성화 조건은 [로컬 실행 가이드](LOCAL_SETUP.md#홈-패션-클릭-추이-226)를 참고한다.

## 남은 범위

- 목록 GET의 기본 조회와 DRAFT 제외는 사용자가 로컬 Postman에서 확인했다. 이는 배포 FE에서 목록·색상 필터·상세·삭제까지 연결해 검증한 결과는 아니다. 요청·응답 전문은 형식 예시다.
- 실제 ML의 crop Blob 응답 호환과 확정 이미지 보존 정책은 별도 확인 필요. confirm은 DB 상태만 바꾸며 Blob을 이동/복사하지 않는다.
