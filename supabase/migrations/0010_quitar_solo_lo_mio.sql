-- Un fallero puede liberar las plazas de SU inscripción, nunca las de otra
-- cuenta. La función comprueba la propiedad en la propia consulta: no hay
-- parámetro de usuario, así que no se puede suplantar a nadie.
--
-- La comisión sigue teniendo `admin_remove_participant` para cualquier plaza.

create or replace function public.remove_my_participant(p_participant uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_ins  uuid;
  v_seat uuid;
  v_left int;
begin
  if v_user is null then raise exception 'auth_required' using errcode = 'LL403'; end if;
  if not exists (select 1 from public.profile where id = v_user and is_active) then
    raise exception 'account_disabled' using errcode = 'LL403';
  end if;

  -- Solo si la persona pertenece a una inscripción confirmada del que llama.
  -- Si no, el mismo error que si no existiera: no se revela nada de otras cuentas.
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

revoke all on function public.remove_my_participant(uuid) from public, anon;
grant execute on function public.remove_my_participant(uuid) to authenticated;
