"""추천 조립 확인: 점수 순서, 다양성, 근거, API 입력 검증. 실행: uv run python -m tests.test_recommend"""

import numpy as np
import torch
from fastapi.testclient import TestClient

from ml import api
from ml.garment import STYLES, style_scores
from ml.recommend import color_dist, color_scores, harmony, recommend, trend_scores

closet = [
    {"id": "t1", "category": "상의"},
    {"id": "t2", "category": "상의"},
    {"id": "b1", "category": "하의"},
    {"id": "b2", "category": "하의"},
]
emb = {c["id"]: np.zeros(512, np.float32) for c in closet}
GOOD = {"t1", "b1"}


def fake_compat(outfits):  # t1+b1만 궁합이 좋고 나머지는 낮다
    return np.array([0.9 if {it["id"] for it in o["items"]} == GOOD else 0.3 for o in outfits])


res = recommend(closet, emb, fake_compat, k=4)
assert res[0]["items"] == ["t1", "b1"] and res[0]["score_parts"]["compat"] == 0.9
assert "함께 입는 조합을 학습한 모델이 높게 평가했어요." in res[0]["reasons"]  # 0.6 이상만
assert all("함께 입는" not in r for o in res[1:] for r in o["reasons"])
assert res[0]["score_parts"]["taste"] == 0 and res[0]["score_parts"]["trend"] == 0  # 아직 기준 없음
# 다양성: 2위는 1위와 옷이 하나도 안 겹치는 t2+b2 (점수가 같은 후보 중 겹침이 적은 것)
assert set(res[1]["items"]) == {"t2", "b2"}, res[1]
# include_id: b2가 들어간 코디만
assert all("b2" in o["items"] for o in recommend(closet, emb, fake_compat, include_id="b2"))
assert recommend([{"id": "t1", "category": "상의"}], emb, fake_compat) == []  # 하의가 없으면 추천 없음


# 실제 궁합 모델 구조로: 원피스 단독(옷 1벌)은 쌍이 없으니 중립 0.5, 2·3벌 코디는 계산
from ml.recommend import Recommender
from ml.train_compat import CompatModel

real = Recommender.__new__(Recommender)
real.model, real.version = CompatModel().eval(), "random"
mixed = [{"items": [{"id": "d", "category": "원피스"}]}, {"items": [{"id": "t1", "category": "상의"}, {"id": "b1", "category": "하의"}]}]
p = real.compat(mixed, {**emb, "d": np.zeros(512, np.float32)})
assert p[0] == 0.5 and 0 < p[1] < 1, p


class FakeRecommender:
    version = "fake"

    def compat(self, outfits, emb):
        return fake_compat(outfits)


api.app.dependency_overrides[api.get_recommender] = lambda: FakeRecommender()
client = TestClient(api.app)
body = {"items": [{**c, "embedding": [0.0] * 512} for c in closet], "k": 2}
r = client.post("/v1/outfits/recommend", json=body)
assert r.status_code == 200, r.text
assert r.json()["outfits"][0]["items"] == ["t1", "b1"] and r.json()["model_version"] == "fake"
# 입력 검증: 벡터 길이, 카테고리, 중복 id, 없는 include_id
bad = {"items": [{**closet[0], "embedding": [0.0] * 10}]}
assert client.post("/v1/outfits/recommend", json=bad).status_code == 422
bad = {"items": [{"id": "x", "category": "모자", "embedding": [0.0] * 512}]}
assert client.post("/v1/outfits/recommend", json=bad).status_code == 422
dup = {"items": [{**closet[0], "embedding": [0.0] * 512}] * 2}
assert client.post("/v1/outfits/recommend", json=dup).status_code == 400
assert client.post("/v1/outfits/recommend", json={**body, "include_id": "nope"}).status_code == 400
# 스타일을 고르면 요청이 스타일 모델 없이 오면 503 (FakeRecommender.style 없음 = 모델 없음)
FakeRecommender.style = None
assert client.post("/v1/outfits/recommend", json={**body, "style": "스트리트"}).status_code == 503
# 백엔드 closet_items 형태: id가 bigint(숫자), 벡터 없이 styles만 → 스타일 모델 없이도 스타일 추천
nums = {"items": [{"id": 1, "category": "상의", "styles": ["캐주얼"]}, {"id": 2, "category": "상의", "styles": ["스트리트"], "tags": ["최애"]},
                  {"id": 3, "category": "하의", "styles": ["스트리트"]}, {"id": 4, "category": "하의"}], "style": "스트리트", "k": 1}
