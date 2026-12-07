"""날씨 확인: 격자 변환, 발표 시각, 체감온도, 기상청 응답 요약(가짜 응답), 추천 거르기·근거, API. 실행: uv run python -m tests.test_weather"""

import os
from datetime import UTC, datetime, timedelta

import numpy as np

os.environ["KMA_SERVICE_KEY"] = ""  # ml/.env에 진짜 키가 있어도 테스트는 기상청을 부르지 않게 (load_env는 이미 있는 값을 덮지 않는다)

from fastapi.testclient import TestClient

from ml import api, weather
from ml.recommend import recommend, warm_fit, weather_scores
from ml.weather import (
    KST,
    base_time,
    feels_like,
    get_weather,
    latlon_to_grid,
    summarize,
    weather_from,
)

# 격자: 기상청 활용가이드의 지점 값
assert latlon_to_grid(37.5665, 126.9780) == (60, 127)  # 서울
assert latlon_to_grid(35.1796, 129.0756) == (98, 76)  # 부산
assert latlon_to_grid(33.4996, 126.5312) == (53, 38)  # 제주

# 발표 시각: 발표 15분 뒤부터, 02시 전이면 전날 23시. 서버가 UTC여도 한국 시간 기준
k = lambda *a: datetime(*a, tzinfo=KST)
assert base_time(k(2026, 11, 27, 1, 0)) == ("20261126", "2300")
assert base_time(k(2026, 11, 27, 2, 20)) == ("20261127", "0200")
assert base_time(k(2026, 11, 27, 5, 10)) == ("20261127", "0200")  # 05시 발표는 아직
assert base_time(k(2026, 11, 27, 23, 59)) == ("20261127", "2300")
assert base_time(datetime(2026, 11, 26, 20, 0, tzinfo=UTC)) == ("20261127", "0200")  # UTC 20시 = KST 05시

# 체감온도: 따뜻하거나 바람이 약하면 기온 그대로, 춥고 바람 불면 더 낮게
assert feels_like(20, 8) == 20 and feels_like(5, 0.5) == 5
assert feels_like(0, 5) < -4


def fake_items(start: datetime, temps: list[float], pty: int = 0, pop: int = 20, wsd: float = 1.0) -> list[dict]:
    out = []
    for h, tmp in enumerate(temps):
        t = start + timedelta(hours=h)
        for cat, v in (("TMP", tmp), ("POP", pop), ("PTY", pty), ("WSD", wsd), ("SKY", 1), ("REH", 50)):
            out.append({"category": cat, "fcstDate": t.strftime("%Y%m%d"), "fcstTime": t.strftime("%H00"), "fcstValue": str(v)})
    return out


now = k(2026, 11, 27, 8, 30)
items = fake_items(k(2026, 11, 27, 6), [3, 4, 5, 7, 9, 11, 13, 14, 13, 11, 9, 7, 6, 5, 4, 3, 2, 2], pty=0)
w = summarize(items, now)  # 08시~20시
assert w["temp"] == 5 and w["min"] == 5 and w["max"] == 14 and not w["rain"], w
assert summarize(items, k(2026, 12, 5, 9)) is None  # 그 시간 예보가 없음
next(it for it in items if it["category"] == "PTY" and it["fcstTime"] == "1500")["fcstValue"] = "1"  # 15시에 비
assert summarize(items, now)["rain"]
assert weather_from(temp=20, pop=70)["rain"]  # 강수확률 60% 이상이면 비 소식

# get_weather: 키 없으면 None, 있으면 가짜 응답으로 요약 + 같은 격자·발표는 캐시, 실패하면 None
calls = []


def fake_get(params):
    calls.append(params)
    return {"response": {"header": {"resultCode": "00", "resultMsg": "NORMAL_SERVICE"}, "body": {"items": {"item": items}}}}


assert get_weather(37.5665, 126.9780, now, get=fake_get) is None and not calls
os.environ["KMA_SERVICE_KEY"] = "test-key"
g = get_weather(37.5665, 126.9780, now, get=fake_get)
assert g["grid"] == [60, 127] and g["source"] == "kma" and len(calls) == 1
assert calls[0]["nx"] == 60 and calls[0]["base_time"] == "0800" and calls[0]["dataType"] == "JSON"
get_weather(37.5665, 126.9780, now + timedelta(minutes=20), get=fake_get)
assert len(calls) == 1  # 같은 발표 → 캐시
weather._cache.clear()
assert get_weather(37.5, 127.0, now, get=lambda p: {"response": {"header": {"resultCode": "30", "resultMsg": "SERVICE_KEY_IS_NOT_REGISTERED_ERROR"}}}) is None


