/*
 * 임대차 현황·수익률 (owner order 2026-12-16: "두 자료를 보고 다온에 없는 보고서 내용이 있으면 추가"). The office PPT
 * had a per-floor rent table and a yield; DA:ON had neither. Values are broker input (입력값); totals and yield are
 * calculations (산출) and always print their formula. Yield excludes 관리비 by default (관리비 is a cost pass-through,
 * not rent income) — the office PPT's 1.47% included it, the rent-only figure is the common basis.
 */
export interface LeaseRow {
  floor: string;
  use: string;
  areaSqm?: number;
  deposit?: number;
  monthlyRent?: number;
  maintenanceFee?: number;
  leaseEnd?: string;
  note?: string;
}

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);

export function normalizeLeaseRows(rows: unknown): LeaseRow[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((row): row is LeaseRow => Boolean(row) && typeof row === 'object')
    .map((row) => ({
      floor: String(row.floor ?? '').trim(), use: String(row.use ?? '').trim(),
      areaSqm: num(row.areaSqm) || undefined, deposit: num(row.deposit) || undefined,
      monthlyRent: num(row.monthlyRent) || undefined, maintenanceFee: num(row.maintenanceFee) || undefined,
      leaseEnd: String(row.leaseEnd ?? '').trim() || undefined, note: String(row.note ?? '').trim() || undefined,
    }))
    .filter((row) => row.floor || row.use || row.areaSqm || row.deposit || row.monthlyRent || row.maintenanceFee || row.leaseEnd || row.note);
}

export interface LeaseSummary {
  rows: LeaseRow[];
  deposit: number;
  monthlyRent: number;
  maintenanceFee: number;
  /** 'rows' = summed from the table; 'property' = the property's single deposit/rent fields (no table). */
  basis: 'rows' | 'property' | 'none';
  /** Annual rent ÷ (sale price − deposit) × 100, rent only. null when it cannot be computed. */
  yieldPercent: number | null;
  yieldFormula: string;
}

export function summarizeLeases(rows: LeaseRow[], fallback: { deposit?: number; monthlyRent?: number }, salePrice?: number | null): LeaseSummary {
  const clean = normalizeLeaseRows(rows);
  const fromRows = clean.length > 0;
  const deposit = fromRows ? clean.reduce((sum, row) => sum + num(row.deposit), 0) : num(fallback.deposit);
  const monthlyRent = fromRows ? clean.reduce((sum, row) => sum + num(row.monthlyRent), 0) : num(fallback.monthlyRent);
  const maintenanceFee = fromRows ? clean.reduce((sum, row) => sum + num(row.maintenanceFee), 0) : 0;
  const price = num(salePrice);
  const equity = price - deposit;
  const yieldPercent = monthlyRent > 0 && price > 0 && equity > 0 ? Math.round((monthlyRent * 12 / equity) * 10000) / 100 : null;
  return {
    rows: clean, deposit, monthlyRent, maintenanceFee,
    basis: fromRows ? 'rows' : (deposit || monthlyRent ? 'property' : 'none'),
    yieldPercent,
    yieldFormula: '월세 합계×12 ÷ (매매가 − 보증금 합계), 관리비 제외',
  };
}

/** 2,800,000 → '280만', 240,000,000 → '2억 4,000만'. */
export function formatManwon(value: number | undefined | null): string {
  const won = num(value);
  if (!won) return '-';
  const man = Math.round(won / 10000);
  const eok = Math.floor(man / 10000); const rest = man % 10000;
  if (eok && rest) return `${eok}억 ${rest.toLocaleString('ko-KR')}만`;
  if (eok) return `${eok}억`;
  return `${man.toLocaleString('ko-KR')}만`;
}
