-- Inscripción asistida: la comisión apunta a personas que no tienen correo ni
-- cuenta. La inscripción no se vincula a ningún perfil; guarda el nombre del
-- titular y quién la creó, y genera su propio resguardo como cualquier otra.
--
-- El resto de la app no cambia: sigue habiendo una inscripción por cuenta para
-- los falleros, y la comisión puede crear tantas asistidas como haga falta.

alter table public.inscription alter column user_id drop not null;
alter table public.inscription add column if not exists holder_name text;
alter table public.inscription add column if not exists created_by uuid references public.profile(id);

alter table public.inscription drop constraint if exists inscription_owner;
alter table public.inscription add constraint inscription_owner check (
  user_id is not null
  or (created_by is not null and btrim(coalesce(holder_name, '')) <> '')
);

-- El reintento con la misma clave no puede duplicar una inscripción asistida
-- (con user_id nulo el índice único de la cuenta no la cubre).
create unique index if not exists inscription_assisted_key
  on public.inscription (idempotency_key)
  where user_id is null;

create or replace function public.admin_create_assisted_inscription(
  p_seat_ids uuid[], p_people jsonb, p_edition uuid, p_key uuid
) returns table (inscription_id uuid, code text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_user   uuid := auth.uid();
  v_n      int  := coalesce(array_length(p_seat_ids, 1), 0);
  v_same   boolean;
  v_state  text;
  v_zone   uuid;
  v_zones  int;
  v_year   int;
  v_ins    uuid;
  v_code   text;
  v_holder text;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if not exists (select 1 from public.profile where id = v_user and is_active) then
    raise exception 'account_disabled' using errcode = 'LL403';
  end if;

  -- Reintento: la misma clave devuelve la misma inscripción.
  select i.id, i.code into v_ins, v_code
    from public.inscription i
   where i.idempotency_key = p_key and i.user_id is null;
  if found then return query select v_ins, v_code; return; end if;

  select same_zone_rule, status, year into v_same, v_state, v_year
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

  select count(distinct z.id), (array_agg(distinct z.id))[1] into v_zones, v_zone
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
  if v_same and v_zones > 1 then raise exception 'cross_zone' using errcode = 'LL422'; end if;
  if exists (select 1 from public.participant where seat_id = any(p_seat_ids)) then
    raise exception 'seat_taken' using errcode = 'LL409';
  end if;
  if exists (select 1 from public.seat where id = any(p_seat_ids) and blocked) then
    raise exception 'seat_blocked' using errcode = 'LL422';
  end if;

  -- Titular: la primera persona marcada como tal; si no, la primera.
  select concat_ws(' ', p->>'first_name', p->>'last_name1', nullif(btrim(coalesce(p->>'last_name2', '')), ''))
    into v_holder
    from jsonb_array_elements(p_people) p
   order by coalesce((p->>'is_holder')::boolean, false) desc, (p->>'seat_id')
   limit 1;
  if btrim(coalesce(v_holder, '')) = '' then raise exception 'people_mismatch' using errcode = 'LL422'; end if;

  v_code := format('LLI-%s-%s', v_year, lpad(nextval('public.inscription_seq')::text, 4, '0'));
  insert into public.inscription (code, user_id, edition_id, zone_id, seat_count,
                                 idempotency_key, created_by_admin, holder_name, created_by)
  values (v_code, null, p_edition, v_zone, v_n, p_key, true, v_holder, v_user)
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

  -- Si la comisión había retenido estas butacas para llenar los nombres, se sueltan.
  delete from public.seat_hold where seat_id = any(p_seat_ids);

  perform public.log_audit('inscription.create_assisted', 'inscription', v_ins::text,
    null,
    jsonb_build_object('code', v_code, 'holder', v_holder, 'seats', p_seat_ids, 'without_account', true));

  return query select v_ins, v_code;
end $$;

revoke all on function public.admin_create_assisted_inscription(uuid[], jsonb, uuid, uuid) from public, anon;
grant execute on function public.admin_create_assisted_inscription(uuid[], jsonb, uuid, uuid) to authenticated;
