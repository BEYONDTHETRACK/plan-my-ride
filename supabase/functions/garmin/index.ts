import { createClient } from 'npm:@supabase/supabase-js@2';

// Liaison Garmin Connect (22/12/2026). Secrets : GARMIN_CLIENT_ID, GARMIN_CLIENT_SECRET (posés par Antoine dans Supabase).
// OAuth2 PKCE : le vérificateur reste côté serveur (table garmin_pending), le secret ne sort jamais d'ici.
// POST { action: 'status' }            (jeton utilisateur) → { ok, configured, linked, linked_at }
// POST { action: 'start', return_to? } (jeton utilisateur) → { ok, url } : adresse Garmin où envoyer l'utilisateur
// POST { action: 'exchange', code, state } (clé anon suffit : l'état désigne le compte) → { ok, return_to }
// POST { action: 'unlink' }            (jeton utilisateur) → { ok } : désinscription chez Garmin puis effacement des clés
// Erreurs : { ok: false, error: 'auth' | 'input' | 'not_configured' | 'state' | 'garmin' | 'action' }.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
const REDIRECT = 'https://app.sillage-ride.eu/garmin-callback.html';
const AUTH_URL = 'https://connect.garmin.com/oauth2Confirm';
const TOKEN_URL = 'https://diauth.garmin.com/di-oauth2-service/oauth/token';
const API = 'https://apis.garmin.com';
const RETURN_OK = /^https:\/\/app\.sillage-ride\.eu\/[A-Za-z0-9._\-\/]*$/;

const b64u = (a: Uint8Array) => btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const rnd = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const hex = (a: Uint8Array) => Array.from(a, x => x.toString(16).padStart(2, '0')).join('');

async function token(params: Record<string, string>) {
  const r = await fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  const t = await r.json().catch(() => null);
  if (!r.ok || !t?.access_token) throw new Error('token ' + r.status);
  const now = Date.now();
  return { access_token: String(t.access_token), refresh_token: String(t.refresh_token || ''),
    expires_at: new Date(now + (Number(t.expires_in) || 3600) * 1000).toISOString(),
    refresh_expires_at: t.refresh_token_expires_in ? new Date(now + Number(t.refresh_token_expires_in) * 1000).toISOString() : null };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, error: 'action' }, 405);
  const ID = Deno.env.get('GARMIN_CLIENT_ID') ?? '', SECRET = Deno.env.get('GARMIN_CLIENT_SECRET') ?? '';
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  let b: Record<string, unknown> = {}; try { b = await req.json(); } catch (_) { /* vide */ }
  const configured = !!ID && !!SECRET;

  if (b.action === 'exchange') {
    if (!configured) return json({ ok: false, error: 'not_configured' });
    const code = String(b.code ?? ''), state = String(b.state ?? '');
    if (!code || !/^[0-9a-f]{64}$/.test(state)) return json({ ok: false, error: 'input' });
    const { data: p } = await db.from('garmin_pending').select('*').eq('state', state).maybeSingle();
    await db.from('garmin_pending').delete().eq('state', state);
    if (!p || Date.now() - Date.parse(p.created_at) > 30 * 60e3) return json({ ok: false, error: 'state' });
    try {
      const t = await token({ grant_type: 'authorization_code', redirect_uri: REDIRECT, code, state, code_verifier: p.verifier, client_id: ID, client_secret: SECRET });
      let gid: string | null = null;
      try { const r = await fetch(API + '/wellness-api/rest/user/id', { headers: { Authorization: 'Bearer ' + t.access_token } }); if (r.ok) gid = String((await r.json())?.userId ?? '') || null; } catch (_) { /* facultatif */ }
      await db.from('garmin_links').upsert({ user_id: p.user_id, garmin_user_id: gid, ...t, linked_at: new Date().toISOString() });
      return json({ ok: true, return_to: p.return_to || null });
    } catch (_) { return json({ ok: false, error: 'garmin', return_to: p.return_to || null }); }
  }

  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: who } = jwt ? await db.auth.getUser(jwt) : { data: { user: null } };
  const uid = who?.user?.id; if (!uid || who.user?.is_anonymous) return json({ ok: false, error: 'auth' }, 401);

  if (b.action === 'status') {
    const { data: l } = await db.from('garmin_links').select('linked_at').eq('user_id', uid).maybeSingle();
    return json({ ok: true, configured, linked: !!l, linked_at: l?.linked_at ?? null });
  }
  if (b.action === 'start') {
    if (!configured) return json({ ok: false, error: 'not_configured' });
    const ret = typeof b.return_to === 'string' && RETURN_OK.test(b.return_to) ? b.return_to : null;
    const verifier = b64u(rnd(32)), state = hex(rnd(32));
    const challenge = b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    await db.from('garmin_pending').delete().lt('created_at', new Date(Date.now() - 30 * 60e3).toISOString());
    const { error } = await db.from('garmin_pending').insert({ state, user_id: uid, verifier, return_to: ret });
    if (error) return json({ ok: false, error: 'garmin' });
    const u = new URL(AUTH_URL);
    for (const [k, v] of Object.entries({ client_id: ID, response_type: 'code', redirect_uri: REDIRECT, state, code_challenge: challenge, code_challenge_method: 'S256' })) u.searchParams.set(k, v);
    return json({ ok: true, url: u.toString() });
  }
  if (b.action === 'unlink') {
    const { data: l } = await db.from('garmin_links').select('*').eq('user_id', uid).maybeSingle();
    if (l) {
      let tok = l.access_token as string;
      try {
        if (Date.parse(l.expires_at) < Date.now() + 60e3 && configured)
          tok = (await token({ grant_type: 'refresh_token', refresh_token: l.refresh_token, client_id: ID, client_secret: SECRET })).access_token;
        await fetch(API + '/wellness-api/rest/user/registration', { method: 'DELETE', headers: { Authorization: 'Bearer ' + tok } });
      } catch (_) { /* on efface quand même nos clés */ }
      await db.from('garmin_links').delete().eq('user_id', uid);
    }
    return json({ ok: true });
  }
  return json({ ok: false, error: 'action' }, 400);
});
