// @ts-nocheck : fonctions recopiées telles quelles de la page (test.html, « Prévisions sur 10 jours »), en JavaScript.
// Widget « Prévisions » (01/01/2027, choix d'Antoine : version 2, meilleur jour pour rouler). Même calcul que la page : si une de
// ces fonctions y change (skyFix, omFill, locKey, wxAtL, fcOver, fcAgg, fcBest), la recopier ici. fcDays et load sont adaptés
// (ni textes ni stockage du navigateur). Le lieu vient du téléphone à chaque demande et n'est écrit nulle part.
import { cv } from './forecast.ts';

const RAD = Math.PI / 180, FC_N = 7, FC_H = 4, FC_3H = 6, GUST_DANGER = 70, TTL = 30 * 60e3;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const VARS = 'temperature_2m,apparent_temperature,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day,sunshine_duration';
// modèles de locKey : identifiants Open-Meteo essayés dans l'ordre, horizon en jours (OM_MODELS de la page)
const MODELS = { arome: [['meteofrance_seamless'], 4], icon: [['dwd_icon_seamless', 'icon_seamless'], 7], ch: [['meteoswiss_icon_seamless'], 5],
  it: [['italia_meteo_arpae_icon_2i'], 3], knmi: [['knmi_seamless'], 10], dmi: [['dmi_seamless'], 10], ukmo: [['ukmo_seamless'], 7],
  ecmwf: [['ecmwf_ifs', 'ecmwf_ifs025'], 15], gfs: [['ncep_gfs_seamless', 'gfs_seamless'], 16], gem: [['gem_seamless', 'cmc_gem_seamless'], 10],
  geo: [['geosphere_seamless'], 15], chmi: [['chmi_aladin_seamless'], 15], jma: [['jma_seamless'], 11], met: [['metno_seamless'], 4] };

