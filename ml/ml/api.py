"""ML 추론 API (Spring Boot 백엔드가 호출). 모델은 서버 시작 때 한 번만 올린다.

실행: uv run uvicorn ml.api:app --host 0.0.0.0 --port 8000
문서: http://localhost:8000/docs (요청·응답 형식 자동 생성)

- /health: 살아 있는지 (컨테이너 liveness), /ready: 모델이 올라와 요청을 받을 수 있는지 (readiness)
- ML_API_KEY 환경변수를 설정하면 /v1/* 요청은 X-API-Key 헤더가 같아야 한다 (백엔드만 호출)
- 요청마다 한 줄 JSON 로그(경로·상태·지연 시간, 예측 요약). 사진·벡터·개인정보는 남기지 않는다
"""

import base64
import io
import json
import logging
import os
import secrets
import threading
import time
import urllib.error
import urllib.request
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from functools import lru_cache
from typing import Literal
from urllib.parse import urlsplit

import numpy as np
from fastapi import APIRouter, Depends, FastAPI, Form, Header, HTTPException, Request, UploadFile
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from ml import blob, fitting, tidy
from ml.garment import PROBE, STYLES, GarmentClassifier, style_scores
from ml.mockups import fill_items, is_mockup
from ml.vocab import to_front, to_internal
from ml.recommend import Recommender, recommend
from ml.trend import load_trend
from ml.weather import get_weather, weather_from, weather_from_backend
from ml.settings import API_KEY, BLOB_DRAFTS_URL

MAX_BYTES = 10 * 1024 * 1024  # 업로드 최대 10MB
MAX_SIDE = 2048  # 긴 변이 이보다 크면 줄여서 처리 (메모리·속도 보호)
Image.MAX_IMAGE_PIXELS = 40_000_000  # 압축 폭탄 방지: 4천만 화소 넘는 이미지는 열지 않음

MAX_CLOSET = 500  # 추천 요청 한 번에 받는 옷 수 상한
EMB_DIM = 512


@lru_cache(maxsize=1)
def get_classifier() -> GarmentClassifier:
    return GarmentClassifier()


@lru_cache(maxsize=1)
def get_recommender() -> Recommender:
    return Recommender()


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    get_classifier()  # 서버 시작 때 모델을 올려 첫 요청이 기다리지 않게 (테스트는 lifespan을 돌리지 않음)
    get_recommender()
    yield


app = FastAPI(title="Clueless ML", version="0.2.0", lifespan=lifespan)
_lock = threading.Lock()  # 모델 하나를 여러 요청이 동시에 쓰지 않게 (맥 MPS·GPU 메모리 보호)
log = logging.getLogger("clueless.ml")
if not log.handlers:
    _h = logging.StreamHandler()
    _h.setFormatter(logging.Formatter("%(message)s"))
    log.addHandler(_h)
    log.setLevel(logging.INFO)


def log_event(**fields: object) -> None:
    log.info(json.dumps(fields, ensure_ascii=False))


@app.middleware("http")
async def access_log(request: Request, call_next):  # noqa: ANN001, ANN201
    start = time.perf_counter()
    response = await call_next(request)
    log_event(event="request", path=request.url.path, status=response.status_code, ms=round((time.perf_counter() - start) * 1000))
    return response


def require_key(x_api_key: str | None = Header(default=None)) -> None:
    """ML_API_KEY가 설정돼 있으면 같은 값의 X-API-Key 헤더가 있어야 한다."""
    if API_KEY and not (x_api_key and secrets.compare_digest(x_api_key, API_KEY)):
        raise HTTPException(401, "X-API-Key가 없거나 틀렸습니다")


v1 = APIRouter(prefix="/v1", dependencies=[Depends(require_key)])


class Category(BaseModel):
    name: str  # 상의 | 덧입기 | 하의 | 아우터 | 원피스 (프론트 seed.ts 이름, ml/vocab.py)
    prob: float


class Color(BaseModel):
    name: str  # 프론트 색 이름 (예: 네이비, 차콜, 카멜)
    rgb: tuple[int, int, int]
    ratio: float  # 옷 픽셀 중 비율


class ColorName(BaseModel):
    name: str  # 대표색 이름
    prob: float | None  # 색 모델의 확률 (규칙으로 정했으면 None)
    candidates: list[dict]  # 후보 이름과 확률 (규칙 색은 prob=None)
    needs_review: bool  # true면 색을 사용자에게 고르게 한다
    hex: str | None = None  # 화면 색 견본 "#RRGGBB": 사진에서 대표색에 가장 가까운 실제 색 (없으면 앱 팔레트 색). closet_items.color_hex에 그대로


