-- Buscar en la auditoría por el código de resguardo (LLI-2027-0001) y
-- reconstruir con él todo lo que pasó con esa inscripción.
--
-- Hacían falta dos cosas:
--
--   1. Que cada movimiento de una persona diga a qué inscripción pertenece.
--      Hasta ahora mover o quitar a alguien dejaba solo la butaca, así que al
--      buscar el código no salían ni los movimientos ni las liberaciones.
--      Ahora `participant.move`, `participant.remove` y `participant.rename`
--      guardan también el identificador de la inscripción (el mismo que ya
--      guardaba `remove_my_participant`), para poder seguir el rastro aunque la
--      persona se haya ido o la inscripción se haya anulado después.
--
--   2. Que `admin_list_audit` entienda un código y devuelva las filas de esa
--      inscripción: las que la nombran, las que llevan su identificador en el
--      antes o el después, y las de sus personas actuales (así también se
--      encuentran los movimientos anteriores a esta migración).
--
-- Los códigos antiguos que ya estén en el rastro se siguen encontrando por el
-- texto; lo que no se puede inventar es el vínculo de un movimiento antiguo
-- cuya persona ya se había borrado, porque nunca se guardó.

-- --------------------------------------------------------------------------
-- Mover: además de las butacas, se anota la inscripción.
-- --------------------------------------------------------------------------
create or replace function public.admin_move_participant(p_participant uuid, p_seat uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_old uuid; v_zone uuid; v_new_zone uuid; v_ins uuid;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  select p.seat_id, i.zone_id, p.inscription_id into v_old, v_zone, v_ins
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
    jsonb_build_object('seat', v_old, 'inscription', v_ins),
    jsonb_build_object('seat', p_seat, 'inscription', v_ins));
end $$;

-- --------------------------------------------------------------------------
-- Quitar: el antes lleva ya el nombre y la butaca; se añade la inscripción.
-- --------------------------------------------------------------------------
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
                            'seat', p.seat_id, 'inscription', p.inscription_id)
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

-- --------------------------------------------------------------------------
-- Corregir un nombre: también dice de qué inscripción era.
-- --------------------------------------------------------------------------
create or replace function public.admin_update_participant(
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

  select jsonb_build_object('first', first_name, 'last1', last_name1, 'last2', last_name2,
                            'inscription', inscription_id)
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

-- --------------------------------------------------------------------------
-- La búsqueda: mismas etiquetas de plaza que 0019 y, además, el resguardo.
-- --------------------------------------------------------------------------
create or replace function public.admin_list_audit(
  p_desde date default null,
  p_hasta date default null,
  p_texto text default null,
  p_limite int default 200
) returns table (
  id bigint,
  created_at timestamptz,
  action text,
  entity text,
  entity_id text,
  actor_name text,
  actor_email text,
  before_json jsonb,
  after_json jsonb
) language plpgsql stable security definer set search_path = public as $$
declare
  -- Sin acentos y en minúsculas: «perez» encuentra «Pérez».
  v_texto text := translate(lower(btrim(coalesce(p_texto, ''))), 'áéíóúüñ', 'aeiouun');
  -- El código del resguardo, tal cual se escribe aunque sea en minúsculas.
  v_codigo text := upper(regexp_replace(coalesce(p_texto, ''), '\s+', '', 'g'));
  v_ins uuid;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = 'LL403';
  end if;

  if v_codigo ~ '^LLI-[0-9]{4}-[0-9]{4}$' then
    select i.id into v_ins from public.inscription i where upper(i.code) = v_codigo;
  end if;

  return query
    select a.id,
           a.created_at,
           a.action,
           a.entity,
           a.entity_id,
           p.full_name,
           p.email,
           a.before_json,
           a.after_json
      from public.audit_log a
      left join public.profile p on p.id = a.actor_id
      left join lateral (
        -- Los identificadores de butaca que aparezcan en el antes o el después,
        -- tanto sueltos (`seat`) como en listas (`seats`), traducidos a la
        -- etiqueta que se ve en el plano.
        select string_agg(distinct z.name || ' ' || r.label || ' plaza ' || s.position, ' ') as texto
          from (
            select distinct valor #>> '{}' as seat_id
              from jsonb_path_query(a.before_json, '$.**.seat') as valor
            union
            select distinct valor #>> '{}'
              from jsonb_path_query(a.after_json, '$.**.seat') as valor
            union
            select distinct valor #>> '{}'
              from jsonb_path_query(a.before_json, '$.**.seats[*]') as valor
            union
            select distinct valor #>> '{}'
              from jsonb_path_query(a.after_json, '$.**.seats[*]') as valor
          ) ids
          join public.seat s on s.id::text = ids.seat_id
          join public.seat_row r on r.id = s.row_id
          join public.zone z on z.id = r.zone_id
      ) plano on true
     where (p_desde is null or a.created_at >= (p_desde::timestamp at time zone 'Europe/Madrid'))
       and (p_hasta is null or a.created_at < ((p_hasta + 1)::timestamp at time zone 'Europe/Madrid'))
       and (
         v_texto = ''
         or translate(
              lower(concat_ws(' ', p.full_name, p.email, a.entity_id,
                              a.before_json::text, a.after_json::text, plano.texto)),
              'áéíóúüñ', 'aeiouun'
            ) like '%' || v_texto || '%'
         -- El resguardo: todo lo de esa inscripción, aunque la fila solo lleve
         -- identificadores.
         or (v_ins is not null and (
              a.entity_id = v_ins::text
              or a.before_json::text like '%' || v_ins::text || '%'
              or a.after_json::text like '%' || v_ins::text || '%'
              or exists (
                select 1 from public.participant pa
                 where pa.id::text = a.entity_id and pa.inscription_id = v_ins
              )
            ))
       )
     order by a.created_at desc, a.id desc
     limit least(greatest(coalesce(p_limite, 200), 1), 500);
end $$;

revoke all on function public.admin_list_audit(date, date, text, int) from public, anon;
grant execute on function public.admin_list_audit(date, date, text, int) to authenticated;

notify pgrst, 'reload schema';
