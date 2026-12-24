import { Alert, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { ONE_PAGE_MISSING_ASKING_PRICE_WARNING, REPORT_BLANK_HIDE_NOTICE, REPORT_REQUIRED_NOTICE, blankFieldsSummary, requiredBlankFields, type ReportBlankField } from '../../domain/professionalReport/reportBlankFields';

/*
 * Pre-publish check for blank report fields (owner decision 2026-10-30): ask whether the values will be entered first;
 * only an explicit "숨김 처리하고 계속" publishes with the blank fields hidden. Rendered outside the printable area.
 */
export function ReportBlankFieldsDialog({ open, fields, actionLabel, priceWarning = '', onEnterValues, onContinue, onClose }: {
  open: boolean;
  /** 1P only: asking price (by trade type) blank while the calculated 공시지가 토지가액 leads the price band (2026-12-24). */
  priceWarning?: string;
  fields: ReportBlankField[];
  actionLabel: string;
  onEnterValues: () => void;
  onContinue: () => void;
  onClose: () => void;
}) {
  const required = requiredBlankFields(fields);
  const long = fields.filter((field) => field.tooLong);
  const optional = fields.filter((field) => !field.required && !field.tooLong);
  const blankCount = required.length + optional.length;
  return <Dialog open={open} onClose={onClose} aria-labelledby="report-blank-fields-title" fullWidth maxWidth="sm">
    <DialogTitle id="report-blank-fields-title">{blankCount ? `입력되지 않은 항목이 ${blankCount}개 있습니다` : long.length ? `1P에서 잘리는 문구가 ${long.length}개 있습니다` : '1P 가격 표시를 확인해 주세요'}</DialogTitle>
    <DialogContent>
      {priceWarning && <Alert severity="error" sx={{ mb: 1.5 }} data-testid="report-asking-price-misread"><b>{priceWarning}</b>{priceWarning === ONE_PAGE_MISSING_ASKING_PRICE_WARNING ? ' 「값 입력하러 가기」로 희망매매가를 입력하거나, 확인 후 그대로 계속할 수 있습니다.' : ' 확인 후 그대로 계속할 수 있습니다.'}</Alert>}
      {required.length > 0 && <>
        <Alert severity="warning" sx={{ mb: 1.5 }} data-testid="report-required-fields"><b>주의 — 필수 항목 {required.length}개 미입력.</b> {REPORT_REQUIRED_NOTICE}</Alert>
        <Stack direction="row" useFlexGap flexWrap="wrap" gap={0.75} sx={{ mb: 1.5 }}>
          {required.map((field) => <Chip key={field.key} size="small" color="error" label={`필수 · ${field.label}`} />)}
        </Stack>
      </>}
      {optional.length > 0 && <>
        <Typography variant="body2" sx={{ mb: 1.5 }}>아래 항목의 값을 지금 입력하시겠습니까? 입력하지 않고 계속하면 이 항목들은 리포트에 표시되지 않고, 남은 항목이 앞으로 당겨져 빈 칸 없이 배치됩니다.</Typography>
        <Stack direction="row" useFlexGap flexWrap="wrap" gap={0.75} data-testid="report-blank-fields-list">
          {optional.map((field) => <Chip key={field.key} size="small" variant="outlined" label={`${field.group} · ${field.label}`} />)}
        </Stack>
        <Alert severity="info" sx={{ mt: 2 }}>{REPORT_BLANK_HIDE_NOTICE}</Alert>
      </>}
      {long.length > 0 && <Alert severity="warning" sx={{ mt: blankCount ? 2 : 0 }} data-testid="report-long-fields">
        <b>1P에서 잘리는 문구 {long.length}개:</b> {blankFieldsSummary(long)}. 원문은 바꾸지 않고 두 줄까지만 인쇄됩니다. 물건 수정의 「1P 짧은 표시 문구」에 확인한 짧은 문구를 입력하면 잘리지 않습니다.
      </Alert>}
    </DialogContent>
    {/* 휴대폰(좁은 화면): 버튼 3개가 한 줄에 끼어 '값 입력하러 가기'가 세 줄로 접히던 문제(2026-12-23 실측) → 세로로 꽉 차게, 저장 버튼이 맨 위 */}
    <DialogActions sx={{ '@media (max-width:600px)': { flexDirection: 'column-reverse', alignItems: 'stretch', gap: 1, '& > :not(style) ~ :not(style)': { ml: 0 } } }}>
      <Button onClick={onClose}>취소</Button>
      {/* Warning-only case (e.g. lease with deposit/rent entered): entering values is no fix, so no input button. */}
      {(blankCount > 0 || long.length > 0) && <Button variant={required.length ? 'contained' : 'outlined'} onClick={onEnterValues}>값 입력하러 가기</Button>}
      <Button variant={required.length ? 'outlined' : 'contained'} color={required.length ? 'warning' : 'primary'} onClick={onContinue} data-testid="report-blank-fields-continue">{required.length || priceWarning ? '주의사항 확인, ' : ''}{blankCount ? '숨김 처리하고 ' : '그대로 '}{actionLabel}</Button>
    </DialogActions>
  </Dialog>;
}

/** Persistent notice next to the report (never inside the printable sheet). */
export function ReportBlankFieldsNotice({ fields: allFields, acknowledged, className, priceWarning = '' }: { fields: ReportBlankField[]; acknowledged: boolean; className?: string; priceWarning?: string }) {
  const priceNotice = priceWarning && <Alert severity={acknowledged ? 'info' : 'error'} className={className} data-testid="report-asking-price-misread-notice">
    {acknowledged ? '주의사항 확인됨 — ' : '주의 — '}{priceWarning}
  </Alert>;
  return <>{priceNotice}<ReportBlankFieldsNoticeBody fields={allFields} acknowledged={acknowledged} className={className} /></>;
}

function ReportBlankFieldsNoticeBody({ fields: allFields, acknowledged, className }: { fields: ReportBlankField[]; acknowledged: boolean; className?: string }) {
  const fields = allFields.filter((field) => !field.tooLong);
  const long = allFields.filter((field) => field.tooLong);
  if (!fields.length && long.length) return <Alert severity={acknowledged ? 'info' : 'warning'} className={className} data-testid="report-long-fields-notice">
    {acknowledged ? '확인됨 — ' : ''}1P에서 잘리는 문구: {blankFieldsSummary(long)}. 「1P 짧은 표시 문구」에 입력하면 잘리지 않습니다.
  </Alert>;
  if (!fields.length) return null;
  const required = requiredBlankFields(fields);
  if (required.length) return <Alert severity={acknowledged ? 'info' : 'error'} className={className} data-testid="report-blank-fields-notice">
    {acknowledged ? '주의사항 확인됨 — ' : '주의 — '}필수 항목 미입력: {blankFieldsSummary(required)}. 그 외 입력되지 않은 항목 {fields.length - required.length}개. {REPORT_BLANK_HIDE_NOTICE}
  </Alert>;
  return <Alert severity={acknowledged ? 'info' : 'warning'} className={className} data-testid="report-blank-fields-notice">
    {acknowledged ? '확인됨 — ' : `입력되지 않은 항목 ${fields.length}개: `}{blankFieldsSummary(fields)}. {REPORT_BLANK_HIDE_NOTICE}
  </Alert>;
}