SLEEVES = ("민소매", "반팔", "7부", "긴팔")


class Sleeve(BaseModel):
    name: Literal["민소매", "반팔", "7부", "긴팔"]
    prob: float
    needs_review: bool  # true면 소매 기장을 사용자에게 고르게 한다


StyleName = Literal["미니멀", "클래식", "스트리트", "캐주얼", "페미닌", "스포티"]
assert list(StyleName.__args__) == STYLES  # garment.STYLES와 같은 순서·이름


class Style(BaseModel):
    scores: dict[StyleName, float]  # 스타일마다 0~1 (6개 모두)
    tags: list[StyleName]  # 이 옷에 붙는 스타일 1~2개, 강한 순 (아무것도 안 맞으면 ["캐주얼"]). 옷장 필터·표시용


class Subcategory(BaseModel):
    name: str  # 프론트 세부 종류 (티셔츠·후드·데님·스커트·카디건 …), category 칸 안에서
    prob: float
    needs_review: bool
    candidates: list[Category]  # 같은 칸 안 상위 3개


class Print(BaseModel):
    name: Literal["무지", "스트라이프", "체크", "도트", "플라워", "프린트"]
    prob: float


class GarmentAnalysis(BaseModel):
    category: Category  # 제안값. 최종값은 사용자가 확인 화면에서 정한다
    category_candidates: list[Category]  # 확률 높은 순, 4개
    colors: list[Color]  # 넓은 순 (색 견본용 rgb)
    color_name: ColorName | None  # 확인 카드에 미리 골라 둘 대표색
    sleeve: Sleeve | None  # 상의·아우터·원피스만, 하의는 null
    style: Style | None = None  # 스타일 모델이 없으면 null
    subcategory: Subcategory | None = None  # closet_items.subcategory 기본값. 모델이 없으면 null
    print: Print | None = None  # 프린트. meta_json에 보관, 표시 이름·비슷한 옷 구분용
    mask_ratio: float  # 사진에서 옷이 차지하는 비율
    retake: bool  # true면 "다시 찍어 주세요" 안내 (옷이 너무 작거나 배경 제거 실패)
    retake_reason: Literal["worn", "cluttered", "low_contrast", "small", "bg_fail"] | None = None  # worn: 사람이 입고 찍음 → "옷만 펴 놓거나 걸어서 찍어 주세요", cluttered: 의자·가구에 걸치거나 다른 물건과 섞임 → "옷만 바닥에 펴 놓거나 옷걸이에 걸어, 다른 물건 없이", low_contrast: 옷을 거의 못 찾음 → "옷 전체가 보이게, 옷과 다른 색 바닥에서", small: 옷이 너무 작음, bg_fail: 배경 제거 실패
    clutter_score: float | None = None  # 의자·물건과 섞인 정도 (CLUTTER_MARGIN 0.03 넘으면 cluttered). 기준 조정용으로 meta_json에 남는다
    needs_review: bool  # true면 카테고리를 사용자에게 고르게 한다
    crop_blob: str | None = None  # 흰 배경 정사각 크롭 WebP의 Blob 경로 "closet-drafts/<id>.webp" (1일 뒤 자동 삭제, 저장 확정 때 백엔드가 확정 컨테이너로 복사)
    crop_png_base64: str | None = None  # Blob 설정이 없을 때만(로컬 개발·테스트) 크롭 PNG를 base64로
    embedding: list[float]  # 512차원 FashionCLIP 벡터. 옷장 DB에 저장해 추천에 쓴다
    model_version: str
    model_versions: dict[str, str | None]  # embedding 값이 바뀌면 DB의 벡터를 모두 다시 계산해야 한다 (옷과 함께 저장)


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "model": PROBE.stem}


@app.get("/ready")
def ready() -> dict:
    """모델이 메모리에 올라왔는지. 서버 시작 직후 모델을 올리는 동안은 503."""
    if not (get_classifier.cache_info().currsize and get_recommender.cache_info().currsize):
        raise HTTPException(503, "모델을 올리는 중입니다")
    return {"status": "ready", "versions": {**get_classifier().versions, "compat": get_recommender().version}}


def read_image(image: UploadFile) -> Image.Image:
    data = image.file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, f"이미지는 {MAX_BYTES // 1024 // 1024}MB 이하여야 합니다")
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError):
        raise HTTPException(400, "이미지 파일을 읽을 수 없습니다 (jpg, png, webp 등)")
    img.thumbnail((MAX_SIDE, MAX_SIDE))
    return img


