import { useEffect, useState } from 'react';
import { AddRounded, DeleteOutlineRounded } from '@mui/icons-material';
import { Button, IconButton, TextField } from '@mui/material';
import type { LeaseRow } from '../domain/lease/leaseRoll';
import { formatManwon, summarizeLeases } from '../domain/lease/leaseRoll';

/*
 * 층별 임대차 현황 입력 (owner order 2026-12-16). Money is typed in 만원 like brokers quote it and stored in 원, the same
 * unit as the property's deposit/monthlyRent. The report prints these rows as 입력값 and the totals/yield as 산출값.
 */
const toMan = (won?: number) => (won ? String(Math.round(won / 100) / 100) : '');
const fromMan = (text: string) => { const value = Number(text.replace(/[^0-9.]/g, '')); return Number.isFinite(value) && value > 0 ? Math.round(value * 10000) : undefined; };
const toArea = (text: string) => { const value = Number(text.replace(/[^0-9.]/g, '')); return Number.isFinite(value) && value > 0 ? value : undefined; };
let nextKey = 0;
const newKey = () => `lease-${(nextKey += 1)}`;

/** Free text while typing (decimals like 150.5 survive); the number is written on blur. Re-mounts per row key. */
function NumberText({ label, initial, onCommit }: { label: string; initial: string; onCommit: (text: string) => void }) {
  const [text, setText] = useState(initial);
  return <TextField size="small" label={label} inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} onBlur={() => onCommit(text)} />;
}

export function LeaseRowsEditor({ rows, salePrice, onChange }: { rows: LeaseRow[]; salePrice: number; onChange: (rows: LeaseRow[]) => void }) {
  // Stable row keys so deleting a row never shifts another row's half-typed input into it.
  const [keys, setKeys] = useState<string[]>(() => rows.map(newKey));
  // Rows replaced from outside (e.g. a reload) resync once; until then a fixed fallback key avoids remounting every render.
  useEffect(() => { if (keys.length !== rows.length) setKeys((current) => rows.map((_, i) => current[i] ?? newKey())); }, [rows, keys.length]);
  const rowKeys = keys.length === rows.length ? keys : rows.map((_, i) => keys[i] ?? `lease-pending-${i}`);
  const update = (index: number, patch: Partial<LeaseRow>) => onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const add = () => { setKeys([...rowKeys, newKey()]); onChange([...rows, { floor: '', use: '' }]); };
  const remove = (index: number) => { setKeys(rowKeys.filter((_, i) => i !== index)); onChange(rows.filter((_, i) => i !== index)); };
  const summary = summarizeLeases(rows, {}, salePrice);
  return <section className="form-section lease-rows-editor">
    <div className="section-heading-row"><div><h2>층별 임대차 현황</h2><p>임대차계약서 기준으로 입력하세요. 금액은 만원 단위입니다. 보고서에 층별 표·합계·수익률(관리비 제외)로 표시됩니다.</p></div><Button startIcon={<AddRounded />} onClick={add}>층 추가</Button></div>
    {rows.map((row, index) => <div className="lease-row-fields" key={rowKeys[index]} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr)) 40px', gap: 8, marginBottom: 8, alignItems: 'center' }}>
      <TextField size="small" label="층" value={row.floor} onChange={(e) => update(index, { floor: e.target.value })} />
      <TextField size="small" label="용도·임차" value={row.use} onChange={(e) => update(index, { use: e.target.value })} />
      <NumberText label="면적(㎡)" initial={row.areaSqm ? String(row.areaSqm) : ''} onCommit={(text) => update(index, { areaSqm: toArea(text) })} />
      <NumberText label="보증금(만원)" initial={toMan(row.deposit)} onCommit={(text) => update(index, { deposit: fromMan(text) })} />
      <NumberText label="월세(만원)" initial={toMan(row.monthlyRent)} onCommit={(text) => update(index, { monthlyRent: fromMan(text) })} />
      <NumberText label="관리비(만원)" initial={toMan(row.maintenanceFee)} onCommit={(text) => update(index, { maintenanceFee: fromMan(text) })} />
      <TextField size="small" label="만기" placeholder="2027-06" value={row.leaseEnd ?? ''} onChange={(e) => update(index, { leaseEnd: e.target.value })} />
      <TextField size="small" label="비고" value={row.note ?? ''} onChange={(e) => update(index, { note: e.target.value })} />
      <IconButton aria-label="이 층 삭제" onClick={() => remove(index)}><DeleteOutlineRounded /></IconButton>
    </div>)}
    {summary.basis === 'rows' && <p className="lease-rows-summary">합계 보증금 {formatManwon(summary.deposit)} · 월세 {formatManwon(summary.monthlyRent)}{summary.maintenanceFee ? ` · 관리비 ${formatManwon(summary.maintenanceFee)}` : ''} · 수익률 {summary.yieldPercent === null ? '-' : `${summary.yieldPercent.toFixed(2)}%`} (월세×12 ÷ (매매가−보증금))</p>}
  </section>;
}
