import { createClient } from 'npm:@supabase/supabase-js@2';

// Notifications Garmin (22/12/2026) : adresse à renseigner dans le portail Garmin (Endpoint configuration) pour
// « Activity Details » (Push), « Deregistrations » et « User Permissions Change ».
// Garmin attend une réponse 200 en moins de 30 s : on répond tout de suite et on traite ensuite (EdgeRuntime.waitUntil).
// Seules les sorties avec trace GPS sont gardées (table garmin_activities), réduites à un point tous les ~15 m.

const ok = () => new Response('ok', { status: 200 });
type Db = ReturnType<typeof createClient>;
type Sample = { latitudeInDegree?: number; longitudeInDegree?: number; elevationInMeters?: number };

function thin(samples: Sample[]) {
  const out: number[][] = []; let last: number[] | null = null;
  const R = 6371e3, rad = Math.PI / 180;
  for (const s of samples) {
    const la = Number(s.latitudeInDegree), lo = Number(s.longitudeInDegree);
    if (!isFinite(la) || !isFinite(lo) || (la === 0 && lo === 0)) continue;
    const e = isFinite(Number(s.elevationInMeters)) ? Math.round(Number(s.elevationInMeters) * 10) / 10 : null;
    const p = [Math.round(la * 1e6) / 1e6, Math.round(lo * 1e6) / 1e6, e as number];
    if (last) {
      const dx = (lo - last[1]) * rad * Math.cos(la * rad) * R, dy = (la - last[0]) * rad * R;
      if (dx * dx + dy * dy < 225) continue;
    }
    out.push(p); last = p;
  }
  if (out.length > 6000) { const k = Math.ceil(out.length / 6000); return out.filter((_, i) => i % k === 0 || i === out.length - 1); }
  return out;
}

async function userOf(db: Db, gid: string) {
  const { data } = await db.from('garmin_links').select('user_id,access_token').eq('garmin_user_id', gid).maybeSingle();
  return data as { user_id: string; access_token: string } | null;
}

async function details(db: Db, items: Record<string, unknown>[]) {
  for (const it of items) {
    const u = await userOf(db, String(it.userId ?? '')); if (!u) continue;
    let list: Record<string, unknown>[] = [it];
    if (typeof it.callbackURL === 'string' && it.callbackURL.startsWith('https://apis.garmin.com/')) { // ping : on va chercher les données
      try {
        let r = await fetch(it.callbackURL);
        if (r.status === 401) r = await fetch(it.callbackURL, { headers: { Authorization: 'Bearer ' + u.access_token } });
        if (!r.ok) continue; list = await r.json();
      } catch (_) { continue; }
    }
    for (const a of list) {
      const s = (a.summary ?? {}) as Record<string, unknown>;
      const pts = thin(Array.isArray(a.samples) ? a.samples as Sample[] : []);
      if (pts.length < 2) continue; // sortie sans GPS (salle, home trainer…)
      await db.from('garmin_activities').upsert({
        summary_id: String(a.summaryId), user_id: u.user_id, activity_id: a.activityId != null ? String(a.activityId) : null,
        name: s.activityName ? String(s.activityName).slice(0, 120) : null, type: s.activityType ? String(s.activityType) : null,
        start_at: s.startTimeInSeconds ? new Date(Number(s.startTimeInSeconds) * 1000).toISOString() : null,
        tz_offset: s.startTimeOffsetInSeconds != null ? Number(s.startTimeOffsetInSeconds) : null,
        duration_s: s.durationInSeconds != null ? Number(s.durationInSeconds) : null,
        distance_m: s.distanceInMeters != null ? Number(s.distanceInMeters) : null,
        gain_m: s.totalElevationGainInMeters != null ? Number(s.totalElevationGainInMeters) : null,
        device: s.deviceName ? String(s.deviceName).slice(0, 80) : null, pts, received_at: new Date().toISOString() });
    }
  }
}

async function gone(db: Db, items: Record<string, unknown>[]) { // l'utilisateur a coupé le lien chez Garmin
  for (const it of items) {
    const u = await userOf(db, String(it.userId ?? '')); if (!u) continue;
    await db.from('garmin_activities').delete().eq('user_id', u.user_id);
    await db.from('garmin_links').delete().eq('user_id', u.user_id);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return ok();
  const ID = Deno.env.get('GARMIN_CLIENT_ID') ?? '';
  const cid = req.headers.get('garmin-client-id') ?? '';
  if (ID && cid && cid !== ID) return new Response('forbidden', { status: 403 });
  let b: Record<string, unknown> = {}; try { b = await req.json(); } catch (_) { return ok(); }
  console.log('garmin-hook', Object.keys(b).join(','), cid ? 'id' : 'sans id');
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const job = (async () => {
    try {
      if (Array.isArray(b.activityDetails)) await details(db, b.activityDetails as Record<string, unknown>[]);
      // une coupure efface des données : seulement si l'en-tête garmin-client-id est bien celui de Sillage
      if (Array.isArray(b.deregistrations) && ID && cid === ID) await gone(db, b.deregistrations as Record<string, unknown>[]);
      if (Array.isArray(b.userPermissionsChange) && ID && cid === ID)
        await gone(db, (b.userPermissionsChange as Record<string, unknown>[]).filter(x => Array.isArray(x.permissions) && !(x.permissions as unknown[]).length)); // plus aucune permission
    } catch (e) { console.error('garmin-hook', e); }
  })();
  // @ts-ignore EdgeRuntime existe sur Supabase
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(job); else await job;
  return ok();
});
