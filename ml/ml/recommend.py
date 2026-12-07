"""코디 추천 조립: 후보 조합(outfits.py) → 점수(궁합 + 취향 + 트렌드) → 다양성 → 상위 k개 + 근거.

지금 점수에 들어가는 것: 궁합 모델(weights/compat_mlp_polyvore.pt, Polyvore로 학습)
+ 취향: 고른 스타일(또는 착용 기록에서 낸 스타일 비중)에 옷들이 맞는 정도 (스타일 모델 weights/style_probe.pt)
+ 색: 옷마다 면적 비율이 붙은 색(분석 응답 colors, 없으면 대표색 하나)끼리 규칙표로 잰 조합 점수.
+ 트렌드: 네이버 데이터랩에서 모은 색·옷 종류의 최근 관심 증가 (ml/trend.py, 0.5 = 변화 없음). 트렌드 파일이 없으면 0.
+ 날씨: 체감온도에 옷마다 맞는 기온 범위(WARM_RANGE)로 잰 점수. 범위를 크게 벗어난 옷이 든 코디·추운 날 겉옷 없는 코디는
  후보에서 뺀다 (맞는 코디가 하나도 없으면 빼지 않는다). 날씨를 모르면 0 (ml/weather.py).
목업 채우기(mockups): 사용자 옷만으로 날씨에 맞는 코디가 k개보다 적으면, 빈 칸을 기본 목업 옷(ml/mockups.py)으로 채운 코디를 뒤에 붙인다.
"""

from collections.abc import Callable
from pathlib import Path

import numpy as np
import torch

from ml.colors import to_lab
from ml.compat_data import SLOTS
from ml.garment import load_style_head
from ml.mockups import info as mockup_info
from ml.outfits import Item, Outfit, candidate_outfits
from ml.settings import WEIGHTS_DIR
from ml.train_compat import CompatModel
from ml.vocab import FRONT_COLORS, SUB_TO_FRONT

COMPAT_WEIGHTS = WEIGHTS_DIR / "compat_mlp_polyvore.pt"  # K-Fashion을 섞은 버전은 "같은 사진" 지름길을 배워서 쓰지 않는다 (out/compat.json)
# 스타일을 안 고르면 취향은 0. 색은 규칙 초안이라 가중치를 낮게 시작.
# 트렌드는 궁합보다 세면 "안 어울려도 유행하는 옷"이 올라오므로 낮게 시작 (0.5 → 0.75면 총점 +0.05)
# 날씨는 계절에 안 맞는 코디를 먼저 거르고(weather_scores의 ok), 남은 것 안에서 덜 맞는 옷을 약하게 깎는다
WEIGHTS = {"compat": 1.0, "taste": 1.0, "color": 0.3, "trend": 0.2, "weather": 0.5}
TREND_REASON_MIN = 0.65  # 색·종류 트렌드 점수가 이 이상일 때만 근거를 붙인다 (증가율 약 1.2배 이상)
DIVERSITY = 0.3  # 이미 고른 코디와 옷이 겹치는 만큼 깎는 정도
COMPAT_REASON_MIN = 0.6  # 궁합 확률이 이 이상일 때만 "모델이 높게 평가" 근거를 붙인다
MAX_CANDIDATES = 20000  # shortcut: 옷장이 아주 크면 후보를 무작위로 줄인다. 실제 옷장 크기를 보고 칸별 상위 k개 방식으로 바꾼다
MOCKUP_PENALTY = 0.3  # 목업 1벌당 감점: 목업으로 채운 코디끼리는 사용자 옷이 많이 든 코디 먼저
MOCKUP_CONTRAST = 0.2  # 목업 색(화이트·블랙) 고르기: 같은 코디의 다른 옷과 밝기 차이가 클수록 가산 (어두운 니트엔 화이트, 흰 셔츠엔 블랙)