@v1.post("/garments/analyze", response_model=GarmentAnalysis)
def analyze(image: UploadFile, clf: GarmentClassifier = Depends(get_classifier)) -> GarmentAnalysis:
    """옷 사진 → 확인 카드 값 + 크롭·벡터 (CPU 4스레드 약 0.3초, 대부분 배경 제거)."""
    img = read_image(image)

    start = time.perf_counter()
    with _lock:
        result, crop, emb = clf.analyze(img)
    log_event(event="analyze", ms=round((time.perf_counter() - start) * 1000), category=result["category"]["name"],
              category_prob=result["category"]["prob"], needs_review=result["needs_review"], retake=result["retake"], retake_reason=result.get("retake_reason"), worn_score=result.get("worn_score"), clutter_score=result.get("clutter_score"),
              color_review=(result.get("color_name") or {}).get("needs_review"), sleeve_review=(result.get("sleeve") or {}).get("needs_review"))
    buf = io.BytesIO()
    crop_blob = crop_b64 = None
    if blob.enabled():
        crop.save(buf, format="WEBP", quality=90)  # PNG의 약 1/10 크기
        try:
            crop_blob = blob.upload_draft(buf.getvalue())
        except Exception as e:  # 저장소 문제는 사용자 입력 오류가 아니라 일시 장애(503)로 알린다
            log_event(event="blob_upload_failed", error=type(e).__name__)
            raise HTTPException(503, "크롭 이미지를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요") from e
    else:
        crop.save(buf, format="PNG")
        crop_b64 = base64.b64encode(buf.getvalue()).decode()
    return GarmentAnalysis(
        **to_front(result),  # 내부 이름 → 앱(프론트) 이름
        crop_blob=crop_blob,
        crop_png_base64=crop_b64,
        embedding=[round(float(v), 6) for v in emb],
        model_version=PROBE.stem,
        model_versions=getattr(clf, "versions", {}),
    )


class ColorShare(BaseModel):
    name: str
    ratio: float = Field(ge=0, le=1)


class ClosetItem(BaseModel):
    model_config = ConfigDict(coerce_numbers_to_str=True)  # 백엔드 closet_items.id(bigint)를 숫자로 보내도 받음. 응답의 id는 문자열
    id: str
    category: Literal["상의", "덧입기", "하의", "아우터", "원피스"]  # 사용자가 확인한 값 (프론트 이름)
    subcategory: str | None = None  # 날씨(옷마다 맞는 기온)·레이어드용, 프론트 세부 종류 이름 (셔츠, 니트, 카디건 …). 없으면 그 옷은 날씨 판단에서 빠진다
    sleeve: Literal["민소매", "반팔", "7부", "긴팔"] | None = None  # 날씨(반팔·긴팔 구분)·레이어드용. 티셔츠·셔츠·블라우스·원피스는 없으면 날씨 판단에서 빠진다
    tags: list[str] = []  # 자유 라벨 (closet_items.tags)
    styles: list[StyleName] = []  # closet_items.styles. 벡터가 없는 옷은 이 값으로 스타일 점수를 대신한다
    color: str | None = None  # closet_items.color (대표색, 프론트 색 이름). colors가 없을 때 색 궁합에 쓴다
    colors: list[ColorShare] | None = None  # meta_json.colors (분석 응답의 색과 면적 비율). 색 궁합에 쓴다
    embedding: list[float] | None = Field(None, min_length=EMB_DIM, max_length=EMB_DIM)  # 등록 때 analyze가 준 벡터. 사진 없이 입력한 옷은 null (궁합에서 빠짐)
    meta: dict | None = None  # closet_items.meta_json (analyze 응답을 저장한 것) 그대로. embedding·colors·sleeve가 비어 있으면 여기서 채운다

    @model_validator(mode="after")
    def _fill_from_meta(self) -> "ClosetItem":
        """백엔드가 meta_json을 그대로 보내면 벡터·색 비율·소매를 꺼내 쓴다. 따로 보낸 값이 우선, 모양이 다르면 그 값만 건너뛴다.
        세부 종류는 꺼내지 않는다: 사용자가 종류를 바꾸면 DB의 sub가 비는데, 예전 예측을 다시 쓰면 틀린 종류가 된다."""
        m = self.meta
        if not isinstance(m, dict):
            return self
        e = m.get("embedding")
        if self.embedding is None and isinstance(e, list) and len(e) == EMB_DIM and all(isinstance(x, int | float) for x in e):
            self.embedding = [float(x) for x in e]
        if self.colors is None and isinstance(m.get("colors"), list):
            shares = [ColorShare(name=c["name"], ratio=c["ratio"]) for c in m["colors"]
                      if isinstance(c, dict) and isinstance(c.get("name"), str) and isinstance(c.get("ratio"), int | float) and 0 <= c["ratio"] <= 1]
            self.colors = shares or None
        sleeve = m.get("sleeve")
        if self.sleeve is None and isinstance(sleeve, dict) and sleeve.get("name") in SLEEVES:
            self.sleeve = sleeve["name"]
        return self


