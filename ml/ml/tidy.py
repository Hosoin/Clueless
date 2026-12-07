"""옷 사진 정리 (AI 이미지 편집): 크롭 → 고스트 마네킹 정면 상품 사진 → 옷장 화면용 합성.
추천에는 원본 크롭 벡터를 그대로 쓴다.

흐름: 분류값으로 영어 옷 설명을 만들고 → 프롬프트(버전 관리) → Azure OpenAI 이미지 편집 → 배경 제거 후 종류별 기준 위치로 맞춤
     → 품질 검사(원본 크롭과 FashionCLIP 유사도)
- API는 옷장 화면용 사진만 준다 (12/4부터. 아바타용 투명 PNG는 백엔드가 쓰지 않아 응답에서 뺌. 가상 피팅은 fitting.py가 옷 사진을 직접 가공).
  종류별 기준 위치(normalize)와 투명 PNG 저장(to_rgba_png)은 아래 시험 명령에서만 쓴다
- 입력은 배경을 지운 크롭만 (원본 사진·사람·얼굴이 서비스 밖으로 나가지 않게)
- 설정: AOAI_ENDPOINT, AOAI_KEY, AOAI_DEPLOYMENT (옷 정리 배포, 지금 gpt-image-25-flare) (ml/.env 또는 환경 변수, 값은 출력하지 않음)
- 요금: gpt-image-2.5 1장 약 $0.023 (입력 이미지 약 1,500 + 출력 약 340 토큰, 11/26 실측). flare도 같음 (12/3 VM 실측)

프롬프트 시험 (직접 찍은 사진만, 중고거래·웹 사진 금지):
  uv run python -m ml.tidy 사진.jpg --category 상의 --sub 니트 --color 블랙 --sleeve 긴팔 [--version v2 v3]
  → out/tidy/<사진이름>_<버전>.webp(옷장 화면), _avatar.png(기준 위치에 맞춘 투명 PNG, 확인용) + 유사도·요금 출력
"""

import argparse
import base64
import http.client
import io
import json
import os
import urllib.request
import uuid
from pathlib import Path

import numpy as np
from PIL import Image

from ml.settings import load_env

load_env("AOAI_")

PROMPT_VERSION = "v3"
SIZE = "1024x1024"  # 옷장 격자가 정사각이라 정사각으로 (크롭도 정사각)
QUALITY = "medium"
# 품질 기준 (12/1, fruits 35장: 정상 15 + 어려운 실사진 15 + 색을 바꾸게 한 실패 5)
# 정상은 유사도 0.766~0.947·색 차이 1~9, 색 바꿈 실패는 유사도 0.64~0.85(유사도로는 일부 놓침)·색 차이 63~93
# shortcut: 작은 로고가 다른 브랜드로 바뀐 경우(유사도 0.795, 색 차이 7)는 두 기준으로 못 잡는다
# 12/7 0.75 → 0.70: 주말 실사용 43벌 중 구겨지거나 접힌 사진 5벌이 0.71~0.75로 떨어졌는데 결과는 모두 같은 옷이었다
# shortcut: 서로 다른 옷끼리도 0.71까지 나온 적이 있다(12쌍 132조합 중 최고), 다른 옷이 통과하는 사례가 보이면 다시 올린다
MIN_SIMILARITY = 0.70  # 원본 크롭과 결과의 FashionCLIP 코사인 유사도
MAX_COLOR_SHIFT = 25.0  # 옷 픽셀 중앙값 색의 Lab 거리(ΔE). 색이 바뀌면 60 이상
PRICE_PER_M = {"text": 5.0, "image_in": 8.0, "image_out": 30.0}  # gpt-image-2.5 flare·sunburst 공통 Global 단가 ($/1M 토큰)