r = client.post("/v1/outfits/recommend", json=nums)
assert r.status_code == 200 and r.json()["outfits"][0]["items"] == ["2", "3"], r.text
assert "모든 옷이 스트리트 스타일이에요." in r.json()["outfits"][0]["reasons"]
assert client.post("/v1/outfits/recommend", json={**nums, "items": [{"id": 9, "category": "상의", "styles": ["고딕"]}]}).status_code == 422
assert client.post("/v1/outfits/recommend", json={**body, "style": "고딕"}).status_code == 422
print("ok")

# --- 스타일 취향: 궁합은 t1+b1이 높아도, 스트리트를 고르면 스트리트 옷(t2+b2)이 1위 ---
def st(street: float, tags: list[str]) -> dict:
    return {"scores": {s: (street if s == "스트리트" else 0.1) for s in STYLES}, "tags": tags}

styles = {"t1": st(0.1, ["캐주얼"]), "b1": st(0.1, ["캐주얼"]), "t2": st(0.95, ["스트리트"]), "b2": st(0.95, ["스트리트"])}
res = recommend(closet, emb, fake_compat, k=2, styles=styles, style_weights={"스트리트": 1.0})
assert set(res[0]["items"]) == {"t2", "b2"} and res[0]["score_parts"]["taste"] == 0.95, res[0]
assert "모든 옷이 스트리트 스타일이에요." in res[0]["reasons"] and all("스트리트" not in r for r in res[1]["reasons"])
assert recommend(closet, emb, fake_compat, k=1, styles=styles, style_weights=None)[0]["items"] == ["t1", "b1"]  # 스타일 없으면 그대로

# --- 색 궁합 (프론트 색 이름): 화이트·그린 셔츠는 흰색과는 맞아도 레드와는 그린이 부딪혀 감점, 그린 포인트를 맞추면 근거 ---
assert harmony("그린", "레드") == -1 and harmony("화이트", "레드") == 0.5 and harmony("그린", "스카이") == 0.0 and harmony("그린", "카키") == 0.7
wm = {"id": "t", "category": "상의", "colors": [{"name": "화이트", "ratio": 0.62}, {"name": "그린", "ratio": 0.31}, {"name": "그레이", "ratio": 0.07}]}
d = color_dist(wm)
assert set(d) == {"화이트", "그린"} and abs(d["화이트"] - 0.62 / 0.93) < 1e-9  # 15% 미만(그레이)은 빼고 다시 합 1로
# 사용자가 대표색을 고쳤으면(모델 1위 화이트 → 사용자 아이보리) 1위 자리를 바꾸고 보조색(그린)은 유지
d2 = color_dist({**wm, "color": "아이보리"})
assert set(d2) == {"아이보리", "그린"} and abs(d2["아이보리"] - 0.62 / 0.93) < 1e-9, d2
assert color_dist({**wm, "color": "화이트"}) == d  # 같으면 그대로
red, black, mint = ({"id": i, "category": "하의", "color": c} for i, c in (("r", "레드"), ("k", "블랙"), ("m", "그린")))
sc, why = color_scores([{"items": [wm, red]}, {"items": [wm, black]}, {"items": [wm, mint]}, {"items": [wm, {"id": "x", "category": "하의"}]}])
assert sc[0] < sc[1] < sc[2] and sc[3] == 0.5, sc  # 레드(충돌) < 블랙(무채색) < 그린(포인트 맞춤), 색 모르는 옷만 있으면 중립
assert "그린 포인트 색을 맞췄어요." in why[2] and not why[0]
# API: color·colors 칸을 받고 score_parts에 color가 나온다
r = client.post("/v1/outfits/recommend", json={"items": [{"id": 1, "category": "상의", "colors": wm["colors"]}, {"id": 2, "category": "하의", "color": "레드"}, {"id": 3, "category": "하의", "color": "그린"}], "k": 2})
assert r.status_code == 200 and r.json()["outfits"][0]["items"] == ["1", "3"] and "color" in r.json()["outfits"][0]["score_parts"], r.text
# 프론트 이름(덧입기·카디건·데님)으로 보낸 옷장도 받는다 (내부에서 아우터·가디건·청바지로)
r = client.post("/v1/outfits/recommend", json={"items": [{"id": 1, "category": "상의", "subcategory": "티셔츠", "sleeve": "반팔"}, {"id": 2, "category": "덧입기", "subcategory": "카디건", "sleeve": "긴팔"},
                                                         {"id": 3, "category": "하의", "subcategory": "데님"}], "k": 5})
assert r.status_code == 200 and any(set(o["items"]) == {"1", "2", "3"} for o in r.json()["outfits"]), r.text
print("ok (색)")