class ForecastHour(BaseModel):
    """백엔드 /api/weather 응답의 forecasts 한 칸 (모르는 필드는 무시)."""
    forecastAt: str | None = None
    temperature: float | None = Field(None, ge=-40, le=50)
    precipitationProbability: int | None = Field(None, ge=0, le=100)
    precipitationType: int | None = Field(None, ge=0, le=7)  # 기상청 PTY: 0 없음, 1 비, 2 비/눈, 3 눈, 4 소나기
    sky: int | None = None
    windSpeed: float | None = Field(None, ge=0, le=60)


class DailyTemperature(BaseModel):
    date: str | None = None
    minTemperature: float | None = Field(None, ge=-40, le=50)
    maxTemperature: float | None = Field(None, ge=-40, le=50)


class ForecastIn(BaseModel):
    """백엔드 GET /api/weather?nx=&ny= 응답을 그대로 (nx·ny·baseDate 등 다른 필드는 무시)."""
    forecasts: list[ForecastHour] = []
    dailyTemperatures: list[DailyTemperature] = []


class Location(BaseModel):
    lat: float = Field(ge=32, le=39.5)  # 기상청 단기예보 격자가 덮는 범위 (한반도 근처)
    lon: float = Field(ge=124, le=132)


class WeatherIn(BaseModel):
    """날씨를 직접 줄 때 (백엔드가 이미 받았거나, 시험·비교용). location보다 우선."""
    temp: float = Field(ge=-40, le=50)  # 기온 °C
    min: float | None = Field(None, ge=-40, le=50)  # 오늘 최저 (일교차 근거용)
    max: float | None = Field(None, ge=-40, le=50)
    wind: float = Field(0, ge=0, le=60)  # 풍속 m/s (체감온도)
    pop: int = Field(0, ge=0, le=100)  # 강수확률 %
    rain: bool = False
    snow: bool = False


class RecommendRequest(BaseModel):
    model_config = ConfigDict(coerce_numbers_to_str=True)
    items: list[ClosetItem] = Field(max_length=MAX_CLOSET)
    k: int = Field(5, ge=1, le=20)
    include_id: str | None = None  # 이 옷이 들어간 코디만 (잘 안 입는 옷 활용)
    allow_layering: bool = False  # 사용자 설정 "레이어드 추천 받기"
    style: StyleName | None = None  # 사용자가 고른 스타일. 주면 style_weights보다 우선
    style_weights: dict[StyleName, float] | None = None  # 취향: 착용 기록의 스타일 비중 (예: {"스트리트": 0.6, "캐주얼": 0.4})
    location: Location | None = None  # 사용자 위치. 주면 기상청 단기예보로 날씨를 받아 계절에 맞는 코디만 (서버에 KMA_SERVICE_KEY 필요)
    weather: WeatherIn | None = None  # 날씨를 직접 줄 때. forecast·location보다 우선
    forecast: ForecastIn | None = None  # 백엔드 /api/weather 응답 그대로. location보다 우선 (ML이 기상청을 따로 부르지 않음)
    # 옷이 부족하면 빈 칸을 기본 목업 옷으로 채운다 (ml/mockups.py). 사용자 옷만으로 날씨에 맞는 코디가 k개 이상이면 목업을 쓰지 않는다.
    # 켜면 응답 items에 "mock:…" id가 섞이고, 그 옷의 Blob 경로는 mockups에 있다. 옷장이 비어 있으면 목업만으로 된 코디를 낸다
    fill_mockups: bool = False
    # 사용자 성별 (user_info.sex, 대소문자 무관). 목업 채우기에만 쓴다: MALE이면 원피스·스커트·블라우스·레깅스 목업을 넣지 않음. 없으면 전부
    sex: Literal["MALE", "FEMALE"] | None = None

    @field_validator("sex", mode="before")
    @classmethod
    def _upper_sex(cls, v: object) -> object:
        return v.upper() if isinstance(v, str) else v