class Recommender:
    def __init__(self, weights_path: Path = COMPAT_WEIGHTS) -> None:
        ck = torch.load(weights_path, map_location="cpu")
        self.model = CompatModel()
        self.model.load_state_dict(ck["state_dict"])
        self.model.eval()
        self.version = weights_path.stem
        self.style = load_style_head()  # 없으면 스타일 추천 요청은 503

    def compat(self, outfits: list[Outfit], emb: dict[str, np.ndarray]) -> np.ndarray:
        """코디마다 궁합 확률(0~1). 벡터가 있는 옷끼리만 재고, 옷 수가 같은 코디끼리 묶어 한 번에 계산.
        사진 없이 직접 입력한 옷은 벡터가 없어 궁합에서 빠진다. 잴 쌍이 없으면(옷 1벌 등) 중립값 0.5."""
        out = np.full(len(outfits), 0.5)
        onehot = np.eye(len(SLOTS), dtype=np.float32)
        scored = [[it for it in o["items"] if it["id"] in emb] for o in outfits]
        with torch.no_grad():
            for n in {len(s) for s in scored} - {0, 1}:
                idx = [i for i, s in enumerate(scored) if len(s) == n]
                x = np.stack([[np.concatenate([emb[it["id"]], onehot[SLOTS.index(it["category"])]]) for it in scored[i]] for i in idx])
                out[idx] = torch.sigmoid(self.model(torch.tensor(x))).numpy()
        return out


def _same_key(it: Item) -> str:
    """다양성에서 같은 옷으로 볼 키. 목업은 색만 다른 것(데님 화이트·블랙)을 같은 옷으로 본다."""
    return it["id"].rsplit("_", 1)[0] if it.get("mockup") else it["id"]


def pick_diverse(scores: np.ndarray, outfits: list[Outfit], k: int) -> list[int]:
    """점수 높은 순으로 고르되, 이미 고른 코디와 옷이 많이 겹치면 깎는다 (같은 옷만 반복되지 않게)."""
    chosen: list[int] = []
    used: list[set[str]] = []
    remaining = set(range(len(outfits)))
    while remaining and len(chosen) < k:
        def adjusted(i: int) -> float:
            ids = {_same_key(it) for it in outfits[i]["items"]}
            overlap = max((len(ids & u) / len(ids) for u in used), default=0.0)
            return scores[i] - DIVERSITY * overlap
        best = max(remaining, key=adjusted)
        chosen.append(best)
        used.append({_same_key(it) for it in outfits[best]["items"]})
        remaining.discard(best)
    return chosen


# 색 궁합 규칙 초안 (프론트 색 이름 기준, ml/vocab.py FRONT_COLORS). shortcut: 감으로 정한 표, 팀 의견·코디 데이터로 조정한다
NEUTRALS = {"화이트", "아이보리", "베이지", "블랙", "차콜", "그레이", "네이비", "데님"}
COLOR_FAMILIES = [{"네이비", "데님", "스카이"}, {"카키", "그린"}, {"아이보리", "베이지", "카멜", "브라운", "카키"},
                  {"옐로", "카멜", "브라운"}, {"레드", "버건디", "핑크"}, {"퍼플", "핑크"}, {"블랙", "차콜", "그레이"}]
COLOR_CLASHES = {frozenset(p) for p in [("레드", "그린"), ("버건디", "그린"), ("옐로", "퍼플"), ("그린", "핑크"), ("레드", "핑크"), ("옐로", "핑크")]}
MIN_COLOR_RATIO = 0.15  # 이보다 작은 면적(로고·단추·그림자)은 색 궁합에서 뺀다


def harmony(a: str, b: str) -> float:
    """두 색의 궁합 -1~1: 충돌 -1, 같은 색·같은 계열 0.7, 무채색이 끼면 0.5, 그 외 0."""
    if frozenset((a, b)) in COLOR_CLASHES:
        return -1.0
    if a == b or any(a in f and b in f for f in COLOR_FAMILIES):
        return 0.7
    return 0.5 if a in NEUTRALS or b in NEUTRALS else 0.0


def color_dist(it: Item) -> dict[str, float]:
    """옷의 색 분포 {색: 비율}. 분석 응답의 colors(면적 비율)를 쓰고, 없으면(수동 등록) 대표색 하나를 100%로.
    사용자가 확정한 대표색(color)이 colors 1위와 다르면 사용자 답을 믿는다: 1위 자리를 대표색으로 바꾸고 나머지(보조색)는 그대로."""
    cs = {c["name"]: c["ratio"] for c in it.get("colors") or [] if c.get("ratio", 0) >= MIN_COLOR_RATIO}
    main = it.get("color")
    if cs and main and main != max(cs, key=cs.get):
        top = max(cs, key=cs.get)
        cs[main] = cs.get(main, 0) + cs.pop(top)
    if not cs and main:
        cs = {main: 1.0}
    total = sum(cs.values())
    return {k: v / total for k, v in cs.items()} if total else {}


