-- ============================================================================
-- 0026 · Dos ofrendas (Valencia y Burjassot) con bloques nuevos
--
-- Cada edición tiene dos ofrendas. Cada ofrenda tiene los mismos siete bloques
-- (Carros, Niñas, Niños, Familias, Parejas, Mujeres y Hombres) con diez filas:
--   6 plazas por fila (Familias: 8 plazas por fila).
--   Las dos últimas filas de Mujeres y Hombres solo las abre la comisión.
--
-- Reglas:
--   - Una inscripción es de una sola ofrenda; se puede apuntar a las dos.
--   - Tope del fallero: 6 plazas (titular incluido); 8 si incluye Familias.
--   - Se pueden mezclar bloques en la misma inscripción.
--   - Un mismo nombre (sin acentos ni mayúsculas) no se repite dentro de una
--     ofrenda; sí puede repetirse entre Valencia y Burjassot.
--   - Cada persona indica si es fallera o no.
--
-- Reinicia el plano de 2027 y sus inscripciones, como se pidió.
-- No toca las migraciones anteriores (0024 y 0025 siguen aplicadas).
-- ============================================================================

-- Nombre normalizado: sin acentos, sin mayúsculas, espacios simples.
create or replace function public.norm_name(p_text text) returns text
language sql immutable as $$
  select btrim(regexp_replace(
    translate(lower(coalesce(p_text, '')),
      'áàäâãåéèëêíìïîóòöôõúùüûñç',
      'aaaaaaeeeeiiiiooooouuuunc'),
    '\s+', ' ', 'g'));
$$;

-- ---------------------------------------------------------------------------
-- Ofrendas
-- ---------------------------------------------------------------------------
create table if not exists public.venue (
  id         uuid primary key default gen_random_uuid(),
  edition_id uuid not null references public.edition(id) on delete cascade,
  name       text not null,
  slug       text not null,
  sort_order int not null,
  unique (edition_id, slug)
);

alter table public.venue enable row level security;
drop policy if exists venue_read on public.venue;
create policy venue_read on public.venue for select to authenticated using (true);
grant select on public.venue to authenticated;

-- Zonas: pasan a colgar de una ofrenda y saben cuántas plazas tiene cada fila.
alter table public.zone add column if not exists venue_id uuid references public.venue(id) on delete cascade;
alter table public.zone add column if not exists seats_per_row int not null default 6;
alter table public.zone add column if not exists admin_only_last_rows int not null default 0;

alter table public.zone drop constraint if exists zone_seats_per_row_check;
alter table public.zone
  add constraint zone_seats_per_row_check check (seats_per_row between 1 and 20);
alter table public.zone drop constraint if exists zone_admin_only_last_rows_check;
alter table public.zone
  add constraint zone_admin_only_last_rows_check check (admin_only_last_rows between 0 and 50);

-- Ediciones que ya existan: una ofrenda por defecto para sus zonas.
insert into public.venue (edition_id, name, slug, sort_order)
select e.id, 'Valencia', 'valencia', 1
  from public.edition e
 where not exists (select 1 from public.venue v where v.edition_id = e.id);

update public.zone z
   set venue_id = v.id
  from public.venue v
 where v.edition_id = z.edition_id
   and v.slug = 'valencia'
   and z.venue_id is null;

alter table public.zone alter column venue_id set not null;

alter table public.zone drop constraint if exists zone_edition_id_slug_key;
alter table public.zone drop constraint if exists zone_venue_id_slug_key;
alter table public.zone add constraint zone_venue_id_slug_key unique (venue_id, slug);

-- Integrantes: ofrenda y condición de fallero.
alter table public.participant add column if not exists venue_id uuid references public.venue(id);
alter table public.participant add column if not exists is_fallero boolean not null default true;

update public.participant p
   set venue_id = z.venue_id
  from public.seat s
  join public.seat_row r on r.id = s.row_id
  join public.zone z on z.id = r.zone_id
 where p.seat_id = s.id
   and p.venue_id is null;

update public.participant
   set normalized = public.norm_name(concat_ws(' ', first_name, last_name1, coalesce(last_name2, '')))
 where normalized is distinct from public.norm_name(concat_ws(' ', first_name, last_name1, coalesce(last_name2, '')));

-- Inscripción: ofrenda.
alter table public.inscription add column if not exists venue_id uuid references public.venue(id);
update public.inscription i
   set venue_id = z.venue_id
  from public.zone z
 where z.id = i.zone_id
   and i.venue_id is null;

-- La norma vieja (filas de 3 a 5) deja paso a filas de 1 a 20; cada bloque
-- fija su tamaño (6, Familias 8) en las funciones de administración.
alter table public.seat_row drop constraint if exists seat_row_filas_jcf;
alter table public.seat_row
  add constraint seat_row_filas_jcf check (seat_count between 1 and 20);

-- ---------------------------------------------------------------------------
-- Reinicio del plano de 2027 (se pierde la inscripción existente)
-- ---------------------------------------------------------------------------
do $reset$
declare
  e uuid;
  v_zone record;
  v_venue_id uuid;
  v_zone_id uuid;
  v_row_id uuid;
  i int;
  n int;