class MockupOut(BaseModel):
    id: str  # "mock:bottom/denim_white" (items에 들어가는 id)
    key: str  # Blob closet-images 안 경로 "mockups/v1/bottom/denim_white.webp"
    category: str  # 앱 이름 (상의·하의·아우터·원피스)
    subcategory: str
    color: str  # 화이트 | 블랙
    hex: str


class RecommendedOutfit(BaseModel):
    items: list[str]  # 옷 id, 그리는 순서는 roles 참고. fill_mockups면 "mock:…" id(목업)가 섞일 수 있다
    template: str
    roles: dict[str, str]  # 레이어드일 때 {옷 id: 이너|겉}
    score: float  # 목업이 든 코디는 목업 1벌당 0.3 감점
    score_parts: dict[str, float]  # compat(궁합) / taste(스타일 맞춤, 스타일을 안 주면 0) / color(색 조합, 0.5 = 중립) / trend(트렌드, 0.5 = 변화 없음, 트렌드 파일이 없으면 0) / weather(날씨에 맞는 정도, 날씨를 모르면 0)
    reasons: list[str]  # 실제로 적용한 규칙·점수만
    mockups: list[MockupOut] = []  # 이 코디에 든 목업 옷 (없으면 빈 목록)


class RecommendResponse(BaseModel):
    outfits: list[RecommendedOutfit]
    weather: dict | None = None  # 추천에 쓴 날씨 요약 {temp, min, max, feels, pop, wind, rain, snow, sky, source}. 몰랐으면 null (화면 위 날씨 칸에도 쓸 수 있다)
    model_version: str


class TidyResult(BaseModel):
    image_webp_base64: str  # 옷장 화면용 (정사각 1024, 베이지 배경, WebP). 백엔드가 closet-images/tidy/…webp에 저장
    avatar_png_base64: str  # 아바타용 투명 PNG (정사각 1024, 종류별 기준 위치). 백엔드가 closet-images/avatar/…png에 저장
    passed: bool  # 같은 옷·같은 색인지 (유사도 0.75 이상 + 색 차이 25 이하). false면 백엔드는 크롭을 그대로 쓴다
    similarity: float  # 원본 크롭과 결과의 FashionCLIP 유사도 (배경 제거 후)
    color_shift: float  # 원본 크롭과 결과의 옷 색 차이 (Lab ΔE, 정상 10 이하)
    description: str  # 프롬프트에 넣은 영어 옷 설명
    prompt_version: str
    cost_usd: float  # 이번 호출 추정 요금 (토큰 × 단가)


@v1.post("/garments/tidy", response_model=TidyResult)
def tidy_garment(image: UploadFile, category: str = Form(...), subcategory: str | None = Form(None), color: str | None = Form(None),
                 sleeve: str | None = Form(None), print_name: str | None = Form(None, alias="print"),
                 photo_color: str | None = Form(None),  # 분석이 사진에서 고른 색 (사용자가 색을 바꿨는지 판단, 없으면 지금 기준)
                 item_id: str | None = Form(None, max_length=64),  # 옷 id (선택). 로그에만 남김: 정리가 실패한 옷을 찾기 위해
                 clf: GarmentClassifier = Depends(get_classifier)) -> TidyResult:
    """크롭(closet-images의 확정 사진) + 분류값 → 옷장 화면용 정리 사진 + 아바타용 투명 PNG. 20초 안팎, 1장 약 $0.023.
    백엔드가 등록 확정 뒤 뒤에서(비동기) 부른다. 429는 잠시 뒤 다시, 502·503은 크롭 그대로 쓰기."""
    crop = read_image(image).convert("RGB")
    size = crop.size
    with _lock:
        crop = tidy.recrop_screenshot(clf, crop)  # 예전 캡처 크롭이면 다시 자름 (보통 크롭은 그대로)
        recolor = tidy.recolor_wanted(clf, crop, color, photo_color)[0]  # 사용자가 사진과 다른 색을 고름 → 그 색으로 (judge와 같은 기준)
    # 로그용 옷 정보 (사진·링크·키는 남기지 않음). 없는 값은 뺀다
    item = {k: v for k, v in {"item_id": item_id, "category": category, "subcategory": subcategory, "color": color, "photo_color": photo_color,
                              "sleeve": sleeve, "print": print_name}.items() if v is not None}
    item["recropped"] = crop.size != size
    prompt, desc = tidy.build_prompt(category, subcategory, color, sleeve, print_name, recolor=recolor)
    start = time.perf_counter()
    try:
        png, usage = tidy.generate(tidy.to_png(crop), prompt)  # 모델 잠금 밖에서 (20초 동안 분석을 막지 않게)
    except tidy.TidyError as e:
        log_event(event="tidy_failed", status=e.status, error=type(e.__cause__).__name__ if e.__cause__ else None, **item)
        raise HTTPException(e.status, str(e)) from e
    with _lock:
        garment, shown, white = tidy.postprocess(clf, png, category)
        ok, sim, shift, recolored = tidy.judge(clf, crop, white, color, photo_color)  # 사용자가 색을 바꿨으면 그 색 기준
    cost = tidy.cost_usd(usage)
    log_event(event="tidy", **item, recolored=recolored, passed=ok, reasons=tidy.fail_reasons(ok, sim, shift, recolored), ms=round((time.perf_counter() - start) * 1000), similarity=round(sim, 3), color_shift=round(shift, 1), cost_usd=cost,
              prompt_version=tidy.PROMPT_VERSION)
    return TidyResult(image_webp_base64=base64.b64encode(tidy.to_webp(shown)).decode(),
                      avatar_png_base64=base64.b64encode(tidy.to_rgba_png(garment)).decode(), passed=ok, color_shift=round(shift, 1),
                      similarity=round(sim, 3), description=desc, prompt_version=tidy.PROMPT_VERSION, cost_usd=cost)


