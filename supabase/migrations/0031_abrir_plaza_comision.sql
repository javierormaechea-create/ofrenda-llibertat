-- ============================================================================
-- 0031 · La comisión puede abrir una plaza de sus filas para todos
--
-- Las dos últimas filas de Mujeres y Hombres siguen siendo de la comisión.
-- Si la comisión no necesita una plaza, puede abrirla para que la elija
-- cualquier fallero (`seat.admin_released`). Solo la comisión puede abrirla
-- o cerrarla, y cada cambio queda en la auditoría.
-- ============================================================================

alter table public.seat add column if not exists admin_released boolean not null default false;

-- Plaza que ocupa una de las filas reservadas a la comisión, esté abierta o no.
create or replace function public.commission_row_seat(p_seat uuid)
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

-- Una plaza abierta por la comisión deja de estar reservada: el fallero puede
-- retenerla, asignarla o elegirla al cambiar de plaza.
create or replace function public.admin_only_seat(p_seat uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.commission_row_seat(p_seat)
     and not coalesce((select s.admin_released from public.seat s where s.id = p_seat), false);
$$;

-- Vista del plano: `admin_only` dice si la plaza es de una fila de la comisión
-- (esté abierta o no) y `admin_released` si la comisión ya la abrió.
create or replace view public.seat_map with (security_invoker = true) as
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
       ) as admin_only,
       s.admin_released
  from public.seat s
  join public.seat_row r on r.id = s.row_id
  join public.zone z     on z.id = r.zone_id
  join public.venue v    on v.id = z.venue_id
  join public.edition e  on e.id = z.edition_id
  left join public.participant p on p.seat_id = s.id
  left join public.seat_hold  h on h.seat_id = s.id and h.expires_at > now();

-- Abrir o cerrar una plaza de las filas de la comisión. Solo comisión.
create or replace function public.admin_release_seat(p_seat uuid, p_released boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_old boolean;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  select admin_released into v_old
    from public.seat where id = p_seat
   for update;
  if not found then raise exception 'seat_not_found' using errcode = 'LL422'; end if;
  if not public.commission_row_seat(p_seat) then
    raise exception 'not_admin_only_seat' using errcode = 'LL422';
  end if;
  if v_old is distinct from coalesce(p_released, false) then
    update public.seat
       set admin_released = coalesce(p_released, false)
     where id = p_seat;
    perform public.log_audit('seat.admin_release', 'seat', p_seat::text,
      jsonb_build_object('admin_released', v_old),
      jsonb_build_object('admin_released', coalesce(p_released, false)));
  end if;
end $$;

revoke all on function public.admin_release_seat(uuid, boolean) from public, anon;
grant execute on function public.admin_release_seat(uuid, boolean) to authenticated;

notify pgrst, 'reload schema';