def boom(p):
    raise TimeoutError("느림")


assert get_weather(35.1796, 129.0756, now, get=boom) is None
os.environ["KMA_SERVICE_KEY"] = ""

# 옷 하나의 기온 맞춤: 범위 안 1, 6°C 벗어나면 0. 반팔·긴팔은 소매로 고른다
assert warm_fit({"category": "아우터", "subcategory": "패딩"}, -5) == 1 and warm_fit({"category": "아우터", "subcategory": "패딩"}, 12) == 0
assert warm_fit({"category": "상의", "subcategory": "티셔츠", "sleeve": "반팔"}, 28) == 1
assert warm_fit({"category": "상의", "subcategory": "티셔츠", "sleeve": "긴팔"}, 28) < 0.5
assert warm_fit({"category": "상의", "subcategory": "티셔츠", "front_subcategory": "맨투맨"}, 5) == 1  # 맨투맨은 내부에서 티셔츠지만 앞 이름으로
assert warm_fit({"category": "상의"}, 20) is None
assert warm_fit({"category": "상의", "subcategory": "티셔츠"}, 28) is None  # 소매를 모르면 긴팔로 넘겨짚지 않는다
assert warm_fit({"category": "상의", "subcategory": "셔츠", "sleeve": "긴팔"}, 28) < warm_fit({"category": "상의", "subcategory": "티셔츠", "sleeve": "반팔"}, 28)

# 추천: 내부 이름 옷장 (recommend를 바로 부를 때)
closet = [
    {"id": "tee", "category": "상의", "subcategory": "티셔츠", "sleeve": "반팔", "color": "화이트"},
    {"id": "knit", "category": "상의", "subcategory": "니트", "sleeve": "긴팔", "color": "그레이"},
    {"id": "shorts", "category": "하의", "subcategory": "반바지", "color": "베이지"},
    {"id": "slacks_w", "category": "하의", "subcategory": "슬랙스", "color": "화이트"},
    {"id": "slacks_b", "category": "하의", "subcategory": "슬랙스", "color": "블랙"},
    {"id": "padding", "category": "아우터", "subcategory": "패딩", "color": "블랙"},
    {"id": "jacket", "category": "아우터", "subcategory": "재킷", "color": "네이비"},
]
emb = {c["id"]: np.zeros(512, np.float32) for c in closet}
same = lambda os_: np.full(len(os_), 0.5)
ids = lambda res: [set(o["items"]) for o in res]

hot = recommend(closet, emb, same, k=10, weather=weather_from(temp=28))
assert hot and all(not ({"padding", "knit"} & s) for s in ids(hot)), ids(hot)
assert all(o["score_parts"]["weather"] > 0.5 for o in hot)

cold = recommend(closet, emb, same, k=10, weather=weather_from(temp=-2, tmin=-5, tmax=3, wind=4))
assert cold and all("padding" in s and not ({"tee", "shorts"} & s) for s in ids(cold)), ids(cold)
assert any("따뜻한 겉옷" in r for r in cold[0]["reasons"]), cold[0]["reasons"]

fall = recommend(closet, emb, same, k=10, weather=weather_from(temp=15, tmin=6, tmax=17))  # 쌀쌀하고 일교차 11°C
assert any("일교차가 11°C" in r for o in fall for r in o["reasons"])

rain = recommend(closet, emb, same, k=10, weather=weather_from(temp=15, tmin=12, tmax=17, rain=True))
first_b = next(s for s in ids(rain) if {"slacks_w", "slacks_b"} & s)
assert "slacks_b" in first_b, ids(rain)  # 비 오면 밝은 슬랙스보다 블랙
assert sum("비 소식이 있어 밝은 색 하의는 피했어요." in o["reasons"] for o in rain) == 1  # 같은 날씨 근거는 한 번만

# 더운 날(체감 25°C 이상)은 긴팔 티도 뺀다. 반팔이 없으면 그래도 긴팔로 추천 (맞춤 0인 니트는 그대로 빠짐)
ltee = {"id": "ltee", "category": "상의", "subcategory": "티셔츠", "sleeve": "긴팔", "color": "블랙"}
emb2 = {**emb, "ltee": np.zeros(512, np.float32)}
hot2 = recommend(closet + [ltee], emb2, same, k=10, weather=weather_from(temp=28))
assert hot2 and all("ltee" not in s and "knit" not in s for s in ids(hot2)), ids(hot2)
no_short = [c for c in closet if c["id"] != "tee"] + [ltee]
hot3 = recommend(no_short, emb2, same, k=5, weather=weather_from(temp=28))
assert any("ltee" in s for s in ids(hot3)) and all("knit" not in s for s in ids(hot3)), ids(hot3)
assert any("ltee" in s for s in ids(recommend(closet + [ltee], emb2, same, k=10, weather=weather_from(temp=20))))  # 20°C면 긴팔 티 괜찮음

