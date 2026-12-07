import numpy as np
"""옷 사진 정리: 옷 설명·프롬프트, 설정 없음, API(가짜 생성·유사도). 실제 Azure는 부르지 않는다. 실행: uv run python -m tests.test_tidy"""

import base64
import http.client
import io
import os
import urllib.request

for k in ("AOAI_ENDPOINT", "AOAI_KEY", "AOAI_DEPLOYMENT"):
    os.environ[k] = ""  # 테스트는 Azure를 부르지 않게

from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from ml import api, tidy

# 옷 설명: 앱 이름 → 영어, 하의는 소매를 안 붙이고, 모르는 값은 뺀다
assert tidy.describe("상의", "니트", "블랙", "긴팔", "무지") == "black long-sleeve knit sweater"
assert tidy.describe("덧입기", "카디건", "네이비", "긴팔", "스트라이프") == "navy striped long-sleeve knit cardigan"
assert tidy.describe("하의", "데님", "데님", "긴팔") == "denim blue denim jeans"
assert tidy.describe("아우터") == "outerwear"

# 투명 PNG (시험 명령의 _avatar.png): 투명·반투명 픽셀이 저장 뒤에도 그대로 (무손실)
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

# 품질 기준: 유사도 0.70 이상 + 색 차이 25 이하 (12/1 실측: 정상 0.766·색 차이 9 이하, 색 바꿈 63 이상. 12/7 구겨진 실사진 0.71~0.75도 통과)
assert tidy.passed(0.766, 9.1) and not tidy.passed(0.85, 63) and tidy.passed(0.71, 3) and not tidy.passed(0.69, 3)

# 사용자가 색을 바꾼 옷 (사진 블랙 → 사용자 그레이): 결과가 그레이면 통과, 원본처럼 블랙이면 실패. 색을 안 바꿨으면 지금 기준 그대로
class _Mask:
    def mask(self, im):
        return np.ones((im.size[1], im.size[0]), bool)


class _Clf:
    remover = _Mask()

    def embed(self, im):  # 모양(밝기 배치)만 보는 가짜 임베딩
        return np.asarray(im.convert("L").resize((8, 8)), float).ravel() / 255 + np.linspace(0, 1, 64)


def shirt(rgb):
    im = Image.new("RGB", (64, 64), rgb)
    ImageDraw.Draw(im).rectangle([20, 10, 44, 60], fill=tuple(max(0, c - 40) for c in rgb))
    return im


black, gray = shirt((30, 34, 53)), shirt((166, 163, 155))
ok, _, shift, recolored = tidy.judge(_Clf(), black, gray, "그레이", "블랙")
assert ok and recolored and shift > tidy.MAX_COLOR_SHIFT  # 원본과는 색이 달라도 사용자 색으로 바뀌었으면 통과
assert not tidy.judge(_Clf(), black, black, "그레이", "블랙")[0]  # 사용자 색으로 안 바뀌었으면 실패
assert not tidy.judge(_Clf(), black, gray, "블랙", "블랙")[0]  # 색을 안 바꿨는데 결과 색이 바뀌면 실패 (지금 기준)
# 옆으로 눕혀 찍은 사진: 결과는 똑바로 선 옷이라, 원본을 돌려 본 것 중 가장 닮은 값을 쓴다
_up = Image.new("RGB", (64, 64), "white")
ImageDraw.Draw(_up).rectangle([24, 4, 40, 40], fill=(30, 34, 53))  # 위쪽에 치우친 세로 옷
_lying = _up.rotate(90)
_plain = lambda im: (lambda v: float(v[0] @ v[1] / np.linalg.norm(v[0]) / np.linalg.norm(v[1])))([_Clf().embed(im), _Clf().embed(_up)])  # noqa: E731
assert tidy.similarity(_Clf(), _lying, _up) > _plain(_lying) and abs(tidy.similarity(_Clf(), _lying, _up) - 1.0) < 1e-6
assert abs(tidy.similarity(_Clf(), _up, _up) - 1.0) < 1e-6
# 가까운 색으로 바꾼 옷 (12/7 실사용: 짙은 회색 니트를 블랙으로): 결과가 견본(남색 도는 검정)보다 원본에 더 가까워도 색 이름이 블랙이면 통과
from ml.vocab import FRONT_COLORS, _lab, nearest_front_color  # noqa: E402

