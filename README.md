<p align="center">
  <img src="docs/assets/clueless-logo.png" alt="Clueless — 오늘 코디" width="390">
</p>
<p align="center">
  <a href="README.md">한국어</a> | <a href="README.en.md">English</a>
</p>

# Clueless

- [1. 서비스 소개](#1-서비스-소개)
- [2. 주요 기능](#2-주요-기능)
- [3. 시스템 구조](#3-시스템-구조)
- [4. 기술 스택](#4-기술-스택)
- [5. AI/ML 구성과 평가 기준](#5-aiml-구성과-평가-기준)
- [6. 저장소와 개발 기준](#6-저장소와-개발-기준)
- [7. 개발 시작과 상세 문서](#7-개발-시작과-상세-문서)
- [8. 데이터·보안·라이선스](#8-데이터보안라이선스)

## 1. 서비스 소개

**오늘 코디, 내 옷장에서 시작하세요.** Clueless는 내 옷을 등록하고 날씨와 취향에 맞는 코디를 추천받아, 가상 피팅과 착용 기록·커뮤니티로 이어 가는 MS AI School 팀 프로젝트입니다.

매일 무엇을 입을지 고민하는 시간을 줄이고, 이미 가진 옷을 더 다양하게 활용하는 것을 목표로 합니다.

## 2. 주요 기능

| 기능 | 내용 |
| --- | --- |
| 개인 옷장 | 옷 사진의 배경 제거·속성 분석, 사용자 확인 후 등록, 의류 조회·수정·추천 제외 |
| 오늘의 코디 | 보유 의류의 조합에 궁합·취향·색·트렌드·날씨를 반영한 추천 |
| 가상 피팅 | 선택한 코디의 생성형 AI 피팅 이미지 요청 및 결과 확인 |
| 착용 기록 | 입은 코디와 입을 계획을 캘린더에 기록하고 코디 저장 |
| 커뮤니티 | 친구 관계, OOTD 공유·좋아요·댓글, 친구에게 코디 부탁·제안·채택 |

기본 흐름은 **옷 촬영 → 분석 결과 확인·등록 → 코디 추천 → 가상 피팅 → 기록·공유**입니다.

## 3. 시스템 구조

```text
React 웹 화면
  ├─ closet-service (Spring Boot): 로그인·옷장·기록·커뮤니티
  └─ recommendation-service (Spring Boot): 코디 추천·선택·가상 피팅 작업
        ↕ 서비스별 ML 연동
     ML API (FastAPI): 의류 분석·추천·이미지 처리
        ├─ PyTorch / FashionCLIP / U²-Net / 직접 학습 분류·궁합 모델
        └─ Azure OpenAI 이미지 API

저장: PostgreSQL (서비스 데이터) / Azure Blob Storage (이미지)
외부 데이터: 기상청 (날씨) / Naver (트렌드)
배포 구성: Azure VM / Docker / Caddy
```

브라우저는 백엔드 API를 호출하고, 백엔드는 필요한 ML 처리와 이미지 저장을 연동합니다. 모델 추론과 외부 생성 이미지 API 호출은 서로 다른 역할입니다. ML에는 systemd 배포 안내와 선택적 Docker 구성이 함께 있으며, 모든 구성 요소가 동일한 배포 방식을 쓰는 것은 아닙니다.

## 4. 기술 스택

| 영역 | 기술과 역할 |
| --- | --- |
| 프런트엔드 (`frontend-dev` 기준) | React · TypeScript · Vite, 커스텀 CSS. TanStack Query로 서버 데이터, Zustand로 화면 상태 관리. Capacitor 설정 포함 |
| 백엔드 | Java · Spring Boot, Spring JDBC의 JdbcClient로 PostgreSQL 접근. 옷장·추천 서비스 분리 |
| ML API | Python · FastAPI · PyTorch. FashionCLIP 임베딩, U²-Net 배경 제거, MLP 및 Linear 분류·궁합 모델 |
| 생성 이미지 | Azure OpenAI 이미지 API를 통한 옷 사진 정리·가상 피팅 |
| 데이터·인프라 | PostgreSQL · Azure Blob Storage · Azure VM · Docker · Caddy |
| 자동 검사·외부 연동 | GitHub Actions의 FE·BE·ML 검사 워크플로, 기상청 날씨·Naver 트렌드 연동 |

## 5. AI/ML 구성과 평가 기준

- **사전학습 모델 활용:** U²-Net으로 배경을 제거하고 FashionCLIP으로 의류 임베딩을 추출합니다. 이 모델들을 팀이 처음부터 학습한 것은 아닙니다.
- **직접 학습:** 임베딩을 사용하는 의류 분류·속성 분류기와 코디 궁합 모델을 학습합니다. MLP와 Linear 모델의 역할 및 선택적 가중치는 [ML 문서](ml/README.md)에 정리되어 있습니다.
- **추천:** 후보 조합을 만들고 학습된 궁합 점수와 취향·색·트렌드·날씨 규칙을 함께 사용합니다. 생성형 AI가 추천 전체를 대신하는 구조는 아닙니다.
- **생성 이미지:** 옷 사진 정리와 가상 피팅은 Azure OpenAI 이미지 API를 사용하며, 자체 이미지 생성 모델 학습과 구분합니다. 결과는 실제 착용감·사이즈의 보장이 아닌 시각적 참고 자료입니다.
- **평가:** 데이터셋·분할·모델 버전·기준 모델을 함께 확인해야 합니다. 학습에 사용한 실사진과 독립 평가 사진, 실제 데이터와 합성 데이터를 구분하며, 합성 이미지 결과를 실제 착용 성능으로 해석하지 않습니다. 기존 문서의 개별 지표를 서비스 전체 성능으로 제시하지 않습니다.

데이터·가중치별 사용 조건과 재배포 제한은 [모델·데이터 안내](ml/README.md)를 확인하세요. 선택적 가중치와 외부 API 설정에 따라 사용 가능한 기능이 달라질 수 있습니다.

## 6. 저장소와 개발 기준

| 경로 | 역할 |
| --- | --- |
| [`frontend/`](frontend/) | 옷장·추천·캘린더·커뮤니티 사용자 화면 |
| [`backend/`](backend/) | `closet-service`와 `recommendation-service` |
| [`ml/`](ml/) | 분석·추천·이미지 처리 API, 학습·평가 도구 |
| [`docs/`](docs/README.md) | 추적 중인 설계·API·개발 문서의 진입점 |

`main`은 통합 브랜치, `frontend-dev`는 프런트엔드 개발 기준 브랜치입니다. 브랜치별 기능과 문서에 차이가 있을 수 있으므로 같은 브랜치의 코드와 문서를 함께 확인하세요. FE 개발 안내는 [`frontend-dev`의 README](https://github.com/Hosoin/Clueless/blob/frontend-dev/frontend/README.md)를 참고하세요.

## 7. 개발 시작과 상세 문서

프런트엔드·백엔드·ML은 서비스별로 독립 실행합니다. 시작 전 필요한 외부 서비스 접근 권한·환경 설정·모델 가중치를 준비하세요.

- FE: [현재 브랜치의 FE 안내](frontend/README.md) · [`frontend-dev` 개발 안내](https://github.com/Hosoin/Clueless/blob/frontend-dev/frontend/README.md).
- BE: [백엔드 안내](backend/README.md) · [로컬 설정](backend/docs/LOCAL_SETUP.md). Java 21 JDK와 Gradle Wrapper를 사용합니다.
- ML: [ML 실행·가중치·학습·평가](ml/README.md). Python·uv 및 필요한 모델 가중치를 준비합니다.
- 연동·설계: [문서 인덱스](docs/README.md) · [BE–FE 연동](backend/docs/FE_API_HANDOFF.md) · [ML API 계약](docs/ml-api/README.md).

## 8. 데이터·보안·라이선스

- 비밀값, 키·토큰, 실제 접속 정보, 개인정보를 커밋하지 않습니다. `.env`와 `.env.*`는 제외하고 실제 비밀값이 없는 `.env.example`만 공유합니다.
- 원본·가공 데이터는 각 작업 공간의 `data/raw/`, `data/processed/`, 업로드 파일은 `uploads/`, 모델 가중치는 `weights/`에서 관리하고 Git에서 제외합니다. 공유 가능한 작은 예제는 제외 경로 밖에 두되 라이선스·개인정보·공개 권한을 먼저 확인합니다.
- QA 원본 스크린샷·영상·로그·UI hierarchy는 새로 Git에 추가하지 않습니다.
- 공개 저장소인 점을 고려하여 커밋 전 공개 가능 여부를 검토합니다. 데이터와 모델은 각각의 라이선스·약관을 따르며 일괄 재배포할 수 있는 것으로 간주하지 않습니다.
- **저장소 전체 라이선스는 미지정**이며, 개별 모델·데이터의 라이선스가 프로젝트 전체의 이용 허가를 대신하지 않습니다.