# 영하인데 따뜻한 상의가 없으면(맨투맨·반팔뿐) 맞춤 0 규칙은 풀어도 겉옷 없는 코디는 끝까지 뺀다
no_warm_top = [c for c in closet if c["id"] in {"tee", "slacks_b", "padding", "jacket"}]
cold2 = recommend(no_warm_top, emb, same, k=10, weather=weather_from(temp=-6, wind=4))
assert cold2 and all({"padding", "jacket"} & s for s in ids(cold2)), ids(cold2)

# 날씨 없으면 예전과 같다 (점수 0, 거르지 않음, 근거 없음)
none = recommend(closet, emb, same, k=50)
assert any("padding" in s and "tee" in s for s in ids(none))
assert all(o["score_parts"]["weather"] == 0 for o in none)
_, _, ok = weather_scores([{"items": closet[:1]}], None)
assert ok.all()

# 맞는 코디가 하나도 없으면 거르지 않고 그래도 추천한다 (한여름 옷이 없는 옷장)
winter_only = [c for c in closet if c["id"] in {"knit", "slacks_b", "padding"}]
assert recommend(winter_only, emb, same, k=3, weather=weather_from(temp=30))

# API: weather를 직접 주면 응답에 요약, 카디건(덧입기)은 따뜻한 겉옷으로 치지 않음. location은 키가 없으면 날씨 없이


class FakeRec:  # 궁합 가중치 없이 (CI): 모든 코디 궁합 0.5
    style = None
    version = "test"

    def compat(self, outfits, emb):
        return np.full(len(outfits), 0.5)


api.app.dependency_overrides[api.get_recommender] = FakeRec
client = TestClient(api.app)
body = {"items": [{"id": 1, "category": "상의", "subcategory": "맨투맨", "color": "그레이"}, {"id": 2, "category": "하의", "subcategory": "데님", "color": "데님"},
                  {"id": 3, "category": "아우터", "subcategory": "패딩", "color": "블랙"}, {"id": 4, "category": "덧입기", "subcategory": "카디건", "color": "베이지"},
                  {"id": 5, "category": "상의", "subcategory": "티셔츠", "sleeve": "반팔", "color": "화이트"}], "k": 5}
r = client.post("/v1/outfits/recommend", json={**body, "weather": {"temp": 0, "min": -3, "max": 4}})
assert r.status_code == 200, r.text
j = r.json()
assert j["weather"]["source"] == "request" and j["weather"]["feels"] == 0
assert j["outfits"] and all("3" in o["items"] and "5" not in o["items"] for o in j["outfits"]), j["outfits"]
r = client.post("/v1/outfits/recommend", json={**body, "location": {"lat": 37.5665, "lon": 126.978}})
assert r.status_code == 200 and r.json()["weather"] is None
assert client.post("/v1/outfits/recommend", json={**body, "location": {"lat": 10, "lon": 126.978}}).status_code == 422  # 한반도 밖

# 백엔드 연동 1: GET /api/weather 응답을 그대로 forecast로 (지금 1시간 + 오늘 최저·최고)
fc = {"nx": 60, "ny": 127, "baseDate": "20261130", "baseTime": "1400", "timezone": "Asia/Seoul",
      "forecasts": [{"forecastAt": "2026-11-30T15:00:00+09:00", "temperature": -1.0, "precipitationProbability": 70, "precipitationType": 3,
                     "precipitationTypeDescription": "눈", "sky": 4, "skyDescription": "흐림", "humidity": 60, "windSpeed": 4.0}],
      "dailyTemperatures": [{"date": "2026-11-30", "minTemperature": -5.0, "maxTemperature": 2.0, "partial": False}]}
r = client.post("/v1/outfits/recommend", json={**body, "forecast": fc})
assert r.status_code == 200, r.text
fw = r.json()["weather"]
assert fw["source"] == "backend" and fw["temp"] == -1 and fw["min"] == -5 and fw["max"] == 2 and fw["snow"] and fw["rain"] and fw["feels"] < -1, fw
assert r.json()["outfits"] and all("3" in o["items"] for o in r.json()["outfits"])  # 추우니 패딩
assert weather.weather_from_backend([{"temperature": None}], []) is None
assert weather.weather_from_backend([{"temperature": 20}], [{"minTemperature": None}])["min"] == 20  # 최저·최고가 없으면 받은 시간들로
assert client.post("/v1/outfits/recommend", json={**body, "forecast": fc, "weather": {"temp": 25}}).json()["weather"]["source"] == "request"  # weather가 우선

