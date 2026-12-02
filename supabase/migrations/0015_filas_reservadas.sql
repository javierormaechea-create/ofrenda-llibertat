-- ---------------------------------------------------------------------------
-- 0015 · Filas reservadas para las familias de honor
--
-- La comisión puede apartar filas enteras para la familia de la Fallera Mayor,
-- la Fallera Infantil, el Presidente Infantil o los Presidentes. Esas plazas
-- quedan fuera del plano para los falleros (no se pueden retener) y con su
-- etiqueta a la vista; la comisión sí puede sentar en ellas a quien toque.
-- ---------------------------------------------------------------------------
alter table public.seat add column if not exists reserved_for text;

comment on column public.seat.reserved_for is
  'Fila apartada para una familia de honor; null = plaza normal.';

-- `create or replace` solo admite columnas nuevas al final: va la última.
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
       e.id            as edition_id,
       e.year,
       p.id            as participant_id,
       p.first_name,
       p.last_name1,
       p.last_name2,
       h.user_id       as hold_user_id,
       h.expires_at    as hold_expires,
       s.reserved_for
  from public.seat s
  join public.seat_row r on r.id = s.row_id
  join public.zone z     on z.id = r.zone_id
  join public.edition e  on e.id = z.edition_id
  left join public.participant p on p.seat_id = s.id
  left join public.seat_hold  h on h.seat_id = s.id and h.expires_at > now();

-- Un fallero no puede retener una plaza apartada. La comisión sí: es quien
-- sienta a esas familias.
create or replace function public.seat_hold_reserved()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin()
     and exists (select 1 from public.seat where id = new.seat_id and reserved_for is not null) then
    raise exception 'seat_reserved' using errcode = 'LL422';
  end if;
  return new;
end $$;

drop trigger if exists seat_hold_reserved on public.seat_hold;
create trigger seat_hold_reserved
  before insert on public.seat_hold
  for each row execute function public.seat_hold_reserved();

-- Reservar (o liberar, con etiqueta nula) una fila entera.
create or replace function public.admin_reserve_row(p_row uuid, p_label text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_label text := nullif(btrim(coalesce(p_label, '')), '');
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if not exists (select 1 from public.seat_row where id = p_row) then
    raise exception 'row_not_found' using errcode = 'LL422';
  end if;
  if exists (select 1 from public.participant p
               join public.seat s on s.id = p.seat_id
              where s.row_id = p_row) then
    raise exception 'seat_occupied' using errcode = 'LL422';
  end if;

  update public.seat
     set reserved_for = v_label,
         -- Una plaza apartada no está estropeada: si se reserva, se desbloquea.
         blocked      = case when v_label is null then blocked else false end,
         block_reason = case when v_label is null then block_reason else null end
   where row_id = p_row;

  delete from public.seat_hold h
   using public.seat s
   where h.seat_id = s.id and s.row_id = p_row;

  perform public.log_audit('row.reserve', 'seat_row', p_row::text, null,
    jsonb_build_object('reserved_for', v_label));
end $$;

revoke all on function public.admin_reserve_row(uuid, text) from public, anon;
grant execute on function public.admin_reserve_row(uuid, text) to authenticated;