/* ---------- copie de la page ---------- */
function skyFix(L) {
  if (!L || !L.code || !L.sun || !L.day) return L;
  for (let i = 0; i < L.code.length; i++) {
    const c = L.code[i], s = L.sun[i] / 3600;
    if (!(c >= 1 && c <= 3) || !(L.day[i] > 0) || !isFinite(s)) continue;
    if (s >= 0.8) L.code[i] = 1; else if (s >= 0.4 && c === 3) L.code[i] = 2;
  }
  return L;
}
function omFill(wx, alt) {
  let filled = 0;
  wx.forEach((L, i) => {
    const B = alt[i]; if (!B) return; let any = false;
    const off = Math.round((L.t0 - B.t0) / 3600);
    for (const k of ['temp', 'app', 'pr', 'code', 'cc', 'ws', 'wd', 'gust', 'day', 'sun']) {
      const a = L[k], b = B[k]; if (!a || !b) continue;
      for (let j = 0; j < L.n; j++) if (isNaN(a[j]) && j + off >= 0 && j + off < B.n && !isNaN(b[j + off])) { a[j] = b[j + off]; if (k === 'temp') any = true; }
    }
    if (any) filled++;
  });
  return wx.length ? filled / wx.length : 0;
}
function locKey(la, lo) {
  if (la > 41.3 && la < 43.1 && lo > 8.5 && lo < 9.6) return 'arome';                              // Corse
  if (la > 45.8 && la < 47.85 && lo > 5.9 && lo < 10.5 && !(la < 46.5 && lo < 7)) return 'ch';   // Suisse et abords (Alpes françaises : AROME)
  if (la > 46.35 && la < 49.05 && lo > 9.5 && lo < 17.2 && !(la > 47.6 && lo < 12.9)) return 'geo'; // Autriche, Alpes de l'Est (Bavière : ICON)
  if (la > 48.55 && la < 51.06 && lo > 12.1 && lo < 18.9) return 'chmi';                           // Tchéquie
  if (la > 35.5 && la < 47.1 && lo > 7.5 && lo < 18.6 && !(la > 43.5 && lo < 7.7)) return 'it';    // Italie, Slovénie, Istrie
  if (la > 50 && la < 61 && lo > -11 && lo < 1.5 && !(la < 51 && lo > 1)) return 'ukmo';           // Royaume-Uni, Irlande
  if (la > 41.3 && la < 51.2 && lo > -5.2 && lo < 9.6) return 'arome';                             // France et abords
  if (la >= 51.2 && la < 53.7 && lo > 2.5 && lo < 7.3) return 'knmi';                              // Belgique du Nord, Pays-Bas
  if (la > 63 && la < 67 && lo > -25 && lo < -13) return 'dmi';                                    // Islande
  if (la > 54.4 && la < 72 && lo > 4 && lo < 32) return 'met';                                     // Scandinavie, Danemark, pays baltes
  if (la > 34 && la < 72 && lo > -11 && lo < 45) return 'icon';                                    // reste de l'Europe (ICON-EU)
  if (la > 24 && la < 46 && lo > 122 && lo < 146) return 'jma';                                    // Japon
  if (lo > -141 && lo < -52 && ((la >= 49 && lo < -95) || (la >= 47.5 && lo >= -95))) return 'gem'; // Canada
  if ((la > 24 && la < 50 && lo > -125 && lo < -66) || (la > 51 && la < 72 && lo > -170 && lo < -129) || (la > 18 && la < 23 && lo > -161 && lo < -154)) return 'gfs'; // États-Unis
  return 'ecmwf';
}
function wxAtL(L, tMs) {
  if (!L) return null;
  const x = (tMs / 1000 - L.t0) / 3600;
  if (x < 0 || x > L.n - 1) return null;
  const i = Math.floor(x), j = Math.min(i + 1, L.n - 1), f = x - i;
  const lp = a => { const v = a[i] + (a[j] - a[i]) * f; return isFinite(v) ? v : (isFinite(a[i]) ? a[i] : a[j]); };
  // l'interpolation de la direction passe par les composantes
  const u = L.ws[i] * Math.sin(L.wd[i] * RAD) * (1 - f) + L.ws[j] * Math.sin(L.wd[j] * RAD) * f;
  const v = L.ws[i] * Math.cos(L.wd[i] * RAD) * (1 - f) + L.ws[j] * Math.cos(L.wd[j] * RAD) * f;
  const near = f < 0.5 ? i : j;
  // précipitation horaire Open-Meteo = cumul de l'heure écoulée → on prend l'heure qui se termine
  const pIdx = Math.min(L.n - 1, Math.ceil(x));
  if (!isFinite(L.temp[i])) return null;
  // Ciel : même heure que la pluie (l'heure qui se termine). Pas de « pluie / bruine / neige / averses »
  // quand la prévision donne moins de 0,1 mm sur cette heure : on décrit alors la couverture nuageuse.
  let code = isFinite(L.code[pIdx]) ? L.code[pIdx] : L.code[near];
  const prH = isFinite(L.pr[pIdx]) ? L.pr[pIdx] : 0;
  if (code >= 51 && code <= 86 && prH < 0.1) { const cc = lp(L.cc); code = cc >= 85 ? 3 : cc >= 40 ? 2 : cc >= 15 ? 1 : 0; }
  return { temp: lp(L.temp), app: lp(L.app), pr: isFinite(L.pr[pIdx]) ? L.pr[pIdx] : 0, prob: lp(L.prob) || 0, cc: lp(L.cc),
    ws: lp(L.ws), wd: (Math.atan2(u, v) / RAD + 360) % 360, gust: lp(L.gust), code, day: L.day[near] > 0.5,
    sun: clamp((L.sun[pIdx] || 0) / 3600, 0, 1) };
}
function fcOver(B, R) {
  const o = Math.round((R.t0 - B.t0) / 3600);
  for (let j = 0; j < R.n; j++) { const i = j + o; if (i < 0 || i >= B.n || isNaN(R.temp[j])) continue;
    for (const k of ['temp', 'app', 'pr', 'code', 'cc', 'ws', 'wd', 'gust', 'day', 'sun']) if (!isNaN(R[k][j])) B[k][i] = R[k][j]; }
}
function fcAgg(H) {
  const ok = H.filter(Boolean); if (!ok.length) return null;
  const m = f => ok.reduce((s, w) => s + f(w), 0) / ok.length, wet = ok.reduce((a, w) => w.pr > a.pr ? w : a, ok[0]), top = ok.reduce((a, w) => w.ws > a.ws ? w : a, ok[0]);
  const g = ok.map(w => w.gust).filter(isFinite), day = ok.filter(w => w.day).length * 2 >= ok.length, pr = ok.reduce((s, w) => s + w.pr, 0);
  const codes = ok.map(w => w.code).filter(isFinite).sort((x, y) => x - y), storm = codes.find(c => c >= 95);
  const dry = codes.filter(c => c <= 48), code = storm || (pr >= 0.2 && wet.code >= 51 ? wet.code : dry.length ? dry[dry.length >> 1] : 3);
  return { temp: m(w => w.temp), amin: Math.min(...ok.map(w => w.app)), amax: Math.max(...ok.map(w => w.app)), pr, ws: top.ws, wd: top.wd, gust: g.length ? Math.max(...g) : NaN, code, day };
}
function fcBest(days) {
  let best = null;
  for (const d of days.slice(0, FC_3H)) for (const h of d.k < FC_H ? [7, 8, 9, 10, 11, 12, 13, 14, 15] : [9, 13]) {
    if (d.k === 0 && h <= d.h0) continue;
    const W = d.H.slice(h, h + 4); if (W.some(w => !w)) continue;
    const A = fcAgg(W), part = f => W.filter(f).length / 4, ws = W.reduce((s, w) => s + w.ws, 0) / 4;
    const sc = A.pr / 4 * 20 + part(w => w.pr >= 0.1) * 10 + part(w => w.app < 3) * 6 + Math.max(0, 5 - A.amin) * 0.5 + part(w => !w.day) * 5
      + Math.max(0, A.amax - 30) * 1.5 + Math.max(0, (A.gust || 0) - 40) * 0.3 + Math.max(0, ws - 15) * 0.3 + d.k * 0.4; // à météo égale, le jour le plus proche
    if (!best || sc < best.sc) best = { sc, k: d.k, h, A };
  }
  if (best) best.bad = best.A.pr >= 1 || best.A.gust >= GUST_DANGER || best.A.code >= 95;
  return best;
}
/* ---------- adapté ---------- */
async function om(la, lo, from, to, model) {
  const key = (Deno.env.get('OPENMETEO_API_KEY') || '').trim();
  const res = await fetch(`https://${key ? 'customer-api' : 'api'}.open-meteo.com/v1/forecast?${key ? 'apikey=' + encodeURIComponent(key) + '&' : ''}latitude=${la}&longitude=${lo}`
    + `&hourly=${VARS}${model ? '&models=' + model : ''}&wind_speed_unit=kmh&timeformat=unixtime&timezone=auto&start_date=${from}&end_date=${to}`, { signal: AbortSignal.timeout(12000) });
  const j = await res.json();
  if (!res.ok || j.error || !j.hourly) throw new Error(j.reason || 'open-meteo ' + res.status);
  const h = j.hourly, f = (k) => Array.isArray(h[k]) ? h[k].map((v) => v == null ? NaN : v) : h.time.map(() => NaN);
  return skyFix({ t0: h.time[0], off: j.utc_offset_seconds || 0, n: h.time.length, temp: f('temperature_2m'), app: f('apparent_temperature'), pr: f('precipitation'), prob: h.time.map(() => NaN),
    code: f('weather_code'), cc: f('cloud_cover'), ws: f('wind_speed_10m'), wd: f('wind_direction_10m'), gust: f('wind_gusts_10m'), day: f('is_day'), sun: f('sunshine_duration') });
}
async function omModel(src, la, lo, from, to) {
  let last;
  for (const id of MODELS[src][0]) {
    try { return await om(la, lo, from, to, id); }
    catch (e) { last = e; if (!/model|invalid|unknown|variant|not .*valid/i.test(String(e.message))) throw e; }
  }
  throw last;
}
const CACHE = new Map(); // en mémoire seulement, par lieu : petite et moyenne taille, ou deux téléphones au même endroit, ne comptent qu'une fois
async function load(la, lo, now) {
  const key = la + ',' + lo, c = CACHE.get(key); if (c && now - c.at < TTL) return c;
  const day = (k) => new Date(now + k * 864e5).toISOString().slice(0, 10), a = day(-1), z = day(FC_N);
  const k = locKey(la, lo), reg = k === 'ecmwf' ? null : k, quiet = () => null;
  const [base, R, G] = await Promise.all([omModel('ecmwf', la, lo, a, z).catch(quiet),
    reg ? omModel(reg, la, lo, a, day(Math.min(MODELS[reg][1], FC_N + 1) - 1)).catch(quiet) : null, omModel('gfs', la, lo, day(FC_3H - 1), z).catch(quiet)]);
  let B = base, auto = false;
  if (!B) { B = await om(la, lo, a, z, null); auto = true; }
  if (R) fcOver(B, R);
  if (!auto && (B.temp.some(isNaN) || B.gust.every(isNaN))) { const x = await om(la, lo, a, z, null).catch(quiet); if (x) omFill([B], [x]); }
  if (CACHE.size > 200) CACHE.clear();
  const r = { at: now, L: B, G }; CACHE.set(key, r); return r;
}
function fcDays(c, t) {
  const off = c.L.off, now = t + off * 1000, d0 = Math.floor(now / 864e5) * 864e5, out = [];
  for (let k = 0; k < FC_N; k++) {
    const u = d0 + k * 864e5, at = (L) => Array.from({ length: 24 }, (_, h) => wxAtL(L, u - off * 1000 + (h + 0.5) * 3600e3)), H = at(c.L), D = fcAgg(H.slice(8, 19));
    const tt = H.filter(Boolean).map((w) => w.temp); if (!D || tt.length < 12) break;
    const g = c.G && k >= FC_3H ? fcAgg(at(c.G).slice(8, 19)) : null;
    const d = { k, u, H, D, min: Math.min(...tt), max: Math.max(...tt), h0: k ? 0 : Math.floor((now - d0) / 3600e3) };
    if (k >= FC_3H) { const v = [D.pr, ...(g ? [g.pr] : [])], lo = Math.min(...v), hi = Math.max(...v), tr = hi < 0.5 ? 0 : lo >= 2 ? 2 : 1; if (tr < 2 && D.code >= 51) D.code = 3; }
    out.push(d);
  }
  return out;
}
const sky = (c) => c >= 95 ? 'storm' : (c >= 71 && c <= 77) || c === 85 || c === 86 ? 'snow' : c >= 51 ? 'rain' : c >= 3 ? 'cloud' : c === 2 ? 'part' : 'sun';
const WIND = [['vent très faible', 'very light wind'], ['vent faible', 'light wind'], ['vent modéré', 'moderate wind'], ['vent assez fort', 'fairly strong wind'], ['vent fort', 'strong wind'], ['vent très fort', 'very strong wind']];

