import { createClient } from 'npm:@supabase/supabase-js@2';
import { appleRevoke, signinReady } from '../_shared/apple-signin.ts';

// Sillage : suppression du compte par son titulaire (page Moi → « Supprimer mon compte », depuis le 29/10/2026 ;
// exigée par l'App Store et Google Play).
// POST { password } ou { code: true } avec le jeton de session du compte.
//   → vérifie le mot de passe (évite une suppression depuis un appareil laissé ouvert) ; pour un compte sans mot de passe
//     (Apple, Google), { code: true } : le jeton doit sortir d'un code reçu par e-mail il y a moins de 10 minutes
//     (amr « otp » / « magiclink » du jeton, déjà vérifié par Auth),
//   → refuse si c'est le dernier administrateur actif,
//   → Brevo (compte Beyond The Track, partagé avec UltraRide et BTT, depuis le 24/11/2026) :
//       contact seulement Sillage → supprimé ;
//       contact aussi d'une autre marque → retiré des listes Sillage (50, 51) et « Sillage » enlevé de MARQUE,
//       le reste de sa fiche est conservé,
//   → efface les photos d'avis de la Carte (espace public `poi-photos/<user_id>/`, que la cascade ne touche pas),
//   → supprime l'utilisateur Auth : la cascade efface app_users, routes, push_alerts, push_subs, usage_log, activity_log,
//     poi, poi_review, poi_check, poi_report (points, avis, « toujours là », signalements).
//   → compte lié à Apple : révoque la connexion Apple (jetons gardés par la fonction apple-link).
//     apple: 'revoked' = fait ; 'manual' = impossible (aucun jeton gardé, Apple ne répond pas) : la page explique comment
//     couper le lien dans les réglages Apple, comme le demande Apple (TN3194). Ne bloque jamais la suppression.
// Réponses : { ok: true, apple?: 'revoked' | 'manual' } ; { error: 'auth' | 'password' | 'last_admin' | 'delete' }.
// Secrets : BREVO_API_KEY (facultatif : sans lui, le contact Brevo n'est pas touché).

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const SILLAGE_LISTS = [50, 51];
const MARQUE = 'Sillage';

// Retire Sillage du contact Brevo sans toucher aux autres marques. Ne bloque jamais la suppression du compte.
async function brevoForget(email: string) {
  const key = (Deno.env.get('BREVO_API_KEY') || '').trim();
  if (!key) return;
  const hdr = { 'api-key': key, 'content-type': 'application/json', accept: 'application/json' };
  const url = `https://api.brevo.com/v3/contacts/${encodeURIComponent(email.toLowerCase())}?identifierType=email_id`;
  try {
    const g = await fetch(url, { headers: hdr });
    if (g.status === 404) return;
    if (!g.ok) { console.error('brevo get', g.status, (await g.text()).slice(0, 200)); return; }
    const c = await g.json();
    const marques = Array.isArray(c.attributes?.MARQUE) ? (c.attributes.MARQUE as string[]) : [];
    const autres = marques.filter((m) => m !== MARQUE);
    const autresListes = (c.listIds ?? []).filter((id: number) => !SILLAGE_LISTS.includes(id));
    if (!autres.length && !autresListes.length) {
      // Contact uniquement Sillage : suppression complète (promesse de la page Confidentialité).
      const d = await fetch(url, { method: 'DELETE', headers: hdr });
      if (!d.ok && d.status !== 404) console.error('brevo delete', d.status, (await d.text()).slice(0, 200));
      return;
    }
    // Contact partagé avec une autre marque : on ne retire que la partie Sillage.
    const unlink = (c.listIds ?? []).filter((id: number) => SILLAGE_LISTS.includes(id));
    const u = await fetch(url, {
      method: 'PUT', headers: hdr,
      body: JSON.stringify({ attributes: { MARQUE: autres }, ...(unlink.length ? { unlinkListIds: unlink } : {}) }),
    });
    if (!u.ok) console.error('brevo update', u.status, (await u.text()).slice(0, 200));
  } catch (e) { console.error('brevo', String(e)); }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const URL_ = Deno.env.get('SUPABASE_URL')!, ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
  const db = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch (_) { /* corps vide */ }

  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: who } = await db.auth.getUser(jwt);
  const user = who?.user;
  if (!user?.email) return json({ error: 'auth' }, 401);

  if (body.code === true) {
    // Preuve par code e-mail : le jeton doit venir d'une connexion par code (otp / magiclink) de moins de 10 minutes.
    let amr: Array<{ method?: string; timestamp?: number }> = [];
    try {
      const b64 = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      amr = JSON.parse(atob(b64 + '='.repeat((4 - b64.length % 4) % 4))).amr ?? [];
    } catch (_) { /* jeton illisible : refusé plus bas */ }
    const now = Math.floor(Date.now() / 1000);
    const fresh = amr.some((a) => (a.method === 'otp' || a.method === 'magiclink') && typeof a.timestamp === 'number' && now - a.timestamp <= 600);
    if (!fresh) return json({ error: 'password' }, 403);
  } else {
    // Mot de passe : même contrôle qu'une connexion.
    const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
    if (!password) return json({ error: 'password' }, 403);
    const chk = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
      method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: user.email, password }),
    });
    await chk.arrayBuffer().catch(() => null);
    if (!chk.ok) return json({ error: 'password' }, 403);
  }

  // Garder au moins un administrateur actif.
  const { data: me } = await db.from('app_users').select('is_admin').eq('user_id', user.id).maybeSingle();
  if (me?.is_admin) {
    const { count } = await db.from('app_users').select('user_id', { count: 'exact', head: true })
      .eq('is_admin', true).eq('status', 'active').neq('user_id', user.id);
    if (!count) return json({ error: 'last_admin' }, 409);
  }

  // Lettre d'info Sillage (compte Brevo partagé).
  await brevoForget(user.email);

  // Photos des avis de la Carte : le fichier public resterait joignable par son adresse après la suppression des lignes.
  try {
    for (let guard = 0; guard < 20; guard++) {
      const { data: files } = await db.storage.from('poi-photos').list(user.id, { limit: 100 });
      if (!files || !files.length) break;
      const { error: rmErr } = await db.storage.from('poi-photos').remove(files.map((f) => `${user.id}/${f.name}`));
      if (rmErr) { console.error('photos', rmErr.message); return json({ error: 'delete', detail: 'photos' }, 500); }
    }
  } catch (e) { console.error('photos', String(e)); return json({ error: 'delete', detail: 'photos' }, 500); }

  // Jetons Apple : lus avant la suppression (la cascade les efface), révoqués après (un échec plus haut laisse le compte intact).
  const hasApple = (user.identities ?? []).some((i) => i.provider === 'apple');
  const { data: toks, error: tokErr } = await db.from('apple_tokens').select('client_id, refresh_token').eq('user_id', user.id);
  if (tokErr) console.error('apple_tokens', tokErr.message);

  const { error } = await db.auth.admin.deleteUser(user.id);
  if (error) return json({ error: 'delete', detail: error.message.slice(0, 200) }, 500);

  if (!hasApple && !toks?.length) return json({ ok: true });
  const done = signinReady() && toks?.length ? await Promise.all(toks.map((t) => appleRevoke(t.client_id, t.refresh_token))) : [];
  return json({ ok: true, apple: done.length && done.every(Boolean) ? 'revoked' : 'manual' });
});
