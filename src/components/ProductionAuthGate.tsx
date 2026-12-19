import { FingerprintRounded, LockPersonRounded } from '@mui/icons-material';
import './ProductionAuthGate.css';
import { Alert, Button, CircularProgress, TextField } from '@mui/material';
import { useEffect, useState, type ReactNode } from 'react';
import { remoteAuthGateway, type AuthSession } from '../services/authProviderService';
import { REMOTE_OPERATIONAL_MODE } from '../services/operationalDataMode';
import { browserSupportsPasskey, PASSKEY_FEATURE_ENABLED, passkeyErrorMessage } from '../services/passkeyWebAuthn';
import PasskeyEnrollOffer from './PasskeyEnrollOffer';
import { parseAuthEmailLink, passwordProblem } from '../services/authEmailLink';

const REMOTE_AUTH_REQUIRED = REMOTE_OPERATIONAL_MODE || import.meta.env.VITE_REQUIRE_REMOTE_AUTH === 'true';

// Login failures in words a broker can act on; raw server text (English, status codes) is never shown.
export function loginErrorMessage(reason: unknown): string {
  const message = reason instanceof Error ? reason.message : '';
  if (/invalid login credentials|invalid_credentials|invalid_grant/i.test(message)) return '이메일 또는 비밀번호가 맞지 않습니다. 비밀번호가 기억나지 않으면 아래 \'비밀번호를 잊으셨나요?\'를 눌러 주세요.';
  if (/email not confirmed|email_not_confirmed/i.test(message)) return '아직 가입이 끝나지 않은 계정입니다. 초대 메일의 링크를 먼저 눌러 주세요.';
  if (/\(429\)|rate limit|too many/i.test(message)) return '잠시 동안 시도가 너무 많았습니다. 1분 뒤 다시 로그인해 주세요.';
  if (/failed to fetch|networkerror|load failed|network connection|offline/i.test(message)) return '인터넷 연결을 확인한 뒤 다시 로그인해 주세요.';
  if (/비활성화|profile을 찾을 수 없|user id가 없|user_banned|user is banned/i.test(message)) return '사용이 중지되었거나 등록되지 않은 계정입니다. 관리자에게 문의해 주세요.';
  if (/[가-힣]/.test(message) && !/요청 실패|REMOTE AUTH/.test(message)) return message;
  return '로그인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
}

