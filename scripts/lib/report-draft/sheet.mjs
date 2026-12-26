// DA:ON report-draft agent — fill sheet (P0 layout + P1 drafts) (입력표.md) in the report #1 v0.3 layout (§2 sections A–F, 53 rows, one label each).
import { LABELS, LABEL_LIST } from './core.mjs';

const HEADERS = {
  A: '| # | 칸 | 값 | 출처 · 기준일 | 라벨 |',
  B: '| # | 칸 | 값 | 이유 | 라벨 |',
  C: '| # | 칸 | 초안 / 값 | 근거 · 기준일 | 라벨 |',
  D: '| # | 칸 | 값 | 이유 | 라벨 |',
  E: '| # | 칸 | 값 | 이유 | 라벨 |',
  F: '| # | 칸 | 값 | 이유 | 라벨 |',
};
const CONNECTION_KO = {
  OK: '연결 OK', NOT_CONNECTED: '데이터 미연결', UNKNOWN_EMPTY: '0건 또는 조회 실패(구분 불가)', NO_PUBLIC_RECORD: '공부상 미기재',
  CONTRACT_MISMATCH: '공급원 계약 불일치', CONFLICT: '출처 충돌(사람이 정함)', HUMAN_INPUT: '사람 입력', AWAITING_INPUT: '입력 대기',
  DRAFT_DEFERRED_P1: 'P1에서 초안 생성', PARTIAL: '일부 공급원 미연결', DRAFT_HELD: '보류(넣지 않음 권고)', DRAFT_REJECTED: '초안 문장이 모두 검사 실패 — 비움',
};
const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, '<br>');