def color_scores(outfits: list[Outfit]) -> tuple[np.ndarray, list[list[str]]]:
    """코디마다 색 점수(0~1, 0.5 = 중립)와 근거(좋은 점만, 충돌은 점수로만 반영). 옷 쌍마다 Σ 비율×비율×궁합의 평균. 색을 모르는 옷은 빼고, 쌍이 없으면 0.5."""
    out, reasons = np.full(len(outfits), 0.5), []
    for i, o in enumerate(outfits):
        ds = [(it, color_dist(it)) for it in o["items"]]
        ds = [(it, d) for it, d in ds if d]
        pairs = [(a, b) for k, a in enumerate(ds) for b in ds[k + 1:]]
        why: list[str] = []
        if pairs:
            s = [sum(ra * rb * harmony(ca, cb) for ca, ra in a[1].items() for cb, rb in b[1].items()) for a, b in pairs]
            out[i] = (np.mean(s) + 1) / 2
            for a, b in pairs:  # 포인트 색 맞추기: 한 옷의 보조색(무채색 아님)이 다른 옷에도 있으면
                for c, r in a[1].items():
                    if c not in NEUTRALS and r < 0.5 and c in b[1]:
                        why.append(f"{c} 포인트 색을 맞췄어요.")
        reasons.append(sorted(set(why)))
    return out, reasons


def _i_ga(word: str) -> str:
    """받침 있으면 '이', 없으면 '가' (코트가, 브라운 색이)."""
    last = word[-1]
    return "이" if "가" <= last <= "힣" and (ord(last) - 0xAC00) % 28 else "가"


def trend_scores(outfits: list[Outfit], trend: dict | None) -> tuple[np.ndarray, list[list[str]]]:
    """코디마다 트렌드 점수(0~1, 0.5 = 변화 없음)와 근거. 옷마다 색(면적 비율 가중)·세부 종류 점수 중 아는 것의 평균, 코디는 옷 평균.
    트렌드 파일이 없으면 모두 0, 근거 없음 (예전과 같음). 트렌드를 모르는 옷만 있으면 0.5."""
    if not trend:
        return np.zeros(len(outfits)), [[] for _ in outfits]
    tc, ts = trend.get("color", {}), trend.get("subcategory", {})
    out, reasons = np.full(len(outfits), 0.5), []
    for i, o in enumerate(outfits):
        per_item, hot = [], {}
        for it in o["items"]:
            parts = []
            d = {} if it.get("mockup") else {c: r for c, r in color_dist(it).items() if c in tc}  # 목업 색은 자리표시라 색 트렌드에서 뺀다
            if d:
                total = sum(d.values())
                parts.append(sum(tc[c] * r / total for c, r in d.items()))
                for c, r in d.items():
                    if r >= 0.5 and tc[c] >= TREND_REASON_MIN:  # 옷의 주된 색만 근거로
                        hot[f"{c} 색"] = max(hot.get(f"{c} 색", 0), tc[c])
            sub = it.get("subcategory")
            if sub in ts:
                parts.append(ts[sub])
                if ts[sub] >= TREND_REASON_MIN:
                    name = SUB_TO_FRONT.get(sub, ("", sub))[1]
                    hot[name] = max(hot.get(name, 0), ts[sub])
            if parts:
                per_item.append(sum(parts) / len(parts))
        if per_item:
            out[i] = float(np.mean(per_item))
        best = max(hot, key=hot.get) if hot else None  # 근거는 가장 많이 오른 것 하나만
        reasons.append([f"요즘 찾는 사람이 늘고 있는 {best}{_i_ga(best)} 들어 있어요."] if best else [])
    return out, reasons