// Réponse du widget : textes prêts à afficher. `next` : 3 h, ou plus tôt si le créneau choisi commence ou si le jour change.
export async function forecastData(p, now) {
  const la = +p.lat.toFixed(2), lo = +p.lon.toFixed(2), en = p.lang === 'en', u = { mi: p.mi, f: p.f };
  const c = await load(la, lo, now), days = fcDays(c, now), best = fcBest(days); if (!days.length) throw new Error('prévision vide');
  const fmt = (t, weekday) => { const s = new Intl.DateTimeFormat(en ? 'en-GB' : 'fr-FR', { weekday, timeZone: 'UTC' }).format(t); return s.charAt(0).toUpperCase() + s.slice(1); };
  const midnight = (days[0].u + 864e5 - c.L.off * 1000 - now) / 1000 + 60;
  const out = { next: Math.max(900, Math.round(Math.min(3 * 3600, midnight))), place: p.name, head: en ? 'Best day' : 'Meilleur jour', best: null, note: null,
    days: days.map((d) => ({ label: d.k ? fmt(d.u, 'short') : en ? 'Today' : 'Auj.', sky: sky(d.D.code), best: !!best && best.k === d.k })) };
  if (!best) return { ...out, note: en ? 'Forecast incomplete for now.' : 'Prévision incomplète pour l\'instant.' };
  const d = days[best.k], A = best.A, T = d.H.slice(best.h, best.h + 4).map((w) => w.temp), t0 = cv.t(u, Math.min(...T)), t1 = cv.t(u, Math.max(...T)), deg = u.f ? '°F' : '°C';
  const start = (d.u + best.h * 3600e3 - c.L.off * 1000 - now) / 1000 + 60; if (start > 0) out.next = Math.max(900, Math.round(Math.min(out.next, start)));
  const mm = u.mi ? `${Math.round(A.pr / 25.4 * 100) / 100} in` : `${String(Math.round(A.pr * 10) / 10).replace('.', en ? '.' : ',')} mm`;
  if (best.bad) out.head = en ? 'Least bad day' : 'Le moins mauvais jour';
  const short = A.code >= 95 ? (en ? 'Thunderstorm' : 'Orage') : A.pr < 0.1 ? (en ? 'Dry' : 'Au sec') : A.pr < 1 ? (en ? 'A few drops' : 'Quelques gouttes') : `${en ? 'Rain' : 'Pluie'} ${mm}`;
  // heures du créneau : toujours affichées, le reste de la journée peut être mouillé
  const slot = d.k < FC_H ? (en ? `${best.h}–${best.h + 4}:00` : `${best.h}–${best.h + 4} h`) : best.h < 12 ? (en ? 'morning' : 'matin') : en ? 'afternoon' : 'après-midi';
  const wind = `${cv.v(u, A.ws)} ${u.mi ? 'mph' : 'km/h'}`;
  return { ...out, best: { slot, day: d.k === 0 ? (en ? 'Today' : 'Aujourd\'hui') : d.k === 1 ? (en ? 'Tomorrow' : 'Demain') : fmt(d.u, 'long'), short,
    txt: `${short}, ${WIND[clamp(Math.floor(A.ws / 10), 0, 5)][en ? 1 : 0]}`, temp: t0 === t1 ? `${t0} ${deg}` : `${t0} ${en ? 'to' : 'à'} ${t1} ${deg}`,
    wind: `${slot.charAt(0).toUpperCase() + slot.slice(1)}, ${en ? 'wind' : 'vent'} ${wind}`, sky: sky(A.code), bad: best.bad } };
}