begin
  select id into e from public.edition where year = 2027;
  if e is null then return; end if;

  -- 1) Fuera inscripciones, integrantes, solicitudes y retenciones del año.
  delete from public.inscription where edition_id = e;

  -- 2) Fuera plazas, filas, zonas y ofrendas del año.
  delete from public.seat s
   using public.seat_row r, public.zone z
   where s.row_id = r.id and r.zone_id = z.id and z.edition_id = e;
  delete from public.seat_row r
   using public.zone z
   where r.zone_id = z.id and z.edition_id = e;
  delete from public.zone where edition_id = e;
  delete from public.venue where edition_id = e;

  update public.edition set max_per_user = 6, same_zone_rule = false where id = e;

  -- 3) Ofrendas nuevas: Valencia y Burjassot.
  insert into public.venue (edition_id, name, slug, sort_order)
  values (e, 'Valencia', 'valencia', 1),
         (e, 'Burjassot', 'burjassot', 2);

  for v_venue_id in select id from public.venue where edition_id = e order by sort_order loop
    for v_zone in
      select * from (values
        (1, 'Carros',   'carros',   '#fff7e6', '#8a5115', 6, 0),
        (2, 'Niñas',    'ninas',    '#fdeef3', '#8c2a4f', 6, 0),
        (3, 'Niños',    'ninos',    '#eaf1fb', '#1d4f8f', 6, 0),
        (4, 'Familias', 'familias', '#eaf7ef', '#17603c', 8, 0),
        (5, 'Parejas',  'parejas',  '#f3eefe', '#5b2a86', 6, 0),
        (6, 'Mujeres',  'mujeres',  '#fdf0e9', '#8c3b1f', 6, 2),
        (7, 'Hombres',  'hombres',  '#eaf6f8', '#155e75', 6, 2)
      ) as t(ord, name, slug, bg, fg, seats, last_rows)
    loop
      insert into public.zone (edition_id, venue_id, name, slug, color_bg, color_fg,
                               sort_order, seats_per_row, admin_only_last_rows)
      values (e, v_venue_id, v_zone.name, v_zone.slug, v_zone.bg, v_zone.fg,
              v_zone.ord, v_zone.seats, v_zone.last_rows)
      returning id into v_zone_id;

      for i in 1 .. 10 loop
        insert into public.seat_row (zone_id, label, seat_count, sort_order, gap_after)
        values (v_zone_id, 'Fila ' || i, v_zone.seats, i, 3)
        returning id into v_row_id;
        for n in 1 .. v_zone.seats loop
          insert into public.seat (row_id, position) values (v_row_id, n);
        end loop;
      end loop;
    end loop;
  end loop;
end $reset$;

-- Si quedase alguna edición sin ofrenda (no debería), se crea su Valencia.
insert into public.venue (edition_id, name, slug, sort_order)
select e.id, 'Valencia', 'valencia', 1
  from public.edition e
 where not exists (select 1 from public.venue v where v.edition_id = e.id);
update public.zone z
   set venue_id = v.id
  from public.venue v
 where v.edition_id = z.edition_id and v.slug = 'valencia' and z.venue_id is null;
update public.inscription i
   set venue_id = z.venue_id
  from public.zone z
 where z.id = i.zone_id and i.venue_id is null;

alter table public.inscription alter column venue_id set not null;
alter table public.participant alter column venue_id set not null;

-- Una inscripción activa por cuenta y ofrenda (no por edición).
drop index if exists public.inscription_one_active;
create unique index inscription_one_active
  on public.inscription (user_id, venue_id)
  where status = 'confirmed' and not created_by_admin;

-- El mismo nombre no se repite dentro de una ofrenda.
drop index if exists public.participant_venue_name_key;
create unique index participant_venue_name_key
  on public.participant (venue_id, normalized);

-- ---------------------------------------------------------------------------
-- Aforo y filas reservadas a la comisión
-- ---------------------------------------------------------------------------
create or replace function public.max_for_seats(p_edition uuid, p_seat_ids uuid[])
returns int language sql stable security definer set search_path = public as $$
  select case
    when public.is_admin() then 750
    else greatest(
      coalesce((select e.max_per_user from public.edition e where e.id = p_edition), 1),
      coalesce((select max(z.seats_per_row)
                  from public.seat s
                  join public.seat_row r on r.id = s.row_id
                  join public.zone z on z.id = r.zone_id
                 where s.id = any(p_seat_ids)), 0)
    )
  end;
$$;

create or replace function public.admin_only_seat(p_seat uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
      from public.seat s
      join public.seat_row r on r.id = s.row_id
      join public.zone z on z.id = r.zone_id
     where s.id = p_seat
       and z.admin_only_last_rows > 0
       and (select count(*)
              from public.seat_row r2
             where r2.zone_id = z.id
               and (r2.sort_order > r.sort_order
                    or (r2.sort_order = r.sort_order and r2.id > r.id))) < z.admin_only_last_rows
  );
$$;

