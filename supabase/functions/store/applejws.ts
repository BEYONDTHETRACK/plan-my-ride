// Preuve d'achat Apple : vérifie qu'une transaction signée (JWS, StoreKit 2) vient bien d'Apple.
// La chaîne de certificats du jeton (x5c : feuille, intermédiaire, racine) doit remonter à « Apple Root CA - G3 »,
// reconnue par son empreinte SHA-256 publiée par Apple (https://support.apple.com/126047, lue le 11/12/2026).
// Sert seulement quand un compte veut rattacher un abonnement qui n'est pas déjà le sien : sans cette preuve, il suffirait
// de deviner un numéro de transaction pour prendre l'abonnement d'un autre.
import 'npm:reflect-metadata@0.2.2';
import * as x509 from 'npm:@peculiar/x509@1.14.3';

export const APPLE_ROOT_G3_SHA256 = '63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179';

const unb64 = (s: string) => { const p = s.replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(p + '='.repeat((4 - p.length % 4) % 4)), (c) => c.charCodeAt(0)); };
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, '0')).join('');

// → le contenu du jeton s'il est authentique, sinon null. `rootSha256` ne change que dans les essais.
export async function verifyAppleJws(jws: unknown, rootSha256 = APPLE_ROOT_G3_SHA256, now = new Date()): Promise<Record<string, unknown> | null> {
  try {
    const parts = String(jws).split('.');
    if (parts.length !== 3 || String(jws).length > 20000) return null;
    const head = JSON.parse(new TextDecoder().decode(unb64(parts[0])));
    if (head.alg !== 'ES256' || !Array.isArray(head.x5c) || head.x5c.length !== 3) return null;
    const [leaf, inter, root] = (head.x5c as string[]).map((c) => new x509.X509Certificate(c));
    if (hex(await crypto.subtle.digest('SHA-256', root.rawData)) !== rootSha256) return null;
    for (const c of [leaf, inter, root]) if (now < c.notBefore || now > c.notAfter) return null;
    if (!(await root.verify({ publicKey: root.publicKey, signatureOnly: true }))) return null;
    if (!(await inter.verify({ publicKey: root.publicKey, signatureOnly: true }))) return null;
    if (!(await leaf.verify({ publicKey: inter.publicKey, signatureOnly: true }))) return null;
    const key = await leaf.publicKey.export({ name: 'ECDSA', namedCurve: 'P-256' }, ['verify']);
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
    return ok ? JSON.parse(new TextDecoder().decode(unb64(parts[1]))) : null;
  } catch (_) { return null; }
}
