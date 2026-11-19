-- ==================================================================
--  v3.0 : sessions multiples, un seul compte participant, lecture seule
--         30 jours après la fin, attestations, super administrateur.
--  ADDITIF : aucune donnée existante n'est modifiée ni supprimée.
--  (colonnes ajoutées avec une valeur par défaut, nouvelles tables, fonctions)
-- ==================================================================

-- ------------------------------------------------------------------
--  1. Administrateurs : rôle « admin » ou « super »
-- ------------------------------------------------------------------
alter table public.admins add column if not exists role text not null default 'admin';
alter table public.admins add column if not exists created_at timestamptz not null default now();
alter table public.admins add column if not exists created_by text not null default '';
do $$ begin
  alter table public.admins add constraint admins_role_check check (role in ('admin', 'super'));
exception when duplicate_object then null; end $$;

-- Réglages privés (non exposés) : adresses des super administrateurs
create table if not exists app_private.settings (key text primary key, value text not null default '');
insert into app_private.settings (key, value)
values ('super_emails', 'ibrahimdaoudmoundou2026@gmail.com,moundoudaoud@gmail.com')
on conflict (key) do nothing;

update public.admins set role = 'super'
where lower(email) in (select lower(btrim(x)) from app_private.settings s, regexp_split_to_table(s.value, ',') x where s.key = 'super_emails')
  and role <> 'super';

create or replace function app_private.is_super() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid() and role = 'super')
$$;

-- Le super administrateur désigné devient automatiquement admin (super) à sa première connexion.
create or replace function public.admin_me() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_uid uuid := auth.uid(); v_email text; v_super boolean;
begin
  if v_uid is null then return jsonb_build_object('is_admin', false, 'is_super', false); end if;
  select lower(email) into v_email from auth.users where id = v_uid;
  select exists (select 1 from app_private.settings s, regexp_split_to_table(s.value, ',') x
                 where s.key = 'super_emails' and lower(btrim(x)) = v_email) into v_super;
  if v_super then
    insert into public.admins (user_id, email, role, created_by) values (v_uid, v_email, 'super', 'automatique')
    on conflict (user_id) do update set role = 'super';
  end if;
  return jsonb_build_object('is_admin', app_private.is_admin(), 'is_super', app_private.is_super(), 'email', v_email);
end $$;

create or replace function public.admin_list_admins() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not app_private.is_admin() then return jsonb_build_object('error', 'Accès refusé.'); end if;
  return jsonb_build_object('ok', true, 'me', auth.uid(), 'list', (
    select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', a.user_id, 'email', coalesce(a.email, u.email), 'role', a.role, 'created_at', a.created_at,
      'created_by', a.created_by, 'last_sign_in_at', u.last_sign_in_at) order by a.role desc, coalesce(a.email, u.email)), '[]'::jsonb)
    from public.admins a left join auth.users u on u.id = a.user_id));
end $$;

create or replace function public.admin_set_role(p_user uuid, p_role text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare a public.admins;
begin
  if not app_private.is_super() then return jsonb_build_object('error', 'Action réservée au super administrateur.'); end if;
  if p_role not in ('admin', 'super') then return jsonb_build_object('error', 'Rôle inconnu.'); end if;
  select * into a from public.admins where user_id = p_user;
  if not found then return jsonb_build_object('error', 'Administrateur introuvable.'); end if;
  if p_role = 'admin' and a.role = 'super' and (select count(*) from public.admins where role = 'super') <= 1 then
    return jsonb_build_object('error', 'Il doit rester au moins un super administrateur.');
  end if;
  update public.admins set role = p_role where user_id = p_user;
  perform app_private.log(null, 'admin_role_modifie', jsonb_build_object('admin', a.email, 'role', p_role));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_remove_admin(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare a public.admins;
begin
  if not app_private.is_super() then return jsonb_build_object('error', 'Action réservée au super administrateur.'); end if;
  if p_user = auth.uid() then return jsonb_build_object('error', 'Vous ne pouvez pas retirer votre propre accès.'); end if;
  select * into a from public.admins where user_id = p_user;
  if not found then return jsonb_build_object('ok', true); end if;
  if a.role = 'super' and (select count(*) from public.admins where role = 'super') <= 1 then
    return jsonb_build_object('error', 'Il doit rester au moins un super administrateur.');
  end if;
  delete from public.admins where user_id = p_user;
  perform app_private.log(null, 'admin_retire', jsonb_build_object('admin', a.email));
  return jsonb_build_object('ok', true);
end $$;

-- ------------------------------------------------------------------
--  2. Cycle de vie d'une session
--     à venir → en cours → prolongation (30 jours après la fin, rapports encore permis) → archivée (consultation)
-- ------------------------------------------------------------------
create or replace function app_private.session_status(c public.challenges) returns text
language sql stable as $$
  select case
    when app_private.challenge_day(c) < 1 then 'a_venir'
    when app_private.challenge_day(c) <= c.total_days then 'en_cours'
    when app_private.challenge_day(c) <= c.total_days + 30 then 'prolongation'
    else 'archivee' end
$$;

create or replace function app_private.can_write(p_cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select app_private.challenge_day(c) <= c.total_days + 30 from public.challenges c where c.id = p_cid), false)
$$;

create or replace function app_private.session_card(c public.challenges) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', c.id, 'slug', c.slug, 'name', c.name, 'slogan', c.slogan,
    'start_date', c.start_date, 'end_date', c.start_date + c.total_days - 1, 'total_days', c.total_days,
    'write_until', c.start_date + c.total_days - 1 + 30,
    'jour', app_private.challenge_day(c), 'status', app_private.session_status(c),
    'read_only', app_private.challenge_day(c) > c.total_days + 30,
    'can_signup', c.is_active and app_private.challenge_day(c) <= c.total_days,
    'is_active', c.is_active)
$$;

-- ------------------------------------------------------------------
--  3. Un seul compte participant pour toutes les sessions
--     Le compte = le numéro WhatsApp (normalisé). Chaque session garde sa propre fiche
--     (progression, rapports), reliée par ce numéro. Le code secret est commun.
-- ------------------------------------------------------------------

