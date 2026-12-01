-- Los administradores no van con el tope de 5: apuntan familias enteras o
-- grupos grandes desde el mismo plano, y pueden crear más de una inscripción
-- (una por grupo) sin que les salte «already_inscribed».
--
-- El tope de 750 no es arbitrario: es el aforo completo del plano, así que en
-- la práctica es «sin tope» sin abrir la puerta a una petición manipulada.

-- La garantía de «una inscripción activa por cuenta» se conserva para los
-- falleros, pero la comisión necesita apuntar a varios grupos. Se marca qué
-- inscripciones creó un admin y el índice único las deja fuera.
alter table public.inscription
  add column if not exists created_by_admin boolean not null default false;

drop index if exists public.inscription_one_active;
create unique index inscription_one_active
  on public.inscription (user_id, edition_id)
  where status = 'confirmed' and not created_by_admin;

create or replace function public.hold_seats(p_seat_ids uuid[], p_edition uuid)
returns table (seat_id uuid, expires_at timestamptz)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_user uuid := auth.uid();
  v_n    int  := coalesce(array_length(p_seat_ids, 1), 0);
  v_max  int;
  v_cap  int;
  v_limit int;
  v_recent int;
  v_got  int;
begin
  if v_user is null then raise exception 'auth_required' using errcode = 'LL403'; end if;
  if not exists (select 1 from public.profile where id = v_user and is_active) then
    raise exception 'account_disabled' using errcode = 'LL403';
  end if;

  select max_per_user, hold_limit_per_hour into v_max, v_limit
    from public.edition where id = p_edition;
  if not found or (select status from public.edition where id = p_edition) is distinct from 'open' then
    raise exception 'edition_closed' using errcode = 'LL422';
  end if;
  -- La comisión apunta a quien haga falta; el fallero sigue con su tope.
  v_cap := case when public.is_admin() then 750 else v_max end;
  if v_n < 1 or v_n > v_cap then raise exception 'bad_count' using errcode = 'LL422'; end if;

  -- Las butacas tienen que ser de la edición con la que se llama: sin esto una
  -- petición directa podría retener plazas de otro año y gastar la cuota de esta.
  if (select count(*)
        from public.seat s
        join public.seat_row r on r.id = s.row_id
        join public.zone z     on z.id = r.zone_id
       where s.id = any(p_seat_ids) and z.edition_id = p_edition) <> v_n then
    raise exception 'seat_not_found' using errcode = 'LL422';
  end if;

  -- Cuota anti-acaparamiento. Se cuenta solo lo concedido en la última hora:
  -- quien renueva cada 10 minutos necesita 6 intentos por hora y aquí se queda
  -- en 5. El intento rechazado sí deja intacta la retención anterior.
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

