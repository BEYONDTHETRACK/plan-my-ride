// Google Play Developer API : état d'un abonnement, demandé à Google avec un compte de service.
// Secret Supabase GOOGLE_PLAY_SERVICE_ACCOUNT : contenu du JSON d'un compte de service invité dans la Play Console
// (Utilisateurs et autorisations → « Afficher les données financières » et « Gérer les commandes et les abonnements »).
// À défaut, le compte de service de Firebase (FCM_SERVICE_ACCOUNT, déjà saisi pour les alertes) sert aussi, s'il a été
// invité de la même façon et si l'API « Google Play Android Developer » est activée dans son projet Google Cloud.
// Champs et adresses : ceux de la bibliothèque officielle @googleapis/androidpublisher 42.5.0 (lue le 11/12/2026).
import { BUNDLE_ID, GOOGLE_SUB } from './core.ts';

type ServiceAccount = { client_email: string; private_key: string };
const API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${BUNDLE_ID}/purchases`;

let SA: ServiceAccount | null | undefined;
let tokenCache: { at: string; exp: number } | null = null;
function loadSa(): ServiceAccount | null {
  if (SA !== undefined) return SA;
  SA = null;
  for (const name of ['GOOGLE_PLAY_SERVICE_ACCOUNT', 'FCM_SERVICE_ACCOUNT']) {
    try { const j = JSON.parse(Deno.env.get(name) ?? '') as ServiceAccount; if (j.private_key && j.client_email) { SA = j; break; } } catch (_) { /* secret absent */ }
  }
  return SA;
}
export function googleReady(): boolean { return !!loadSa(); }

function b64url(input: ArrayBuffer | string) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
  let bin = ''; bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function accessToken(): Promise<string> {
  const sa = loadSa()!, now = Math.floor(Date.now() / 1000);
  if (tokenCache && tokenCache.exp - 60 > now) return tokenCache.at;
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claims}.${b64url(sig)}` }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error('google token ' + res.status);
  tokenCache = { at: data.access_token, exp: now + (Number(data.expires_in) || 3600) };
  return data.access_token;
}

// État de l'abonnement de ce jeton d'achat. → { found: false } si Google ne le connaît pas (ou plus : jeton trop ancien).
export async function googleStatus(token: string): Promise<{ found: boolean; res?: unknown }> {
  const t = String(token).trim();
  if (t.length < 20 || t.length > 2000) return { found: false };
  const r = await fetch(`${API}/subscriptionsv2/tokens/${encodeURIComponent(t)}`, { headers: { Authorization: `Bearer ${await accessToken()}` } });
  if (r.ok) return { found: true, res: await r.json() };
  await r.arrayBuffer().catch(() => null);
  if (r.status === 404 || r.status === 410 || r.status === 400) return { found: false };
  if (r.status === 401) tokenCache = null;
  throw new Error('google ' + r.status);
}

// Confirme l'achat (sinon Google le rembourse au bout de 3 jours). L'app le fait déjà ; ceci est le filet de sécurité.
export async function googleAck(token: string): Promise<boolean> {
  try {
    const r = await fetch(`${API}/subscriptions/${GOOGLE_SUB}/tokens/${encodeURIComponent(token)}:acknowledge`, {
      method: 'POST', headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' }, body: '{}',
    });
    await r.arrayBuffer().catch(() => null);
    return r.ok;
  } catch (_) { return false; }
}
