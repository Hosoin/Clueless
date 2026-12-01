"""날씨: 기상청 단기예보(공공데이터포털 "기상청_단기예보 조회서비스")로 사용자 위치의 앞으로 12시간 날씨를 요약한다.

받는 값(getVilageFcst, 1시간 간격): TMP 기온, POP 강수확률, PTY 강수형태(0 없음 1 비 2 비/눈 3 눈 4 소나기), WSD 풍속, SKY 하늘, REH 습도
요약: 지금 기온, 12시간 최저·최고, 체감온도 평균(바람이 차면 기상청 겨울 체감온도 식), 강수확률 최대, 비·눈 여부
위치: 위도·경도 → 기상청 격자(nx, ny, 5km). 같은 격자·같은 발표 시각은 캐시해서 다시 부르지 않는다 (발표는 하루 8번)
쓰기: recommend.py가 체감온도로 옷마다 맞는 기온 범위를 보고, 계절에 안 맞는 코디는 빼고 점수에 더한다

키: data.go.kr에서 "기상청_단기예보 조회서비스" 활용 신청 → 일반 인증키를 ml/.env의 KMA_SERVICE_KEY에 (Decoding·Encoding 둘 다 됨)
사용(ml/에서): uv run python -m ml.weather 37.5665 126.9780    (위도 경도, 키 필요)
"""

import json
import logging
import math
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from ml.settings import load_env

URL = "https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst"
KST = ZoneInfo("Asia/Seoul")  # 서버(VM)가 UTC여도 발표 시각은 한국 시간
BASE_HOURS = [2, 5, 8, 11, 14, 17, 20, 23]  # 단기예보 발표 시각. 발표 후 약 10분 뒤부터 받을 수 있다
READY_MIN = 15
HOURS = 12  # 앞으로 몇 시간을 볼지 (shortcut: 밤에 열어도 지금부터 12시간. 내일 아침 기준이 필요하면 바꾼다)
TIMEOUT = 3  # 초. 날씨 때문에 추천이 늦어지지 않게, 실패하면 날씨 없이 추천
CACHE_MAX = 500
RAIN_POP = 60  # 강수확률이 이 이상이면 비 소식으로 본다
log = logging.getLogger("ml.weather")


def latlon_to_grid(lat: float, lon: float) -> tuple[int, int]:
    """위도·경도 → 기상청 격자 (nx, ny). 기상청 Lambert 정각원추 변환 (활용가이드의 변환 식)."""
    re = 6371.00877 / 5.0  # 지구 반경 ÷ 격자 간격 5km
    slat1, slat2, olon, olat = map(math.radians, (30.0, 60.0, 126.0, 38.0))  # 표준위도 1·2, 기준점 경도·위도
    xo, yo = 43, 136  # 기준점 격자
    sn = math.log(math.cos(slat1) / math.cos(slat2)) / math.log(math.tan(math.pi / 4 + slat2 / 2) / math.tan(math.pi / 4 + slat1 / 2))
    sf = math.tan(math.pi / 4 + slat1 / 2) ** sn * math.cos(slat1) / sn
    ro = re * sf / math.tan(math.pi / 4 + olat / 2) ** sn
    ra = re * sf / math.tan(math.pi / 4 + math.radians(lat) / 2) ** sn
    theta = math.radians(lon) - olon
    theta = (theta + math.pi) % (2 * math.pi) - math.pi
    theta *= sn
    return math.floor(ra * math.sin(theta) + xo + 0.5), math.floor(ro - ra * math.cos(theta) + yo + 0.5)


def base_time(now: datetime) -> tuple[str, str]:
    """지금 받을 수 있는 가장 최근 발표 (base_date, base_time). 02:15 전이면 전날 23시 발표."""
    now = now.astimezone(KST)
    for h in reversed(BASE_HOURS):
        b = now.replace(hour=h, minute=0, second=0, microsecond=0)
        if now >= b + timedelta(minutes=READY_MIN):
            return b.strftime("%Y%m%d"), b.strftime("%H00")
    b = (now - timedelta(days=1)).replace(hour=23, minute=0, second=0, microsecond=0)
    return b.strftime("%Y%m%d"), "2300"


