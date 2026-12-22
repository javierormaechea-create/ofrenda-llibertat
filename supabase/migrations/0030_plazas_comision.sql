-- ============================================================================
-- 0030 · Filas de la comisión: fuera de la bolsa y protegidas en la base
--
-- Las dos últimas filas de Mujeres y Hombres siguen reservadas a la comisión
-- (`admin_only_last_rows`). Se refuerza la regla en dos puntos:
--   - `released_seats` deja de enseñar esas plazas a los falleros (la comisión
--     sí las sigue viendo).
--   - Un trigger rechaza cualquier retención o asignación de esas plazas hecha
--     por una cuenta que no sea de la comisión, aunque venga de una función
--     futura que olvide la comprobación.
-- ============================================================================

create or replace function public.released_seats(p_dias int default 7)
returns table (
  seat_id uuid,
  zone_name text,
  row_label text,
  "position" int,
  released_at timestamptz
) language sql stable security definer set search_path = public as $$
  with liberadas as (
    select distinct on (plaza) plaza, momento
      from (
        select (e.before_json ->> 'seat')::uuid as plaza, e.created_at as momento
          from public.audit_log e
         where e.action in ('participant.remove', 'participant.remove_self')
           and (e.before_json ->> 'seat') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        union all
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
     and (public.is_admin() or not public.admin_only_seat(s.id))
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

-- Guardia de las filas de la comisión: se aplica al retener y al asignar una
-- plaza. Sin sesión (migraciones, servicio interno) no bloquea; la comisión
-- siempre puede.
create or replace function public.guard_admin_only_seat()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null
     and not public.is_admin()
     and public.admin_only_seat(new.seat_id) then
    raise exception 'admin_only_row' using errcode = 'LL422';
  end if;
  return new;
end $$;

drop trigger if exists seat_hold_admin_only on public.seat_hold;
create trigger seat_hold_admin_only
  before insert or update of seat_id on public.seat_hold
  for each row execute function public.guard_admin_only_seat();

drop trigger if exists participant_admin_only on public.participant;
create trigger participant_admin_only
  before insert or update of seat_id on public.participant
  for each row execute function public.guard_admin_only_seat();

notify pgrst, 'reload schema';
