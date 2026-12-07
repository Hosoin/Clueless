# ML API 연동 가이드 (Spring Boot 백엔드용)

> 상태: **제안**. ML 담당이 작성한 연동 방식 초안입니다. 백엔드 구조는 백엔드 담당이 최종 결정합니다.
> API 명세: [`openapi.json`](openapi.json) (FastAPI 코드에서 자동 생성. Swagger Editor나 springdoc/openapi-generator로 열 수 있음)

## 1. 역할 나누기

```
[웹·앱] ──► [Spring Boot]  로그인, 옷장·코디·평가 DB, 이미지 저장, 권한
                 │  (서버 사이에서만, X-API-Key)
                 ▼
            [ML API (Python)]  옷 분석, 코디 추천. 상태(DB)를 갖지 않음
```

- **ML API는 상태가 없습니다.** 옷장 데이터를 저장하지 않고, 요청마다 받은 값으로 계산만 합니다. 저장은 모두 백엔드 책임입니다.
- **웹·앱은 ML API를 직접 부르지 않습니다.** 키를 앱에 넣으면 노출되므로 백엔드만 호출합니다.

## 2. 호출 흐름

**옷 등록**
1. 앱 → 백엔드: 사진 업로드 (앱에서 긴 변 1024px 정도로 줄여 올리면 업로드가 빨라짐. 결과는 같음)
2. 백엔드 → ML `POST /v1/garments/analyze` (multipart `image`, VM에서 약 1초)
3. ML이 크롭(WebP)을 Blob `closet-drafts`에 올리고 응답에 경로 `crop_blob`(예: `closet-drafts/3f2a….webp`)만 준다. 백엔드는 응답을 "임시 분석 결과"로 보관하고 앱에는 미리보기 SAS 링크를 준다 (`embedding`은 앱에 보내지 않음)
4. 앱: 확인 카드에서 사용자가 수정 (`needs_review`, `color_name.needs_review`, `sleeve.needs_review`가 true면 선택을 요구)
5. 앱 → 백엔드: 확정값 저장 (3절 표)
- 여러 장(예: 처음 옷장 채우기 100장)은 한 장씩 차례로 부르면 됨 (100장 약 30초). ML 서버는 요청을 하나씩 처리하므로 동시에 많이 보내도 빨라지지 않음

**코디 추천**
1. 앱 → 백엔드: "오늘 코디" (+ 꼭 넣을 옷 id)
2. 백엔드: 사용자 옷장에서 옷 목록(id, 확정 카테고리, 벡터, 세부·소매·태그)을 모아 ML `POST /v1/outfits/recommend`
   - 옷마다 `meta`에 `closet_items.meta_json`(분석 응답을 저장한 것)을 그대로 넣으면 벡터·색 비율·소매는 따로 꺼내지 않아도 됨. 세부 종류(`subcategory`)는 DB의 `sub`를 보냄 (날씨 판단에 필요)
   - 날씨: `forecast`에 백엔드 `GET /api/weather` 응답을 그대로 (또는 `weather`로 직접, `location`이면 ML이 기상청 호출). 셋 다 없으면 날씨 없이 추천
3. 백엔드: 응답(옷 id 목록, 점수, 근거)에 이미지 URL을 붙여 앱에 전달, 추천 기록 저장 (`model_version` 포함)
4. 앱 → 백엔드: 좋아요·싫어요·입을래요 → 평가 저장 (추천 id와 연결)

