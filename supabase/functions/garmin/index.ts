import { createClient } from 'npm:@supabase/supabase-js@2';

// Liaison Garmin Connect (22/12/2026). Secrets : GARMIN_CLIENT_ID, GARMIN_CLIENT_SECRET (posés par Antoine dans Supabase).
// OAuth2 PKCE : le vérificateur reste côté serveur (table garmin_pending), le secret ne sort jamais d'ici.
// POST { action: 'status' }            (jeton utilisateur) → { ok, configured, linked, linked_at }
// POST { action: 'start', return_to? } (jeton utilisateur) → { ok, url } : adresse Garmin où envoyer l'utilisateur
// POST { action: 'exchange', code, state } (clé anon suffit : l'état désigne le compte) → { ok, return_to }
// POST { action: 'unlink' }            (jeton utilisateur) → { ok } : désinscription chez Garmin puis effacement des clés et des sorties
// POST { action: 'activities' }        (jeton utilisateur) → { ok, linked, list: [{ id, name, type, start_at, tz_offset, km, gain, device }] }
// POST { action: 'activity', id }      (jeton utilisateur) → { ok, name, device, start_at, pts } : une sortie reçue par garmin-hook
// POST { action: 'course', route_id }  (jeton utilisateur) → { ok, course_id } : envoie un parcours du compte vers Garmin Connect (Courses API)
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

type Link = { user_id: string; access_token: string; refresh_token: string; expires_at: string };
async function fresh(db: ReturnType<typeof createClient>, l: Link, ID: string, SECRET: string) { // jeton d'accès valable au moins 1 min
  if (Date.parse(l.expires_at) > Date.now() + 60e3) return l.access_token;
  const t = await token({ grant_type: 'refresh_token', refresh_token: l.refresh_token, client_id: ID, client_secret: SECRET });
  await db.from('garmin_links').update({ ...t, refresh_token: t.refresh_token || l.refresh_token }).eq('user_id', l.user_id);
  return t.access_token;
}
const hav = (a: number[], b: number[]) => { const r = Math.PI / 180, dl = (b[0] - a[0]) * r, dn = (b[1] - a[1]) * r;
  const h = Math.sin(dl / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dn / 2) ** 2; return 2 * 6371e3 * Math.asin(Math.sqrt(h)); };
function coursePts(pts: number[][]) { // un point tous les ~100 m (conseil Garmin), distance et dénivelés en mètres
  const out: number[][] = [pts[0]]; let dist = 0, acc = 0, gain = 0, loss = 0, le = pts[0][2];
  for (let i = 1; i < pts.length; i++) {
    const d = hav(pts[i - 1], pts[i]); dist += d; acc += d;
    const e = pts[i][2]; if (e != null && le != null) { const dz = e - le; if (Math.abs(dz) >= 3) { if (dz > 0) gain += dz; else loss -= dz; le = e; } } else if (e != null) le = e;
    if (acc >= 100 || i === pts.length - 1) { out.push(pts[i]); acc = 0; }
  }
  return { out, dist, gain, loss };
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
    await db.from('garmin_activities').delete().eq('user_id', uid);
    return json({ ok: true });
  }
  if (b.action === 'activities') {
    const { data: l } = await db.from('garmin_links').select('user_id,garmin_user_id,access_token,refresh_token,expires_at').eq('user_id', uid).maybeSingle();
    if (!l) return json({ ok: true, linked: false, list: [] });
    if (!l.garmin_user_id && configured) { // identifiant Garmin manquant à la liaison : sans lui, garmin-hook ne reconnaît pas le compte
      try { const tok = await fresh(db, l as Link, ID, SECRET); const r = await fetch(API + '/wellness-api/rest/user/id', { headers: { Authorization: 'Bearer ' + tok } });
        if (r.ok) { const gid = String((await r.json())?.userId ?? ''); if (gid) await db.from('garmin_links').update({ garmin_user_id: gid }).eq('user_id', uid); } } catch (_) { /* plus tard */ }
    }
    const { data: rows } = await db.from('garmin_activities').select('summary_id,name,type,start_at,tz_offset,distance_m,gain_m,device')
      .eq('user_id', uid).order('start_at', { ascending: false }).limit(60);
    return json({ ok: true, linked: true, list: (rows ?? []).map(r => ({ id: r.summary_id, name: r.name, type: r.type, start_at: r.start_at, tz_offset: r.tz_offset,
      km: r.distance_m != null ? Math.round(r.distance_m / 10) / 100 : null, gain: r.gain_m != null ? Math.round(r.gain_m) : null, device: r.device })) });
  }
  if (b.action === 'activity') {
    const { data: r } = await db.from('garmin_activities').select('summary_id,name,type,start_at,device,pts').eq('user_id', uid).eq('summary_id', String(b.id ?? '')).maybeSingle();
    if (!r) return json({ ok: false, error: 'input' });
    return json({ ok: true, id: r.summary_id, name: r.name, type: r.type, start_at: r.start_at, device: r.device, pts: r.pts });
  }
  if (b.action === 'course') {
    if (!configured) return json({ ok: false, error: 'not_configured' });
    const { data: l } = await db.from('garmin_links').select('user_id,access_token,refresh_token,expires_at').eq('user_id', uid).maybeSingle();
    if (!l) return json({ ok: false, error: 'not_linked' });
    const { data: r } = await db.from('routes').select('name,pts').eq('user_id', uid).eq('id', String(b.route_id ?? '')).is('deleted_at', null).maybeSingle();
    if (!r || !Array.isArray(r.pts) || r.pts.length < 2) return json({ ok: false, error: 'input' });
    const c = coursePts(r.pts as number[][]);
    const kind = String(b.kind ?? ''), type = kind === 'gravel' ? 'GRAVEL_CYCLING' : kind === 'mtb' ? 'MOUNTAIN_BIKING' : 'ROAD_CYCLING';
    const body = { courseName: String(r.name || 'Sillage').slice(0, 80), description: 'Sillage', distance: Math.round(c.dist * 100) / 100,
      elevationGain: Math.round(c.gain * 10) / 10, elevationLoss: Math.round(c.loss * 10) / 10, activityType: type, coordinateSystem: 'WGS84',
      geoPoints: c.out.map(p => ({ latitude: p[0], longitude: p[1], ...(p[2] != null ? { elevation: p[2] } : {}) })) };
    try {
      const tok = await fresh(db, l as Link, ID, SECRET);
      const res = await fetch(API + '/training-api/courses/v1/course', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (res.status === 412) return json({ ok: false, error: 'permission' });
      if (res.status === 429) return json({ ok: false, error: 'rate' });
      if (!res.ok) { console.error('course', res.status, (await res.text()).slice(0, 300)); return json({ ok: false, error: 'garmin' }); }
      const out = await res.json().catch(() => ({}));
      return json({ ok: true, course_id: out?.courseId ?? null });
    } catch (e) { console.error('course', e); return json({ ok: false, error: 'garmin' }); }
  }
  return json({ ok: false, error: 'action' }, 400);
});
