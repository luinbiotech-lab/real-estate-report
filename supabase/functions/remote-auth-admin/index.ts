// DA:ON Real Estate Platform — REMOTE AUTH administration Edge Function
// PREPARED ONLY. Deploy only to a dedicated real-estate Supabase project.
// Never deploy this function to GPS Tracker or Sports AI projects.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleLoginStatus } from './loginStatus.ts';

const LOGIN_STATUS_PER_PAGE = 200;
const LOGIN_STATUS_MAX_PAGES = 5;

type Json = Record<string, unknown>;
type AccessRole = 'owner' | 'admin' | 'editor' | 'viewer';

type ProfileRow = {
  user_id: string;
  email: string | null;
  display_name: string | null;
  role: AccessRole;
  is_active: boolean;
  office_id: string | null;
  created_at: string;
  updated_at: string;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const DAON_OWNER_BOOTSTRAP_KEY = Deno.env.get('DAON_OWNER_BOOTSTRAP_KEY') ?? '';
const AUTH_ADMIN_ALLOWED_ORIGINS = (Deno.env.get('AUTH_ADMIN_ALLOWED_ORIGINS') ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);

if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error('REMOTE AUTH admin server environment is incomplete.');
}

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function corsHeaders(origin: string | null) {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
  if (origin) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function allowedOrigin(req: Request) {
  const origin = req.headers.get('origin');
  if (!origin) return null;
  if (!AUTH_ADMIN_ALLOWED_ORIGINS.includes(origin)) {
    throw new Response(JSON.stringify({ error: 'origin_not_allowed' }), {
      status: 403,
      headers: { 'content-type': 'application/json; charset=utf-8', 'Vary': 'Origin' },
    });
  }
  return origin;
}

function json(body: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...corsHeaders(origin),
    },
  });
}

function text(value: unknown, maxLength: number) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function accessRole(value: unknown): AccessRole {
  const role = text(value, 20) as AccessRole;
  if (!['owner', 'admin', 'editor', 'viewer'].includes(role)) throw new Error('invalid_role');
  return role;
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function timingSafeEqualText(a: string, b: string) {
  const encoder = new TextEncoder();
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) diff |= left[index] ^ right[index];
  return diff === 0;
}

async function authenticatedUser(req: Request) {
  const authorization = req.headers.get('authorization') ?? '';
  if (!authorization.toLowerCase().startsWith('bearer ')) throw new Error('authentication_required');
  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await userClient.auth.getUser();
  if (error || !data.user) throw new Error('authentication_required');
  return data.user;
}