**가상 피팅 (아바타에 코디 입히기)**
1. 앱 → 백엔드 `POST /api/outfits/fitting` (코디 옷 + 칸 + 아바타 성별): 사용자가 "입혀 보기"를 누를 때만. 1장 15~20초, 약 65~80원(옷 3벌 기준)
2. 백엔드(BE #179): 내 옷·기본 옷(`mock:`) 확인 → 같은 조합(마네킹·옷·칸·사진 경로, 백엔드가 ML을 부르기 **전에** 계산한 키)을 전에 만들어 `passed`였으면 저장한 사진을 바로 → 아니면 작업 표(`outfit_fittings`)에 넣고 `jobId` 응답. 앱은 3초마다 상태 확인
3. 백엔드 작업자(`FittingWorker`)가 하나씩 ML `POST /v1/outfits/fitting` (JSON, 아래). 옷 사진은 10분 읽기 SAS 링크 (정리 끝난 옷은 정리 사진, 기본 옷은 `mockups/v1/…`). 옷 사진을 정리 중이면 최대 5분 기다림. **응답 대기 150초**
4. 응답 `image_webp_base64`(세로 1024x1536 WebP)를 `closet-images/fittings/{user}/{jobId}-{token}.webp`에 저장 → 앱은 `GET /api/outfits/fitting/{jobId}/image`. `passed`가 false(색이 원본과 다름)면 보여 주되 같은 코디 재사용에는 쓰지 않음
5. 오류: 429(생성 한도) → 시도로 세지 않고 다시 대기, 그 밖(400·502·503·시간 초과) → 3번까지 재시도 후 `FAILED`
6. 생성 한도: 피팅 전용 배포 `FITTING_DEPLOYMENT=gpt-image-25-fitting`(sunburst 4단위, 1분 약 4장)과 옷 사진 정리 `AOAI_DEPLOYMENT=gpt-image-25-flare`(flare 4단위)로 나눔 (12/3 VM 적용)

```json
POST /v1/outfits/fitting
{ "avatar": "male",
  "items": [
    { "id": 12, "slot": "top", "category": "상의", "subcategory": "니트", "color": "베이지", "sleeve": "긴팔", "print": "무지", "fit": "오버핏",
      "image_url": "https://st1jocluelesskrc.blob.core.windows.net/closet-images/items/4/12.webp?sv=…" },
    { "id": 20, "slot": "bottom", "category": "하의", "subcategory": "슬랙스", "color": "블랙", "image_url": "https://…/items/4/20.webp?sv=…" } ] }
```
- `avatar`: `female`(기본) / `male`. `items`: 1~5벌, 하의나 원피스가 꼭 있어야 함, 상의는 2벌까지. `slot`은 선택. 프론트 줄의 칸(`top`·`mid`·`jacket`·`outer`·`bottom`)으로 겹치는 순서를 정함 (재킷 위 코트처럼 같은 종류가 두 벌일 때). 추천 응답에는 칸이 없음.
- **`role` (선택, 12/3): 추천 응답 `roles`의 값(`이너`·`겉`)을 그 옷에 그대로.** 상의 레이어드·걸친 상의·원피스 + 이너 코디에서 상의의 안·밖을 이걸로 정함 (`slot`보다 우선)
  - 이너 + 겉 상의 → 이너가 안, 겉 상의는 그 위 (덧입기·아우터보다 안). 셔츠가 이너면 사진대로 잠근 채
  - 겉 상의만 있음 (걸친 상의, 원피스 + 걸친 상의) → 재킷 자리. **셔츠·블라우스면 앞을 열어 입혀 안의 옷이 보이게 (f4)**. 재킷이 같이 있으면 재킷 안
  - 이너 상의 + 원피스 (원피스 + 이너) → 원피스 안
  - `role`이 없으면 상의 2벌의 칸이 없거나 같을 때 추측: 니트·맨투맨·후드가 겉 / 티셔츠 + 셔츠·블라우스면 걸친 셔츠 / 그 밖은 소매가 짧은 쪽이 겉(긴팔 위에 반팔·나시). 니트 위 걸친 셔츠, 원피스 + 이너, 원피스 + 걸친 셔츠(열기), 긴팔 셔츠 위 반팔 티는 `role`이 있어야 맞음
  - 400: 상의 3벌 이상, 하의·원피스 2벌, 상의가 아닌 옷끼리 같은 칸. 원피스·하의의 칸은 보지 않음
  - **백엔드(#179):** `role`을 받아 그대로 넘기고, 상의끼리의 칸 중복은 막지 않기 (ML이 나눔)
- `fit`(슬림·레귤러·루즈·오버핏)은 있으면 반영, 없으면 사진 그대로. `sleeve`·`print`·`subcategory`가 정확할수록 결과가 사진과 비슷함
- `cache_key` = SHA-256 앞 32자 of `"{prompt_version}|{quality}|{avatar}|" + ",".join(정렬된 "옷id:사진경로:핏" + (role이 있으면 ":이너"·":겉"))` (사진경로는 링크에서 `?` 앞 경로, 핏이 없으면 빈 칸). 백엔드가 같은 식으로 미리 계산해 저장된 사진을 찾을 수 있음 (`prompt_version`·`quality`는 응답에 옴, 지금 `f4`·`low`. f3부터 아우터 아래 다른 상의가 있으면 아우터를 열어 입혀 안의 옷이 보이게 함, f4부터 걸친 셔츠·블라우스도 열어 입힘. 버전이 바뀌면 키가 모두 바뀜)
- 아우터 기장 (f4, 12/4): 아우터 사진에서 **기장 ÷ 소매 길이**를 재서(소매 끝 = 손목 조금 아래) 마네킹 위 밑단 높이를 정하고, 프롬프트에 몸 기준 말("knee-length: the hem ends just above the knees" 등)로 넣음. 긴 코트가 짧게 나오던 것을 줄이고, 재킷은 그대로 짧게. 배경이 섞여 못 재면 예전처럼 사진 그대로. 긴 코트가 정강이를 덮으면 `colors`에서 하의 `shin` 검사를 빼고(코트 색을 재서 늘 실패하던 것) 나머지로 `passed`를 정함. 요청·응답 모양은 그대로, 백엔드 할 일 없음

## 이름 기준 (앱 화면 = 공식)

API의 모든 이름은 **프론트 `frontend/src/data/seed.ts`와 같아요**: 종류(`CATS` 5개, 덧입기 포함), 세부 종류(`SUBS`), 색(`COLORS` 18개), 무늬(`PATTERNS`), 스타일(`STYLES`).
- 분석 응답은 이 이름으로 나오고, 추천 요청도 이 이름으로 보내면 됩니다 (ML 내부 학습 이름과의 변환은 `ml/ml/vocab.py`).
- 모델이 구분하지 못하는 프론트 세부 종류(맨투맨·와이드 팬츠·카고 팬츠·레깅스·점퍼·셔츠/니트 원피스·뷔스티에)는 가까운 것으로 제안하고, 사용자가 확인 카드에서 고릅니다.
- `seed.ts` 목록이 바뀌면 `ml/ml/vocab.py`도 같이 고쳐야 합니다.

## 3. 데이터 저장 (백엔드 테이블 명세서 1안: `user_info`, `closet_items`)

**`POST /v1/garments/analyze` 응답 → `closet_items`**

| ML 응답 | 저장 위치 |
| --- | --- |
| `category.name` (상의·덧입기·하의·아우터·원피스) | `category` 기본값 (사용자 확인 후 확정) |
| `color_name.name` | `color` 기본값 |
| `style.tags` (1~2개, 강한 순) | `styles` 기본값 (사용자가 고치거나 비울 수 있음) |
| `subcategory.name` (티셔츠·후드·데님·스커트·카디건 …) | `subcategory` 기본값. 사용자가 `category`를 바꾸면 비우고 다시 고르게 함 |
| `print.name` (무지·스트라이프·체크·도트·플라워·프린트) | `meta_json`에 보관. 앱 `pattern` 기본값으로 쓸 수 있음 (closet_items에는 무늬 칸이 없음) |
| `crop_blob` (`closet-drafts/<id>.webp`) | 저장 확정 때 백엔드가 `closet-images/items/{user}/{item}.webp`로 복사 → `image_blob`(파일 키). `closet-drafts`는 1일 뒤 자동 삭제라 그대로 두면 됨. `meta_json`에는 넣지 않음 |
| `crop_png_base64` | Blob 설정이 없는 로컬 개발에서만 옴 (그때는 `crop_blob`이 null) |
| **나머지 응답 전체** (`crop_blob`·`crop_png_base64` 뺀 것) | `meta_json` 그대로. 아래 칸이 들어 있어야 추천이 다 됨 |

`meta_json`에 꼭 남아야 하는 칸 (추천 요청에 다시 씀):

| `meta_json` 안의 칸 | 쓰는 곳 |
| --- | --- |
| `embedding` (512개 숫자, 약 5KB) | 추천 요청의 `embedding` → 궁합 점수·세밀한 스타일 점수. 없으면 그 옷은 궁합에서 빠짐 |
| `sleeve.name` | 추천 요청의 `sleeve` → 레이어드 추천 (겉옷 소매 ≤ 이너 소매) |
| `model_versions.embedding` | 이 값이 바뀌면 그 사용자 옷의 `embedding`을 다시 계산해야 함 (`/ready`가 현재 버전을 알려줌) |
| `style.scores`, `category_candidates`, `colors` | 모델 정확도 측정(제안값 vs 확정값), 색 견본 |

- 사진 없이 수동 입력한 옷은 `meta_json`이 NULL → 추천 요청에 `embedding: null`. 사용자가 고른 `styles`로 스타일 점수를 대신함
- 지금은 `meta_json` 안의 벡터로 충분합니다. 나중에 "비슷한 옷 찾기"를 DB에서 빠르게 하려면 pgvector `vector(512)` 칸을 따로 둡니다.

**스타일 6개 코드 (명세서에서 미확정 → ML 제안)**
- `미니멀`, `클래식`, `스트리트`, `캐주얼`, `페미닌`, `스포티` (ML 응답·요청이 이 한글 이름을 씀. 영문 코드로 바꾸려면 ML·백엔드가 같이 바꿈)
- 같은 코드를 `closet_items.styles`, `user_info.preferred_styles`, 추천 요청의 `style`/`style_weights`에 씁니다.
- 옷장 "캐주얼" 필터는 `styles`에 `미니멀`·`클래식`·`캐주얼` 중 하나가 있는 옷 (캐주얼 점수 = max(미니멀, 클래식)이라서)

**`POST /v1/outfits/recommend` 요청 만들기**

| 요청 칸 | 가져올 곳 |
| --- | --- |
| `items[].id` | `closet_items.id` (숫자 그대로 가능, 응답 id는 문자열) |
| `items[].category`, `subcategory`, `tags`, `styles` | `closet_items` 같은 이름 칸 |
| `items[].sleeve` | `meta_json.sleeve.name` (없으면 생략) |
| `items[].color` | `closet_items.color` (대표색) |
| `items[].colors` | `meta_json.colors` (분석 응답의 색과 면적 비율. 수동 등록 옷은 생략 → 대표색 하나로 계산) |
| `items[].embedding` | `meta_json.embedding` (없으면 null) |
| `style` | 사용자가 추천 화면에서 고른 스타일 (없으면 생략) |
| `style_weights` | `style`이 없을 때 `user_info.preferred_styles`를 같은 비중으로 (예: `{"스트리트": 0.5, "캐주얼": 0.5}`) |
| `fill_mockups` | 옷이 부족하면 빈 칸을 기본 목업 옷으로 채우기 (기본 `false`). 아래 "목업 채우기" 참고 |
| `sex` | `user_info.sex` (`MALE`·`FEMALE`, 없으면 생략). 목업 채우기에만 씀: `MALE`이면 원피스·스커트·블라우스·레깅스 목업을 넣지 않음 |

- **색 궁합:** 옷마다 면적 15% 이상인 색끼리 규칙표(무채색·같은 계열 +, 보색 충돌 −)로 점수를 내서 `score_parts.color`(0.5 = 중립)에 반영합니다. 흰색·민트 셔츠처럼 여러 색인 옷은 민트 부분의 궁합도 면적만큼 따집니다. 보조색을 다른 옷과 맞추면 "민트 포인트 색을 맞췄어요." 근거가 붙습니다. 규칙표는 초안이라 가중치를 낮게(0.3) 시작합니다.

- 원본 사진은 보관하지 않고 크롭(배경 제거본)만 보관하면 얼굴 등 개인정보가 줄어듭니다.

**추천 점수와 날씨 규칙 (ML 안에서, 요약)**
- 순서: 후보 조합(규칙) → 날씨로 거르기 → 점수 → 다양성 → 상위 `k`개 + 근거(`reasons`)
- 점수 = 궁합 ×1.0 + 취향(스타일) ×1.0 + 색 ×0.3 + 트렌드 ×0.2 + 날씨 ×0.5 (`score_parts`에 각각)
- 날씨로 거르기: 옷 종류·소매별 체감온도 범위(`WARM_RANGE`)를 크게 벗어난 옷이 든 코디, 체감 18°C 미만인 날 겉옷(재킷·코트·패딩·점퍼) 없는 코디(12/7에 10 → 18°C: 겨울 낮에도 겉옷이 들어가게), 더운 날(25°C 이상) 긴팔 상의 코디. 남는 코디가 없으면 더운 날 규칙 → 범위 규칙 순서로 풀고, **추운 날 겉옷 규칙은 끝까지 지킴**
- 니트는 소매로 나눔: 반팔 14~25°C, 긴팔 −15~19°C (소매를 모르면 긴팔). 여름 반팔 니트는 빠지고, 봄·가을엔 괜찮음
- 일교차 10°C 이상 + 겉옷이 필수는 아닌 날(체감 18°C 이상): 카디건·재킷 등 겉옷이 없는 코디 감점, 있으면 "벗기 쉬운 겉옷" 근거
- 비·눈: 밝은 색 하의·원피스 감점. 트렌드: 네이버 데이터랩 최근 28일 관심 증가(`ml.trend`가 하루 한 번 파일 생성, 없거나 14일 지나면 0)
- 소재(린넨·플란넬 등)는 아직 안 봄 (ML이 소재를 아직 분류하지 않음)

**옷 사진 정리 `POST /v1/garments/tidy` — 사용자가 고른 색 (12/3)**
- 요청에 `photo_color`(분석이 사진에서 고른 색, `closet_items.meta_json.color_name.name`)를 함께 보내면, `color`(사용자가 확인 카드에서 고른 색)와 다를 때 **그 색으로 바꿔 그리고**(프롬프트에 색 바꾸기) **그 색 기준으로 검사**: 흑백 모양 유사도 ≥ 0.70 + 결과 색의 이름이 사용자 색이거나 결과가 원본보다 사용자 색(앱 견본)에 가까워짐. 같거나 `photo_color`가 없으면 지금 기준(원본 크롭과 유사도 ≥ 0.70, 색 차이 ≤ 25). 유사도는 원본을 0·90·180·270도로 돌려 본 것 중 가장 높은 값(눕혀 찍은 사진). 12/7에 유사도 0.75 → 0.70, 회전 비교, 색 기준 완화(주말 실사용 실패 9벌 중 결과가 멀쩡했던 옷들)
- 응답 모양은 그대로 (`passed`가 위 기준). 로그 `tidy` 이벤트에 `recolored`
- 실패 원인 기록 (12/3): 요청에 `item_id`(옷 id, 선택, 64자 이하)를 함께 보내면 로그에만 남김. 로그 `tidy`·`tidy_failed` 이벤트에 옷 정보(`item_id`·`category`·`subcategory`·`color`·`photo_color`·`sleeve`·`print`, 예전 캡처를 다시 잘랐는지 `recropped`)와 실패 이유 `reasons`(`similarity` 모양이 다름, `color` 색이 다름, `recolor` 고른 색으로 안 바뀜, 통과면 빈 목록)를 남김. 사진·링크·키는 남기지 않음. **백엔드 할 일(선택):** 정리 요청에 `item_id` 추가
- Azure 연결 끊김 (12/3): Azure가 응답 없이 연결을 끊으면(RemoteDisconnected 등) 옷 정리·피팅 모두 **500이 아니라 502** (전엔 500이 나고 로그도 안 남았음). 로그 `tidy_failed`·`fitting_failed`에 원인 이름 `error`(예: `RemoteDisconnected`, `HTTPError`, `URLError`). 백엔드는 지금처럼 502면 잠시 뒤 다시
- 아바타용 투명 PNG 뺌 (12/4): 응답에서 `avatar_png_base64` 칸이 없어짐 (응답 크기 중앙 약 420KB → 40KB). 백엔드는 #167부터 이 칸을 읽지 않으므로 할 일 없음. 나머지 칸은 그대로

**목업 채우기 (`fill_mockups: true`, 이슈 #154)**
- 목업: Blob `closet-images/mockups/v1/{top|bottom|outer|dress|layer}/{세부}_{white|black}.webp` (24종 × 화이트 `#FFFDF7`·블랙 `#222222`, 목록은 같은 폴더 `manifest.json` = `ml/mockups.py`). 덧입기 목업은 채우기에 쓰지 않음
- 순서: 사용자 옷만으로 된 코디를 먼저 고르고, **날씨에 맞는 코디가 `k`개보다 적을 때만** 빈 칸을 목업으로 채운 코디를 뒤에 붙임. 옷이 충분하면 응답이 `false`일 때와 같음
- 목업이 든 코디는 목업 1벌당 0.3 감점 (사용자 옷이 많이 든 코디 먼저). 목업 색(화이트·블랙)은 색 트렌드에 넣지 않고, 같은 코디 옷과 밝기 차이가 클수록 +0.2 × 대비 (어두운 니트엔 화이트, 흰 셔츠엔 블랙). 사용자 옷이 1벌이라도 있으면 그 옷이 꼭 들어가고, 옷장이 비면 목업만으로 된 코디
- 성별: `sex`가 `MALE`이면 여성 옷 목업(블라우스·스커트·레깅스·원피스·셔츠 원피스·니트 원피스)을 빼고 채움 (30벌). 없으면 전부(42벌). 사용자가 등록한 옷은 성별과 상관없이 그대로 씀
- 목업은 벡터를 쓰지 않음 (선 그림이라 모델이 잘 못 읽음): 궁합은 사용자 옷끼리만, 스타일은 세부 종류별 태그(`manifest.json`의 `styles`)로
- 응답: `items`에 `"mock:…"` id가 섞이고, 그 옷 정보는 `mockups`에. 사용자 옷만이면 `mockups: []`

```json
{"items": ["12", "mock:bottom/denim_black", "mock:outer/padding_white"], "template": "상의+하의+아우터",
 "reasons": ["옷장에 없는 칸(하의·아우터)은 기본 옷으로 채웠어요.", "요즘 찾는 사람이 늘고 있는 패딩이 들어 있어요.", "체감 3°C라 따뜻한 겉옷을 넣었어요."],
 "mockups": [{"id": "mock:bottom/denim_black", "key": "mockups/v1/bottom/denim_black.webp", "category": "하의", "subcategory": "데님", "color": "블랙", "hex": "#222222"},
             {"id": "mock:outer/padding_white", "key": "mockups/v1/outer/padding_white.webp", "category": "아우터", "subcategory": "패딩", "color": "화이트", "hex": "#FFFDF7"}],
 "score": 1.759, "score_parts": {"compat": 0.5, "taste": 0.883, "color": 0.75, "trend": 0.6136, "weather": 1.0}, "roles": {}}
```
- 백엔드 (BE #174, 12/3 배포 완료): ① 응답 검사에서 `mock:` id는 같은 코디의 `mockups`에 있고 id·경로·종류·hex가 맞을 때만 통과 ② `GET /api/closet/mockup?key=mockups/v1/…webp`로 로그인한 누구나 목업 사진 ③ 앱 응답 `items`에 목업도 순서대로 (`"mock": true`, `preview_url` = 위 주소) ④ 요청에 `k: 5`, `fill_mockups: true` ⑤ 요청에 `sex`(`user_info.sex`, 없으면 생략). 오늘 이미 보여 준 코디는 `outfit_recs.mockups`(사용자 옷 + 목업 id)로 비교해 건너뜀. 기본 옷은 가상 피팅에도 그대로 씀(BE #179)
- 프론트: 목업 옷에 "기본 옷" 표시, 눌러도 옷장 상세로 가지 않게

**⚠️ 사진 보관:** `crop_blob`은 `closet-drafts`(1일 뒤 자동 삭제)에 있으므로, 확정 때 `closet-images`로 복사하고 `image_blob`을 바꿔야 등록한 옷 사진이 남습니다.

## 4. Spring Boot 쪽 구성 제안

외부 스킬([layered-architecture](https://github.com/rrezartprebreza/spring-boot-skills), [spring-boot-engineer](https://github.com/Jeffallan/claude-skills))의 규칙 중 이 연동에 해당하는 것만 골랐습니다.

```
controller/   GarmentController, OutfitController   ← HTTP만. @Valid, 응답 DTO
service/      GarmentService, OutfitService          ← 흐름 조율, @Transactional
client/       MlClient                               ← ML API 호출만 여기서 (타임아웃·재시도·오류 변환)
repository/   GarmentRepository …                    ← 데이터 접근만
config/       MlProperties (@ConfigurationProperties("ml"))
```

- **ML 호출은 `MlClient` 한 곳에서만.** 컨트롤러나 서비스가 URL을 직접 다루지 않게 합니다. 배포 때 주소만 바꾸면 됩니다.
- **설정은 환경변수로:** `ml.base-url`, `ml.api-key`(= ML 쪽 `ML_API_KEY`). `application.yml`에 실제 키를 쓰지 않습니다.
- **타임아웃:** 분석은 CPU에서 수 초가 걸릴 수 있음 (맥 GPU 약 1초, 배경 제거가 대부분). 연결 3초, 읽기 30초 정도로 시작해 측정 후 조정.
- **오류 변환:** ML의 400/413/422(잘못된 이미지·입력)는 사용자에게 안내, 401은 설정 오류, 5xx·타임아웃은 "잠시 후 다시" + 로그.
- **엔티티를 그대로 응답하지 않기:** 응답 DTO(record)로 매핑. 특히 `embedding`은 앱 응답에 넣지 않습니다.
- **헬스 체크:** Actuator 헬스에 ML `/ready`를 넣으면 ML이 내려갔을 때 바로 보입니다.

## 5. 띄우기

**서비스 (Azure VM, docker compose):** 백엔드·DB와 같은 compose 파일에 `ml` 서비스를 추가합니다. 백엔드는 `http://ml:8000`으로 부르고, 8000번은 외부에 열지 않습니다 (`ports` 없이).

```yaml
  ml:
    build: ./ml
    environment:
      ML_API_KEY: ${ML_API_KEY}        # 백엔드 ml.api-key와 같은 값 (.env, Git에 올리지 않음)
      BLOB_DRAFTS_URL: ${BLOB_DRAFTS_URL}  # https://st1jocluelesskrc.blob.core.windows.net/closet-drafts
      BLOB_DRAFTS_SAS: ${BLOB_DRAFTS_SAS}  # closet-drafts 쓰기 전용 SAS (.env, Git에 올리지 않음)
      AOAI_ENDPOINT: ${AOAI_ENDPOINT}  # 옷 정리·가상 피팅 (Azure OpenAI gpt-image). 없으면 이 두 기능만 503
      AOAI_KEY: ${AOAI_KEY}
      AOAI_DEPLOYMENT: ${AOAI_DEPLOYMENT}  # gpt-image-25-flare (옷 정리, gpt-image-2.5-flare, 1분 4장)
      FITTING_DEPLOYMENT: ${FITTING_DEPLOYMENT}  # gpt-image-25-fitting (피팅, gpt-image-2.5-sunburst, 1분 4장). 비우면 AOAI_DEPLOYMENT
    volumes:
      - ./ml/weights:/app/weights:ro   # Release 가중치 + 팀 내부 공유 가중치(소매·색·스타일)
    mem_limit: 3g                      # ML 서버 약 1GB. 넘치면 ML만 정리되고 백엔드·DB는 지킴
    restart: always
```

- 가중치: `gh release download ml-weights-v0.1`, `ml-weights-v0.2`로 공개분을 받고, `sleeve_probe.pt`·`color_probe.pt`·`style_probe.pt`·`subcat_probe.pt`·`print_probe.pt`·`garment4_mlp_real.pt`·`color_probe_real.pt`는 가진 팀원이 VM의 `ml/weights/`로 복사
- 가상 피팅 마네킹: `mannequin_female.png`·`mannequin_male.png`(Git·Release에 없음, 가진 팀원이 VM의 `ml/weights/`로 복사). 없으면 피팅만 503
- 도커 없이 VM에 직접 설치하는 방법(예비용)은 [`ml/deploy/README.md`](../../ml/deploy/README.md)

**개발용 (내 컴퓨터):**

```bash
cd ml && uv sync && gh release download ml-weights-v0.1 -R Hosoin/Clueless -D weights && gh release download ml-weights-v0.2 -R Hosoin/Clueless -D weights
ML_API_KEY=dev-key uv run uvicorn ml.api:app --port 8000
# 또는 컨테이너: docker build -t clueless-ml . && docker run -p 8000:8000 -v "$PWD/weights:/app/weights:ro" -e ML_API_KEY=dev-key clueless-ml
```

Spring 쪽 `ml.base-url=http://localhost:8000`(compose 안에서는 `http://ml:8000`), `ml.api-key`=ML 쪽 `ML_API_KEY`와 같은 값.

## 6. 바뀌면 알려야 하는 것

- `openapi.json`이 바뀌면 (응답 칸 추가·변경) ML 담당이 PR에 적고 백엔드 담당에게 공유
- `model_versions.embedding`이 바뀌는 배포는 벡터 재계산 계획과 함께