charcoal, jet = Image.new("RGB", (64, 64), (52, 54, 62)), Image.new("RGB", (64, 64), (34, 31, 28))
_swatch = _lab([int(FRONT_COLORS["블랙"][i:i + 2], 16) for i in (1, 3, 5)])
assert nearest_front_color((52, 54, 62)) == "차콜" and nearest_front_color((34, 31, 28)) == "블랙"
assert np.linalg.norm(_lab((34, 31, 28)) - _swatch) > np.linalg.norm(_lab((34, 31, 28)) - _lab((52, 54, 62)))  # 예전 기준이면 실패하던 경우
ok, _, _, recolored = tidy.judge(_Clf(), charcoal, jet, "블랙", "그레이")
assert ok and recolored
# 색 이름은 못 미쳐도 원본보다 사용자 색에 가까워졌으면 통과 (네이비 → 그레이: 결과가 중간 회색)
navy, mid = Image.new("RGB", (64, 64), (38, 50, 79)), Image.new("RGB", (64, 64), (90, 92, 98))
assert nearest_front_color((90, 92, 98)) != "그레이" and tidy.judge(_Clf(), navy, mid, "그레이", "네이비")[0]
assert not tidy.judge(_Clf(), navy, Image.new("RGB", (64, 64), (20, 24, 40)), "그레이", "네이비")[0]  # 더 멀어졌으면 실패
assert not tidy.judge(_Clf(), black, gray, "그레이")[3]  # 분석 색을 모르면(백엔드 배포 전) 지금 기준
assert tidy.judge(_Clf(), black, black, "블랙", "블랙")[0]
# 분석은 네이비라 했지만 사진의 옷 색은 이미 블랙 견본에 가장 가까움(12/3 실사용 #158): 색을 바꾼 것이 아니므로 보통 기준
dark = shirt((24, 27, 34))
ok, _, _, recolored = tidy.judge(_Clf(), dark, dark, "블랙", "네이비")
assert ok and not recolored
assert not tidy.judge(_Clf(), dark, shirt((200, 40, 40)), "블랙", "네이비")[0]  # 그래도 결과 색이 틀어지면 실패


class _LostResult:  # 옷이 그려진 사진에서만 옷을 찾음 (한 색으로 찬 결과에서는 못 찾음)
    def mask(self, im):
        return np.full((im.size[1], im.size[0]), bool(np.asarray(im).std(axis=(0, 1)).any()))


_lost = _Clf()
_lost.remover = _LostResult()
_blank = Image.new("RGB", (64, 64), (24, 27, 34))
_sim = tidy.similarity
tidy.similarity = lambda clf, crop, out: 0.9  # 모양은 통과라고 쳐도
ok, _, shift, recolored = tidy.judge(_lost, dark, _blank, "블랙", "네이비")
assert not ok and shift == 0.0 and not recolored  # 이름만 달랐던 옷: 결과에 옷이 없으면 색 차이 0이어도 실패
assert tidy.fail_reasons(ok, 0.9, shift, recolored) == ["no_garment"]  # 로그에서 옷 미검출을 구분
tidy.similarity = _sim


class _EmptyMask:  # 원본에서 옷을 못 찾음 (마스크가 빔)
    def mask(self, im):
        return np.zeros((im.size[1], im.size[0]), bool)


class _ClfNoSrc(_Clf):
    remover = _EmptyMask()


_orig_median = tidy.median_color
tidy.median_color = lambda clf, im: None if im is black else _orig_median(_Clf(), im)
assert not tidy.judge(_ClfNoSrc(), black, shirt((200, 40, 40)), "그레이", "블랙")[0]  # 원본 색을 못 재면 결과가 빨강이어도 통과시키지 않음
tidy.median_color = _orig_median

# 사용자가 색을 바꿨으면 프롬프트에 그 색으로 바꾸라고 (원래 색 보존 문구는 뺌)
p_recolor = tidy.build_prompt("상의", "니트", "그레이", recolor=True)[0]
assert "Change the garment's main fabric color to grey" in p_recolor and "color and shade" not in p_recolor
assert "color and shade" in tidy.build_prompt("상의", "니트", "그레이")[0]

# 예전 캡처 크롭(흰 여백 안에 검은 띠가 있는 휴대폰 화면)은 다시 자르고, 보통 크롭은 그대로
plain = Image.new("RGB", (100, 100), "white"); ImageDraw.Draw(plain).rectangle([30, 20, 70, 80], fill=(200, 60, 60))
assert tidy.recrop_screenshot(_Clf(), plain) is plain
screen = Image.new("RGB", (100, 220), (0, 0, 0)); screen.paste(Image.new("RGB", (100, 120), (200, 60, 60)), (0, 50))
padded = Image.new("RGB", (220, 220), "white"); padded.paste(screen, (60, 0))
assert tidy.recrop_screenshot(_Clf(), padded) is not padded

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


# Azure가 응답 없이 연결을 끊으면(RemoteDisconnected) 500이 아니라 502
def dropped(req, timeout=0):
    raise http.client.RemoteDisconnected("Remote end closed connection without response")


real_urlopen = urllib.request.urlopen
urllib.request.urlopen = dropped
for k, v in {"AOAI_ENDPOINT": "https://aoai.example.com", "AOAI_KEY": "x", "AOAI_DEPLOYMENT": "x"}.items():
    os.environ[k] = v
try:
    tidy.generate(png(), "p")
    raise AssertionError("끊김은 오류여야 함")
except tidy.TidyError as e:
    assert e.status == 502 and isinstance(e.__cause__, http.client.RemoteDisconnected)
finally:
    urllib.request.urlopen = real_urlopen
    for k in ("AOAI_ENDPOINT", "AOAI_KEY", "AOAI_DEPLOYMENT"):
        os.environ[k] = ""

