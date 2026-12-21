-- ============================================================================
-- 0029 · Autoservicio de cambios y anulación con plazo
--
-- Cada cuenta puede, antes del plazo que marque la comisión:
--   - cambiar a una persona de su inscripción a una plaza libre de la misma
--     ofrenda (no a filas reservadas ni a plazas bloqueadas o retenidas);
--   - anular su inscripción completa, liberando todas sus plazas;
--   - seguir liberando una plaza suelta con `remove_my_participant`.
-- Si la edición está cerrada o se ha pasado `change_deadline`, las tres
-- acciones propias se rechazan con `self_service_closed`. Sin plazo
-- (`change_deadline` nulo), siguen abiertas mientras la edición siga abierta.
-- Todo cambio queda en la auditoría con su acción propia.
-- ============================================================================

alter table public.edition add column if not exists change_deadline timestamptz;

create or replace function public.admin_set_change_deadline(p_edition uuid, p_deadline timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare v_old timestamptz;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  select change_deadline into v_old
    from public.edition where id = p_edition for update;
  if not found then raise exception 'edition_not_found' using errcode = 'LL422'; end if;
  update public.edition set change_deadline = p_deadline where id = p_edition;
  perform public.log_audit('edition.change_deadline', 'edition', p_edition::text,
    jsonb_build_object('deadline', v_old),
    jsonb_build_object('deadline', p_deadline));
end $$;

create or replace function public.change_my_seat(p_participant uuid, p_seat uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_user        uuid := auth.uid();
  v_old         uuid;
  v_venue       uuid;
  v_ins         uuid;
  v_edition     uuid;
  v_state       text;
  v_deadline    timestamptz;
  v_same        boolean;
  v_new_venue   uuid;
  v_new_edition uuid;
  v_new_zone    uuid;
  v_first       text;
  v_last1       text;
  v_last2       text;
begin
  if v_user is null then raise exception 'auth_required' using errcode = 'LL403'; end if;
  if not exists (select 1 from public.profile where id = v_user and is_active) then
    raise exception 'account_disabled' using errcode = 'LL403';
  end if;

  -- Solo una persona de una inscripción confirmada del que llama.
  select p.seat_id, p.venue_id, p.inscription_id, p.first_name, p.last_name1, p.last_name2
    into v_old, v_venue, v_ins, v_first, v_last1, v_last2
    from public.participant p
    join public.inscription i on i.id = p.inscription_id
   where p.id = p_participant
     and i.user_id = v_user
     and i.status = 'confirmed'
   for update of p;
  if v_old is null then
    raise exception 'participant_not_found' using errcode = 'LL422';
  end if;

  select i.edition_id into v_edition from public.inscription i where i.id = v_ins;
  select status, change_deadline, same_zone_rule
    into v_state, v_deadline, v_same
    from public.edition where id = v_edition;
  if v_state is distinct from 'open'
     or (v_deadline is not null and now() > v_deadline) then
    raise exception 'self_service_closed' using errcode = 'LL422';
  end if;

  if p_seat = v_old then return; end if;

  select z.venue_id, z.edition_id, z.id
    into v_new_venue, v_new_edition, v_new_zone
    from public.seat s
    join public.seat_row r on r.id = s.row_id
    join public.zone z on z.id = r.zone_id
   where s.id = p_seat
   for update of s;
  if v_new_zone is null or v_new_edition is distinct from v_edition then
    raise exception 'seat_not_found' using errcode = 'LL422';
  end if;
  if v_new_venue is distinct from v_venue then
    raise exception 'cross_venue' using errcode = 'LL422';
  end if;
  if exists (select 1 from public.participant where seat_id = p_seat) then
    raise exception 'seat_taken' using errcode = 'LL409';
  end if;
  if exists (
    select 1 from public.seat_hold
     where seat_id = p_seat and user_id <> v_user and expires_at > now()
  ) then
    raise exception 'seat_held' using errcode = 'LL409';
  end if;
  if exists (select 1 from public.seat where id = p_seat and blocked) then
    raise exception 'seat_blocked' using errcode = 'LL422';
  end if;
  if exists (select 1 from public.seat where id = p_seat and reserved_for is not null) then
    raise exception 'seat_reserved' using errcode = 'LL422';
  end if;
  if not public.is_admin() and public.admin_only_seat(p_seat) then
    raise exception 'admin_only_row' using errcode = 'LL422';
  end if;

  -- Si la edición exige una sola zona, la inscripción no puede quedar mezclada.
  if v_same and exists (
    select 1
      from public.participant p
      join public.seat s on s.id = p.seat_id
      join public.seat_row r on r.id = s.row_id
      join public.zone z on z.id = r.zone_id
     where p.inscription_id = v_ins
       and p.id <> p_participant
       and z.id <> v_new_zone
  ) then
    raise exception 'cross_zone' using errcode = 'LL422';
  end if;

  update public.participant set seat_id = p_seat where id = p_participant;
  delete from public.seat_hold where seat_id = p_seat and user_id = v_user;
  perform public.log_audit('participant.move_self', 'participant', p_participant::text,
    jsonb_build_object('name', concat_ws(' ', v_first, v_last1, v_last2),
                       'seat', v_old, 'inscription', v_ins),
    jsonb_build_object('seat', p_seat, 'inscription', v_ins));
end $$;

create or replace function public.cancel_my_inscription(p_inscription uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_user     uuid := auth.uid();
  v_edition  uuid;
  v_state    text;
  v_deadline timestamptz;
  v_before   jsonb;
begin
  if v_user is null then raise exception 'auth_required' using errcode = 'LL403'; end if;
  if not exists (select 1 from public.profile where id = v_user and is_active) then
    raise exception 'account_disabled' using errcode = 'LL403';
  end if;

  select i.edition_id into v_edition
    from public.inscription i
   where i.id = p_inscription
     and i.user_id = v_user
     and i.status = 'confirmed'
   for update;
  if v_edition is null then
    raise exception 'inscription_not_found' using errcode = 'LL422';
  end if;

  select status, change_deadline into v_state, v_deadline
    from public.edition where id = v_edition;
  if v_state is distinct from 'open'
     or (v_deadline is not null and now() > v_deadline) then
    raise exception 'self_service_closed' using errcode = 'LL422';
  end if;

  select jsonb_agg(jsonb_build_object('name', first_name || ' ' || last_name1, 'seat', seat_id))
    into v_before
    from public.participant where inscription_id = p_inscription;
  delete from public.participant where inscription_id = p_inscription;
  update public.inscription
     set status = 'cancelled', cancelled_at = now()
   where id = p_inscription;
  perform public.log_audit('inscription.cancel_self', 'inscription', p_inscription::text,
    v_before, jsonb_build_object('status', 'cancelled'));
end $$;

-- Liberar una plaza suelta también respeta el plazo y el estado de la edición.
create or replace function public.remove_my_participant(p_participant uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_user     uuid := auth.uid();
  v_ins      uuid;
  v_seat     uuid;
  v_edition  uuid;
  v_state    text;
  v_deadline timestamptz;
  v_left     int;
begin
  if v_user is null then raise exception 'auth_required' using errcode = 'LL403'; end if;
  if not exists (select 1 from public.profile where id = v_user and is_active) then
    raise exception 'account_disabled' using errcode = 'LL403';
  end if;

  select p.inscription_id, p.seat_id into v_ins, v_seat
    from public.participant p
    join public.inscription i on i.id = p.inscription_id
   where p.id = p_participant
     and i.user_id = v_user
     and i.status = 'confirmed'
   for update of p;
  if v_ins is null then
    raise exception 'participant_not_found' using errcode = 'LL422';
  end if;

  select i.edition_id into v_edition from public.inscription i where i.id = v_ins;
  select status, change_deadline into v_state, v_deadline
    from public.edition where id = v_edition;
  if v_state is distinct from 'open'
     or (v_deadline is not null and now() > v_deadline) then
    raise exception 'self_service_closed' using errcode = 'LL422';
  end if;

  delete from public.participant where id = p_participant;

  select count(*) into v_left from public.participant where inscription_id = v_ins;
  update public.inscription
     set seat_count = greatest(v_left, 1),
         status = case when v_left = 0 then 'cancelled' else status end,
         cancelled_at = case when v_left = 0 then now() else cancelled_at end
   where id = v_ins;

  perform public.log_audit('participant.remove_self', 'participant', p_participant::text,
    jsonb_build_object('seat', v_seat, 'inscription', v_ins),
    jsonb_build_object('left', v_left));
end $$;

revoke all on function public.admin_set_change_deadline(uuid, timestamptz) from public, anon;
grant execute on function public.admin_set_change_deadline(uuid, timestamptz) to authenticated;
revoke all on function public.change_my_seat(uuid, uuid) from public, anon;
grant execute on function public.change_my_seat(uuid, uuid) to authenticated;
revoke all on function public.cancel_my_inscription(uuid) from public, anon;
grant execute on function public.cancel_my_inscription(uuid) to authenticated;
revoke all on function public.remove_my_participant(uuid) from public, anon;
grant execute on function public.remove_my_participant(uuid) to authenticated;

notify pgrst, 'reload schema';
