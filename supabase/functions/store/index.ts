import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { appleEnts, asUuid, BUNDLE_ID, type Ent, entOpen, entOwner, googleEnt, jwsPayload, type Mode } from './core.ts';
import { appleReady, appleStatus } from './apple.ts';
import { googleAck, googleReady, googleStatus } from './google.ts';

// Sillage.cc + : abonnements achetés dans l'app (11/12/2026). Seule cette fonction écrit dans `entitlements` ;
// un déclencheur recalcule app_users.plus_until (fin la plus lointaine des droits en cours).
// Jamais confiance dans ce que dit l'app : l'état de l'abonnement est toujours redemandé à Apple ou à Google.
//
// 1. L'app, avec le jeton de session du compte :
//    POST { platform: 'ios', mode, purchases: [{ transactionId, jws }] }
//    POST { platform: 'android', mode, purchases: [{ purchaseToken }] }
//    mode : 'buy' (achat à l'instant), 'restore' (bouton « Restaurer mes achats »), 'sync' (contrôle silencieux au démarrage).
//    → { ok: true, plus, until, product, status, auto_renew, conflict } ; conflict = abonnement rattaché à un autre compte Sillage.
//    Rattacher à ce compte un abonnement qui n'est pas déjà le sien : seulement avec 'buy' ou 'restore', et avec une preuve
//    (jeton d'achat Google, impossible à deviner ; transaction signée par Apple, ou achat fait avec ce compte).
//    Erreurs : { ok: false, error: 'auth' | 'input' | 'not_configured' | 'store' }.
// 2. Apple (App Store Server Notifications V2) : POST ?hook=apple { signedPayload }.
// 3. Google (Pub/Sub, notifications en temps réel) : POST ?hook=google&token=<store_config.rtdn_token>.
// 4. pg_cron, chaque heure : POST { action: 'cron' } avec l'en-tête x-cron-token (push_keys) : recontrôle les abonnements
//    proches de leur fin ou finis depuis moins de 3 jours (renouvellement ou arrêt qu'une notification aurait manqué).
// Secrets (saisis dans Supabase, jamais dans le dépôt) : voir apple.ts et google.ts. Sans eux : 'not_configured'.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// La vérification des certificats est chargée seulement quand il y a une preuve à lire : si elle ne se charge pas, l'achat
// fait avec le compte connecté passe quand même (il n'a pas besoin de preuve).
async function verifyJws(jws: unknown): Promise<Record<string, unknown> | null> {
  try { return await (await import('./applejws.ts')).verifyAppleJws(jws); } catch (e) { console.error('applejws', e); return null; }
}

type Applied = { open: boolean; mine: boolean; conflict: boolean; ent: Ent };

// Écrit (ou met à jour) le droit. `proof` : l'appelant a prouvé que l'abonnement est à lui (voir plus haut).
async function apply(db: SupabaseClient, ent: Ent, mode: Mode, caller: string | null, proof = false): Promise<Applied> {
  const none = { open: false, mine: false, conflict: false, ent };
  const { data: ex } = await db.from('entitlements').select('user_id,detail').eq('source', ent.source).eq('store_ref', ent.store_ref).maybeSingle();
  let account = ent.account;
  if (mode === 'hook' && !ex && account) {
    const { data: u } = await db.from('app_users').select('user_id').eq('user_id', account).maybeSingle();
    if (!u) account = null;
  }
  const own = entOwner(mode, caller, ex?.user_id ?? null, account, proof);
  if (!own.user) return { ...none, conflict: own.conflict };
  const old = (ex?.detail ?? {}) as Record<string, unknown>;
  const detail = { ...ent.detail,
    ...(old.moved_from ? { moved_from: old.moved_from, moved_at: old.moved_at } : {}),
    ...(own.moved ? { moved_from: own.moved, moved_at: new Date().toISOString() } : {}) };
  const { error } = await db.from('entitlements').upsert({
    user_id: own.user, source: ent.source, store_ref: ent.store_ref, product: ent.product, starts_at: ent.starts_at, ends_at: ent.ends_at,
    status: ent.status, auto_renew: ent.auto_renew, environment: ent.environment, detail, updated_at: new Date().toISOString(),
  }, { onConflict: 'source,store_ref' });
  if (error) throw new Error('db ' + error.message);
  if (ent.linked) {
    await db.from('entitlements').update({ status: 'expired', updated_at: new Date().toISOString() })
      .eq('source', 'google').eq('store_ref', ent.linked).in('status', ['active', 'grace']);
  }
  if (ent.source === 'google' && ent.ackPending && entOpen(ent)) await googleAck(ent.store_ref);
  return { open: entOpen(ent), mine: own.user === caller, conflict: false, ent };
}

