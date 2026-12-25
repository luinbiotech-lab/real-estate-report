# SAMPLE — 역 거리 shadow fixture

모든 파일은 **SAMPLE(합성 데이터)**입니다. 실제 「전국도시철도역사정보표준데이터」 값이 아닙니다.

- 역사명·노선명은 `SAMPLE-가상역-*`, `SAMPLE-가상선-*`처럼 가짜 이름입니다.
- 좌표는 실제 역 위치가 아닌 둥근 값(35.00, 128.00 주변)입니다.
- 컬럼명(역사명·노선명·역위도·역경도·데이터기준일자·운영기관명·역번호)은 표준데이터 항목 설명 기준 ASSUMPTION이며, 실제 파일 헤더는 아직 확인하지 않았습니다.
- `sample-stations-tm.csv`: 대부분 행이 TM 계열처럼 보이는 값 → COORDINATE_SYSTEM_SUSPECT 확인용.
- `sample-stations-bad-header.csv`: 필수 컬럼 없음 → CONTRACT_MISMATCH 확인용.
- `sample-stations.csv`: 범위 밖 2행·빈 좌표 1행 포함 → OK_WITH_DROPPED_ROWS(경고·개수 표시, shadow 저장 없음) 확인용.
- `sample-stations-clean.csv`: 버리는 행 없는 5행 → OK 확인용.