-- ---------------------------------------------------------------------------
-- Vista del plano
-- ---------------------------------------------------------------------------
drop view if exists public.seat_map;
create view public.seat_map with (security_invoker = true) as
select s.id            as seat_id,
       s.position,
       s.blocked,
       s.block_reason,
       r.id            as row_id,
       r.label         as row_label,
       r.sort_order    as row_order,
       r.gap_after,
       z.id            as zone_id,
       z.name          as zone_name,
       z.slug          as zone_slug,
       z.color_bg,
       z.sort_order    as zone_order,
       z.seats_per_row,
       z.admin_only_last_rows,
       v.id            as venue_id,
       v.name          as venue_name,
       v.slug          as venue_slug,
       v.sort_order    as venue_order,
       e.id            as edition_id,
       e.year,
       p.id            as participant_id,
       p.first_name,
       p.last_name1,
       p.last_name2,
       coalesce(p.is_fallero, true) as is_fallero,
       h.user_id       as hold_user_id,
       h.expires_at    as hold_expires,
       s.reserved_for,
       (z.admin_only_last_rows > 0 and
        (select count(*)
           from public.seat_row r2
          where r2.zone_id = z.id
            and (r2.sort_order > r.sort_order
                 or (r2.sort_order = r.sort_order and r2.id > r.id))) < z.admin_only_last_rows
       ) as admin_only
  from public.seat s
  join public.seat_row r on r.id = s.row_id
  join public.zone z     on z.id = r.zone_id
  join public.venue v    on v.id = z.venue_id
  join public.edition e  on e.id = z.edition_id
  left join public.participant p on p.seat_id = s.id
  left join public.seat_hold  h on h.seat_id = s.id and h.expires_at > now();

grant select on public.seat_map to authenticated;

-- ---------------------------------------------------------------------------
-- Retener plazas
-- ---------------------------------------------------------------------------
create or replace function public.hold_seats(p_seat_ids uuid[], p_edition uuid)
returns table (seat_id uuid, expires_at timestamptz)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_user uuid := auth.uid();
  v_n    int  := coalesce(array_length(p_seat_ids, 1), 0);
  v_cap  int;
  v_same boolean;
  v_state text;
  v_limit int;
  v_recent int;
  v_got  int;
  v_venues int;
  v_zones int;
begin
  if v_user is null then raise exception 'auth_required' using errcode = 'LL403'; end if;
  if not exists (select 1 from public.profile where id = v_user and is_active) then
    raise exception 'account_disabled' using errcode = 'LL403';
  end if;

  select max_per_user, hold_limit_per_hour, same_zone_rule, status
    into v_cap, v_limit, v_same, v_state
    from public.edition where id = p_edition;
  if not found or v_state is distinct from 'open' then
    raise exception 'edition_closed' using errcode = 'LL422';
  end if;
  if v_n < 1 or v_n > 750 then raise exception 'bad_count' using errcode = 'LL422'; end if;

  if (select count(*)
        from public.seat s
        join public.seat_row r on r.id = s.row_id
        join public.zone z     on z.id = r.zone_id
       where s.id = any(p_seat_ids) and z.edition_id = p_edition) <> v_n then
    raise exception 'seat_not_found' using errcode = 'LL422';
  end if;

  v_cap := public.max_for_seats(p_edition, p_seat_ids);
  if v_n > v_cap then raise exception 'bad_count' using errcode = 'LL422'; end if;

  select count(distinct z.venue_id), count(distinct z.id)
    into v_venues, v_zones
    from public.seat s
    join public.seat_row r on r.id = s.row_id
    join public.zone z     on z.id = r.zone_id
   where s.id = any(p_seat_ids);
  if v_venues <> 1 then raise exception 'cross_venue' using errcode = 'LL422'; end if;
  if v_same and v_zones > 1 then raise exception 'cross_zone' using errcode = 'LL422'; end if;

  if not public.is_admin()
     and exists (select 1 from unnest(p_seat_ids) x where public.admin_only_seat(x)) then
    raise exception 'admin_only_row' using errcode = 'LL422';
  end if;

  select count(*) into v_recent
    from public.hold_event e
   where e.user_id = v_user
     and e.created_at > now() - interval '1 hour';
  if v_recent >= v_limit then
    raise exception 'hold_rate_limited'
      using errcode = 'LL429',
            hint = format('Máximo %s retenciones por hora y llevas %s. Espera unos minutos o confirma la inscripción.', v_limit, v_recent);
  end if;

  delete from public.seat_hold sh where sh.expires_at < now();
  delete from public.seat_hold sh where sh.user_id = v_user;

  insert into public.seat_hold (seat_id, user_id, expires_at)
  select s.id, v_user, now() + interval '10 minutes'
    from public.seat s
   where s.id = any(p_seat_ids)
     and not s.blocked
     and not exists (select 1 from public.participant p where p.seat_id = s.id)
  on conflict (seat_id) do nothing;

  get diagnostics v_got = row_count;
  if v_got <> v_n then
    raise exception 'seat_taken' using errcode = 'LL409';
  end if;

  insert into public.hold_event (user_id, seat_count) values (v_user, v_n);
  delete from public.hold_event where created_at < now() - interval '2 hours';

  return query
    select h.seat_id, h.expires_at from public.seat_hold h
     where h.user_id = v_user order by h.seat_id;
