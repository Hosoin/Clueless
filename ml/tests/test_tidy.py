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

# 프롬프트: 하의는 집게 옷걸이, 상의는 나무 옷걸이, 지어내지 않기·잘린 프린트 규칙 (v2)
p, desc = tidy.build_prompt("하의", "슬랙스", "블랙")
assert "clip trouser hanger" in p and desc in p and "never invent" in p and "cut off" in p
assert "light-wood hanger" in tidy.build_prompt("상의", "셔츠")[0]
assert "skirt hanger" in tidy.build_prompt("하의", "스커트")[0]
assert "{" not in tidy.build_prompt("원피스", version="v1")[0]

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
api.app.dependency_overrides[api.get_classifier] = lambda: object()
client = TestClient(api.app)
form = {"category": "상의", "subcategory": "니트", "color": "블랙", "sleeve": "긴팔", "print": "무지"}
r = client.post("/v1/garments/tidy", files={"image": ("c.png", png(), "image/png")}, data=form)
assert r.status_code == 200, r.text
j = r.json()
assert j["passed"] and j["similarity"] == 0.91 and j["description"] == "black long-sleeve knit sweater" and j["prompt_version"] == "v2"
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
