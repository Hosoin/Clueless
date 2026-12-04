"""가상 피팅 (AI 이미지 편집): 코디(옷 1~5벌, 하의나 원피스 포함) → 여성·남성 마네킹에 입힌 사진 1장.

흐름: 빈 마네킹(1번) + 배경 지운 옷을 칸별 기준 위치에 겹친 "배치 그림"(2번, 어디에 무엇을·겹침·여밈·색 참고용) + 옷 사진
     → Azure OpenAI 이미지 편집으로 자연스럽게 입힌 사진 → 색 검사 (실패하면 다시 만들기)
- 12/1 시험에서 정한 구성:
  - 빈 마네킹 + 옷 사진만(f0): 착용감은 자연스럽지만 옷 색이 다른 옷 쪽으로 바뀌고(짙은 재킷 → 바지와 같은 카키),
    와이드 바지가 일자로 좁아지고, 잠근 카디건이 열렸다.
  - 배치 그림을 1번(밑그림)으로(f1): 색·핏·여밈은 지켰지만 평평한 비율을 따라 해 바지가 다리 앞에 걸린 천처럼 되고 발이 바지 밖에 그려졌다.
  - 그래서 f2: 몸은 빈 마네킹을 기준으로, 배치 그림은 참고로만.
- 같은 옷 조합은 결과를 다시 쓴다 (cache_key). 생성은 매번 조금씩 달라서, 다시 만들지 않는 것이 일관성을 지키는 방법
- 마네킹: WEIGHTS_DIR/mannequin_female.png, mannequin_male.png (가중치처럼 Git에 올리지 않고 VM에 복사).
  정면·차렷에 가까운 자세·흰 배경이면 기준점(목·허리·발목·색 검사 자리)은 그림에서 자동으로 잰다 (measure)
- 설정: AOAI_ENDPOINT, AOAI_KEY, FITTING_DEPLOYMENT (피팅 전용, 지금 gpt-image-25-fitting = sunburst, 1분 4장. 비우면 AOAI_DEPLOYMENT = 옷 정리 배포),
  FITTING_QUALITY (low|medium, 기본 low: medium과 거의 같고 조금 빠르고 쌈)

시험 (직접 찍은 사진·팀 내부 사진만):
  uv run python -m ml.fitting items.json [--gender male] [--quality medium]
  items.json = [{"path": "옷.png", "category": "하의", "subcategory": "슬랙스", "color": "블랙", "sleeve": null, "print": "무지", "fit": "루즈", "slot": "bottom"}, ...]
  → out/fitting/<키>.webp, _layout.jpg + 시간·요금·색 검사 출력
"""

import argparse
import base64
import hashlib
import http.client
import io
import json
import os
import time
import urllib.error
import urllib.request
import uuid
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter

from ml import tidy
from ml.colors import suggest_colors, to_lab
from ml.settings import WEIGHTS_DIR, load_env

load_env("AOAI_")
load_env("FITTING_")

PROMPT_VERSION = "f4"  # f3: 아우터 아래 다른 상의가 있으면 아우터를 열어 입힌다 (안의 옷이 보이게). f4: 걸친 셔츠·블라우스도 열어 입힌다
SIZE = "1024x1536"  # 세로 전신
QUALITY = os.environ.get("FITTING_QUALITY", "low")  # low ≈ medium보다 빠름 (시험으로 정함)
DEPLOYMENT = os.environ.get("FITTING_DEPLOYMENT", "")  # 비우면 AOAI_DEPLOYMENT (옷 정리 배포, 지금 flare).
# 12/1 시험: flare는 속도·요금이 같고(우리 Azure에서 평균 17.3초 vs sunburst 15.8초) 옷 디테일·색 보존은 sunburst가 조금 나아 sunburst로 정함
MANNEQUINS = {"female": "mannequin_female.png", "male": "mannequin_male.png"}  # WEIGHTS_DIR 안
RETRIES = int(os.environ.get("FITTING_RETRIES", "1"))  # 색 검사 실패 때 다시 만드는 횟수 (API)
REF_SIDE = 640  # 옷 사진은 이 크기로 줄여 보낸다 (입력 토큰·전송 시간 줄이기, 디테일은 배치 그림과 함께 충분)
WAIST_EASE = 1.2  # 하의 허리 = 마네킹 허리 폭 × 이 값 (가로)
MAX_COLOR_DIFF = 7.0  # 색 검사 기준 (밝기 차이는 반만 셈. 입으면 그늘이 져서). 12/1 시험: 맞게 나온 옷 1~4, 회색 → 올리브로 바뀐 재킷 8.8

ORDER = {"하의": 0, "원피스": 0, "상의": 1, "덧입기": 2, "아우터": 3}  # 안 → 밖
# 칸 (안 → 밖). API로 받는 칸은 bottom·top·mid·jacket·outer (프론트 줄). inner·over는 assign_slots가 정하는 안쪽 칸:
# inner = 원피스 안에 받쳐 입은 상의, over = 상의 레이어드의 겉 상의 (덧입기·아우터보다 안)
SLOT_ORDER = {"bottom": 0, "inner": 0.25, "top": 1, "over": 1.5, "mid": 2, "jacket": 3, "outer": 4}


def layer_order(g: "Garment") -> float:
    """안쪽일수록 작다. 칸을 알면 칸으로 (원피스는 하의 위), 모르면 종류로."""
    if g.category in ("하의", "원피스"):
        return 0 if g.category == "하의" else 0.5  # 원피스 아래 레깅스 등
    return SLOT_ORDER[g.slot] if g.slot in SLOT_ORDER else ORDER.get(g.category, 1)


OVER_TOPS = {"니트", "맨투맨", "후드"}  # 레이어드 A: 셔츠·블라우스·티셔츠 위에 덮는 상의 (추천 outfits.COVER_OVER + 후드)
OPEN_TOPS = {"셔츠", "블라우스"}  # 걸쳐 입으면(jacket 칸) 아우터처럼 앞을 열어 입힌다
SLEEVE_LEN = {"민소매": 0, "반팔": 1, "7부": 2, "긴팔": 3}
DEFAULT_SLOT = {"덧입기": "mid", "아우터": "jacket"}  # 칸 없이 온 옷이 겹치는 자리 (layer_order의 종류 순서와 같음)