COLOR_EN = {"화이트": "white", "아이보리": "ivory", "베이지": "beige", "카멜": "camel", "브라운": "brown", "블랙": "black", "차콜": "charcoal",
            "그레이": "grey", "네이비": "navy", "데님": "denim blue", "스카이": "sky blue", "카키": "khaki", "그린": "green", "버건디": "burgundy",
            "레드": "red", "핑크": "pink", "옐로": "yellow", "퍼플": "purple"}
SUB_EN = {"티셔츠": "T-shirt", "셔츠": "shirt", "블라우스": "blouse", "니트": "knit sweater", "맨투맨": "sweatshirt", "후드": "hoodie",
          "뷔스티에": "bustier top", "조끼": "vest", "카디건": "knit cardigan", "데님": "denim jeans", "슬랙스": "slacks",
          "와이드 팬츠": "wide-leg trousers", "스커트": "skirt", "카고 팬츠": "cargo pants", "트레이닝 팬츠": "track pants", "레깅스": "leggings",
          "반바지": "shorts", "재킷": "jacket", "코트": "coat", "패딩": "padded puffer jacket", "점퍼": "zip-up jumper",
          "원피스": "dress", "셔츠 원피스": "shirt dress", "니트 원피스": "knit dress"}
CAT_EN = {"상의": "top", "덧입기": "layering top", "하의": "bottoms", "아우터": "outerwear", "원피스": "dress"}
SLEEVE_EN = {"민소매": "sleeveless", "반팔": "short-sleeve", "7부": "three-quarter-sleeve", "긴팔": "long-sleeve"}
PRINT_EN = {"스트라이프": "striped", "체크": "checked", "도트": "polka-dot", "플라워": "floral", "프린트": "printed"}
BOTTOMS = {"하의"}


def describe(category: str, subcategory: str | None = None, color: str | None = None, sleeve: str | None = None,
             print_name: str | None = None) -> str:
    """분류값(앱 이름) → 영어 옷 설명. 예: ("상의", "니트", "블랙", "긴팔", "무지") → "black long-sleeve knit sweater".
    하의에는 소매를 붙이지 않는다. 모르는 값은 뺀다."""
    words = [COLOR_EN.get(color or ""), PRINT_EN.get(print_name or ""),
             None if category in BOTTOMS else SLEEVE_EN.get(sleeve or ""), SUB_EN.get(subcategory or "") or CAT_EN.get(category, "garment")]
    return " ".join(w for w in words if w)


def _hanger(category: str, subcategory: str | None) -> str:
    if category in BOTTOMS:
        return ("hanging from a clip trouser hanger with two clips on the waistband, legs straight down" if subcategory != "스커트"
                else "hanging from a clip skirt hanger with two clips on the waistband")
    return "hanging alone on a natural light-wood hanger, front facing and perfectly straight"


PROMPT_V1 = """Edit the provided photo. Use the exact garment from the input image — do not replace it with a different garment.
Show this exact {desc} hanging alone on a natural light-wood hanger, front facing and perfectly straight, suspended from a thin horizontal wardrobe rail near the top of the frame.
Background: plain warm beige wall, soft diffused natural daylight from the left, gentle soft shadow behind the garment. Minimal, clean e-commerce product photo, centered, portrait, garment fills about 70% of the frame.
Preserve exactly: color and shade, silhouette, proportions, length, sleeve length, neckline, collar, buttons, zippers, pockets, seams, knit/rib texture, print, logo and label positions. Smooth only heavy wrinkles.
Remove: floor, bed, hands, people, phone screenshot UI, black borders, other clothes and objects.
Do not add: people, mannequins, text, watermarks, new logos, accessories, extra garments.
Garment fidelity is more important than styling."""