class FittingItem(BaseModel):
    model_config = ConfigDict(coerce_numbers_to_str=True, populate_by_name=True)
    id: str
    # 선택. 프론트 줄의 칸 → 겹치는 순서(안 → 밖). 없으면 종류로. 상의는 role로 정하고, role이 없으면 상의 2벌의 칸을 추측 (fitting.assign_slots)
    slot: Literal["top", "mid", "jacket", "outer", "bottom"] | None = None
    # 선택. 추천 응답 roles의 값 그대로 (상의 레이어드·걸친 상의·원피스 + 이너). 있으면 상의의 안·밖을 이걸로 정한다
    role: Literal["이너", "겉"] | None = None
    category: Literal["상의", "덧입기", "하의", "아우터", "원피스"]
    subcategory: str | None = None  # 프론트 세부 종류 이름 (프롬프트 옷 설명에 씀. "와이드 팬츠"처럼 정확할수록 핏이 맞게 나온다)
    color: str | None = None
    sleeve: Literal["민소매", "반팔", "7부", "긴팔"] | None = None
    print_name: Literal["무지", "스트라이프", "체크", "도트", "플라워", "프린트"] | None = Field(None, alias="print")
    fit: Literal["슬림", "레귤러", "루즈", "오버핏"] | None = None  # 사용자가 고른 핏 (없으면 사진 그대로)
    image_url: str = Field(..., max_length=4096)  # 옷 사진 읽기 링크 (Blob SAS, 몇 분이면 충분). 아바타용 투명 PNG가 있으면 그것, 없으면 확정 크롭


class FittingRequest(BaseModel):
    avatar: Literal["female", "male"] = "female"  # 기본 마네킹
    items: list[FittingItem] = Field(..., min_length=1, max_length=5)  # 코디 옷 (프론트 줄 top·mid·jacket·outer·bottom 중 있는 것, 상의는 2벌까지)


class FittingColor(BaseModel):
    id: str | None  # 검사한 옷 (null이면 결과에서 사람 모양을 못 찾음)
    spot: str  # shin(정강이) / thigh(허벅지) / arm(팔) / chest(가슴) / figure
    diff: float | None  # 원본 옷 색과의 차이 (기준 fitting.MAX_COLOR_DIFF 이하면 통과)
    ok: bool


class FittingResult(BaseModel):
    image_webp_base64: str  # 마네킹에 입힌 사진 (세로 1024x1536, WebP). 백엔드가 closet-images/fittings/{user}/{cache_key}.webp에 저장
    cache_key: str  # 같은 조합 키 (마네킹·옷 id·사진 경로·핏·프롬프트 버전·품질). 같은 키면 다시 만들지 말고 저장한 사진을 쓴다
    avatar: str
    passed: bool  # 색 검사 통과. false면 보여 주되 저장하지 않는 것을 권장 (다음에 열면 다시 만듦)
    colors: list[FittingColor]
    tries: int  # 생성 횟수 (색 검사 실패로 다시 만들면 2)
    prompt_version: str
    quality: str
    ms: int  # 걸린 시간 (다시 만든 시간 포함)
    cost_usd: float  # 이번 호출 추정 요금 (다시 만든 요금 포함)