def _guess_inner(a, b) -> tuple[object, str]:
    """role이 없을 때 상의 2벌 중 (이너, 겉 칸) 추측. 추천 규칙(outfits.top_layer·걸쳐입기)을 따르되,
    같은 옷 짝이 두 가지로 입힐 수 있으면 흔한 쪽: 셔츠 + 니트 → 니트가 겉(걸친 셔츠가 아님), 긴팔 셔츠 + 반팔 티 → 걸친 셔츠."""
    subs = {a.subcategory, b.subcategory}
    if (a.subcategory in OVER_TOPS) != (b.subcategory in OVER_TOPS):  # 레이어드 A
        return (b if a.subcategory in OVER_TOPS else a), "over"
    if "티셔츠" in subs and subs & OPEN_TOPS:  # 티셔츠 위 걸친 셔츠
        return (a if a.subcategory == "티셔츠" else b), "jacket"
    la, lb = SLEEVE_LEN.get(a.sleeve), SLEEVE_LEN.get(b.sleeve)
    if la is not None and lb is not None and la != lb:  # 레이어드 B: 소매가 짧은 쪽이 겉 (긴팔 위에 반팔·나시)
        return (a if la > lb else b), "over"
    return a, "over"  # 모르면 앞 옷이 이너


def assign_slots(items: list) -> list[str | None]:
    """요청 옷(category·subcategory·sleeve·slot·role) → 겹치는 순서에 쓸 칸 (요청 순서대로, SLOT_ORDER의 키).
    프론트는 종류로 칸을 정해서 상의 2벌이 둘 다 top이 된다. 그래서 상의는 추천 응답의 roles(이너·겉)로 정한다:
    - 겉 상의 + 이너가 있음 (상의 레이어드) → 이너 top, 겉 over (덧입기·아우터보다 안)
    - 겉 상의 + 이너가 없음 (걸친 상의, 원피스 + 걸친 상의) → jacket (셔츠·블라우스면 앞을 열어 입힘). jacket이 차 있으면 over
    - 이너 상의 + 원피스 (원피스 + 이너) → inner (원피스 안)
    role이 없으면 상의 2벌의 칸이 없거나 같을 때만 _guess_inner로 추측한다 (서로 다른 칸이면 그대로).
    하의·원피스는 종류로 순서를 정하니 칸을 쓰지 않는다. 나눌 수 없으면 ValueError (API 400)."""
    slots = [None if it.category in ("하의", "원피스") else it.slot for it in items]
    roles = [getattr(it, "role", None) for it in items]
    tops = [i for i, it in enumerate(items) if it.category == "상의"]
    if len(tops) > 2:
        raise ValueError("상의는 2벌까지입니다 (이너 + 겉)")
    taken = {s or DEFAULT_SLOT.get(it.category) for it, s in zip(items, slots) if it.category not in ("상의", "하의", "원피스")}
    dress = any(it.category == "원피스" for it in items)
    if any(roles[i] for i in tops):
        has_inner = "이너" in roles
        for i in tops:
            other = [roles[j] for j in tops if j != i]
            role = roles[i] or ("겉" if other == ["이너"] else "이너" if other == ["겉"] else None)
            if role == "이너":
                slots[i] = "inner" if dress and not any(roles[j] == "겉" for j in tops) else "top"
            elif role == "겉":
                slots[i] = "over" if has_inner or "jacket" in taken else "jacket"
            else:
                slots[i] = slots[i] or "top"
    elif len(tops) == 2 and (None in (slots[tops[0]], slots[tops[1]]) or slots[tops[0]] == slots[tops[1]]):
        a, b = (items[i] for i in tops)
        inner, want = _guess_inner(a, b)
        if want in taken:
            want = "over"
        for i in tops:
            slots[i] = "top" if items[i] is inner else want
    given = [s for s in slots if s]
    if len(set(given)) != len(given):
        raise ValueError("같은 칸이 두 번 들어 있습니다")
    return slots


ROLE = {"하의": "bottoms", "원피스": "dress", "상의": "top", "덧입기": "layering piece over the top", "아우터": "outerwear, outermost layer"}
OPEN_TOP_ROLE = "outerwear: worn open over the inner layer like a light jacket"  # 걸친 셔츠·블라우스 (f4)
FULL_LENGTH = {"데님", "슬랙스", "와이드 팬츠", "카고 팬츠", "트레이닝 팬츠", "레깅스"}
LONG_SLEEVES = {"긴팔", "7부"}
# 사용자가 고른 핏 (앱 이름은 백엔드·프론트와 정할 것) → 프롬프트 말, 배치 그림 폭 배율
FIT_EN = {"슬림": "slim fit, close to the body", "레귤러": "regular fit", "루즈": "loose relaxed fit",
          "오버핏": "oversized fit, roomy with dropped shoulders"}