end $$;

-- ---------------------------------------------------------------------------
-- Confirmar la inscripción
-- ---------------------------------------------------------------------------
create or replace function public.confirm_inscription(
  p_seat_ids uuid[], p_people jsonb, p_edition uuid, p_key uuid
) returns table (inscription_id uuid, code text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_user  uuid := auth.uid();
  v_n     int  := coalesce(array_length(p_seat_ids, 1), 0);
  v_cap   int;
  v_same  boolean;
  v_state text;
  v_venue uuid;
  v_venues int;
  v_zone  uuid;
  v_zones int;
  v_held  int;
  v_ins   uuid;
  v_code  text;
  v_year  int;
begin
  if v_user is null then raise exception 'auth_required' using errcode = 'LL403'; end if;
  if not exists (select 1 from public.profile where id = v_user and is_active) then
    raise exception 'account_disabled' using errcode = 'LL403';
  end if;

  select i.id, i.code into v_ins, v_code
    from public.inscription i
   where i.user_id = v_user and i.idempotency_key = p_key;
  if found then return query select v_ins, v_code; return; end if;

  select max_per_user, same_zone_rule, status, year
    into v_cap, v_same, v_state, v_year
    from public.edition where id = p_edition;
  if v_state is distinct from 'open' then raise exception 'edition_closed' using errcode = 'LL422'; end if;
  if v_n < 1 then raise exception 'too_many' using errcode = 'LL422'; end if;

  if jsonb_typeof(p_people) is distinct from 'array'
     or jsonb_array_length(p_people) <> v_n then
    raise exception 'people_mismatch' using errcode = 'LL422';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_people) p
     where not ((p->>'seat_id')::uuid = any(p_seat_ids))
        or btrim(coalesce(p->>'first_name', '')) = ''
        or btrim(coalesce(p->>'last_name1', '')) = ''
  ) or (select count(distinct (p->>'seat_id')::uuid)
          from jsonb_array_elements(p_people) p) <> v_n then
    raise exception 'people_mismatch' using errcode = 'LL422';
  end if;

  perform 1 from (select id from public.seat where id = any(p_seat_ids) order by id for update) t;
  if (select count(*) from public.seat where id = any(p_seat_ids)) <> v_n then
    raise exception 'seat_not_found' using errcode = 'LL422';
  end if;

  select count(distinct z.venue_id), (array_agg(distinct z.venue_id))[1],
         (array_agg(distinct z.id))[1], count(distinct z.id)
    into v_venues, v_venue, v_zone, v_zones
    from public.seat s
    join public.seat_row r on r.id = s.row_id
    join public.zone z     on z.id = r.zone_id
   where s.id = any(p_seat_ids);
  if exists (
    select 1
      from public.seat s
      join public.seat_row r on r.id = s.row_id
      join public.zone z     on z.id = r.zone_id
     where s.id = any(p_seat_ids) and z.edition_id is distinct from p_edition
  ) then
    raise exception 'seat_not_found' using errcode = 'LL422';
  end if;
  if v_venue is null then raise exception 'seat_not_found' using errcode = 'LL422'; end if;
  if v_venues > 1 then raise exception 'cross_venue' using errcode = 'LL422'; end if;

  v_cap := public.max_for_seats(p_edition, p_seat_ids);
  if v_n > v_cap then raise exception 'too_many' using errcode = 'LL422'; end if;

  if not public.is_admin() and exists (
       select 1 from public.inscription
        where user_id = v_user and venue_id = v_venue and status = 'confirmed') then
    raise exception 'already_inscribed' using errcode = 'LL409';
  end if;
  if v_same and v_zones > 1 then raise exception 'cross_zone' using errcode = 'LL422'; end if;

  if not public.is_admin()
     and exists (select 1 from unnest(p_seat_ids) x where public.admin_only_seat(x)) then
    raise exception 'admin_only_row' using errcode = 'LL422';
  end if;
  if exists (select 1 from public.participant where seat_id = any(p_seat_ids)) then
    raise exception 'seat_taken' using errcode = 'LL409';
  end if;
  if exists (select 1 from public.seat where id = any(p_seat_ids) and blocked) then
    raise exception 'seat_blocked' using errcode = 'LL422';
  end if;
  if not public.is_admin()
     and exists (select 1 from public.seat where id = any(p_seat_ids) and reserved_for is not null) then
    raise exception 'seat_reserved' using errcode = 'LL422';
  end if;

  -- Nombres: sin repetir dentro de la petición ni dentro de la ofrenda.
  if exists (
    select 1
      from (
        select public.norm_name(concat_ws(' ', coalesce(p->>'first_name', ''),
               coalesce(p->>'last_name1', ''), coalesce(p->>'last_name2', ''))) as n
          from jsonb_array_elements(p_people) p
      ) t
     group by n having count(*) > 1
  ) then raise exception 'duplicate_name' using errcode = 'LL422'; end if;

  if exists (
    select 1 from public.participant pa
     where pa.venue_id = v_venue
       and pa.normalized in (
         select public.norm_name(concat_ws(' ', coalesce(p->>'first_name', ''),
                coalesce(p->>'last_name1', ''), coalesce(p->>'last_name2', '')))
           from jsonb_array_elements(p_people) p
       )
  ) then raise exception 'duplicate_name' using errcode = 'LL422'; end if;

  delete from public.seat_hold sh where sh.expires_at < now();
  select count(*) into v_held from public.seat_hold
   where seat_id = any(p_seat_ids) and user_id = v_user and expires_at > now();
  if v_held <> v_n then raise exception 'hold_expired' using errcode = 'LL410'; end if;

  v_code := format('LLI-%s-%s', v_year, lpad(nextval('public.inscription_seq')::text, 4, '0'));
  insert into public.inscription (code, user_id, edition_id, venue_id, zone_id, seat_count,
                                 idempotency_key, created_by_admin)
  values (v_code, v_user, p_edition, v_venue, v_zone, v_n, p_key, public.is_admin())
  returning id into v_ins;

  begin
    insert into public.participant (inscription_id, seat_id, venue_id, first_name, last_name1,
                                   last_name2, normalized, is_holder, is_fallero)
    select v_ins,
           (p->>'seat_id')::uuid,
           v_venue,
           btrim(p->>'first_name'),
           btrim(p->>'last_name1'),
           nullif(btrim(coalesce(p->>'last_name2', '')), ''),
           public.norm_name(concat_ws(' ', btrim(p->>'first_name'), btrim(p->>'last_name1'),
                           coalesce(p->>'last_name2', ''))),
           coalesce((p->>'is_holder')::boolean, false),
           coalesce((p->>'is_fallero')::boolean, true)
      from jsonb_array_elements(p_people) p;
  exception when unique_violation then
    raise exception 'duplicate_name' using errcode = 'LL422';
  end;

  delete from public.seat_hold where seat_id = any(p_seat_ids);

  insert into public.audit_log (actor_id, action, entity, entity_id, after_json)
  values (v_user, 'inscription.create', 'inscription', v_ins::text,
          jsonb_build_object('code', v_code, 'seats', p_seat_ids));

  return query select v_ins, v_code;
