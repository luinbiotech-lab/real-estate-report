/**
 * Supabase Auth 메일 링크(초대·비밀번호 재설정)가 돌려주는 주소 조각(#...)을 읽는다.
 * 성공: #access_token=..&refresh_token=..&expires_in=..&type=invite|recovery
 * 실패: #error=access_denied&error_code=otp_expired&error_description=...
 */
export type EmailLinkResult =
  | { kind: 'set-password'; linkType: 'invite' | 'recovery'; accessToken: string; refreshToken: string; expiresIn?: number }
  | { kind: 'error'; code: string; message: string }
  | null;

export function parseAuthEmailLink(hash: string): EmailLinkResult {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!raw) return null;
  const p = new URLSearchParams(raw);
  const error = p.get('error_code') || p.get('error');
  if (error) {
    const expired = /otp_expired|expired/i.test(`${error} ${p.get('error_description') ?? ''}`);
    return { kind: 'error', code: error, message: expired ? '메일 링크가 만료됐습니다. 관리자에게 다시 보내 달라고 하거나, 아래 \'비밀번호를 잊으셨나요?\'로 새 링크를 받아 주세요.' : '메일 링크를 확인하지 못했습니다. 관리자에게 다시 보내 달라고 요청해 주세요.' };
  }
  const type = p.get('type');
  const accessToken = p.get('access_token') ?? '';
  const refreshToken = p.get('refresh_token') ?? '';
  if ((type === 'invite' || type === 'recovery') && accessToken && refreshToken) {
    const e = Number(p.get('expires_in'));
    return { kind: 'set-password', linkType: type, accessToken, refreshToken, expiresIn: Number.isFinite(e) && e > 0 ? e : undefined };
  }
  return null;
}

/** 새 비밀번호 규칙: 8자 이상, 두 칸 일치. 문제 없으면 빈 문자열. */
export function passwordProblem(password: string, confirm: string): string {
  if (password.length < 8) return '비밀번호는 8자 이상으로 정해 주세요.';
  if (password.length > 72) return '비밀번호는 72자 이하로 정해 주세요.';
  if (password !== confirm) return '두 칸의 비밀번호가 서로 다릅니다.';
  return '';
}