OPEN_GAP = (0.22, 0.40)  # 열린 아우터 사이로 보이는 폭 (몸통 폭 대비, 목 → 밑단)
FIT_EASE = {"슬림": 0.92, "레귤러": 1.0, "루즈": 1.1, "오버핏": 1.2}
# 아우터 기장 (f4, 12/4): 사진 속 옷의 (어깨 → 밑단) ÷ (어깨 → 소매 끝). 입으면 긴소매 끝은 손목 조금 아래에 오므로, 이 비율에
# 마네킹의 (어깨 → 소매 끝 자리)를 곱하면 마네킹 위 밑단 높이가 된다. 팀 코트 사진 14벌 실측: 긴 코트 1.6~2.1, 하프 코트 1.4~1.6, 재킷·짧은 코트 1.1~1.3
LENGTH_RANGE = (0.8, 2.6)  # 이 밖이면 잘못 잰 것으로 보고 쓰지 않는다 (사진 그대로, 예전과 같음)
CUFF_AT = 0.83  # 긴소매 끝 자리 = 어깨 → 손끝의 83%. 손목(78%, 12/4 두 마네킹에서 손이 시작되는 높이)보다 조금 아래, 엄지 뿌리쯤:
# 코트 소매(어깨선에서 약 60cm)는 팔(어깨 → 손목 약 53cm, 키 160cm)보다 길어 손목을 덮는다. 총장 110cm 코트 → 종아리 아래 (실제와 같음)
MAX_STRETCH = (0.75, 1.8)  # 배치 그림에서 기장에 맞춰 세로를 늘리고 줄이는 한도 (가로 배율 대비)
# 밑단 높이 → 프롬프트 말. t = (밑단 - 가랑이) ÷ (발목 - 가랑이), 무릎은 약 0.42
HEM_WORDS = [(-0.08, "hip-length: the hem ends at the hips"),
             (0.12, "the hem ends just below the hips, at the top of the thighs"),
             (0.30, "mid-thigh length: the hem ends at mid-thigh"),
             (0.47, "knee-length: the hem ends just above the knees"),
             (0.62, "knee-length: the hem ends just below the knees"),
             (0.82, "long, mid-calf length: the hem ends at mid-calf"),
             (9.0, "long, ankle-length: the hem ends near the ankles")]



@dataclass(frozen=True)
class Anchors:
    """마네킹 기준점 (픽셀). measure()가 그림에서 잰다."""
    cx: int  # 몸 가운데
    neck_y: int  # 위 옷 목선 (어깨가 시작되기 조금 위)
    torso_w: float  # 몸통 보이는 폭 (가슴·엉덩이 평균)
    waist_y: int  # 하의 허리선 (가장 가는 허리 조금 아래)
    waist_w: float  # 하의 허리 기준 폭
    hem_y: int  # 긴 바지 밑단 (발목)
    max_top_w: float  # 위 옷 최대 폭
    spots: dict  # 색 검사 자리 {이름: (머리끝에서 내려온 비율, 가운데에서 떨어진 비율)}, 사람 키 기준
    shoulder_y: int  # 어깨 끝 높이 (바깥선이 팔 바깥에 닿는 곳. 아우터 기장의 기준)
    cuff_y: int  # 긴소매 끝이 오는 높이 (손목 조금 아래)
    crotch_y: int  # 가랑이 (기장 말을 정할 때 발목과 함께)
    figure: tuple[int, int]  # 사람 모양 (머리 끝, 발끝) 행. spots의 비율 기준


@dataclass
class Garment:
    id: str
    category: str
    image: Image.Image  # 배경을 지운 RGBA
    subcategory: str | None = None
    color: str | None = None
    sleeve: str | None = None
    print_name: str | None = None
    fit: str | None = None  # FIT_EN의 키. 모르면 사진 그대로
    slot: str | None = None  # 코디 칸 (SLOT_ORDER의 키, API에서는 assign_slots가 정함). 있으면 겹치는 순서를 칸으로 정한다
    lab: np.ndarray = field(init=False)  # 대표색 (불투명 픽셀 중앙값)
    hex: str = field(init=False)
    solid: bool = field(init=False)  # 한 색이 대부분이면 색 검사
    length: float | None = field(init=False)  # 아우터 기장 ÷ 소매 길이 (sleeve_ratio). 아우터가 아니거나 못 재면 None

    def __post_init__(self) -> None:
        long_sleeve = self.sleeve is None or self.sleeve in LONG_SLEEVES
        self.length = sleeve_ratio(self.image) if self.category == "아우터" and long_sleeve else None
        a = np.asarray(self.image.getchannel("A"))
        rgb = np.asarray(self.image.convert("RGB"))
        mask = a > 200
        if mask.sum() < 50:
            mask = a > 20
        px = rgb[mask]
        self.lab = np.median(to_lab(px), axis=0) if len(px) else np.zeros(3)
        med = np.median(px, axis=0).astype(int) if len(px) else np.array([128, 128, 128])
        self.hex = "#{:02X}{:02X}{:02X}".format(*med)
        top = suggest_colors(rgb, mask, k=3) if len(px) >= 3 else []
        self.solid = (self.print_name in (None, "무지")) and bool(top) and top[0]["ratio"] >= 0.5


def cutout(image: Image.Image, remover=None) -> Image.Image:
    """투명 배경이 있으면 그대로, 없으면 배경 제거 (분석과 같은 u2net). 옷 영역만 잘라 돌려준다."""
    rgba = image.convert("RGBA")
    if rgba.getchannel("A").getextrema()[0] == 255:
        if remover is None:
            from ml.background import BackgroundRemover

            remover = BackgroundRemover()
        rgba.putalpha(Image.fromarray((remover.mask(image.convert("RGB")) * 255).astype(np.uint8)))
    box = rgba.getchannel("A").point(lambda v: 255 if v > 20 else 0).getbbox()
    return rgba.crop(box) if box else rgba


def load_mannequin(gender: str = "female") -> Image.Image:
    path = WEIGHTS_DIR / MANNEQUINS[gender]
    if not path.exists():
        raise FileNotFoundError(f"마네킹 그림이 없습니다: {path} (Git에 없음, 팀 공유 폴더에서 weights/에 복사)")
    return Image.open(path).convert("RGB")


# ---------- 배치 그림 ----------

def _runs(row: np.ndarray) -> list[tuple[int, int]]:
    x = np.flatnonzero(np.diff(np.r_[0, row.astype(np.int8), 0]))
    return list(zip(x[::2], x[1::2]))


def _central_width(a: np.ndarray, y: int, cx: int | None = None) -> int:
    """y행에서 cx(기본: 가운데)를 지나거나 가장 가까운 덩어리의 폭."""
    rs = _runs(a[y])
    if not rs:
        return 0
    cx = a.shape[1] // 2 if cx is None else cx
    s, e = min(rs, key=lambda r: 0 if r[0] <= cx < r[1] else min(abs(r[0] - cx), abs(r[1] - cx)))
    return int(e - s)


