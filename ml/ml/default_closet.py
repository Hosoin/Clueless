"""기본 옷(더미) 세트: 옷이 없거나 한두 벌뿐인 사용자도 추천·옷장 화면이 비지 않게, 앱이 미리 넣어 두는 기본 옷.

사진은 AI로 새로 그린다 (저작권 걱정 없음, 사용자 옷 정리 사진과 같은 모습: 고스트 마네킹 정면 → 옷장 화면용 베이지 배경 + 아바타용 투명 PNG).
분석값(종류·색·소매·스타일·벡터)은 사용자 옷과 같은 분석기로 만들어, 추천 API에 일반 옷처럼 넣으면 된다.

사용: uv run python -m ml.default_closet [--out 폴더] [--only 키 ...]
결과: <폴더>/<키>_display.webp, <키>_avatar.png, manifest.json(옷마다 이름·종류·색·hex·소매·스타일 + meta: 분석 응답과 같은 모양, 벡터 포함), sheet.jpg
비용: 1벌 약 $0.02 (15벌 약 $0.3). Azure 처리량 한도(분당 1~2장)라 429면 기다렸다가 다시.
"""

import argparse
import base64
import json
import os
import time
import urllib.error
import urllib.request
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from ml import tidy
from ml.garment import PROBE, GarmentClassifier
from ml.vocab import FRONT_COLORS, to_front

# (키, 종류, 세부 종류, 색, 소매). 계절이 바뀌어도 코디가 나오게 여름 옷(반팔)과 겨울 옷(코트·패딩)을 같이
ITEMS = [
    ("tee_white", "상의", "티셔츠", "화이트", "반팔"),
    ("tee_black", "상의", "티셔츠", "블랙", "긴팔"),
    ("shirt_navy", "상의", "셔츠", "네이비", "긴팔"),
    ("knit_gray", "상의", "니트", "그레이", "긴팔"),
    ("sweat_beige", "상의", "맨투맨", "베이지", "긴팔"),
    ("slacks_black", "하의", "슬랙스", "블랙", None),
    ("jeans_denim", "하의", "데님", "데님", None),
    ("wide_beige", "하의", "와이드 팬츠", "베이지", None),
    ("skirt_black", "하의", "스커트", "블랙", None),
    ("coat_beige", "아우터", "코트", "베이지", "긴팔"),
    ("padding_black", "아우터", "패딩", "블랙", "긴팔"),
    ("jacket_navy", "아우터", "재킷", "네이비", "긴팔"),
    ("cardigan_gray", "덧입기", "카디건", "그레이", "긴팔"),
    ("dress_black", "원피스", "원피스", "블랙", "반팔"),
    ("knitdress_beige", "원피스", "니트 원피스", "베이지", "긴팔"),
]

PROMPT = """A ghost-mannequin product photo of one plain basic {desc}: straight front view, symmetric, with natural worn volume but no visible mannequin, body, hanger or stand. {pose}
Pure plain white background, no shadow, no floor, no props. Square image, garment centered with empty margin on every side.
Simple everyday basic item: solid color, no logos, no text, no prints, no graphics. Realistic fabric texture and seams.
Do not add: people, skin, hands, mannequins, text, watermarks, accessories, tags or extra garments."""


