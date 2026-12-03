"""옷 사진 정리: 옷 설명·프롬프트, 설정 없음, API(가짜 생성·유사도). 실제 Azure는 부르지 않는다. 실행: uv run python -m tests.test_tidy"""

import base64
import io
import os

for k in ("AOAI_ENDPOINT", "AOAI_KEY", "AOAI_DEPLOYMENT"):
    os.environ[k] = ""  # 테스트는 Azure를 부르지 않게

from fastapi.testclient import TestClient
from PIL import Image

from ml import api, tidy

# 옷 설명: 앱 이름 → 영어, 하의는 소매를 안 붙이고, 모르는 값은 뺀다
assert tidy.describe("상의", "니트", "블랙", "긴팔", "무지") == "black long-sleeve knit sweater"
assert tidy.describe("덧입기", "카디건", "네이비", "긴팔", "스트라이프") == "navy striped long-sleeve knit cardigan"
assert tidy.describe("하의", "데님", "데님", "긴팔") == "denim blue denim jeans"
assert tidy.describe("아우터") == "outerwear"

# 아바타용 PNG: 투명·반투명 픽셀이 저장 뒤에도 그대로 (무손실)
_rgba = Image.new("RGBA", (4, 4), (10, 20, 30, 0))
_rgba.putpixel((1, 1), (200, 100, 50, 128))
_rgba.putpixel((2, 2), (1, 2, 3, 255))
_back = Image.open(io.BytesIO(tidy.to_rgba_png(_rgba)))
assert _back.format == "PNG" and _back.mode == "RGBA" and _back.tobytes() == _rgba.tobytes()

# 프롬프트: 하의는 집게 옷걸이, 상의는 나무 옷걸이, 지어내지 않기·잘린 프린트 규칙 (v2)
p, desc = tidy.build_prompt("하의", "슬랙스", "블랙", version="v2")
assert "clip trouser hanger" in p and desc in p and "never invent" in p and "cut off" in p
assert "light-wood hanger" in tidy.build_prompt("상의", "셔츠", version="v2")[0]
assert "skirt hanger" in tidy.build_prompt("하의", "스커트", version="v2")[0]

# v3 (기본): 고스트 마네킹 정면, 흰 배경, 종류별 자세
p3 = tidy.build_prompt("상의", "니트", "블랙", "긴팔")[0]
assert "ghost-mannequin" in p3 and "A-pose" in p3 and "hanger" not in p3.split("no visible")[0] and "never invent" in p3
assert "legs hang straight" in tidy.build_prompt("하의", "슬랙스")[0]

# 위치 맞추기: 크기·자리가 다른 옷도 같은 캔버스의 기준 자리로 (상의는 폭, 하의는 높이 기준)
def blob(w, h, x, y, size=(800, 900)):
    im = Image.new("RGBA", size, (0, 0, 0, 0)); im.paste((20, 30, 80, 255), (x, y, x + w, y + h)); return im
for im in (blob(300, 260, 40, 500), blob(600, 520, 100, 50)):
    box = tidy.normalize(im, "상의").getchannel("A").getbbox()
    assert box[1] == round(0.14 * tidy.CANVAS) and abs((box[2] - box[0]) - 0.62 * tidy.CANVAS) <= 2 and abs(box[0] + box[2] - tidy.CANVAS) <= 2, box
box = tidy.normalize(blob(200, 500, 10, 10), "하의").getchannel("A").getbbox()
assert box[1] == round(0.12 * tidy.CANVAS) and abs((box[3] - box[1]) - 0.80 * tidy.CANVAS) <= 2, box
shown = tidy.display(tidy.normalize(blob(300, 300, 0, 0), "상의"))
assert shown.mode == "RGB" and shown.getpixel((2, 2)) == tidy.DISPLAY_BG
# 옷장 화면은 여백 8%로 크게: 옷이 캔버스 대부분을 차지
assert shown.size == (tidy.CANVAS, tidy.CANVAS) and shown.getpixel((tidy.CANVAS // 2, round(tidy.CANVAS * 0.12))) != tidy.DISPLAY_BG
assert "{" not in tidy.build_prompt("원피스", version="v1")[0]

# 품질 기준: 유사도 0.75 이상 + 색 차이 25 이하 (12/1 실측: 정상 0.766·색 차이 9 이하, 색 바꿈 63 이상)
assert tidy.passed(0.766, 9.1) and not tidy.passed(0.85, 63) and not tidy.passed(0.70, 3)

# 설정이 없으면 503 (백엔드는 크롭 그대로 쓰기)
try:
    tidy.generate(b"x", "p")
    raise AssertionError("설정 없이 생성됨")
except tidy.TidyError as e:
    assert e.status == 503

# 요금: 11/26 실측 토큰 → 약 $0.023
assert abs(tidy.cost_usd({"input_tokens_details": {"text_tokens": 232, "image_tokens": 1500}, "output_tokens": 343}) - 0.02345) < 1e-4


def png(color: str = "navy") -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), color).save(buf, format="PNG")
    return buf.getvalue()


# API: 가짜 생성·유사도로 응답 모양, 유사도 기준, Azure 오류 전달
calls = {}
tidy.generate = lambda image, prompt: (calls.setdefault("prompt", prompt) and png("beige"), {"input_tokens_details": {"image_tokens": 1500}, "output_tokens": 343})
tidy.similarity = lambda clf, crop, out: 0.91
tidy.color_shift = lambda clf, crop, out: 4.0
tidy.postprocess = lambda clf, png_bytes, category: (Image.new("RGBA", (64, 64)), Image.new("RGB", (64, 64), "beige"), Image.new("RGB", (64, 64), "white"))
api.app.dependency_overrides[api.get_classifier] = lambda: object()
client = TestClient(api.app)
form = {"category": "상의", "subcategory": "니트", "color": "블랙", "sleeve": "긴팔", "print": "무지"}
r = client.post("/v1/garments/tidy", files={"image": ("c.png", png(), "image/png")}, data=form)
assert r.status_code == 200, r.text
j = r.json()
assert j["passed"] and j["similarity"] == 0.91 and j["description"] == "black long-sleeve knit sweater" and j["prompt_version"] == "v3"
assert Image.open(io.BytesIO(base64.b64decode(j["avatar_png_base64"]))).mode == "RGBA" and j["color_shift"] == 4.0
assert Image.open(io.BytesIO(base64.b64decode(j["image_webp_base64"]))).format == "WEBP" and j["cost_usd"] > 0
assert "knit sweater" in calls["prompt"]
tidy.similarity = lambda clf, crop, out: 0.5
assert client.post("/v1/garments/tidy", files={"image": ("c.png", png(), "image/png")}, data=form).json()["passed"] is False


def busy(image, prompt):
    raise tidy.TidyError(429, "busy")


tidy.generate = busy
assert client.post("/v1/garments/tidy", files={"image": ("c.png", png(), "image/png")}, data=form).status_code == 429
assert client.post("/v1/garments/tidy", files={"image": ("c.png", png(), "image/png")}, data={}).status_code == 422  # category 필수
print("test_tidy OK")
