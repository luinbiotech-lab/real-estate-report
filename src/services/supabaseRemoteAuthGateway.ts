import type { AccessRole } from './accessControlService';
import type { AuthSession, InvitedLoginStatus, RemoteAuthGateway } from './authProviderService';
import { requireBrowserSafeSupabaseKey } from './supabaseBrowserCredential';
import {
  browserSupportsPasskey,
  decodeCreationOptions,
  decodeRequestOptions,
  encodeAuthenticationCredential,
  encodeRegistrationCredential,
} from './passkeyWebAuthn';

export interface RemoteAuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt?: number;
}

export interface RemoteAuthTokenStore {
  get(): Promise<RemoteAuthTokens | null>;
  set(tokens: RemoteAuthTokens): Promise<void>;
  clear(): Promise<void>;
}

export interface RemoteAuthProfile extends AuthSession {
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface SupabaseRemoteAuthGatewayConfig {
  projectUrl: string;
  anonKey: string;
  tokenStore?: RemoteAuthTokenStore;
  fetchImpl?: typeof fetch;
  adminFunctionName?: string;
}

interface JsonObject { [key: string]: unknown }

class MemoryRemoteAuthTokenStore implements RemoteAuthTokenStore {
  private tokens: RemoteAuthTokens | null = null;
  async get() { return this.tokens ? { ...this.tokens } : null; }
  async set(tokens: RemoteAuthTokens) { this.tokens = { ...tokens }; }
  async clear() { this.tokens = null; }
}

export function createMemoryRemoteAuthTokenStore(): RemoteAuthTokenStore {
  return new MemoryRemoteAuthTokenStore();
}

const REMOTE_AUTH_SESSION_STORAGE_KEY = 'daon.remote-auth.tokens.v1';

class BrowserSessionRemoteAuthTokenStore implements RemoteAuthTokenStore {
  constructor(private readonly storage: Storage, private readonly key = REMOTE_AUTH_SESSION_STORAGE_KEY) {}

  async get(): Promise<RemoteAuthTokens | null> {
    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) return null;
      const value = JSON.parse(raw) as Partial<RemoteAuthTokens>;
      if (typeof value.accessToken !== 'string' || typeof value.refreshToken !== 'string' || !value.accessToken || !value.refreshToken) {
        this.storage.removeItem(this.key);
        return null;
      }
      return {
        accessToken: value.accessToken,
        refreshToken: value.refreshToken,
        expiresAt: typeof value.expiresAt === 'number' ? value.expiresAt : undefined,
      };
    } catch {
      try { this.storage.removeItem(this.key); } catch { /* storage may be unavailable */ }
      return null;
    }
  }

  async set(tokens: RemoteAuthTokens): Promise<void> {
    this.storage.setItem(this.key, JSON.stringify(tokens));
  }

  async clear(): Promise<void> {
    this.storage.removeItem(this.key);
  }
}

function browserSessionStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    const storage = window.sessionStorage;
    const probe = '__daon_auth_storage_probe__';
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return storage;
  } catch {
    return null;
  }
}

export function createBrowserSessionRemoteAuthTokenStore(): RemoteAuthTokenStore {
  const storage = browserSessionStorage();
  return storage ? new BrowserSessionRemoteAuthTokenStore(storage) : createMemoryRemoteAuthTokenStore();
}

function cleanProjectUrl(value: string) {
  const trimmed = value.trim().replace(/\/+$/, '');
  if (!trimmed) throw new Error('Supabase project URL이 필요합니다.');
  const url = new URL(trimmed);
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error('Supabase project URL은 HTTPS여야 합니다. localhost만 HTTP를 허용합니다.');
  if (url.username || url.password || url.search || url.hash) throw new Error('Supabase project URL에 credential/query/hash를 포함할 수 없습니다.');
  return url.origin;
}

function jsonObject(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {};
}

function role(value: unknown): AccessRole {
  return value === 'owner' || value === 'admin' || value === 'editor' || value === 'viewer' ? value : 'viewer';
}

function profileToSession(row: JsonObject): RemoteAuthProfile {
  const active = row.is_active === true;
  return {
    userId: String(row.user_id ?? ''),
    email: typeof row.email === 'string' ? row.email : undefined,
    displayName: typeof row.display_name === 'string' ? row.display_name : undefined,
    role: role(row.role),
    active,
    createdAt: typeof row.created_at === 'string' ? row.created_at : undefined,
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : undefined,
  };
}

