import { createClient } from 'npm:@supabase/supabase-js@2';
import { sendPush, vapidGenerate, type VapidKeys, type Sub } from './webpush.ts';
import { sendFcm, fcmReady } from './fcm.ts';
import { localParts, zoned, addDays, isoWd, route, weather, ride, verdict, score, tr, LANGS, unitsOf, cv } from './forecast.ts';

// Alertes météo de Plan My Ride (notifications Web Push), depuis le 25/10/2026.
// POST, jeton de session d'un compte actif avec l'accès Plan My Ride :
//   { action: 'key' }                                 → { ok, key }   clé publique VAPID pour s'abonner
//   { action: 'subscribe', sub: PushSubscription, ua } → { ok }        cet appareil reçoit les alertes
//   { action: 'unsubscribe', endpoint }               → { ok }
//   { action: 'test' }                                → { ok, sent, title, body }   alerte envoyée tout de suite
//   { action: 'device_register', token, platform: 'ios' | 'android' } → { ok }   jeton Firebase de l'app (notification native)
//   { action: 'device_unregister', token }            → { ok }
// Administrateurs (app_users.is_admin) seulement, depuis la supervision :
//   { action: 'admin_reach' }                          → { ok, ios, android, web, users }   appareils joignables
//   { action: 'admin_send', title, body, url?, to: 'all' | e-mail, platforms: ['ios','android','web'] } → { ok, devices, sent }
// POST { action: 'cron' } avec l'en-tête x-cron-token (table push_keys) : appelé toutes les 15 min par pg_cron ;
// envoie l'alerte de chaque compte à son créneau (la veille à 20 h, ou le jour même 45 min avant le départ : voir alertSlot).
// Clés VAPID créées au premier appel et gardées dans push_keys (clé de service seulement, jamais dans le dépôt).

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const SITE = 'https://app.sillage-ride.eu/';
const SUBJECT = SITE; // contact VAPID (adresse du site plutôt qu'un e-mail)
// Créneau d'envoi, en minutes depuis minuit (heure locale) : la veille à 20 h, ou le jour même 45 min avant l'heure de départ réglée
// (30/11/2026, demande d'Antoine : alerte reçue à 7 h pour un départ à 6 h). Le cron passe toutes les 15 min : l'alerte part au
// premier passage dans la fenêtre `win`. Départ avant 0 h 45 : la veille à 20 h.
function alertSlot(a: { notify: string; dep_time: string }) {
  const eve = { min: 20 * 60, win: 60, eve: true };
  if (a.notify !== 'morn') return eve;
  const [hh, mm] = String(a.dep_time || '09:00').split(':').map(Number);
  const min = (hh || 0) * 60 + (mm || 0) - 45;
  return min < 0 ? eve : { min, win: 30, eve: false };
}

type Admin = ReturnType<typeof createClient>;
type Alert = { user_id: string; enabled: boolean; route_id: string | null; route_name: string | null; dep_time: string; days: number[];
  notify: string; speed: number | null; vam: number | null; tz: string; page: string | null; last_sent: string | null; lang?: string | null; dist?: string | null; temp?: string | null };

async function vapid(db: Admin): Promise<VapidKeys> {
  const { data } = await db.from('push_keys').select('pub,priv').eq('id', 1).maybeSingle();
  if (data?.pub && data?.priv) return { pub: data.pub, priv: data.priv };
  const k = await vapidGenerate();
  await db.from('push_keys').upsert({ id: 1, pub: k.pub, priv: k.priv }, { onConflict: 'id' });
  return k;
}