# 백엔드 연동 2: closet_items.meta_json(analyze 응답)을 그대로 meta로 → 벡터·색 비율·소매를 채운다
meta = {"category": {"name": "상의", "prob": 0.9}, "subcategory": {"name": "티셔츠", "prob": 0.8}, "sleeve": {"name": "반팔", "prob": 0.8, "needs_review": False},
        "colors": [{"name": "화이트", "rgb": [250, 250, 250], "ratio": 0.9}, {"name": "블랙", "rgb": [0, 0, 0], "ratio": 0.1}],
        "embedding": [0.01] * 512, "print": {"name": "무지", "prob": 0.9}}
ci = api.ClosetItem(id=7, category="상의", subcategory="티셔츠", meta=meta)
assert ci.sleeve == "반팔" and len(ci.embedding) == 512 and [c.name for c in ci.colors] == ["화이트", "블랙"]
ci = api.ClosetItem(id=8, category="아우터", sleeve="긴팔", meta={**meta, "embedding": [0.1] * 10, "colors": "x"})
assert ci.sleeve == "긴팔" and ci.embedding is None and ci.colors is None and ci.subcategory is None  # 따로 준 값 우선, 모양이 다르면 건너뜀, 세부 종류는 안 꺼냄
long_meta = {**meta, "sleeve": {"name": "긴팔", "prob": 0.9, "needs_review": False}}
r = client.post("/v1/outfits/recommend", json={"items": [{"id": 1, "category": "상의", "subcategory": "티셔츠", "color": "화이트", "meta": long_meta},
                                                        {"id": 2, "category": "하의", "subcategory": "반바지", "color": "베이지"}], "weather": {"temp": 29}})
assert r.status_code == 200 and r.json()["outfits"][0]["score_parts"]["weather"] < 0.7, r.text  # meta의 긴팔이 날씨 판단에 쓰임

# 반팔 니트: 긴팔 니트보다 따뜻한 날에 맞지만 한여름엔 덥다. 소매를 모르는 니트는 긴팔로 본다
short_knit, long_knit, knit = ({"category": "상의", "subcategory": "니트", "sleeve": s} for s in ("반팔", "긴팔", None))
assert warm_fit(short_knit, 22) == 1 and warm_fit(long_knit, 22) < 1
assert warm_fit(short_knit, 30) < warm_fit(short_knit, 25) == 1
assert warm_fit(knit, 5) == 1 and warm_fit(knit, 30) == 0

# 일교차가 크고(14°C) 겉옷이 필수는 아닌 날(체감 19°C, 12/7부터 필수 기준은 18°C 미만): 벗기 쉬운 겉옷(카디건)이 든 코디가 더 높고 근거가 붙는다
tee = {"id": "t", "category": "상의", "subcategory": "티셔츠", "sleeve": "긴팔"}
pants = {"id": "p", "category": "하의", "subcategory": "슬랙스"}
cardi = {"id": "c", "category": "아우터", "subcategory": "가디건"}
swing_day = {"feels": 19, "min": 11, "max": 25}
sc, why, ok = weather_scores([{"items": [tee, pants]}, {"items": [tee, pants, cardi]}], swing_day)
assert sc[1] > sc[0] and ok.all(), sc
assert any("벗기 쉬운 겉옷" in w for w in why[1]) and not why[0]
sc2, why2, _ = weather_scores([{"items": [tee, pants, cardi]}], {"feels": 19, "min": 17, "max": 22})  # 일교차 작음
assert not why2[0]


# 12/7: 체감 12°C(12월 낮)에도 겉옷 없는 코디는 뺀다. 예전(10°C 미만만 필수)에는 하루 5벌이 모두 상의+하의였다
_jacket = {"id": "j", "category": "아우터", "subcategory": "재킷"}
_sc, _why, _ok = weather_scores([{"items": [tee, pants]}, {"items": [tee, pants, _jacket]}, {"items": [tee, pants, cardi]}], {"feels": 12, "min": 9, "max": 14})
assert list(_ok) == [False, True, False], _ok  # 카디건(덧입기)은 겉옷으로 치지 않음
assert any("겉옷을 넣었어요" in w and "따뜻한" not in w for w in _why[1]), _why
assert weather_scores([{"items": [tee, pants]}], {"feels": 18, "min": 16, "max": 20})[2].all()  # 18°C부터는 필수 아님

print("test_weather OK")