def _length_points(img: Image.Image) -> tuple[int, int, int] | None:
    """긴소매 겉옷 사진(RGBA) → (어깨, 소매 끝, 밑단) 높이 (픽셀, 그림 위에서부터). 못 찾으면 None.
    행마다 가장 왼쪽·오른쪽 바깥선을 본다 (소매는 몸판 옆에 늘어져 있다고 본다. 정리 사진·옷걸이 사진이 대부분 그렇다):
    - 어깨 = 바깥선 폭이 가슴 높이 폭의 80%에 처음 닿는 행 (옷걸이 고리·뾰족한 깃 끝은 폭이 좁아 건너뜀)
    - 소매 끝 = 어깨 아래에서 바깥선이 안쪽(몸판)으로 확 들어가는 첫 행. 양쪽 중 먼저 나온 쪽
      (늘어진 벨트·아래로 퍼지는 치맛단은 한쪽만 길어 보이게 하므로)
    - 밑단 = 가운데 세로 띠가 끝나는 행 (소매가 밑단보다 아래로 내려온 짧은 재킷도 몸판 밑단을 잰다)"""
    a = np.asarray(img.getchannel("A")) > 40
    h, w = a.shape
    has = a.any(1)
    rows = np.flatnonzero(has)
    if len(rows) < 40:
        return None
    L = np.where(has, a.argmax(1), np.nan)
    R = np.where(has, w - 1 - a[:, ::-1].argmax(1), np.nan)
    width = R - L
    t0, bot = int(rows[0]), int(rows[-1])
    gh = bot - t0
    band = float(np.nanmedian(width[t0 + int(0.25 * gh): t0 + int(0.45 * gh) + 1]))
    wide = np.flatnonzero(np.nan_to_num(width) >= 0.8 * band)
    if not band or not len(wide):
        return None
    sh = int(wide[0])
    k, jump = max(3, int(0.015 * gh)), max(4.0, 0.035 * band)
    start, cuffs = sh + int(0.15 * gh), []
    for edge, sign in ((L, 1), (R, -1)):
        e = np.nan_to_num(edge, nan=float(np.nanmedian(edge)))
        e = np.median(np.lib.stride_tricks.sliding_window_view(np.pad(e, 2, mode="edge"), 5), axis=1)  # 잔물결 지우기
        inward = np.flatnonzero(sign * (e[start + k: bot] - e[start: bot - k]) > jump)
        if len(inward):
            cuffs.append(start + int(inward[0]))
    cx = int(np.nanmedian((L[sh:bot] + R[sh:bot]) / 2))
    half = max(1, int(0.05 * band))
    center = np.flatnonzero(a[:, max(0, cx - half): cx + half + 1].mean(1) > 0.5)
    if not cuffs or not len(center):
        return None
    return sh, min(cuffs), int(center[-1])


def sleeve_ratio(img: Image.Image) -> float | None:
    """겉옷 기장 ÷ 소매 길이 (둘 다 어깨에서 잰 세로 길이). 긴 코트 약 1.6~2.1, 재킷 약 1.1~1.3. 못 재면 None."""
    p = _length_points(img)
    if p is None or p[1] <= p[0]:
        return None
    r = (p[2] - p[0]) / (p[1] - p[0])
    return round(r, 2) if LENGTH_RANGE[0] <= r <= LENGTH_RANGE[1] else None


def hem_target(A: Anchors, length: float) -> int:
    """기장 비율 → 마네킹 위 밑단 높이: 어깨 + 비율 × (어깨 → 소매 끝 자리). 발목 아래로는 내려가지 않는다."""
    return min(round(A.shoulder_y + length * (A.cuff_y - A.shoulder_y)), A.hem_y)


def hem_rel(A: Anchors, length: float) -> float:
    """기장 비율 → 밑단 높이를 키 비율로 (머리 끝 0, 발끝 1. 색 검사 자리 spots와 같은 기준)."""
    return (hem_target(A, length) - A.figure[0]) / max(A.figure[1] - A.figure[0], 1)


def hem_words(A: Anchors, length: float) -> str:
    """기장 비율 → 프롬프트 말 (HEM_WORDS)."""
    t = (hem_target(A, length) - A.crotch_y) / max(A.hem_y - A.crotch_y, 1)
    return next(words for limit, words in HEM_WORDS if t < limit)


