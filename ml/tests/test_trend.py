"""트렌드 점수 확인: 증가율 → 점수, 데이터랩 요청 모양(가짜 응답), 추천 연결·근거. 실행: uv run python -m tests.test_trend"""

import json
import tempfile
from datetime import date, timedelta
from pathlib import Path

import numpy as np

from ml.recommend import _i_ga, recommend, trend_scores
from ml.trend import BASE_DAYS, RECENT_DAYS, SUB_KEYWORDS, fetch, growth_score, load_trend

# 증가율 → 점수: 그대로 0.5, 오르면 0.5 초과, 내리면 미만, 기준 기간에 값이 없으면 None
flat = [10.0] * (RECENT_DAYS + BASE_DAYS)
assert growth_score(flat) == 0.5
assert growth_score([10.0] * BASE_DAYS + [20.0] * RECENT_DAYS) > 0.8  # 2배
assert growth_score([20.0] * BASE_DAYS + [10.0] * RECENT_DAYS) < 0.2
assert growth_score([0.0] * BASE_DAYS + [5.0] * RECENT_DAYS) is None
assert growth_score([1.0] * 10) is None  # 기간이 모자람
# 상대값 크기(요청마다 최댓값 100)와 상관없이 같은 점수
assert growth_score([x * 3 for x in [10.0] * BASE_DAYS + [15.0] * RECENT_DAYS]) == growth_score([10.0] * BASE_DAYS + [15.0] * RECENT_DAYS)

# 가짜 데이터랩: 브라운·코트만 최근 2배, 나머지 그대로. 요청 모양도 확인
calls = []


def fake_post(path, body, cid, secret):
    calls.append((path, body))
    start = date.fromisoformat(body["startDate"])
    n = (date.fromisoformat(body["endDate"]) - start).days + 1
    assert n == RECENT_DAYS + BASE_DAYS and body["timeUnit"] == "date"
    groups = body.get("keywordGroups") or body.get("keyword")
    assert 1 <= len(groups) <= 5  # 데이터랩 한 번에 5묶음까지
    results = []
    for g in groups:
        title = g.get("groupName") or g.get("name")
        up = title in {"브라운", "코트"}
        data = [{"period": (start + timedelta(i)).isoformat(), "ratio": 20.0 if up and i >= BASE_DAYS else 10.0}
                for i in range(n) if i % 7 != 3]  # 값이 없는 날(응답에서 빠짐)도 섞는다
        results.append({"title": title, "data": data})
    return {"results": results}


t = fetch("id", "secret", today=date(2026, 11, 27), post=fake_post)
assert len(calls) == 4 + 5, len(calls)  # 색 18개 → 4번, 세부 종류 24개 → 5번
assert all(p == "/search-trend/v1/search" for p, _ in calls[:4])
assert all(p == "/shopping/v1/category/keywords" and b["category"] == "50000000" and all(len(k["param"]) == 1 for k in b["keyword"]) for p, b in calls[4:])
assert calls[0][1]["endDate"] == "2026-11-26"  # 오늘 값은 빼고 어제까지
assert t["color"]["브라운"] > 0.8 and abs(t["color"]["블랙"] - 0.5) < 0.05, t["color"]
assert t["subcategory"]["코트"] > 0.8
# 프론트 여러 이름 → 내부 한 이름: 맨투맨·티셔츠 → 티셔츠 (평균), 셔츠 원피스·니트 원피스·원피스 → 원피스
assert "맨투맨" not in t["subcategory"] and "티셔츠" in t["subcategory"] and "청바지" in t["subcategory"]
assert len(SUB_KEYWORDS) == 24

# 추천 연결: 궁합·색 조합 점수가 같으면 오르는 색이 든 코디가 위로, 근거 하나
# (하의를 화이트로 둬서 블랙·브라운 어느 쪽과도 색 점수가 같게. 블랙+블랙처럼 색 점수가 더 높으면 트렌드 0.2로는 못 뒤집는다: 의도한 약한 가중치)
closet = [
    {"id": "t1", "category": "상의", "subcategory": "니트", "color": "블랙"},
    {"id": "t2", "category": "상의", "subcategory": "니트", "color": "브라운"},
    {"id": "b1", "category": "하의", "subcategory": "슬랙스", "color": "화이트"},
]
emb = {c["id"]: np.zeros(512, np.float32) for c in closet}
same = lambda os: np.full(len(os), 0.5)  # noqa: E731
res = recommend(closet, emb, same, k=2, trend=t)
assert set(res[0]["items"]) == {"t2", "b1"}, res
assert "요즘 찾는 사람이 늘고 있는 브라운 색이 들어 있어요." in res[0]["reasons"], res[0]["reasons"]
assert not any("요즘" in r for r in res[1]["reasons"])
# 트렌드 없으면 예전과 같다 (0, 근거 없음)
res0 = recommend(closet, emb, same, k=2)
assert all(o["score_parts"]["trend"] == 0 and not any("요즘" in r for r in o["reasons"]) for o in res0)
# 트렌드를 모르는 옷만: 0.5. 세부 종류 근거와 조사
s, why = trend_scores([{"items": [{"id": "x", "category": "아우터", "subcategory": "코트"}]}], t)
assert s[0] > 0.8 and why[0] == ["요즘 찾는 사람이 늘고 있는 코트가 들어 있어요."], why
s, why = trend_scores([{"items": [{"id": "x", "category": "상의"}]}], t)
assert s[0] == 0.5 and why == [[]]
assert _i_ga("코트") == "가" and _i_ga("브라운 색") == "이" and _i_ga("니트") == "가" and _i_ga("패딩") == "이"

# 파일 읽기: 없으면 None, 오래되면 None, 바뀌면 다시 읽음
with tempfile.TemporaryDirectory() as d:
    p = Path(d) / "trend.json"
    assert load_trend(p) is None
    p.write_text(json.dumps({**t, "updated": "2026-11-27"}))
    assert load_trend(p, today=date(2026, 11, 28))["color"]["브라운"] > 0.8
    assert load_trend(p, today=date(2026, 12, 31)) is None  # 14일보다 오래됨
print("test_trend OK")
