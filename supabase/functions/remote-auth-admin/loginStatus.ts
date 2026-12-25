// DA:ON remote-auth-admin — read-only "has the invited broker logged in?" check (2026-12-25).
// Default OFF: answers 404 unless ADMIN_LOGIN_STATUS_ENABLED === '1' in this function's environment.
// Platform-office OWNER only. Returns masked e-mail and four timestamps per invited user, nothing else.
// Pure module (no Deno globals) so scripts/validate-admin-login-status.mjs can run it with mocks.

export type LoginStatusProfile = {
  user_id: string;
  role: string;
  is_active: boolean;
  office_id: string | null;
};

export type LoginStatusAuthUser = {
  email?: string | null;
  invited_at?: string | null;
  confirmed_at?: string | null;
  email_confirmed_at?: string | null;
  last_sign_in_at?: string | null;
};

export type LoginStatusRow = {
  emailMasked: string;
  lastSignInAt: string | null;
  invitedAt: string | null;
  confirmedAt: string | null;
};

export type LoginStatusDeps = {
  /** Raw flag value; only the exact string '1' turns the action on. */
  flag: string | undefined;
  /** Verifies the caller's JWT with Supabase Auth (server-side getUser). Returns null when the token is missing or not valid. */
  authenticate: () => Promise<{ id: string } | null>;
  /** Caller's profile row, or null when none exists. Throws on lookup failure. */
  profileFor: (userId: string) => Promise<LoginStatusProfile | null>;
  /** True only when the office is the platform (LUIN 운영) office. Throws on lookup failure. */
  isPlatformOffice: (officeId: string) => Promise<boolean>;
  /** Auth users (service role, server side). Throws on failure. */
  listAuthUsers: () => Promise<LoginStatusAuthUser[]>;
  now?: () => number;
};

export type LoginStatusResult = { status: number; body: Record<string, unknown> };

export const LOGIN_STATUS_MAX_ROWS = 50;
export const LOGIN_STATUS_RATE_LIMIT = { windowMs: 60_000, max: 6 };

const recentCalls = new Map<string, number[]>();

/** k***@gmail.com — first character of the local part only; never the full address. */
export function maskEmail(value: string | null | undefined): string {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const at = email.lastIndexOf('@');
  if (at < 1 || at === email.length - 1) return '***';
  return `${email[0]}***@${email.slice(at + 1)}`;
}

function iso(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function rateLimited(userId: string, now: number) {
  const { windowMs, max } = LOGIN_STATUS_RATE_LIMIT;
  const calls = (recentCalls.get(userId) ?? []).filter((time) => now - time < windowMs);
  if (calls.length >= max) { recentCalls.set(userId, calls); return true; }
  calls.push(now);
  if (recentCalls.size > 1000) recentCalls.clear();
  recentCalls.set(userId, calls);
  return false;
}

/** Test hook: forget rate-limit history. */
export function resetLoginStatusRateLimit() { recentCalls.clear(); }

export async function handleLoginStatus(deps: LoginStatusDeps): Promise<LoginStatusResult> {
  // Flag off: behave as if the action does not exist. Nothing is looked up.
  if (deps.flag !== '1') return { status: 404, body: { error: 'not_found' } };
  try {
    const user = await deps.authenticate();
    if (!user || typeof user.id !== 'string' || !user.id) return { status: 401, body: { error: 'authentication_required' } };
    if (rateLimited(user.id, (deps.now ?? Date.now)())) return { status: 429, body: { error: 'rate_limited' } };

    const profile = await deps.profileFor(user.id);
    if (!profile || profile.user_id !== user.id || profile.is_active !== true || profile.role !== 'owner' || !profile.office_id) {
      return { status: 403, body: { error: 'owner_required' } };
    }
    if ((await deps.isPlatformOffice(profile.office_id)) !== true) return { status: 403, body: { error: 'platform_owner_required' } };

    const users = await deps.listAuthUsers();
    if (!Array.isArray(users)) throw new Error('auth_users_unavailable');
    const rows: LoginStatusRow[] = users
      .filter((row) => row && iso(row.invited_at))
      .map((row) => ({
        emailMasked: maskEmail(row.email),
        lastSignInAt: iso(row.last_sign_in_at),
        invitedAt: iso(row.invited_at),
        confirmedAt: iso(row.email_confirmed_at ?? row.confirmed_at),
      }))
      .sort((a, b) => String(b.invitedAt).localeCompare(String(a.invitedAt)))
      .slice(0, LOGIN_STATUS_MAX_ROWS);
    return { status: 200, body: { users: rows } };
  } catch {
    // Fail closed: no detail, no partial data, nothing logged (errors could carry request context).
    return { status: 503, body: { error: 'login_status_unavailable' } };
  }
}
