const EOK = 100_000_000;

/** 4,150,000,000 → "41.5억", 12,000,000,000 → "120억". Empty when there is no price. */
export function eokShort(won: number): string {
  if (!(typeof won === 'number' && Number.isFinite(won) && won > 0)) return '';
  const value = won / EOK;
  return `${value >= 100 ? Math.round(value).toLocaleString('ko-KR') : value.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}억`;
}