# 옷마다 편한 체감온도 범위(°C), 프론트 세부 종류 기준. (반팔일 때, 그 외) 두 범위가 있는 것은 소매 기장으로 고른다.
# shortcut: 흔히 쓰는 "기온별 옷차림" 표를 옮긴 초안. 두께·소재를 모르니 종류로만 정한다. 팀 의견·좋아요 기록으로 조정한다
WARM_RANGE: dict[str, tuple[float, float] | tuple[tuple[float, float], tuple[float, float]]] = {
    "티셔츠": ((20, 40), (12, 24)), "셔츠": ((20, 40), (12, 24)), "블라우스": ((20, 40), (12, 24)),
    "니트": ((14, 25), (-15, 19)), "맨투맨": (5, 21), "후드": (5, 21),  # 반팔 니트는 긴팔보다 덜 덥지만 여름(25°C↑)엔 덥다
    "뷔스티에": (15, 40), "조끼": (10, 22), "카디건": (12, 22),
    "데님": (-10, 27), "슬랙스": (-10, 28), "와이드 팬츠": (-5, 30), "스커트": (8, 40), "카고 팬츠": (-10, 28),
    "트레이닝 팬츠": (-10, 26), "레깅스": (-10, 22), "반바지": (22, 40),
    "재킷": (9, 19), "코트": (-5, 14), "패딩": (-30, 6), "점퍼": (5, 17),
    "원피스": ((20, 40), (12, 26)), "셔츠 원피스": (15, 28), "니트 원피스": (-5, 18),
}
WARM_MARGIN = 6.0  # 범위를 이만큼(°C) 벗어나면 그 옷 점수 0 → 그 코디는 후보에서 뺀다
COLD_NEED_OUTER = 10.0  # 체감온도가 이보다 낮으면 "따뜻한 겉옷" 근거, 일교차 규칙의 기준
# 12/7 10 → 18: 12월 체감 12°C에 하루 5벌이 모두 상의+하의로 나왔다 (겨울인데 겉옷이 없어 어색). 재킷이 맞는 범위(19°C)까지는 겉옷 필수
NEED_OUTER_BELOW = 18.0  # 체감온도가 이보다 낮으면 겉옷(재킷·코트·패딩·점퍼)이 있어야 한다
WARM_OUTERS = {"재킷", "코트", "패딩", "점퍼"}
BIG_SWING = 10.0  # 일교차가 이 이상이면 겉옷 근거
SWING_LAYER_BONUS = 0.15  # 일교차가 큰데 겉옷이 필수는 아닌 날(체감 18°C 이상), 벗기 쉬운 겉옷(카디건·재킷 등)이 없는 코디 감점
LONG_BY_DEFAULT = {"니트"}  # 소매를 모르면 긴팔로 본다 (니트는 대부분 긴팔. 다른 종류는 넘겨짚지 않음)
HOT_FEELS = 25.0  # 체감온도가 이 이상이면 기온 범위를 조금이라도 벗어난 상의·원피스(긴팔 티·셔츠, 후드 등)가 든 코디도 뺀다
LIGHT_COLORS = {"화이트", "아이보리", "베이지"}  # 비 오는 날 하의·원피스에서 피하는 색
RAIN_LIGHT_PENALTY = 0.2


def front_sub(it: Item) -> str | None:
    """프론트 세부 종류 이름. API는 to_internal 전 이름을 front_subcategory로 넘기고, 없으면 내부 이름에서 되돌린다."""
    if it.get("front_subcategory"):
        return it["front_subcategory"]
    sub = it.get("subcategory")
    return SUB_TO_FRONT[sub][1] if sub in SUB_TO_FRONT else sub


def warm_fit(it: Item, feels: float) -> float | None:
    """옷 하나가 체감온도에 맞는 정도 0~1 (범위 안 1, 벗어난 만큼 줄어 WARM_MARGIN에서 0).
    종류를 모르거나, 소매로 범위가 갈리는 옷(티셔츠·셔츠·블라우스·원피스)인데 소매를 모르면 None (긴팔로 넘겨짚어 깎지 않는다)."""
    r = WARM_RANGE.get(front_sub(it) or "")
    if r is None:
        return None
    if isinstance(r[0], tuple):
        sleeve = "민소매" if it.get("subcategory") == "민소매" else it.get("sleeve")
        if sleeve is None and front_sub(it) in LONG_BY_DEFAULT:
            sleeve = "긴팔"
        if sleeve is None:
            return None
        r = r[0] if sleeve in {"민소매", "반팔"} else r[1]
    lo, hi = r
    gap = max(lo - feels, feels - hi, 0.0)
    return max(0.0, 1 - gap / WARM_MARGIN)


