"""트렌드 점수: 네이버 API HUB(네이버 클라우드)의 데이터랩(검색어트렌드·쇼핑인사이트)에서 "요즘 관심이 늘고 있는 색·옷 종류"를 하루 한 번 모아 둔다.

모으기(하루 1번, 추천 요청 때는 부르지 않는다. 데이터랩은 하루 호출 수 제한이 있다):
  색       : 검색어트렌드 "블랙 코디"·"검정 코디" 같은 묶음 (프론트 18색, ml/vocab.py FRONT_COLORS)
  옷 종류  : 쇼핑인사이트 패션의류(50000000) 안 키워드 클릭 추이 (프론트 세부 종류 FRONT_SUBS → 내부 이름으로 묶음)
  호출 수  : 요청 한 번에 5묶음까지라 색 4번 + 옷 종류 5번 = 하루 9번
점수: 최근 28일 평균 ÷ 그 전 56일 평균 = 증가율 g → g^3 / (1 + g^3) (0~1, 0.5 = 변화 없음, g 1.25 → 0.66, g 0.8 → 0.34)
  데이터랩 값은 요청마다 최댓값을 100으로 맞춘 상대값이라 요청끼리 크기를 비교할 수 없다. 같은 키워드 안의 증가율은 그 영향을 받지 않는다.
쓰기: recommend.py가 TREND_FILE을 읽어 코디 속 옷들의 색·종류 점수 평균을 trend 점수로 쓴다. 파일이 없거나 오래되면 0 (예전과 같음)

키: 네이버 클라우드 콘솔 NAVER API HUB > Application > API 관리 > 인증 정보의 Client ID·Client Secret (developers.naver.com 키와 다르다)
사용(ml/에서): uv run python -m ml.trend          (ml/.env 또는 환경변수의 NAVER_CLIENT_ID·NAVER_CLIENT_SECRET 필요)
              uv run python -m ml.trend --fake   (키 없이 가짜 값으로 파일 형식·추천 연결만 확인)
결과: TREND_FILE (기본 data/processed/trend.json). Git에 올리지 않는다.
"""

import json
import math
import os
import sys
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path

from ml.settings import TREND_FILE
from ml.vocab import FRONT_COLORS, FRONT_SUBS, SUB_TO_INTERNAL

API = "https://naverapihub.apigw.ntruss.com"  # 문서: api.ncloud-docs.com/docs/naver-api-hub-search-trend, -shopping-insight-keywords
SEARCH_PATH = "/search-trend/v1/search"  # 묶음 5개까지, 묶음당 검색어 5개까지(가이드 FAQ 기준으로 보수적으로)
SHOP_KEYWORDS_PATH = "/shopping/v1/category/keywords"  # 묶음 5개까지, 묶음당 검색어 1개만
FASHION_CATEGORY = "50000000"  # 네이버쇼핑 패션의류
RECENT_DAYS, BASE_DAYS = 28, 56
MAX_AGE_DAYS = 14  # 이보다 오래된 트렌드 파일은 쓰지 않는다 (모으기가 멈춘 경우)
SHARPNESS = 3  # 증가율을 점수로 바꿀 때 기울기

