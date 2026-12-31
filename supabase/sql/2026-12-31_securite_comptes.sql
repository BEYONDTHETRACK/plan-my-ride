-- Sécurité des comptes (31/12/2026)
-- 1. Un compte créé avec un e-mail et un mot de passe attend toujours la preuve de l'adresse, même avec un lien testeur
--    (le lien donne l'offre complète, plus l'ouverture immédiate).
-- 2. Quand l'adresse d'un compte en attente est prouvée autrement que par le lien « Confirme ton adresse » (Google, Apple,
--    code par e-mail), tout ce qui a été posé avant la preuve est effacé : mot de passe, autres sessions, double
--    authentification, changement d'adresse en cours. Sinon quelqu'un pouvait réserver l'e-mail d'un autre avec son mot de passe.
-- 3. is_admin() : dès qu'un admin a activé la double authentification, il faut une session validée par le code (aal2).
--    Sans facteur vérifié, rien ne change (pas de blocage avant l'activation).

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare
  v_code text := nullif(new.raw_user_meta_data->>'invite', '');
  v_ok boolean := false;
  v_social boolean := coalesce(new.raw_app_meta_data->>'provider', '') in ('google', 'apple') and new.email_confirmed_at is not null;
  v_name text := left(nullif(trim(coalesce(new.raw_user_meta_data->>'prenom', new.raw_user_meta_data->>'given_name',
                  split_part(coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', ''), ' ', 1))), ''), 40);
begin
  if v_code is not null then
    update public.tester_links t set uses = t.uses + 1, last_used = now() where t.code = v_code and t.active;
    v_ok := found;
  end if;
  insert into public.app_users (user_id, email, prenom, invite, status, pmr, validated_at, plan)
  values (new.id, new.email, v_name, v_code,
          case when v_social then 'active' else 'pending' end, v_social,
          case when v_social then now() end,
          case when v_ok then 'full' else 'free' end)
  on conflict (user_id) do nothing;
  return new;
end $function$;

create or replace function public.auth_welcome(p_code text default null, p_name text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare
  v_uid uuid := auth.uid();
  r public.app_users%rowtype;
  v_social boolean;
  v_otp boolean;
  v_pw boolean;
  v_name text;
  v_code text := nullif(left(trim(coalesce(p_code, '')), 40), '');
  v_inv boolean := false;
begin
  if v_uid is null then return null; end if;
  select * into r from public.app_users where user_id = v_uid for update;
  if not found or r.status in ('guest', 'blocked') then return jsonb_build_object('status', r.status); end if;
  v_social := exists (select 1 from auth.identities i where i.user_id = v_uid and i.provider in ('google', 'apple'));
  v_otp := coalesce(jsonb_path_exists(auth.jwt()->'amr', '$[*] ? (@.method == "otp" || @.method == "magiclink")'), false);
  -- la session qui appelle doit elle-même apporter la preuve : une session ouverte par mot de passe ne compte jamais
  v_pw := coalesce(jsonb_path_exists(auth.jwt()->'amr', '$[*] ? (@.method == "password")'), true);
  if r.status = 'pending' and (v_otp or (v_social and not v_pw)) then
    -- adresse prouvée par cette connexion : rien de ce qui a été posé avant la preuve ne doit rester utilisable
    update auth.users set encrypted_password = null, email_change = '', email_change_token_new = '',
      email_change_token_current = '', email_change_confirm_status = 0 where id = v_uid;
    delete from auth.one_time_tokens where user_id = v_uid;
    delete from auth.mfa_factors where user_id = v_uid;
    delete from auth.sessions where user_id = v_uid and id is distinct from nullif(auth.jwt()->>'session_id', '')::uuid;
    update public.app_users set status = 'active', pmr = true, validated_at = coalesce(validated_at, now()) where user_id = v_uid;
    delete from public.email_confirm where user_id = v_uid;
  end if;
  v_name := left(nullif(trim(coalesce(p_name, '')), ''), 40);
  if r.prenom is null and v_social and v_name is null then
    select left(nullif(trim(coalesce(i.identity_data->>'given_name', split_part(coalesce(i.identity_data->>'full_name', i.identity_data->>'name', ''), ' ', 1))), ''), 40)
      into v_name from auth.identities i where i.user_id = v_uid and i.provider in ('google', 'apple') order by i.created_at limit 1;
  end if;
  if r.prenom is null and v_name is not null then update public.app_users set prenom = v_name where user_id = v_uid; end if;
  -- lien testeur : donne l'offre complète, n'ouvre jamais à lui seul un compte dont l'adresse n'est pas prouvée
  if v_code is not null and r.invite is null and r.created_at > now() - interval '1 day' then
    update public.tester_links t set uses = t.uses + 1, last_used = now() where t.code = v_code and t.active;
    v_inv := found;
    if v_inv then update public.app_users set invite = v_code, plan = 'full' where user_id = v_uid; end if;
  end if;
  select * into r from public.app_users where user_id = v_uid;
  return jsonb_build_object('status', r.status, 'plan', r.plan, 'invite', v_inv);
end $function$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path to 'public' as $function$
  select coalesce((select is_admin and status = 'active' from public.app_users where user_id = auth.uid()), false)
    and (coalesce(auth.jwt()->>'aal', '') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified'))
$function$;
