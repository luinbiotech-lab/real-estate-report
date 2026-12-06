import { useCallback, useEffect, useState, type RefObject } from 'react';
import { describeReportLayoutIssues, fitReportLayout } from '../domain/professionalReport/reportLayoutFit';
import type { ReportRenderPayload } from '../render/reportRenderPayload';
import { buildReportPdfRequest, ReportPdfError, requestReportPdf, saveReportPdf } from '../services/reportPdfService';

export type FixedPdfState =
  | { phase: 'idle' }
  | { phase: 'working' }
  | { phase: 'done'; pages: number; warning: string }
  | { phase: 'error'; message: string }
  /** Text is cut somewhere in the report: neither PDF nor browser print is allowed until the text is fixed. */
  | { phase: 'blocked'; message: string };

/**
 * "PDF 저장" for the 1P and detail report (2026-11-16): the fixed server engine prints the report, never this device's
 * print dialog, so the PDF is the same on every phone and PC. The browser print stays only as a labelled fallback.
 */
export function useFixedReportPdf(contentRef: RefObject<HTMLElement | null>, buildBase: () => Omit<ReportRenderPayload, 'images'> | null, fileName: string) {
  const [state, setState] = useState<FixedPdfState>({ phase: 'idle' });
  /** Re-fits the on-screen report and returns false (and shows where to fix) when any text is still cut. */
  const checkLayout = useCallback(() => {
    if (!contentRef.current) return false;
    const issues = fitReportLayout(contentRef.current);
    if (!issues.length) return true;
    setState({ phase: 'blocked', message: describeReportLayoutIssues(issues) });
    return false;
  }, [contentRef]);
  const save = useCallback(async () => {
    const base = buildBase();
    if (!base || !contentRef.current) { setState({ phase: 'error', message: '보고서가 아직 준비되지 않았습니다.' }); return; }
    if (!checkLayout()) return;
    setState({ phase: 'working' });
    try {
      const { body, failed } = await buildReportPdfRequest(contentRef.current, base);
      const { blob, pages, brokenImages } = await requestReportPdf(body);
      saveReportPdf(blob, fileName);
      const missing = failed.length + brokenImages;
      setState({ phase: 'done', pages, warning: missing ? `사진 ${missing}개를 PDF에 넣지 못해 빈 칸으로 표시했습니다.` : '' });
    } catch (error) {
      if (error instanceof ReportPdfError && error.code === 'LAYOUT_OVERFLOW') setState({ phase: 'blocked', message: error.message });
      else setState({ phase: 'error', message: error instanceof ReportPdfError ? error.message : 'PDF를 만들지 못했습니다.' });
    }
  }, [buildBase, checkLayout, contentRef, fileName]);
  /** Browser print goes through the same guard: it never prints cut text either. */
  const guardPrint = useCallback((print: () => void) => { if (checkLayout()) print(); }, [checkLayout]);
  return { state, save, guardPrint, reset: () => setState({ phase: 'idle' }) };
}

/** Fits the on-screen report once its fonts have loaded, so the preview shows the same layout the PDF prints. */
export function useReportLayoutFit(contentRef: RefObject<HTMLElement | null>, contentKey: unknown) {
  useEffect(() => {
    let cancelled = false;
    const run = () => { if (!cancelled && contentRef.current) fitReportLayout(contentRef.current); };
    const frame = requestAnimationFrame(run);
    void document.fonts?.ready.then(() => requestAnimationFrame(run));
    return () => { cancelled = true; cancelAnimationFrame(frame); };
  }, [contentRef, contentKey]);
}
