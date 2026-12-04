"""가상 피팅: 배치 그림, 프롬프트, 같은 조합 키, 색 검사, 생성 요청 형식(가짜 응답). 실제 Azure·마네킹 파일은 쓰지 않는다.
실행: uv run python -m tests.test_fitting"""

import base64
import http.client
import io
import json
import os
import urllib.error
import urllib.request

for k in ("AOAI_ENDPOINT", "AOAI_KEY", "AOAI_DEPLOYMENT"):
    os.environ[k] = ""  # 테스트는 Azure를 부르지 않게

import numpy as np  # noqa: E402 (환경변수를 먼저 비운 뒤 불러온다)
from PIL import Image, ImageDraw  # noqa: E402 (환경변수를 먼저 비운 뒤 불러온다)

from ml import fitting as F  # noqa: E402 (환경변수를 먼저 비운 뒤 불러온다)
from ml import tidy  # noqa: E402 (환경변수를 먼저 비운 뒤 불러온다)

W, H = 448, 600  # 그림 마네킹 (실제 마네킹과 같은 비율)


def mannequin() -> Image.Image:
    im = Image.new("RGB", (W, H), "white")
    d = ImageDraw.Draw(im)
    skin = (226, 196, 160)
    d.ellipse((199, 21, 249, 90), fill=skin)  # 머리
    d.rectangle((212, 86, 236, 112), fill=skin)  # 목
    d.polygon([(174, 110), (274, 110), (262, 240), (272, 320), (176, 320), (186, 240)], fill=skin)  # 몸통 (허리가 가늘다)
    d.rectangle((150, 120, 172, 350), fill=skin)  # 왼팔
    d.rectangle((276, 120, 298, 350), fill=skin)  # 오른팔
    d.rectangle((180, 320, 220, 580), fill=skin)  # 왼다리
    d.rectangle((228, 320, 268, 580), fill=skin)  # 오른다리
    return im


