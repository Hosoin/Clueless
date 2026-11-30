"""환경변수로 바꾸는 설정 (컨테이너·Azure 배포 때 코드 수정 없이 바꾼다).

WEIGHTS_DIR  가중치 폴더 (기본: weights)
ML_API_KEY   설정하면 API 요청에 X-API-Key 헤더가 같아야 한다 (백엔드만 호출하게). 비우면 인증 없음(로컬 개발)
TREND_FILE   트렌드 점수 파일 (기본: data/processed/trend.json, ml.trend가 하루 한 번 쓴다). 없으면 트렌드 0
KMA_SERVICE_KEY  기상청 단기예보 인증키 (ml.weather). 비우면 위치로 날씨를 받지 않는다 (요청에 weather를 직접 주면 그 값을 쓴다)
BLOB_DRAFTS_URL, BLOB_DRAFTS_SAS
             둘 다 있으면 분석 크롭을 Blob 임시 컨테이너(예: https://<계정>.blob.core.windows.net/closet-drafts)에 WebP로 올리고
             응답에는 경로(crop_blob)만 준다. SAS는 그 컨테이너 쓰기 전용(cw). 비우면 응답에 crop_png_base64 (로컬 개발·테스트)
"""

import os
from pathlib import Path

WEIGHTS_DIR = Path(os.environ.get("WEIGHTS_DIR", "weights"))
API_KEY = os.environ.get("ML_API_KEY", "")
TREND_FILE = Path(os.environ.get("TREND_FILE", "data/processed/trend.json"))
BLOB_DRAFTS_URL = os.environ.get("BLOB_DRAFTS_URL", "").rstrip("/")
BLOB_DRAFTS_SAS = os.environ.get("BLOB_DRAFTS_SAS", "").lstrip("?")


def load_env(prefix: str, path: Path = Path(".env")) -> None:
    """ml/.env에서 이름이 prefix로 시작하는 값만 환경변수로 (이미 있으면 그대로). 값은 출력하지 않는다."""
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        k, sep, v = line.strip().partition("=")
        if sep and k.startswith(prefix) and k not in os.environ:
            os.environ[k] = v.strip().strip('"').strip("'")