// Alerte d'un compte pour un jour donné : titre, texte et lien qui ouvre le parcours à ce jour et cette heure.
async function buildAlert(db: Admin, a: Alert, day: string, todayLocal: string) {
  const { data: r } = await db.from('routes').select('id,name,pts').eq('user_id', a.user_id).eq('id', a.route_id).is('deleted_at', null).maybeSingle();
  if (!r || !Array.isArray(r.pts) || r.pts.length < 2) return null;
  const R = route(r.pts as number[][]), tz = a.tz || 'Europe/Paris';
  const speed = Math.min(45, Math.max(10, Number(a.speed) || 25)), vam = Math.min(1500, Math.max(250, Number(a.vam) || 700));
  const ahead = Math.round((Date.parse(day) - Date.parse(todayLocal)) / 864e5);
  const wx = await weather(R.smp, addDays(day, -1), addDays(day, 1), ahead <= 2);
  const lang = LANGS.includes(String(a.lang)) ? String(a.lang) : 'fr', loc = lang === 'en' ? 'en-GB' : 'fr-FR', u = unitsOf(a), T = (k: string, x?: (string | number)[]) => tr(lang, k, x, u);
  const t0 = zoned(day, a.dep_time, tz), s = ride(R, wx, t0, speed, vam), v = verdict(s, lang, u);
  // meilleure heure de départ ce jour-là (6 h → 17 h), si nettement meilleure
  let best: { h: number; sc: number; v: ReturnType<typeof verdict> } | null = null;
  for (let h = 6; h <= 17; h++) {
    const s2 = ride(R, wx, zoned(day, String(h).padStart(2, '0') + ':00', tz), speed, vam); if (s2.miss) continue;
    const sc = score(s2); if (!best || sc < best.sc) best = { h, sc, v: verdict(s2, lang, u) };
  }
  const dot = ['🟢', '🟠', '🔴'][v.lvl], name = a.route_name || r.name || T('Ton parcours');
  const when = day === todayLocal ? T("Aujourd'hui") : day === addDays(todayLocal, 1) ? T('Demain') : new Intl.DateTimeFormat(loc, { weekday: 'long', timeZone: 'UTC' }).format(new Date(day + 'T12:00Z'));
  const fmt = (ms: number) => new Intl.DateTimeFormat(loc, { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(new Date(ms));
  const ressenti = Math.round(s.amin) === Math.round(s.amax) ? T('ressenti {0} °C', [cv.t(u, s.amin)]) : T('ressenti {0} à {1} °C', [cv.t(u, s.amin), cv.t(u, s.amax)]);
  let body = s.miss ? T('Prévision incomplète pour ce parcours.') : `${dot} ${v.txt} · ${ressenti} · ${T('arrivée vers {0}', [fmt(s.endMs)])}`;
  if (best && !s.miss && best.sc < score(s) - 2 && String(best.h).padStart(2, '0') + ':00' !== a.dep_time)
    body += '\n' + T('Mieux à {0} ({1})', [String(best.h).padStart(2, '0') + ':00', best.v.txt.charAt(0).toLowerCase() + best.v.txt.slice(1)]);
  const page = a.page && a.page.startsWith(SITE) ? a.page : SITE;
  const url = `${page}?route=${encodeURIComponent(r.id)}&date=${day}&time=${a.dep_time}`;
  return { title: `${when} ${a.dep_time} · ${name}`, body, url, tag: 'pmr-alert-' + day, lvl: v.lvl };
}

async function deliver(db: Admin, keys: VapidKeys, userId: string, msg: Record<string, unknown>) {
  const { data: subs } = await db.from('push_subs').select('id,endpoint,p256dh,auth').eq('user_id', userId);
  let sent = 0;
  for (const s of subs ?? []) {
    let st = 0;
    try { st = await sendPush(s as Sub, msg, keys, SUBJECT); } catch (_) { st = 0; }
    if (st >= 200 && st < 300) { sent++; await db.from('push_subs').update({ last_ok_at: new Date().toISOString(), fails: 0 }).eq('id', s.id); }
    else if (st === 404 || st === 410) await db.from('push_subs').delete().eq('id', s.id); // abonnement expiré
    else await db.rpc('push_sub_fail', { sid: s.id }).then(() => {}, () => {});
  }
  // apps iPhone / Android : notification native par Firebase (jetons de push_devices)
  const { data: devs } = await db.from('push_devices').select('id,token,fails').eq('user_id', userId);
  for (const d of devs ?? []) {
    let st = 0;
    try { st = await sendFcm(d.token as string, msg); } catch (_) { st = 0; }
    if (st >= 200 && st < 300) { sent++; await db.from('push_devices').update({ last_ok_at: new Date().toISOString(), fails: 0 }).eq('id', d.id); }
    else if (st === 404 || st === 400) await db.from('push_devices').delete().eq('id', d.id); // jeton périmé (app désinstallée)
    else if ((d.fails as number) >= 5) await db.from('push_devices').delete().eq('id', d.id);
    else await db.from('push_devices').update({ fails: ((d.fails as number) || 0) + 1 }).eq('id', d.id);
  }
  return { sent, devices: (subs ?? []).length + (devs ?? []).length };
}

// Envoi d'un message libre (supervision) aux appareils des comptes visés, filtrés par plateforme.
async function broadcast(db: Admin, keys: VapidKeys, users: string[] | null, pf: string[], msg: Record<string, unknown>) {
  let devices = 0, sent = 0;
  const ids = (q: any) => users ? q.in('user_id', users) : q;
  // « Tout le monde » (27/11/2026) : pas les comptes qui ont coupé « Nouveautés et conseils » (notif_prefs.news)
  const muted = new Set<string>();
  if (!users) { const { data: np } = await db.from('notif_prefs').select('user_id').eq('news', false); for (const x of np ?? []) muted.add(x.user_id as string); }
  if (pf.includes('web')) {
    const { data: subs } = await ids(db.from('push_subs').select('id,user_id,endpoint,p256dh,auth'));
    for (const s of subs ?? []) {
      if (muted.has(s.user_id)) continue;
      devices++; let st = 0;
      try { st = await sendPush(s as Sub, msg, keys, SUBJECT); } catch (_) { st = 0; }
      if (st >= 200 && st < 300) sent++;
      else if (st === 404 || st === 410) await db.from('push_subs').delete().eq('id', s.id);
    }
  }
  const nat = pf.filter(p => p === 'ios' || p === 'android');
  if (nat.length) {
    const { data: devs } = await ids(db.from('push_devices').select('id,user_id,token').in('platform', nat));
    for (const d of devs ?? []) {
      if (muted.has(d.user_id)) continue;
      devices++; let st = 0;
      try { st = await sendFcm(d.token as string, msg); } catch (_) { st = 0; }
      if (st >= 200 && st < 300) sent++;
      else if (st === 404 || st === 400) await db.from('push_devices').delete().eq('id', d.id);
    }
  }
  return { devices, sent };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch (_) { /* corps vide */ }
  const action = String(body.action ?? '');

  if (action === 'cron') {
    const tok = req.headers.get('x-cron-token') ?? '';
    const { data: k } = await db.from('push_keys').select('cron_token').eq('id', 1).maybeSingle();
    if (!tok || !k?.cron_token || tok !== k.cron_token) return json({ error: 'auth' }, 401);
    const keys = await vapid(db), now = Date.now(), out: unknown[] = [];
    const { data: alerts } = await db.from('push_alerts').select('*').eq('enabled', true).not('route_id', 'is', null);
    for (const a of (alerts ?? []) as Alert[]) {
      try {
        const tz = a.tz || 'Europe/Paris', L = localParts(now, tz);
        const slot = alertSlot(a), nowM = L.hour * 60 + L.minute;
        if (nowM < slot.min || nowM >= slot.min + slot.win || a.last_sent === L.date) continue;
        const day = slot.eve ? addDays(L.date, 1) : L.date;
        await db.from('push_alerts').update({ last_sent: L.date }).eq('user_id', a.user_id);
        if (Array.isArray(a.days) && a.days.length && !a.days.includes(isoWd(day))) { out.push({ u: a.user_id, skip: 'day' }); continue; }
        const { data: u } = await db.from('app_users').select('status,pmr').eq('user_id', a.user_id).maybeSingle();
        if (!u || u.status !== 'active' || !u.pmr) continue;
        const msg = await buildAlert(db, a, day, L.date); if (!msg) continue;
        out.push({ u: a.user_id, ...(await deliver(db, keys, a.user_id, msg)) });
      } catch (e) { out.push({ u: a.user_id, error: String((e as Error).message ?? e).slice(0, 200) }); }
    }
    return json({ ok: true, done: out });
  }

  // appels depuis l'app : compte actif avec l'accès Plan My Ride
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  // jeton vérifié par l'API d'authentification (db.auth.getUser(jwt) répond « Auth session missing » avec ce client)
  let uid = '';
  try {
    const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/auth/v1/user`, { headers: { Authorization: `Bearer ${jwt}`, apikey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')! } });
    if (r.ok) uid = String((await r.json()).id ?? '');
  } catch (_) { /* réseau */ }
  if (!uid) return json({ error: 'auth' }, 401);
  const { data: me } = await db.from('app_users').select('status,pmr').eq('user_id', uid).maybeSingle();
  if (!me || me.status !== 'active' || !me.pmr) return json({ error: 'forbidden' }, 403);

  if (action === 'admin_reach' || action === 'admin_send') {
    const { data: ad } = await db.from('app_users').select('is_admin,status').eq('user_id', uid).maybeSingle();
    if (!ad?.is_admin || ad.status !== 'active') return json({ error: 'forbidden' }, 403);
    // double authentification : is_admin() lue avec la session de l'appelant (aal2 exigé dès qu'un facteur est vérifié, 31/12/2026)
    const ok2 = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/is_admin`, {
      method: 'POST', body: '{}', headers: { Authorization: `Bearer ${jwt}`, apikey: Deno.env.get('SUPABASE_ANON_KEY')!, 'Content-Type': 'application/json' },
    }).then((r) => r.ok ? r.json() : false).catch(() => false);
    if (ok2 !== true) return json({ error: 'mfa' }, 403);
    if (action === 'admin_reach') {
      const { data: dv } = await db.from('push_devices').select('user_id,platform');
      const { data: ws } = await db.from('push_subs').select('user_id');
      const u = new Set([...(dv ?? []).map(d => d.user_id), ...(ws ?? []).map(w => w.user_id)]);
      return json({ ok: true, ios: (dv ?? []).filter(d => d.platform === 'ios').length, android: (dv ?? []).filter(d => d.platform === 'android').length, web: (ws ?? []).length, users: u.size });
    }
    const title = String(body.title ?? '').trim().slice(0, 80), text = String(body.body ?? '').trim().slice(0, 300);
    let url = String(body.url ?? '').trim(); if (!url.startsWith(SITE)) url = SITE;
    const pf = (Array.isArray(body.platforms) ? body.platforms : []).map(String).filter(p => ['ios', 'android', 'web'].includes(p));
    if (!title || !text) return json({ error: 'texte', detail: 'titre et message obligatoires' }, 400);
    if (!pf.length) return json({ error: 'platforms', detail: 'choisis au moins un type d\'appareil' }, 400);
    const to = String(body.to ?? 'all').trim().toLowerCase();
    let users: string[] | null = null;
    if (to !== 'all') {
      let id = '';
      for (let page = 1; page <= 10 && !id; page++) {
        const { data } = await db.auth.admin.listUsers({ page, perPage: 200 });
        const f = data?.users.find(x => (x.email ?? '').toLowerCase() === to); if (f) id = f.id;
        if (!data || data.users.length < 200) break;
      }
      if (!id) return json({ error: 'email', detail: 'aucun compte avec cet e-mail' }, 404);
      users = [id];
    }
    const msg = { title, body: text, url, tag: 'sillage-news-' + Date.now() };
    const r = await broadcast(db, await vapid(db), users, pf, msg);
    await db.from('push_broadcasts').insert({ sent_by: uid, title, body: text, url, target: to === 'all' ? 'all' : to, platforms: pf, devices: r.devices, sent: r.sent });
    return json({ ok: true, ...r });
  }

  if (action === 'key') return json({ ok: true, key: (await vapid(db)).pub });

  if (action === 'subscribe') {
    const s = body.sub as { endpoint?: string; keys?: { p256dh?: string; auth?: string } } | undefined;
    const ep = String(s?.endpoint ?? ''), p = String(s?.keys?.p256dh ?? ''), au = String(s?.keys?.auth ?? '');
    if (!/^https:\/\//.test(ep) || ep.length > 1000 || !/^[\w-]{80,100}$/.test(p) || !/^[\w-]{16,40}$/.test(au)) return json({ error: 'sub' }, 400);
    const { error } = await db.from('push_subs').upsert({ user_id: uid, endpoint: ep, p256dh: p, auth: au, ua: String(body.ua ?? '').slice(0, 200), fails: 0 }, { onConflict: 'endpoint' });
    if (error) return json({ error: 'save', detail: error.message.slice(0, 200) }, 500);
    return json({ ok: true });
  }
  if (action === 'device_register') {
    const tok = String(body.token ?? ''), pf = String(body.platform ?? '');
    if (!fcmReady()) return json({ error: 'fcm', detail: 'FCM_SERVICE_ACCOUNT manquant' }, 503);
    if (!/^[\w:.\-]{50,400}$/.test(tok) || !['ios', 'android'].includes(pf)) return json({ error: 'device' }, 400);
    const { error } = await db.from('push_devices').upsert({ user_id: uid, token: tok, platform: pf, fails: 0 }, { onConflict: 'token' });
    if (error) return json({ error: 'save', detail: error.message.slice(0, 200) }, 500);
    return json({ ok: true });
  }
  if (action === 'device_unregister') {
    await db.from('push_devices').delete().eq('user_id', uid).eq('token', String(body.token ?? ''));
    return json({ ok: true });
  }
  if (action === 'unsubscribe') {
    await db.from('push_subs').delete().eq('user_id', uid).eq('endpoint', String(body.endpoint ?? ''));
    return json({ ok: true });
  }
  if (action === 'test') {
    const keys = await vapid(db);
    const { data: a } = await db.from('push_alerts').select('*').eq('user_id', uid).maybeSingle();
    let msg: Record<string, unknown> | null = null;
    if (a?.route_id) {
      const tz = a.tz || 'Europe/Paris', L = localParts(Date.now(), tz);
      const day = a.notify === 'morn' && L.hour < 12 ? L.date : addDays(L.date, 1);
      try { msg = await buildAlert(db, a as Alert, day, L.date); } catch (e) { msg = { title: 'Plan My Ride', body: tr(String(a.lang), 'Alerte de test (météo indisponible : {0}).', [String((e as Error).message).slice(0, 80)]), url: SITE }; }
    }
    if (!msg) msg = { title: 'Plan My Ride', body: tr(String(a?.lang), 'Les alertes fonctionnent sur cet appareil. Choisis un parcours pour recevoir sa météo.'), url: (a?.page && String(a.page).startsWith(SITE)) ? a.page : SITE };
    const r = await deliver(db, keys, uid, msg);
    return json({ ok: true, ...r, title: msg.title, body: msg.body });
  }
  return json({ error: 'action' }, 400);
});