def garment(w, h, color, legs=False, sleeves=False) -> Image.Image:
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if sleeves:  # 몸판 + 몸판과 떨어진 소매 (어깨에서 이어짐)
        d.rectangle((w // 5, 0, w - w // 5, h - 1), fill=(*color, 255))
        d.rectangle((0, 0, w - 1, h // 8), fill=(*color, 255))
        d.rectangle((0, 0, w // 5 - 6, h * 7 // 8), fill=(*color, 255))
        d.rectangle((w - w // 5 + 6, 0, w - 1, h * 7 // 8), fill=(*color, 255))
    elif legs:
        d.rectangle((0, 0, w - 1, h // 6), fill=(*color, 255))
        d.rectangle((0, 0, w // 2 - 4, h - 1), fill=(*color, 255))
        d.rectangle((w // 2 + 4, 0, w - 1, h - 1), fill=(*color, 255))
    else:
        d.rectangle((0, 0, w - 1, h - 1), fill=(*color, 255))
    return im


NAVY, KHAKI, GREY = (40, 50, 90), (110, 112, 90), (60, 62, 66)
pants = F.Garment("p", "하의", garment(200, 500, KHAKI, legs=True), subcategory="슬랙스", color="카키")
tee = F.Garment("t", "상의", garment(300, 330, NAVY), subcategory="티셔츠", color="네이비", sleeve="긴팔")
jacket = F.Garment("j", "아우터", garment(300, 300, GREY, sleeves=True), subcategory="재킷", color="차콜", sleeve="긴팔")

# 대표색: 한 색이면 그 색, 무늬가 있으면 색 검사 안 함
assert jacket.hex == "#3C3E42" and jacket.solid and tee.solid
assert not F.Garment("s", "상의", garment(100, 100, NAVY), print_name="스트라이프").solid

# 기준점: 마네킹 그림에서 잰다 (어깨 바로 위 목선, 가장 가는 허리 조금 아래, 발목, 팔·다리 자리)
man = mannequin()
A = F.measure(man)
assert abs(A.cx - 224) <= 1 and 100 <= A.neck_y <= 110 and 240 <= A.waist_y <= 265 and abs(A.hem_y - 559) <= 2, A
assert abs(A.spots["arm"][1] * 559 - 63) <= 3 and abs(A.spots["shin"][1] * 559 - 24) <= 3, A.spots
try:
    F.measure(Image.new("RGB", (100, 100), "white"))
    raise AssertionError("빈 그림인데 기준점을 잼")
except ValueError:
    pass

# 마네킹 파일: 남녀, 없으면 알기 쉬운 오류 (Git에 없음)
from pathlib import Path  # noqa: E402

real_dir, F.WEIGHTS_DIR = F.WEIGHTS_DIR, Path("/nonexistent")
for g in ("female", "male"):
    try:
        F.load_mannequin(g)
        raise AssertionError("마네킹이 없는데 열림")
    except FileNotFoundError as e:
        assert F.MANNEQUINS[g] in str(e)
F.WEIGHTS_DIR = real_dir

# 배치 그림: 하의는 허리에서 시작해 발목까지, 위 옷은 목에서, 겉옷은 안 옷보다 넓고 마지막에 그린다
lay = np.asarray(F.layout([jacket, pants, tee], man))
khaki_rows = np.flatnonzero((np.abs(lay.astype(int) - KHAKI).sum(2) < 10).any(1))
alone = np.flatnonzero((np.abs(np.asarray(F.layout([pants], man)).astype(int) - KHAKI).sum(2) < 10).any(1))  # 위 옷에 안 가린 하의
assert abs(khaki_rows[-1] - A.hem_y) <= 3 and abs(alone[0] - A.waist_y) <= 3, (alone[0], khaki_rows[-1])
def width(img, color):
    cols = np.flatnonzero((np.abs(np.asarray(img).astype(int) - color).sum(2) < 10).any(0))
    return cols[-1] - cols[0]


assert width(lay, GREY) > width(F.layout([tee], man), NAVY)  # 겉옷이 안 옷보다 넓다
# 아우터 아래 상의가 있으면 아우터를 열어 그린다: 가운데는 안 옷(티), 양옆은 겉옷(마지막에 그림), 겉옷은 목에서 시작
assert np.abs(lay[int(H * 0.3), W // 2].astype(int) - NAVY).sum() < 10
assert np.abs(lay[int(H * 0.3), A.cx + int(0.3 * A.torso_w)].astype(int) - GREY).sum() < 10
assert np.abs(lay[A.neck_y + 20, A.cx + int(0.3 * A.torso_w)].astype(int) - GREY).sum() < 10
closed = np.asarray(F.layout([jacket, pants], man))  # 아우터만 입으면 닫힌 그대로 (열면 맨몸)
assert np.abs(closed[int(H * 0.3), W // 2].astype(int) - GREY).sum() < 10

# 프롬프트: 빈 마네킹 = 1번, 배치 그림 = 2번(참고), 옷은 안 → 밖 순서로 3번부터, 대표색 hex, 색·여밈 지키기, 발은 바지 밖으로
p = F.build_prompt([jacket, tee, pants])
assert "- Image 3: khaki slacks (bottoms), main color #6E705A" in p, p
assert "Image 5: charcoal long-sleeve jacket (outerwear" in p and "Images 3 to 5" in p
assert p.index("khaki slacks, then navy long-sleeve T-shirt, then charcoal long-sleeve jacket") > 0
assert "Never shift a garment toward the color of another garment" in p and "buttoned or zipped stays closed" in p
# 아우터 아래 상의가 있으면 열어 입히라고 (f3), 아우터만이면 사진대로 닫힌 채
assert "The outerwear (charcoal long-sleeve jacket) is worn open" in p and "navy long-sleeve T-shirt underneath is clearly visible" in p, p
p1 = F.build_prompt([jacket, pants])
assert "worn open" not in p1 and "Outerwear and layering pieces that are closed in image 2 stay zipped" in p1
assert "not for proportions" in p and "feet come out of the hems" in p

# 핏: 프롬프트에 말로, 배치 그림에서는 폭으로 (오버핏 > 레귤러 > 슬림)
loose = F.Garment("t", "상의", tee.image, subcategory="티셔츠", color="네이비", sleeve="긴팔", fit="오버핏")
assert "(top, oversized fit, roomy with dropped shoulders)" in F.build_prompt([loose, pants])
ws = [width(F.layout([F.Garment("t", "상의", tee.image, fit=f)], man), NAVY) for f in ("슬림", None, "오버핏")]
assert ws[0] < ws[1] < ws[2], ws

# 아우터 기장 (12/4): 사진의 (어깨 → 밑단) ÷ (어깨 → 소매 끝)을 마네킹의 (어깨 → 소매 끝 자리)에 곱해 밑단 높이를 정한다
assert A.shoulder_y == 120 and abs(A.cuff_y - (120 + 0.83 * 230)) <= 2 and abs(A.crotch_y - 320) <= 1, A  # 그림 팔: 120~350


def coat_img(w, h, cuff, color=(90, 60, 40), flare=0):
    """몸판 + 몸판에 붙어 늘어진 소매 (소매 끝 = 높이의 cuff 비율). flare: 소매 끝 아래 치맛단이 양옆으로 퍼지는 폭."""
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    s = w // 5
    d.polygon([(s, 0), (w - s, 0), (w - s + flare, h - 1), (s - flare, h - 1)], fill=(*color, 255))  # 몸판
    d.rectangle((0, h // 12, w - 1, h // 6), fill=(*color, 255))  # 어깨
    d.rectangle((0, h // 12, s, int(h * cuff)), fill=(*color, 255))  # 왼소매
    d.rectangle((w - s - 1, h // 12, w - 1, int(h * cuff)), fill=(*color, 255))  # 오른소매
    return im


long_coat = F.Garment("lc", "아우터", coat_img(300, 600, 0.55), subcategory="코트", color="브라운", sleeve="긴팔")
short_jk = F.Garment("sj", "아우터", coat_img(300, 330, 0.9), subcategory="재킷", color="브라운", sleeve="긴팔")
flared = F.Garment("fc", "아우터", coat_img(300, 600, 0.55, flare=40), subcategory="코트", sleeve="긴팔")  # 치맛단이 소매보다 넓음
assert 1.8 <= long_coat.length <= 2.1 and 1.0 <= short_jk.length <= 1.2, (long_coat.length, short_jk.length)
assert flared.length and abs(flared.length - long_coat.length) < 0.25, flared.length  # 아래로 퍼져도 소매 끝을 찾음
assert F.Garment("v", "아우터", coat_img(300, 600, 0.55), sleeve="반팔").length is None  # 반팔·민소매 겉옷은 재지 않음
assert F.Garment("x", "상의", coat_img(300, 600, 0.55), sleeve="긴팔").length is None  # 아우터만
assert F.sleeve_ratio(garment(200, 300, GREY)) is None  # 소매를 못 찾으면 None (사진 그대로)
assert F.hem_words(A, long_coat.length).startswith(("long", "knee-length")), F.hem_words(A, long_coat.length)
assert F.hem_words(A, short_jk.length).startswith(("hip", "the hem ends just below the hips")), F.hem_words(A, short_jk.length)
# 배치 그림: 긴 코트 밑단이 hem_target에, 재킷은 그보다 한참 위
BROWN = (90, 60, 40)


def bottom_row(img, color):
    return np.flatnonzero((np.abs(np.asarray(img).astype(int) - color).sum(2) < 10).any(1))[-1]


coat_hem = bottom_row(F.layout([long_coat, pants, tee], man), BROWN)
assert abs(coat_hem - F.hem_target(A, long_coat.length)) <= 0.03 * H, (coat_hem, F.hem_target(A, long_coat.length))
assert bottom_row(F.layout([short_jk, pants, tee], man), BROWN) < coat_hem - 0.1 * H
# 프롬프트: 마네킹 기준점을 주면 몸 기준 기장 말 + 지키라는 말. 안 주면(예전 호출)·아우터가 없으면 그대로
pc = F.build_prompt([long_coat, tee, pants], A)
assert f"(outerwear, outermost layer, {F.hem_words(A, long_coat.length)})" in pc and "Never shorten a long coat" in pc, pc
assert "Never shorten" not in F.build_prompt([long_coat, tee, pants]) and "Never shorten" not in F.build_prompt([tee, pants], A)
# 색 검사: 긴 코트가 덮는 하의 자리(정강이)는 건너뛴다 (코트 색을 재서 늘 실패하므로). 밑단이 그보다 위면 그대로 검사
lay_cc = F.layout([long_coat, pants, tee], man)
assert F.hem_rel(A, long_coat.length) > A.spots["shin"][0]
assert not any(c["spot"] == "shin" for c in F.check_colors(lay_cc, [long_coat, pants, tee], A.spots, F.hem_rel(A, long_coat.length)))
assert any(c["spot"] == "shin" for c in F.check_colors(lay_cc, [long_coat, pants, tee], A.spots, 0.5))

# 같은 조합 키: 순서와 상관없이 같고, 옷·사진·핏·마네킹·품질이 바뀌면 다르다. 백엔드가 같은 문자열로 계산할 수 있다
import hashlib  # noqa: E402

k = F.cache_key([("1", "a.webp", None), ("2", "b.webp", "루즈")])
assert k == F.cache_key([("2", "b.webp", "루즈"), ("1", "a.webp", None)]) and len(k) == 32
assert k == hashlib.sha256(f"{F.PROMPT_VERSION}|low|female|1:a.webp:,2:b.webp:루즈".encode()).hexdigest()[:32]
assert k != F.cache_key([("1", "a.webp", None), ("2", "c.webp", "루즈")]) and k != F.cache_key([("1", "a.webp", None), ("2", "b.webp", None)])
assert k != F.cache_key([("1", "a.webp", None), ("2", "b.webp", "루즈")], "male")
assert k != F.cache_key([("1", "a.webp", None), ("2", "b.webp", "루즈")], quality="medium")

# 겹치는 순서: 칸(slot)을 알면 칸으로 — 재킷 위 코트, 같은 상의 2벌은 top 안 mid 밖. 원피스는 레깅스 위
coat = F.Garment("o", "아우터", garment(320, 300, (90, 60, 40), sleeves=True), subcategory="코트", slot="outer")
jk = F.Garment("j2", "아우터", jacket.image, subcategory="재킷", slot="jacket")
shirt = F.Garment("s", "상의", tee.image, subcategory="셔츠", slot="mid")
inner = F.Garment("i", "상의", tee.image, subcategory="티셔츠", slot="top")
dress = F.Garment("d", "원피스", tee.image, subcategory="원피스", slot="top")
assert [g.id for g in sorted([coat, shirt, pants, jk, inner], key=F.layer_order)] == ["p", "i", "s", "j2", "o"]
assert [g.id for g in sorted([dress, pants], key=F.layer_order)] == ["p", "d"]
assert [g.id for g in sorted([jacket, tee, pants], key=F.layer_order)] == ["p", "t", "j"]  # 칸이 없으면 종류로

# 상의 칸 나누기: 프론트는 종류로 칸을 정해 상의 2벌이 둘 다 top → 추천 roles(이너·겉)로, 없으면 추측
def It(cat, sub=None, slot=None, sleeve=None, role=None):
    return type("It", (), {"category": cat, "subcategory": sub, "slot": slot, "sleeve": sleeve, "role": role})()


def order(items):  # assign_slots로 정한 안 → 밖 순서 (요청 위치)
    slots = F.assign_slots(items)
    return [i for i, _ in sorted(enumerate(items), key=lambda x: F.layer_order(type("G", (), {"category": x[1].category, "slot": slots[x[0]]})()))]


S = F.assign_slots
# role이 있으면 role로 (추천 템플릿 그대로)
assert S([It("상의", "셔츠", "top", role="이너"), It("상의", "니트", "top", role="겉"), It("하의")]) == ["top", "over", None]  # 레이어드 A
assert S([It("상의", "티셔츠", "top", "긴팔", "이너"), It("상의", "티셔츠", "top", "반팔", "겉"), It("하의")]) == ["top", "over", None]  # B
assert S([It("상의", "니트", "top"), It("상의", "셔츠", "top", role="겉"), It("하의")]) == ["top", "jacket", None]  # 니트 위 걸친 셔츠
assert S([It("원피스", "원피스", "top"), It("상의", "셔츠", "top", role="겉")]) == [None, "jacket"]  # 원피스 위 걸친 셔츠
assert S([It("상의", "티셔츠", "top", role="이너"), It("원피스", "원피스", "top", role="겉")]) == ["inner", None]  # 원피스 안 티셔츠
assert order([It("상의", "티셔츠", "top", role="이너"), It("원피스", "원피스", "top", role="겉"), It("아우터", "재킷", "jacket")]) == [0, 1, 2]
assert order([It("상의", "셔츠", "top", role="이너"), It("상의", "맨투맨", "top", role="겉"), It("하의"), It("덧입기", "카디건", "mid")]) == [2, 0, 1, 3]
assert S([It("상의", "티셔츠", "top"), It("상의", "셔츠", "top", role="겉"), It("아우터", "재킷", "jacket")]) == ["top", "over", "jacket"]  # 재킷이 있으면 셔츠는 안
# role이 없으면 추측 (칸이 없거나 같을 때만)
assert S([It("상의", "셔츠", "top"), It("상의", "니트", "top"), It("하의", "슬랙스", "bottom")]) == ["top", "over", None]  # 셔츠 위 니트
assert S([It("상의", "후드"), It("상의", "티셔츠")]) == ["over", "top"]
assert S([It("상의", "티셔츠", "top"), It("상의", "셔츠", "top"), It("하의")]) == ["top", "jacket", None]  # 걸친 셔츠
assert S([It("상의", "티셔츠", sleeve="긴팔"), It("상의", "티셔츠", sleeve="반팔")]) == ["top", "over"]  # 긴팔 위에 반팔
assert S([It("상의", "티셔츠", sleeve="민소매"), It("상의", "티셔츠", sleeve="긴팔")]) == ["over", "top"]  # 긴팔 위에 나시
assert S([It("상의", "티셔츠", sleeve="민소매"), It("상의", "블라우스", sleeve="긴팔")]) == ["top", "jacket"]  # 티셔츠 + 블라우스는 걸친 블라우스로 (나시 겉은 role로)
assert S([It("상의", "셔츠"), It("상의", "셔츠")]) == ["top", "over"]  # 모르면 앞 옷이 이너
assert S([It("상의", "니트", "mid"), It("상의", "셔츠", "top")]) == ["mid", "top"]  # 서로 다른 칸이면 그대로
assert S([It("상의", "티셔츠"), It("상의", "셔츠"), It("아우터", "재킷")]) == ["top", "over", None]  # 재킷 자리가 차면 셔츠는 안
assert order([It("상의", "셔츠", "top"), It("상의", "맨투맨", "top"), It("하의"), It("덧입기", "카디건", "mid")]) == [2, 0, 1, 3]  # 카디건이 맨 밖
for bad_items in ([It("상의")] * 3,  # 상의 3벌
                  [It("덧입기", "조끼", "mid"), It("덧입기", "카디건", "mid")],  # 상의가 아닌 옷끼리 같은 칸
                  [It("상의", "니트", "mid"), It("덧입기", "카디건", "mid")]):
    try:
        S(bad_items)
        raise AssertionError(bad_items)
    except ValueError:
        pass

# 걸친 셔츠는 아우터처럼 앞을 열고(배치 그림·프롬프트), 니트 아래 이너 셔츠는 사진대로 잠근다 (f4)
open_shirt = F.Garment("os", "상의", tee.image, subcategory="셔츠", slot="jacket")
in_tee = F.Garment("it", "상의", tee.image, subcategory="티셔츠", slot="top")
outers, inside = F.open_outer([open_shirt, in_tee, pants])
assert [g.id for g in outers] == ["os"] and inside.id == "it"
pr = F.build_prompt([open_shirt, in_tee, pants])
assert "worn open over the inner layer like a light jacket" in pr and "is worn open, as in image 2" in pr and F.PROMPT_VERSION == "f4"
in_shirt = F.Garment("is", "상의", tee.image, subcategory="셔츠", slot="top")
knit = F.Garment("k", "상의", tee.image, subcategory="니트", slot="over")
assert F.open_outer([in_shirt, knit, pants]) is None and "is worn open" not in F.build_prompt([in_shirt, knit, pants])
assert F.open_outer([open_shirt, pants]) is None  # 안에 입은 상의가 없으면 열지 않음
# role이 바뀌면 키도 다르다 (원피스 + 이너 / 원피스 + 걸친 셔츠). role이 없으면 예전 모양 그대로
k1 = F.cache_key([("1", "a.webp", None, "이너"), ("2", "b.webp", None, "겉")])
assert k1 != F.cache_key([("1", "a.webp", None, "겉"), ("2", "b.webp", None)]) and k1 != F.cache_key([("1", "a.webp", None), ("2", "b.webp", None)])
assert F.cache_key([("1", "a.webp", None, None)]) == F.cache_key([("1", "a.webp", None)])
lay2 = np.asarray(F.layout([coat, jk, pants, tee], man))  # 코트·재킷을 함께 열어 가운데로 티가 보이고, 양옆 맨 바깥은 코트
outers, inside = F.open_outer([coat, jk, pants, tee])
assert [g.id for g in outers] == ["j2", "o"] and inside.id == "t"
assert np.abs(lay2[int(H * 0.3), W // 2].astype(int) - NAVY).sum() < 10
assert np.abs(lay2[int(H * 0.3), A.cx + int(0.35 * A.torso_w)].astype(int) - (90, 60, 40)).sum() < 10

# 색 검사: 배치 그림(색이 원본 그대로)은 통과, 재킷 색을 올리브로 바꾸면 실패
ok = F.check_colors(Image.fromarray(lay), [pants, tee, jacket], A.spots)
assert ok and all(c["ok"] for c in ok) and {c["spot"] for c in ok} >= {"shin", "arm"}, ok
assert any(c["id"] == "t" and c["spot"] == "chest" for c in ok), ok  # 열린 아우터 사이 안 옷도 검사
shut = lay.copy()  # 아우터가 닫힌 채로 나오면 가슴 가운데가 겉옷 색 → 안 옷 검사 실패 (다시 생성)
shut[(np.abs(lay.astype(int) - NAVY).sum(2) < 10)] = GREY
assert any(c["id"] == "t" and not c["ok"] for c in F.check_colors(Image.fromarray(shut), [pants, tee, jacket], A.spots))
olive = lay.copy()
olive[(np.abs(lay.astype(int) - GREY).sum(2) < 10)] = (75, 78, 50)
bad = F.check_colors(Image.fromarray(olive), [pants, tee, jacket], A.spots)
assert any(c["id"] == "j" and not c["ok"] for c in bad), bad
assert F.check_colors(Image.new("RGB", (100, 100), "white"), [pants]) == [{"id": None, "spot": "figure", "diff": None, "ok": False}]

# 생성 요청: 이미지 여러 장을 image[]로, JPEG 출력. 배포가 형식 지정을 모르면 한 번 빼고 다시
try:
    F.generate([b"x"], "p")
    raise AssertionError("설정 없이 생성됨")
except tidy.TidyError as e:
    assert e.status == 503
os.environ.update(AOAI_ENDPOINT="https://example.invalid/", AOAI_KEY="test", AOAI_DEPLOYMENT="gpt-image-test")
sent = []
jpg = io.BytesIO()
Image.new("RGB", (8, 8), "white").save(jpg, "JPEG")


class Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def fake_urlopen(req, timeout=0):
    body = req.data
    sent.append(body)
    if len(sent) == 1:
        raise urllib.error.HTTPError(req.full_url, 400, "bad", {}, io.BytesIO(b'{"error": {"message": "Unknown parameter: output_format"}}'))
    return Resp(json.dumps({"data": [{"b64_json": base64.b64encode(jpg.getvalue()).decode()}], "usage": {"output_tokens": 10}}).encode())


real = urllib.request.urlopen
urllib.request.urlopen = fake_urlopen
try:
    data, usage = F.generate([b"img-a", b"img-b", b"img-c"], "hello")
finally:
    urllib.request.urlopen = real
    for k in ("AOAI_ENDPOINT", "AOAI_KEY", "AOAI_DEPLOYMENT"):
        os.environ[k] = ""
assert data == jpg.getvalue() and usage == {"output_tokens": 10}
assert sent[0].count(b'name="image[]"') == 3 and b'name="output_format"' in sent[0] and b"jpeg" in sent[0]
assert b'name="output_format"' not in sent[1] and sent[1].count(b'name="image[]"') == 3 and b'name="size"\r\n\r\n1024x1536' in sent[1]


def dropped(req, timeout=0):
    raise http.client.RemoteDisconnected("Remote end closed connection without response")


for k in ("AOAI_ENDPOINT", "AOAI_KEY", "AOAI_DEPLOYMENT"):
    os.environ[k] = "x" if k != "AOAI_ENDPOINT" else "https://aoai.example.com"
urllib.request.urlopen = dropped
try:
    F.generate([b"img-a"], "hello")
    raise AssertionError("끊김은 오류여야 함")
except tidy.TidyError as e:  # 응답 없이 끊기면 500이 아니라 502
    assert e.status == 502 and isinstance(e.__cause__, http.client.RemoteDisconnected)
finally:
    urllib.request.urlopen = real
    for k in ("AOAI_ENDPOINT", "AOAI_KEY", "AOAI_DEPLOYMENT"):
        os.environ[k] = ""

# 다시 만들기: 색 검사에 실패해 다시 만들다가 한도(429)에 걸리면 첫 결과를 돌려준다. 첫 생성 실패는 그대로 오류
calls = []


def gen_ok_then_429(images, prompt, quality=None, deployment=None):
    calls.append(len(images))
    if len(calls) > 1:
        raise tidy.TidyError(429, "한도")
    buf = io.BytesIO()
    Image.new("RGB", (64, 96), "white").save(buf, "JPEG")  # 사람 모양 없음 → 색 검사 실패
    return buf.getvalue(), {"output_tokens": 158}


real_gen = F.generate
F.generate = gen_ok_then_429
try:
    res, info = F.fit([pants, tee, jacket], man, retries=1)
    assert res.size == (64, 96) and info["tries"] == 1 and not info["passed"] and len(calls) == 2 and calls[0] == 5, (info, calls)
    F.generate = lambda *a, **k: (_ for _ in ()).throw(tidy.TidyError(429, "한도"))
    try:
        F.fit([pants, tee], man, retries=1)
        raise AssertionError("첫 생성 실패인데 결과가 나옴")
    except tidy.TidyError as e:
        assert e.status == 429
finally:
    F.generate = real_gen

print("test_fitting OK")
