"""API 입력 검증과 응답 형식 확인. 실제 모델 대신 가짜 분류기를 넣어 빠르게 돈다.
실행: uv run python -m tests.test_api"""

import base64
import io

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

from ml import api


class FakeClassifier:
    def analyze(self, image: Image.Image):
        result = {
            "category": {"name": "상의", "prob": 0.9},
            "category_candidates": [{"name": c, "prob": p} for c, p in [("상의", 0.9), ("아우터", 0.06), ("하의", 0.03), ("원피스", 0.01)]],
            "colors": [{"name": "네이비", "rgb": (31, 40, 77), "ratio": 1.0}],
            "color_name": {"name": "네이비", "prob": 0.8, "candidates": [{"name": "네이비", "prob": 0.8}], "needs_review": False},
            "sleeve": {"name": "긴팔", "prob": 0.7, "needs_review": False},
            "subcategory": {"name": "티셔츠", "prob": 0.8, "needs_review": False, "candidates": [{"name": "티셔츠", "prob": 0.8}]},
            "print": {"name": "레터링", "prob": 0.7},
            "style": {"scores": {"미니멀": 0.2, "클래식": 0.1, "스트리트": 0.8, "캐주얼": 0.2, "페미닌": 0.1, "스포티": 0.6}, "tags": ["스트리트", "스포티"]},
            "mask_ratio": 0.5,
            "retake": False,
            "needs_review": False,
        }
        self.last_size = image.size
        return result, Image.new("RGB", (8, 8), "white"), np.zeros(512, np.float32)


fake = FakeClassifier()
api.app.dependency_overrides[api.get_classifier] = lambda: fake
client = TestClient(api.app)


def png(w: int, h: int) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (w, h), "red").save(buf, format="PNG")
    return buf.getvalue()


# 정상 이미지 → 카드 응답, 크롭은 PNG, 임베딩 512차원
r = client.post("/v1/garments/analyze", files={"image": ("a.png", png(100, 80), "image/png")})
assert r.status_code == 200, r.text
body = r.json()
assert body["category"]["name"] == "상의" and len(body["embedding"]) == 512
assert body["sleeve"]["name"] == "긴팔" and body["color_name"]["name"] == "네이비"
assert body["style"]["tags"] == ["스트리트", "스포티"] and len(body["style"]["scores"]) == 6
assert body["subcategory"]["name"] == "티셔츠" and body["print"]["name"] == "프린트"  # 내부 '레터링' → 프론트 '프린트'
assert base64.b64decode(body["crop_png_base64"])[:8] == b"\x89PNG\r\n\x1a\n" and body["crop_blob"] is None

# 의자·물건과 섞인 사진: 다시 찍기 이유와 점수가 응답에 담긴다 (분석 로그에도 점수)
orig_analyze = FakeClassifier.analyze
def cluttered(self, image):
    result, crop, emb = orig_analyze(self, image)
    result.update(retake=True, retake_reason="cluttered", clutter_score=0.055)
    return result, crop, emb
FakeClassifier.analyze = cluttered
r = client.post("/v1/garments/analyze", files={"image": ("a.png", png(100, 80), "image/png")})
assert r.status_code == 200 and r.json()["retake"] is True and r.json()["retake_reason"] == "cluttered" and r.json()["clutter_score"] == 0.055, r.text
FakeClassifier.analyze = orig_analyze

# Blob 설정이 있으면 크롭은 WebP로 올리고 경로만 (base64 없음), 업로드 실패는 503
sent = {}
api.blob.enabled = lambda: True
api.blob.upload_draft = lambda data: sent.setdefault("data", data) and "closet-drafts/abc.webp"
b = client.post("/v1/garments/analyze", files={"image": ("a.png", png(100, 80), "image/png")}).json()
assert b["crop_blob"] == "closet-drafts/abc.webp" and b["crop_png_base64"] is None and sent["data"][8:12] == b"WEBP"
def _fail(data: bytes) -> str:
    raise OSError("down")
api.blob.upload_draft = _fail
assert client.post("/v1/garments/analyze", files={"image": ("a.png", png(100, 80), "image/png")}).status_code == 503
api.blob.enabled = lambda: False

