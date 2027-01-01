import { createClient } from 'npm:@supabase/supabase-js@2';
import { localParts, zoned, addDays, isoWd, route, weather, ride, shape, verdict, brief, LANGS, unitsOf, cv, type Stats, type Units } from './forecast.ts';
import { forecastData } from './days.ts';

// Widgets iPhone « Prochaine sortie » et « Commute » (23/12/2026). Déployée SANS vérification JWT : elle authentifie elle-même.
// POST { action: 'token' } avec le jeton de session → { token } : clé propre au téléphone, rangée par l'app dans le trousseau
//   partagé avec les widgets. Seule son empreinte SHA-256 est gardée (table widget_tokens). Elle ne donne accès qu'à ce qui suit.
// POST { action: 'revoke' } avec l'en-tête x-widget-token → clé supprimée (déconnexion).
// POST { action: 'data', kind: 'ride' | 'commute' } avec x-widget-token → textes prêts à afficher et `next` (secondes avant la
//   prochaine demande). Mêmes calculs et mêmes seuils que les notifications (forecast.ts).
// POST { action: 'data', kind: 'forecast', name, lat, lon, lang, mi, f } (01/01/2027) → meilleur jour et ciel de la semaine au lieu
//   choisi dans la page Prévisions ; le lieu n'est pas enregistré (days.ts).
// Appels Open-Meteo : réponse gardée 50 min par compte (widget_cache) tant que les réglages ne changent pas ; 7 points au plus
// pour la première sortie, 5 pour chacune des deux suivantes et pour un trajet ; une demande par heure à moins de 12 h du départ, sinon toutes les 3 h.

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-widget-token', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
type Admin = ReturnType<typeof createClient>;
type Plan = { route_id: string; date: string; time: string; tz: string | null; lang: string | null; dist: string | null; temp: string | null; speed: number | null; vam: number | null };
type Row = { route_go: string | null; route_ret: string | null; go_time: string; go_mode: string; margin: number; back_time: string; per_day: boolean;
  days: Record<string, { go?: string; back?: string }> | null; speed: number | null; vam: number | null; tz: string | null; lang: string | null; dist: string | null; temp: string | null };