# v2: 11/26 시험에서 나온 문제 반영 — 작게 찍힌 옷의 로고·줄무늬를 지어냄, 잘린 프린트를 어색하게 옮김, 하의도 상의용 옷걸이,
#     정사각 옷장 격자, 입력이 배경 지운 크롭(흰 배경)
PROMPT_V2 = """Edit the provided image. It shows one garment cut out on a white background. Keep this exact garment — do not redesign it or replace it with a different garment.
Show this {desc} {hanger}, suspended from a thin horizontal wardrobe rail near the top of the frame.
Background: plain warm beige wall, soft diffused natural daylight from the left, gentle soft shadow behind the garment. Clean e-commerce product photo, square image, garment centered and filling about 70% of the frame. Every closet photo uses this same wall, rail, light and framing.
Preserve exactly: color and shade, silhouette, proportions, length, sleeve length, neckline, collar, buttons, zippers, pockets, seams, knit or rib texture, and every print, logo and label in its original position and size.
Only show details that are clearly visible in the input. If a logo, stripe or print is too small or blurry to read, keep it as a plain area of the same color — never invent brand logos, letters, numbers or extra stripes.
If a print or text is cut off at the edge of the input, keep only the visible part and let it end cleanly; do not complete missing letters.
Smooth only heavy wrinkles and remove fluff or lint; keep the natural fabric texture.
Do not add: people, mannequins, hands, text, watermarks, new logos, accessories, tags or extra garments.
Garment fidelity is more important than styling."""

# v3: 아바타 2D 겹쳐 입히기용. 옷걸이 대신 고스트 마네킹 정면, 흰 배경(배경 제거가 쉬움). 옷장 화면 배경은 코드로 합성해 모든 옷을 같게
PROMPT_V3 = """Edit the provided image. It shows one garment cut out on a white background. Keep this exact garment — do not redesign it or replace it with a different garment.
Show this {desc} as a ghost-mannequin product photo: straight front view, symmetric, with natural worn volume but no visible mannequin, body, hanger or stand. {pose}
Pure plain white background, no shadow, no floor, no props. Square image, garment centered with empty margin on every side.
Preserve exactly: color and shade, silhouette, proportions, length, sleeve length, neckline, collar, buttons, zippers, pockets, seams, knit or rib texture, and every print, logo and label in its original position and size.
Only show details that are clearly visible in the input. If a logo, stripe or print is too small or blurry to read, keep it as a plain area of the same color — never invent brand logos, letters, numbers or extra stripes.
If a print or text is cut off at the edge of the input, keep only the visible part and let it end cleanly; do not complete missing letters.
Smooth only heavy wrinkles and remove fluff or lint; keep the natural fabric texture.
Do not add: people, skin, hands, mannequins, text, watermarks, new logos, accessories, tags or extra garments.
Garment fidelity is more important than styling."""

PROMPTS = {"v1": PROMPT_V1, "v2": PROMPT_V2, "v3": PROMPT_V3}


def build_prompt(category: str, subcategory: str | None = None, color: str | None = None, sleeve: str | None = None,
                 print_name: str | None = None, version: str = PROMPT_VERSION, recolor: bool = False) -> tuple[str, str]:
    """(프롬프트, 옷 설명). recolor: 사용자가 확인 카드에서 사진과 다른 색을 골랐으면 그 색으로 바꿔 그리게 한다."""
    desc = describe(category, subcategory, color, sleeve, print_name)
    prompt = PROMPTS[version].format(desc=desc, hanger=_hanger(category, subcategory), pose=_pose(category, subcategory))
    if recolor and COLOR_EN.get(color or ""):
        c = COLOR_EN[color]
        prompt = prompt.replace("Preserve exactly: color and shade, ", "Preserve exactly: ") + (
            f"\nRecolor: the owner says this garment's true color is {c}. Change the garment's main fabric color to {c} "
            f"(the photo's lighting or camera made it look different). Keep the pattern layout, stitching, labels and all details; "
            f"only the base fabric color changes to {c}.")
    return prompt, desc


def _pose(category: str, subcategory: str | None) -> str:
    """아바타 A포즈에 맞추기 쉽게 소매·다리 모양을 고정한다."""
    if category in BOTTOMS:
        return "Skirt hangs straight and flat." if subcategory == "스커트" else "Both legs hang straight down side by side."
    return "Sleeves hang down slightly away from the body, like a relaxed A-pose."