@lru_cache(maxsize=2)
def _mannequin(avatar: str) -> Image.Image:
    return fitting.load_mannequin(avatar)


def _image_hosts() -> set[str]:
    """옷 사진 링크로 받을 수 있는 호스트: FITTING_IMAGE_HOSTS(쉼표), 없으면 크롭을 올리는 Blob 저장소."""
    hosts = {h.strip().lower() for h in os.environ.get("FITTING_IMAGE_HOSTS", "").split(",") if h.strip()}
    if not hosts and BLOB_DRAFTS_URL:
        hosts.add((urlsplit(BLOB_DRAFTS_URL).hostname or "").lower())
    return hosts - {""}


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):  # noqa: ANN002, ANN003
        return None  # 다른 주소로 넘기는 응답은 따라가지 않고 오류로


_opener = urllib.request.build_opener(_NoRedirect)


def fetch_image(url: str, item_id: str) -> Image.Image:
    """백엔드가 준 옷 사진 링크 → 이미지. 우리 저장소 https 주소만 받는다 (서버가 아무 주소로나 요청을 보내게 만들 수 없게)."""
    u = urlsplit(url)
    if u.scheme != "https" or (u.hostname or "").lower() not in _image_hosts():
        raise HTTPException(400, f"옷 사진 링크는 우리 저장소의 https 주소여야 합니다 (id={item_id})")
    try:
        with _opener.open(url, timeout=10) as r:
            data = r.read(MAX_BYTES + 1)
    except urllib.error.HTTPError as e:
        raise HTTPException(400, f"옷 사진을 받지 못했습니다 ({e.code}, 링크가 만료됐을 수 있음) (id={item_id})") from e
    except (urllib.error.URLError, TimeoutError) as e:
        raise HTTPException(503, f"저장소에 연결하지 못했습니다 (id={item_id})") from e
    if len(data) > MAX_BYTES:
        raise HTTPException(413, f"옷 사진은 {MAX_BYTES // 1024 // 1024}MB 이하여야 합니다 (id={item_id})")
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError) as e:
        raise HTTPException(400, f"옷 사진을 읽을 수 없습니다 (id={item_id})") from e
    img.thumbnail((MAX_SIDE, MAX_SIDE))
    return img


@v1.post("/outfits/fitting", response_model=FittingResult)
def fit_outfit(req: FittingRequest, clf: GarmentClassifier = Depends(get_classifier)) -> FittingResult:
    """코디(옷 1~5벌) → 마네킹에 입힌 사진. 15~20초, 1장 약 $0.04~0.05 (남성 마네킹·옷이 많을수록 조금 더).
    백엔드가 사용자가 아바타에서 "입혀 보기"를 누를 때 부르고, 같은 cache_key면 다시 부르지 않는다.
    오류: 400 옷 구성·사진 링크, 413 사진 크기, 422 형식, 429 생성 한도(잠시 뒤 다시), 502 생성 실패, 503 설정·마네킹·저장소."""
    specs = req.items
    cats = [s.category for s in specs]
    if len({s.id for s in specs}) != len(specs):
        raise HTTPException(400, "같은 옷이 두 번 들어 있습니다")
    if cats.count("하의") > 1 or cats.count("원피스") > 1 or not {"하의", "원피스"} & set(cats):
        raise HTTPException(400, "하의 또는 원피스가 있어야 합니다 (각각 1벌까지)")
    try:
        slots = fitting.assign_slots(specs)  # 상의 2벌(레이어드·걸친 셔츠)이 같은 칸이면 이너·겉으로 나눔
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    try:
        mannequin = _mannequin(req.avatar)
    except FileNotFoundError as e:
        raise HTTPException(503, "가상 피팅용 마네킹 그림이 서버에 없습니다") from e
    raw = [fetch_image(s.image_url, s.id) for s in specs]
    with _lock:  # 배경 제거는 분석과 같은 모델
        garments = [fitting.Garment(id=s.id, category=s.category, image=fitting.cutout(img, getattr(clf, "remover", None)),
                                    subcategory=s.subcategory, color=s.color, sleeve=s.sleeve, print_name=s.print_name, fit=s.fit, slot=slot)
                    for s, img, slot in zip(specs, raw, slots)]
    keys = [(s.id, urlsplit(s.image_url).path, s.fit, s.role) for s in specs]  # 링크의 SAS(?뒤)는 매번 바뀌니 경로만
    try:
        result, info = fitting.fit(garments, mannequin, retries=fitting.RETRIES)  # 모델 잠금 밖에서 (15초 동안 분석을 막지 않게)
    except tidy.TidyError as e:
        log_event(event="fitting_failed", status=e.status, error=type(e.__cause__).__name__ if e.__cause__ else None)
        raise HTTPException(e.status, str(e)) from e
    log_event(event="fitting", ms=info["ms"], cost_usd=info["cost_usd"], passed=info["passed"], tries=info["tries"], items=len(specs),
              avatar=req.avatar, prompt_version=info["prompt_version"])
    return FittingResult(image_webp_base64=base64.b64encode(fitting.to_webp(result)).decode(),
                         cache_key=fitting.cache_key(keys, req.avatar, info["quality"]), avatar=req.avatar, passed=info["passed"],
                         colors=[FittingColor(**c) for c in info["colors"]], tries=info["tries"], prompt_version=info["prompt_version"],
                         quality=info["quality"], ms=info["ms"], cost_usd=info["cost_usd"])