# 큰 이미지는 긴 변 2048로 줄여서 모델에 넘김
client.post("/v1/garments/analyze", files={"image": ("big.png", png(4000, 1000), "image/png")})
assert max(fake.last_size) == api.MAX_SIDE, fake.last_size

# 이미지가 아니면 400, 너무 크면 413
assert client.post("/v1/garments/analyze", files={"image": ("x.txt", b"hello", "text/plain")}).status_code == 400
assert client.post("/v1/garments/analyze", files={"image": ("x.png", b"0" * (api.MAX_BYTES + 1), "image/png")}).status_code == 413

assert client.get("/health").json()["status"] == "ok"
# 모델을 아직 안 올렸으면 /ready는 503 (테스트는 서버 시작 때 모델을 올리지 않음)
assert client.get("/ready").status_code == 503
assert "model_versions" in r.json()

# 가상 피팅: JSON + 우리 저장소 사진 링크만, 마네킹 남녀, 칸 순서, 키는 SAS를 빼고 경로로
import os  # noqa: E402
import urllib.error  # noqa: E402

from ml import fitting, tidy  # noqa: E402

os.environ["FITTING_IMAGE_HOSTS"] = "st.example.blob.core.windows.net"
HOST = "https://st.example.blob.core.windows.net/closet-images/items/4/"


def rgba_png() -> bytes:
    im = Image.new("RGBA", (60, 80), (0, 0, 0, 0))
    im.paste((40, 50, 90, 255), (10, 10, 50, 70))
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    return buf.getvalue()


class Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


fetched, got = [], {}


def fake_open(url, timeout=0):
    fetched.append(url)
    if "expired" in url:
        raise urllib.error.HTTPError(url, 403, "Forbidden", {}, io.BytesIO(b""))
    return Resp(rgba_png())


def fake_fit(garments, mannequin, retries=0, **kw):
    got["ids"] = [g.id for g in sorted(garments, key=fitting.layer_order)]
    got["size"] = mannequin.size
    return Image.new("RGB", (40, 60), "white"), {"ms": 15000, "cost_usd": 0.035, "colors": [{"id": "20", "spot": "shin", "diff": 1.5, "ok": True}],
                                                 "passed": True, "tries": 1, "prompt_version": "f3", "quality": "low", "usage": {}}


api._opener.open = fake_open
real_fit = fitting.fit
fitting.fit = fake_fit
api._mannequin.cache_clear()
real_load = fitting.load_mannequin
fitting.load_mannequin = lambda g="female": Image.new("RGB", (100 if g == "female" else 120, 150), "white")


def item(i, cat, slot, **kw):
    return {"id": i, "category": cat, "slot": slot, "image_url": f"{HOST}{i}.webp?sv=2024&sig=abc", **kw}


outfit = [item(31, "아우터", "outer"), item(20, "하의", "bottom", subcategory="슬랙스", fit="슬림"), item(12, "상의", "top", print="무지"),
          item(7, "아우터", "jacket")]
r = client.post("/v1/outfits/fitting", json={"avatar": "male", "items": outfit})
assert r.status_code == 200, r.text
b = r.json()
assert got["ids"] == ["20", "12", "7", "31"] and got["size"] == (120, 150) and b["avatar"] == "male" and len(fetched) == 4
assert base64.b64decode(b["image_webp_base64"])[8:12] == b"WEBP" and b["passed"] and b["colors"][0]["spot"] == "shin"
key = fitting.cache_key([(str(o["id"]), f"/closet-images/items/4/{o['id']}.webp", o.get("fit")) for o in outfit], "male", "low")
assert b["cache_key"] == key  # SAS(?뒤)가 바뀌어도 같은 키
for o in outfit:
    o["image_url"] = o["image_url"].replace("sig=abc", "sig=xyz")