# 검색어: 색마다 영문·우리말 표기를 함께 (한 묶음 안 키워드 검색량의 합)
COLOR_KEYWORDS = {
    "화이트": ["화이트 코디", "흰색 코디"], "아이보리": ["아이보리 코디"], "베이지": ["베이지 코디"], "카멜": ["카멜 코디"],
    "브라운": ["브라운 코디", "갈색 코디"], "블랙": ["블랙 코디", "검정 코디"], "차콜": ["차콜 코디"], "그레이": ["그레이 코디", "회색 코디"],
    "네이비": ["네이비 코디", "남색 코디"], "데님": ["데님 코디", "청청 코디"], "스카이": ["스카이블루 코디", "하늘색 코디"],
    "카키": ["카키 코디"], "그린": ["그린 코디", "초록색 코디"], "버건디": ["버건디 코디", "와인색 코디"], "레드": ["레드 코디", "빨간색 코디"],
    "핑크": ["핑크 코디", "분홍색 코디"], "옐로": ["옐로우 코디", "노란색 코디"], "퍼플": ["퍼플 코디", "보라색 코디"],
}
# 쇼핑 키워드: 프론트 세부 종류마다 사람들이 실제로 쓰는 표기 하나 (쇼핑인사이트는 묶음당 검색어 1개)
SUB_KEYWORDS = {
    "티셔츠": ["티셔츠"], "셔츠": ["셔츠"], "블라우스": ["블라우스"], "니트": ["니트"], "맨투맨": ["맨투맨"], "후드": ["후드티"],
    "뷔스티에": ["뷔스티에"], "조끼": ["조끼"], "카디건": ["가디건"],
    "데님": ["청바지"], "슬랙스": ["슬랙스"], "와이드 팬츠": ["와이드팬츠"], "스커트": ["스커트"],
    "카고 팬츠": ["카고팬츠"], "트레이닝 팬츠": ["트레이닝팬츠"], "레깅스": ["레깅스"], "반바지": ["반바지"],
    "재킷": ["자켓"], "코트": ["코트"], "패딩": ["패딩"], "점퍼": ["점퍼"],
    "원피스": ["원피스"], "셔츠 원피스": ["셔츠원피스"], "니트 원피스": ["니트원피스"],
}
assert set(COLOR_KEYWORDS) == set(FRONT_COLORS), "프론트 색이 바뀌면 COLOR_KEYWORDS도 고친다"
assert set(SUB_KEYWORDS) == {s for subs in FRONT_SUBS.values() for s in subs}, "프론트 세부 종류가 바뀌면 SUB_KEYWORDS도 고친다"
assert all(len(v) <= 5 for v in COLOR_KEYWORDS.values()) and all(len(v) == 1 for v in SUB_KEYWORDS.values())


def growth_score(series: list[float]) -> float | None:
    """하루 단위 값(오래된 → 최근) → 0~1 점수. 기준 기간 값이 없으면(검색이 거의 없는 단어) None."""
    recent, base = series[-RECENT_DAYS:], series[-(RECENT_DAYS + BASE_DAYS):-RECENT_DAYS]
    if len(recent) < RECENT_DAYS or len(base) < BASE_DAYS or sum(base) == 0:
        return None
    g = (sum(recent) / len(recent)) / (sum(base) / len(base))
    return round(g ** SHARPNESS / (1 + g ** SHARPNESS), 4) if g > 0 else 0.0


