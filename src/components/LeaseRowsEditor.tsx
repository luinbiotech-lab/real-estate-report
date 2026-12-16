import { AddRounded, DeleteOutlineRounded } from '@mui/icons-material';
import { Button, IconButton, TextField } from '@mui/material';
import type { LeaseRow } from '../domain/lease/leaseRoll';
import { formatManwon, summarizeLeases } from '../domain/lease/leaseRoll';

/*
 * 층별 임대차 현황 입력 (owner order 2026-12-16). Money is typed in 만원 like brokers quote it and stored in 원, the same
 * unit as the property's deposit/monthlyRent. The report prints these rows as 입력값 and the totals/yield as 산출값.
 */
const toMan = (won?: number) => (won ? String(Math.round(won / 10000)) : '');
const fromMan = (text: string) => { const value = Number(text.replace(/[^0-9.]/g, '')); return Number.isFinite(value) && value > 0 ? Math.round(value * 10000) : undefined; };

export function LeaseRowsEditor({ rows, salePrice, onChange }: { rows: LeaseRow[]; salePrice: number; onChange: (rows: LeaseRow[]) => void }) {
  const update = (index: number, patch: Partial<LeaseRow>) => onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const summary = summarizeLeases(rows, {}, salePrice);
  return <section className="form-section lease-rows-editor">
    <div className="section-heading-row"><div><h2>층별 임대차 현황</h2><p>임대차계약서 기준으로 입력하세요. 금액은 만원 단위입니다. 보고서에 층별 표·합계·수익률(관리비 제외)로 표시됩니다.</p></div><Button startIcon={<AddRounded />} onClick={() => onChange([...rows, { floor: '', use: '' }])}>층 추가</Button></div>
    {rows.map((row, index) => <div className="lease-row-fields" key={index} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr)) 40px', gap: 8, marginBottom: 8, alignItems: 'center' }}>
      <TextField size="small" label="층" value={row.floor} onChange={(e) => update(index, { floor: e.target.value })} />
      <TextField size="small" label="용도·임차" value={row.use} onChange={(e) => update(index, { use: e.target.value })} />
      <TextField size="small" label="면적(㎡)" inputMode="decimal" defaultValue={row.areaSqm ?? ''} onBlur={(e) => { const v = Number(e.target.value); update(index, { areaSqm: Number.isFinite(v) && v > 0 ? v : undefined }); }} />
      <TextField size="small" label="보증금(만원)" inputMode="numeric" value={toMan(row.deposit)} onChange={(e) => update(index, { deposit: fromMan(e.target.value) })} />
      <TextField size="small" label="월세(만원)" inputMode="numeric" value={toMan(row.monthlyRent)} onChange={(e) => update(index, { monthlyRent: fromMan(e.target.value) })} />
      <TextField size="small" label="관리비(만원)" inputMode="numeric" value={toMan(row.maintenanceFee)} onChange={(e) => update(index, { maintenanceFee: fromMan(e.target.value) })} />
      <TextField size="small" label="만기" placeholder="2027-06" value={row.leaseEnd ?? ''} onChange={(e) => update(index, { leaseEnd: e.target.value })} />
      <TextField size="small" label="비고" value={row.note ?? ''} onChange={(e) => update(index, { note: e.target.value })} />
      <IconButton aria-label="이 층 삭제" onClick={() => onChange(rows.filter((_, i) => i !== index))}><DeleteOutlineRounded /></IconButton>
    </div>)}
    {summary.basis === 'rows' && <p className="lease-rows-summary">합계 보증금 {formatManwon(summary.deposit)} · 월세 {formatManwon(summary.monthlyRent)}{summary.maintenanceFee ? ` · 관리비 ${formatManwon(summary.maintenanceFee)}` : ''} · 수익률 {summary.yieldPercent === null ? '-' : `${summary.yieldPercent.toFixed(2)}%`} (월세×12 ÷ (매매가−보증금))</p>}
  </section>;
}