end $$;

-- ---------------------------------------------------------------------------
-- Inscripción asistida de la comisión
-- ---------------------------------------------------------------------------
create or replace function public.admin_create_assisted_inscription(
  p_seat_ids uuid[], p_people jsonb, p_edition uuid, p_key uuid
) returns table (inscription_id uuid, code text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_user   uuid := auth.uid();
  v_n      int  := coalesce(array_length(p_seat_ids, 1), 0);
  v_state  text;
  v_venue  uuid;
  v_venues int;
  v_zone   uuid;
  v_year   int;
  v_ins    uuid;
  v_code   text;
  v_holder text;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if not exists (select 1 from public.profile where id = v_user and is_active) then
    raise exception 'account_disabled' using errcode = 'LL403';
  end if;

  select i.id, i.code into v_ins, v_code
    from public.inscription i
   where i.idempotency_key = p_key and i.user_id is null;
  if found then return query select v_ins, v_code; return; end if;

  select status, year into v_state, v_year
    from public.edition where id = p_edition;
  if v_state is distinct from 'open' then raise exception 'edition_closed' using errcode = 'LL422'; end if;
  if v_n < 1 or v_n > 750 then raise exception 'bad_count' using errcode = 'LL422'; end if;

  if jsonb_typeof(p_people) is distinct from 'array'
     or jsonb_array_length(p_people) <> v_n then
    raise exception 'people_mismatch' using errcode = 'LL422';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_people) p
     where not ((p->>'seat_id')::uuid = any(p_seat_ids))
        or btrim(coalesce(p->>'first_name', '')) = ''
        or btrim(coalesce(p->>'last_name1', '')) = ''
  ) or (select count(distinct (p->>'seat_id')::uuid)
          from jsonb_array_elements(p_people) p) <> v_n then
    raise exception 'people_mismatch' using errcode = 'LL422';
  end if;

  perform 1 from (select id from public.seat where id = any(p_seat_ids) order by id for update) t;
  if (select count(*) from public.seat where id = any(p_seat_ids)) <> v_n then
    raise exception 'seat_not_found' using errcode = 'LL422';
  end if;

  select count(distinct z.venue_id), (array_agg(distinct z.venue_id))[1],
         (array_agg(distinct z.id))[1]
    into v_venues, v_venue, v_zone
    from public.seat s
    join public.seat_row r on r.id = s.row_id
    join public.zone z     on z.id = r.zone_id
   where s.id = any(p_seat_ids);
  if exists (
    select 1
      from public.seat s
      join public.seat_row r on r.id = s.row_id
      join public.zone z     on z.id = r.zone_id
     where s.id = any(p_seat_ids) and z.edition_id is distinct from p_edition
  ) then
    raise exception 'seat_not_found' using errcode = 'LL422';
  end if;
  if v_venue is null then raise exception 'seat_not_found' using errcode = 'LL422'; end if;
  if v_venues > 1 then raise exception 'cross_venue' using errcode = 'LL422'; end if;
  if exists (select 1 from public.participant where seat_id = any(p_seat_ids)) then
    raise exception 'seat_taken' using errcode = 'LL409';
  end if;
  if exists (select 1 from public.seat where id = any(p_seat_ids) and blocked) then
    raise exception 'seat_blocked' using errcode = 'LL422';
  end if;

  if exists (
    select 1
      from (
        select public.norm_name(concat_ws(' ', coalesce(p->>'first_name', ''),
               coalesce(p->>'last_name1', ''), coalesce(p->>'last_name2', ''))) as n
          from jsonb_array_elements(p_people) p
      ) t
     group by n having count(*) > 1
  ) then raise exception 'duplicate_name' using errcode = 'LL422'; end if;

  if exists (
    select 1 from public.participant pa
     where pa.venue_id = v_venue
       and pa.normalized in (
         select public.norm_name(concat_ws(' ', coalesce(p->>'first_name', ''),
                coalesce(p->>'last_name1', ''), coalesce(p->>'last_name2', '')))
           from jsonb_array_elements(p_people) p
       )
  ) then raise exception 'duplicate_name' using errcode = 'LL422'; end if;

  select btrim(concat_ws(' ',
           coalesce((select p->>'first_name' from jsonb_array_elements(p_people) p
                      where coalesce((p->>'is_holder')::boolean, false) limit 1),
                    (select p->>'first_name' from jsonb_array_elements(p_people) p limit 1)),
           coalesce((select p->>'last_name1' from jsonb_array_elements(p_people) p
                      where coalesce((p->>'is_holder')::boolean, false) limit 1),
                    (select p->>'last_name1' from jsonb_array_elements(p_people) p limit 1)),
           coalesce((select p->>'last_name2' from jsonb_array_elements(p_people) p
                      where coalesce((p->>'is_holder')::boolean, false) limit 1),
                    (select p->>'last_name2' from jsonb_array_elements(p_people) p limit 1), '')))
    into v_holder;

  v_code := format('LLI-%s-%s', v_year, lpad(nextval('public.inscription_seq')::text, 4, '0'));
  insert into public.inscription (code, user_id, edition_id, venue_id, zone_id, seat_count,
                                 idempotency_key, created_by_admin, holder_name, created_by)
  values (v_code, null, p_edition, v_venue, v_zone, v_n, p_key, true, v_holder, v_user)
  returning id into v_ins;

  begin
    insert into public.participant (inscription_id, seat_id, venue_id, first_name, last_name1,
                                   last_name2, normalized, is_holder, is_fallero)
    select v_ins,
           (p->>'seat_id')::uuid,
           v_venue,
           btrim(p->>'first_name'),
           btrim(p->>'last_name1'),
           nullif(btrim(coalesce(p->>'last_name2', '')), ''),
           public.norm_name(concat_ws(' ', btrim(p->>'first_name'), btrim(p->>'last_name1'),
                           coalesce(p->>'last_name2', ''))),
           coalesce((p->>'is_holder')::boolean, false),
           coalesce((p->>'is_fallero')::boolean, true)
      from jsonb_array_elements(p_people) p;
  exception when unique_violation then
    raise exception 'duplicate_name' using errcode = 'LL422';
  end;

  delete from public.seat_hold where seat_id = any(p_seat_ids);

  perform public.log_audit('inscription.create_assisted', 'inscription', v_ins::text,
    null,
    jsonb_build_object('code', v_code, 'holder', v_holder, 'seats', p_seat_ids, 'without_account', true));

  return query select v_ins, v_code;
