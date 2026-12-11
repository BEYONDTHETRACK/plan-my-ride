-- Droits Sillage.cc + (11/12/2026) : abonnements achetés dans l'app (App Store, Google Play).
-- Un abonnement = une ligne de `entitlements`, écrite seulement par la fonction serveur `store` (clé de service) ;
-- app_users.plus_until = fin la plus lointaine des droits en cours (recalculée par déclencheur).
-- Les comptes plan = 'full' (testeurs, comptes offerts) et les admins ne sont pas touchés : ils gardent l'accès complet.
-- Les sources 'code' et 'admin' sont prévues pour plus tard (codes événement, comptes offerts datés).

create table if not exists public.entitlements (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  source text not null check (source in ('apple', 'google', 'code', 'admin')),
  store_ref text not null,            -- Apple : originalTransactionId ; Google : purchaseToken
  product text,                       -- week | month | quarter | year
  starts_at timestamptz,
  ends_at timestamptz,
  status text not null default 'active' check (status in ('active', 'grace', 'expired', 'refunded')),
  auto_renew boolean,
  environment text,                   -- Production | Sandbox (Apple, TestFlight compris) | Test (Google)
  detail jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source, store_ref)
);
create index if not exists entitlements_user on public.entitlements (user_id);
create index if not exists entitlements_end on public.entitlements (ends_at) where status in ('active', 'grace');
alter table public.entitlements enable row level security;
drop policy if exists entitlements_admin_read on public.entitlements;
create policy entitlements_admin_read on public.entitlements for select to authenticated using ((select public.is_admin()));

-- Notifications des stores déjà traitées (une notification rejouée n'est pas traitée deux fois). Clé de service seulement.
create table if not exists public.store_events (
  source text not null,
  event_id text not null,
  kind text,
  received_at timestamptz not null default now(),
  primary key (source, event_id)
);
alter table public.store_events enable row level security;

-- Jeton de l'adresse qui reçoit les notifications Google Play (Pub/Sub). Clé de service seulement.
create table if not exists public.store_config (
  id int primary key check (id = 1),
  rtdn_token text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
insert into public.store_config (id) values (1) on conflict do nothing;
alter table public.store_config enable row level security;

-- Fin d'accès du compte = fin la plus lointaine de ses droits en cours.
create or replace function public.ent_refresh(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v timestamptz;
begin
  select max(e.ends_at) into v from public.entitlements e
   where e.user_id = p_user and e.status in ('active', 'grace') and e.ends_at > now();
  update public.app_users u set plus_until = v where u.user_id = p_user and u.plus_until is distinct from v;
end $$;
revoke all on function public.ent_refresh(uuid) from public, anon, authenticated;

create or replace function public.ent_touch() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op <> 'INSERT' then perform public.ent_refresh(old.user_id); end if;
  if tg_op <> 'DELETE' and (tg_op = 'INSERT' or new.user_id is distinct from old.user_id
     or new.ends_at is distinct from old.ends_at or new.status is distinct from old.status) then
    perform public.ent_refresh(new.user_id);
  end if;
  return null;
end $$;
revoke all on function public.ent_touch() from public, anon, authenticated;
drop trigger if exists entitlements_touch on public.entitlements;
create trigger entitlements_touch after insert or update or delete on public.entitlements
  for each row execute function public.ent_touch();

-- Ce que l'app affiche dans « Moi » : l'offre du compte connecté, sa fin et son origine.
create or replace function public.plan_info() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); a public.app_users%rowtype; e public.entitlements%rowtype;
begin
  if uid is null then return jsonb_build_object('ok', false); end if;
  select * into a from public.app_users where user_id = uid;
  if not found then return jsonb_build_object('ok', false); end if;
  select * into e from public.entitlements
   where user_id = uid and status in ('active', 'grace') and ends_at > now()
   order by ends_at desc limit 1;
  return jsonb_build_object('ok', true,
    'plus', a.plan = 'full' or a.is_admin or (a.plus_until is not null and a.plus_until > now()),
    'why', case when a.is_admin then 'admin' when a.plan = 'full' then 'full' when e.id is not null then 'sub'
                when a.plus_until is not null and a.plus_until > now() then 'until' else 'free' end,
    'until', case when e.id is not null then e.ends_at else a.plus_until end,
    'source', e.source, 'product', e.product, 'auto_renew', e.auto_renew, 'status', e.status);
end $$;
revoke all on function public.plan_info() from public, anon;
grant execute on function public.plan_info() to authenticated;

-- Contrôle des abonnements proches de leur fin (renouvellement ou arrêt qu'une notification aurait manqué) : chaque heure.
select cron.unschedule('sillage-store-check') where exists (select 1 from cron.job where jobname = 'sillage-store-check');
select cron.schedule('sillage-store-check', '7 * * * *', $$
  select net.http_post(
    url := 'https://bsypkdsnhiepvcnhmfsm.supabase.co/functions/v1/store',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select cron_token from public.push_keys where id = 1)),
    body := '{"action":"cron"}'::jsonb,
    timeout_milliseconds := 120000);
$$);