def weather_scores(outfits: list[Outfit], weather: dict | None, strict: bool = False) -> tuple[np.ndarray, list[list[str]], np.ndarray]:
    """코디마다 날씨 점수(0~1), 근거, 후보로 남길지(ok). 날씨가 없으면 점수 0, 근거 없음, 모두 ok (예전과 같음).
    점수 = 종류를 아는 옷들의 warm_fit 평균 (다 모르면 0.5). 추운 날 겉옷이 없으면 −0.4, 비 오는 날 밝은 하의·원피스는 −0.2,
    일교차가 크고 겉옷이 필수가 아닌 날 벗기 쉬운 겉옷이 없으면 −0.15.
    ok: 맞춤 0인 옷이 있거나 추운 날 겉옷이 없으면 False. 더운 날(HOT_FEELS 이상)은 범위를 벗어난 상의·원피스가 있어도 False
    (그래서 맞는 옷이 적으면 추천이 k개보다 적을 수 있다). 남는 코디가 없으면 더운 날 규칙 → 맞춤 0 순서로 풀고,
    추운 날 겉옷 규칙까지 풀어야 하면 거르지 않는다. 소매를 모르는 옷은 넘겨짚지 않는다.
    strict: 규칙을 풀지 않는다 (목업으로 빈 칸을 채울 수 있을 때. 남는 코디가 없어도 그대로)."""
    n = len(outfits)
    if not weather:
        return np.zeros(n), [[] for _ in outfits], np.ones(n, bool)
    feels = weather["feels"]
    swing = weather["max"] - weather["min"]
    out, reasons = np.full(n, 0.5), []
    cold_off, fit_off, hot_off = np.zeros(n, bool), np.zeros(n, bool), np.zeros(n, bool)
    for i, o in enumerate(outfits):
        fits = [f for f in (warm_fit(it, feels) for it in o["items"]) if f is not None]
        s = float(np.mean(fits)) if fits else 0.5
        outers = [it for it in o["items"] if it["category"] == "아우터" and (front_sub(it) in WARM_OUTERS or not it.get("subcategory"))]
        why: list[str] = []
        if feels < NEED_OUTER_BELOW and not outers:
            s -= 0.4
            cold_off[i] = True
        if any(f == 0 for f in fits):
            fit_off[i] = True
        if feels >= HOT_FEELS and any(it["category"] in {"상의", "원피스"} and (warm_fit(it, feels) or 1) < 1 for it in o["items"]):
            hot_off[i] = True
        layers = [it for it in o["items"] if it["category"] == "아우터"]  # 카디건·조끼(덧입기)도 내부에서는 아우터
        if outers and swing >= BIG_SWING and weather["min"] < COLD_NEED_OUTER + 7:
            why.append(f"일교차가 {swing:.0f}°C로 커서 겉옷을 넣었어요.")
        elif swing >= BIG_SWING and feels >= NEED_OUTER_BELOW and weather["min"] < COLD_NEED_OUTER + 7:
            if layers:  # 낮엔 벗고 아침·저녁엔 걸치기
                why.append(f"일교차가 {swing:.0f}°C로 커서 벗기 쉬운 겉옷을 넣었어요.")
            else:
                s -= SWING_LAYER_BONUS
        elif outers and feels < NEED_OUTER_BELOW:
            why.append(f"체감 {feels:.0f}°C라 {'따뜻한 ' if feels < COLD_NEED_OUTER else ''}겉옷을 넣었어요.")
        lower = [color_dist(it) for it in o["items"] if it["category"] in {"하의", "원피스"}]
        if weather.get("rain") or weather.get("snow"):
            if any(d and max(d, key=d.get) in LIGHT_COLORS for d in lower):
                s -= RAIN_LIGHT_PENALTY
            elif lower and all(lower):  # 하의 색을 다 알고 모두 밝은 색이 아닐 때만 근거
                why.append(f"{'눈' if weather.get('snow') else '비'} 소식이 있어 밝은 색 하의는 피했어요.")
        out[i] = min(1.0, max(0.0, s))
        reasons.append(why)
    # 남는 코디가 있는 가장 엄격한 기준을 쓴다: 더운 날 긴팔 → 맞춤 0인 옷 → 추운 날 겉옷 없음 순서로 풀고, 겉옷 규칙은 끝까지 지킨다
    # (예전에는 하나도 안 남으면 전부 풀어서, 겨울 상의가 없는 옷장에 영하 날씨면 겉옷 없는 코디까지 나왔다)
    if strict:
        return out, reasons, ~(cold_off | fit_off | hot_off)
    ok = np.ones(n, bool)
    for off in (cold_off | fit_off | hot_off, cold_off | fit_off, cold_off):
        if not off.all():
            ok = ~off
            break
    return out, reasons, ok