def measure(mannequin: Image.Image) -> Anchors:
    """흰 배경 마네킹 그림 → 기준점. 행마다 흰색이 아닌 덩어리를 본다:
    목 = 머리 아래 가장 가는 곳, 어깨 = 목 폭의 2배·키의 12%가 넘는 첫 행, 겨드랑이 = 팔이 몸통과 떨어지는 첫 행(덩어리 3개),
    가랑이 = 겨드랑이 아래에서 가운데가 비는 첫 행. 비율 값은 12/1 여성 마네킹을 손으로 잰 값과 맞췄다."""
    body = np.abs(np.asarray(mannequin.convert("RGB")).astype(int) - 255).sum(2) > 40
    rows = np.flatnonzero(body.sum(1) > 2)
    if len(rows) < 50:
        raise ValueError("마네킹 그림에서 사람 모양을 찾지 못했습니다")
    top, bot = int(rows[0]), int(rows[-1])
    hb = bot - top
    head = np.nonzero(body[top: top + int(0.08 * hb)])[1]
    cx = int(np.median(head))

    def cw(y: float) -> int:
        return _central_width(body, int(y), cx)

    neck = min(range(top + int(0.08 * hb), top + int(0.22 * hb)), key=cw)
    nw = max(cw(neck), 1)
    shoulder = next((y for y in range(neck, top + int(0.35 * hb)) if cw(y) > max(2 * nw, 0.12 * hb)), top + int(0.18 * hb))
    armpit = next((y for y in range(shoulder, top + int(0.5 * hb)) if len(_runs(body[y])) >= 3), top + int(0.25 * hb))
    crotch = next((y for y in range(armpit + int(0.15 * hb), bot) if not body[y, cx]), top + int(0.53 * hb))
    hip = cw(crotch - 0.03 * hb)
    waist = min(range(armpit, crotch), key=cw)
    waist_y = int(waist + 0.03 * hb)
    torso_w = (cw(armpit + 0.03 * hb) + hip) / 2

    def side(rel_y: float, default: float) -> float:
        """그 높이에서 가운데 덩어리 밖(팔) 또는 가운데를 비운 두 덩어리(다리)의 중심이 가운데에서 떨어진 비율."""
        y = int(top + rel_y * hb)
        rs = [r for r in _runs(body[y]) if r[1] - r[0] > 3]
        inner = [r for r in rs if r[0] <= cx < r[1]]
        others = [r for r in rs if r not in inner]
        if not others:
            return default
        near = sorted(others, key=lambda r: abs((r[0] + r[1]) / 2 - cx))[:2]
        return float(np.mean([abs((r[0] + r[1]) / 2 - cx) for r in near]) / hb)

    spots = {"arm": (0.31, side(0.31, 0.112)), "shin": (0.75, side(0.75, 0.046)), "thigh": (0.575, side(0.575, 0.042)), "chest": (0.29, 0.0)}
    # 아우터 기장의 기준: 어깨 끝 = 바깥선이 팔 바깥에 처음 닿는 행, 손끝 = 다리보다 바깥에 덩어리(손)가 있는 마지막 행
    left = np.where(body.any(1), body.argmax(1), cx)
    upper = np.arange(neck, top + int(0.35 * hb))
    arm_sh = int(upper[np.argmax(left[upper] <= left[upper].min() + 0.02 * hb)])
    hands = [y for y in range(armpit, top + int(0.7 * hb))
             if any(abs((s + e) / 2 - cx) > 0.08 * hb for s, e in _runs(body[y]) if e - s > 2)]
    tip = hands[-1] if hands else arm_sh + int(0.36 * hb)
    return Anchors(cx=cx, neck_y=int(shoulder - 0.012 * hb), torso_w=torso_w, waist_y=waist_y, waist_w=(cw(waist_y) + hip) / 2,
                   hem_y=int(bot - 0.037 * hb), max_top_w=2.3 * torso_w, spots=spots,
                   shoulder_y=arm_sh, cuff_y=int(arm_sh + CUFF_AT * (tip - arm_sh)), crotch_y=int(crotch), figure=(top, bot))


def _place(g: Image.Image, cat: str, sub: str | None, A: Anchors, under_w: int,
           fit: float = 1.0, length: float | None = None) -> tuple[Image.Image, tuple[int, int]]:
    """옷 → (크기 맞춘 옷, 왼쪽 위). 긴 바지는 허리~발목 길이로, 짧은 하의는 허리 폭으로, 위 옷은 몸통 폭으로 맞추고
    겹칠수록 아래 옷보다 넓게 (under_w = 이미 입힌 위 옷의 최대 폭).
    아우터 기장(length = sleeve_ratio)을 알면 세로만 따로 맞춰 밑단을 hem_target에 둔다: 폭으로만 맞추면 소매를 벌린 사진·
    아래로 퍼지는 코트는 작게 줄어 긴 코트가 엉덩이 길이로 그려진다 (12/4). 세로 배율은 가로의 MAX_STRETCH 범위 안에서.
    하의는 가로만 더 줄일 수 있다: 바닥에 펼친 바지는 허리 폭이 몸의 보이는 폭보다 넓고 다리도 벌어져 있어서, 길이로만 맞추면
    슬림 청바지가 와이드로 보이고 생성 결과도 와이드가 된다 (12/1 시험). 허리를 몸 폭의 WAIST_EASE배로 맞추고 밑단 비율은 그대로."""
    a = np.asarray(g.getchannel("A")) > 40
    h, w = a.shape
    if cat == "하의":
        band = max(float(np.median([_central_width(a, int(h * f)) for f in np.linspace(0.01, 0.05, 5)])), 1.0)
        length = A.hem_y - A.waist_y
        s = length / h if sub in FULL_LENGTH else A.waist_w * 1.45 / band
        s = min(max(s, A.waist_w / band), A.waist_w * 1.9 / band, length / h)
        sx = min(s, A.waist_w * WAIST_EASE * fit / band)
        g = g.resize((max(1, round(w * sx)), max(1, round(h * s))), Image.LANCZOS)
        return g, (round(A.cx - g.width / 2), A.waist_y)
    lo, hi = (0.2, 0.45) if cat == "원피스" else (0.5, 0.92)
    torso = max(min(_central_width(a, int(h * f)) for f in np.linspace(lo, hi, 12)), 1)
    ease = {"아우터": 1.25, "덧입기": 1.15}.get(cat, 1.1)
    s = A.torso_w * ease * fit / torso
    s = min(max(s, A.torso_w * 1.1 * fit / w, under_w * 1.06 / w), A.max_top_w / w)
    top = A.neck_y - (0.01 * mannequin_h(A) if cat == "아우터" else 0)
    sy = s
    if cat == "아우터" and length and (p := _length_points(g)):
        sy = min(max((hem_target(A, length) - top) / max(p[2], 1), s * MAX_STRETCH[0]), s * MAX_STRETCH[1])
    g = g.resize((max(1, round(w * s)), max(1, round(h * sy))), Image.LANCZOS)
    return g, (round(A.cx - g.width / 2), round(top))


def mannequin_h(A: Anchors) -> float:
    """마네킹 키 (목선~발목 거리로 어림)."""
    return (A.hem_y - A.neck_y) / 0.78


def layout(garments: list[Garment], mannequin: Image.Image) -> Image.Image:
    """마네킹 위에 안 → 밖 순서로 옷을 겹친 배치 그림 (생성의 밑그림, 생성 실패 때 대신 보여 줄 수도 있음).
    겉옷(아우터·걸친 셔츠) 아래 다른 상의가 있으면 겉옷 가운데를 열어 그린다 (open_outer)."""
    base = mannequin.convert("RGBA")
    A = measure(mannequin)
    under_w = 0
    opened = open_outer(garments)
    open_ids = {id(o) for o in opened[0]} if opened else set()
    for g in sorted(garments, key=layer_order):
        img, (x, y) = _place(g.image, g.category, g.subcategory, A, under_w, FIT_EASE.get(g.fit or "", 1.0), g.length)
        if id(g) in open_ids:  # 겉옷은 열어서 (프롬프트 OPEN_RULE과 같게)
            img = _open_front(img, A.cx - x, A.torso_w)
        shadow = Image.new("RGBA", img.size, (40, 30, 20, 0))
        shadow.putalpha(img.getchannel("A").point(lambda v: v * 0.25).filter(ImageFilter.GaussianBlur(6)))
        base.alpha_composite(shadow, (x + 2, y + 5))
        base.alpha_composite(img, (x, y))
        if g.category != "하의":
            under_w = max(under_w, img.width)
    return base.convert("RGB")