end $$;

-- ---------------------------------------------------------------------------
-- Mover y corregir integrantes
-- ---------------------------------------------------------------------------
create or replace function public.admin_move_participant(p_participant uuid, p_seat uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_old uuid; v_venue uuid; v_new_venue uuid; v_ins uuid;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  select p.seat_id, p.venue_id, p.inscription_id into v_old, v_venue, v_ins
    from public.participant p
   where p.id = p_participant
   for update of p;
  if v_old is null then raise exception 'participant_not_found' using errcode = 'LL422'; end if;
  if p_seat = v_old then return; end if;

  select z.venue_id into v_new_venue
    from public.seat s
    join public.seat_row r on r.id = s.row_id
    join public.zone z on z.id = r.zone_id
   where s.id = p_seat;
  if v_new_venue is null then raise exception 'seat_not_found' using errcode = 'LL422'; end if;
  if v_new_venue is distinct from v_venue then
    raise exception 'cross_venue' using errcode = 'LL422';
  end if;
  if exists (select 1 from public.participant where seat_id = p_seat) then
    raise exception 'seat_taken' using errcode = 'LL409';
  end if;
  if exists (select 1 from public.seat where id = p_seat and blocked) then
    raise exception 'seat_blocked' using errcode = 'LL422';
  end if;

  update public.participant set seat_id = p_seat where id = p_participant;
  perform public.log_audit('participant.move', 'participant', p_participant::text,
    jsonb_build_object('seat', v_old, 'inscription', v_ins),
    jsonb_build_object('seat', p_seat, 'inscription', v_ins));
end $$;

create or replace function public.admin_update_participant(
  p_participant uuid, p_first text, p_last1 text, p_last2 text
) returns void language plpgsql security definer set search_path = public as $$
declare v_before jsonb; v_first text; v_last1 text; v_last2 text;
        v_venue uuid; v_norm text;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  v_first := btrim(coalesce(p_first, ''));
  v_last1 := btrim(coalesce(p_last1, ''));
  v_last2 := nullif(btrim(coalesce(p_last2, '')), '');
  if v_first = '' or v_last1 = '' then
    raise exception 'bad_name' using errcode = 'LL422';
  end if;

  select venue_id,
         jsonb_build_object('first', first_name, 'last1', last_name1, 'last2', last_name2,
                            'inscription', inscription_id)
    into v_venue, v_before
    from public.participant where id = p_participant for update;
  if v_before is null then raise exception 'participant_not_found' using errcode = 'LL422'; end if;

  v_norm := public.norm_name(concat_ws(' ', v_first, v_last1, coalesce(v_last2, '')));
  if exists (
    select 1 from public.participant
     where venue_id = v_venue and normalized = v_norm and id <> p_participant
  ) then raise exception 'duplicate_name' using errcode = 'LL422'; end if;

  begin
    update public.participant
       set first_name = v_first,
           last_name1 = v_last1,
           last_name2 = v_last2,
           normalized = v_norm
     where id = p_participant;
  exception when unique_violation then
    raise exception 'duplicate_name' using errcode = 'LL422';
  end;

  perform public.log_audit('participant.rename', 'participant', p_participant::text,
    v_before, jsonb_build_object('first', v_first, 'last1', v_last1, 'last2', v_last2));
end $$;

-- ---------------------------------------------------------------------------
-- Filas: 6 plazas (Familias: 8)
-- ---------------------------------------------------------------------------
create or replace function public.admin_add_row(
  p_zone uuid, p_label text, p_seats int,
  p_gap numeric default 3, p_sort int default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_row uuid; i int; v_sort int; v_size int;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  select seats_per_row into v_size from public.zone where id = p_zone;
  if v_size is null then raise exception 'zone_not_found' using errcode = 'LL422'; end if;
  if p_seats is distinct from v_size then
    raise exception 'jcf_row_size' using errcode = 'LL422';
  end if;
  v_sort := coalesce(p_sort, (select coalesce(max(sort_order), 0) + 1
                                from public.seat_row where zone_id = p_zone));
  insert into public.seat_row (zone_id, label, seat_count, sort_order, gap_after)
  values (p_zone, coalesce(nullif(btrim(p_label), ''), 'Fila ' || v_sort),
          p_seats, v_sort, coalesce(p_gap, 3))
  returning id into v_row;
  for i in 1..p_seats loop
    insert into public.seat (row_id, position) values (v_row, i);
  end loop;
  perform public.log_audit('row.create', 'seat_row', v_row::text, null,
    jsonb_build_object('zone', p_zone, 'seats', p_seats));
  return v_row;
end $$;

create or replace function public.admin_set_row_seats(p_row uuid, p_seats int)
returns void language plpgsql security definer set search_path = public as $$
declare v_current int; i int; v_zone uuid; v_size int;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  select zone_id into v_zone from public.seat_row where id = p_row for update;
  if v_zone is null then raise exception 'row_not_found' using errcode = 'LL422'; end if;
  select seats_per_row into v_size from public.zone where id = v_zone;
  if p_seats is distinct from v_size then
    raise exception 'jcf_row_size' using errcode = 'LL422';
  end if;
  select count(*) into v_current from public.seat where row_id = p_row;

  if p_seats > v_current then
    for i in v_current + 1 .. p_seats loop
      insert into public.seat (row_id, position) values (p_row, i);
    end loop;
  elsif p_seats < v_current then
    if exists (
      select 1 from public.seat s
      join public.participant p on p.seat_id = s.id
       where s.row_id = p_row and s.position > p_seats
    ) then
      raise exception 'seats_occupied' using errcode = 'LL422';
    end if;
    delete from public.seat where row_id = p_row and position > p_seats;
  end if;

  update public.seat_row set seat_count = p_seats where id = p_row;
  perform public.log_audit('row.resize', 'seat_row', p_row::text,
    jsonb_build_object('seats', v_current), jsonb_build_object('seats', p_seats));
end $$;

-- ---------------------------------------------------------------------------
-- Preparar la edición del año siguiente: copia también las dos ofrendas
-- ---------------------------------------------------------------------------
create or replace function public.admin_prepare_next_edition(p_year int, p_title text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_source public.edition;
  v_id uuid;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if p_year is null or p_year < 2000 or p_year > 2100 then
    raise exception 'bad_year' using errcode = 'LL422';
  end if;
  if exists (select 1 from public.edition where year = p_year) then
    raise exception 'edition_exists' using errcode = 'LL422';
  end if;

  select * into v_source from public.edition
   order by (status = 'open') desc, year desc
   limit 1;
  if v_source.id is null then
    raise exception 'no_edition' using errcode = 'LL422';
  end if;

  insert into public.edition
    (year, title, status, max_per_user, hold_limit_per_hour, same_zone_rule, rules_json)
  values
    (p_year,
     coalesce(nullif(btrim(coalesce(p_title, '')), ''), 'Ofrenda de Flores ' || p_year),
     'open', v_source.max_per_user, v_source.hold_limit_per_hour,
     v_source.same_zone_rule, v_source.rules_json)
  returning id into v_id;

  insert into public.venue (edition_id, name, slug, sort_order)
  select v_id, v.name, v.slug, v.sort_order
    from public.venue v
   where v.edition_id = v_source.id;

  insert into public.zone (edition_id, venue_id, name, slug, color_bg, color_fg,
                           sort_order, seats_per_row, admin_only_last_rows)
  select v_id, nv.id, z.name, z.slug, z.color_bg, z.color_fg,
         z.sort_order, z.seats_per_row, z.admin_only_last_rows
    from public.zone z
    join public.venue v on v.id = z.venue_id
    join public.venue nv on nv.edition_id = v_id and nv.slug = v.slug
   where z.edition_id = v_source.id;

  insert into public.seat_row (zone_id, label, seat_count, sort_order, gap_after, note)
  select nz.id, r.label, r.seat_count, r.sort_order, r.gap_after, r.note
    from public.seat_row r
    join public.zone z on z.id = r.zone_id
    join public.venue v on v.id = z.venue_id
    join public.venue nv on nv.edition_id = v_id and nv.slug = v.slug
    join public.zone nz on nz.venue_id = nv.id and nz.slug = z.slug
   where z.edition_id = v_source.id;

  insert into public.seat (row_id, position)
  select nr.id, s.position
    from public.seat s
    join public.seat_row r on r.id = s.row_id
    join public.zone z on z.id = r.zone_id
    join public.venue v on v.id = z.venue_id
    join public.venue nv on nv.edition_id = v_id and nv.slug = v.slug
    join public.zone nz on nz.venue_id = nv.id and nz.slug = z.slug
    join public.seat_row nr on nr.zone_id = nz.id
                            and nr.sort_order = r.sort_order
                            and nr.label = r.label
   where z.edition_id = v_source.id;

  update public.edition set status = 'closed' where id <> v_id and status = 'open';

  perform public.log_audit('edition.prepare', 'edition', v_id::text, null,
    jsonb_build_object('year', p_year, 'copiada_de', v_source.year));

  return v_id;
end $$;

revoke all on function public.admin_prepare_next_edition(int, text) from public, anon;
grant execute on function public.admin_prepare_next_edition(int, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Cuentas: un resguardo por cada ofrenda
-- ---------------------------------------------------------------------------
create or replace function public.admin_list_users()
returns table (
  id uuid, email text, full_name text, phone text, role text,
  is_active boolean, created_at timestamptz, inscription_code text
) language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  return query
    select p.id, p.email, p.full_name, p.phone, p.role, p.is_active, p.created_at,
           (select string_agg(i.code, ' · ' order by i.created_at)
              from public.inscription i
             where i.user_id = p.id and i.status = 'confirmed')
      from public.profile p
     order by p.created_at;
end $$;

-- ---------------------------------------------------------------------------
-- Derecho de acceso: incluye ofrenda y condición de fallero
-- ---------------------------------------------------------------------------
create or replace function public.my_data() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); v_out jsonb;
begin
  if v_user is null then raise exception 'auth_required' using errcode = 'LL403'; end if;

  select jsonb_build_object(
    'exported_at', now(),
    'account', jsonb_build_object(
      'email', p.email, 'full_name', p.full_name, 'phone', p.phone,
      'role', p.role, 'is_active', p.is_active,
      'consent_at', p.consent_at, 'consent_version', p.consent_version,
      'created_at', p.created_at),
    'inscriptions', coalesce((
      select jsonb_agg(jsonb_build_object(
               'code', i.code, 'status', i.status,
               'created_at', i.created_at, 'cancelled_at', i.cancelled_at,
               'edition', (select e.year from public.edition e where e.id = i.edition_id),
               'venue', (select v.name from public.venue v where v.id = i.venue_id),
               'zone', (select z.name from public.zone z where z.id = i.zone_id),
               'people', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'first_name', pa.first_name,
                          'last_name1', pa.last_name1,
                          'last_name2', pa.last_name2,
                          'is_fallero', pa.is_fallero,
                          'row', (select r.label from public.seat_row r
                                    join public.seat s on s.row_id = r.id
                                   where s.id = pa.seat_id),
                          'position', (select s.position from public.seat s
                                        where s.id = pa.seat_id))
                        order by pa.seat_id)
                   from public.participant pa where pa.inscription_id = i.id), '[]'::jsonb))
             order by i.created_at)
        from public.inscription i where i.user_id = v_user), '[]'::jsonb),
    'change_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
               'message', c.message, 'status', c.status, 'created_at', c.created_at)
             order by c.created_at)
        from public.change_request c where c.user_id = v_user), '[]'::jsonb)
  ) into v_out
  from public.profile p where p.id = v_user;

  if v_out is null then raise exception 'account_disabled' using errcode = 'LL403'; end if;
  return v_out;
end $$;
