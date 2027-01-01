// Connexion avec Apple, côté serveur : échange, contrôle et révocation des jetons (exigé par Apple à la suppression du compte).
// Doc Apple lue le 31/12/2026 : TN3194 et « Sign in with Apple REST API » (/auth/token, /auth/revoke).
// Secret Supabase (jamais dans le dépôt) : APPLE_SIGNIN_PRIVATE_KEY = contenu du fichier .p8 de la clé « Sillage Apple ».
// Facultatif : APPLE_SIGNIN_KEY_ID, si la clé change.

const TEAM_ID = '4YQ2S75863', KEY_ID = 'K3H97F3Y5A';
export const APP_ID = 'cc.sillage.app';   // jetons obtenus par l'app iPhone
export const WEB_ID = 'cc.sillage.web';   // jetons obtenus par la page web (Services ID)

const pem = () => (Deno.env.get('APPLE_SIGNIN_PRIVATE_KEY') ?? '').trim();
export const signinReady = () => !!pem();

function b64url(input: ArrayBuffer | string) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
  let bin = ''; bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Secret client d'Apple : jeton ES256 de 5 minutes, signé avec la clé .p8, propre à chaque identifiant (app ou web).
async function clientSecret(clientId: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000), kid = (Deno.env.get('APPLE_SIGNIN_KEY_ID') ?? '').trim() || KEY_ID;
  const head = b64url(JSON.stringify({ alg: 'ES256', kid }));
  const body = b64url(JSON.stringify({ iss: TEAM_ID, iat: now, exp: now + 300, aud: 'https://appleid.apple.com', sub: clientId }));
  const der = pem().replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(der), (c) => c.charCodeAt(0)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(sig)}`;
}

async function post(path: string, clientId: string, params: Record<string, string>) {
  return await fetch('https://appleid.apple.com' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({ client_id: clientId, client_secret: await clientSecret(clientId), ...params }),
  });
}

// Identifiant Apple (« sub ») du jeton d'identité reçu directement d'Apple (connexion chiffrée : pas besoin d'en revérifier la signature).
function subOf(idToken: unknown): string {
  try {
    const p = String(idToken).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return String(JSON.parse(atob(p + '='.repeat((4 - p.length % 4) % 4))).sub ?? '');
  } catch (_) { return ''; }
}

// App : code à usage unique → jeton durable. Web : jeton durable déjà reçu, seulement contrôlé.
// → { sub, token } ; null si Apple refuse. Lève une erreur si Apple ne répond pas.
export async function appleGrant(g: { code: string } | { refresh: string }): Promise<{ sub: string; token: string; clientId: string } | null> {
  const clientId = 'code' in g ? APP_ID : WEB_ID;
  const r = await post('/auth/token', clientId, 'code' in g ? { grant_type: 'authorization_code', code: g.code } : { grant_type: 'refresh_token', refresh_token: g.refresh });
  if (!r.ok) {
    console.error('apple token', clientId, r.status, (await r.text()).slice(0, 200));
    if (r.status >= 500) throw new Error('apple ' + r.status);
    return null;
  }
  const j = await r.json(), sub = subOf(j.id_token), token = String(j.refresh_token ?? ('refresh' in g ? g.refresh : ''));
  return sub && token ? { sub, token, clientId } : null;
}

export async function appleRevoke(clientId: string, token: string): Promise<boolean> {
  try {
    const r = await post('/auth/revoke', clientId, { token, token_type_hint: 'refresh_token' });
    if (!r.ok) console.error('apple revoke', clientId, r.status, (await r.text()).slice(0, 200));
    return r.ok;
  } catch (e) { console.error('apple revoke', clientId, String(e)); return false; }
}