const PLAN = 'route_id,date,time,tz,lang,dist,temp,speed,vam', ROW = 'route_go,route_ret,go_time,go_mode,margin,back_time,per_day,days,speed,vam,tz,lang,dist,temp';
const MAX_TOKENS = 6, TTL = 50 * 60e3, HORIZON = 15;
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (s: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
const langOf = (l: unknown) => LANGS.includes(String(l)) ? String(l) : 'fr';
const clamp = (v: unknown, d: number, a: number, b: number) => Math.min(b, Math.max(a, Number(v) || d));
const hm = (s: string | undefined, d: string) => (/^\d{2}:\d{2}$/.test(String(s)) ? String(s) : d);
const mins = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const toHm = (m: number) => { const k = ((m % 1440) + 1440) % 1440; return String(Math.floor(k / 60)).padStart(2, '0') + ':' + String(k % 60).padStart(2, '0'); };
const short = (t: string) => t.replace(/^0(\d)/, '$1'); // 09:00 → 9:00
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const dayFmt = (date: string, lang: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'fr-FR', { timeZone: 'UTC', ...o }).format(new Date(date + 'T12:00:00Z'));

function facts(s: Stats, lang: string, u: Units) {
  const a = cv.t(u, s.tmin), b = cv.t(u, s.tmax), deg = u.f ? '°F' : '°C';
  const n = s.rain < 0.05 ? '0' : u.mi ? String(Math.round(s.rain / 25.4 * 100) / 100) : String(s.rain < 10 ? Math.round(s.rain * 10) / 10 : Math.round(s.rain));
  return { temp: a === b ? `${a} ${deg}` : lang === 'en' ? `${a} to ${b} ${deg}` : `${a} à ${b} ${deg}`,
    rain: `${lang === 'en' ? n : n.replace('.', ',')} ${u.mi ? 'in' : 'mm'}`, wind: `${cv.v(u, s.wind)} ${u.mi ? 'mph' : 'km/h'}`,
    windKind: s.head >= 10 ? 'head' : s.head <= -10 ? 'tail' : 'side', sky: s.sky };
}
// « De {adresse} à {adresse} » : la ville seule, sinon le widget coupe le nom avant elle
function place(name: string, lang: string) {
  const loop = name.match(/^De (.+,.+) à \1$/), two = loop ? null : name.match(/^De (.+,.+?) à (.+,.+)$/);
  const town = (a: string) => a.split(',').map((x) => x.trim()).filter((x) => x && !/\d/.test(x)).pop() || '';
  const a = town((loop ?? two)?.[1] ?? ''), b = two ? town(two[2]) : a;
  if (!a || !b) return name;
  return a === b ? `${lang === 'en' ? 'Loop from' : 'Boucle depuis'} ${a}` : `${a} ${lang === 'en' ? 'to' : 'à'} ${b}`;
}
async function trace(db: Admin, uid: string, id: string) {
  const { data } = await db.from('routes').select('name,pts').eq('user_id', uid).eq('id', id).is('deleted_at', null).maybeSingle();
  return data && Array.isArray(data.pts) && data.pts.length > 1 ? { name: String(data.name || ''), pts: data.pts as number[][] } : null;
}
// secondes avant la prochaine demande : 1 h près du départ, 3 h sinon, jamais au-delà de minuit (« demain » changerait de sens)
function nextIn(now: number, tz: string, ...at: number[]) {
  const soon = at.some((t) => t > now && t - now < 12 * 3600e3), L = localParts(now, tz);
  const list = [soon ? 3600 : 3 * 3600, (zoned(addDays(L.date, 1), '00:01', tz) - now) / 1000, ...at.filter((t) => t > now).map((t) => (t - now) / 1000 + 60)];
  return Math.max(900, Math.round(Math.min(...list)));
}

// Les trois prochaines sorties, par date et heure de départ (choix d'Antoine du 23/12/2026) ; une sortie partie n'y est plus.
// `ride` = la première, pour les widgets installés avant.
async function rideData(db: Admin, uid: string, now: number) {
  const { data } = await db.from('ride_plans').select(PLAN).eq('user_id', uid)
    .gte('date', new Date(now - 2 * 864e5).toISOString().slice(0, 10)).order('date', { ascending: true }).order('time', { ascending: true }).limit(20);
  const plans = ((data ?? []) as Plan[]).map((p) => ({ p, at: zoned(p.date, hm(p.time, '09:00'), p.tz || 'Europe/Paris') })).filter((x) => x.at > now).sort((a, b) => a.at - b.at);
  const list: { p: Plan; at: number; r: { name: string; pts: number[][] } }[] = [];
  for (const x of plans) { if (list.length === 3) break; const r = await trace(db, uid, x.p.route_id); if (r) list.push({ ...x, r }); }
  if (!list.length) return { next: 3 * 3600, ride: null, rides: [] };
  let failed = 0;
  const rides = await Promise.all(list.map(async ({ p, at, r }, n) => {
    const lang = langOf(p.lang), en = lang === 'en', tz = p.tz || 'Europe/Paris', u = unitsOf(p), today = localParts(now, tz).date, time = hm(p.time, '09:00');
    const speed = clamp(p.speed, 25, 10, 45), vam = clamp(p.vam, 700, 250, 1500), R = route(r.pts, n ? 4 : 6); // moins de points météo après la première
    const ahead = Math.round((Date.parse(p.date) - Date.parse(today)) / 864e5), near = ahead === 0 ? (en ? 'Today' : "Aujourd'hui") : ahead === 1 ? (en ? 'Tomorrow' : 'Demain') : '';
    const day = (o: Intl.DateTimeFormatOptions) => near || cap(dayFmt(p.date, lang, o));
    const base = { name: place(r.name, lang), when: `${day({ weekday: 'long', day: 'numeric', month: 'short' })}, ${en ? 'start' : 'départ'} ${short(time)}`,
      whenMid: `${day(ahead < 7 ? { weekday: 'long', day: 'numeric' } : { day: 'numeric', month: 'long' })}, ${short(time)}`, whenShort: `${day({ weekday: 'short', day: 'numeric' })}, ${short(time)}`,
      url: `cc.sillage.app://ride?route=${encodeURIComponent(p.route_id)}&date=${p.date}&time=${time}` };
    const none = (note: string) => ({ ...base, wx: null, note, shape: shape(r.pts, R, null, at, speed, vam) });
    const later = en ? 'The forecast will show up closer to the day.' : 'La prévision arrivera à l\'approche du jour.';
    if (ahead > HORIZON) return none(later);
    try {
      const wx = await weather(R.smp, addDays(p.date, -1), addDays(p.date, 1), ahead <= 2), s = ride(R, wx, at, speed, vam);
      if (s.miss) return none(later);
      const v = verdict(s, lang, u);
      return { ...base, note: null, wx: { lvl: v.lvl, txt: v.txt, short: brief(s, lang), ...facts(s, lang, u) }, shape: shape(r.pts, R, wx, at, speed, vam) };
    } catch (e) { failed++; console.error(String((e as Error).message ?? e).slice(0, 200)); return none(en ? 'Weather unavailable right now.' : 'Météo indisponible pour l\'instant.'); }
  }));
  if (failed === rides.length) throw new Error('météo indisponible');
  return { next: failed ? 900 : nextIn(now, list[0].p.tz || 'Europe/Paris', list[0].at), ride: rides[0], rides };
}

async function commuteData(db: Admin, uid: string, now: number) {
  const { data } = await db.from('commute_alerts').select(ROW).eq('user_id', uid).maybeSingle();
  const r = data as Row | null, go = r?.route_go ? await trace(db, uid, r.route_go) : null;
  if (!r || !go) return { next: 3 * 3600, commute: null };
  const lang = langOf(r.lang), tz = r.tz || 'Europe/Paris', u = unitsOf(r), today = localParts(now, tz).date, speed = clamp(r.speed, 20, 10, 45), vam = clamp(r.vam, 700, 250, 1500);
  const times = (d: string) => { const x = (r.per_day && r.days && r.days[String(isoWd(d))]) || {}; return { go: hm(x.go, hm(r.go_time, '07:45')), back: hm(x.back, hm(r.back_time, '17:30')) }; };
  let day = today; // aujourd'hui jusqu'au départ du retour, ensuite le jour ouvré suivant
  while (isoWd(day) > 5 || zoned(day, times(day).back, tz) <= now) day = addDays(day, 1);
  const ahead = Math.round((Date.parse(day) - Date.parse(today)) / 864e5), tm = times(day);
  const ret = r.route_ret ? await trace(db, uid, r.route_ret) : null;
  const G = route(go.pts, 4), B = route(ret ? ret.pts : go.pts.slice().reverse(), 4);
  const from = addDays(day, -1), to = addDays(day, 1);
  const wxG = await weather(G.smp, from, to, ahead <= 2);
  const wxB = ret ? await weather(B.smp, from, to, ahead <= 2) : wxG.slice().reverse(); // retour = l'aller à l'envers : mêmes lieux, un seul appel
  let dep = tm.go;
  if (r.go_mode === 'arr') for (let i = 0, d = toHm(mins(tm.go) - 30); i < 2; i++) { // heure d'arrivée : départ = arrivée − trajet − marge
    dep = d = toHm(mins(tm.go) - Math.round(ride(G, wxG, zoned(day, d, tz), speed, vam).rideH * 60) - (Number(r.margin) || 0));
  }
  const leg = (R: typeof G, wx: typeof wxG, time: string, label: string) => {
    const at = zoned(day, time, tz), s = ride(R, wx, at, speed, vam), past = at <= now;
    if (s.miss) return { label: `${label} ${short(time)}`, past, wx: null };
    const v = verdict(s, lang, u);
    return { label: `${label} ${short(time)}`, past, wx: { lvl: v.lvl, txt: v.txt, short: brief(s, lang), ...facts(s, lang, u) } };
  };
  const en = lang === 'en';
  const when = ahead === 0 ? (en ? 'today' : "aujourd'hui") : ahead === 1 ? (en ? 'tomorrow' : 'demain') : dayFmt(day, lang, { weekday: 'long' });
  return { next: nextIn(now, tz, zoned(day, dep, tz), zoned(day, tm.back, tz)),
    commute: { title: 'Commute', day: when, go: leg(G, wxG, dep, en ? 'Out' : 'Aller'), back: leg(B, wxB, tm.back, en ? 'Home' : 'Retour'), url: 'cc.sillage.app://commute?open=taf' } };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  let b: Record<string, unknown> = {}; try { b = await req.json(); } catch (_) { /* vide */ }
  const active = async (id: string) => { const { data: u } = await db.from('app_users').select('status,pmr').eq('user_id', id).maybeSingle(); return !!u && u.status === 'active' && !!u.pmr; };

  if (b.action === 'token') {
    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: a } = jwt ? await db.auth.getUser(jwt) : { data: null };
    const uid = a?.user?.id; if (!uid || a?.user?.is_anonymous || !(await active(uid))) return json({ error: 'auth' }, 401);
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    const { error } = await db.from('widget_tokens').insert({ hash: await sha(token), user_id: uid });
    if (error) return json({ error: 'db' }, 500);
    const { data: old } = await db.from('widget_tokens').select('hash').eq('user_id', uid).order('used_at', { ascending: false }).range(MAX_TOKENS, MAX_TOKENS + 50);
    if (old?.length) await db.from('widget_tokens').delete().in('hash', old.map((x: { hash: string }) => x.hash));
    return json({ token });
  }

  const tok = req.headers.get('x-widget-token') ?? '';
  if (!/^[0-9a-f]{64}$/.test(tok)) return json({ error: 'auth' }, 401);
  const h = await sha(tok);
  const { data: t } = await db.from('widget_tokens').select('user_id,used_at').eq('hash', h).maybeSingle();
  if (!t) return json({ error: 'auth' }, 401);
  if (b.action === 'revoke') { await db.from('widget_tokens').delete().eq('hash', h); return json({ ok: true }); }
  if (b.action !== 'data' || (b.kind !== 'ride' && b.kind !== 'commute' && b.kind !== 'forecast')) return json({ error: 'action' }, 400);
  const uid = String(t.user_id), kind = b.kind, now = Date.now();
  if (!(await active(uid))) return json({ error: 'auth' }, 401);
  if (now - Date.parse(String(t.used_at)) > 864e5) await db.from('widget_tokens').update({ used_at: new Date(now).toISOString() }).eq('hash', h);
  if (kind === 'forecast') {
    const lat = b.lat, lon = b.lon;
    if (typeof lat !== 'number' || typeof lon !== 'number' || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return json({ error: 'place' }, 400);
    try { return json({ at: Math.round(now / 1000), ...await forecastData({ name: String(b.name ?? '').slice(0, 60), lat, lon, lang: langOf(b.lang), mi: b.mi === true, f: b.f === true }, now) }); }
    catch (e) { console.error(String((e as Error).message ?? e).slice(0, 200)); return json({ error: 'weather' }, 502); }
  }
  try {
    // réglages inchangés et réponse récente : pas de nouvel appel météo
    const { data: src } = kind === 'ride' ? await db.from('ride_plans').select(PLAN).eq('user_id', uid).order('route_id')
      : await db.from('commute_alerts').select(ROW).eq('user_id', uid);
    const sig = await sha('2' + JSON.stringify(src ?? []));
    const { data: c } = await db.from('widget_cache').select('sig,body,exp').eq('user_id', uid).eq('kind', kind).maybeSingle();
    if (c && c.sig === sig && Date.parse(String(c.exp)) > now) return json({ ...(c.body as object), next: Math.max(900, Math.round((Date.parse(String(c.exp)) - now) / 1000)) });
    const d = kind === 'ride' ? await rideData(db, uid, now) : await commuteData(db, uid, now);
    const body = { at: Math.round(now / 1000), ...d };
    await db.from('widget_cache').upsert({ user_id: uid, kind, sig, body, exp: new Date(now + Math.min(TTL, d.next * 1000)).toISOString() }, { onConflict: 'user_id,kind' });
    return json(body);
  } catch (e) { console.error(String((e as Error).message ?? e).slice(0, 200)); return json({ error: 'weather' }, 502); }
});