const seen = async (db: SupabaseClient, source: string, id: string) =>
  !!id && !!(await db.from('store_events').select('event_id').eq('source', source).eq('event_id', id).maybeSingle()).data;
const mark = async (db: SupabaseClient, source: string, id: string, kind: string) => {
  if (id) await db.from('store_events').upsert({ source, event_id: id.slice(0, 200), kind: kind.slice(0, 60) }, { onConflict: 'source,event_id' });
};

async function hookApple(req: Request, db: SupabaseClient) {
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch (_) { return json({ error: 'input' }, 400); }
  const p = jwsPayload(body.signedPayload);
  if (!p) return json({ error: 'input' }, 400);
  const type = String(p.notificationType ?? ''), uuid = String(p.notificationUUID ?? '');
  const data = (p.data ?? {}) as Record<string, unknown>;
  if (type === 'TEST' || (data.bundleId && data.bundleId !== BUNDLE_ID)) return json({ ok: true, skip: true });
  const tx = jwsPayload(data.signedTransactionInfo);
  const id = String(tx?.originalTransactionId ?? tx?.transactionId ?? '');
  if (!id) return json({ ok: true, skip: true });
  if (await seen(db, 'apple', uuid)) return json({ ok: true, dup: true });
  if (!appleReady()) return json({ error: 'not_configured' }, 503);
  try {
    // le contenu de la notification n'est pas cru sur parole : on redemande l'état à Apple
    const st = await appleStatus(id, String(data.environment ?? ''));
    if (st.found) for (const ent of appleEnts(st.res)) await apply(db, ent, 'hook', null);
    await mark(db, 'apple', uuid, type + (p.subtype ? ':' + p.subtype : ''));
    return json({ ok: true });
  } catch (e) { console.error('apple hook', e); return json({ error: 'store' }, 500); }
}

async function hookGoogle(req: Request, db: SupabaseClient, token: string | null) {
  const { data: c } = await db.from('store_config').select('rtdn_token').eq('id', 1).maybeSingle();
  if (!token || !c?.rtdn_token || token !== c.rtdn_token) return json({ error: 'auth' }, 401);
  let n: Record<string, unknown> = {}, msgId = '';
  try {
    const body = await req.json();
    msgId = String(body?.message?.messageId ?? '');
    n = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(String(body?.message?.data ?? '')), (ch) => ch.charCodeAt(0))));
  } catch (_) { return json({ error: 'input' }, 400); }
  if (n.packageName !== BUNDLE_ID || n.testNotification) return json({ ok: true, skip: true });
  const sub = n.subscriptionNotification as { purchaseToken?: string; notificationType?: number } | undefined;
  const voided = n.voidedPurchaseNotification as { purchaseToken?: string; productType?: number } | undefined;
  const tok = sub?.purchaseToken ?? (voided?.productType === 1 ? voided.purchaseToken : '') ?? '';
  if (!tok) return json({ ok: true, skip: true });
  if (await seen(db, 'google', msgId)) return json({ ok: true, dup: true });
  if (!googleReady()) return json({ error: 'not_configured' }, 503);
  try {
    const st = await googleStatus(tok);
    const ent = st.found ? googleEnt(st.res, tok) : null;
    if (ent) { if (voided && !entOpen(ent)) ent.status = 'refunded'; await apply(db, ent, 'hook', null); }
    else if (voided) await db.from('entitlements').update({ status: 'refunded', updated_at: new Date().toISOString() }).eq('source', 'google').eq('store_ref', tok);
    await mark(db, 'google', msgId, voided ? 'voided' : 'sub:' + (sub?.notificationType ?? ''));
    return json({ ok: true });
  } catch (e) { console.error('google hook', e); return json({ error: 'store' }, 500); }
}

