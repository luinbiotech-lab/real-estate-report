// 2026-12-23 (G1 대표 1호): 특징·투자포인트는 1P '✓ 핵심 포인트'와 (대표 문구가 비면) 사진 위 제목으로 그대로 찍힌다.
// 제약·하자 문장이 장점처럼 인쇄되지 않도록 입력 화면에서 알려 줄 단어 목록. 판정·차단은 하지 않고 안내만 한다.
// '제한 없음'·'규제 완화'·'위험 낮음'처럼 뒤에 부정·완화가 오면 장점이므로 제외한다.
const RESTRICTIVE = /(불가능|불가|제한|규제|금지|위반|하자|누수|균열|소송|분쟁|체납|압류|가압류|경매|위험|어려움|어렵)(?!\s*(?:이|가|은|는)?\s*(?:없|완화|해제|낮|해소|적))/;

/** 제약 표현이 들어 있는 줄과 첫 단어. 줄은 1P와 같은 기준(줄바꿈)으로 나눈다. */
export function restrictiveWording(text: string | undefined | null): { word: string; line: string } | null {
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    const m = line.match(RESTRICTIVE);
    if (line && m) return { word: m[1], line };
  }
  return null;
}
