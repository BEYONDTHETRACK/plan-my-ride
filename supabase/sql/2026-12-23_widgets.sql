-- Widgets iPhone (23/12/2026) : clés propres à chaque téléphone (empreinte seulement) et dernière réponse météo par compte.
-- Lues et écrites par la fonction `widget` avec la clé de service : RLS sans politique, rien n'est accessible depuis la page.
create table if not exists public.widget_tokens (
  hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  used_at timestamptz not null default now()
);
create index if not exists widget_tokens_user on public.widget_tokens (user_id);
create table if not exists public.widget_cache (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('ride', 'commute')),
  sig text not null,
  body jsonb not null,
  exp timestamptz not null,
  primary key (user_id, kind)
);
alter table public.widget_tokens enable row level security;
alter table public.widget_cache enable row level security;
