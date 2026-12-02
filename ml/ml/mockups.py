"""기본 목업 옷: 옷장이 비었거나 부족한 사용자의 코디 빈 칸을 채운다 (추천 요청 fill_mockups).

이미지: Blob closet-images/mockups/v1/{폴더}/{이름}_{white|black}.webp (도식화, 정면, 1024 정사각 webp, 배경 투명).
같은 폴더의 manifest.json이 catalog()와 같은 목록이다. 이미지를 바꾸면 v2 폴더로 올리고 VERSION을 바꾼다.

- 벡터(임베딩)는 쓰지 않는다: 선 그림이라 궁합·스타일 모델이 실제 옷 사진만큼 읽지 못한다.
  궁합은 사용자 옷끼리만 재고, 스타일은 세부 종류마다 정한 태그(STYLES 열)로 낸다.
- 덧입기(뷔스티에·조끼·카디건)는 채우지 않는다: 내부에서 아우터로 다뤄 뷔스티에가 겉옷 자리에 들어가므로.
- 남성 사용자(sex=MALE)에겐 여성 옷(FEMALE_ONLY)을 채우지 않는다. 사용자가 직접 등록한 옷은 성별과 상관없이 그대로 쓴다.
"""

from ml.vocab import to_internal

VERSION = "v1"
PREFIX = f"mockups/{VERSION}"
ID_PREFIX = "mock:"
COLORS = {"white": ("화이트", "#FFFDF7"), "black": ("블랙", "#222222")}
FILL_CATEGORIES = {"상의", "하의", "아우터", "원피스"}
FEMALE_ONLY = {"블라우스", "뷔스티에", "스커트", "레깅스", "원피스", "셔츠 원피스", "니트 원피스"}  # 남성 사용자에겐 채우지 않는 세부 종류

# (폴더, 파일 이름, 종류, 세부 종류, 소매, 스타일 태그). shortcut: 스타일 태그는 감으로 정한 초안, 팀 의견으로 고친다
CATALOG = [
    ("top", "tshirt", "상의", "티셔츠", "반팔", ["캐주얼", "미니멀", "스트리트"]),
    ("top", "shirt", "상의", "셔츠", "긴팔", ["클래식", "미니멀"]),
    ("top", "blouse", "상의", "블라우스", "긴팔", ["페미닌", "클래식"]),
    ("top", "knit", "상의", "니트", "긴팔", ["미니멀", "클래식", "페미닌"]),
    ("top", "sweatshirt", "상의", "맨투맨", "긴팔", ["캐주얼", "스트리트", "스포티"]),
    ("top", "hoodie", "상의", "후드", "긴팔", ["스트리트", "스포티", "캐주얼"]),
    ("layer", "bustier", "덧입기", "뷔스티에", "민소매", ["페미닌"]),
    ("layer", "vest", "덧입기", "조끼", "민소매", ["클래식", "캐주얼"]),
    ("layer", "cardigan", "덧입기", "카디건", "긴팔", ["미니멀", "페미닌", "캐주얼"]),
    ("bottom", "denim", "하의", "데님", None, ["캐주얼", "스트리트"]),
    ("bottom", "slacks", "하의", "슬랙스", None, ["미니멀", "클래식"]),
    ("bottom", "wide_pants", "하의", "와이드 팬츠", None, ["미니멀", "스트리트"]),
    ("bottom", "skirt", "하의", "스커트", None, ["페미닌", "클래식"]),
    ("bottom", "cargo", "하의", "카고 팬츠", None, ["스트리트"]),
    ("bottom", "training", "하의", "트레이닝 팬츠", None, ["스포티", "스트리트"]),
    ("bottom", "leggings", "하의", "레깅스", None, ["스포티"]),
    ("bottom", "shorts", "하의", "반바지", None, ["캐주얼", "스포티"]),
    ("outer", "jacket", "아우터", "재킷", "긴팔", ["클래식", "미니멀"]),
    ("outer", "coat", "아우터", "코트", "긴팔", ["미니멀", "클래식"]),
    ("outer", "padding", "아우터", "패딩", "긴팔", ["캐주얼", "스트리트", "스포티"]),
    ("outer", "jumper", "아우터", "점퍼", "긴팔", ["스트리트", "캐주얼", "스포티"]),
    ("dress", "dress", "원피스", "원피스", "반팔", ["페미닌"]),
    ("dress", "shirt_dress", "원피스", "셔츠 원피스", "긴팔", ["클래식", "페미닌", "미니멀"]),
    ("dress", "knit_dress", "원피스", "니트 원피스", "긴팔", ["미니멀", "페미닌"]),
]


def catalog() -> list[dict]:
    """목업 48벌 (24종 × 2색), 앱 이름 그대로. Blob의 manifest.json items와 같다."""
    out = []
    for folder, name, cat, sub, sleeve, styles in CATALOG:
        for color_key, (color, hex_) in COLORS.items():
            it = {"id": f"{ID_PREFIX}{folder}/{name}_{color_key}", "key": f"{PREFIX}/{folder}/{name}_{color_key}.webp",
                  "category": cat, "subcategory": sub, "color": color, "hex": hex_, "styles": styles}
            if sleeve:
                it["sleeve"] = sleeve
            out.append(it)
    return sorted(out, key=lambda x: x["key"])


def is_mockup(item_id: str) -> bool:
    return item_id.startswith(ID_PREFIX)


def fill_items(sex: str | None = None) -> list[dict]:
    """추천 후보에 넣을 목업 (내부 이름, mockup=True). 색은 한 가지가 면적 전부. sex가 MALE이면 FEMALE_ONLY는 뺀다 (모르면 전부)."""
    out = []
    for m in catalog():
        if m["category"] not in FILL_CATEGORIES or (sex == "MALE" and m["subcategory"] in FEMALE_ONLY):
            continue
        it = to_internal({"id": m["id"], "category": m["category"], "subcategory": m["subcategory"], "color": m["color"],
                          "colors": [{"name": m["color"], "ratio": 1.0}], "tags": []})
        if "sleeve" in m:
            it["sleeve"] = m["sleeve"]
        out.append({**it, "front_subcategory": m["subcategory"], "mockup": True, "key": m["key"], "hex": m["hex"],
                    "front_category": m["category"], "styles": m["styles"]})
    return out


def info(it: dict) -> dict:
    """응답에 붙일 목업 정보 (백엔드가 Blob 경로로 사진 링크를 만든다)."""
    return {"id": it["id"], "key": it["key"], "category": it["front_category"], "subcategory": it["front_subcategory"],
            "color": it["color"], "hex": it["hex"]}
