// Sillage.cc + : lecture des réponses des stores (aucun accès réseau ni base ici, pour pouvoir le tester seul).
// Une réponse d'Apple ou de Google devient un « droit » : qui paie quoi, jusqu'à quand, dans quel état.

export const BUNDLE_ID = 'cc.sillage.app';
// Identifiants des abonnements. Apple : 4 produits d'un même groupe ; Google : 1 abonnement à 4 plans de base.
export const APPLE_PRODUCTS: Record<string, string> = {
  'cc.sillage.plus.week': 'week', 'cc.sillage.plus.month': 'month', 'cc.sillage.plus.quarter': 'quarter', 'cc.sillage.plus.year': 'year',
};
export const GOOGLE_SUB = 'sillage_plus';
export const GOOGLE_PLANS = ['week', 'month', 'quarter', 'year'];

export type EntStatus = 'active' | 'grace' | 'expired' | 'refunded';
export type Ent = {
  source: 'apple' | 'google';
  store_ref: string;            // Apple : originalTransactionId ; Google : purchaseToken
  product: string | null;       // week | month | quarter | year
  starts_at: string | null;
  ends_at: string | null;
  status: EntStatus;
  auto_renew: boolean | null;
  environment: string | null;
  account: string | null;       // compte Sillage glissé dans l'achat (appAccountToken / obfuscatedExternalAccountId)
  detail: Record<string, unknown>;
  linked?: string | null;       // Google : jeton de l'abonnement remplacé
  ackPending?: boolean;         // Google : achat à confirmer sous 3 jours
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const asUuid = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return UUID.test(s) ? s : null;
};
const iso = (ms: unknown): string | null => {
  const n = typeof ms === 'string' ? Date.parse(ms) : Number(ms);
  return Number.isFinite(n) && n > 0 ? new Date(n).toISOString() : null;
};

// Contenu d'un jeton signé (JWS) : la partie du milieu, en JSON. La signature n'est pas vérifiée ici : on ne lit que des
// jetons reçus d'Apple par une connexion authentifiée, ou des jetons dont on redemande ensuite le contenu à Apple.
export function jwsPayload(jws: unknown): Record<string, unknown> | null {
  try {
    const p = String(jws).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(p + '='.repeat((4 - p.length % 4) % 4));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
  } catch (_) { return null; }
}

// Un droit donne-t-il l'accès maintenant ?
export const entOpen = (e: Pick<Ent, 'status' | 'ends_at'>, now = Date.now()): boolean =>
  (e.status === 'active' || e.status === 'grace') && !!e.ends_at && Date.parse(e.ends_at) > now;

// Apple : réponse de « Get All Subscription Statuses ».
// status : 1 actif, 2 expiré, 3 nouvelle tentative de paiement (plus d'accès), 4 délai de grâce (accès gardé), 5 révoqué (remboursé).
export function appleEnts(res: unknown, now = Date.now()): Ent[] {
  const out: Ent[] = [];
  const r = (res ?? {}) as { bundleId?: string; environment?: string; data?: Array<{ lastTransactions?: Array<Record<string, unknown>> }> };
  for (const g of r.data ?? []) {
    for (const it of g.lastTransactions ?? []) {
      const tx = jwsPayload(it.signedTransactionInfo), rn = jwsPayload(it.signedRenewalInfo) ?? {};
      if (!tx || tx.bundleId !== BUNDLE_ID) continue;
      const product = APPLE_PRODUCTS[String(tx.productId)];
      const ref = String(it.originalTransactionId ?? tx.originalTransactionId ?? '');
      if (!product || !ref) continue;
      const st = Number(it.status);
      let status: EntStatus = 'expired', ends = iso(tx.expiresDate);
      if (st === 1) status = 'active';
      else if (st === 4) { status = 'grace'; ends = iso(rn.gracePeriodExpiresDate) ?? ends; }
      else if (st === 5 || tx.revocationDate) { status = 'refunded'; ends = iso(tx.revocationDate) ?? new Date(now).toISOString(); }
      if (status === 'active' && !(ends && Date.parse(ends) > now)) status = 'expired';
      out.push({
        source: 'apple', store_ref: ref, product, starts_at: iso(tx.originalPurchaseDate) ?? iso(tx.purchaseDate), ends_at: ends, status,
        auto_renew: rn.autoRenewStatus == null ? null : Number(rn.autoRenewStatus) === 1,
        environment: String(tx.environment ?? r.environment ?? '') || null,
        account: asUuid(tx.appAccountToken) ?? asUuid(rn.appAccountToken),
        detail: { transactionId: tx.transactionId ?? null, productId: tx.productId ?? null, status: st, storefront: tx.storefront ?? null,
          price: tx.price ?? null, currency: tx.currency ?? null, next: rn.autoRenewProductId ?? null, why: rn.expirationIntent ?? null },
      });
    }
  }
  return out;
}