function valueText(c) {
  if (c.id === 'C10' && Array.isArray(c.value)) return c.value.map((l) => `\`${esc(l.text)}\`${l.reviewFlag ? ` ⚑${l.reviewFlag}` : ''}`).join('<br>');
  if (c.value == null && c.heldDraft) return `**보류: 입력하지 않음** (${esc(c.recommendation || '넣지 않음 권고')}). 보류한 초안: ${c.heldDraft.split('\n').map((l) => `\`${esc(l)}\``).join('<br>')}`;
  if (c.value == null) return c.recommendation ? `(비움 — ${esc(c.recommendation)})` : '(비움)';
  if (c.sentences) return c.value.split('\n').map((l) => `\`${esc(l)}\``).join('<br>');
  return esc(c.display);
}
function sourceText(c) {
  const tags = [`[${CONNECTION_KO[c.connection] || c.connection}]`];
  if (c.draftKind) tags.push(`[draftKind: ${c.draftKind}]`);
  if (c.templateId) tags.push(`[템플릿 ${c.templateId}]`);
  const parts = [tags.join(' ')];
  const src = [c.sourceName, c.sourceDate].filter(Boolean).join(' · ');
  if (src) parts.push(esc(src));
  if (c.evidence?.length) parts.push(`근거: ${c.evidence.map((e) => `\`${e.path}\``).slice(0, 4).join(', ')}${c.evidence.length > 4 ? ` 외 ${c.evidence.length - 4}` : ''}`);
  if (c.inputs?.length && c.formula) parts.push(`식: ${esc(c.formula)}`);
  for (const n of c.notes || []) parts.push(esc(n));
  if (c.excludedRows?.length) parts.push(`싣지 않은 행 ${c.excludedRows.length}개: ${c.excludedRows.map((r) => `${esc(r.name)} ${esc(r.relation)}(${esc(r.reason)})`).join(', ')}`);
  return parts.join('. ');
}

export function renderFillSheet(pkg, { registry, runInfo }) {
  const L = [];
  const banner = pkg._meta.status === 'SAMPLE/REPLAY'
    ? '> **SAMPLE/REPLAY** — 저장된 공공조회 응답을 재생해 만든 입력표입니다. 실데이터 E2E가 아니고 발행본이 아닙니다.'
    : '> **LIVE_READ/UNVERIFIED** — 운영 공공조회를 1회 읽어 만든 입력표입니다. 사람 검증 전이며 발행본이 아닙니다.';
  L.push(`# 보고서 입력표 (자동 생성, P1) — ${pkg.input.query}`, '', banner, '');
  L.push(`- 생성: report-draft agent P1 · 등록부 \`${pkg.registry.id}@${pkg.registry.version}\` (sha256 ${pkg.registry.sha256.slice(0, 12)}) · 코드 ${runInfo.commit || 'unknown'}`);
  L.push(`- 원본 응답: sha256 ${pkg.raw.sha256.slice(0, 12)} · 응답 종류 \`${pkg.raw.kind}\` · 조회 ${pkg.raw.collectedAt || '(collectedAt 없음 — 수신 시각 기록)'} · 실행 상태 \`${pkg.state}\``);
  L.push(`- 범위: 공공조회(S2, ${pkg.input.mode === 'live' ? '운영 GET 1회' : '저장 응답 재생'}) · 후보 분류(S3) · 계산값(S4) · 서술 초안(S5, 규칙 템플릿${pkg.drafts ? ` \`${pkg.drafts.templates.id}@${pkg.drafts.templates.version}\`` : ''}, 모델 호출 0) · 입력표(S6). 경고(S7)는 \`경고.md\`, 리허설 렌더(S8)는 \`render/\`. 검증 큐(S9)·발행 전 점검표(S10)는 P2입니다.`);
  L.push('- 서술 칸(C1–C9·C11)의 값은 **초안(사람 확인 필요)**입니다. 사실이 아니며, 숫자·고유명사가 공식 사실·계산 칸과 글자 그대로 같고 금지어가 없는 문장만 남겼습니다. 검사에 실패한 문장은 버렸습니다(§6).');
  L.push('- 지킨 규칙: 가격·임대·점유·사진·연락처는 만들지 않았습니다. 공식 사실은 공공자료 원문이며 **사람 검증이 아닙니다**(humanVerified:false). 실거래 행은 모두 **후보**입니다. 에너지·업소는 활동 흔적일 뿐 점유 확정이 아닙니다.', '');

  if (pkg.address) {
    L.push(`- 주소 일치 검사: 입력 '${pkg.address.key}' = 카카오 해석${pkg.address.registerCheck === 'MATCHED' ? ' = 건축물대장 표제부' : ''}.${pkg.address.registerCheck === 'NOT_CONNECTED' ? ' **건축물대장 미연결 — 표제부 주소와 대조하지 못했습니다. 지번을 사람이 먼저 확인하세요.**' : ''} ${pkg.address.humanCheckFirst}`);
    L.push('');
  }
  L.push('## 1. 공급원 상태', '', '| 공급원 | 연결 | 이유 |', '|---|---|---|');
  for (const [name, p] of Object.entries(pkg.providers)) L.push(`| ${name} | ${p.connection} | ${esc(p.reason)} |`);
  L.push('');

  L.push('## 2. 입력 시트', '');
  for (const [sec, title] of Object.entries(registry.sections)) {
    L.push(`### ${sec}. ${title}`, '', HEADERS[sec], '|---|---|---|---|---|');
    for (const c of pkg.cells.filter((x) => x.section === sec)) L.push(`| ${c.id} | ${esc(c.field)} | ${valueText(c)} | ${sourceText(c)} | ${c.label} |`);
    L.push('');
  }

  L.push(`## 3. 라벨별 칸 수 (${pkg.cells.length}칸)`, '', '| 라벨 | 수 | 칸 |', '|---|---|---|');
  for (const l of LABEL_LIST) L.push(`| ${l} | ${pkg.labelCounts[l].length} | ${pkg.labelCounts[l].join(', ')} |`);
  L.push('');

  const c = pkg.classification;
  L.push('## 4. 거래 후보 분류 (S3, API matchLevel 그대로)', '');
  L.push(`- 연결: ${CONNECTION_KO[c.connection] || c.connection} (상업업무용 ${c.byProvider.commercialTrades} · 토지 ${c.byProvider.landTrades})`);
  if (c.connection === 'OK') {
    if (c.apiSummary) L.push(`- API 전체 요약(market.summary): 후보 ${c.apiSummary.totalCandidates}건, 같은 지번 ${c.apiSummary.exactLotCount}건, 제외 빼고 ${c.apiSummary.comparableCount}건, 제외 ${Object.entries(c.apiSummary.excluded || {}).map(([k, v]) => `${k} ${v}`).join(' · ') || '없음'}`);
    L.push(`- ${c.basis}: ${c.displayedRows}행 · ${Object.entries(c.byMatchLevel).map(([k, v]) => `${k} ${v}`).join(' · ')} · 제외 ${Object.entries(c.byExclusion).map(([k, v]) => `${k} ${v}`).join(' · ') || '없음'} · 계약 불일치로 뺀 행 ${c.dropped.length}`);
    L.push(`- 거래가능가격 자동 추정 상태: \`${c.priceEstimateState ?? '없음'}\``);
  } else {
    L.push(`- 건수는 적지 않습니다: 실거래 공급원이 ${c.connection}이라 표시 행 수가 실제 거래 수인지 알 수 없습니다(월별 조회 실패와 구분 불가).${c.rows.length ? ` 받은 행 ${c.rows.length}개는 아래에 후보로만 둡니다.` : ''}`);
  }
  L.push(`- 규칙: ${c.rule}`, '');
  if (c.rows.length) {
    L.push('| 경로 | 종류 | matchLevel | 제외 | 계약일 | 지번(원문, 가려짐 포함) | 용도 | 거래유형 | 원문(만원) | 원 환산 | 대지㎡ | 같은 지번 문자열·면적의 취소 기록 |', '|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const r of c.rows) {
      L.push(`| \`${r.path}\` | ${r.type} | ${r.matchLevel} | ${r.comparableExclusion || '—'} | ${r.dealDate} | ${esc(r.jibun)} | ${esc(r.buildingUse || '—')} | ${esc(r.dealingGbn || '—')} | ${r.sourceDealAmountTenThousandWon.toLocaleString('en-US')} | ${r.dealAmount.toLocaleString('en-US')} | ${r.landAreaSqm || '—'} | ${r.cancelSiblings.length ? r.cancelSiblings.map((s) => `${s.dealDate} ${s.sourceDealAmountTenThousandWon.toLocaleString('en-US')}`).join(', ') : '—'} |`);
    }
    L.push('');
  }
  if (c.dropped.length) {
    L.push('뺀 행:', '');
    for (const d of c.dropped) L.push(`- \`${d.path}\` ${d.reason}: ${esc(d.detail)}`);
    L.push('');
  }
  L.push('## 5. 사람이 할 일 (요약 — 큐 파일은 P2)', '');
  L.push(`- 대표 입력 ${pkg.labelCounts[LABELS.owner].length}칸: ${pkg.labelCounts[LABELS.owner].join(', ')}`);
  L.push(`- 현장 확인 ${pkg.labelCounts[LABELS.field].length}칸: ${pkg.labelCounts[LABELS.field].join(', ')}`);
  L.push(`- 초안 확인 ${pkg.labelCounts[LABELS.draft].length}칸: ${pkg.labelCounts[LABELS.draft].join(', ')}`);
  L.push('- 해석된 지번이 맞는지 확인(주소는 카카오 첫 결과만 오므로 다건 여부를 알 수 없음). 대지면적이 필지 1개 값인지 토지대장으로 확인.');
  L.push('');
  const draftCells = pkg.cells.filter((x) => x.sentences);
  if (draftCells.length) {
    L.push('## 6. 초안 문장 검사 (S5)', '');
    if (pkg.drafts) L.push(`- 금지어(보고서 종류 \`${pkg.cells.find((x) => x.id === 'B6')?.value ?? 'unset'}\` · 검증된 비교거래 0건에서 끌어냄): ${pkg.drafts.forbidden.join(', ')}`, '');
    L.push('| 칸 | 줄 | 결과 | 문장 / 이유 |', '|---|---|---|---|');
    for (const x of draftCells) for (const st of x.sentences) {
      const body = st.status === 'kept' ? `\`${esc(st.text)}\`` : `${st.text ? `\`${esc(st.text)}\` — ` : ''}${esc((st.reasons || []).join('; '))}`;
      L.push(`| ${x.id} | ${st.lineId} | ${{ kept: '남김', rejected: '버림', skipped: '쓰지 않음' }[st.status] || st.status} | ${body} |`);
    }
    L.push('');
  }
  return `${L.join('\n')}\n`;
}