create or replace function public.confirm_inscription(
  p_seat_ids uuid[], p_people jsonb, p_edition uuid, p_key uuid
) returns table (inscription_id uuid, code text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_user  uuid := auth.uid();
  v_n     int  := coalesce(array_length(p_seat_ids, 1), 0);
  v_max   int;
  v_cap   int;
  v_same  boolean;
  v_state text;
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

  -- 1. Idempotencia: el mismo p_key devuelve la misma inscripción
  select i.id, i.code into v_ins, v_code
    from public.inscription i
   where i.user_id = v_user and i.idempotency_key = p_key;
  if found then return query select v_ins, v_code; return; end if;

  -- 2. Reglas de la edición
  select max_per_user, same_zone_rule, status, year
    into v_max, v_same, v_state, v_year
    from public.edition where id = p_edition;
  if v_state is distinct from 'open' then raise exception 'edition_closed' using errcode = 'LL422'; end if;
  v_cap := case when public.is_admin() then 750 else v_max end;
  if v_n < 1 or v_n > v_cap then raise exception 'too_many' using errcode = 'LL422'; end if;
  -- La comisión puede inscribir varios grupos; el fallero, solo el suyo.
  if not public.is_admin() and exists (
       select 1 from public.inscription
        where user_id = v_user and edition_id = p_edition and status = 'confirmed') then
    raise exception 'already_inscribed' using errcode = 'LL409';
  end if;

  -- 3. Integrantes: uno por plaza, nombres completos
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

  -- 4. Serializar las plazas (orden estable para no bloquear en cruzado)
  perform 1 from (select id from public.seat where id = any(p_seat_ids) order by id for update) t;
  if (select count(*) from public.seat where id = any(p_seat_ids)) <> v_n then
    raise exception 'seat_not_found' using errcode = 'LL422';
  end if;

  -- 5. Zona, ocupación y bloqueos
  select count(distinct z.id), (array_agg(distinct z.id))[1] into v_zones, v_zone
    from public.seat s
    join public.seat_row r on r.id = s.row_id
    join public.zone z     on z.id = r.zone_id
   where s.id = any(p_seat_ids);
  -- La inscripción apunta a una edición: sus butacas no pueden ser de otra.
  if exists (
    select 1
      from public.seat s
      join public.seat_row r on r.id = s.row_id
      join public.zone z     on z.id = r.zone_id
     where s.id = any(p_seat_ids) and z.edition_id is distinct from p_edition
  ) then
    raise exception 'seat_not_found' using errcode = 'LL422';
  end if;
  if v_same and v_zones > 1 then raise exception 'cross_zone' using errcode = 'LL422'; end if;
  if exists (select 1 from public.participant where seat_id = any(p_seat_ids)) then
    raise exception 'seat_taken' using errcode = 'LL409';
  end if;
  if exists (select 1 from public.seat where id = any(p_seat_ids) and blocked) then
    raise exception 'seat_blocked' using errcode = 'LL422';
  end if;

  -- 6. Mis retenciones deben seguir vivas
  delete from public.seat_hold sh where sh.expires_at < now();
  select count(*) into v_held from public.seat_hold
   where seat_id = any(p_seat_ids) and user_id = v_user and expires_at > now();
  if v_held <> v_n then raise exception 'hold_expired' using errcode = 'LL410'; end if;

  -- 7. Escribir: inscripción + integrantes, y soltar retenciones
  v_code := format('LLI-%s-%s', v_year, lpad(nextval('public.inscription_seq')::text, 4, '0'));
  insert into public.inscription (code, user_id, edition_id, zone_id, seat_count,
                                 idempotency_key, created_by_admin)
  values (v_code, v_user, p_edition, v_zone, v_n, p_key, public.is_admin())
  returning id into v_ins;

  insert into public.participant (inscription_id, seat_id, first_name, last_name1,
                                 last_name2, normalized, is_holder)
  select v_ins,
         (p->>'seat_id')::uuid,
         btrim(p->>'first_name'),
         btrim(p->>'last_name1'),
         nullif(btrim(coalesce(p->>'last_name2', '')), ''),
         lower(concat_ws(' ', btrim(p->>'first_name'), btrim(p->>'last_name1'),
                         coalesce(p->>'last_name2', ''))),
         coalesce((p->>'is_holder')::boolean, false)
    from jsonb_array_elements(p_people) p;

  delete from public.seat_hold where seat_id = any(p_seat_ids);

  insert into public.audit_log (actor_id, action, entity, entity_id, after_json)
  values (v_user, 'inscription.create', 'inscription', v_ins::text,
          jsonb_build_object('code', v_code, 'seats', p_seat_ids));

  return query select v_ins, v_code;
end $$;

-- Quitar a una sola persona de su plaza sin anular la inscripción entera.
-- Si era la última, la inscripción queda anulada y la butaca libre.
create or replace function public.admin_remove_participant(p_participant uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_before jsonb;
  v_ins    uuid;
  v_left   int;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;

  select p.inscription_id,
         jsonb_build_object('name', concat_ws(' ', p.first_name, p.last_name1),
                            'seat', p.seat_id)
    into v_ins, v_before
    from public.participant p
   where p.id = p_participant
   for update;
  if v_ins is null then raise exception 'participant_not_found' using errcode = 'LL422'; end if;

  delete from public.participant where id = p_participant;

  select count(*) into v_left from public.participant where inscription_id = v_ins;
  -- `seat_count` tiene que seguir siendo positivo por la restricción de la tabla:
  -- se guarda el mínimo y el estado real lo dice la inscripción cancelada.
  update public.inscription
     set seat_count = greatest(v_left, 1),
         status = case when v_left = 0 then 'cancelled' else status end,
         cancelled_at = case when v_left = 0 then now() else cancelled_at end
   where id = v_ins;

  perform public.log_audit('participant.remove', 'participant', p_participant::text,
    v_before, jsonb_build_object('left', v_left));
end $$;

revoke all on function public.admin_remove_participant(uuid) from public, anon;
grant execute on function public.admin_remove_participant(uuid) to authenticated;
