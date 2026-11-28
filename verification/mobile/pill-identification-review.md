# 알약 사진 식별 범위 검토

확인일: 2026-11-07. 이 기록은 기능 범위와 1회 조회 결과이며, 실제 알약 식별 정확도 검증이 아니다.

- 공식 데이터: [식품의약품안전처 의약품 낱알식별 정보](https://www.data.go.kr/data/15057639/openapi.do), [공식 카탈로그 메타데이터](https://www.data.go.kr/catalog/15057639/openapi.json).
- 공식 페이지의 Swagger에서 현행 `MdcinGrnIdntfcInfoService03 / getMdcinGrnIdntfcInfoList03`를 확인했다.
- 공식 요청 항목은 `serviceKey`, `pageNo`, `numOfRows`, `type`, `item_name`, `entp_name`, `item_seq`, `img_regist_ts`, `edi_code`, `bizrno`다. 각인·색상·모양을 직접 조건으로 받는 항목은 이 명세에 없다.
- 응답 명세에는 `ITEM_SEQ`, `PRINT_FRONT`, `PRINT_BACK`, `DRUG_SHAPE`, 색상 및 이미지 등이 있다. 각인 검색을 앱에 붙이려면 접근 승인 확인과 별도 검색 인덱스·후보 대조 설계가 필요하다. 응답 필드가 있다는 사실만으로 사진의 약이 자동 확정되는 것은 아니다.
- 기존 서버 MFDS 키로 공개 품목 1건을 조회하는 읽기 요청을 1회 실행했다. **HTTP 403**, 최상위 키 `OpenAPI_ServiceResponse`가 반환됐다. 정확한 거절 사유는 이번 기록에서 확인하지 못했다. 따라서 '공식 서비스가 불가능하다'거나 '신청하지 않았다'고 단정하지 않는다. 키·전체 요청 URL·제품 데이터는 출력하거나 기록하지 않았다.
- 결과 증거: `pill-identification-api-probe.json`.

현재 앱은 알약 사진의 글자·각인을 미확인 OCR 텍스트로만 보여 준다. 해당 문자를 제품 이름이나 성분으로 자동 연결하지 않는다. [의약품안전나라 검색](https://nedrug.mfds.go.kr/searchDrug)의 공식 ‘낱알검색’을 안내하고, 약봉투·상자 또는 약사 확인으로 제품 이름·함량·제조사를 대조하도록 한다. 이 공식 웹 페이지에 모양·색상·도안 등을 선택하는 낱알검색 화면이 있는 것을 직접 확인했다.

약봉투·상자의 글자 읽기 → 수정 → 제품명 검색 → 공식 제품 후보 직접 선택 → 확인 체크 → 내 약 저장은 구현되어 있다. 약의 외형만으로 자동 식별하는 기능은 구현하지 않았다.
