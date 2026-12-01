"""옷이 없거나 부족한 사용자에게 살 만한 옷을 "색 + 세부 종류" 키워드로 추천한다 (예: "베이지 코트").

재료 (모두 이미 있는 것):
- 스타일 통계 ml/style_prior.json: K-Fashion 라벨에서 앱 스타일마다 세부 종류·색이 나오는 비율
  (python -m ml.keywords --build 로 out/style_guide.json에서 만든다. 캐주얼·스타일 없음은 전체 평균 = 기본 아이템)
- 날씨: 코디 추천과 같은 기온 범위표(recommend.WARM_RANGE). 오늘 체감온도에 안 맞는 종류는 뺀다
- 트렌드: trend.json의 세부 종류·색 점수 (0.5 = 변화 없음)
점수: 종류 = 스타일 비율 + 0.3 × 트렌드 + 0.3 × 날씨 맞춤, 색 = 스타일 색 비율 + 0.3 × 트렌드.
고르는 순서: 옷장에 없는 칸(상의·하의, 체감 10°C 미만이면 아우터)을 하나씩 먼저, 나머지는 점수 순.
같은 칸은 2개까지, 같은 색은 2번까지 (키워드가 한쪽으로 몰리지 않게).
shortcut: "베이지 코트"라는 조합 자체의 인기는 재지 않는다 (색·종류 점수를 따로 본다). 소재(울 등)는 아직 분류하지 않아 넣지 않는다.
"""

import argparse
import json
from pathlib import Path
from urllib.parse import quote

from ml.recommend import (
    COLD_NEED_OUTER,
    LIGHT_COLORS,
    TREND_REASON_MIN,
    WARM_MARGIN,
    WARM_RANGE,
    _i_ga,
)
from ml.vocab import COLOR_TO_FRONT, FRONT_COLORS, FRONT_SUBS

PRIOR_FILE = Path(__file__).with_name("style_prior.json")
BASE = "기본"  # 스타일을 모르거나 캐주얼일 때 쓰는 전체 평균
SUB_CAT = {s: c for c, subs in FRONT_SUBS.items() for s in subs}
SLOT = {"상의": "상의", "덧입기": "아우터", "하의": "하의", "아우터": "아우터", "원피스": "원피스"}  # K-Fashion은 카디건·조끼가 아우터 칸
# K-Fashion 카테고리 → 프론트 세부 종류 (점프수트는 프론트에 없어 뺀다)
KF_SUB = {"티셔츠": "티셔츠", "니트웨어": "니트", "블라우스": "블라우스", "셔츠": "셔츠", "후드티": "후드", "탑": "뷔스티에",
          "청바지": "데님", "팬츠": "슬랙스", "스커트": "스커트", "래깅스": "레깅스", "조거팬츠": "트레이닝 팬츠",
          "재킷": "재킷", "가디건": "카디건", "점퍼": "점퍼", "짚업": "점퍼", "코트": "코트", "베스트": "조끼", "패딩": "패딩", "드레스": "원피스"}
TREND_W, WEATHER_W = 0.3, 0.3
PER_CAT, PER_COLOR = 2, 2
STYLE_REASON_MIN = 0.1  # 스타일 안에서 이 비율 이상일 때만 "자주 입는" 근거
SEARCH_URL = "https://search.shopping.naver.com/search/all?query="


def build_prior(guide: dict) -> dict:
    """out/style_guide.json → {앱 스타일: {"subs": {세부 종류: 비율}, "colors": {칸: {색: 비율}}}}. 사진 수로 가중 평균."""
    from ml.garment import STYLE_MAP  # 모델 로딩 없이 이름만

    groups: dict[str, list[str]] = {BASE: list(guide)}
    for kf, app in STYLE_MAP.items():
        if kf in guide:
            groups.setdefault(app, []).append(kf)
    prior = {}
    for app, kfs in groups.items():
        total = sum(guide[k]["images"] for k in kfs)
        subs: dict[str, float] = {}
        colors: dict[str, dict[str, float]] = {}
        for k in kfs:
            w = guide[k]["images"] / total
            for slot in ("상의", "하의", "아우터", "원피스"):
                for r in guide[k][slot]["categories"]:
                    if r["name"] in KF_SUB:
                        subs[KF_SUB[r["name"]]] = subs.get(KF_SUB[r["name"]], 0) + w * r["share"]
                for r in guide[k][slot]["colors"]:
                    if r["name"] in COLOR_TO_FRONT:
                        c = colors.setdefault(slot, {})
                        c[COLOR_TO_FRONT[r["name"]]] = c.get(COLOR_TO_FRONT[r["name"]], 0) + w * r["share"]
        prior[app] = {"subs": {s: round(v, 3) for s, v in subs.items()},
                      "colors": {slot: {c: round(v, 3) for c, v in cs.items()} for slot, cs in colors.items()}}
    return prior


def load_prior() -> dict:
    if "prior" not in _cache:
        _cache["prior"] = json.loads(PRIOR_FILE.read_text())
    return _cache["prior"]


_cache: dict = {}


def sub_fit(sub: str, feels: float) -> float:
    """세부 종류가 체감온도에 맞는 정도 0~1. 소매로 범위가 갈리는 종류는 더 맞는 쪽 (반팔·긴팔 다 살 수 있으니)."""
    r = WARM_RANGE.get(sub)
    if r is None:
        return 1.0
    ranges = r if isinstance(r[0], tuple) else (r,)
    return max(max(0.0, 1 - max(lo - feels, feels - hi, 0.0) / WARM_MARGIN) for lo, hi in ranges)


