# PR #83 (head a69e4a3) — 시안 대조·실사진 조건 검증 자료

작성 2026-12-04 · 대상 `claude/daon-master-draft-20261202` @ `a69e4a3` (이 브랜치는 증거 전용, PR #83 head를 바꾸지 않음)
루인 UNSURE 회신(#86 issuecomment-7396453947)의 BLOCKING 1·2 대응.

## 1. 루치오 선택 시안과 나란히 대조 (BLOCKING 1)
왼쪽 = 12/2 루치오가 고른 이미지(원본 캡처), 오른쪽 = a69e4a3 렌더. 6장 모두 같은 매물(방배동 815-11 로컬 기준 레코드).

| 파일 | 루치오 선택 | 판정 |
|---|---|---|
| 1-1P-승인기준-vs-PR83.png | 1P 시안 | 구성·문구·가격 4칸·배지 동일. 차이는 여백 축소(12/2 지시 2)와 사실표 줄바꿈 |
| 2-원본1-매입제안-…png | 원본1 시안 | 근거 라벨 4행·순서 동일, 공백 34→9mm |
| 3-원본4-시세-…png | 원본4 현행 | f0675e7과 픽셀 동일(루인 확인) |
| 4-원본5-활용-…png | 원본5 현행 | 동일 |
| 5-원본6-건물개발-…png | 원본6 시안 | 사진 블록 지표 아래로 이동 동일 |
| 6-원본7-거래준비-…png | 원본7 시안 | 카드 메타 4줄 동일 |

## 2. 사진·지도 조건 검증 (BLOCKING 2) — 부분 완료
- **실제 외관·도로·주변 사진: BLOCKED.** 저장소·프로젝트 파일에 실사진 원본 없음(`docs/bangbae-815-11-binary-manifest.json` direct_exterior_media = not_connected, 운영 DB 일시정지). 루치오에게 외관·도로·주변 사진(내부 제외) 요청함.
- 대신 실제 휴대폰 사진 비율 3종(4032×3024 가로, 3024×4032 세로, 4000×2250 16:9)의 **검증용 대체 이미지**로 크롭을 측정. 가장자리 3색 띠로 잘린 범위가 보임. 실사진 아님.
- 지도는 **실제 NAVER 정적 지도**(운영 `/api/maps/static`, 2026-11-11 수집, 800×450). 로컬 검증용, 배포 아님. 약관 미확인이라 원본은 저장소에 넣지 않음(프로젝트 파일 daon/evidence에 보관).

### 결과
| 항목 | 결과 |
|---|---|
| A4·쪽수 (3조건) | PASS: 1P 1쪽, 상세 9쪽, 594.96×841.92pt |
| 1P '현재 이용·명도' | PASS: 3줄 줄바꿈, 잘림 없음 (1p-facts-zoom-current-use.png) |
| 1P 지도 | **FAIL**: object-fit cover로 51% 잘리고 하단 캡션이 덮어 NAVER 로고·저작권 표시가 안 보임 (1p-map-zoom-NAVER-logo-cropped.png). 상세 p4 지도는 contain이라 로고 보임 |
| 1P 대표사진 크롭 | 가로 4:3 27%, 세로 3:4 22%, 16:9 46% |
| 상세 p4·p7 가로 띠 썸네일 (235×103) | 세로 사진이면 65~67% 잘림(건물 위아래 손실) |
| 1P 주소 | 경미: "동광로18길 / 7" 번지가 한 줄에 홀로 떨어짐 |
| 1P 하단 띠 "갤러리·…", "비교 검토…" | 시안과 동일한 말줄임. 짧은 라벨(shortUseLabel 등) 미입력이 원인, 운영 데이터 입력은 미승인 |

## 3. 렌더 조건 (루인 로컬 10 PASS/4 FAIL과 차이)
- CI `visual-report-regression.mjs`: `scripts/lib/report-qa-fixtures.mjs`의 QA 매물 4종(full/long/longaddr/sparse). full은 주소·교통·비교거래 5건·추정가가 들어 있음. 이미지는 생성 PNG.
  재현: `npm ci && npx vite build && npx vite --port 4174 --strictPort &` 후 `node scripts/visual-report-regression.mjs` (Chromium 고정 엔진). 2회 연속 50/50 PASS.
- 이 폴더 렌더: `VITE_CUTOVER_MODE=true npx vite build --outDir dist-draft` → `node scripts/qa-local/serve-static.mjs dist-draft 4175` → `render-verification.mjs.txt`(로컬 부트스트랩 방배 레코드 + 좌표·공시지가 패치 + estimate-source.json + 대체 이미지). 인수: `plain <1p.pdf> <report.pdf> <metrics.json> land43|port34|wide169`.
- 입력이 빠진 매물로 돌리면 교통·주소 칸이 비어 기준 이미지와 달라지는 것이 정상. 기준 이미지는 바꾸지 않음.

## 제안 (승인 전, 코드 미변경)
1. 1P 지도를 contain + 캡션을 지도 밖으로 → NAVER 로고 보존. 단 지도 PDF 배포 약관 근거는 아직 미확인(v2에서 지도 제외 이유).
2. 가로 띠 슬롯에는 가로 사진을 우선 배치, 세로 사진만 있으면 중앙 기준 유지 + 중개사 안내에 "가로로 찍기" 추가.
3. 주소 번지 홀로 줄바꿈 방지(keep-all + nbsp).