# API: 가짜 생성·유사도로 응답 모양, 유사도 기준, Azure 오류 전달
calls = {}
tidy.generate = lambda image, prompt: (calls.setdefault("prompt", prompt) and png("beige"), {"input_tokens_details": {"image_tokens": 1500}, "output_tokens": 343})
tidy.similarity = lambda clf, crop, out: 0.91
tidy.color_shift = lambda clf, crop, out: 4.0
tidy.median_color = lambda clf, im: None  # 색을 안 바꾼 옷으로 (지금 기준)
tidy.postprocess = lambda clf, png_bytes, category: (Image.new("RGBA", (64, 64)), Image.new("RGB", (64, 64), "beige"), Image.new("RGB", (64, 64), "white"))
api.app.dependency_overrides[api.get_classifier] = lambda: object()
client = TestClient(api.app)
form = {"category": "상의", "subcategory": "니트", "color": "블랙", "sleeve": "긴팔", "print": "무지"}
r = client.post("/v1/garments/tidy", files={"image": ("c.png", png(), "image/png")}, data=form)
assert r.status_code == 200, r.text
j = r.json()
assert j["passed"] and j["similarity"] == 0.91 and j["description"] == "black long-sleeve knit sweater" and j["prompt_version"] == "v3"
assert "avatar_png_base64" not in j and j["color_shift"] == 4.0  # 아바타용 투명 PNG는 응답에서 뺌 (12/4)
assert Image.open(io.BytesIO(base64.b64decode(j["image_webp_base64"]))).format == "WEBP" and j["cost_usd"] > 0
assert "knit sweater" in calls["prompt"]
tidy.similarity = lambda clf, crop, out: 0.5
events = []
_log_event = api.log_event
api.log_event = lambda **f: events.append(f)
assert client.post("/v1/garments/tidy", files={"image": ("c.png", png(), "image/png")}, data={**form, "item_id": "77"}).json()["passed"] is False
# 실패하면 로그에 어떤 옷인지·왜 실패했는지 (사진·링크는 남기지 않음)
ev = [e for e in events if e.get("event") == "tidy"][-1]
assert ev["passed"] is False and ev["reasons"] == ["similarity"] and ev["item_id"] == "77" and ev["category"] == "상의"
assert ev["subcategory"] == "니트" and ev["color"] == "블랙" and ev["recropped"] is False and "photo_color" not in ev
assert not any(isinstance(v, str) and ("http" in v or "base64" in v) for v in ev.values())
assert client.post("/v1/garments/tidy", files={"image": ("c.png", png(), "image/png")}, data={**form, "item_id": "x" * 65}).status_code == 422
# 보내는 프롬프트도 judge와 같은 기준: 이름만 다르면 다시 칠하라고 하지 않고, 사진 색이 정말 다르면 그 색으로
sent = []
_generate = tidy.generate
tidy.generate = lambda image, prompt: (sent.append(prompt) or png("beige"), {})
tidy.median_color = lambda clf, im: np.array([24, 27, 34])  # 사진의 옷 색은 이미 블랙
client.post("/v1/garments/tidy", files={"image": ("c.png", png(), "image/png")}, data={**form, "photo_color": "네이비"})
assert "Change the garment's main fabric color" not in sent[-1] and "color and shade" in sent[-1]
tidy.median_color = lambda clf, im: np.array([200, 40, 40])  # 사진은 빨강인데 사용자가 블랙을 고름
client.post("/v1/garments/tidy", files={"image": ("c.png", png(), "image/png")}, data={**form, "photo_color": "레드"})
assert "Change the garment's main fabric color to black" in sent[-1]
tidy.generate, tidy.median_color = _generate, lambda clf, im: None
assert tidy.fail_reasons(True, 0.5, 40.0, False) == []
assert tidy.fail_reasons(False, 0.9, 40.0, False) == ["color"] and tidy.fail_reasons(False, 0.5, 40.0, False) == ["similarity", "color"]
assert tidy.fail_reasons(False, 0.9, 40.0, True) == ["recolor"] and tidy.fail_reasons(False, 0.5, 40.0, True) == ["similarity"]


def busy(image, prompt):
    raise tidy.TidyError(429, "busy")


tidy.generate = busy
assert client.post("/v1/garments/tidy", files={"image": ("c.png", png(), "image/png")}, data=form).status_code == 429
ev = [e for e in events if e.get("event") == "tidy_failed"][-1]
assert ev["status"] == 429 and ev["category"] == "상의" and ev["subcategory"] == "니트"


def dropped_generate(image, prompt):
    raise tidy.TidyError(502, "이미지 생성 서비스에 연결하지 못했습니다") from http.client.RemoteDisconnected("closed")


tidy.generate = dropped_generate
assert client.post("/v1/garments/tidy", files={"image": ("c.png", png(), "image/png")}, data=form).status_code == 502
ev = [e for e in events if e.get("event") == "tidy_failed"][-1]
assert ev["status"] == 502 and ev["error"] == "RemoteDisconnected" and ev["category"] == "상의"  # 끊김도 로그에 원인과 옷 정보
api.log_event = _log_event
assert client.post("/v1/garments/tidy", files={"image": ("c.png", png(), "image/png")}, data={}).status_code == 422  # category 필수
print("test_tidy OK")
