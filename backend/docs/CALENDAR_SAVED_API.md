# 캘린더·저장 코디·추천 기록 API (제안, 구현 전)

상태: **명세 초안 (2026-12-01)**. 팀 검토 후 구현 (구현 이슈 #108과 맞춰 정함). 코디 추천 선택 API([OUTFIT_API.md](OUTFIT_API.md), #103)가 오늘 `outfit_calendar`에 **쓰기만** 하고 읽는 API가 없어, FE 캘린더·저장 코디·추천 기록 화면이 아직 가짜 데이터로 돈다.

테이블 기준: 개발 DB 12/1 15:09 변경 반영 — 저장 코디는 `saved_outfits.outfit_id`로 가리키고(`id`는 내부 PK), 추천 출처(`source_request_id`)는 기록하지 않는다 (마이그레이션 008, #132).

## 0. 공통

- 서비스: `recommendation-service`(8082). 경로가 모두 `/api/outfits/**`라 Caddy 추천 경로 하나로 같이 간다
- 인증: `OUTFIT_API.md` 1절과 같음. 로그인 쿠키(`JSESSIONID`) + 값을 바꾸는 요청(POST·PUT·DELETE)은 `X-CSRF-TOKEN`. 본인 데이터만
- 응답: `Cache-Control: no-store`, 오류 본문 `{"code":"..."}`
- id는 모두 **문자열** (bigint, UUID). 날짜는 `YYYY-MM-DD`, **서울 기준**. 시각은 ISO 8601(+09:00)
- 옷 표시 정보 `ItemRef`는 추천 응답의 `items[]`와 같은 모양:

```json
{ "id": "42", "name": "블랙 니트", "category": "상의", "sub_category": "니트", "color": "블랙",
  "color_hex": "#1E2235", "preview_url": "/api/closet/preview?id=42", "deleted": false }
```
- `deleted`: 옷장에서 지운 옷(`disp_yn='N'`)도 지난 기록에는 남아 있으므로 표시만 흐리게 하라는 뜻. `preview_url`은 지운 옷이면 `null`

| 공통 오류 | 코드 |
| --- | --- |
| 400 | `INVALID_REQUEST` (형식·범위 오류) |
| 401 | `AUTH_REQUIRED` |
| 403 | `FORBIDDEN` (CSRF) |
| 404 | `NOT_FOUND` (없거나 남의 것) |
| 503 | `DB_UNAVAILABLE` |

## 1. 캘린더 (입은 기록 + 입을 계획)

테이블: `outfit_calendar`(사용자·날짜당 보이는 행 1개) + `outfit_calendar_items`. **오늘까지는 입은 기록, 내일부터는 입을 계획**으로 같은 테이블을 쓴다 (FE `Hist`·`Plan`).

### 1-1. 기간 조회 — `GET /api/outfits/calendar?from=2026-12-01&to=2026-12-31`

- `from`·`to` 필수, `from ≤ to`, 최대 62일 (한 달 화면 + 앞뒤 주)
- 200:
```json
{ "days": [
    { "date": "2026-12-01", "items": [ItemRef, …] },
    { "date": "2026-12-05", "items": [ItemRef] } ] }
```
- 기록이 있는 날만, 날짜 오름차순. `items`는 그날 넣은 옷 전체 (달력 칸의 대표 상의 1벌·아래 카드 2벌처럼 줄여 보여 주는 것은 FE 표시 규칙)

### 1-2. 하루 넣기·바꾸기 — `PUT /api/outfits/calendar/{date}`

```json
{ "item_ids": ["42", "51", "77"] }
```
- 그날 기록이 없으면 만들고, 있으면 옷 구성을 **통째로 교체** → 204
- `item_ids`: 1~10개, 중복 없이, 모두 본인의 `CONFIRMED`·`disp_yn='Y'` 옷 (아니면 400 `INVALID_ITEMS`)
- `date`: 오늘 기준 −365일 ~ +60일 (아니면 400)
- 추천 선택(`PUT /api/outfits/{requestId}/selection`)이 오늘 날짜를 바꾸는 것과 같은 행을 쓴다. 나중에 쓴 쪽이 이김

### 1-3. 하루 지우기 — `DELETE /api/outfits/calendar/{date}` → 204

- 행을 지우지 않고 `disp_yn='N'` (기록 보존). 없으면 404

## 2. 저장 코디

테이블: `saved_outfits` + `saved_outfit_items`. 사용자가 저장 버튼을 누를 때만 저장한다 (추천 선택은 저장 코디에 쓰지 않음, FE `Saved`). 밖으로 보이는 ID는 **`outfit_id`**.

### 2-1. 목록 — `GET /api/outfits/saved?limit=20&before=<id>`

- 최신 저장 순. `limit` 1~50(기본 20), `before`는 다음 쪽 불러오기용(이 `outfit_id`보다 오래된 것)
- 200:
```json
{ "outfits": [ { "outfit_id": "15", "saved_at": "2026-12-01T09:12:00+09:00", "items": [ItemRef, …] } ],
  "next_before": "9" }
```
- 다음 쪽이 없으면 `next_before: null`

### 2-2. 저장 — `POST /api/outfits/saved`

```json
{ "item_ids": ["42", "51"] }
```
- 201 `{"outfit_id":"16"}`. **옷 구성이 같은 저장 코디가 이미 있으면** 새로 만들지 않고 200 `{"outfit_id":"15"}` (FE '저장했어요' 표시와 같은 규칙)
- `item_ids` 규칙은 1-2와 같음. 코디 행과 구성 의류는 한 트랜잭션으로 저장

### 2-3. 삭제 — `DELETE /api/outfits/saved/{outfit_id}` → 204

- 테이블에 숨김 칸이 없어 실제로 지운다 (`saved_outfit_items`는 CASCADE)

## 3. 추천 기록

테이블: `outfit_recs`(+ `selected_yn`) + `outfit_recs_items`.

### 3-1. 목록 — `GET /api/outfits/history?from=2026-11-01&to=2026-12-01`

- `from`·`to` 필수, 최대 62일, 최신 순
- 200:
```json
{ "recommendations": [
    { "request_id": "123e…", "style": "미니멀", "recommended_at": "2026-12-01T08:40:00+09:00",
      "selected": true, "items": [ItemRef, …] } ] }
```
- `style`: 고른 스타일, 고르지 않았으면 `null`. `selected`: 그날 고른 코디인지

## 4. 옷장 응답에 붙이면 좋은 값 (closet-service, 선택)

FE `Item`에 있는데 서버가 아직 안 주는 값. 위 테이블에서 계산할 수 있다.

| 칸 | 뜻 | 계산 |
| --- | --- | --- |
| `last_worn` | 마지막으로 입은 날 (오늘까지) | `outfit_calendar` 보이는 행 중 오늘 이하 최대 날짜 |
| `rec_count` | 추천에 들어간 횟수 | `outfit_recs_items` 개수 |
| `tidy_status` | AI 사진 정리 상태 (`NONE`·`PENDING`·`RUNNING`·`DONE`·`FAILED`) | `closet_items.tidy_status` (#111) |

`GET /api/closet/items`(목록)·`GET /api/closet/items/{id}`(상세)에 추가. 목록이 느려지면 상세에만.

## 5. 우선순위 제안

1. **1-1 캘린더 조회** — 추천을 고르면 이미 기록되므로 보여 주기만 하면 됨
2. 1-2·1-3 캘린더 넣기·지우기 (입을 계획)
3. 2 저장 코디
4. 3 추천 기록, 4 옷장 값

DB 변경 없음 (#103의 005~007 + #132의 008 그대로). 1-2 동시 수정은 `(user_id, outfit_date) WHERE disp_yn='Y'` 고유 인덱스로 막고, 추천 선택과 같은 잠금 순서를 쓴다.
