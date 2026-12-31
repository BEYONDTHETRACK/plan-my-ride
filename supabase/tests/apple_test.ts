// Essais des fonctions `apple-link` et `delete-account` (révocation Apple) sans le vrai Apple :
//   deno test --allow-net --allow-env supabase/tests/apple_test.ts
// Faux Apple et fausse base en mémoire ; les vraies fonctions sont appelées directement.
const eq = (a: unknown, b: unknown, msg = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg} : attendu ${JSON.stringify(b)}, obtenu ${JSON.stringify(a)}`); };
const b64 = (s: string) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const un = (x: string) => Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', C = '33333333-3333-4333-8333-333333333333';
type Row = Record<string, string>;
const USERS: Record<string, Row[]> = { [A]: [{ provider: 'email' }, { provider: 'apple', sub: 'sub-A' }], [B]: [{ provider: 'google', sub: 'g' }], [C]: [{ provider: 'apple', sub: 'sub-C' }] };
let TOKENS: Row[] = [], deleted: string[] = [], revoked: string[] = [], appleDown = false, deleteFails = false;
let pub: CryptoKey;

globalThis.fetch = async (input: Request | URL | string, init?: RequestInit) => {
  const req = new Request(input as Request, init), u = new URL(req.url);
  const J = (b: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
  if (u.hostname === 'base.test') {
    if (u.pathname === '/auth/v1/user') {
      const id = (req.headers.get('Authorization') ?? '').split('.')[1] ? JSON.parse(atob((req.headers.get('Authorization') ?? '').split('.')[1])).sub : '';
      return USERS[id] ? J({ id, email: 'x@y.z', identities: USERS[id].map((i) => ({ provider: i.provider, id: i.sub, identity_data: { sub: i.sub } })) }) : J({ msg: 'non' }, 401);
    }
    if (u.pathname.startsWith('/auth/v1/admin/users/')) { const id = u.pathname.split('/').pop()!; if (req.method === 'GET') return J({ id, app_metadata: {}, identities: [] }); if (deleteFails) return J({ msg: 'non' }, 500); deleted.push(id); TOKENS = TOKENS.filter((t) => t.user_id !== id); return J({}); }
    if (u.pathname.startsWith('/storage/')) return J([]);
    if (u.pathname === '/rest/v1/app_users') return J([{ is_admin: false }]);
    if (u.pathname === '/rest/v1/apple_tokens') {
      if (req.method === 'GET') return J(TOKENS.filter((t) => 'eq.' + t.user_id === u.searchParams.get('user_id')));
      const row = await req.json(); TOKENS = TOKENS.filter((t) => t.user_id !== row.user_id || t.client_id !== row.client_id); TOKENS.push(row); return J(null, 201);
    }
  }
  if (u.hostname === 'appleid.apple.com') {
    if (appleDown) return J({}, 503);
    const f = new URLSearchParams(await req.text()), [h, p, s] = f.get('client_secret')!.split('.');
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, un(s), new TextEncoder().encode(`${h}.${p}`));
    const c = JSON.parse(atob(p)), k = JSON.parse(atob(h));
    if (!ok || k.alg !== 'ES256' || k.kid !== 'K3H97F3Y5A' || c.iss !== '4YQ2S75863' || c.aud !== 'https://appleid.apple.com' || c.sub !== f.get('client_id') || c.exp - c.iat > 15777000) return J({ error: 'invalid_client' }, 400);
    const id = (sub: string) => `x.${b64(JSON.stringify({ sub }))}.x`;
    if (u.pathname === '/auth/token') {
      const code = f.get('code') ?? '', rt = f.get('refresh_token') ?? '';
      if (f.get('grant_type') === 'authorization_code' && f.get('client_id') === 'cc.sillage.app' && code.startsWith('code-')) return J({ refresh_token: 'rt-app-' + code.slice(5), id_token: id('sub-' + code.slice(5)) });
      if (f.get('grant_type') === 'refresh_token' && f.get('client_id') === 'cc.sillage.web' && rt.startsWith('rt-web-')) return J({ id_token: id('sub-' + rt.slice(7)) });
      return J({ error: 'invalid_grant' }, 400);
    }
    if (u.pathname === '/auth/revoke') { revoked.push(f.get('client_id') + ':' + f.get('token')); return new Response(null, { status: 200 }); }
  }
  return J({ unexpected: req.url }, 500);
};

// Deno.serve remplacé : on garde le gestionnaire de chaque fonction pour l'appeler sans port réseau.
type H = (r: Request) => Promise<Response>;
const served: H[] = [];
(Deno as unknown as { serve: (h: H) => void }).serve = (h) => { served.push(h); };
const jwt = (id: string) => `x.${btoa(JSON.stringify({ sub: id, amr: [{ method: 'otp', timestamp: Math.floor(Date.now() / 1000) }] }))}.x`;
const call = async (i: number, body: unknown, user = '') => {
  const r = await served[i](new Request('http://f/', { method: 'POST', headers: user ? { Authorization: 'Bearer ' + jwt(user) } : {}, body: JSON.stringify(body) }));
  return { status: r.status, ...(await r.json()) };
};

Deno.test({ name: 'jeton Apple gardé à la connexion, révoqué à la suppression', sanitizeOps: false, sanitizeResources: false, fn: async () => {
  Deno.env.set('SUPABASE_URL', 'https://base.test'); Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'service'); Deno.env.set('SUPABASE_ANON_KEY', 'anon');
  Deno.env.delete('APPLE_SIGNIN_PRIVATE_KEY'); Deno.env.delete('BREVO_API_KEY');
  await import('../functions/apple-link/index.ts'); await import('../functions/delete-account/index.ts');
  const LINK = 0, DEL = 1;
  let r = await call(LINK, { code: 'code-A' }, A); eq([r.status, r.error], [503, 'not_configured'], 'clé pas encore saisie');
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair; pub = k.publicKey;
  const pk = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('pkcs8', k.privateKey))));
  Deno.env.set('APPLE_SIGNIN_PRIVATE_KEY', `-----BEGIN PRIVATE KEY-----\n${pk.match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`);

  r = await call(LINK, { code: 'code-A' }); eq(r.status, 401, 'sans compte');
  r = await call(LINK, { code: 'code-B' }, B); eq(r.status, 400, 'compte sans identité Apple');
  r = await call(LINK, {}, A); eq(r.status, 400, 'sans jeton');
  r = await call(LINK, { code: 'code-C' }, A); eq([r.status, r.error, TOKENS.length], [403, 'refused', 0], 'jeton d\'une autre personne refusé');
  r = await call(LINK, { code: 'faux' }, A); eq([r.status, TOKENS.length], [403, 0], 'code invalide');
  appleDown = true; r = await call(LINK, { code: 'code-A' }, A); eq(r.status, 502, 'Apple en panne'); appleDown = false;
  r = await call(LINK, { code: 'code-A' }, A); eq([r.ok, TOKENS[0].client_id, TOKENS[0].refresh_token], [true, 'cc.sillage.app', 'rt-app-A'], 'iPhone');
  r = await call(LINK, { refresh_token: 'rt-web-A' }, A); eq([r.ok, TOKENS.length, TOKENS[1].client_id], [true, 2, 'cc.sillage.web'], 'web');
  r = await call(LINK, { code: 'code-A' }, A); eq(TOKENS.length, 2, 'nouvelle connexion : pas de doublon');

  deleteFails = true; r = await call(DEL, { code: true }, A); eq([r.status, revoked.length], [500, 0], 'suppression ratée : rien de révoqué'); deleteFails = false;
  r = await call(DEL, { code: true }, A);
  eq([r.ok, r.apple, deleted, revoked.sort()], [true, 'revoked', [A], ['cc.sillage.app:rt-app-A', 'cc.sillage.web:rt-web-A']], 'révoqué pour l\'app et le web');
  r = await call(DEL, { code: true }, B); eq([r.ok, r.apple], [true, undefined], 'compte Google : rien à révoquer');
  r = await call(DEL, { code: true }, C); eq([r.ok, r.apple], [true, 'manual'], 'aucun jeton gardé : consigne affichée');
  TOKENS = [{ user_id: C, client_id: 'cc.sillage.app', refresh_token: 'rt-app-C' }]; appleDown = true;
  r = await call(DEL, { code: true }, C); eq([r.ok, r.apple], [true, 'manual'], 'Apple en panne : compte supprimé quand même');
} });
