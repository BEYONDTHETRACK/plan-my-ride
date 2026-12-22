-- Sorties Garmin reçues par garmin-hook (22/12/2026) : seulement les sorties avec trace GPS, gardées pour la liste d'import.
-- Lues par la fonction garmin (service role) ; RLS sans règle = aucun accès navigateur. Effacées avec le compte ou à la coupure du lien.
create table if not exists public.garmin_activities (
  summary_id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  activity_id text,
  name text,
  type text,
  start_at timestamptz,
  tz_offset integer,
  duration_s integer,
  distance_m double precision,
  gain_m double precision,
  device text,
  pts jsonb not null,
  received_at timestamptz not null default now()
);
create index if not exists garmin_activities_user on public.garmin_activities (user_id, start_at desc);
alter table public.garmin_activities enable row level security;

-- Origine d'un parcours (22/12/2026, migration routes_src) : 'garmin:<modèle>' pour une sortie importée de Garmin (logo Garmin dans Mes parcours).
alter table public.routes add column if not exists src text;