@v1.post("/outfits/recommend", response_model=RecommendResponse)
def recommend_outfits(req: RecommendRequest, rec: Recommender = Depends(get_recommender)) -> RecommendResponse:
    ids = [it.id for it in req.items]
    if len(set(ids)) != len(ids):
        raise HTTPException(400, "옷 id가 중복되었습니다")
    if req.include_id and req.include_id not in ids:
        raise HTTPException(400, "include_id가 옷장 목록에 없습니다")
    if req.fill_mockups and any(is_mockup(i) for i in ids):
        raise HTTPException(400, "옷 id는 'mock:'으로 시작할 수 없습니다 (목업 id와 겹침)")
    mockups = fill_items(req.sex) if req.fill_mockups else None
    emb = {it.id: np.asarray(it.embedding, dtype=np.float32) for it in req.items if it.embedding is not None}
    items = [{**to_internal(d), "front_subcategory": d.get("subcategory")} for d in (it.model_dump(exclude={"embedding", "styles", "meta"}) for it in req.items)]
    if req.weather:
        w = req.weather
        weather = weather_from(temp=w.temp, tmin=w.min, tmax=w.max, wind=w.wind, pop=w.pop, rain=w.rain, snow=w.snow)
    elif req.forecast:
        weather = weather_from_backend([h.model_dump() for h in req.forecast.forecasts], [d.model_dump() for d in req.forecast.dailyTemperatures])
    else:
        weather = get_weather(req.location.lat, req.location.lon) if req.location else None  # 락 밖에서 (기상청 응답을 기다리는 동안 다른 요청을 막지 않게)
    weights = {req.style: 1.0} if req.style else {s: w for s, w in (req.style_weights or {}).items() if w > 0} or None
    if weights and rec.style is None and emb:
        raise HTTPException(503, "스타일 모델(style_probe.pt)이 서버에 없습니다")
    start = time.perf_counter()
    with _lock:
        styles = dict(zip(emb, style_scores(rec.style, np.stack(list(emb.values()))))) if weights and emb else {}
        if weights:  # 벡터 없는 옷(사진 없이 입력 등)은 사용자가 고른 styles로: 있으면 1, 없으면 0
            for it in req.items:
                if it.embedding is None and it.styles:
                    styles[it.id] = {"scores": {s: float(s in it.styles) for s in STYLES}, "tags": list(it.styles)}
            for m in mockups or []:  # 목업은 벡터를 쓰지 않고 세부 종류마다 정한 스타일 태그로
                styles[m["id"]] = {"scores": {s: float(s in m["styles"]) for s in STYLES}, "tags": list(m["styles"])}
        outfits = recommend(items, emb, lambda os: rec.compat(os, emb), k=req.k, include_id=req.include_id, allow_layering=req.allow_layering,
                            styles=styles, style_weights=weights, trend=load_trend(), weather=weather, mockups=mockups)
    log_event(event="recommend", ms=round((time.perf_counter() - start) * 1000), closet=len(items), returned=len(outfits),
              top_score=outfits[0]["score"] if outfits else None, layering=req.allow_layering, style=req.style,
              weather=weather and weather["source"], feels=weather and weather["feels"],
              mockups=sum(len(o["mockups"]) for o in outfits) if req.fill_mockups else None)
    return RecommendResponse(outfits=outfits, model_version=rec.version, weather=weather)


app.include_router(v1)