async function cron(db: SupabaseClient) {
  const now = Date.now();
  const { data: rows } = await db.from('entitlements').select('source,store_ref,status,environment,updated_at')
    .in('source', ['apple', 'google']).in('status', ['active', 'grace', 'expired'])
    .lte('ends_at', new Date(now + 2 * 3600e3).toISOString()).gte('ends_at', new Date(now - 3 * 86400e3).toISOString())
    .order('updated_at', { ascending: true }).limit(80);
  let done = 0, failed = 0;
  for (const r of rows ?? []) {
    // un abonnement déjà noté expiré n'est revu que toutes les 6 heures
    if (r.status === 'expired' && now - Date.parse(r.updated_at) < 6 * 3600e3) continue;
    try {
      if (r.source === 'apple' && appleReady()) {
        const st = await appleStatus(r.store_ref, r.environment);
        if (st.found) for (const ent of appleEnts(st.res)) await apply(db, ent, 'hook', null);
        done++;
      } else if (r.source === 'google' && googleReady()) {
        const st = await googleStatus(r.store_ref);
        const ent = st.found ? googleEnt(st.res, r.store_ref) : null;
        if (ent) await apply(db, ent, 'hook', null);
        else await db.from('entitlements').update({ status: 'expired', updated_at: new Date().toISOString() }).eq('source', 'google').eq('store_ref', r.store_ref);
        done++;
      }
    } catch (e) { failed++; console.error('cron', r.source, e); }
  }
  return json({ ok: true, seen: (rows ?? []).length, done, failed });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  if (Number(req.headers.get('content-length') ?? 0) > 200_000) return json({ error: 'input' }, 413);
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const url = new URL(req.url), hook = url.searchParams.get('hook');
  if (hook === 'apple') return hookApple(req, db);
  if (hook === 'google') return hookGoogle(req, db, url.searchParams.get('token'));

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch (_) { /* corps vide */ }
  if (body.action === 'cron') {
    const tok = req.headers.get('x-cron-token') ?? '';
    const { data: k } = await db.from('push_keys').select('cron_token').eq('id', 1).maybeSingle();
    if (!tok || !k?.cron_token || tok !== k.cron_token) return json({ error: 'auth' }, 401);
    return cron(db);
  }

  // Appel de l'app : compte connecté et actif
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: who } = await db.auth.getUser(jwt);
  const uid = asUuid(who?.user?.id);
  if (!uid) return json({ ok: false, error: 'auth' }, 401);
  const { data: acc } = await db.from('app_users').select('status').eq('user_id', uid).maybeSingle();
  if (!acc || acc.status !== 'active') return json({ ok: false, error: 'auth' }, 401);

  const mode: Mode = body.mode === 'buy' || body.mode === 'restore' ? body.mode : 'sync';
  const list = (Array.isArray(body.purchases) ? body.purchases : []).slice(0, 6) as Array<Record<string, unknown>>;
  if (!list.length) return json({ ok: false, error: 'input' }, 400);
  const res: Applied[] = [];
  try {
    if (body.platform === 'ios') {
      if (!appleReady()) return json({ ok: false, error: 'not_configured' }, 503);
      const done = new Set<string>();
      for (const p of list) {
        // la transaction signée par Apple prouve que l'achat vient bien de cet appareil
        const signed = p.jws ? await verifyJws(p.jws) : null;
        const proof = !!signed && signed.bundleId === BUNDLE_ID;
        const id = String(proof ? signed!.transactionId : p.transactionId ?? '');
        if (!id || done.has(id)) continue;
        done.add(id);
        const st = await appleStatus(id, proof ? String(signed!.environment ?? '') : null);
        if (!st.found) continue;
        for (const ent of appleEnts(st.res)) res.push(await apply(db, ent, mode, uid, proof));
      }
    } else if (body.platform === 'android') {
      if (!googleReady()) return json({ ok: false, error: 'not_configured' }, 503);
      for (const p of list) {
        const tok = String(p.purchaseToken ?? '');
        const st = await googleStatus(tok);
        const ent = st.found ? googleEnt(st.res, tok) : null;
        if (ent) res.push(await apply(db, ent, mode, uid, true));   // le jeton d'achat ne se devine pas : il vaut preuve
      }
    } else return json({ ok: false, error: 'input' }, 400);
  } catch (e) { console.error('store', e); return json({ ok: false, error: 'store' }, 502); }

  const mine = res.filter((r) => r.mine && r.open).sort((a, b) => Date.parse(b.ent.ends_at!) - Date.parse(a.ent.ends_at!))[0];
  return json({ ok: true, plus: !!mine, found: res.length > 0, conflict: !mine && res.some((r) => r.conflict),
    until: mine?.ent.ends_at ?? null, product: mine?.ent.product ?? null, status: mine?.ent.status ?? null, auto_renew: mine?.ent.auto_renew ?? null });
});
