// App Store Server API : état des abonnements d'un client, demandé à Apple avec une clé de l'association.
// Secrets Supabase (jamais dans le dépôt), créés dans App Store Connect → Utilisateurs et accès → Intégrations → Achats intégrés :
//   APPLE_IAP_ISSUER_ID (« Issuer ID »), APPLE_IAP_KEY_ID (identifiant de la clé), APPLE_IAP_PRIVATE_KEY (contenu du fichier .p8).
// Adresses et jeton d'accès : ceux de la bibliothèque officielle d'Apple (app-store-server-library 3.1.0, lue le 11/12/2026).
import { BUNDLE_ID } from './core.ts';

const HOSTS = { Production: 'https://api.storekit.apple.com', Sandbox: 'https://api.storekit-sandbox.apple.com' };
type Env = keyof typeof HOSTS;

const cfg = () => ({ iss: Deno.env.get('APPLE_IAP_ISSUER_ID') ?? '', kid: Deno.env.get('APPLE_IAP_KEY_ID') ?? '', pem: Deno.env.get('APPLE_IAP_PRIVATE_KEY') ?? '' });
export function appleReady(): boolean { const c = cfg(); return !!(c.iss && c.kid && c.pem); }

function b64url(input: ArrayBuffer | string) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
  let bin = ''; bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

let tokenCache: { t: string; exp: number } | null = null;
async function bearer(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (tokenCache && tokenCache.exp - 30 > now) return tokenCache.t;
  const c = cfg();
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: c.kid, typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iss: c.iss, iat: now, exp: now + 300, aud: 'appstoreconnect-v1', bid: BUNDLE_ID }));
  const der = c.pem.replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(der), (ch) => ch.charCodeAt(0)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${head}.${body}`));
  tokenCache = { t: `${head}.${body}.${b64url(sig)}`, exp: now + 300 };
  return tokenCache.t;
}

// État des abonnements du client à qui appartient cette transaction (n'importe laquelle de ses transactions convient).
// Production d'abord, puis bac à sable (TestFlight, comptes de test) si Apple ne la connaît pas en production.
// → { found: false } si la transaction n'existe dans aucun des deux ; lève une erreur si Apple ne répond pas.
export async function appleStatus(transactionId: string, first?: string | null): Promise<{ found: boolean; res?: unknown; env?: Env }> {
  const id = String(transactionId).trim();
  if (!/^\d{1,40}$/.test(id)) return { found: false };
  const order: Env[] = first === 'Sandbox' ? ['Sandbox', 'Production'] : ['Production', 'Sandbox'];
  for (const env of order) {
    const r = await fetch(`${HOSTS[env]}/inApps/v1/subscriptions/${id}`, { headers: { Authorization: `Bearer ${await bearer()}` } });
    if (r.ok) return { found: true, res: await r.json(), env };
    await r.arrayBuffer().catch(() => null);
    if (r.status === 404 || r.status === 400) continue;   // inconnue dans cet environnement : on essaie l'autre
    if (r.status === 401) { tokenCache = null; throw new Error('apple 401'); }
    throw new Error('apple ' + r.status);
  }
  return { found: false };
}