# ---------- 프롬프트 ----------

PROMPT_F2 = """Image 1 is a plain mannequin, front view, on a white background.
Image 2 is a rough flat collage that shows which garment goes where, how the layers overlap, which garments are closed, and their colors. Use it only as a guide for layering, closures and colors, not for proportions or shapes: its garments are flat cut-outs pasted on top of the mannequin.
Images 3 to {last} are the garments as product photos, for exact details:
{garments}
Dress the mannequin from image 1 in exactly these garments, layered from inside to outside: {order}.
Keep the mannequin exactly as in image 1: same body, pose, bald head, skin tone, size, position and framing; full body from head to feet; pure plain white background.
The garments are worn on the body in 3D with realistic drape and soft folds: the legs are inside the trousers and the feet come out of the hems, the arms are inside the sleeves, tops are untucked over the bottoms.
Each garment must keep exactly what its product photo shows:
- the same color and shade as its hex value above. Never shift a garment toward the color of another garment.
- the same silhouette and length. Where a fit is given above, show that fit on the mannequin.{length_rule}
- the same fabric texture (for example corduroy wales, denim wash, knit pattern, fleece pile).
{closures}
- the same collar, pockets, seams, prints, logos and labels. Never invent details.
{open_rule}Do not add shoes, accessories, bags, text, watermarks, people or extra garments."""


CLOSURES = ("- the same closures as in image 2: buttoned or zipped stays closed, open stays open. Outerwear and layering pieces that are closed "
            "in image 2 stay zipped or buttoned up, so inner layers show only where image 2 shows them.")
CLOSURES_OPEN = "- the same closures as in image 2 for every garment except the outerwear: buttoned or zipped stays closed, open stays open."
LENGTH_RULE = (" Where a length is given above, the hem ends exactly there on the mannequin, as in image 2: it was measured against the sleeves "
               "in the product photo, whose cuffs end just below the wrists. Never shorten a long coat, never lengthen a short jacket.")
OPEN_RULE = ("The outerwear ({outer}) is worn open, as in image 2: fully unzipped or unbuttoned, its two front edges hanging apart "
             "from the collar down to the hem, so the {inner} underneath is clearly visible down the center front, from the neckline over the chest to its hem. "
             "Keep the outerwear's own zipper, buttons, collar and pockets exactly as in its product photo.\n")


def opens(g: Garment) -> bool:
    """앞을 열어 입히는 겉옷: 아우터, 또는 걸쳐 입은 셔츠·블라우스 (jacket 칸. 니트 아래 이너 셔츠는 top이라 사진대로 잠김)."""
    return g.category == "아우터" or (g.category == "상의" and g.subcategory in OPEN_TOPS and g.slot == "jacket")


def open_outer(garments: list[Garment]) -> tuple[list[Garment], Garment] | None:
    """맨 바깥(들)이 여는 겉옷(opens)이고 그 아래 다른 상의(상의·덧입기·원피스)가 있으면 ([겉옷들], 바로 안의 옷).
    겉옷을 열어 입혀 안의 옷이 보이게 한다 (코트 안 재킷도 같이 연다). 겉옷만 입으면 None (열면 맨몸이 보이므로 사진대로)."""
    uppers = sorted([g for g in garments if g.category in ("상의", "덧입기", "아우터", "원피스")], key=layer_order)
    outers = []
    while uppers and opens(uppers[-1]):
        outers.insert(0, uppers.pop())
    return (outers, uppers[-1]) if outers and uppers else None


def _open_front(img: Image.Image, cx: float, torso_w: float) -> Image.Image:
    """배치 그림의 아우터를 앞이 열린 모양으로: 가운데를 목 → 밑단으로 갈수록 넓어지는 띠만큼 지운다 (안의 옷이 보이게)."""
    h = img.height
    top, bottom = OPEN_GAP[0] * torso_w / 2, OPEN_GAP[1] * torso_w / 2
    mask = Image.new("L", img.size, 255)
    ImageDraw.Draw(mask).polygon([(cx - top, 0), (cx + top, 0), (cx + bottom, h), (cx - bottom, h)], fill=0)
    out = img.copy()
    out.putalpha(ImageChops.multiply(img.getchannel("A"), mask))
    return out


def build_prompt(garments: list[Garment], A: Anchors | None = None) -> str:
    """A(마네킹 기준점)를 주면 아우터 기장(Garment.length)을 몸 기준 말로 넣는다 ("knee-length: …")."""
    gs = sorted(garments, key=layer_order)
    lines, names = [], []
    for i, g in enumerate(gs):
        name = tidy.describe(g.category, g.subcategory, g.color, g.sleeve, g.print_name)
        names.append(name)
        fit = f", {FIT_EN[g.fit]}" if g.fit in FIT_EN else ""
        length = f", {hem_words(A, g.length)}" if A and g.length else ""
        role = OPEN_TOP_ROLE if g.category == "상의" and opens(g) else ROLE.get(g.category, "garment")
        lines.append(f"- Image {i + 3}: {name} ({role}{fit}{length}), main color {g.hex}")
    opened = open_outer(gs)
    rule = OPEN_RULE.format(outer=" and ".join(names[gs.index(o)] for o in reversed(opened[0])), inner=names[gs.index(opened[1])]) if opened else ""
    measured = bool(A) and any(g.length for g in gs)
    return PROMPT_F2.format(last=len(gs) + 2, garments="\n".join(lines), order=", then ".join(names),
                            closures=CLOSURES_OPEN if opened else CLOSURES, open_rule=rule, length_rule=LENGTH_RULE if measured else "")