# style_scores: 기준값을 넘는 스타일이 없으면 캐주얼(기본 아이템), 태그는 최대 2개
zero = torch.nn.Linear(512, 5)
torch.nn.init.zeros_(zero.weight), torch.nn.init.zeros_(zero.bias)  # 모든 점수 0.5
assert style_scores((zero, [0.6] * 5), np.zeros(512))[0]["tags"] == ["캐주얼"]
out = style_scores((zero, [0.4, 0.4, 0.3, 0.45, 0.4]), np.zeros((2, 512)))  # 모두 넘으면 넘은 비율 큰 2개만 (스트리트 0.5/0.3, 그다음 0.5/0.4 중)
assert len(out) == 2 and len(out[0]["tags"]) == 2 and out[0]["tags"][0] == "스트리트" and out[0]["scores"]["캐주얼"] == 0.5, out[0]
print("ok (스타일)")

# --- 사진 없이 입력한 옷(벡터 없음): 그 옷은 궁합에서 빠지고, 잴 쌍이 없으면 중립 0.5 ---
noemb = {k: v for k, v in emb.items() if k != "b1"}
p2 = real.compat(mixed, {**noemb, "d": np.zeros(512, np.float32)})
assert len(p2) == len(mixed) and all(0 <= v <= 1 for v in p2)
alone = [{"items": [{"id": "b1", "category": "하의"}, {"id": "zz", "category": "상의"}]}]
assert real.compat(alone, {}).tolist() == [0.5]  # 둘 다 벡터 없음
print("ok (벡터 없는 옷)")

# --- 목업 채우기 (fill_mockups): 내 옷으로 된 코디 먼저, 날씨에 맞는 코디가 k개보다 적을 때만 빈 칸을 목업으로 ---
from ml.mockups import FEMALE_ONLY, catalog, fill_items
from ml.weather import weather_from

