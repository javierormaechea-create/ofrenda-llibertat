-- Bolsa de plazas liberadas: las que se quedaron libres hace poco (porque
-- alguien quitó a una persona o se anuló una inscripción) y siguen libres.
--
-- La lee cualquier fallero con sesión: devuelve solo zona, fila, plaza y fecha,
-- nunca quién la tenía ni quién la dejó. `anon` no la puede llamar. Es
-- `security definer` porque necesita mirar `audit_log` (que solo ve la
-- comisión), y por eso mismo la función no expone ninguna columna de ahí.

create or replace function public.released_seats(p_dias int default 7)
returns table (
  seat_id uuid,
  zone_name text,
  row_label text,
  -- `position` es palabra reservada en SQL: va entrecomillada para conservar
  -- el nombre que ya usa el resto de la app.
  "position" int,
  released_at timestamptz
) language sql stable security definer set search_path = public as $$
  with liberadas as (
    select distinct on (plaza) plaza, momento
      from (
        -- Quitar a una persona: el rastro guarda la plaza que dejó libre.
        select (e.before_json ->> 'seat')::uuid as plaza, e.created_at as momento
          from public.audit_log e
         where e.action in ('participant.remove', 'participant.remove_self')
           -- Solo identificadores de plaza de verdad: un rastro antiguo con
           -- cualquier otro texto no puede tumbar el aviso de todos.
           and (e.before_json ->> 'seat') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        union all
        -- Anular la inscripción entera: una plaza por cada persona.
        select (persona ->> 'seat')::uuid as plaza, e.created_at as momento
          from public.audit_log e
          cross join lateral jsonb_array_elements(
            case
              when jsonb_typeof(e.before_json) = 'array' then e.before_json
              else '[]'::jsonb
            end
          ) as persona
         where e.action = 'inscription.cancel'
           and (persona ->> 'seat') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      ) as rastro
     where momento >= now() - make_interval(days => greatest(coalesce(p_dias, 7), 1))
     order by plaza, momento desc
  )
  select s.id, z.name, r.label, s.position, l.momento
    from liberadas l
    join public.seat s on s.id = l.plaza
    join public.seat_row r on r.id = s.row_id
    join public.zone z on z.id = r.zone_id
   where not s.blocked
     and s.reserved_for is null
     and not exists (select 1 from public.participant p where p.seat_id = s.id)
     and not exists (
       select 1 from public.seat_hold h where h.seat_id = s.id and h.expires_at > now()
     )
   order by l.momento desc, z.sort_order, r.sort_order, s.position
   limit 50;
$$;

revoke all on function public.released_seats(int) from public, anon;
grant execute on function public.released_seats(int) to authenticated;

notify pgrst, 'reload schema';