def cache_key(items: list[tuple], avatar: str = "female", quality: str = QUALITY) -> str:
    """같은 조합 키: [(옷 id, 사진 버전, 핏[, role])] + 마네킹 → 32자. 순서와 상관없이 같고, 옷·사진·핏·role·마네킹·프롬프트 버전·품질이 바뀌면 다르다.
    백엔드도 같은 값을 계산할 수 있게 단순한 문자열의 SHA-256 앞 32자:
      "f4|low|female|" + ",".join(정렬된 "옷id:사진버전:핏" + (role이 있으면 ":이너"·":겉"))
      (핏이 없으면 빈 칸, 예: "12:/closet-images/items/4/12.webp:", "13:/closet-images/items/4/13.webp::겉")"""
    sig = f"{PROMPT_VERSION}|{quality}|{avatar}|" + ",".join(sorted(f"{x[0]}:{x[1]}:{x[2] or ''}" + (f":{x[3]}" if len(x) > 3 and x[3] else "")
                                                                   for x in items))
    return hashlib.sha256(sig.encode()).hexdigest()[:32]


# ---------- 생성 ----------

def _png(image: Image.Image, max_side: int | None = None) -> bytes:
    im = image.copy()
    if max_side:
        im.thumbnail((max_side, max_side))
    if im.mode == "RGBA":
        bg = Image.new("RGB", im.size, "white")
        bg.paste(im, mask=im.getchannel("A"))
        im = bg
    buf = io.BytesIO()
    im.convert("RGB").save(buf, format="PNG")
    return buf.getvalue()