def _mix(prior: dict, styles: list[str]) -> tuple[dict[str, float], dict[str, dict[str, float]]]:
    """고른 스타일들의 평균 (캐주얼·모르는 스타일은 기본)."""
    keys = [s if s in prior else BASE for s in styles] or [BASE]
    subs: dict[str, float] = {}
    colors: dict[str, dict[str, float]] = {}
    for k in keys:
        for s, v in prior[k]["subs"].items():
            subs[s] = subs.get(s, 0) + v / len(keys)
        for slot, cs in prior[k]["colors"].items():
            for c, v in cs.items():
                colors.setdefault(slot, {})[c] = colors.setdefault(slot, {}).get(c, 0) + v / len(keys)
    return subs, colors


def recommend_keywords(prior: dict, styles: list[str], owned: list[str], k: int = 6,
                       weather: dict | None = None, trend: dict | None = None) -> list[dict]:
    """styles: 사용자가 고른 앱 스타일 (없으면 기본), owned: 옷장에 이미 있는 프론트 종류 (빈 옷장이면 []).
    weather: ml.weather.weather_from() 형식, trend: ml.trend.load_trend() 결과. 없으면 그 점수·근거 없이."""
    subs, colors = _mix(prior, styles)
    named = [s for s in styles if s in prior and s != BASE]  # 근거에 쓸 스타일 (캐주얼은 기본 통계라 빼고)
    ts, tc = (trend or {}).get("front_subcategory", {}), (trend or {}).get("color", {})
    feels = weather["feels"] if weather else None
    cold = feels is not None and feels < COLD_NEED_OUTER
    rainy = bool(weather and (weather.get("rain") or weather.get("snow")))

    cands = []
    for sub, cat in SUB_CAT.items():
        fit = sub_fit(sub, feels) if feels is not None else 1.0
        if fit == 0 or sub not in subs:  # 오늘 못 입거나, 고른 스타일 통계에 없는 종류 (트렌드만 높은 종류는 스타일에 안 맞을 수 있어 뺀다)
            continue
        score = subs.get(sub, 0) + TREND_W * ts.get(sub, 0.5) + (WEATHER_W * fit if feels is not None else 0)
        cands.append((score, sub, cat))
    cands.sort(reverse=True)

    needs = ["상의", "하의"] + (["아우터"] if cold else [])
    missing = [c for c in needs if c not in owned]
    picks: list[tuple[float, str, str]] = []
    for cat in missing:  # 없는 칸부터 하나씩
        best = next((c for c in cands if c[2] == cat), None)
        if best:
            picks.append(best)
    for c in cands:
        if len(picks) >= k:
            break
        if c not in picks and sum(p[2] == c[2] for p in picks) < PER_CAT:
            picks.append(c)

    out, used = [], {}
    for score, sub, cat in picks[:k]:
        cs = colors.get(SLOT[cat], {})
        options = sorted(((v + TREND_W * tc.get(c, 0.5), c) for c, v in cs.items()
                          if used.get(c, 0) < PER_COLOR and not (rainy and cat in {"하의", "원피스"} and c in LIGHT_COLORS)), reverse=True)
        color = options[0][1] if options else "블랙"
        used[color] = used.get(color, 0) + 1
        why = []
        if cat in missing:
            why.append(f"옷장에 {cat}{_i_ga(cat)} 없어요.")
        if cold and cat == "아우터":
            why.append(f"체감 {feels:.0f}°C라 따뜻한 겉옷이 필요해요.")
        if subs.get(sub, 0) >= STYLE_REASON_MIN:
            why.append(f"{'·'.join(named)} 스타일에서 자주 입는 종류예요." if named else "많이 입는 기본 아이템이에요.")
        hot = max([(ts.get(sub, 0), f"요즘 {sub}{_i_ga(sub)} 인기가 오르고 있어요."), (tc.get(color, 0), f"요즘 {color} 색을 찾는 사람이 늘고 있어요.")])
        if hot[0] >= TREND_REASON_MIN:
            why.append(hot[1])
        if rainy and cat in {"하의", "원피스"}:
            why.append(f"{'눈' if weather.get('snow') else '비'} 소식이 있어 밝은 색은 피했어요.")
        keyword = f"{color} {sub}"
        out.append({"keyword": keyword, "category": cat, "subcategory": sub, "color": color, "hex": FRONT_COLORS[color],
                    "score": round(score, 4), "reasons": why, "search_url": SEARCH_URL + quote(keyword)})
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--build", action="store_true", help="out/style_guide.json → ml/style_prior.json")
    ap.add_argument("--styles", nargs="*", default=[])
    ap.add_argument("--feels", type=float)
    a = ap.parse_args()
    if a.build:
        PRIOR_FILE.write_text(json.dumps(build_prior(json.loads(Path("out/style_guide.json").read_text())), ensure_ascii=False, indent=1))
        print(f"→ {PRIOR_FILE}")
        return
    from ml.trend import load_trend
    from ml.weather import weather_from

    w = weather_from(temp=a.feels) if a.feels is not None else None
    for r in recommend_keywords(load_prior(), a.styles, [], weather=w, trend=load_trend()):
        print(f"{r['keyword']:<12} {r['score']:.3f}  {' / '.join(r['reasons'])}")


if __name__ == "__main__":
    main()
