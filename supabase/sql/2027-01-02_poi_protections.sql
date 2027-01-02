-- Carte : signaler un point et masquer un auteur (02/01/2027, règle 1.2 de l'App Store sur les contenus des utilisateurs).
-- PAS ENCORE APPLIQUÉ. À passer une fois sur le projet plan-my-ride, avec l'accord d'Antoine. Rejouable sans erreur.
-- Sans effet sur la page en ligne : elle continue d'envoyer { review_id } comme avant.

begin;

-- 1. Un signalement vise un avis OU un point.
alter table public.poi add column if not exists reports int not null default 0;
alter table public.poi_report add column if not exists poi_id uuid references public.poi(id) on delete cascade;
alter table public.poi_report add column if not exists id uuid not null default gen_random_uuid();
do $$
begin
  -- l'ancienne clé (review_id, user_id) interdit un review_id vide : la clé devient id
  if exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
             where i.indrelid = 'public.poi_report'::regclass and i.indisprimary and a.attname = 'review_id') then
    alter table public.poi_report drop constraint poi_report_pkey;
    alter table public.poi_report add constraint poi_report_pkey primary key (id);
  end if;
end $$;
alter table public.poi_report alter column review_id drop not null;
alter table public.poi_report drop constraint if exists poi_report_cible;
alter table public.poi_report add constraint poi_report_cible check (num_nonnulls(review_id, poi_id) = 1);
-- un seul signalement par personne et par contenu
create unique index if not exists poi_report_avis on public.poi_report (review_id, user_id);
create unique index if not exists poi_report_point on public.poi_report (poi_id, user_id);

-- 2. Compteur : sur l'avis ou sur le point.
create or replace function public.poi_report_count() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.poi_id is not null then update public.poi set reports = reports + 1 where id = new.poi_id;
  else update public.poi_review set reports = reports + 1 where id = new.review_id; end if;
  return new;
end $$;

-- 3. À l'ajout, le compteur d'un point repart de zéro lui aussi (avant : avis seulement).
create or replace function public.poi_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    new.user_id := auth.uid();
    new.author := null;
    if not public.is_admin() then
      new.status := 'pending'; new.reviewed_at := null; new.reports := 0;
      if tg_table_name = 'poi' then new.osm_ref := null; end if;
    end if;
  end if;
  return new;
end $$;

-- 4. Auteurs masqués : chacun ne lit et ne change que sa liste ; les admins la lisent (un auteur souvent masqué se repère).
create table if not exists public.poi_hide (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now(),
  primary key (user_id, author_id),
  check (user_id <> author_id)
);
create index if not exists poi_hide_author on public.poi_hide (author_id);
alter table public.poi_hide enable row level security;
revoke all on public.poi_hide from anon, authenticated;
grant select, insert, delete on public.poi_hide to authenticated;
drop policy if exists poi_hide_read on public.poi_hide;
create policy poi_hide_read on public.poi_hide for select to authenticated using (user_id = auth.uid() or public.is_admin());
drop policy if exists poi_hide_add on public.poi_hide;
create policy poi_hide_add on public.poi_hide for insert to authenticated with check (user_id = auth.uid());
drop policy if exists poi_hide_del on public.poi_hide;
create policy poi_hide_del on public.poi_hide for delete to authenticated using (user_id = auth.uid());

commit;