function tokenResponse(value: unknown): RemoteAuthTokens {
  const row = jsonObject(value);
  const accessToken = typeof row.access_token === 'string' ? row.access_token : '';
  const refreshToken = typeof row.refresh_token === 'string' ? row.refresh_token : '';
  if (!accessToken || !refreshToken) throw new Error('REMOTE AUTH token 응답이 올바르지 않습니다.');
  const expiresIn = typeof row.expires_in === 'number' ? row.expires_in : undefined;
  return {
    accessToken,
    refreshToken,
    expiresAt: expiresIn ? Date.now() + expiresIn * 1000 : undefined,
  };
}

export class SupabaseRemoteAuthGateway implements RemoteAuthGateway {
  private readonly projectUrl: string;
  private readonly anonKey: string;
  private readonly tokenStore: RemoteAuthTokenStore;
  private readonly fetchImpl: typeof fetch;
  private readonly adminFunctionName: string;

  constructor(config: SupabaseRemoteAuthGatewayConfig) {
    this.projectUrl = cleanProjectUrl(config.projectUrl);
    this.anonKey = requireBrowserSafeSupabaseKey(config.anonKey);
    this.tokenStore = config.tokenStore ?? createBrowserSessionRemoteAuthTokenStore();
    this.fetchImpl = config.fetchImpl ?? ((input, init) => window.fetch(input, init));
    this.adminFunctionName = config.adminFunctionName?.trim() || 'remote-auth-admin';
    if (!/^[A-Za-z0-9_-]+$/.test(this.adminFunctionName)) throw new Error('유효하지 않은 Auth admin function name입니다.');
  }

  private async request(path: string, init: RequestInit = {}, accessToken?: string) {
    const headers = new Headers(init.headers);
    headers.set('apikey', this.anonKey);
    headers.set('Content-Type', 'application/json');
    if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
    const response = await this.fetchImpl(`${this.projectUrl}${path}`, { ...init, headers, cache: 'no-store' });
    const text = await response.text();
    let payload: unknown = undefined;
    if (text) {
      try { payload = JSON.parse(text); } catch { payload = text; }
    }
    if (!response.ok) {
      const row = jsonObject(payload);
      const code = typeof row.error_code === 'string' ? row.error_code : '';
      const detail = typeof row.error_description === 'string' ? row.error_description
        : typeof row.msg === 'string' ? row.msg
          : typeof row.error === 'string' ? row.error
            : typeof row.message === 'string' ? row.message
              : '';
      throw new Error(`REMOTE AUTH 요청 실패 (${response.status})${detail ? `: ${detail}` : ''}${code && code !== detail ? ` [${code}]` : ''}`);
    }
    return payload;
  }