_LIGHTNESS = {n: float(to_lab(np.array([[int(h[i:i + 2], 16) for i in (1, 3, 5)]], np.uint8))[0, 0]) for n, h in FRONT_COLORS.items()}


def lightness(it: Item) -> float | None:
    """옷의 밝기(Lab L, 0~100): 색 분포의 면적 가중 평균 (앱 색 이름 기준). 색을 모르면 None."""
    d = {c: r for c, r in color_dist(it).items() if c in _LIGHTNESS}
    return sum(_LIGHTNESS[c] * r for c, r in d.items()) / sum(d.values()) if d else None


def mockup_contrast(outfits: list[Outfit]) -> np.ndarray:
    """코디마다 목업 옷과 나머지 옷들의 밝기 차이(0~1) 평균. 목업이 없거나 견줄 옷이 없으면 0.
    목업 색은 화이트·블랙뿐이고 둘 다 무채색이라 색 궁합 점수가 같다 → 밝기 대비로 고른다 (위아래 한 톤으로 묻히지 않게)."""
    out = np.zeros(len(outfits))
    for i, o in enumerate(outfits):
        light = [lightness(it) for it in o["items"]]
        vals = [abs(light[j] - float(np.mean(others))) / 100 for j, it in enumerate(o["items"])
                if it.get("mockup") and light[j] is not None
                and (others := [v for k, v in enumerate(light) if k != j and v is not None])]
        out[i] = float(np.mean(vals)) if vals else 0.0
    return out


def style_taste(outfits: list[Outfit], styles: dict[str, dict], weights: dict[str, float]) -> np.ndarray:
    """코디마다 스타일 맞춤 정도(0~1): 옷마다 Σ 비중 × 스타일 점수, 그 평균. 스타일을 모르는 옷(벡터 없음)은 빼고, 다 모르면 0."""
    total = sum(weights.values()) or 1.0
    out = np.zeros(len(outfits))
    for i, o in enumerate(outfits):
        v = [sum(w * styles[it["id"]]["scores"][s] for s, w in weights.items()) / total for it in o["items"] if it["id"] in styles]
        out[i] = np.mean(v) if v else 0.0
    return out


def recommend(
    items: list[Item],
    emb: dict[str, np.ndarray],
    compat_fn: Callable[[list[Outfit]], np.ndarray],
    k: int = 5,
    include_id: str | None = None,
    allow_layering: bool = False,
    seed: int = 0,
    styles: dict[str, dict] | None = None,
    style_weights: dict[str, float] | None = None,
    trend: dict | None = None,
    weather: dict | None = None,
    mockups: list[Item] | None = None,
) -> list[dict]:
    """styles: 옷 id → style_scores 결과, style_weights: {스타일: 비중} (사용자가 고른 스타일이면 {스타일: 1}).
    trend: ml.trend.load_trend() 결과 (API가 넘긴다). None이면 트렌드 없이 (점수 0, 근거 없음).
    weather: ml.weather.weather_from() 형식 (API가 넘긴다). None이면 날씨 없이 (점수 0, 거르지 않음).
    mockups: 기본 목업 옷 (ml.mockups.fill_items()). 주면 사용자 옷만으로 된 코디를 먼저 고르고, 날씨에 맞는 코디가
    k개보다 적을 때만 빈 칸을 목업으로 채운 코디로 나머지를 채운다 (목업이 적게 든 코디 먼저, 목업 1벌당 MOCKUP_PENALTY 감점).
    옷장이 비었으면 목업만으로 된 코디도 낸다."""
    args = {"seed": seed, "styles": styles, "style_weights": style_weights, "trend": trend, "weather": weather, "said": set()}
    own = candidate_outfits(items, include_id=include_id, allow_layering=allow_layering)
    result = _rank(own, compat_fn, k, strict=bool(mockups), **args)
    if mockups and len(result) < k:  # 옷이 부족하면 (날씨에 맞는 코디가 모자라면) 빈 칸을 목업으로
        filled = [o for o in candidate_outfits(items + mockups, include_id=include_id, allow_layering=allow_layering)
                  if any(it.get("mockup") for it in o["items"]) and (not items or not all(it.get("mockup") for it in o["items"]))]
        result += _rank(filled, compat_fn, k - len(result), strict=False, **args)
    return result