def feels_like(temp: float, wind_ms: float) -> float:
    """체감온도. 기온 10°C 이하·바람 1.3m/s 이상이면 기상청 겨울 체감온도 식, 아니면 기온 그대로
    (shortcut: 여름 습도 체감온도는 아직 안 씀. 더울수록 반팔이라 추천 결과는 거의 같다)."""
    v = wind_ms * 3.6
    if temp > 10 or v < 4.8:
        return temp
    return 13.12 + 0.6215 * temp - 11.37 * v ** 0.16 + 0.3965 * v ** 0.16 * temp


def _get(params: dict) -> dict:
    """기상청 호출. 오류 문구에 URL(인증키 포함)을 넣지 않는다."""
    req = urllib.request.Request(URL + "?" + urllib.parse.urlencode(params))
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            text = r.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")[:200]
        raise RuntimeError(f"기상청 요청 실패 {e.code}: {body}") from None
    try:
        return json.loads(text)
    except json.JSONDecodeError:  # 키 오류 등은 JSON을 달라고 해도 XML로 온다
        raise RuntimeError(f"기상청 응답이 JSON이 아님: {text[:200]}") from None


def fetch(nx: int, ny: int, key: str, now: datetime, get: Callable[[dict], dict] = _get) -> list[dict]:
    """격자 하나의 단기예보 항목들 [{category, fcstDate, fcstTime, fcstValue}, ...]."""
    bd, bt = base_time(now)
    key = urllib.parse.unquote(key)  # Encoding 키(%2B 등)를 넣어도 되게: 한 번 풀고 요청할 때 다시 인코딩
    res = get({"serviceKey": key, "pageNo": 1, "numOfRows": 400, "dataType": "JSON", "base_date": bd, "base_time": bt, "nx": nx, "ny": ny})
    head = res.get("response", {}).get("header", {})
    if head.get("resultCode") != "00":
        raise RuntimeError(f"기상청 오류 {head.get('resultCode')}: {head.get('resultMsg')}")
    return res["response"]["body"]["items"]["item"]


def summarize(items: list[dict], now: datetime, hours: int = HOURS) -> dict | None:
    """예보 항목 → 앞으로 hours시간 요약. 해당 시간 값이 없으면 None."""
    now = now.astimezone(KST)
    start = now.replace(minute=0, second=0, microsecond=0).strftime("%Y%m%d%H00")
    end = (now + timedelta(hours=hours)).strftime("%Y%m%d%H00")
    by_hour: dict[str, dict[str, str]] = {}
    for it in items:
        t = it["fcstDate"] + it["fcstTime"]
        if start <= t < end:
            by_hour.setdefault(t, {})[it["category"]] = it["fcstValue"]
    rows = [by_hour[t] for t in sorted(by_hour) if "TMP" in by_hour[t]]
    if not rows:
        return None
    num = lambda r, k: float(r.get(k, 0) or 0)  # noqa: E731
    temps = [num(r, "TMP") for r in rows]
    pty = {int(num(r, "PTY")) for r in rows}
    return weather_from(temp=temps[0], tmin=min(temps), tmax=max(temps),
                        feels=sum(feels_like(num(r, "TMP"), num(r, "WSD")) for r in rows) / len(rows),
                        pop=int(max(num(r, "POP") for r in rows)), wind=max(num(r, "WSD") for r in rows),
                        rain=bool(pty & {1, 2, 4}), snow=bool(pty & {2, 3}), sky=int(num(rows[0], "SKY")) or None, source="kma")


