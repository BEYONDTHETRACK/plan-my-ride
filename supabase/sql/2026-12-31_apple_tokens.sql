-- Jetons « Connexion avec Apple » (31/12/2026) : gardés seulement pour les révoquer à la suppression du compte (exigé par Apple).
-- Écrits par la fonction `apple-link`, lus par `delete-account`, avec la clé de service : RLS sans politique, rien n'est accessible depuis la page.
-- Inutilisables sans la clé .p8 (secret Supabase APPLE_SIGNIN_PRIVATE_KEY).
create table if not exists public.apple_tokens (
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id text not null check (client_id in ('cc.sillage.app', 'cc.sillage.web')),
  refresh_token text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, client_id)
);
alter table public.apple_tokens enable row level security;
revoke all on public.apple_tokens from anon, authenticated;