M = fill_items()
assert len(catalog()) == 48 and len(M) == 42 and all(m["mockup"] and m["key"].startswith("mockups/v1/") for m in M)  # 덧입기 6벌은 채우지 않음
# 옷이 충분하면 목업을 쓰지 않는다
res = recommend(closet, emb, fake_compat, k=4, mockups=M)
assert len(res) == 4 and not any(o["mockups"] for o in res) and all("등록한 옷만으로 구성했어요." in o["reasons"] for o in res)
# 모자라면 내 옷 코디(4개) 다음에 목업 코디
res = recommend(closet, emb, fake_compat, k=6, mockups=M)
assert [bool(o["mockups"]) for o in res] == [False] * 4 + [True] * 2, res
# 상의 1벌만: 늘 내 상의가 들고, 목업이 적은 코디(하의만 목업) 먼저
one = [{"id": "t1", "category": "상의", "subcategory": "니트", "sleeve": "긴팔", "color": "브라운"}]
res = recommend(one, emb, fake_compat, k=5, mockups=M)
assert len(res) == 5 and all("t1" in o["items"] and o["mockups"] for o in res), res
assert [m["category"] for m in res[0]["mockups"]] == ["하의"] and res[0]["mockups"][0]["id"] in res[0]["items"], res[0]
assert "옷장에 없는 칸(하의)은 기본 옷으로 채웠어요." in res[0]["reasons"] and "등록한 옷만으로 구성했어요." not in res[0]["reasons"]
assert recommend(one, emb, fake_compat, k=5) == []  # 끄면 예전처럼 (하의가 없으면 추천 없음)
# 다양성: 색만 다른 목업(데님 화이트·블랙)은 같은 옷으로 봐서, 위 코디들의 목업 종류가 서로 다르다
kinds = [frozenset(m["id"].rsplit("_", 1)[0] for m in o["mockups"]) for o in res[:3]]
assert len(set(kinds)) == 3, kinds
# 추운 날 아우터가 없으면: 내 상의·하의는 그대로, 아우터만 목업
cold = weather_from(temp=1, tmin=-3, tmax=4, wind=3)
two = one + [{"id": "b1", "category": "하의", "subcategory": "슬랙스"}]
res = recommend(two, emb, fake_compat, k=3, weather=cold, mockups=M)
assert res and all({"t1", "b1"} <= set(o["items"]) and [m["category"] for m in o["mockups"]] == ["아우터"] for o in res), res
assert recommend(two, emb, fake_compat, k=3, weather=cold)[0]["mockups"] == []  # 끄면 겉옷 없는 코디 그대로
# 스타일: 목업은 세부 종류 태그로 취향 점수 → 스포티를 고르면 스포티 하의 목업이 1위
mst = {m["id"]: {"scores": {s: float(s in m["styles"]) for s in STYLES}, "tags": m["styles"]} for m in M}
res = recommend(one, emb, fake_compat, k=3, mockups=M, styles=mst, style_weights={"스포티": 1.0})
assert all("스포티" in mst[m["id"]]["tags"] for m in res[0]["mockups"]), res[0]
# 옷장이 비었으면 목업만으로
res = recommend([], emb, fake_compat, k=3, mockups=M, styles=mst, style_weights={"페미닌": 1.0})
assert len(res) == 3 and all(len(o["mockups"]) == len(o["items"]) for o in res), res
# API: 켜면 mock id + Blob 경로, 끄면 그대로, 사용자 옷 id가 mock:으로 시작하면 400
knit = {"id": 7, "category": "상의", "subcategory": "니트", "sleeve": "긴팔"}
r = client.post("/v1/outfits/recommend", json={"items": [knit], "k": 2, "fill_mockups": True})
o = r.json()["outfits"][0]
assert r.status_code == 200 and "7" in o["items"] and o["mockups"][0]["key"].startswith("mockups/v1/") and o["mockups"][0]["id"] in o["items"], r.text
assert client.post("/v1/outfits/recommend", json={"items": [knit], "k": 2}).json()["outfits"] == []
assert client.post("/v1/outfits/recommend", json={"items": [{"id": "mock:x", "category": "상의"}], "fill_mockups": True}).status_code == 400
r = client.post("/v1/outfits/recommend", json={"items": [], "k": 3, "fill_mockups": True, "style": "캐주얼"})
assert r.status_code == 200 and len(r.json()["outfits"]) == 3 and all(len(o["mockups"]) == len(o["items"]) for o in r.json()["outfits"]), r.text
# 목업 색: 밝기 대비로 (어두운 브라운 니트엔 화이트 하의, 흰 셔츠엔 블랙 하의), 색 트렌드는 목업에 안 씀
assert recommend(one, emb, fake_compat, k=1, mockups=M)[0]["mockups"][0]["color"] == "화이트"
white_top = [{"id": "w1", "category": "상의", "subcategory": "셔츠", "sleeve": "긴팔", "color": "화이트"}]
assert recommend(white_top, emb, fake_compat, k=1, mockups=M)[0]["mockups"][0]["color"] == "블랙"
res = recommend([], emb, fake_compat, k=3, mockups=M, weather=cold)  # 빈 옷장도 한 톤으로만 나오지 않는다
assert any(len({m["color"] for m in o["mockups"]}) == 2 for o in res), res
tr = {"color": {"화이트": 0.9, "블랙": 0.1}, "subcategory": {}}
mw, mb = next(m for m in M if m["id"] == "mock:bottom/denim_white"), next(m for m in M if m["id"] == "mock:bottom/denim_black")
assert trend_scores([{"items": [mw]}, {"items": [mb]}], tr)[0].tolist() == [0.5, 0.5]
# 성별: MALE이면 여성 옷 목업을 채우지 않음 (모르면 전부). 사용자 옷은 그대로. 소문자도 받고, 다른 값은 422
assert not {m["front_subcategory"] for m in fill_items("MALE")} & FEMALE_ONLY and len(fill_items("MALE")) == 30  # 42벌 - (블라우스·스커트·레깅스·원피스 3종) × 2색
assert {m["front_subcategory"] for m in fill_items("FEMALE")} == {m["front_subcategory"] for m in M}
for sex, want_female in (("MALE", False), ("male", False), (None, True)):
    body = {"items": [], "k": 5, "fill_mockups": True, "style": "페미닌", **({"sex": sex} if sex else {})}
    r = client.post("/v1/outfits/recommend", json=body)
    assert r.status_code == 200, r.text
    subs = {m["subcategory"] for o in r.json()["outfits"] for m in o["mockups"]}
    assert len(r.json()["outfits"]) >= 3 and bool(subs & FEMALE_ONLY) == want_female, (sex, subs)
skirt = {"id": "s1", "category": "하의", "subcategory": "스커트", "color": "블랙"}
r = client.post("/v1/outfits/recommend", json={"items": [skirt], "k": 2, "fill_mockups": True, "sex": "MALE"})
assert all("s1" in o["items"] for o in r.json()["outfits"]) and r.json()["outfits"]  # 내 스커트는 그대로 씀
assert client.post("/v1/outfits/recommend", json={"items": [], "fill_mockups": True, "sex": "X"}).status_code == 422
print("ok (목업 채우기)")