  private async refresh(tokens: RemoteAuthTokens) {
    const payload = await this.request('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      body: JSON.stringify({ refresh_token: tokens.refreshToken }),
    });
    const next = tokenResponse(payload);
    await this.tokenStore.set(next);
    return next;
  }

  private async userIdFor(tokens: RemoteAuthTokens) {
    try {
      const payload = jsonObject(await this.request('/auth/v1/user', { method: 'GET' }, tokens.accessToken));
      return { userId: String(payload.id ?? ''), tokens };
    } catch {
      const refreshed = await this.refresh(tokens);
      const payload = jsonObject(await this.request('/auth/v1/user', { method: 'GET' }, refreshed.accessToken));
      return { userId: String(payload.id ?? ''), tokens: refreshed };
    }
  }

  private async loadProfile(userId: string, accessToken: string): Promise<RemoteAuthProfile> {
    if (!userId) throw new Error('REMOTE AUTH user id가 없습니다.');
    const params = new URLSearchParams({
      select: 'user_id,email,display_name,role,is_active,created_at,updated_at',
      user_id: `eq.${userId}`,
      limit: '1',
    });
    const payload = await this.request(`/rest/v1/profiles?${params.toString()}`, { method: 'GET' }, accessToken);
    const rows = Array.isArray(payload) ? payload.map(jsonObject) : [];
    if (!rows.length) throw new Error('REMOTE AUTH profile을 찾을 수 없습니다.');
    const profile = profileToSession(rows[0]);
    if (!profile.active) throw new Error('비활성화된 REMOTE AUTH 사용자입니다.');
    return profile;
  }

  async getSession(): Promise<AuthSession | null> {
    const stored = await this.tokenStore.get();
    if (!stored) return null;
    try {
      const resolved = await this.userIdFor(stored);
      return await this.loadProfile(resolved.userId, resolved.tokens.accessToken);
    } catch {
      await this.tokenStore.clear();
      return null;
    }
  }

  async acceptEmailLinkTokens(tokens: { accessToken: string; refreshToken: string; expiresIn?: number }) {
    if (!tokens.accessToken || !tokens.refreshToken) throw new Error('메일 링크 정보가 올바르지 않습니다.');
    await this.tokenStore.set({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt: tokens.expiresIn ? Date.now() + tokens.expiresIn * 1000 : undefined });
  }

  async setPassword(password: string): Promise<AuthSession> {
    const stored = await this.tokenStore.get();
    if (!stored) throw new Error('메일 링크로 다시 들어와 주세요.');
    const resolved = await this.userIdFor(stored);
    await this.request('/auth/v1/user', { method: 'PUT', body: JSON.stringify({ password }) }, resolved.tokens.accessToken);
    return this.loadProfile(resolved.userId, resolved.tokens.accessToken);
  }

  async requestPasswordReset(email: string, redirectTo: string) {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail.includes('@')) throw new Error('이메일을 입력하세요.');
    await this.request(`/auth/v1/recover?redirect_to=${encodeURIComponent(redirectTo)}`, { method: 'POST', body: JSON.stringify({ email: normalizedEmail }) });
  }

  async signIn(email: string, password: string): Promise<AuthSession> {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) throw new Error('이메일과 비밀번호를 입력하세요.');
    const payload = await this.request('/auth/v1/token?grant_type=password', {
      method: 'POST',
      body: JSON.stringify({ email: normalizedEmail, password }),
    });
    const tokens = tokenResponse(payload);
    await this.tokenStore.set(tokens);
    try {
      const response = jsonObject(payload);
      const user = jsonObject(response.user);
      const userId = String(user.id ?? '');
      return await this.loadProfile(userId, tokens.accessToken);
    } catch (error) {
      await this.tokenStore.clear();
      throw error;
    }
  }

  /**
   * Passkey sign-in (Face ID / Touch ID / Windows Hello / fingerprint / PIN).
   * Uses Supabase Auth native passkey endpoints; same profile/active checks as password sign-in.
   */
  async signInWithPasskey(): Promise<AuthSession> {
    if (!browserSupportsPasskey()) throw new Error('이 브라우저는 패스키를 지원하지 않습니다.');
    const start = jsonObject(await this.request('/auth/v1/passkeys/authentication/options', { method: 'POST', body: '{}' }));
    const challengeId = typeof start.challenge_id === 'string' ? start.challenge_id : '';
    if (!challengeId) throw new Error('패스키 서버 응답에 challenge_id가 없습니다.');
    const credential = await navigator.credentials.get({ publicKey: decodeRequestOptions(start.options) });
    if (!credential) throw new Error('패스키 확인이 취소되었습니다.');
    const payload = await this.request('/auth/v1/passkeys/authentication/verify', {
      method: 'POST',
      body: JSON.stringify({ challenge_id: challengeId, credential: encodeAuthenticationCredential(credential as PublicKeyCredential) }),
    });
    const tokens = tokenResponse(payload);
    await this.tokenStore.set(tokens);
    try {
      const user = jsonObject(jsonObject(payload).user);
      const userId = String(user.id ?? '') || (await this.userIdFor(tokens)).userId;
      return await this.loadProfile(userId, tokens.accessToken);
    } catch (error) {
      await this.tokenStore.clear();
      throw error;
    }
  }

  /** Register a passkey on this device for the currently signed-in user. Password stays valid. */
  async registerPasskey(): Promise<{ id: string; friendlyName?: string }> {
    if (!browserSupportsPasskey()) throw new Error('이 브라우저는 패스키를 지원하지 않습니다.');
    const stored = await this.tokenStore.get();
    if (!stored) throw new Error('먼저 이메일·비밀번호로 로그인해 주세요.');
    const resolved = await this.userIdFor(stored);
    const start = jsonObject(await this.request('/auth/v1/passkeys/registration/options', { method: 'POST', body: '{}' }, resolved.tokens.accessToken));
    const challengeId = typeof start.challenge_id === 'string' ? start.challenge_id : '';
    if (!challengeId) throw new Error('패스키 서버 응답에 challenge_id가 없습니다.');
    const credential = await navigator.credentials.create({ publicKey: decodeCreationOptions(start.options) });
    if (!credential) throw new Error('패스키 등록이 취소되었습니다.');
    const payload = jsonObject(await this.request('/auth/v1/passkeys/registration/verify', {
      method: 'POST',
      body: JSON.stringify({ challenge_id: challengeId, credential: encodeRegistrationCredential(credential as PublicKeyCredential) }),
    }, resolved.tokens.accessToken));
    return { id: String(payload.id ?? ''), friendlyName: typeof payload.friendly_name === 'string' ? payload.friendly_name : undefined };
  }

  async signOut(): Promise<void> {
    const tokens = await this.tokenStore.get();
    try {
      if (tokens?.accessToken) await this.request('/auth/v1/logout', { method: 'POST', body: '{}' }, tokens.accessToken);
    } finally {
      await this.tokenStore.clear();
    }
  }

  private async adminAction(body: JsonObject) {
    const stored = await this.tokenStore.get();
    if (!stored) throw new Error('REMOTE AUTH 로그인이 필요합니다.');
    const resolved = await this.userIdFor(stored);
    return this.request(`/functions/v1/${this.adminFunctionName}`, {
      method: 'POST',
      body: JSON.stringify(body),
    }, resolved.tokens.accessToken);
  }

  async inviteUser(email: string, roleValue: AccessRole, displayName?: string): Promise<void> {
    await this.adminAction({ action: 'invite_user', email: email.trim().toLowerCase(), role: roleValue, displayName: displayName?.trim() ?? '' });
  }

  async createOffice(officeName: string, email: string, displayName?: string): Promise<void> {
    await this.adminAction({ action: 'create_office', officeName: officeName.trim(), email: email.trim().toLowerCase(), displayName: displayName?.trim() ?? '' });
  }

  async loginStatus(): Promise<{ users: InvitedLoginStatus[]; truncated: boolean }> {
    const payload = jsonObject(await this.adminAction({ action: 'login_status' }));
    const text = (value: unknown) => (typeof value === 'string' && value ? value : null);
    const users = Array.isArray(payload.users) ? payload.users.map((row) => {
      const item = jsonObject(row);
      return { emailMasked: text(item.emailMasked) ?? '***', lastSignInAt: text(item.lastSignInAt), invitedAt: text(item.invitedAt), confirmedAt: text(item.confirmedAt) };
    }) : [];
    return { users, truncated: payload.truncated === true };
  }

  async updateRole(userId: string, roleValue: AccessRole): Promise<void> {
    await this.adminAction({ action: 'update_role', userId, role: roleValue });
  }

  async setActive(userId: string, active: boolean): Promise<void> {
    await this.adminAction({ action: 'set_active', userId, active });
  }

  async bootstrapOwner(bootstrapKey: string): Promise<RemoteAuthProfile> {
    const payload = jsonObject(await this.adminAction({ action: 'bootstrap_owner', bootstrapKey }));
    return profileToSession(jsonObject(payload.profile));
  }

  async listProfiles(): Promise<RemoteAuthProfile[]> {
    const payload = jsonObject(await this.adminAction({ action: 'list_profiles' }));
    return Array.isArray(payload.profiles) ? payload.profiles.map((row) => profileToSession(jsonObject(row))) : [];
  }

  async getAccessToken(): Promise<string | null> {
    const tokens = await this.tokenStore.get();
    if (!tokens) return null;
    try {
      const resolved = await this.userIdFor(tokens);
      return resolved.tokens.accessToken;
    } catch {
      await this.tokenStore.clear();
      return null;
    }
  }

  async getActorId(): Promise<string | null> {
    const tokens = await this.tokenStore.get();
    if (!tokens) return null;
    try {
      const resolved = await this.userIdFor(tokens);
      return resolved.userId || null;
    } catch {
      await this.tokenStore.clear();
      return null;
    }
  }
}

export function createSupabaseRemoteAuthGateway(config: SupabaseRemoteAuthGatewayConfig) {
  return new SupabaseRemoteAuthGateway(config);
}