// Google : réponse de purchases.subscriptionsv2.get.
export function googleEnt(p: unknown, token: string, now = Date.now()): Ent | null {
  const s = (p ?? {}) as {
    subscriptionState?: string; startTime?: string; linkedPurchaseToken?: string; acknowledgementState?: string; testPurchase?: unknown; regionCode?: string;
    externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string };
    lineItems?: Array<{ productId?: string; expiryTime?: string; autoRenewingPlan?: { autoRenewEnabled?: boolean }; offerDetails?: { basePlanId?: string }; latestSuccessfulOrderId?: string }>;
  };
  const items = (s.lineItems ?? []).filter((l) => l.productId === GOOGLE_SUB);
  if (!items.length || !token) return null;
  const last = items.reduce((a, b) => (Date.parse(b.expiryTime ?? '') || 0) > (Date.parse(a.expiryTime ?? '') || 0) ? b : a);
  const plan = String(last.offerDetails?.basePlanId ?? '');
  let ends = iso(last.expiryTime), status: EntStatus = 'expired';
  const st = String(s.subscriptionState ?? ''), future = !!ends && Date.parse(ends) > now;
  if (st === 'SUBSCRIPTION_STATE_ACTIVE' && future) status = 'active';
  else if (st === 'SUBSCRIPTION_STATE_CANCELED' && future) status = 'active';      // résilié : accès jusqu'à la fin payée
  else if (st === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD') { status = 'grace'; if (!future) ends = new Date(now + 24 * 3600e3).toISOString(); }
  return {
    source: 'google', store_ref: token, product: GOOGLE_PLANS.includes(plan) ? plan : null, starts_at: iso(s.startTime), ends_at: ends, status,
    auto_renew: st === 'SUBSCRIPTION_STATE_CANCELED' ? false : last.autoRenewingPlan ? last.autoRenewingPlan.autoRenewEnabled === true : null,
    environment: s.testPurchase ? 'Test' : 'Production',
    account: asUuid(s.externalAccountIdentifiers?.obfuscatedExternalAccountId),
    detail: { state: st, plan, order: last.latestSuccessfulOrderId ?? null, region: s.regionCode ?? null },
    linked: s.linkedPurchaseToken || null,
    ackPending: s.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING',
  };
}

// À qui va le droit ?
// - Notification d'un store ou contrôle horaire ('hook') : au compte déjà rattaché, sinon à celui glissé dans l'achat.
// - Appel d'un compte : à lui si l'abonnement est déjà le sien ou a été acheté avec lui. Sinon il faut une preuve d'achat
//   (`proof`) : elle suffit pour un abonnement encore rattaché à personne ; pour le reprendre à un autre compte Sillage,
//   il faut en plus un geste voulu ('buy', 'restore'), jamais le contrôle silencieux du démarrage ('sync').
//   Un seul compte Sillage à la fois par abonnement : le reprendre le retire à l'ancien compte (`moved`).
export type Mode = 'buy' | 'restore' | 'sync' | 'hook';
export function entOwner(mode: Mode, caller: string | null, existing: string | null, account: string | null, proof = false):
  { user: string | null; moved?: string; conflict: boolean } {
  if (mode === 'hook') return { user: existing ?? account ?? null, conflict: false };
  if (!caller) return { user: null, conflict: false };
  if (existing === caller) return { user: caller, conflict: false };
  if (!existing) {
    if (account === caller || (proof && (mode !== 'sync' || !account))) return { user: caller, conflict: false };
    return { user: null, conflict: !!account };
  }
  if (proof && mode !== 'sync') return { user: caller, moved: existing, conflict: false };
  return { user: null, conflict: true };
}
