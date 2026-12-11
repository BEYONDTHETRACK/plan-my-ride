// Essais de la fonction `store` (achats Sillage.cc +) sans les vrais stores :
//   deno test --allow-net --allow-env supabase/tests/store_test.ts
// Faux Apple, faux Google et fausse base en mémoire ; la vraie fonction tourne sur le port 8000.
import 'npm:reflect-metadata@0.2.2';
import * as x509 from 'npm:@peculiar/x509@1.14.3';
import { appleEnts, entOpen, entOwner, googleEnt } from '../functions/store/core.ts';
import { verifyAppleJws } from '../functions/store/applejws.ts';

const eq = (a: unknown, b: unknown, msg = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg} : attendu ${JSON.stringify(b)}, obtenu ${JSON.stringify(a)}`); };
const b64url = (input: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input as ArrayBuffer);
  let bin = ''; bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fake = (payload: unknown) => `${b64url('{"alg":"none"}')}.${b64url(JSON.stringify(payload))}.x`;   // jeton non signé (réponses du faux Apple)
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
const NOW = Date.now(), DAY = 86400e3;

// ---- Fausse chaîne de certificats « Apple » pour signer de vraies transactions -------------------------------
const P384 = { name: 'ECDSA', namedCurve: 'P-384', hash: 'SHA-384' }, P256 = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
async function chain() {
  const rk = await crypto.subtle.generateKey(P384, true, ['sign', 'verify']), ik = await crypto.subtle.generateKey(P384, true, ['sign', 'verify']);
  const lk = await crypto.subtle.generateKey(P256, true, ['sign', 'verify']);
  const d = { notBefore: new Date(NOW - DAY), notAfter: new Date(NOW + 30 * DAY) };
  const root = await x509.X509CertificateGenerator.createSelfSigned({ serialNumber: '01', name: 'CN=Fausse racine', keys: rk, signingAlgorithm: P384, ...d });
  const inter = await x509.X509CertificateGenerator.create({ serialNumber: '02', subject: 'CN=Faux intermediaire', issuer: root.subject, publicKey: ik.publicKey, signingKey: rk.privateKey, signingAlgorithm: P384, ...d });
  const leaf = await x509.X509CertificateGenerator.create({ serialNumber: '03', subject: 'CN=Fausse feuille', issuer: inter.subject, publicKey: lk.publicKey, signingKey: ik.privateKey, signingAlgorithm: P384, ...d });
  const fp = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', root.rawData))).map((x) => x.toString(16).padStart(2, '0')).join('');
  const sign = async (payload: unknown, certs = [leaf, inter, root]) => {
    const head = b64url(JSON.stringify({ alg: 'ES256', x5c: certs.map((c) => c.toString('base64')) })), body = b64url(JSON.stringify(payload));
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, lk.privateKey, new TextEncoder().encode(`${head}.${body}`));
    return `${head}.${body}.${b64url(sig)}`;
  };
  return { fp, sign, leaf, inter, root };
}

Deno.test('preuve Apple : chaîne de certificats et signature', async () => {
  const c = await chain();
  const jws = await c.sign({ transactionId: '100', bundleId: 'cc.sillage.app' });
  eq((await verifyAppleJws(jws, c.fp))?.transactionId, '100', 'jeton authentique');
  eq(await verifyAppleJws(jws), null, 'racine qui n\'est pas celle d\'Apple');
  const [h, , s] = jws.split('.');
  eq(await verifyAppleJws(`${h}.${b64url(JSON.stringify({ transactionId: '999', bundleId: 'cc.sillage.app' }))}.${s}`, c.fp), null, 'contenu modifié');
  const other = await chain();
  eq(await verifyAppleJws(await other.sign({ transactionId: '100' }, [other.leaf, other.inter, c.root]), c.fp), null, 'intermédiaire non signé par la racine');
  eq(await verifyAppleJws(fake({ transactionId: '100' }), c.fp), null, 'jeton sans signature');
  eq(await verifyAppleJws(jws, c.fp, new Date(NOW + 60 * DAY)), null, 'certificats périmés');
});

const tx = (o: Record<string, unknown> = {}) => fake({ bundleId: 'cc.sillage.app', productId: 'cc.sillage.plus.month', transactionId: '201', originalTransactionId: '200',
  originalPurchaseDate: NOW - 40 * DAY, purchaseDate: NOW - 10 * DAY, expiresDate: NOW + 20 * DAY, environment: 'Sandbox', appAccountToken: A.toUpperCase(), ...o });
const statusRes = (status: number, t: Record<string, unknown> = {}, r: Record<string, unknown> = {}) => ({ environment: 'Sandbox', bundleId: 'cc.sillage.app',
  data: [{ subscriptionGroupIdentifier: 'g', lastTransactions: [{ status, originalTransactionId: '200', signedTransactionInfo: tx(t), signedRenewalInfo: fake({ autoRenewStatus: 1, ...r }) }] }] });

Deno.test('Apple : lecture des états d\'abonnement', () => {
  let e = appleEnts(statusRes(1))[0];
  eq([e.status, e.product, e.store_ref, e.account, e.auto_renew, entOpen(e)], ['active', 'month', '200', A, true, true], 'actif');
  e = appleEnts(statusRes(1, {}, { autoRenewStatus: 0 }))[0]; eq([e.status, e.auto_renew, entOpen(e)], ['active', false, true], 'résilié, encore payé');
  e = appleEnts(statusRes(2, { expiresDate: NOW - DAY }))[0]; eq([e.status, entOpen(e)], ['expired', false], 'expiré');
  e = appleEnts(statusRes(3, { expiresDate: NOW - DAY }))[0]; eq([e.status, entOpen(e)], ['expired', false], 'paiement en échec');
  e = appleEnts(statusRes(4, { expiresDate: NOW - DAY }, { gracePeriodExpiresDate: NOW + 5 * DAY }))[0]; eq([e.status, entOpen(e)], ['grace', true], 'délai de grâce');
  e = appleEnts(statusRes(5, { revocationDate: NOW - 3600e3 }))[0]; eq([e.status, entOpen(e)], ['refunded', false], 'remboursé');
  eq(appleEnts(statusRes(1, { bundleId: 'autre.app' })).length, 0, 'autre application');
  eq(appleEnts(statusRes(1, { productId: 'inconnu' })).length, 0, 'produit inconnu');
  e = appleEnts(statusRes(1, { productId: 'cc.sillage.plus.year' }))[0]; eq(e.product, 'year', 'annuel');
});

const gp = (state: string, o: Record<string, unknown> = {}, li: Record<string, unknown> = {}) => ({ subscriptionState: state, startTime: new Date(NOW - 10 * DAY).toISOString(),
  acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED', externalAccountIdentifiers: { obfuscatedExternalAccountId: A },
  lineItems: [{ productId: 'sillage_plus', expiryTime: new Date(NOW + 20 * DAY).toISOString(), autoRenewingPlan: { autoRenewEnabled: true }, offerDetails: { basePlanId: 'year' }, ...li }], ...o });
const TOK = 'jeton-google-' + 'x'.repeat(40);

Deno.test('Google : lecture des états d\'abonnement', () => {
  let e = googleEnt(gp('SUBSCRIPTION_STATE_ACTIVE'), TOK)!;
  eq([e.status, e.product, e.account, e.auto_renew, entOpen(e), e.ackPending], ['active', 'year', A, true, true, false], 'actif');
  e = googleEnt(gp('SUBSCRIPTION_STATE_CANCELED'), TOK)!; eq([e.status, e.auto_renew, entOpen(e)], ['active', false, true], 'résilié, encore payé');
  const past = { expiryTime: new Date(NOW - DAY).toISOString() };
  e = googleEnt(gp('SUBSCRIPTION_STATE_CANCELED', {}, past), TOK)!; eq(entOpen(e), false, 'résilié et fini');
  e = googleEnt(gp('SUBSCRIPTION_STATE_EXPIRED', {}, past), TOK)!; eq([e.status, entOpen(e)], ['expired', false], 'expiré');
  e = googleEnt(gp('SUBSCRIPTION_STATE_ON_HOLD'), TOK)!; eq(entOpen(e), false, 'paiement suspendu');
  e = googleEnt(gp('SUBSCRIPTION_STATE_PAUSED'), TOK)!; eq(entOpen(e), false, 'en pause');
  e = googleEnt(gp('SUBSCRIPTION_STATE_PENDING'), TOK)!; eq(entOpen(e), false, 'paiement en attente');
  e = googleEnt(gp('SUBSCRIPTION_STATE_IN_GRACE_PERIOD', {}, past), TOK)!; eq([e.status, entOpen(e)], ['grace', true], 'délai de grâce');
  e = googleEnt(gp('SUBSCRIPTION_STATE_ACTIVE', { acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING', linkedPurchaseToken: 'ancien', testPurchase: {} }), TOK)!;
  eq([e.ackPending, e.linked, e.environment], [true, 'ancien', 'Test'], 'à confirmer, remplace un ancien');
  eq(googleEnt(gp('SUBSCRIPTION_STATE_ACTIVE', {}, { productId: 'autre' }), TOK), null, 'autre produit');
});

Deno.test('à quel compte va l\'abonnement', () => {
  const u = (...a: Parameters<typeof entOwner>) => { const r = entOwner(...a); return [r.user, r.moved ?? null, r.conflict]; };
  eq(u('hook', null, B, A), [B, null, false], 'notification : compte déjà rattaché');
  eq(u('hook', null, null, A), [A, null, false], 'notification : compte glissé dans l\'achat');
  eq(u('hook', null, null, null), [null, null, false], 'notification : personne');
  eq(u('buy', A, null, A, false), [A, null, false], 'achat avec ce compte');
  eq(u('sync', A, A, B, false), [A, null, false], 'déjà le sien');
  eq(u('restore', A, null, null, false), [null, null, false], 'sans preuve, abonnement de personne');
  eq(u('restore', A, null, B, false), [null, null, true], 'sans preuve, acheté avec un autre compte');
  eq(u('restore', A, B, B, false), [null, null, true], 'sans preuve, rattaché à un autre : refusé');
  eq(u('restore', A, B, B, true), [A, B, false], 'restauration avec preuve : repris');
  eq(u('buy', A, B, A, true), [A, B, false], 'achat avec preuve : repris');
  eq(u('sync', A, B, B, true), [null, null, true], 'contrôle silencieux : jamais repris');
  eq(u('sync', A, null, B, true), [null, null, true], 'contrôle silencieux : acheté avec un autre compte');
  eq(u('sync', A, null, null, true), [A, null, false], 'contrôle silencieux : achat hors app, avec preuve');
  eq(u('restore', A, null, B, true), [A, null, false], 'restauration avec preuve, pas encore rattaché');
});

// ---- La vraie fonction, avec faux stores et fausse base ---------------------------------------------------------
type Row = Record<string, unknown>;
const DBM: Record<string, Row[]> = { entitlements: [], store_events: [], app_users: [{ user_id: A, status: 'active' }, { user_id: B, status: 'active' }],
  push_keys: [{ id: 1, cron_token: 'cron-secret' }], store_config: [{ id: 1, rtdn_token: 'rtdn-secret' }] };
const APPLE: Record<string, unknown> = {}, GOOGLE: Record<string, unknown> = {};
const calls: string[] = [];
const realFetch = globalThis.fetch;
let applePub: CryptoKey;

function rows(table: string, q: URLSearchParams) {
  let r = DBM[table] ?? [];
  for (const [k, v] of q) {
    if (['select', 'order', 'limit', 'on_conflict', 'columns'].includes(k)) continue;
    const [op, ...rest] = v.split('.'), val = rest.join('.');
    if (op === 'eq') r = r.filter((x) => String(x[k]) === val);
    else if (op === 'in') { const set = val.replace(/^\(|\)$/g, '').split(',').map((s) => s.replace(/^"|"$/g, '')); r = r.filter((x) => set.includes(String(x[k]))); }
    else if (op === 'lte') r = r.filter((x) => String(x[k]) <= val);
    else if (op === 'gte') r = r.filter((x) => String(x[k]) >= val);
  }
  return r;
}
globalThis.fetch = async (input: Request | URL | string, init?: RequestInit) => {
  const req = new Request(input as Request, init), u = new URL(req.url);
  if (u.hostname === 'localhost') return realFetch(req);
  calls.push(`${req.method} ${u.hostname}${u.pathname}`);
  const J = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
  if (u.hostname === 'base.test') {
    if (u.pathname === '/auth/v1/user') { const id = (req.headers.get('Authorization') ?? '').replace('Bearer jwt-', ''); return [A, B].includes(id) ? J({ id, email: 'x@y.z' }) : J({ msg: 'non' }, 401); }
    const table = u.pathname.replace('/rest/v1/', '');
    if (req.method === 'GET') { const r = rows(table, u.searchParams); return (req.headers.get('Accept') ?? '').includes('vnd.pgrst.object') ? (r.length === 1 ? J(r[0]) : r.length ? J({}, 406) : J({ code: 'PGRST116', details: '0 rows', message: 'x' }, 406)) : J(r); }
    if (req.method === 'POST') {
      const body = await req.json(), keys = (u.searchParams.get('on_conflict') ?? '').split(',').filter(Boolean);
      for (const row of Array.isArray(body) ? body : [body]) {
        const i = DBM[table].findIndex((x) => keys.length && keys.every((k) => x[k] === row[k]));
        if (i >= 0) DBM[table][i] = { ...DBM[table][i], ...row }; else DBM[table].push(row);
      }
      return J(null, 201);
    }
    if (req.method === 'PATCH') { const body = await req.json(); for (const x of rows(table, u.searchParams)) Object.assign(x, body); return J(null, 204); }
  }
  if (u.hostname.startsWith('api.storekit')) {
    // le jeton d'accès doit être signé par la clé de l'association, pour la bonne app
    const [h, p, s] = (req.headers.get('Authorization') ?? '').replace('Bearer ', '').split('.');
    const un = (x: string) => Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, applePub, un(s), new TextEncoder().encode(`${h}.${p}`));
    const claims = JSON.parse(new TextDecoder().decode(un(p))), head = JSON.parse(new TextDecoder().decode(un(h)));
    if (!ok || claims.aud !== 'appstoreconnect-v1' || claims.bid !== 'cc.sillage.app' || claims.iss !== 'issuer-1' || head.kid !== 'KEY1' || head.alg !== 'ES256' || claims.exp - claims.iat > 3600) return J({}, 401);
    const id = u.pathname.split('/').pop()!, env = u.hostname.includes('sandbox') ? 'Sandbox' : 'Production';
    const hit = APPLE[`${env}:${id}`];
    return hit ? J(hit) : J({ errorCode: 4040010 }, 404);
  }
  if (u.hostname === 'oauth2.googleapis.com') return J({ access_token: 'at', expires_in: 3600 });
  if (u.hostname === 'androidpublisher.googleapis.com') {
    if (req.headers.get('Authorization') !== 'Bearer at') return J({}, 401);
    if (u.pathname.endsWith(':acknowledge')) return J({});
    const tok = decodeURIComponent(u.pathname.split('/').pop()!);
    return GOOGLE[tok] ? J(GOOGLE[tok]) : J({}, 404);
  }
  return J({ unexpected: req.url }, 500);
};

async function boot() {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  applePub = k.publicKey;
  const pk = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('pkcs8', k.privateKey))));
  Deno.env.set('APPLE_IAP_PRIVATE_KEY', `-----BEGIN PRIVATE KEY-----\n${pk.match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----`);
  Deno.env.set('APPLE_IAP_ISSUER_ID', 'issuer-1'); Deno.env.set('APPLE_IAP_KEY_ID', 'KEY1');
  const r = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const rk = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('pkcs8', r.privateKey))));
  Deno.env.set('GOOGLE_PLAY_SERVICE_ACCOUNT', JSON.stringify({ client_email: 'sa@x.iam', private_key: `-----BEGIN PRIVATE KEY-----\n${rk}\n-----END PRIVATE KEY-----\n` }));
  Deno.env.set('SUPABASE_URL', 'https://base.test'); Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service'); Deno.env.set('SUPABASE_ANON_KEY', 'anon');
  await import('../functions/store/index.ts');
  await new Promise((r) => setTimeout(r, 300));
}
const call = async (body: unknown, user?: string, qs = '', headers: Record<string, string> = {}) => {
  const r = await realFetch('http://localhost:8000/store' + qs, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(user ? { Authorization: 'Bearer jwt-' + user } : {}), ...headers }, body: JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};
const ent = (ref: string) => DBM.entitlements.find((x) => x.store_ref === ref);

Deno.test({ name: 'fonction store : achats, restauration, notifications, contrôle horaire', sanitizeOps: false, sanitizeResources: false, fn: async () => {
  await boot();
  let r = await call({ platform: 'ios', mode: 'buy', purchases: [{ transactionId: '201' }] });
  eq(r.status, 401, 'sans compte');
  r = await call({ platform: 'ios', mode: 'buy', purchases: [] }, A); eq([r.status, r.error], [400, 'input'], 'sans achat');

  // iPhone : achat fait avec le compte A, en bac à sable (TestFlight)
  APPLE['Sandbox:201'] = statusRes(1);
  r = await call({ platform: 'ios', mode: 'buy', purchases: [{ transactionId: '201' }] }, A);
  eq([r.ok, r.plus, r.product, r.status], [true, true, 'month', 'active'], 'achat iPhone');
  eq([ent('200')?.user_id, ent('200')?.environment], [A, 'Sandbox'], 'droit écrit pour A');
  if (!calls.includes('GET api.storekit.apple.com/inApps/v1/subscriptions/201')) throw new Error('production non essayée d\'abord');

  // le compte B devine le numéro de transaction : refusé, rien ne bouge
  r = await call({ platform: 'ios', mode: 'restore', purchases: [{ transactionId: '201' }] }, B);
  eq([r.ok, r.plus, r.conflict, ent('200')?.user_id], [true, false, true, A], 'vol par numéro deviné refusé');
  // … même avec un faux jeton « signé »
  r = await call({ platform: 'ios', mode: 'restore', purchases: [{ transactionId: '201', jws: fake({ transactionId: '201', bundleId: 'cc.sillage.app' }) }] }, B);
  eq([r.plus, r.conflict, ent('200')?.user_id], [false, true, A], 'faux jeton refusé');

  // Notification d'Apple : renouvellement (l'état est redemandé à Apple), puis la même rejouée
  APPLE['Sandbox:200'] = statusRes(1, { transactionId: '202', expiresDate: NOW + 50 * DAY });
  const note = { signedPayload: fake({ notificationType: 'DID_RENEW', notificationUUID: 'n-1', data: { bundleId: 'cc.sillage.app', environment: 'Sandbox', signedTransactionInfo: tx({ transactionId: '202' }) } }) };
  r = await call(note, undefined, '?hook=apple'); eq([r.status, r.ok], [200, true], 'notification Apple');
  eq(Date.parse(String(ent('200')?.ends_at)) > NOW + 40 * DAY, true, 'fin repoussée');
  r = await call(note, undefined, '?hook=apple'); eq(r.dup, true, 'notification rejouée ignorée');
  r = await call({ signedPayload: fake({ notificationType: 'TEST', notificationUUID: 'n-t' }) }, undefined, '?hook=apple'); eq(r.skip, true, 'notification d\'essai');
  // Remboursement
  APPLE['Sandbox:200'] = statusRes(5, { revocationDate: NOW - 1000 });
  r = await call({ signedPayload: fake({ notificationType: 'REFUND', notificationUUID: 'n-2', data: { bundleId: 'cc.sillage.app', environment: 'Sandbox', signedTransactionInfo: tx() } }) }, undefined, '?hook=apple');
  eq(ent('200')?.status, 'refunded', 'remboursé');

  // Android : achat du compte A, à confirmer ; puis le compte B restaure sur le même téléphone (le jeton vaut preuve)
  GOOGLE[TOK] = gp('SUBSCRIPTION_STATE_ACTIVE', { acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING' });
  r = await call({ platform: 'android', mode: 'buy', purchases: [{ purchaseToken: TOK }] }, A);
  eq([r.plus, r.product, ent(TOK)?.user_id], [true, 'year', A], 'achat Android');
  if (!calls.some((c) => c.endsWith(':acknowledge'))) throw new Error('achat Google non confirmé');
  r = await call({ platform: 'android', mode: 'sync', purchases: [{ purchaseToken: TOK }] }, B);
  eq([r.plus, r.conflict, ent(TOK)?.user_id], [false, true, A], 'contrôle silencieux : pas de transfert');
  r = await call({ platform: 'android', mode: 'restore', purchases: [{ purchaseToken: TOK }] }, B);
  eq([r.plus, ent(TOK)?.user_id, (ent(TOK)?.detail as Row).moved_from], [true, B, A], 'restauration : transfert vers B');
  r = await call({ platform: 'android', mode: 'restore', purchases: [{ purchaseToken: 'jeton-inconnu-' + 'y'.repeat(30) }] }, A);
  eq([r.ok, r.plus, r.found], [true, false, false], 'jeton inconnu');

  // Notification Google : mauvais jeton d'adresse, puis expiration
  const push = (n: unknown, id: string) => ({ message: { messageId: id, data: btoa(JSON.stringify({ version: '1.0', packageName: 'cc.sillage.app', eventTimeMillis: '1', ...(n as Row) })) } });
  r = await call(push({ subscriptionNotification: { notificationType: 13, purchaseToken: TOK } }, 'm-1'), undefined, '?hook=google&token=faux');
  eq(r.status, 401, 'notification Google sans le bon jeton');
  GOOGLE[TOK] = gp('SUBSCRIPTION_STATE_EXPIRED', {}, { expiryTime: new Date(NOW - 1000).toISOString() });
  r = await call(push({ subscriptionNotification: { notificationType: 13, purchaseToken: TOK } }, 'm-1'), undefined, '?hook=google&token=rtdn-secret');
  eq([r.ok, ent(TOK)?.status, ent(TOK)?.user_id], [true, 'expired', B], 'expiration Google');
  r = await call(push({ testNotification: { version: '1.0' } }, 'm-2'), undefined, '?hook=google&token=rtdn-secret'); eq(r.skip, true, 'notification d\'essai Google');

  // Contrôle horaire : un abonnement arrivé à sa fin a été renouvelé sans notification
  DBM.entitlements.push({ user_id: A, source: 'apple', store_ref: '300', status: 'active', environment: 'Production', ends_at: new Date(NOW - 3600e3).toISOString(), updated_at: new Date(NOW - 2 * DAY).toISOString() });
  APPLE['Production:300'] = { environment: 'Production', bundleId: 'cc.sillage.app', data: [{ lastTransactions: [{ status: 1, originalTransactionId: '300',
    signedTransactionInfo: tx({ originalTransactionId: '300', transactionId: '305', environment: 'Production', expiresDate: NOW + 30 * DAY }), signedRenewalInfo: fake({ autoRenewStatus: 1 }) }] }] };
  r = await call({ action: 'cron' }, undefined, '', { 'x-cron-token': 'faux' }); eq(r.status, 401, 'contrôle horaire sans jeton');
  r = await call({ action: 'cron' }, undefined, '', { 'x-cron-token': 'cron-secret' });
  eq([r.ok, r.done >= 1, Date.parse(String(ent('300')?.ends_at)) > NOW + 20 * DAY], [true, true, true], 'renouvellement rattrapé');
} });