-- Indicatif par défaut (session active la plus récente)
create or replace function app_private.default_cc() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select country_code from public.challenges where is_active order by start_date desc limit 1), '237')
$$;

-- Vérifie le code secret du compte (fiche la plus récente qui a un code). Renvoie la fiche la plus récente.
create or replace function app_private.account_auth(p_phone text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_pin text := regexp_replace(coalesce(p_pin, ''), '\D', '', 'g'); last_p public.participants; pin_p public.participants;
begin
  select * into last_p from public.participants where phone = p_phone order by created_at desc limit 1;
  if not found then
    return jsonb_build_object('error', 'Aucun compte avec ce numéro. Vérifiez le numéro ou créez votre compte.', 'no_account', true);
  end if;
  select * into pin_p from public.participants where phone = p_phone and pin_hash is not null order by created_at desc limit 1;
  if found then
    if pin_p.locked_until is not null and pin_p.locked_until > now() then
      return jsonb_build_object('error', 'Trop d''essais. Réessayez dans quelques minutes.', 'need_code', true);
    end if;
    if v_pin = '' then
      return jsonb_build_object('error', 'Ce compte est protégé par un code secret : entrez votre code à 4 chiffres.', 'need_code', true);
    end if;
    if pin_p.pin_hash <> extensions.crypt(v_pin, pin_p.pin_hash) then
      update public.participants
        set failed_attempts = case when failed_attempts + 1 >= 5 then 0 else failed_attempts + 1 end,
            locked_until = case when failed_attempts + 1 >= 5 then now() + interval '15 minutes' else null end
        where id = pin_p.id;
      return jsonb_build_object('error', 'Code secret incorrect.', 'need_code', true);
    end if;
    update public.participants set failed_attempts = 0, locked_until = null where id = pin_p.id;
    -- toutes les fiches du compte partagent le même code
    update public.participants set pin_hash = pin_p.pin_hash where phone = p_phone and pin_hash is distinct from pin_p.pin_hash;
  elsif length(v_pin) = 4 then
    update public.participants set pin_hash = extensions.crypt(v_pin, extensions.gen_salt('bf')) where phone = p_phone;
  end if;
  return jsonb_build_object('ok', true, 'id', last_p.id, 'token', last_p.token, 'first_name', split_part(last_p.name, ' ', 1));
end $$;

-- Sessions d'un compte : celles où il est inscrit (+ jeton) et celles qu'il peut rejoindre
create or replace function app_private.account_sessions(p_phone text) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select jsonb_build_object(
    'name', (select name from public.participants where phone = p_phone order by created_at desc limit 1),
    'joined', (
      select coalesce(jsonb_agg(app_private.session_card(c) || jsonb_build_object(
               'token', pa.token, 'code', pa.code,
               'chap_lus', (select coalesce(sum(least(po.chapters, coalesce(r.lu, 0))), 0) from public.portions po
                             left join (select portion_n, sum(chapters) lu from public.reports where participant_id = pa.id group by portion_n) r
                             on r.portion_n = po.n where po.challenge_id = c.id),
               'total_chapters', (select coalesce(sum(chapters), 0) from public.portions where challenge_id = c.id))
             order by c.start_date desc), '[]'::jsonb)
      from public.participants pa join public.challenges c on c.id = pa.challenge_id
      where pa.phone = p_phone),
    'open', (
      select coalesce(jsonb_agg(app_private.session_card(c) order by c.start_date), '[]'::jsonb)
      from public.challenges c
      where c.is_active and app_private.challenge_day(c) <= c.total_days
        and not exists (select 1 from public.participants pa where pa.challenge_id = c.id and pa.phone = p_phone)));
$$;

-- Sessions ouvertes (page d'accueil, sans connexion)
create or replace function public.api_sessions() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select jsonb_build_object('ok', true, 'open', (
    select coalesce(jsonb_agg(app_private.session_card(c) order by c.start_date), '[]'::jsonb)
    from public.challenges c where c.is_active and app_private.challenge_day(c) <= c.total_days));
$$;

-- Connexion au compte (sans choisir de session d'abord)
create or replace function public.api_account_login(p_phone text, p_pin text default '') returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_phone text := app_private.normalize_phone(p_phone, app_private.default_cc()); a jsonb;
begin
  if length(v_phone) < 8 then return jsonb_build_object('error', 'Numéro de téléphone invalide. Exemple : +237 6 99 12 34 56'); end if;
  a := app_private.account_auth(v_phone, p_pin);
  if a ? 'error' then return a; end if;
  return jsonb_build_object('ok', true) || app_private.account_sessions(v_phone);
end $$;

-- Sessions du compte, à partir de n'importe quel jeton du compte
create or replace function public.api_account(p_token text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare p public.participants;
begin
  begin
    select * into p from public.participants where token = p_token::uuid;
  exception when others then return jsonb_build_object('logged_out', true);
  end;
  if not found then return jsonb_build_object('logged_out', true); end if;
  return jsonb_build_object('ok', true) || app_private.account_sessions(p.phone);
end $$;

-- Rejoindre une session avec son compte (jeton d'une autre session du même compte)
create or replace function public.api_join(
  p_token text, p_slug text, p_start text default 'at', p_book text default null, p_chap int default 1
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  src public.participants; first_p public.participants; c public.challenges; ex public.participants;
  v_start int := 1; v_off int := 0; v_num int; v_code text; v_id uuid; v_token uuid; s record; v_n int;
begin
  begin
    select * into src from public.participants where token = p_token::uuid;
  exception when others then return jsonb_build_object('logged_out', true);
  end;
  if not found then return jsonb_build_object('logged_out', true); end if;
  select * into c from public.challenges where slug = lower(btrim(coalesce(p_slug, '')));
  if not found then return jsonb_build_object('error', 'Session introuvable.'); end if;

  select * into ex from public.participants where challenge_id = c.id and phone = src.phone;
  if found then return jsonb_build_object('ok', true, 'token', ex.token, 'profile', app_private.profile(ex.id), 'already', true); end if;
  if not c.is_active or app_private.challenge_day(c) > c.total_days then
    return jsonb_build_object('error', 'Les inscriptions à cette session sont closes.');
  end if;

  if p_start = 'nt' then
    select coalesce(min(n), 1) into v_start from public.portions where challenge_id = c.id and testament = 'NT';
  elsif p_start = 'ici' and p_book is not null and btrim(p_book) <> '' then
    select * into s from app_private.start_from(c.id, p_book, p_chap);
    if s.o_error is not null then return jsonb_build_object('error', s.o_error); end if;
    v_start := s.o_portion; v_off := s.o_offset;
  end if;

  perform pg_advisory_xact_lock(hashtext(c.id::text));
  if exists (select 1 from public.participants where challenge_id = c.id and phone = src.phone) then
    select * into ex from public.participants where challenge_id = c.id and phone = src.phone;
    return jsonb_build_object('ok', true, 'token', ex.token, 'profile', app_private.profile(ex.id), 'already', true);
  end if;
  select coalesce(max(substr(code, 3)::int), 0) + 1 into v_num from public.participants where challenge_id = c.id;
  v_code := 'CB' || lpad(v_num::text, 4, '0');
  select * into first_p from public.participants where phone = src.phone order by created_at limit 1;
  select count(*) into v_n from public.participants where phone = src.phone;

  insert into public.participants (challenge_id, code, name, phone, start_portion, start_offset, pin_hash,
                                   country, city, previous_participations)
  values (c.id, v_code, src.name, src.phone, v_start, v_off,
          (select pin_hash from public.participants where phone = src.phone and pin_hash is not null order by created_at desc limit 1),
          src.country, src.city, coalesce(first_p.previous_participations, 0) + v_n)
  returning id, token into v_id, v_token;

  return jsonb_build_object('ok', true, 'token', v_token, 'profile', app_private.profile(v_id));
end $$;

-- ------------------------------------------------------------------
--  4. Fonctions existantes complétées (même signature)
-- ------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.api_report(p_token text, p_portion integer, p_chapters integer, p_verse text, p_learned text, p_application text, p_question text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare p public.participants; c public.challenges; v_max int; v_verse text; v_learned text; v_app text;
begin
  begin
    select * into p from public.participants where token = p_token::uuid;
  exception when others then return jsonb_build_object('logged_out', true);
  end;
  if not found then return jsonb_build_object('logged_out', true); end if;
  if not app_private.can_write(p.challenge_id) then
    return jsonb_build_object('error', 'Cette session est archivée : vous pouvez consulter votre parcours, mais plus envoyer de rapport.', 'read_only', true);
  end if;

  select * into c from public.challenges where id = p.challenge_id;
  if app_private.challenge_day(c) < 1 then
    return jsonb_build_object('error', 'Le challenge commence le ' || to_char(c.start_date, 'DD/MM/YYYY') || '. Vous pourrez envoyer votre premier rapport à partir de ce jour-là.');
  end if;

  select chapters into v_max from public.portions where challenge_id = p.challenge_id and n = p_portion;
  if v_max is null then return jsonb_build_object('error', 'Choisissez la portion lue.'); end if;
  if p_chapters is null or p_chapters < 1 or p_chapters > v_max then
    return jsonb_build_object('error', 'Indiquez le nombre de chapitres lus (entre 1 et ' || v_max || ').');
  end if;
  v_verse := left(btrim(coalesce(p_verse, '')), 1500);
  v_learned := left(btrim(coalesce(p_learned, '')), 3000);
  v_app := left(btrim(coalesce(p_application, '')), 3000);

  insert into public.reports (challenge_id, participant_id, portion_n, chapters, verse, learned, application, question)
  values (p.challenge_id, p.id, p_portion, p_chapters, v_verse, v_learned, v_app, left(btrim(coalesce(p_question, '')), 1500));

  return jsonb_build_object('ok', true, 'profile', app_private.profile(p.id));
end $function$;

CREATE OR REPLACE FUNCTION public.api_report_v2(p_token text, p_portion integer, p_chapters integer, p_verse text, p_learned text, p_application text, p_question text DEFAULT ''::text, p_client_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare p public.participants; c public.challenges; v_max int; v_verse text; v_learned text; v_app text;
begin
  begin
    select * into p from public.participants where token = p_token::uuid;
  exception when others then return jsonb_build_object('logged_out', true);
  end;
  if not found then return jsonb_build_object('logged_out', true); end if;
  if not app_private.can_write(p.challenge_id) then
    return jsonb_build_object('error', 'Cette session est archivée : vous pouvez consulter votre parcours, mais plus envoyer de rapport.', 'read_only', true);
  end if;

  select * into c from public.challenges where id = p.challenge_id;
  if app_private.challenge_day(c) < 1 then
    return jsonb_build_object('error', 'Le challenge commence le ' || to_char(c.start_date, 'DD/MM/YYYY') || '. Vous pourrez envoyer votre premier rapport à partir de ce jour-là.');
  end if;

  if p_client_id is not null and exists (select 1 from public.reports where client_id = p_client_id) then
    return jsonb_build_object('ok', true, 'duplicate', true, 'profile', app_private.profile(p.id));
  end if;

  select chapters into v_max from public.portions where challenge_id = p.challenge_id and n = p_portion;
  if v_max is null then return jsonb_build_object('error', 'Choisissez la portion lue.'); end if;
  if p_chapters is null or p_chapters < 1 or p_chapters > v_max then
    return jsonb_build_object('error', 'Indiquez le nombre de chapitres lus (entre 1 et ' || v_max || ').');
  end if;
  v_verse := left(btrim(coalesce(p_verse, '')), 1500);
  v_learned := left(btrim(coalesce(p_learned, '')), 3000);
  v_app := left(btrim(coalesce(p_application, '')), 3000);

  insert into public.reports (challenge_id, participant_id, portion_n, chapters, verse, learned, application, question, client_id)
  values (p.challenge_id, p.id, p_portion, p_chapters, v_verse, v_learned, v_app, left(btrim(coalesce(p_question, '')), 1500), p_client_id)
  on conflict (client_id) do nothing;

  return jsonb_build_object('ok', true, 'profile', app_private.profile(p.id));
end $function$;

CREATE OR REPLACE FUNCTION public.api_report_simple(p_token text, p_chapters integer, p_date date DEFAULT NULL::date, p_verse text DEFAULT ''::text, p_learned text DEFAULT ''::text, p_application text DEFAULT ''::text, p_question text DEFAULT ''::text, p_client_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare p public.participants; c public.challenges;
begin
  begin
    select * into p from public.participants where token = p_token::uuid;
  exception when others then return jsonb_build_object('logged_out', true);
  end;
  if not found then return jsonb_build_object('logged_out', true); end if;
  if not app_private.can_write(p.challenge_id) then
    return jsonb_build_object('error', 'Cette session est archivée : vous pouvez consulter votre parcours, mais plus envoyer de rapport.', 'read_only', true);
  end if;

  if p_client_id is not null and exists (select 1 from public.reports where client_id = p_client_id) then
    return jsonb_build_object('ok', true, 'duplicate', true, 'profile', app_private.profile(p.id));
  end if;

  select * into c from public.challenges where id = p.challenge_id;
  if app_private.challenge_day(c) < 1 then
    return jsonb_build_object('error', 'Le challenge commence le ' || to_char(c.start_date, 'DD/MM/YYYY') || '. Vous pourrez envoyer votre premier rapport à partir de ce jour-là.');
  end if;

  return app_private.report_spread(p.id, p_chapters, p_date, p_verse, p_learned, p_application, p_question, p_client_id, null);
exception when unique_violation then
  return jsonb_build_object('ok', true, 'duplicate', true, 'profile', app_private.profile(p.id));
end $function$;

CREATE OR REPLACE FUNCTION public.api_update_profile(p_token text, p_country text, p_city text, p_previous integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_id uuid;
begin
  if btrim(coalesce(p_country, '')) = '' or btrim(coalesce(p_city, '')) = '' then
    return jsonb_build_object('error', 'Le pays et la ville sont obligatoires.');
  end if;
  begin
    if exists (select 1 from public.participants pa where pa.token = p_token::uuid and not app_private.can_write(pa.challenge_id)) then
      return jsonb_build_object('error', 'Cette session est archivée : consultation seulement.', 'read_only', true);
    end if;
    update public.participants set
      country = nullif(left(btrim(coalesce(p_country, '')), 60), ''),
      city = nullif(left(btrim(coalesce(p_city, '')), 80), ''),
      previous_participations = case when p_previous between 0 and 100 then p_previous else null end
    where token = p_token::uuid
    returning id into v_id;
  exception when others then return jsonb_build_object('logged_out', true);
  end;
  if v_id is null then return jsonb_build_object('logged_out', true); end if;
  return jsonb_build_object('ok', true, 'profile', app_private.profile(v_id));
end $function$;

CREATE OR REPLACE FUNCTION public.api_info(p_slug text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare c public.challenges;
begin
  if p_slug is null or btrim(p_slug) = '' then
    select * into c from public.challenges where is_active order by start_date desc, created_at desc limit 1;
  else
    select * into c from public.challenges where slug = lower(btrim(p_slug));
  end if;
  if not found then return jsonb_build_object('error', 'Aucun challenge trouvé à cette adresse.'); end if;
  return jsonb_build_object(
    'ok', true, 'id', c.id, 'slug', c.slug, 'name', c.name, 'slogan', c.slogan, 'signature', c.signature,
    'start_date', c.start_date, 'total_days', c.total_days, 'jour', app_private.challenge_day(c),
    'catchup_days', c.catchup_days, 'is_catchup', app_private.challenge_day(c) = any (c.catchup_days),
    'plan_url', c.plan_url, 'country_code', c.country_code,
    'portions', (select coalesce(jsonb_agg(jsonb_build_object('n', po.n, 'label', po.label, 'chapters', po.chapters) order by po.n), '[]'::jsonb)
                  from public.portions po where po.challenge_id = c.id),
    'books', (select coalesce(jsonb_agg(b.name order by b.position), '[]'::jsonb) from public.books b),
    'total_chapters', (select coalesce(sum(po.chapters), 0) from public.portions po where po.challenge_id = c.id),
    'announcement', c.announcement, 'announcement_at', c.announcement_at, 'v2', true,
    'timezone', c.timezone, 'session', app_private.session_card(c), 'status', app_private.session_status(c),
    'read_only', app_private.challenge_day(c) > c.total_days + 30, 'can_signup', c.is_active and app_private.challenge_day(c) <= c.total_days
  );
end $function$;

CREATE OR REPLACE FUNCTION public.api_login(p_slug text, p_phone text, p_pin text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare c public.challenges; p public.participants; v_phone text; v_pin text; a jsonb;
begin
  select * into c from public.challenges where slug = lower(btrim(coalesce(p_slug, '')));
  if not found then return jsonb_build_object('error', 'Challenge introuvable.'); end if;
  v_phone := app_private.normalize_phone(p_phone, c.country_code);
  v_pin := regexp_replace(coalesce(p_pin, ''), '\D', '', 'g');

  select * into p from public.participants where challenge_id = c.id and phone = v_phone;
  if not found then
    -- Compte existant dans une autre session : après vérification du code, on propose de rejoindre celle-ci
    a := app_private.account_auth(v_phone, v_pin);
    if a ? 'error' then return a; end if;
    if not c.is_active or app_private.challenge_day(c) > c.total_days then
      return jsonb_build_object('error', 'Vous n''êtes pas inscrit à cette session, et ses inscriptions sont closes.', 'account_token', a ->> 'token');
    end if;
    return jsonb_build_object('can_join', true, 'account_token', a ->> 'token', 'first_name', a ->> 'first_name');
  end if;
  if p.locked_until is not null and p.locked_until > now() then
    return jsonb_build_object('error', 'Trop d''essais. Réessayez dans quelques minutes.', 'need_code', true);
  end if;

  if p.pin_hash is not null then
    if v_pin = '' then
      return jsonb_build_object('error', 'Ce compte est protégé par un code secret : entrez votre code à 4 chiffres.', 'need_code', true);
    end if;
    if p.pin_hash <> extensions.crypt(v_pin, p.pin_hash) then
      update public.participants
        set failed_attempts = case when failed_attempts + 1 >= 5 then 0 else failed_attempts + 1 end,
            locked_until = case when failed_attempts + 1 >= 5 then now() + interval '15 minutes' else null end
        where id = p.id;
      return jsonb_build_object('error', 'Code secret incorrect.', 'need_code', true);
    end if;
    update public.participants set failed_attempts = 0, locked_until = null where id = p.id;
  elsif length(v_pin) = 4 then
    update public.participants set pin_hash = extensions.crypt(v_pin, extensions.gen_salt('bf')) where phone = p.phone;
  end if;

  return jsonb_build_object('ok', true, 'token', p.token, 'profile', app_private.profile(p.id));
end $function$;

CREATE OR REPLACE FUNCTION public.api_signup(p_slug text, p_name text, p_phone text, p_pin text, p_start text DEFAULT 'at'::text, p_book text DEFAULT NULL::text, p_chap integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  c public.challenges; v_name text; v_pin text; v_phone text;
  v_start int := 1; v_off int := 0; v_hash text; v_num int; v_code text; v_id uuid; v_token uuid; s record;
begin
  select * into c from public.challenges where slug = lower(btrim(coalesce(p_slug, '')));
  if not found then return jsonb_build_object('error', 'Challenge introuvable.'); end if;

  v_name := left(btrim(coalesce(p_name, '')), 80);
  v_pin := regexp_replace(coalesce(p_pin, ''), '\D', '', 'g');
  if length(v_name) < 3 then return jsonb_build_object('error', 'Merci d''indiquer votre nom et prénom.'); end if;
  if v_pin <> '' and length(v_pin) <> 4 then
    return jsonb_build_object('error', 'Le code secret doit contenir 4 chiffres (ou laissez la case vide).');
  end if;
  v_phone := app_private.normalize_phone(p_phone, c.country_code);
  if length(v_phone) < 8 then
    return jsonb_build_object('error', 'Numéro de téléphone invalide. Exemple : +237 6 99 12 34 56');
  end if;

  if not app_private.is_admin() and (not c.is_active or app_private.challenge_day(c) > c.total_days) then
    return jsonb_build_object('error', 'Les inscriptions à cette session sont closes.');
  end if;
  if exists (select 1 from public.participants where phone = v_phone and challenge_id <> c.id)
     and not exists (select 1 from public.participants where challenge_id = c.id and phone = v_phone) then
    if not app_private.is_admin() then
      return jsonb_build_object('error', 'Vous avez déjà un compte (session précédente). Connectez-vous avec votre numéro : vous pourrez rejoindre cette session en un clic.', 'has_account', true);
    end if;
    select pin_hash into v_hash from public.participants where phone = v_phone and pin_hash is not null order by created_at desc limit 1;
  end if;

  if p_start = 'nt' then
    select coalesce(min(n), 1) into v_start from public.portions where challenge_id = c.id and testament = 'NT';
  elsif p_start = 'ici' and p_book is not null and btrim(p_book) <> '' then
    select * into s from app_private.start_from(c.id, p_book, p_chap);
    if s.o_error is not null then return jsonb_build_object('error', s.o_error); end if;
    v_start := s.o_portion; v_off := s.o_offset;
  end if;

  perform pg_advisory_xact_lock(hashtext(c.id::text));
  if exists (select 1 from public.participants where challenge_id = c.id and phone = v_phone) then
    return jsonb_build_object('error', 'Ce numéro a déjà un compte. Utilisez « J''ai déjà un compte » pour vous connecter.');
  end if;
  select coalesce(max(substr(code, 3)::int), 0) + 1 into v_num from public.participants where challenge_id = c.id;
  v_code := 'CB' || lpad(v_num::text, 4, '0');

  insert into public.participants (challenge_id, code, name, phone, start_portion, start_offset, pin_hash)
  values (c.id, v_code, v_name, v_phone, v_start, v_off,
          coalesce(v_hash, case when v_pin <> '' then extensions.crypt(v_pin, extensions.gen_salt('bf')) else null end))
  returning id, token into v_id, v_token;

  return jsonb_build_object('ok', true, 'token', v_token, 'profile', app_private.profile(v_id));
end $function$;

CREATE OR REPLACE FUNCTION public.admin_delete_participant(p_participant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare pa public.participants; v_nb int;
begin
  if not app_private.is_super() then return jsonb_build_object('error', 'Action réservée au super administrateur.'); end if;
  select * into pa from public.participants where id = p_participant;
  if found then
    select count(*) into v_nb from public.reports where participant_id = pa.id;
    delete from public.participants where id = p_participant;
    perform app_private.log(pa.challenge_id, 'participant_supprime',
      jsonb_build_object('participant', pa.name || ' (' || pa.code || ')', 'telephone', pa.phone, 'rapports', v_nb));
  end if;
  return jsonb_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_set_start(p_participant uuid, p_book text, p_chap integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare pa public.participants; s record; v_avant text; v_apres text;
begin
  if not app_private.is_super() then return jsonb_build_object('error', 'Action réservée au super administrateur.'); end if;
  select * into pa from public.participants where id = p_participant;
  if not found then return jsonb_build_object('error', 'Participant introuvable.'); end if;
  select * into s from app_private.start_from(pa.challenge_id, p_book, p_chap);
  if s.o_error is not null then return jsonb_build_object('error', s.o_error); end if;
  v_avant := app_private.depart(pa.id) ->> 'label';
  update public.participants set start_portion = s.o_portion, start_offset = s.o_offset where id = pa.id;
  v_apres := app_private.depart(pa.id) ->> 'label';
  perform app_private.log(pa.challenge_id, 'depart_modifie', jsonb_build_object(
    'participant', pa.name || ' (' || pa.code || ')', 'avant', v_avant, 'apres', v_apres));
  return jsonb_build_object('ok', true, 'profile', app_private.profile(pa.id));
end $function$;

CREATE OR REPLACE FUNCTION public.admin_reset_pin(p_participant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare pa public.participants;
begin
  if not app_private.is_super() then return jsonb_build_object('error', 'Action réservée au super administrateur.'); end if;
  select * into pa from public.participants where id = p_participant;
  if pa.id is not null then
    update public.participants set pin_hash = null, failed_attempts = 0, locked_until = null where phone = pa.phone;
  end if;
  if pa.id is not null then
    perform app_private.log(pa.challenge_id, 'code_secret_efface', jsonb_build_object('participant', pa.name || ' (' || pa.code || ')'));
  end if;
  return jsonb_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_save_challenge(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_id uuid; v_catch int[]; v_slug text; v_new boolean;
begin
  if not app_private.is_admin() then return jsonb_build_object('error', 'Accès refusé.'); end if;
  if not app_private.is_super() then
    if coalesce(p ->> 'id', '') = '' then return jsonb_build_object('error', 'Seul le super administrateur peut créer une session.'); end if;
    if coalesce((p ->> 'is_active')::boolean, true) is distinct from (select is_active from public.challenges where id = (p ->> 'id')::uuid) then
      return jsonb_build_object('error', 'Seul le super administrateur peut activer ou désactiver une session.');
    end if;
  end if;
  v_slug := lower(btrim(coalesce(p ->> 'slug', '')));
  if v_slug !~ '^[a-z0-9-]+$' or v_slug in ('admin', 'api') then
    return jsonb_build_object('error', 'Adresse courte invalide (lettres minuscules, chiffres et tirets seulement).');
  end if;
  if coalesce(btrim(p ->> 'name'), '') = '' then return jsonb_build_object('error', 'Le nom est obligatoire.'); end if;
  begin
    select coalesce(array_agg(x::int), '{}') into v_catch from jsonb_array_elements_text(coalesce(p -> 'catchup_days', '[]'::jsonb)) x;
    perform (p ->> 'start_date')::date;
  exception when others then
    return jsonb_build_object('error', 'Date ou jours de rattrapage invalides.');
  end;
  v_new := (p ->> 'id') is null or (p ->> 'id') = '';
  if not v_new then
    v_id := (p ->> 'id')::uuid;
    update public.challenges set
      slug = v_slug, name = btrim(p ->> 'name'), slogan = coalesce(p ->> 'slogan', ''), signature = coalesce(p ->> 'signature', ''),
      start_date = (p ->> 'start_date')::date, total_days = coalesce((p ->> 'total_days')::int, 40), catchup_days = v_catch,
      country_code = coalesce(nullif(p ->> 'country_code', ''), '237'), timezone = coalesce(nullif(p ->> 'timezone', ''), 'Africa/Douala'),
      platform_url = coalesce(p ->> 'platform_url', ''), plan_url = coalesce(p ->> 'plan_url', ''),
      admin_emails = coalesce(p ->> 'admin_emails', ''), is_active = coalesce((p ->> 'is_active')::boolean, true)
    where id = v_id;
  else
    insert into public.challenges (slug, name, slogan, signature, start_date, total_days, catchup_days, country_code, timezone,
                                   platform_url, plan_url, admin_emails, is_active)
    values (v_slug, btrim(p ->> 'name'), coalesce(p ->> 'slogan', ''), coalesce(p ->> 'signature', ''),
            (p ->> 'start_date')::date, coalesce((p ->> 'total_days')::int, 40), v_catch,
            coalesce(nullif(p ->> 'country_code', ''), '237'), coalesce(nullif(p ->> 'timezone', ''), 'Africa/Douala'),
            coalesce(p ->> 'platform_url', ''), coalesce(p ->> 'plan_url', ''), coalesce(p ->> 'admin_emails', ''),
            coalesce((p ->> 'is_active')::boolean, true))
    returning id into v_id;
  end if;
  perform app_private.log(v_id, case when v_new then 'session_creee' else 'session_modifiee' end,
    jsonb_build_object('session', btrim(p ->> 'name')));
  return jsonb_build_object('ok', true, 'id', v_id);
exception when unique_violation then
  return jsonb_build_object('error', 'Cette adresse courte est déjà utilisée.');
end $function$;

CREATE OR REPLACE FUNCTION public.admin_clone_challenge(p_from uuid, p_slug text, p_name text, p_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare src public.challenges; v_id uuid; v_slug text;
begin
  if not app_private.is_super() then return jsonb_build_object('error', 'Action réservée au super administrateur.'); end if;
  select * into src from public.challenges where id = p_from;
  if not found then return jsonb_build_object('error', 'Session source introuvable.'); end if;
  v_slug := lower(btrim(coalesce(p_slug, '')));
  if v_slug !~ '^[a-z0-9-]+$' or v_slug in ('admin', 'api') then
    return jsonb_build_object('error', 'Adresse courte invalide (lettres minuscules, chiffres et tirets seulement).');
  end if;
  insert into public.challenges (slug, name, slogan, signature, start_date, total_days, catchup_days, country_code, timezone,
                                 platform_url, plan_url, admin_emails, is_active)
  values (v_slug, coalesce(nullif(btrim(p_name), ''), src.name), src.slogan, src.signature, p_start, src.total_days, src.catchup_days,
          src.country_code, src.timezone, src.platform_url, src.plan_url, src.admin_emails, true)
  returning id into v_id;
  insert into public.portions (challenge_id, n, testament, label, chapters, book, start_chapter)
  select v_id, n, testament, label, chapters, book, start_chapter from public.portions where challenge_id = p_from;
  insert into public.challenge_story (challenge_id, title, body, photo, updated_at, updated_by)
  select v_id, title, body, photo, now(), app_private.admin_email() from public.challenge_story where challenge_id = p_from
  on conflict (challenge_id) do nothing;
  insert into public.challenge_story (challenge_id, title, body, photo, updated_by)
  select v_id, title, body, photo, app_private.admin_email() from public.challenge_story where challenge_id = p_from
  on conflict (challenge_id) do nothing;
  perform app_private.log(v_id, 'session_copiee', jsonb_build_object('depuis', src.name, 'session', coalesce(nullif(btrim(p_name), ''), src.name)));
  return jsonb_build_object('ok', true, 'id', v_id);
exception when unique_violation then
  return jsonb_build_object('error', 'Cette adresse courte est déjà utilisée.');
end $function$;

CREATE OR REPLACE FUNCTION public.admin_challenges()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
begin
  if not app_private.is_admin() then return jsonb_build_object('error', 'Accès refusé.'); end if;
  return jsonb_build_object('ok', true, 'list', (
    select coalesce(jsonb_agg(to_jsonb(c) || jsonb_build_object(
      'participants', (select count(*) from public.participants pa where pa.challenge_id = c.id),
      'jour', app_private.challenge_day(c), 'status', app_private.session_status(c),
      'end_date', c.start_date + c.total_days - 1) order by c.start_date desc), '[]'::jsonb)
    from public.challenges c));
end $function$;

-- ------------------------------------------------------------------
--  5. Historique des sessions et création d'une session (super admin)
-- ------------------------------------------------------------------

-- Clé de pays harmonisée (pour compter les pays sans doublons d'écriture)
create or replace function app_private.country_key(p text) returns text
language sql immutable as $$
  select case k
    when 'cameroon' then 'cameroun' when 'cameroo' then 'cameroun' when 'camerun' then 'cameroun'
    when 'rca' then 'centrafrique' when 'republique centrafricaine' then 'centrafrique' when 'central african republic' then 'centrafrique'
    when 'guinee conakry' then 'guinee' when 'cote divoire' then 'cote d ivoire' when 'ivory coast' then 'cote d ivoire'
    when 'uganda' then 'ouganda' when 'senegal' then 'senegal' else k end
  from (select regexp_replace(regexp_replace(translate(lower(btrim(coalesce(p, ''))),
          'àâäáãçéèêëíìîïñóòôöõúùûüýÿ’''-', 'aaaaaceeeeiiiinooooouuuuyy   '), '\s+', ' ', 'g'), '^ | $', '', 'g') as k) t
$$;

-- Fiches qui ont lu toute la Bible, avec la date exacte de fin (moment où la dernière portion a été complétée)
create or replace function app_private.finishers(p_cid uuid)
returns table (participant_id uuid, completed_at timestamptz)
language sql stable security definer set search_path = public as $$
  with r as (
    select x.participant_id, x.portion_n, x.created_at,
           sum(x.chapters) over (partition by x.participant_id, x.portion_n order by x.created_at, x.id) as cum
    from public.reports x where x.challenge_id = p_cid),
  pc as (
    select r.participant_id, r.portion_n, min(r.created_at) as done_at
    from r join public.portions po on po.challenge_id = p_cid and po.n = r.portion_n
    where r.cum >= po.chapters group by r.participant_id, r.portion_n)
  select pc.participant_id, max(pc.done_at)
  from pc group by pc.participant_id
  having count(*) >= (select count(*) from public.portions where challenge_id = p_cid)
$$;

create or replace function public.admin_sessions() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not app_private.is_admin() then return jsonb_build_object('error', 'Accès refusé.'); end if;
  return jsonb_build_object('ok', true, 'is_super', app_private.is_super(), 'list', (
    select coalesce(jsonb_agg(app_private.session_card(c) || jsonb_build_object(
      'participants', (select count(*) from public.participants pa where pa.challenge_id = c.id),
      'actifs', (select count(distinct participant_id) from public.reports r where r.challenge_id = c.id),
      'pays', (select count(distinct app_private.country_key(country)) from public.participants pa
               where pa.challenge_id = c.id and btrim(coalesce(country, '')) <> ''),
      'termines', (select count(*) from app_private.finishers(c.id))
                  + (select count(*) from public.certificates_manual m where m.challenge_id = c.id),
      'rapports', (select count(*) from public.reports r where r.challenge_id = c.id),
      'chapitres', (select coalesce(sum(least(po.chapters, t.lu)), 0)
                    from (select participant_id, portion_n, sum(chapters) lu from public.reports
                          where challenge_id = c.id group by 1, 2) t
                    join public.portions po on po.challenge_id = c.id and po.n = t.portion_n))
      order by c.start_date desc), '[]'::jsonb)
    from public.challenges c));
end $$;

-- Nouvelle session copiée d'une autre (plan de lecture, réglages, histoire), avec date et durée choisies
create or replace function public.admin_create_session(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare src public.challenges; v_id uuid; v_slug text; v_catch int[]; v_start date; v_days int;
begin
  if not app_private.is_super() then return jsonb_build_object('error', 'Action réservée au super administrateur.'); end if;
  select * into src from public.challenges where id = nullif(p ->> 'from_id', '')::uuid;
  if not found then return jsonb_build_object('error', 'Choisissez la session à copier.'); end if;
  v_slug := lower(btrim(coalesce(p ->> 'slug', '')));
  if v_slug !~ '^[a-z0-9-]+$' or v_slug in ('admin', 'api') then
    return jsonb_build_object('error', 'Adresse courte invalide (lettres minuscules, chiffres et tirets seulement).');
  end if;
  if coalesce(btrim(p ->> 'name'), '') = '' then return jsonb_build_object('error', 'Le nom est obligatoire.'); end if;
  begin
    v_start := (p ->> 'start_date')::date;
    v_days := coalesce(nullif(p ->> 'total_days', '')::int, src.total_days);
    select coalesce(array_agg(x::int order by x::int), '{}') into v_catch
      from jsonb_array_elements_text(coalesce(p -> 'catchup_days', to_jsonb(src.catchup_days))) x;
  exception when others then
    return jsonb_build_object('error', 'Date, durée ou jours de rattrapage invalides.');
  end;
  if v_start is null then return jsonb_build_object('error', 'Indiquez la date de début.'); end if;
  if v_days < 1 or v_days > 400 then return jsonb_build_object('error', 'Durée invalide.'); end if;

  insert into public.challenges (slug, name, slogan, signature, start_date, total_days, catchup_days, country_code, timezone,
                                 platform_url, plan_url, admin_emails, is_active)
  values (v_slug, btrim(p ->> 'name'), src.slogan, src.signature, v_start, v_days, v_catch,
          src.country_code, src.timezone, '', src.plan_url, src.admin_emails, true)
  returning id into v_id;
  insert into public.portions (challenge_id, n, testament, label, chapters, book, start_chapter)
  select v_id, n, testament, label, chapters, book, start_chapter from public.portions where challenge_id = src.id;
  insert into public.challenge_story (challenge_id, title, body, photo, updated_at, updated_by)
  select v_id, title, body, photo, now(), app_private.admin_email() from public.challenge_story where challenge_id = src.id
  on conflict (challenge_id) do nothing;
  perform app_private.log(v_id, 'session_creee', jsonb_build_object('session', btrim(p ->> 'name'), 'depuis', src.name,
    'debut', to_char(v_start, 'DD/MM/YYYY')));
  return jsonb_build_object('ok', true, 'id', v_id);
exception when unique_violation then
  return jsonb_build_object('error', 'Cette adresse courte est déjà utilisée.');
end $$;

-- ------------------------------------------------------------------
--  6. Attestations
-- ------------------------------------------------------------------
create table if not exists public.certificates_manual (
  id bigint generated always as identity primary key,
  challenge_id uuid not null references public.challenges(id) on delete cascade,
  code text not null,
  name text not null,
  country text not null default '',
  completed_on date,
  added_by text not null default '',
  created_at timestamptz not null default now(),
  unique (challenge_id, code)
);
alter table public.certificates_manual enable row level security;
revoke all on public.certificates_manual from anon, authenticated;

create or replace function public.admin_certificates(p_cid uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare c public.challenges; v_end date;
begin
  if not app_private.is_admin() then return jsonb_build_object('error', 'Accès refusé.'); end if;
  select * into c from public.challenges where id = p_cid;
  if not found then return jsonb_build_object('error', 'Session introuvable.'); end if;
  v_end := c.start_date + c.total_days - 1;
  return jsonb_build_object('ok', true,
    'session', app_private.session_card(c) || jsonb_build_object('timezone', c.timezone,
       'total_chapters', (select coalesce(sum(chapters), 0) from public.portions where challenge_id = c.id)),
    'list', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'kind', 'platform', 'id', pa.id, 'code', pa.code, 'name', pa.name, 'country', coalesce(pa.country, ''),
        'city', coalesce(pa.city, ''), 'completed_at', f.completed_at,
        'completed_on', (f.completed_at at time zone c.timezone)::date,
        'late', (f.completed_at at time zone c.timezone)::date > v_end) order by f.completed_at), '[]'::jsonb)
      from app_private.finishers(c.id) f join public.participants pa on pa.id = f.participant_id),
    'manual', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'kind', 'manual', 'id', m.id, 'code', m.code, 'name', m.name, 'country', m.country,
        'completed_on', m.completed_on, 'late', coalesce(m.completed_on > v_end, false), 'added_by', m.added_by)
        order by m.created_at), '[]'::jsonb)
      from public.certificates_manual m where m.challenge_id = c.id));
end $$;

create or replace function public.admin_add_certificate(p_cid uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_num int; v_code text; v_name text := left(btrim(coalesce(p ->> 'name', '')), 120); v_date date;
begin
  if not app_private.is_admin() then return jsonb_build_object('error', 'Accès refusé.'); end if;
  if length(v_name) < 3 then return jsonb_build_object('error', 'Indiquez le nom et le prénom.'); end if;
  if btrim(coalesce(p ->> 'country', '')) = '' then return jsonb_build_object('error', 'Indiquez le pays.'); end if;
  begin v_date := nullif(p ->> 'completed_on', '')::date; exception when others then return jsonb_build_object('error', 'Date invalide.'); end;
  if not exists (select 1 from public.challenges where id = p_cid) then return jsonb_build_object('error', 'Session introuvable.'); end if;
  perform pg_advisory_xact_lock(hashtext('cert' || p_cid::text));
  select coalesce(max(substr(code, 3)::int), 0) + 1 into v_num from public.certificates_manual where challenge_id = p_cid;
  v_code := 'HP' || lpad(v_num::text, 4, '0');
  insert into public.certificates_manual (challenge_id, code, name, country, completed_on, added_by)
  values (p_cid, v_code, v_name, left(btrim(p ->> 'country'), 60), v_date, app_private.admin_email());
  perform app_private.log(p_cid, 'attestation_ajoutee', jsonb_build_object('participant', v_name || ' (' || v_code || ')'));
  return jsonb_build_object('ok', true, 'code', v_code);
end $$;

create or replace function public.admin_delete_certificate(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare m public.certificates_manual;
begin
  if not app_private.is_super() then return jsonb_build_object('error', 'Action réservée au super administrateur.'); end if;
  delete from public.certificates_manual where id = p_id returning * into m;
  if m.id is not null then
    perform app_private.log(m.challenge_id, 'attestation_retiree', jsonb_build_object('participant', m.name || ' (' || m.code || ')'));
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Journalise un téléchargement d'attestations (traçabilité)
create or replace function public.admin_log_certificates(p_cid uuid, p_count int, p_label text default '') returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not app_private.is_admin() then return jsonb_build_object('error', 'Accès refusé.'); end if;
  perform app_private.log(p_cid, 'attestations_generees', jsonb_build_object('nombre', p_count, 'texte', left(coalesce(p_label, ''), 200)));
  return jsonb_build_object('ok', true);
end $$;

-- ------------------------------------------------------------------
--  7. Droits d'exécution
-- ------------------------------------------------------------------
revoke all on schema app_private from public, anon, authenticated;
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig, p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname like 'admin\_%' or p.proname like 'api\_%')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    if r.proname like 'api\_%' then
      execute format('grant execute on function %s to anon, authenticated', r.sig);
    else
      execute format('grant execute on function %s to authenticated', r.sig);
    end if;
  end loop;
end $$;