async function profileFor(userId: string) {
  const { data, error } = await admin
    .from('profiles')
    .select('user_id,email,display_name,role,is_active,office_id,created_at,updated_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data) throw new Error('profile_not_found');
  return data as ProfileRow;
}

async function requireOwner(req: Request) {
  const user = await authenticatedUser(req);
  const profile = await profileFor(user.id);
  if (!profile.is_active || profile.role !== 'owner') throw new Error('owner_required');
  // 2026-12-14 office isolation: an owner manages only accounts of their own office.
  if (!profile.office_id) throw new Error('owner_office_missing');
  return { user, profile };
}

async function requireSameOffice(owner: ProfileRow, target: ProfileRow) {
  if (!owner.office_id || target.office_id !== owner.office_id) throw new Error('profile_not_found');
}

async function activeOwnerCount(officeId?: string | null) {
  let query = admin
    .from('profiles')
    .select('user_id', { count: 'exact', head: true })
    .eq('role', 'owner')
    .eq('is_active', true);
  // undefined = every office (bootstrap check); null = accounts without an office; uuid = that office only.
  if (officeId !== undefined) query = officeId ? query.eq('office_id', officeId) : query.is('office_id', null);
  const { count, error } = await query;
  if (error) throw new Error('owner_count_failed');
  return count ?? 0;
}

async function bootstrapOwner(body: Json, req: Request, origin: string | null) {
  if (!DAON_OWNER_BOOTSTRAP_KEY || DAON_OWNER_BOOTSTRAP_KEY.length < 32) {
    throw new Error('bootstrap_key_not_configured');
  }
  const user = await authenticatedUser(req);
  const suppliedKey = text(body.bootstrapKey, 500);
  if (!suppliedKey || !timingSafeEqualText(suppliedKey, DAON_OWNER_BOOTSTRAP_KEY)) {
    throw new Error('bootstrap_forbidden');
  }
  if (await activeOwnerCount() > 0) throw new Error('bootstrap_already_completed');

  const { data: platform, error: platformError } = await admin.from('offices').select('id').eq('is_platform', true).maybeSingle();
  if (platformError || !platform) throw new Error('platform_office_missing');
  const { data, error } = await admin
    .from('profiles')
    .update({ role: 'owner', is_active: true, office_id: platform.id, updated_at: new Date().toISOString() })
    .eq('user_id', user.id)
    .select('user_id,email,display_name,role,is_active,created_at,updated_at')
    .single();
  if (error || !data) throw new Error('bootstrap_owner_failed');
  return json({ profile: data, bootstrap: 'completed' }, 200, origin);
}

function isAlreadyRegistered(error: { code?: string; status?: number; message?: string }) {
  return error.code === 'email_exists' || /already been registered/i.test(error.message ?? '');
}

async function inviteUser(body: Json, req: Request, origin: string | null) {
  const { profile: inviter } = await requireOwner(req);
  const email = text(body.email, 320).toLowerCase();
  const displayName = text(body.displayName, 120);
  const role = accessRole(body.role ?? 'viewer');
  if (!email || !email.includes('@')) throw new Error('invalid_email');

  const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
    data: displayName ? { display_name: displayName } : undefined,
  });
  // A confirmed account cannot be re-invited (GoTrue email_exists); tell the operator to resend a login link instead.
  if (error && isAlreadyRegistered(error)) throw new Error('already_registered');
  if (error || !data.user) throw new Error('invite_failed');
  // Never move an account that already belongs to another office (e.g. a re-sent invite).
  const existing = await profileFor(data.user.id);
  if (existing.office_id && existing.office_id !== inviter.office_id) throw new Error('invite_failed');

  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .update({
      display_name: displayName || data.user.email || '사용자',
      role,
      is_active: true,
      office_id: inviter.office_id,
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', data.user.id)
    .or(`office_id.is.null,office_id.eq.${inviter.office_id}`)
    .select('user_id,email,display_name,role,is_active,created_at,updated_at')
    .single();
  if (profileError || !profile) throw new Error('invite_profile_update_failed');
  return json({ profile }, 201, origin);
}

async function ensureOwnerContinuity(target: ProfileRow, nextRole: AccessRole, nextActive: boolean) {
  const removesActiveOwner = target.role === 'owner' && target.is_active && (nextRole !== 'owner' || !nextActive);
  if (removesActiveOwner && await activeOwnerCount(target.office_id) <= 1) throw new Error('last_active_owner_protected');
}

async function updateRole(body: Json, req: Request, origin: string | null) {
  const { profile: owner } = await requireOwner(req);
  const userId = text(body.userId, 80);
  if (!isUuid(userId)) throw new Error('invalid_user_id');
  const role = accessRole(body.role);
  const target = await profileFor(userId);
  await requireSameOffice(owner, target);
  await ensureOwnerContinuity(target, role, target.is_active);

  const { data, error } = await admin
    .from('profiles')
    .update({ role, updated_at: new Date().toISOString() })
    .eq('user_id', userId)
    .select('user_id,email,display_name,role,is_active,created_at,updated_at')
    .single();
  if (error || !data) throw new Error('role_update_failed');
  return json({ profile: data }, 200, origin);
}

async function setActive(body: Json, req: Request, origin: string | null) {
  const { profile: owner } = await requireOwner(req);
  const userId = text(body.userId, 80);
  if (!isUuid(userId)) throw new Error('invalid_user_id');
  if (typeof body.active !== 'boolean') throw new Error('active_must_be_boolean');
  const target = await profileFor(userId);
  await requireSameOffice(owner, target);
  await ensureOwnerContinuity(target, target.role, body.active);

  const { data, error } = await admin
    .from('profiles')
    .update({ is_active: body.active, updated_at: new Date().toISOString() })
    .eq('user_id', userId)
    .select('user_id,email,display_name,role,is_active,created_at,updated_at')
    .single();
  if (error || !data) throw new Error('active_update_failed');
  return json({ profile: data }, 200, origin);
}

// 2026-12-14 외부 중개사 시범: platform office owner creates a new office and invites its first OWNER into it.
// The new owner only ever sees that office. Nothing else changes for existing accounts.
async function createOffice(body: Json, req: Request, origin: string | null) {
  const { profile: operator } = await requireOwner(req);
  const { data: own, error: ownError } = await admin.from('offices').select('is_platform').eq('id', operator.office_id).maybeSingle();
  if (ownError || !own?.is_platform) throw new Error('platform_owner_required');
  const name = text(body.officeName, 80);
  const email = text(body.email, 320).toLowerCase();
  const displayName = text(body.displayName, 120);
  if (!name) throw new Error('office_name_required');
  if (!email || !email.includes('@')) throw new Error('invalid_email');

  // Refuse before any mail goes out if the address already has an account in some office.
  const { data: taken, error: takenError } = await admin.from('profiles').select('office_id').eq('email', email).maybeSingle();
  if (takenError) throw new Error('office_create_failed');
  if (taken?.office_id) throw new Error('email_already_in_office');

  const { data: office, error: officeError } = await admin.from('offices').insert({ name }).select('id,name,created_at').single();
  if (officeError || !office) throw new Error('office_create_failed');
  const removeOffice = async () => {
    const { error } = await admin.from('offices').delete().eq('id', office.id);
    // An empty office with no member grants nothing, but leave a trace so the operator can delete it by hand.
    if (error) console.error('create_office cleanup failed', office.id, error.message);
  };

  const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
    data: displayName ? { display_name: displayName } : undefined,
  });
  if (inviteError || !invited.user) { await removeOffice(); throw new Error('invite_failed'); }

  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .update({
      display_name: displayName || invited.user.email || '사용자',
      role: 'owner',
      is_active: true,
      office_id: office.id,
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', invited.user.id)
    .is('office_id', null)
    .select('user_id,email,display_name,role,is_active,created_at,updated_at')
    .single();
  if (profileError || !profile) { await removeOffice(); throw new Error('invite_profile_update_failed'); }
  return json({ office, profile }, 201, origin);
}

async function listProfiles(req: Request, origin: string | null) {
  const { profile: owner } = await requireOwner(req);
  const { data, error } = await admin
    .from('profiles')
    .select('user_id,email,display_name,role,is_active,created_at,updated_at')
    .eq('office_id', owner.office_id)
    .order('created_at', { ascending: true });
  if (error) throw new Error('profile_list_failed');
  return json({ profiles: data ?? [] }, 200, origin);
}

// 2026-12-25 read-only login check for invited users (pilot broker). Default OFF (404) unless
// ADMIN_LOGIN_STATUS_ENABLED === '1'. Platform-office OWNER only; masked e-mail + timestamps only. See loginStatus.ts.
async function loginStatus(req: Request, origin: string | null) {
  const result = await handleLoginStatus({
    flag: Deno.env.get('ADMIN_LOGIN_STATUS_ENABLED'),
    authenticate: async () => {
      const authorization = req.headers.get('authorization') ?? '';
      if (!authorization.toLowerCase().startsWith('bearer ')) return null;
      const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        global: { headers: { Authorization: authorization } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data, error } = await userClient.auth.getUser();
      if (error) {
        // Invalid/expired/missing token → 401. Auth outage (network, 5xx) → throw → 503.
        const status = typeof (error as { status?: unknown }).status === 'number' ? (error as { status: number }).status : 0;
        if (status >= 400 && status < 500) return null;
        throw new Error('auth_unavailable');
      }
      return data.user ? { id: data.user.id } : null;
    },
    profileFor: async (userId) => {
      const { data, error } = await admin.from('profiles').select('user_id,role,is_active,office_id').eq('user_id', userId).maybeSingle();
      if (error) throw new Error('profile_lookup_failed');
      return data ?? null;
    },
    isPlatformOffice: async (officeId) => {
      const { data, error } = await admin.from('offices').select('is_platform').eq('id', officeId).maybeSingle();
      if (error) throw new Error('office_lookup_failed');
      return data?.is_platform === true;
    },
    listAuthUsers: async () => {
      const users: Array<Record<string, unknown>> = [];
      for (let page = 1; page <= LOGIN_STATUS_MAX_PAGES; page += 1) {
        const { data, error } = await admin.auth.admin.listUsers({ page, perPage: LOGIN_STATUS_PER_PAGE });
        if (error || !data) throw new Error('auth_users_unavailable');
        users.push(...data.users);
        if (data.users.length < LOGIN_STATUS_PER_PAGE) return { users, truncated: false };
      }
      return { users, truncated: true };
    },
    listScopeProfiles: async (officeId) => {
      const { data, error } = await admin.from('profiles').select('user_id,role,office_id').or(`office_id.eq.${officeId},role.eq.owner`);
      if (error || !data) throw new Error('profile_list_failed');
      return data;
    },
  });
  return json(result.body, result.status, origin);
}

Deno.serve(async (req) => {
  let origin: string | null = null;
  try {
    origin = allowedOrigin(req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) });
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, origin);
    const body = await req.json() as Json;
    switch (body.action) {
      case 'bootstrap_owner': return await bootstrapOwner(body, req, origin);
      case 'invite_user': return await inviteUser(body, req, origin);
      case 'update_role': return await updateRole(body, req, origin);
      case 'set_active': return await setActive(body, req, origin);
      case 'list_profiles': return await listProfiles(req, origin);
      case 'create_office': return await createOffice(body, req, origin);
      case 'login_status': return await loginStatus(req, origin);
      default: return json({ error: 'unsupported_action' }, 400, origin);
    }
  } catch (reason) {
    if (reason instanceof Response) return reason;
    const message = reason instanceof Error ? reason.message : 'remote_auth_admin_error';
    const status = message === 'authentication_required' ? 401
      : /forbidden|owner_required/.test(message) ? 403
        : message === 'email_already_in_office' || message === 'already_registered' ? 409
        : /required|invalid|boolean|completed|protected|configured/.test(message) ? 400
          : 500;
    return json({ error: message }, status, origin);
  }
});
