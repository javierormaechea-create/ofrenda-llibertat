-- ============================================================================
-- 0002 · Funciones: única puerta de escritura (SECURITY DEFINER)
-- ============================================================================
-- Códigos de error propios (se devuelven al navegador como `code`):
--   LL403  sin permiso / cuenta desactivada
--   LL409  conflicto (plaza ocupada, inscripción duplicada, ya inscrito)
--   LL410  retención caducada
--   LL422  regla incumplida
--   LL429  demasiadas retenciones en la última hora (anti-acaparamiento)
-- ============================================================================

-- Auditoría interna
create function public.log_audit(
  p_action text, p_entity text, p_entity_id text,
  p_before jsonb default null, p_after jsonb default null
) returns void
language sql security definer set search_path = public as $$
  insert into public.audit_log (actor_id, action, entity, entity_id, before_json, after_json)
  values (auth.uid(), p_action, p_entity, p_entity_id, p_before, p_after);
$$;
revoke all on function public.log_audit(text, text, text, jsonb, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- T1 · Retener plazas 10 minutos
-- ---------------------------------------------------------------------------
create function public.hold_seats(p_seat_ids uuid[], p_edition uuid)
returns table (seat_id uuid, expires_at timestamptz)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_user uuid := auth.uid();
  v_n    int  := coalesce(array_length(p_seat_ids, 1), 0);
  v_max  int;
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
  if v_n < 1 or v_n > v_max then raise exception 'bad_count' using errcode = 'LL422'; end if;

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

create function public.release_my_holds()
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'auth_required' using errcode = 'LL403'; end if;
  delete from public.seat_hold where user_id = auth.uid();
end $$;

-- ---------------------------------------------------------------------------
-- T2 · Confirmar la inscripción (una transacción)
-- ---------------------------------------------------------------------------
create function public.confirm_inscription(
  p_seat_ids uuid[], p_people jsonb, p_edition uuid, p_key uuid
) returns table (inscription_id uuid, code text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_user  uuid := auth.uid();
  v_n     int  := coalesce(array_length(p_seat_ids, 1), 0);
  v_max   int;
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
  if v_n < 1 or v_n > v_max then raise exception 'too_many' using errcode = 'LL422'; end if;
  if exists (select 1 from public.inscription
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
  insert into public.inscription (code, user_id, edition_id, zone_id, seat_count, idempotency_key)
  values (v_code, v_user, p_edition, v_zone, v_n, p_key)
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

-- ---------------------------------------------------------------------------
-- Perfil y peticiones del fallero
-- ---------------------------------------------------------------------------
create function public.update_my_profile(p_full_name text, p_phone text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'auth_required' using errcode = 'LL403'; end if;
  if btrim(coalesce(p_full_name, '')) = '' then
    raise exception 'missing_name' using errcode = 'LL422';
  end if;
  update public.profile
     set full_name = btrim(p_full_name),
         phone = nullif(btrim(coalesce(p_phone, '')), '')
   where id = auth.uid();
  perform public.log_audit('profile.update', 'profile', auth.uid()::text);
end $$;

create function public.create_change_request(p_inscription uuid, p_message text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_owner uuid;
begin
  if auth.uid() is null then raise exception 'auth_required' using errcode = 'LL403'; end if;
  if btrim(coalesce(p_message, '')) = '' then
    raise exception 'missing_message' using errcode = 'LL422';
  end if;
  select user_id into v_owner from public.inscription where id = p_inscription;
  if v_owner is distinct from auth.uid() then
    raise exception 'forbidden' using errcode = 'LL403';
  end if;
  insert into public.change_request (inscription_id, user_id, message)
  values (p_inscription, auth.uid(), btrim(p_message))
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Administración
-- ---------------------------------------------------------------------------
create function public.admin_save_zone(
  p_id uuid, p_edition uuid, p_name text, p_slug text,
  p_color_bg text, p_color_fg text, p_sort int
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid := p_id;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if v_id is null then
    insert into public.zone (edition_id, name, slug, color_bg, color_fg, sort_order)
    values (p_edition, btrim(p_name), p_slug, p_color_bg, p_color_fg, coalesce(p_sort, 1))
    returning id into v_id;
    perform public.log_audit('zone.create', 'zone', v_id::text, null,
      jsonb_build_object('name', p_name, 'slug', p_slug));
  else
    update public.zone
       set name = btrim(p_name), slug = p_slug,
           color_bg = p_color_bg, color_fg = p_color_fg,
           sort_order = coalesce(p_sort, sort_order)
     where id = v_id;
    perform public.log_audit('zone.update', 'zone', v_id::text);
  end if;
  return v_id;
end $$;

create function public.admin_delete_zone(p_zone uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if exists (select 1 from public.seat_row where zone_id = p_zone) then
    raise exception 'zone_not_empty' using errcode = 'LL422';
  end if;
  delete from public.zone where id = p_zone;
  perform public.log_audit('zone.delete', 'zone', p_zone::text);
end $$;

create function public.admin_add_row(
  p_zone uuid, p_label text, p_seats int,
  p_gap numeric default 3, p_sort int default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_row uuid; i int; v_sort int;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if p_seats < 1 or p_seats > 200 then raise exception 'bad_size' using errcode = 'LL422'; end if;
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

create function public.admin_set_row_seats(p_row uuid, p_seats int)
returns void language plpgsql security definer set search_path = public as $$
declare v_current int; i int;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if p_seats < 0 or p_seats > 200 then raise exception 'bad_size' using errcode = 'LL422'; end if;
  perform 1 from public.seat_row where id = p_row for update;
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

create function public.admin_delete_row(p_row uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if exists (
    select 1 from public.seat s join public.participant p on p.seat_id = s.id
     where s.row_id = p_row
  ) then
    raise exception 'seats_occupied' using errcode = 'LL422';
  end if;
  delete from public.seat where row_id = p_row;
  delete from public.seat_row where id = p_row;
  perform public.log_audit('row.delete', 'seat_row', p_row::text);
end $$;

create function public.admin_move_row(p_row uuid, p_zone uuid, p_sort int)
returns void language plpgsql security definer set search_path = public as $$
declare v_zone uuid;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  select zone_id into v_zone from public.seat_row where id = p_row;
  update public.seat_row
     set zone_id = p_zone, sort_order = coalesce(p_sort, sort_order)
   where id = p_row;
  perform public.log_audit('row.move', 'seat_row', p_row::text,
    jsonb_build_object('zone', v_zone), jsonb_build_object('zone', p_zone));
end $$;

create function public.admin_block_seat(p_seat uuid, p_blocked boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if p_blocked and exists (select 1 from public.participant where seat_id = p_seat) then
    raise exception 'seat_occupied' using errcode = 'LL422';
  end if;
  update public.seat
     set blocked = p_blocked,
         block_reason = case when p_blocked then nullif(btrim(coalesce(p_reason, '')), '') else null end
   where id = p_seat;
  perform public.log_audit('seat.block', 'seat', p_seat::text, null,
    jsonb_build_object('blocked', p_blocked, 'reason', p_reason));
end $$;

create function public.admin_move_participant(p_participant uuid, p_seat uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_old uuid; v_zone uuid; v_new_zone uuid;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  select p.seat_id, i.zone_id into v_old, v_zone
    from public.participant p
    join public.inscription i on i.id = p.inscription_id
   where p.id = p_participant
   for update of p;
  if v_old is null then raise exception 'participant_not_found' using errcode = 'LL422'; end if;
  if p_seat = v_old then return; end if;

  select z.id into v_new_zone
    from public.seat s
    join public.seat_row r on r.id = s.row_id
    join public.zone z on z.id = r.zone_id
   where s.id = p_seat;
  if v_new_zone is null then raise exception 'seat_not_found' using errcode = 'LL422'; end if;
  -- Mover a otra zona rompería la regla de "una sola zona por inscripción".
  if v_new_zone is distinct from v_zone then
    raise exception 'cross_zone' using errcode = 'LL422';
  end if;
  if exists (select 1 from public.participant where seat_id = p_seat) then
    raise exception 'seat_taken' using errcode = 'LL409';
  end if;
  if exists (select 1 from public.seat where id = p_seat and blocked) then
    raise exception 'seat_blocked' using errcode = 'LL422';
  end if;

  update public.participant set seat_id = p_seat where id = p_participant;
  perform public.log_audit('participant.move', 'participant', p_participant::text,
    jsonb_build_object('seat', v_old), jsonb_build_object('seat', p_seat));
end $$;

-- Corregir un nombre mal escrito sin tocar la plaza ni el código de resguardo.
create function public.admin_update_participant(
  p_participant uuid, p_first text, p_last1 text, p_last2 text
) returns void language plpgsql security definer set search_path = public as $$
declare v_before jsonb; v_first text; v_last1 text; v_last2 text;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  v_first := btrim(coalesce(p_first, ''));
  v_last1 := btrim(coalesce(p_last1, ''));
  v_last2 := nullif(btrim(coalesce(p_last2, '')), '');
  if v_first = '' or v_last1 = '' then
    raise exception 'bad_name' using errcode = 'LL422';
  end if;

  select jsonb_build_object('first', first_name, 'last1', last_name1, 'last2', last_name2)
    into v_before
    from public.participant where id = p_participant for update;
  if v_before is null then raise exception 'participant_not_found' using errcode = 'LL422'; end if;

  update public.participant
     set first_name = v_first,
         last_name1 = v_last1,
         last_name2 = v_last2,
         normalized = lower(concat_ws(' ', v_first, v_last1, coalesce(v_last2, '')))
   where id = p_participant;

  perform public.log_audit('participant.rename', 'participant', p_participant::text,
    v_before, jsonb_build_object('first', v_first, 'last1', v_last1, 'last2', v_last2));
end $$;

create function public.admin_cancel_inscription(p_inscription uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_before jsonb;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  select jsonb_agg(jsonb_build_object('name', first_name || ' ' || last_name1, 'seat', seat_id))
    into v_before
    from public.participant where inscription_id = p_inscription;
  delete from public.participant where inscription_id = p_inscription;
  update public.inscription
     set status = 'cancelled', cancelled_at = now()
   where id = p_inscription;
  perform public.log_audit('inscription.cancel', 'inscription', p_inscription::text,
    v_before, jsonb_build_object('status', 'cancelled'));
end $$;

create function public.admin_set_role(p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
declare v_old text;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if p_role not in ('fallero', 'admin') then
    raise exception 'bad_role' using errcode = 'LL422';
  end if;
  select role into v_old from public.profile where id = p_user;
  if p_role = 'fallero' and v_old = 'admin'
     and (select count(*) from public.profile where role = 'admin' and is_active) <= 1 then
    raise exception 'last_admin' using errcode = 'LL422';
  end if;
  update public.profile set role = p_role where id = p_user;
  perform public.log_audit('profile.role', 'profile', p_user::text,
    jsonb_build_object('role', v_old), jsonb_build_object('role', p_role));
end $$;

create function public.admin_set_edition_status(p_edition uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if p_status not in ('draft', 'open', 'closed') then
    raise exception 'bad_status' using errcode = 'LL422';
  end if;
  update public.edition set status = p_status where id = p_edition;
  perform public.log_audit('edition.status', 'edition', p_edition::text,
    null, jsonb_build_object('status', p_status));
end $$;

create function public.admin_resolve_change_request(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare v_old text;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if p_status not in ('done', 'rejected') then
    raise exception 'bad_status' using errcode = 'LL422';
  end if;
  select status into v_old from public.change_request where id = p_id for update;
  if v_old is null then raise exception 'request_not_found' using errcode = 'LL422'; end if;
  if v_old <> 'open' then raise exception 'request_closed' using errcode = 'LL422'; end if;
  update public.change_request
     set status = p_status, resolved_by = auth.uid(), resolved_at = now()
   where id = p_id;
  perform public.log_audit('request.resolve', 'change_request', p_id::text,
    jsonb_build_object('status', v_old), jsonb_build_object('status', p_status));
end $$;

-- Bandeja de solicitudes: lo abierto primero, y con el código del resguardo a mano.
create function public.admin_list_change_requests()
returns table (
  id uuid, inscription_code text, user_name text, user_email text,
  message text, status text, created_at timestamptz, resolved_at timestamptz
) language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  return query
    select c.id, i.code, p.full_name, p.email, c.message, c.status, c.created_at, c.resolved_at
      from public.change_request c
      join public.inscription i on i.id = c.inscription_id
      join public.profile p on p.id = c.user_id
     order by (c.status = 'open') desc, c.created_at desc;
end $$;

-- Gestión de cuentas: quién entra, con qué rol y si sigue activo.
create function public.admin_list_users()
returns table (
  id uuid, email text, full_name text, phone text, role text,
  is_active boolean, created_at timestamptz, inscription_code text
) language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  return query
    select p.id, p.email, p.full_name, p.phone, p.role, p.is_active, p.created_at,
           (select i.code from public.inscription i
             where i.user_id = p.id and i.status = 'confirmed'
             limit 1)
      from public.profile p
     order by p.created_at;
end $$;

create function public.admin_set_user_active(p_user uuid, p_active boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_old boolean; v_role text;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if p_user = auth.uid() and not p_active then
    raise exception 'self_deactivate' using errcode = 'LL422';
  end if;
  select is_active, role into v_old, v_role from public.profile where id = p_user;
  if not found then raise exception 'user_not_found' using errcode = 'LL422'; end if;
  if not p_active and v_role = 'admin'
     and (select count(*) from public.profile where role = 'admin' and is_active) <= 1 then
    raise exception 'last_admin' using errcode = 'LL422';
  end if;
  update public.profile set is_active = p_active where id = p_user;
  perform public.log_audit('profile.active', 'profile', p_user::text,
    jsonb_build_object('active', v_old), jsonb_build_object('active', p_active));
end $$;

-- ---------------------------------------------------------------------------
-- Derecho de acceso y portabilidad: todo lo tuyo, en un solo objeto JSON.
-- ---------------------------------------------------------------------------
create function public.my_data() returns jsonb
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
               'zone', (select z.name from public.zone z where z.id = i.zone_id),
               'people', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'first_name', pa.first_name,
                          'last_name1', pa.last_name1,
                          'last_name2', pa.last_name2,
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

-- ---------------------------------------------------------------------------
-- Purga: lo que la política promete, ejecutable sin cron.
-- Una edición se considera cerrada cuando pasa un año desde el 31 de diciembre
-- de su año. La simulación (p_apply = false) permite ver el alcance antes.
-- ---------------------------------------------------------------------------
create function public.admin_purge_expired_editions(
  p_apply boolean default false, p_reference date default current_date
) returns table (year int, people int, requests int)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;

  return query
    select e.year,
           (select count(*)::int
              from public.participant pa
              join public.inscription i on i.id = pa.inscription_id
             where i.edition_id = e.id),
           (select count(*)::int
              from public.change_request c
              join public.inscription i on i.id = c.inscription_id
             where i.edition_id = e.id)
      from public.edition e
     where make_date(e.year, 12, 31) + interval '1 year' < p_reference;

  if p_apply then
    delete from public.change_request c
      using public.inscription i, public.edition e
     where i.id = c.inscription_id and e.id = i.edition_id
       and make_date(e.year, 12, 31) + interval '1 year' < p_reference;

    delete from public.participant pa
      using public.inscription i, public.edition e
     where pa.inscription_id = i.id and e.id = i.edition_id
       and make_date(e.year, 12, 31) + interval '1 year' < p_reference;

    perform public.log_audit('data.purge', 'edition', 'expired', null,
      jsonb_build_object('reference', p_reference));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Permisos de ejecución
-- ---------------------------------------------------------------------------
revoke all on function public.hold_seats(uuid[], uuid) from public, anon;
revoke all on function public.release_my_holds() from public, anon;
revoke all on function public.confirm_inscription(uuid[], jsonb, uuid, uuid) from public, anon;
revoke all on function public.update_my_profile(text, text) from public, anon;
revoke all on function public.create_change_request(uuid, text) from public, anon;

grant execute on function public.hold_seats(uuid[], uuid) to authenticated;
grant execute on function public.release_my_holds() to authenticated;
grant execute on function public.confirm_inscription(uuid[], jsonb, uuid, uuid) to authenticated;
grant execute on function public.update_my_profile(text, text) to authenticated;
grant execute on function public.create_change_request(uuid, text) to authenticated;
grant execute on function public.admin_save_zone(uuid, uuid, text, text, text, text, int) to authenticated;
grant execute on function public.admin_delete_zone(uuid) to authenticated;
grant execute on function public.admin_add_row(uuid, text, int, numeric, int) to authenticated;
grant execute on function public.admin_set_row_seats(uuid, int) to authenticated;
grant execute on function public.admin_delete_row(uuid) to authenticated;
grant execute on function public.admin_move_row(uuid, uuid, int) to authenticated;
revoke all on function public.admin_update_participant(uuid, text, text, text) from public, anon;
revoke all on function public.admin_list_change_requests() from public, anon;
revoke all on function public.admin_list_users() from public, anon;
revoke all on function public.admin_set_user_active(uuid, boolean) from public, anon;
revoke all on function public.my_data() from public, anon;
revoke all on function public.admin_purge_expired_editions(boolean, date) from public, anon;
grant execute on function public.my_data() to authenticated;
grant execute on function public.admin_purge_expired_editions(boolean, date) to authenticated;
grant execute on function public.admin_update_participant(uuid, text, text, text) to authenticated;
grant execute on function public.admin_list_change_requests() to authenticated;
grant execute on function public.admin_list_users() to authenticated;
grant execute on function public.admin_set_user_active(uuid, boolean) to authenticated;
grant execute on function public.admin_block_seat(uuid, boolean, text) to authenticated;
grant execute on function public.admin_move_participant(uuid, uuid) to authenticated;
grant execute on function public.admin_cancel_inscription(uuid) to authenticated;
grant execute on function public.admin_set_role(uuid, text) to authenticated;
grant execute on function public.admin_set_edition_status(uuid, text) to authenticated;
grant execute on function public.admin_resolve_change_request(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Realtime: el plano se actualiza solo (si la publicación existe)
-- ---------------------------------------------------------------------------
alter table public.participant replica identity full;
alter table public.seat_hold   replica identity full;

do $do$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    -- `seat` va incluida: bloquear una plaza también tiene que verse al momento.
    execute 'alter publication supabase_realtime add table public.participant, public.seat_hold, public.seat';
  end if;
end $do$;
