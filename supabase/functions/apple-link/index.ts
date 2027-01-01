import { createClient } from 'npm:@supabase/supabase-js@2';
import { appleGrant, signinReady } from '../_shared/apple-signin.ts';

// Sillage : garde le jeton Apple du compte juste après « Continuer avec Apple », pour pouvoir le révoquer
// quand le compte est supprimé (fonction delete-account). La page ne peut ni lire ni écrire la table apple_tokens.
// POST { code } (app iPhone) ou { refresh_token } (web), avec le jeton de session du compte (JWT vérifié).
//   → le jeton n'est gardé que si Apple confirme qu'il appartient à l'identité Apple de CE compte.
// Réponses : { ok: true } ; { error: 'auth' | 'input' | 'not_configured' | 'refused' | 'apple' | 'db' }.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: who } = await db.auth.getUser((req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, ''));
  const user = who?.user;
  if (!user) return json({ error: 'auth' }, 401);
  const subs = (user.identities ?? []).filter((i) => i.provider === 'apple').map((i) => String(i.identity_data?.sub ?? i.id));
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch (_) { /* corps vide */ }
  const str = (v: unknown) => (typeof v === 'string' && v.length > 0 && v.length <= 2000 ? v : '');
  const code = str(body.code), refresh = str(body.refresh_token);
  if (!subs.length || (!code && !refresh)) return json({ error: 'input' }, 400);
  if (!signinReady()) return json({ error: 'not_configured' }, 503);

  let g;
  try { g = await appleGrant(code ? { code } : { refresh }); } catch (e) { console.error('apple', String(e)); return json({ error: 'apple' }, 502); }
  if (!g || !subs.includes(g.sub)) return json({ error: 'refused' }, 403);
  const { error } = await db.from('apple_tokens')
    .upsert({ user_id: user.id, client_id: g.clientId, refresh_token: g.token, updated_at: new Date().toISOString() }, { onConflict: 'user_id,client_id' });
  if (error) { console.error('apple_tokens', error.message); return json({ error: 'db' }, 500); }
  return json({ ok: true });
});