assert client.post("/v1/outfits/fitting", json={"avatar": "male", "items": outfit}).json()["cache_key"] == key
assert client.post("/v1/outfits/fitting", json={"items": outfit}).json()["avatar"] == "female"  # 기본 여성
# 상의 2벌이 둘 다 top(프론트 줄)이어도 ML이 나눔: 셔츠 이너 → 니트 겉, 칸이 안 들어가는 키는 그대로
layered = [item(12, "상의", "top", subcategory="니트"), item(13, "상의", "top", subcategory="셔츠"), item(20, "하의", "bottom")]
r = client.post("/v1/outfits/fitting", json={"items": layered})
assert r.status_code == 200, r.text
assert got["ids"] == ["20", "13", "12"]
for o in layered:
    o["slot"] = None
assert client.post("/v1/outfits/fitting", json={"items": layered}).json()["cache_key"] == r.json()["cache_key"] and got["ids"] == ["20", "13", "12"]
# role(추천 roles 그대로): 니트 위 걸친 셔츠 → 셔츠가 밖, 키는 role 없을 때와 다름
layered[1]["role"] = "겉"
r2 = client.post("/v1/outfits/fitting", json={"items": layered})
assert r2.status_code == 200 and got["ids"] == ["20", "12", "13"] and r2.json()["cache_key"] != r.json()["cache_key"]
layered[1]["role"] = "밖"
assert client.post("/v1/outfits/fitting", json={"items": layered}).status_code == 422

bad = [
    ({"items": [item(12, "상의", "top")]}, 400),  # 하의·원피스 없음
    ({"items": [item(12, "상의", "top"), item(12, "하의", "bottom")]}, 400),  # 같은 옷 두 번
    ({"items": [item(12, "상의", "top"), item(13, "상의", "top"), item(14, "상의", "top"), item(20, "하의", "bottom")]}, 400),  # 상의 3벌
    ({"items": [item(12, "덧입기", "mid"), item(13, "덧입기", "mid"), item(20, "하의", "bottom")]}, 400),  # 같은 칸 두 번
    ({"items": [item(i, "상의", None) for i in range(5)] + [item(9, "하의", None)]}, 422),  # 6벌
    ({"items": []}, 422),
    ({"avatar": "kid", "items": outfit}, 422),
    ({"items": [item(12, "상의", "top", fit="스키니"), item(20, "하의", "bottom")]}, 422),
    ({"items": [item(12, "상의", "top", image_url="https://evil.example.com/a.png"), item(20, "하의", "bottom")]}, 400),  # 다른 주소
    ({"items": [item(12, "상의", "top", image_url="http://st.example.blob.core.windows.net/a.png"), item(20, "하의", "bottom")]}, 400),  # http
    ({"items": [item(12, "상의", "top", image_url=HOST + "expired.webp"), item(20, "하의", "bottom")]}, 400),  # 만료된 링크
]
for body, code in bad:
    n = len(fetched)
    rr = client.post("/v1/outfits/fitting", json=body)
    assert rr.status_code == code, (body, rr.status_code, rr.text)
    if code == 422 or "evil" in str(body):
        assert len(fetched) == n  # 형식 오류·다른 주소는 사진을 받으러 가지 않음
assert not any("evil" in u or u.startswith("http:") for u in fetched)

fitting.fit = lambda *a, **k: (_ for _ in ()).throw(tidy.TidyError(429, "이미지 생성 한도"))
assert client.post("/v1/outfits/fitting", json={"items": outfit}).status_code == 429
fitting.load_mannequin = lambda g="female": (_ for _ in ()).throw(FileNotFoundError(g))
api._mannequin.cache_clear()
assert client.post("/v1/outfits/fitting", json={"avatar": "male", "items": outfit}).status_code == 503
fitting.fit, fitting.load_mannequin = real_fit, real_load
api._mannequin.cache_clear()

# ML_API_KEY를 설정하면 /v1/*는 X-API-Key가 맞아야 함, /health는 열려 있음
api.API_KEY = "test-key"
img = {"image": ("a.png", png(10, 10), "image/png")}
assert client.post("/v1/garments/analyze", files=img).status_code == 401
assert client.post("/v1/garments/analyze", files=img, headers={"X-API-Key": "wrong"}).status_code == 401
assert client.post("/v1/garments/analyze", files=img, headers={"X-API-Key": "test-key"}).status_code == 200
assert client.get("/health").status_code == 200
api.API_KEY = ""
print("ok")
