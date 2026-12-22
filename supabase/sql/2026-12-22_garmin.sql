-- Liaison Garmin Connect (22/12/2026) : clés OAuth2 du compte Garmin d'un utilisateur.
-- Lues et écrites seulement par la fonction garmin (service role) : RLS sans aucune règle = aucun accès navigateur.
create table if not exists public.garmin_links (
  user_id uuid primary key references auth.users(id) on delete cascade,
  garmin_user_id text,
  access_token text not null,
  refresh_token text not null,
  expires_at timestamptz not null,
  refresh_expires_at timestamptz,
  linked_at timestamptz not null default now()
);
alter table public.garmin_links enable row level security;
-- Connexion en cours (état OAuth + vérificateur PKCE), effacée après l'échange ou au bout de 30 min.
create table if not exists public.garmin_pending (
  state text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  verifier text not null,
  return_to text,
  created_at timestamptz not null default now()
);
alter table public.garmin_pending enable row level security;