export default function ProductionAuthGate({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [checking, setChecking] = useState(REMOTE_AUTH_REQUIRED);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [passkeyReady] = useState(() => PASSKEY_FEATURE_ENABLED && browserSupportsPasskey());
  const [offerEnroll, setOfferEnroll] = useState(false);
  // 초대·비밀번호 재설정 메일 링크로 들어온 경우: 새 비밀번호 만들기 화면.
  const [mode, setMode] = useState<'login' | 'set-password' | 'forgot'>('login');
  const [linkType, setLinkType] = useState<'invite' | 'recovery'>('invite');
  const [confirm, setConfirm] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!REMOTE_AUTH_REQUIRED) return;
    const link = parseAuthEmailLink(window.location.hash);
    if (link) window.history.replaceState(null, '', window.location.pathname + window.location.search);
    if (link?.kind === 'error') { setError(link.message); setChecking(false); return; }
    if (link?.kind === 'set-password' && remoteAuthGateway.acceptEmailLinkTokens) {
      void remoteAuthGateway.acceptEmailLinkTokens(link)
        .then(() => { setLinkType(link.linkType); setMode('set-password'); })
        .catch(() => setError('메일 링크를 확인하지 못했습니다. 관리자에게 다시 보내 달라고 요청해 주세요.'))
        .finally(() => setChecking(false));
      return;
    }
    void remoteAuthGateway.getSession()
      .then(setSession)
      .catch(() => setSession(null))
      .finally(() => setChecking(false));
  }, []);

  if (!REMOTE_AUTH_REQUIRED) return <>{children}</>;

  const signIn = async () => {
    setBusy(true); setError('');
    try {
      const next = await remoteAuthGateway.signIn(email, password);
      setSession(next);
      setPassword('');
      if (passkeyReady) setOfferEnroll(true);
    } catch (reason) {
      setSession(null);
      setError(loginErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const signInPasskey = async () => {
    setBusy(true); setError('');
    try {
      setSession(await remoteAuthGateway.signInWithPasskey());
    } catch (reason) {
      setSession(null);
      setError(passkeyErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const savePassword = async () => {
    const problem = passwordProblem(password, confirm);
    if (problem) { setError(problem); return; }
    if (!remoteAuthGateway.setPassword) return;
    setBusy(true); setError('');
    try {
      const next = await remoteAuthGateway.setPassword(password);
      setPassword(''); setConfirm(''); setMode('login'); setSession(next);
    } catch (reason) {
      setError(reason instanceof Error && /expired|만료|401|403/.test(reason.message) ? '링크 시간이 지났습니다. \'비밀번호를 잊으셨나요?\'로 새 링크를 받아 주세요.' : '비밀번호를 저장하지 못했습니다. 잠시 후 다시 해 주세요.');
    } finally { setBusy(false); }
  };

  const sendReset = async () => {
    if (!remoteAuthGateway.requestPasswordReset) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await remoteAuthGateway.requestPasswordReset(email, window.location.origin + '/');
      setNotice('비밀번호를 새로 정하는 메일을 보냈습니다. 메일함(스팸함 포함)을 확인해 주세요.');
    } catch {
      setError('메일을 보내지 못했습니다. 이메일 주소를 확인하거나 잠시 후 다시 해 주세요.');
    } finally { setBusy(false); }
  };

  if (checking) return <main className="daon-auth-screen daon-auth-loading"><CircularProgress /></main>;
  if (session) return <>{offerEnroll && <PasskeyEnrollOffer onClose={() => setOfferEnroll(false)} />}{children}</>;

  // 2026-11-18 redesign (루치오: "디자인이 최우선"): brand panel + one clear primary action, plain Korean,
  // no developer terms on the first screen. Same gate, same session rules (sessionStorage, password never stored).
  return <main className="daon-auth-screen">
    <aside className="daon-auth-brand" aria-hidden="true">
      <div className="daon-auth-brand-mark">D</div>
      <p className="daon-auth-brand-name">DA:ON ASSET</p>
      <h2 className="daon-auth-brand-title">근거로 확인하고,<br />등급으로 보여 줍니다.</h2>
      <ul className="daon-auth-brand-points">
        <li>값마다 공적서류 근거</li>
        <li>신뢰 등급 A~D</li>
        <li>1P·7P 전문 보고서</li>
      </ul>
    </aside>
    <section className="daon-auth-card" aria-labelledby="daon-auth-title">
      <div className="daon-auth-head">
        <div className="daon-auth-mark" aria-hidden="true"><LockPersonRounded /></div>
        <h1 id="daon-auth-title" className="daon-auth-title">{mode === 'set-password' ? (linkType === 'invite' ? '비밀번호 만들기' : '새 비밀번호 정하기') : mode === 'forgot' ? '비밀번호 찾기' : '운영자 로그인'}</h1>
        <p className="daon-auth-sub">{mode === 'set-password' ? '앞으로 로그인할 때 쓸 비밀번호를 정해 주세요. 8자 이상입니다.' : mode === 'forgot' ? '가입한 이메일로 비밀번호를 새로 정하는 링크를 보내 드립니다.' : '등록된 중개사·운영자 계정으로 들어갑니다.'}</p>
      </div>
      {error && <Alert severity="error" sx={{ mb: 1.5, borderRadius: '12px' }}>{error}</Alert>}
      {notice && <Alert severity="success" sx={{ mb: 1.5, borderRadius: '12px' }}>{notice}</Alert>}
      {mode === 'set-password' && <div className="daon-auth-fields">
        <TextField label="새 비밀번호" type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} fullWidth helperText="8자 이상" />
        <TextField label="새 비밀번호 확인" type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !busy) void savePassword(); }} fullWidth />
        <Button className="daon-auth-primary" variant="contained" size="large" disabled={busy || !password || !confirm} onClick={() => void savePassword()}>{busy ? '저장 중…' : '비밀번호 저장하고 시작하기'}</Button>
      </div>}
      {mode === 'forgot' && <div className="daon-auth-fields">
        <TextField label="이메일" type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} fullWidth />
        <Button className="daon-auth-primary" variant="contained" size="large" disabled={busy || !email} onClick={() => void sendReset()}>{busy ? '보내는 중…' : '링크 보내기'}</Button>
        <Button variant="text" onClick={() => { setMode('login'); setError(''); setNotice(''); }}>로그인으로 돌아가기</Button>
      </div>}
      {mode === 'login' && <>
      {passkeyReady && <div className="daon-passkey-block">
        <Button className="daon-passkey-button" variant="contained" size="large" fullWidth startIcon={<FingerprintRounded />} disabled={busy} onClick={() => void signInPasskey()}>{busy ? '확인 중…' : '얼굴·지문으로 로그인'}</Button>
        <div className="daon-auth-divider"><span>또는 이메일로 로그인</span></div>
      </div>}
      <div className="daon-auth-fields">
        <TextField label="이메일" type="email" autoComplete="username webauthn" value={email} onChange={(event) => setEmail(event.target.value)} fullWidth />
        <TextField label="비밀번호" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && email && password && !busy) void signIn(); }} fullWidth />
        <Button className={passkeyReady ? 'daon-auth-secondary' : 'daon-auth-primary'} variant={passkeyReady ? 'outlined' : 'contained'} size="large" disabled={busy || !email || !password} onClick={() => void signIn()}>{busy ? '로그인 확인 중…' : '로그인'}</Button>
        <Button variant="text" size="small" onClick={() => { setMode('forgot'); setError(''); setNotice(''); }}>비밀번호를 잊으셨나요?</Button>
      </div>
      </>}
      <p className="daon-auth-foot">비밀번호는 저장하지 않습니다. 새로고침해도 로그인이 유지되고, 탭을 닫으면 자동으로 로그아웃됩니다.</p>
    </section>
  </main>;
}