# 아바타 칸에 겹쳐 입히려고 정사각 캔버스(CANVAS) 위 같은 자리에 둔다: (위쪽 시작 비율, 맞출 폭 비율, 최대 높이 비율)
# 상의·아우터·덧입기는 폭(어깨)을, 하의·원피스는 높이를 기준으로 맞춘다. 위쪽 시작 = 상의 목선·하의 허리선
CANVAS = 1024
LAYOUT = {"상의": ("width", 0.14, 0.62, 0.62), "덧입기": ("width", 0.14, 0.62, 0.62), "아우터": ("width", 0.12, 0.70, 0.80),
          "원피스": ("height", 0.12, 0.66, 0.80), "하의": ("height", 0.12, 0.60, 0.80)}
DISPLAY_BG = (239, 231, 219)  # 옷장 화면 배경 (따뜻한 베이지)


def normalize(rgba: Image.Image, category: str) -> Image.Image:
    """배경을 지운 옷(RGBA) → CANVAS 정사각 투명 PNG, 종류별 기준 위치·크기 (가로 가운데)."""
    box = rgba.getchannel("A").point(lambda a: 255 if a > 20 else 0).getbbox() or (0, 0, *rgba.size)
    g = rgba.crop(box)
    mode, top, size, max_h = LAYOUT.get(category, LAYOUT["상의"])
    scale = (size * CANVAS / g.width) if mode == "width" else (max_h * CANVAS / g.height)
    scale = min(scale, max_h * CANVAS / g.height, (size if mode == "height" else 0.9) * CANVAS / g.width)
    g = g.resize((max(1, round(g.width * scale)), max(1, round(g.height * scale))), Image.LANCZOS)
    out = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
    out.alpha_composite(g, ((CANVAS - g.width) // 2, round(top * CANVAS)))
    return out


DISPLAY_PAD = 0.08  # 옷장 화면은 옷 둘레 여백 8%만 (아바타 기준 위치의 큰 여백 없이 격자에서 크게 보이게)


def display(garment: Image.Image) -> Image.Image:
    """옷장 화면용: 옷만 정사각으로 크게 잘라 같은 베이지 배경 + 옅은 그림자. 모든 옷이 같은 배경·여백."""
    from PIL import ImageFilter

    box = garment.getchannel("A").getbbox()
    if box:
        side = round(max(box[2] - box[0], box[3] - box[1]) * (1 + 2 * DISPLAY_PAD))
        cx, cy = (box[0] + box[2]) // 2, (box[1] + box[3]) // 2
        sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
        sq.alpha_composite(garment.crop((cx - side // 2, cy - side // 2, cx - side // 2 + side, cy - side // 2 + side)))
        garment = sq.resize((CANVAS, CANVAS), Image.LANCZOS)
    bg = Image.new("RGBA", garment.size, (*DISPLAY_BG, 255))
    shadow = Image.new("RGBA", garment.size, (60, 45, 30, 0))
    shadow.putalpha(garment.getchannel("A").point(lambda a: a * 0.28).filter(ImageFilter.GaussianBlur(18)))
    bg.alpha_composite(shadow, (10, 14))
    bg.alpha_composite(garment)
    return bg.convert("RGB")


def postprocess(clf, png: bytes, category: str) -> tuple[Image.Image, Image.Image, Image.Image]:
    """생성 결과 → (기준 위치 투명 RGBA, 옷장 화면용 RGB, 품질 비교용 흰 배경 RGB). 배경 제거는 분석과 같은 u2net. API는 앞의 것을 쓰지 않음"""
    img = Image.open(io.BytesIO(png)).convert("RGB")
    mask = clf.remover.mask(img)
    rgba = img.convert("RGBA")
    rgba.putalpha(Image.fromarray((mask * 255).astype(np.uint8)))
    garment = normalize(rgba, category)
    white = Image.new("RGB", garment.size, "white")
    white.paste(garment, mask=garment.getchannel("A"))
    return garment, display(garment), white


def enabled() -> bool:
    return all(os.environ.get(k) for k in ("AOAI_ENDPOINT", "AOAI_KEY", "AOAI_DEPLOYMENT"))


class TidyError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


def generate(image_png: bytes, prompt: str, size: str = SIZE, quality: str = QUALITY) -> tuple[bytes, dict]:
    """Azure OpenAI 이미지 편집 → (결과 PNG, usage). 429는 그대로 (백엔드가 나중에 다시), 그 밖 실패는 502."""
    if not enabled():
        raise TidyError(503, "이미지 정리 설정(AOAI_*)이 없습니다")
    boundary = uuid.uuid4().hex
    fields = {"model": os.environ["AOAI_DEPLOYMENT"], "prompt": prompt, "size": size, "quality": quality, "n": "1"}
    body = io.BytesIO()
    for k, v in fields.items():
        body.write(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    body.write(f'--{boundary}\r\nContent-Disposition: form-data; name="image"; filename="crop.png"\r\nContent-Type: image/png\r\n\r\n'.encode())
    body.write(image_png + f"\r\n--{boundary}--\r\n".encode())
    url = os.environ["AOAI_ENDPOINT"].rstrip("/") + "/openai/v1/images/edits"
    req = urllib.request.Request(url, data=body.getvalue(), method="POST",
                                 headers={"api-key": os.environ["AOAI_KEY"], "Content-Type": f"multipart/form-data; boundary={boundary}"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            res = json.loads(r.read())
    except urllib.error.HTTPError as e:
        raise TidyError(429 if e.code == 429 else 502, f"이미지 생성 실패 ({e.code})") from e
    except (urllib.error.URLError, TimeoutError, ConnectionError, http.client.HTTPException) as e:  # 연결 실패·시간 초과·응답 없이 끊김(RemoteDisconnected) → 502 (예전엔 끊김이 500으로 샜다)
        raise TidyError(502, "이미지 생성 서비스에 연결하지 못했습니다") from e
    return base64.b64decode(res["data"][0]["b64_json"]), res.get("usage", {})


def cost_usd(usage: dict) -> float:
    d = usage.get("input_tokens_details", {})
    return round((d.get("text_tokens", 0) * PRICE_PER_M["text"] + d.get("image_tokens", 0) * PRICE_PER_M["image_in"]
                  + usage.get("output_tokens", 0) * PRICE_PER_M["image_out"]) / 1e6, 5)


def color_shift(clf, crop: Image.Image, garment_on_white: Image.Image) -> float:
    """원본 크롭과 결과의 옷 색 차이 (옷 픽셀 중앙값 색의 Lab 거리). 크면 색이 바뀐 것."""
    from ml.vocab import _lab

    def median_lab(img: Image.Image) -> np.ndarray | None:
        img = img.convert("RGB")
        px = np.array(img)[clf.remover.mask(img)]
        return _lab(np.median(px, axis=0)) if len(px) else None

    a, b = median_lab(crop), median_lab(garment_on_white)
    return 0.0 if a is None or b is None else float(np.linalg.norm(a - b))


def passed(sim: float, shift: float) -> bool:
    return sim >= MIN_SIMILARITY and shift <= MAX_COLOR_SHIFT


def recrop_screenshot(clf, crop: Image.Image) -> Image.Image:
    """화면 캡처가 통째로 남은 예전 크롭(12/2 #165 전에 올린 옷)이면 분석처럼 다시 자른다: 흰 여백 → 검은 띠 → 배경 제거 → 옷만.
    검은 띠가 없으면(보통 크롭) 그대로 둔다."""
    from ml.background import crop_with_fallback, strip_white_padding, trim_screen_bars

    stripped = strip_white_padding(crop.convert("RGB"))
    trimmed = trim_screen_bars(stripped)
    if trimmed is stripped:
        return crop
    return crop_with_fallback(np.array(trimmed), clf.remover.mask(trimmed))[1]


def median_color(clf, image: Image.Image) -> np.ndarray | None:
    """옷 픽셀(배경 제거 마스크) 중앙값 RGB. 옷을 못 찾으면 None."""
    image = image.convert("RGB")
    px = np.array(image)[clf.remover.mask(image)]
    return np.median(px, axis=0) if len(px) else None


def recolor_wanted(clf, crop: Image.Image, color: str | None, photo_color: str | None) -> tuple[bool, np.ndarray | None]:
    """(사용자가 색을 바꿨는지, 사진의 옷 색). 프롬프트(그 색으로 그리기)와 judge(그 색 기준)가 같은 답을 쓰게 한 곳에서 정한다.
    분석이 붙인 이름만 다르고 사진의 옷 색은 이미 사용자 색이면(네이비로 읽힌 검은 옷, 12/3 실사용 9벌) 바꿀 색이 없다 → False."""
    from ml.vocab import FRONT_COLORS, nearest_front_color

    if not (photo_color and color in FRONT_COLORS and color != photo_color):
        return False, None
    src = median_color(clf, crop)
    return not (src is not None and nearest_front_color(src) == color), src


def judge(clf, crop: Image.Image, garment_on_white: Image.Image, color: str | None,
          photo_color: str | None = None) -> tuple[bool, float, float, bool]:
    """품질 검사 → (통과, 유사도, 색 차이, 사용자가 색을 바꿨는지).

    photo_color: 분석이 사진에서 고른 색(백엔드가 meta_json.color_name에서 보냄), color: 사용자가 확인 카드에서 고른 색.
    둘이 다르고 사진의 옷 색(중앙값)도 사용자 색이 아니면 사용자가 색을 바꾼 것이고, 정리 프롬프트가 사용자 색으로 그리므로
    - 색: 결과 색의 이름이 사용자 색이거나, 결과가 원본보다 사용자 색(앱 견본)에 가까워졌으면 통과
      (12/7 전에는 결과가 원본보다 견본에 더 가까워야 했다: 견본은 한 점이라 차콜 → 블랙처럼 가까운 색은 잘 칠해져도 떨어졌다)
    - 모양: 색이 바뀌면 FashionCLIP 유사도가 낮아지므로 흑백으로 바꿔 비교 (다른 옷을 지어내면 흑백이어도 낮음)
    같거나 photo_color가 없으면 지금처럼 원본 크롭과 비교 (유사도 ≥ MIN_SIMILARITY, 색 차이 ≤ MAX_COLOR_SHIFT)."""
    from ml.vocab import FRONT_COLORS, _lab, nearest_front_color

    shift = color_shift(clf, crop, garment_on_white)
    override, src = recolor_wanted(clf, crop, color, photo_color)
    if not override:
        sim = similarity(clf, crop, garment_on_white)
        # 이름만 달랐던 옷(src를 잼): 결과에서 옷을 못 찾으면 color_shift가 0이라 통과해 버리므로 실패로
        found = src is None or median_color(clf, garment_on_white) is not None
        return passed(sim, shift) and found, sim, shift, False
    gray = lambda im: im.convert("L").convert("RGB")  # noqa: E731
    sim = similarity(clf, gray(crop), gray(garment_on_white))
    out = median_color(clf, garment_on_white)
    hex_ = FRONT_COLORS[color]
    target = _lab([int(hex_[i:i + 2], 16) for i in (1, 3, 5)])
    # 원본이나 결과에서 옷 색을 못 재면 사용자 색으로 바뀌었는지 알 수 없으니 실패
    toward_user = out is not None and src is not None and (
        nearest_front_color(out) == color or np.linalg.norm(_lab(out) - target) < np.linalg.norm(_lab(src) - target))
    return bool(sim >= MIN_SIMILARITY and toward_user), sim, shift, True


def fail_reasons(ok: bool, sim: float, shift: float, recolored: bool) -> list[str]:
    """품질 검사 실패 이유 (로그용, 통과면 빈 목록). similarity: 모양이 원본과 다름(다른 옷을 지어냄),
    color: 색이 원본과 다름, recolor: 사용자가 고른 색으로 바뀌지 않음, no_garment: 결과에서 옷을 못 찾음 (judge의 기준과 같게)."""
    if ok:
        return []
    out = ["similarity"] if sim < MIN_SIMILARITY else []
    if recolored:
        return out or ["recolor"]
    out += ["color"] if shift > MAX_COLOR_SHIFT else []
    return out or ["no_garment"]  # 모양·색 수치는 통과인데 실패 = judge가 결과에서 옷을 못 찾은 경우뿐


def similarity(clf, crop: Image.Image, garment_on_white: Image.Image) -> float:
    """원본 크롭과 결과(배경을 지우고 흰 배경에 둔 옷)의 FashionCLIP 코사인 유사도.
    원본을 0·90·180·270도로 돌려 본 것 중 가장 높은 값: 정리 결과는 늘 똑바로 선 옷이라, 옆으로 눕혀 찍은 사진은 같은 옷이어도
    그대로 비교하면 낮게 나온다 (12/7 누운 패딩 0.65 → 0.82). 서로 다른 옷은 돌려도 거의 안 오른다 (132쌍 평균 +0.008, 최고 그대로)."""
    crop, b = crop.convert("RGB"), clf.embed(garment_on_white.convert("RGB"))
    b = b / np.linalg.norm(b)
    best = -1.0
    for turn in range(4):
        a = clf.embed(crop.rotate(turn * 90, expand=True, fillcolor="white") if turn else crop)
        best = max(best, float(np.dot(a, b) / np.linalg.norm(a)))
    return best


def to_png(image: Image.Image) -> bytes:
    buf = io.BytesIO()
    image.convert("RGB").save(buf, format="PNG")
    return buf.getvalue()


def to_webp(image: Image.Image) -> bytes:
    buf = io.BytesIO()
    image.convert("RGB").save(buf, format="WEBP", quality=90)
    return buf.getvalue()


def to_rgba_png(image: Image.Image) -> bytes:
    buf = io.BytesIO()
    image.save(buf, format="PNG")  # optimize=True는 4배 느리고(167ms→42ms) 파일도 작아지지 않는다
    return buf.getvalue()


def main() -> None:
    ap = argparse.ArgumentParser(description="프롬프트 시험: 직접 찍은 옷 사진 1장 → 버전별 정리본·유사도·요금")
    ap.add_argument("image", type=Path)
    ap.add_argument("--category", required=True)
    ap.add_argument("--sub")
    ap.add_argument("--color")
    ap.add_argument("--sleeve")
    ap.add_argument("--print", dest="print_name")
    ap.add_argument("--version", nargs="+", default=[PROMPT_VERSION], choices=list(PROMPTS))
    a = ap.parse_args()
    from ml.garment import GarmentClassifier

    clf = GarmentClassifier()
    _, crop, _ = clf.analyze(Image.open(a.image))  # 서비스와 같은 크롭을 입력으로
    out_dir = Path("out/tidy")
    out_dir.mkdir(parents=True, exist_ok=True)
    for v in a.version:
        prompt, desc = build_prompt(a.category, a.sub, a.color, a.sleeve, a.print_name, v)
        png, usage = generate(to_png(crop), prompt)
        garment, shown, white = postprocess(clf, png, a.category)
        dst = out_dir / f"{a.image.stem}_{v}.webp"
        dst.write_bytes(to_webp(shown))
        (out_dir / f"{a.image.stem}_{v}_avatar.png").write_bytes(to_rgba_png(garment))
        sim, shift = similarity(clf, crop, white), color_shift(clf, crop, white)
        print(f"{v}: {dst} | 설명 \"{desc}\" | 유사도 {sim:.3f} 색 차이 {shift:.1f} ({'통과' if passed(sim, shift) else '실패'}) | ${cost_usd(usage):.4f}")


if __name__ == "__main__":
    main()
