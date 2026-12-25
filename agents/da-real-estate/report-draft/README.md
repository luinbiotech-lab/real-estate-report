# report-draft — DA:ON 보고서 초안 에이전트 (P0)

설계: `보고서-초안-에이전트-설계-v0.2.md` (프로젝트 파일 `daon/report-agent-1226/`). 이 폴더는 설계 §6.2의 Procedural 층입니다(PR + 루치오 승인으로만 바꿈).

| 파일 | 뜻 |
|---|---|
| `field-registry.v1.json` | 칸 등록부 v1 — 1호 입력 시트 v0.3의 53칸, 기본 라벨(공식 사실 / 계산값 / 초안(사람 확인 필요) / 대표 입력 필요 / 현장 확인 필요), 계산식, 길이 한계, 리스크 행 규칙 |
| `k11-report1-expected.json` | K11 기대값 — 1호 재생 19칸 + 의도된 차이 3건(A18·B7·C10), v0.3 53칸 구조 |

실행(P0, 재생만 시험함):

```bash
node scripts/report-draft-agent.mjs "서울특별시 종로구 난계로 233" \
  --replay tests/fixtures/report-agent/discovery-report1-replay.json --out <저장소 밖 RUN 폴더>
node scripts/validate-report-agent-p0.mjs   # 규칙별 검사 + 변이(mutation) 검사
```

- `--live`를 줄 때만 운영 `GET /api/property-discovery` 1회를 부릅니다(허용 호스트 1개). 기본은 꺼짐.
- 쓰는 곳은 RUN 폴더뿐입니다(저장소 안·비어 있지 않은 폴더는 거부). DB·IndexedDB·Data Room 쓰기, 검증 승격, `markReady`, 발행, 모델 호출 코드는 없습니다.
- 마지막 줄: `REPORT-AGENT [다온] DAON mode=<replay|live> verdict=<PASS|FAIL|BLOCKED> code=<sha>`
- P0에 없는 것: S5 서술 초안·S7 경고·S8 리허설 렌더(P1), S9 큐·S10 점검표·감사 해시 체인·stale·하루 상한(P2).