def _post(path: str, body: dict, client_id: str, secret: str) -> dict:
    req = urllib.request.Request(f"{API}{path}", data=json.dumps(body).encode(), method="POST", headers={
        "X-NCP-APIGW-API-KEY-ID": client_id, "X-NCP-APIGW-API-KEY": secret, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:  # 네이버 오류 본문(errorCode·errorMessage)을 같이 보여 준다. 키 값은 들어 있지 않다. 401 = 키가 틀렸거나 앱에 API 권한이 없음, 429 = 호출 한도
        raise RuntimeError(f"API HUB {path} 실패 {e.code}: {e.read().decode(errors='replace')[:300]}") from None


def _daily(result: dict, start: date, end: date) -> list[float]:
    """응답의 data(값이 없는 날은 빠져 있다) → 날짜마다 값 (없는 날 0)."""
    got = {d["period"]: d["ratio"] for d in result["data"]}
    return [got.get((start + timedelta(i)).isoformat(), 0.0) for i in range((end - start).days + 1)]


def _chunks(d: dict, n: int = 5) -> list[dict]:
    keys = list(d)
    return [{k: d[k] for k in keys[i:i + n]} for i in range(0, len(keys), n)]


def fetch(client_id: str, secret: str, today: date | None = None, post=_post) -> dict:
    """데이터랩에서 색·옷 종류 점수를 모은다. post는 시험용으로 바꿔 끼울 수 있다."""
    end = (today or date.today()) - timedelta(1)  # 오늘 값은 아직 다 안 모였다
    start = end - timedelta(RECENT_DAYS + BASE_DAYS - 1)
    period = {"startDate": start.isoformat(), "endDate": end.isoformat(), "timeUnit": "date"}

    colors = {}
    for part in _chunks(COLOR_KEYWORDS):
        res = post(SEARCH_PATH, {**period, "keywordGroups": [{"groupName": k, "keywords": v} for k, v in part.items()]}, client_id, secret)
        for r in res["results"]:
            colors[r["title"]] = growth_score(_daily(r, start, end))

    front_subs = {}
    for part in _chunks(SUB_KEYWORDS):
        res = post(SHOP_KEYWORDS_PATH, {**period, "category": FASHION_CATEGORY,
                                                    "keyword": [{"name": k, "param": v} for k, v in part.items()]}, client_id, secret)
        for r in res["results"]:
            front_subs[r["title"]] = growth_score(_daily(r, start, end))
    # 추천은 내부 세부 종류 이름을 쓴다 (vocab.to_internal). 여러 프론트 이름이 한 내부 이름이면 평균
    subs: dict[str, list[float]] = {}
    for f, s in front_subs.items():
        if s is not None:
            subs.setdefault(SUB_TO_INTERNAL[f], []).append(s)
    return {
        "updated": (today or date.today()).isoformat(), "period": [start.isoformat(), end.isoformat()],
        "method": f"최근 {RECENT_DAYS}일 ÷ 그 전 {BASE_DAYS}일 증가율 g → g^{SHARPNESS}/(1+g^{SHARPNESS})",
        "color": {k: v for k, v in colors.items() if v is not None},
        "subcategory": {k: round(sum(v) / len(v), 4) for k, v in subs.items()},
        "front_subcategory": {k: v for k, v in front_subs.items() if v is not None},  # 확인용
    }


def fake_trend(today: date | None = None) -> dict:
    """키 없이 연결을 확인하는 가짜 값: 겨울 느낌(브라운·카멜·코트·니트↑, 반바지·옐로↓)."""
    up = {"브라운": 0.75, "카멜": 0.7, "버건디": 0.68, "옐로": 0.3, "스카이": 0.35}
    sub_up = {"코트": 0.78, "니트": 0.7, "패딩": 0.72, "반바지": 0.2, "민소매": 0.25}
    return {"updated": (today or date.today()).isoformat(), "period": [], "method": "fake",
            "color": {c: up.get(c, 0.5) for c in COLOR_KEYWORDS},
            "subcategory": {s: sub_up.get(s, 0.5) for s in set(SUB_TO_INTERNAL.values())}, "front_subcategory": {}}


_cache: dict = {"mtime": None, "data": None}


def load_trend(path: Path = TREND_FILE, today: date | None = None) -> dict | None:
    """트렌드 파일(없거나 MAX_AGE_DAYS보다 오래되면 None). 파일이 바뀌면 서버를 다시 켜지 않아도 새로 읽는다."""
    try:
        mtime = path.stat().st_mtime
    except FileNotFoundError:
        return None
    if _cache["mtime"] != (path, mtime):
        _cache.update(mtime=(path, mtime), data=json.loads(path.read_text()))
    data = _cache["data"]
    if (today or date.today()) - date.fromisoformat(data["updated"]) > timedelta(MAX_AGE_DAYS):
        return None
    return data


def _load_env(path: Path) -> None:
    """ml/.env의 NAVER_ 값만 환경변수로 (이미 있으면 그대로). 값은 출력하지 않는다."""
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        k, sep, v = line.strip().partition("=")
        if sep and k.startswith("NAVER_") and k not in os.environ:
            os.environ[k] = v.strip().strip('"').strip("'")


def main() -> None:
    if "--fake" in sys.argv:
        data = fake_trend()
    else:
        _load_env(Path(".env"))
        cid, secret = os.environ.get("NAVER_CLIENT_ID", ""), os.environ.get("NAVER_CLIENT_SECRET", "")
        if not cid or not secret:
            sys.exit("NAVER_CLIENT_ID·NAVER_CLIENT_SECRET이 비어 있습니다 (ml/.env에 넣거나 --fake로 시험)")
        data = fetch(cid, secret)
    TREND_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = TREND_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1))
    tmp.replace(TREND_FILE)  # 다 쓴 뒤 바꿔 끼운다 (추천 중에 반쯤 쓴 파일을 읽지 않게)
    top = lambda d: ", ".join(f"{k} {v:.2f}" for k, v in sorted(d.items(), key=lambda x: -x[1])[:5])  # noqa: E731
    print(f"[{datetime.now():%Y-%m-%d %H:%M}] 저장 {TREND_FILE} | 색 {len(data['color'])}개, 종류 {len(data['subcategory'])}개")
    print(f"  색 오름: {top(data['color'])}")
    print(f"  종류 오름: {top(data['subcategory'])}")


if __name__ == "__main__":
    main()
