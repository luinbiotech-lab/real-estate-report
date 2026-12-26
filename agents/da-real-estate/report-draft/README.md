# report-draft — DA:ON 보고서 초안 에이전트 (P0 + P1)

설계: `보고서-초안-에이전트-설계-v0.2.md` (프로젝트 파일 `daon/report-agent-1226/`). 이 폴더는 설계 §6.2의 Procedural 층입니다(PR + 루치오 승인으로만 바꿈).

| 파일 | 뜻 |
|---|---|
| `field-registry.v1.json` | 칸 등록부 v1 — 1호 입력 시트 v0.3의 53칸, 기본 라벨(공식 사실 / 계산값 / 초안(사람 확인 필요) / 대표 입력 필요 / 현장 확인 필요), 계산식, 길이 한계, 리스크 행 규칙 |
| `k11-report1-expected.json` | K11 기대값 — 1호 재생 19칸 + 의도된 차이 3건(A18·B7·C10), v0.3 53칸 구조 |
| `draft-templates.v1.json` | (P1) S5 규칙 템플릿 — C1–C9·C11 초안, C12 보류 초안. 고정 낱말에 숫자 없음. 교통 줄은 A17·A18 사람 확인 뒤에만 |
| `forbidden-terms.v1.json` | (P1) 금지어 — 초안용(S5)과 렌더용(S8). 조건(`reportPurpose`, 검증된 비교거래 유무)에서 목록을 끌어냄. #143·#144 조건부 MASTER 문구와 같은 조건 |

실행(재생만 시험함):

```bash
node scripts/report-draft-agent.mjs "서울특별시 종로구 난계로 233" \
  --replay tests/fixtures/report-agent/discovery-report1-replay.json --out <저장소 밖 RUN 폴더> [--no-render] [--render-port 4352]
node scripts/validate-report-agent-p0.mjs   # P0 규칙 + 변이 검사
node scripts/validate-report-agent-p1.mjs   # P1 규칙(S5·S7·S8) + 변이 검사
```

- `--live`를 줄 때만 운영 `GET /api/property-discovery` 1회를 부릅니다(허용 호스트 1개). 기본은 꺼짐.
- 쓰는 곳은 RUN 폴더뿐입니다(저장소 안·비어 있지 않은 폴더는 거부). DB·IndexedDB·Data Room 쓰기, 검증 승격, `markReady`, 발행, 모델 호출 코드는 없습니다.
- 상태: `CREATED → COLLECTED → ADDRESS_RESOLVED → CLASSIFIED → CALCULATED → DRAFTED → SHEET_READY → WARNINGS_READY → RENDER_CHECKED`(렌더를 끄면 `WARNINGS_READY`에서 끝). 렌더 검사가 FAIL이면 `RENDER_FAILED`.
- 마지막 줄: `REPORT-AGENT [다온] DAON mode=<replay|live> verdict=<PASS|FAIL|BLOCKED> code=<sha>`

## P1 (S5·S7·S8)

- **S5 초안**(`scripts/lib/report-draft/drafts.mjs`): 규칙 템플릿만, 모델 호출 0. 문장은 ① 숫자가 사실·계산 칸(표시 형식 그대로) 또는 슬롯이 인용한 공식 원문 행에 글자 그대로 있고 ①-2 고유명사·용도 용어도 그 안에 있고 ② 금지어가 없고 ③ 활동 자료는 '흔적'으로만 쓸 때만 남습니다. ④ 길이 초과는 경고만(자르지 않음) ⑤ 근거 칸이 연결 OK 사실·계산값이 아니면 쓰지 않음 ⑥ 실패한 문장은 버리고, 남는 문장이 없으면 칸을 비웁니다. 초안 칸은 모두 `초안(사람 확인 필요)` + `draftKind: template`. C12는 보류 초안(`heldDraft`)만 만들고 칸 값·fixture에는 넣지 않습니다.
- **S7 경고**(`warnings.mjs`): 앱 규칙(`reportBlankFields.ts`, `priceLayerView.ts`, `reportLayoutFill.ts` `detailPagePlan`)을 그대로 불러 필수 빈칸·1P 희망가 경고·1P 칩 길이·자리표시·7P 예상 쪽 구성을 계산하고, 칸 사이 충돌(주소, 대지면적, 필지, 연면적 대 층별 합계, 대장 미기재, exclusive_sale인데 B5 없음, exact_lot 후보, 방배 815-11, 초안 길이)을 적습니다. 해결은 사람이 합니다.
- **S8 리허설**(`scripts/rehearsal-report.mjs`, `rehearsal-report1.mjs`는 이제 감싸는 스크립트): facts·with-drafts 두 fixture를 로컬에서 실제 1P·7P로 렌더하고, 금지어를 fixture의 `reportPurpose`와 검증된 비교거래 유무에서 끌어내 검사합니다. 7P 상세 쪽수가 S7 예측과 다르면 FAIL. 음성 대조로 exclusive_sale 사본을 한 번 더 렌더해 금지어 검사가 실제로 걸리는지 확인합니다. MASTER는 읽기만 합니다.
- P1에 없는 것: S9 큐·S10 점검표·감사 해시 체인·stale·하루 상한(P2), 렌더 PNG 사본의 리허설 도장(§3.6).