def _rank(
    outfits: list[Outfit],
    compat_fn: Callable[[list[Outfit]], np.ndarray],
    k: int,
    strict: bool,
    seed: int,
    styles: dict[str, dict] | None,
    style_weights: dict[str, float] | None,
    trend: dict | None,
    weather: dict | None,
    said: set[str],
) -> list[dict]:
    """후보 코디 점수 → 다양성 → 상위 k개 + 근거. strict면 날씨에 안 맞는 코디를 늘 뺀다 (목업으로 채울 수 있을 때).
    said: 이미 붙인 날씨 근거 (모든 코디에 같으니 처음 한 번만)."""
    if not outfits:
        return []
    if len(outfits) > MAX_CANDIDATES:
        rng = np.random.default_rng(seed)
        outfits = [outfits[i] for i in rng.choice(len(outfits), MAX_CANDIDATES, replace=False)]
    weather_s, weather_why, ok = weather_scores(outfits, weather, strict=strict)
    if not ok.all() and (strict or ok.any()):  # 계절에 안 맞는 코디를 뺀다. 맞는 게 하나도 없으면(옷장에 그 계절 옷이 없음) 그대로 둔다
        keep = np.flatnonzero(ok)
        outfits, weather_s, weather_why = [outfits[i] for i in keep], weather_s[keep], [weather_why[i] for i in keep]
        if not outfits:
            return []
    taste = style_taste(outfits, styles, style_weights) if styles and style_weights else np.zeros(len(outfits))
    color, color_why = color_scores(outfits)
    trend_s, trend_why = trend_scores(outfits, trend)
    parts = {"compat": compat_fn(outfits), "taste": taste, "color": color, "trend": trend_s, "weather": weather_s}
    main_style = max(style_weights, key=style_weights.get) if style_weights else None
    n_mock = np.array([sum(bool(it.get("mockup")) for it in o["items"]) for o in outfits])
    total = sum(WEIGHTS[name] * v for name, v in parts.items())
    if n_mock.any():
        total = total - MOCKUP_PENALTY * n_mock + MOCKUP_CONTRAST * mockup_contrast(outfits)

    result = []
    for i in pick_diverse(total, outfits, k):
        o = outfits[i]
        reasons = list(o["reasons"])
        if parts["compat"][i] >= COMPAT_REASON_MIN:
            reasons.append("함께 입는 조합을 학습한 모델이 높게 평가했어요.")
        reasons += color_why[i]
        reasons += trend_why[i]
        reasons += [r for r in weather_why[i] if r not in said]  # 날씨 근거는 모든 코디에 같으니 처음 한 번만
        said.update(weather_why[i])
        known = [it["id"] for it in o["items"] if styles and it["id"] in styles]
        if main_style and known and all(main_style in styles[x]["tags"] for x in known):
            reasons.append(f"모든 옷이 {main_style} 스타일이에요.")
        result.append({
            "items": [it["id"] for it in o["items"]],
            "template": o["template"],
            "roles": o["roles"],
            "score": round(float(total[i]), 4),
            "score_parts": {name: round(float(v[i]), 4) for name, v in parts.items()},
            "reasons": reasons,
            "mockups": [mockup_info(it) for it in o["items"] if it.get("mockup")],
        })
    return result