def weather_from(temp: float, tmin: float | None = None, tmax: float | None = None, feels: float | None = None, pop: int = 0,
                 wind: float = 0.0, rain: bool = False, snow: bool = False, sky: int | None = None, source: str = "request") -> dict:
    """추천이 쓰는 날씨 형식 하나로. 요청에 날씨를 직접 줄 때도 이걸 거친다 (체감온도는 기온·바람으로 계산)."""
    tmin = temp if tmin is None else tmin
    tmax = temp if tmax is None else tmax
    return {"temp": round(temp, 1), "min": round(tmin, 1), "max": round(tmax, 1),
            "feels": round(feels_like(temp, wind) if feels is None else feels, 1), "pop": pop, "wind": round(wind, 1),
            "rain": rain or pop >= RAIN_POP, "snow": snow, "sky": sky, "source": source}


def weather_from_backend(hours: list[dict], daily: list[dict]) -> dict | None:
    """백엔드 GET /api/weather 응답(forecasts·dailyTemperatures) → 추천이 쓰는 날씨. 기온이 하나도 없으면 None.
    shortcut: 백엔드는 지금 시각 1시간치만 주므로 강수확률·비·바람은 그 시간 기준, 최저·최고는 오늘 TMN·TMX(없으면 받은 시간들).
    앞으로 12시간을 보려면 백엔드가 forecasts를 더 주거나 location을 쓴다."""
    rows = [h for h in hours if h.get("temperature") is not None]
    if not rows:
        return None
    temps = [float(h["temperature"]) for h in rows]
    day = next((d for d in daily if d.get("minTemperature") is not None or d.get("maxTemperature") is not None), {})
    lo, hi = day.get("minTemperature"), day.get("maxTemperature")
    pty = {int(h["precipitationType"]) for h in rows if h.get("precipitationType") is not None}
    wind = lambda h: float(h.get("windSpeed") or 0)  # noqa: E731
    return weather_from(temp=temps[0], tmin=min(temps) if lo is None else float(lo), tmax=max(temps) if hi is None else float(hi),
                        feels=sum(feels_like(float(h["temperature"]), wind(h)) for h in rows) / len(rows),
                        pop=max(int(h.get("precipitationProbability") or 0) for h in rows), wind=max(wind(h) for h in rows),
                        rain=bool(pty & {1, 2, 4, 5, 6}), snow=bool(pty & {2, 3, 6, 7}), sky=rows[0].get("sky"), source="backend")


_cache: dict[tuple, list[dict]] = {}


def get_weather(lat: float, lon: float, now: datetime | None = None, get: Callable[[dict], dict] = _get) -> dict | None:
    """위치의 날씨 요약. 키가 없거나 기상청이 실패하면 None (추천은 날씨 없이). 같은 격자·발표는 캐시."""
    load_env("KMA_")
    key = os.environ.get("KMA_SERVICE_KEY", "")
    if not key:
        return None
    now = now or datetime.now(KST)
    nx, ny = latlon_to_grid(lat, lon)
    ck = (nx, ny, *base_time(now))
    try:
        if ck not in _cache:
            if len(_cache) >= CACHE_MAX:
                _cache.clear()
            _cache[ck] = fetch(nx, ny, key, now, get)
        w = summarize(_cache[ck], now)
    except Exception as e:  # 날씨는 덤: 실패해도 추천은 돌아간다
        log.warning("날씨를 못 받음 (%s, %s): %s", nx, ny, e)
        return None
    return w and {**w, "grid": [nx, ny]}


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit("사용: uv run python -m ml.weather 위도 경도   (예: 37.5665 126.9780)")
    lat, lon = float(sys.argv[1]), float(sys.argv[2])
    load_env("KMA_")
    if not os.environ.get("KMA_SERVICE_KEY"):
        sys.exit("KMA_SERVICE_KEY가 비어 있습니다 (ml/.env에 넣는다)")
    now = datetime.now(KST)
    nx, ny = latlon_to_grid(lat, lon)
    w = summarize(fetch(nx, ny, os.environ["KMA_SERVICE_KEY"], now), now)  # 오류를 그대로 보여 주려고 get_weather 대신
    print(f"[{now:%Y-%m-%d %H:%M}] 격자 ({nx}, {ny}) 발표 {' '.join(base_time(now))}")
    print(json.dumps(w, ensure_ascii=False))


if __name__ == "__main__":
    main()