def _multipart(fields: dict, images: list[bytes]) -> tuple[bytes, str]:
    b = uuid.uuid4().hex
    body = io.BytesIO()
    for k, v in fields.items():
        body.write(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    for i, data in enumerate(images):
        body.write(f'--{b}\r\nContent-Disposition: form-data; name="image[]"; filename="img{i}.png"\r\nContent-Type: image/png\r\n\r\n'.encode())
        body.write(data + b"\r\n")
    body.write(f"--{b}--\r\n".encode())
    return body.getvalue(), b


def generate(images: list[bytes], prompt: str, quality: str = QUALITY, deployment: str | None = None) -> tuple[bytes, dict]:
    """Azure OpenAI 이미지 편집 (여러 장 입력) → (결과 이미지 바이트, usage). 429는 그대로, 그 밖 실패는 502."""
    if not tidy.enabled():
        raise tidy.TidyError(503, "이미지 생성 설정(AOAI_*)이 없습니다")
    fields = {"model": deployment or DEPLOYMENT or os.environ["AOAI_DEPLOYMENT"], "prompt": prompt, "size": SIZE, "quality": quality, "n": "1",
              "output_format": "jpeg", "output_compression": "92"}  # PNG보다 받는 양이 훨씬 적다
    url = os.environ["AOAI_ENDPOINT"].rstrip("/") + "/openai/v1/images/edits"
    for _ in range(2):
        body, b = _multipart(fields, images)
        req = urllib.request.Request(url, data=body, method="POST",
                                     headers={"api-key": os.environ["AOAI_KEY"], "Content-Type": f"multipart/form-data; boundary={b}"})
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                res = json.loads(r.read())
            return base64.b64decode(res["data"][0]["b64_json"]), res.get("usage", {})
        except urllib.error.HTTPError as e:
            msg = e.read()[:400].decode(errors="replace") if e.code == 400 else ""
            if e.code == 400 and "output_" in msg and "output_format" in fields:  # 이 배포가 형식 지정을 모르면 PNG로
                fields.pop("output_format")
                fields.pop("output_compression")
                continue
            raise tidy.TidyError(429 if e.code == 429 else 502, f"이미지 생성 실패 ({e.code})") from e
        except (urllib.error.URLError, TimeoutError, ConnectionError, http.client.HTTPException) as e:  # 응답 없이 끊김(RemoteDisconnected) 포함 → 502
            raise tidy.TidyError(502, "이미지 생성 서비스에 연결하지 못했습니다") from e
    raise tidy.TidyError(502, "이미지 생성 실패")


# ---------- 색 검사 ----------

def _figure(img: np.ndarray) -> tuple[int, int, float] | None:
    """흰 배경 위 사람 모양 → (머리끝 y, 머리 가운데 x, 키 H)."""
    body = np.abs(img.astype(int) - 255).sum(2) > 40
    ys = np.flatnonzero(body.mean(1) > 0.003)
    if len(ys) < 10:
        return None
    top, bottom = int(ys[0]), int(ys[-1])
    h = bottom - top
    head = body[top: top + max(1, int(h * 0.06))]
    xs = np.flatnonzero(head.any(0))
    return top, int(np.median(xs)) if len(xs) else img.shape[1] // 2, float(h)


def _spot_lab(img: np.ndarray, fig: tuple[int, int, float], spot: tuple[float, float], side: int) -> np.ndarray:
    top, cx, h = fig
    y = int(top + spot[0] * h)
    x = int(cx + side * spot[1] * h)
    r = max(2, int(0.012 * h))
    patch = img[max(0, y - 2 * r): y + 2 * r, max(0, x - r): x + r].reshape(-1, 3)
    return np.median(to_lab(patch), axis=0)


def color_diff(a: np.ndarray, b: np.ndarray) -> float:
    """Lab 거리, 밝기는 반만 (입으면 그늘·조명으로 밝기가 달라진다)."""
    d = a - b
    return float(np.sqrt((0.5 * d[0]) ** 2 + d[1] ** 2 + d[2] ** 2))


DEFAULT_SPOTS = {"arm": (0.31, 0.112), "shin": (0.75, 0.046), "thigh": (0.575, 0.042), "chest": (0.29, 0.0)}  # 여성 마네킹 실측


def check_colors(result: Image.Image, garments: list[Garment], spots: dict | None = None, covered: float | None = None) -> list[dict]:
    """정해진 자리(정강이·허벅지 = 하의, 팔 = 가장 바깥 긴소매 옷, 가슴 = 겉옷이 없을 때 상의 / 아우터를 열어 입혔으면 바로 안의 옷)의 색이 원본 옷과 비슷한지.
    무늬 있는 옷·자리를 정할 수 없는 옷은 건너뛴다. covered = 아우터 밑단 높이(키 비율, hem_rel): 하의 자리가 그보다 위면
    코트에 가려 코트 색을 재게 되므로 건너뛴다 (12/4: 긴 코트는 정강이를 덮어 늘 실패 → 다시 만들기로 요금만 두 배). 반환: [{id, spot, diff, ok}]"""
    spots = spots or DEFAULT_SPOTS
    img = np.asarray(result.convert("RGB"))
    fig = _figure(img)
    if fig is None:
        return [{"id": None, "spot": "figure", "diff": None, "ok": False}]
    out = []

    def check(g: Garment, name: str, spot: tuple[float, float], sides: tuple[int, ...]) -> None:
        if not g.solid:
            return
        diff = min(color_diff(_spot_lab(img, fig, spot, s), g.lab) for s in sides)
        out.append({"id": g.id, "spot": name, "diff": round(diff, 1), "ok": diff <= MAX_COLOR_DIFF})

    bottoms = [g for g in garments if g.category == "하의"]
    uppers = sorted([g for g in garments if g.category in ("상의", "덧입기", "아우터", "원피스")], key=layer_order)
    for g in bottoms:
        name = "shin" if g.subcategory in FULL_LENGTH else "thigh"
        if covered is None or covered < spots[name][0] - 0.03:
            check(g, name, spots[name], (-1, 1))
    if uppers and uppers[-1].sleeve in LONG_SLEEVES:
        check(uppers[-1], "arm", spots["arm"], (-1, 1))
    if len(uppers) == 1 and uppers[0].category in ("상의", "원피스"):
        check(uppers[0], "chest", spots["chest"], (0,))
    elif opened := open_outer(garments):  # 열린 아우터 사이로 안의 옷이 보여야 한다 (닫힌 채로 나오면 여기서 실패 → 다시 생성)
        check(opened[1], "chest", spots["chest"], (0,))
    return out


# ---------- 전체 ----------

def fit(garments: list[Garment], mannequin: Image.Image | None = None, quality: str = QUALITY, retries: int = 1,
        deployment: str | None = None) -> tuple[Image.Image, dict]:
    """코디 → (입힌 사진 RGB, 정보 {ms, cost_usd, colors, passed, tries, prompt_version, quality}).
    색 검사에 실패하면 retries번까지 다시 만든다 (요금·시간이 그만큼 더 든다).
    첫 생성이 실패하면 오류(429 = 한도)를 올려 보내고, 다시 만들기가 실패하면 (한도에 걸려 429 등) 앞 결과를 돌려준다."""
    mannequin = mannequin or load_mannequin()
    A = measure(mannequin)
    spots = A.spots
    covered = max((hem_rel(A, g.length) for g in garments if g.length), default=None)  # 긴 코트가 덮는 하의 자리는 색 검사에서 뺌
    images = [_png(mannequin), _png(layout(garments, mannequin))]
    images += [_png(g.image, REF_SIDE) for g in sorted(garments, key=layer_order)]
    prompt = build_prompt(garments, A)
    start, cost, usage = time.perf_counter(), 0.0, {}
    tries = 0
    while tries <= retries:
        try:
            data, usage = generate(images, prompt, quality, deployment)
        except tidy.TidyError:
            if tries == 0:
                raise
            break
        tries += 1
        cost += tidy.cost_usd(usage)
        result = Image.open(io.BytesIO(data)).convert("RGB")
        colors = check_colors(result, garments, spots, covered)
        if all(c["ok"] for c in colors):
            break
    ms = round((time.perf_counter() - start) * 1000)
    return result, {"ms": ms, "cost_usd": round(cost, 5), "colors": colors, "passed": all(c["ok"] for c in colors), "tries": tries,
                    "prompt_version": PROMPT_VERSION, "quality": quality, "usage": usage}


def to_webp(image: Image.Image, quality: int = 85) -> bytes:
    buf = io.BytesIO()
    image.convert("RGB").save(buf, format="WEBP", quality=quality)
    return buf.getvalue()


def main() -> None:
    ap = argparse.ArgumentParser(description="가상 피팅 시험: 옷 목록(JSON) → 마네킹에 입힌 사진·시간·요금·색 검사")
    ap.add_argument("items", type=Path)
    ap.add_argument("--quality", default=QUALITY, choices=["low", "medium", "high"])
    ap.add_argument("--layout-only", action="store_true", help="생성 없이 배치 그림만 (요금 0)")
    ap.add_argument("--gender", default="female", choices=list(MANNEQUINS))
    a = ap.parse_args()
    spec = json.loads(a.items.read_text(encoding="utf-8"))
    from ml.background import BackgroundRemover

    rm = BackgroundRemover()
    garments = [Garment(id=str(i), category=s["category"], image=cutout(Image.open(s["path"]), rm), subcategory=s.get("subcategory"),
                        color=s.get("color"), sleeve=s.get("sleeve"), print_name=s.get("print"), fit=s.get("fit"), slot=s.get("slot"))
                for i, s in enumerate(spec)]
    key = cache_key([(str(i), s["path"], s.get("fit")) for i, s in enumerate(spec)], a.gender, a.quality)
    out = Path("out/fitting")
    out.mkdir(parents=True, exist_ok=True)
    man = load_mannequin(a.gender)
    layout(garments, man).save(out / f"{key}_layout.jpg", quality=85)
    if a.layout_only:
        print(out / f"{key}_layout.jpg")
        return
    result, info = fit(garments, man, quality=a.quality)
    (out / f"{key}.webp").write_bytes(to_webp(result))
    print(f"{out / key}.webp | {info['ms'] / 1000:.1f}초 | ${info['cost_usd']:.4f} | 색 {'통과' if info['passed'] else '실패'} {info['colors']}")


if __name__ == "__main__":
    main()
