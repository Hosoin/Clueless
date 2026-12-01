"""키워드 추천: 빈 옷장 → 상의·하의(추우면 아우터) 먼저, 날씨에 안 맞는 종류 제외, 색 몰림 제한, 비 오는 날 밝은 하의 제외, API. 실행: uv run python -m tests.test_keywords"""

import os

os.environ["KMA_SERVICE_KEY"] = ""

from fastapi.testclient import TestClient

from ml import api
from ml.keywords import PER_COLOR, load_prior, recommend_keywords, sub_fit
from ml.recommend import LIGHT_COLORS
from ml.vocab import FRONT_COLORS, FRONT_SUBS
from ml.weather import weather_from

prior = load_prior()
assert {"기본", "미니멀", "클래식", "스트리트", "페미닌", "스포티"} <= set(prior)
assert all(s in {x for v in FRONT_SUBS.values() for x in v} for p in prior.values() for s in p["subs"])
assert all(c in FRONT_COLORS for p in prior.values() for cs in p["colors"].values() for c in cs)

# 체감 2°C 빈 옷장: 앞 3개가 상의·하의·아우터, 반바지·뷔스티에 같은 여름 옷 없음
cold = recommend_keywords(prior, ["클래식"], [], k=6, weather=weather_from(temp=2))
assert [r["category"] for r in cold[:3]] == ["상의", "하의", "아우터"], cold
assert all(sub_fit(r["subcategory"], 2) > 0 for r in cold) and not {"반바지", "뷔스티에"} & {r["subcategory"] for r in cold}
assert any("따뜻한 겉옷" in w for r in cold for w in r["reasons"])
assert cold[0]["keyword"] == f"{cold[0]['color']} {cold[0]['subcategory']}" and cold[0]["search_url"].startswith("https://search.shopping.naver.com/")
assert max(sum(r["color"] == c for r in cold) for c in FRONT_COLORS) <= PER_COLOR

# 상의·하의가 이미 있으면 "옷장에 … 없어요" 근거 없음, 더운 날엔 아우터를 먼저 넣지 않음
hot = recommend_keywords(prior, ["페미닌"], ["상의", "하의"], k=4, weather=weather_from(temp=28))
assert not any("없어요" in w for r in hot for w in r["reasons"]) and all(r["subcategory"] not in {"패딩", "코트"} for r in hot)

# 비 오는 날 하의·원피스는 밝은 색 아님
rain = recommend_keywords(prior, [], [], k=8, weather=weather_from(temp=15, pop=80))
assert all(r["color"] not in LIGHT_COLORS for r in rain if r["category"] in {"하의", "원피스"})

# 날씨·스타일 없이도 동작 (캐주얼은 기본 통계)
assert len(recommend_keywords(prior, ["캐주얼"], [], k=5)) == 5

# API
c = TestClient(api.app)
r = c.post("/v1/keywords/recommend", json={"styles": ["스포티"], "k": 3, "weather": {"temp": 0}})
assert r.status_code == 200, r.text
j = r.json()
assert len(j["keywords"]) == 3 and j["weather"]["feels"] == 0 and j["keywords"][0]["hex"].startswith("#")
assert c.post("/v1/keywords/recommend", json={"styles": ["힙합"]}).status_code == 422
print("test_keywords OK")
