# 문서 인덱스

프로젝트 소개는 [한국어 README](../README.md)와 [English README](../README.en.md)를 참고하세요.

## 개발 시작

- [현재 브랜치의 프런트엔드 안내](../frontend/README.md) · [`frontend-dev` 개발 안내](https://github.com/Hosoin/Clueless/blob/frontend-dev/frontend/README.md): 브랜치별 기능 차이가 있으므로 같은 브랜치의 코드와 문서를 함께 확인하세요.
- [백엔드 안내](../backend/README.md) · [로컬 설정](../backend/docs/LOCAL_SETUP.md)
- [ML 실행·가중치·학습·평가·데이터 이용 조건](../ml/README.md)

## 구조와 API 계약

- [백엔드 구조](../backend/docs/ARCHITECTURE.md)
- [로그인·사용자·로그아웃 API](../backend/docs/AUTH_API.md)
- [BE–FE 연동 가이드](../backend/docs/FE_API_HANDOFF.md)
- [코디 추천·선택 API](../backend/docs/OUTFIT_API.md)
- [오늘의 코디 API 명세](../backend/docs/TODAY_OUTFITS_API_SPEC.md)
- [ML API 연동](ml-api/README.md) · [OpenAPI JSON](ml-api/openapi.json)

## 배포 참고

- [백엔드 배포](../backend/docs/DEPLOYMENT.md) · [상세 절차](../backend/docs/DEPLOYMENT_DETAILS.md)
- [추천 서비스 배포](../backend/docs/RECOMMENDATION_DEPLOYMENT.md)
- [ML VM 배포](../ml/deploy/README.md)

명령 실행 전 대상 환경·버전·권한·복구 절차를 확인하고, 운영 주소·키·로그를 외부에 재공유하지 마세요.

## 문서 기준

- 원문 사실, 합의된 결정, 제안, 미결 사항과 검증 범위를 구분합니다.
- 기능·API·정책의 기준 시점이 다를 수 있으므로 최신 코드와 적용 버전을 확인합니다.
- 루트 README 한·영은 같은 기능 범위·구조·한계를 유지하고 함께 갱신합니다. 상세 문서는 현재 한국어 중심입니다.
- 성능 수치는 데이터 분할·모델 버전·기준 모델과 함께 설명하고 실제·합성 데이터 및 학습·평가 사용을 구분합니다.