def generate(prompt: str) -> tuple[bytes, dict]:
    """Azure OpenAI 이미지 생성(입력 사진 없이) → (PNG, usage). 429는 기다렸다가 최대 5번."""
    url = os.environ["AOAI_ENDPOINT"].rstrip("/") + "/openai/v1/images/generations"
    body = json.dumps({"model": os.environ["AOAI_DEPLOYMENT"], "prompt": prompt, "size": tidy.SIZE, "quality": tidy.QUALITY, "n": 1}).encode()
    for attempt in range(5):
        req = urllib.request.Request(url, data=body, method="POST", headers={"api-key": os.environ["AOAI_KEY"], "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                res = json.loads(r.read())
            return base64.b64decode(res["data"][0]["b64_json"]), res.get("usage", {})
        except urllib.error.HTTPError as e:
            if e.code != 429 or attempt == 4:
                raise
            time.sleep(45)
    raise RuntimeError("unreachable")


def display_name(category: str, sub: str, color: str, sleeve: str | None) -> str:
    """앱에 보일 이름: "화이트 반팔 티셔츠", "베이지 코트", "데님 청바지". 소매는 상의·원피스만 (반팔 원피스·긴팔 셔츠처럼 고를 때 차이가 있는 것)."""
    if sub == "데님":
        sub = "청바지"
    return " ".join(w for w in (color, sleeve if category in {"상의", "원피스"} else None, sub) if w)


def build(clf: GarmentClassifier, key: str, category: str, sub: str, color: str, sleeve: str | None, out: Path) -> dict:
    desc = tidy.describe(category, sub, color, sleeve)
    if sub == "셔츠":  # "shirt"만 쓰면 깃 없는 긴팔 티로 그린다
        desc = desc.replace("shirt", "button-up dress shirt with a pointed collar and front buttons")
    png, usage = generate(PROMPT.format(desc=desc, pose=tidy._pose(category, sub)))
    garment, display, white = tidy.postprocess(clf, png, category)
    display.save(out / f"{key}_display.webp", quality=90)
    garment.save(out / f"{key}_avatar.png")
    result, _, emb = clf.analyze(white)
    meta = {**to_front(result), "embedding": [round(float(v), 6) for v in emb], "model_version": PROBE.stem, "model_versions": clf.versions}
    name = display_name(category, sub, color, sleeve)
    styles = (meta.get("style") or {}).get("tags") or []
    return {"key": key, "name": name, "category": category, "subcategory": sub, "color": color, "hex": FRONT_COLORS[color],
            "sleeve": sleeve, "styles": styles, "prompt_desc": desc, "cost_usd": tidy.cost_usd(usage),
            "check": {"category": meta["category"]["name"], "subcategory": (meta.get("subcategory") or {}).get("name"),
                      "color": (meta.get("color_name") or {}).get("name"), "retake": meta["retake"]},
            "display": f"{key}_display.webp", "avatar": f"{key}_avatar.png", "meta": meta}


def sheet(items: list[dict], out: Path, size: int = 240, cols: int = 5) -> None:
    font = ImageFont.truetype("/System/Library/Fonts/AppleSDGothicNeo.ttc", 16) if Path("/System/Library/Fonts/AppleSDGothicNeo.ttc").exists() else None
    canvas = Image.new("RGB", (cols * size, ((len(items) + cols - 1) // cols) * (size + 40)), "white")
    d = ImageDraw.Draw(canvas)
    for k, it in enumerate(items):
        im = Image.open(out / it["display"]).convert("RGB")
        im.thumbnail((size - 6, size - 6))
        x, y = (k % cols) * size, (k // cols) * (size + 40)
        canvas.paste(im, (x + 3, y + 40))
        c = it["check"]
        ok = c["category"] == it["category"] and c["color"] == it["color"]
        d.text((x + 3, y + 2), it["name"], fill="black", font=font)
        d.text((x + 3, y + 20), f"분석: {c['category']}/{c['subcategory']}/{c['color']}" + ("" if ok else " ≠"), fill="black" if ok else "red", font=font)
    canvas.save(out / "sheet.jpg", quality=88)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", type=Path, default=Path("out/default_closet"))
    ap.add_argument("--only", nargs="*", help="이 키만 다시 만든다 (나머지는 manifest.json에서 유지)")
    a = ap.parse_args()
    assert tidy.enabled(), "AOAI_ENDPOINT·AOAI_KEY·AOAI_DEPLOYMENT가 필요합니다 (ml/.env)"
    a.out.mkdir(parents=True, exist_ok=True)
    manifest_path = a.out / "manifest.json"
    done = {it["key"]: it for it in json.loads(manifest_path.read_text())} if manifest_path.exists() else {}
    clf = GarmentClassifier()
    for key, category, sub, color, sleeve in ITEMS:
        if key in done and (not a.only or key not in a.only):
            continue
        it = build(clf, key, category, sub, color, sleeve, a.out)
        done[key] = it
        manifest_path.write_text(json.dumps([done[k] for k, *_ in ITEMS if k in done], ensure_ascii=False, indent=1))
        print(f"{it['name']}: 분석 {it['check']} ${it['cost_usd']:.4f}", flush=True)
    items = [done[k] for k, *_ in ITEMS if k in done]
    sheet(items, a.out)
    print(f"{len(items)}벌, 합계 ${sum(i['cost_usd'] for i in items):.3f} → {a.out}")


if __name__ == "__main__":
    main()
