-- ============================================================================
-- 0005 · Norma de filas de la Ofrenda (JCF)
--
-- Normas de desfile: filas de 5 falleras/os como mínimo; cuando el total no es
-- múltiplo de 5, filas de 4 y una de 3, siempre al final de la comisión y
-- nunca intercaladas. En el plano, cada fila es un grupo de cinco y solo la
-- última de cada zona puede tener 3 o 4 plazas.
-- ============================================================================

alter table public.seat_row drop constraint if exists seat_row_filas_jcf;
alter table public.seat_row
  add constraint seat_row_filas_jcf check (seat_count between 3 and 5);

create or replace function public.admin_add_row(
  p_zone uuid, p_label text, p_seats int,
  p_gap numeric default 3, p_sort int default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_row uuid; i int; v_sort int;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if p_seats < 3 or p_seats > 5 then
    raise exception 'jcf_row_size' using errcode = 'LL422';
  end if;
  if p_seats < 5 and exists (
    select 1 from public.seat_row where zone_id = p_zone and seat_count < 5
  ) then
    raise exception 'short_row_last' using errcode = 'LL422';
  end if;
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

create or replace function public.admin_set_row_seats(p_row uuid, p_seats int)
returns void language plpgsql security definer set search_path = public as $$
declare v_current int; v_zone uuid; v_sort int; i int;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if p_seats < 3 or p_seats > 5 then
    raise exception 'jcf_row_size' using errcode = 'LL422';
  end if;

  select zone_id, sort_order into v_zone, v_sort
    from public.seat_row where id = p_row for update;
  if v_zone is null then raise exception 'row_not_found' using errcode = 'LL422'; end if;

  -- Una fila corta (3 o 4) solo puede ser la última de la zona y la única.
  if p_seats < 5 and (
    exists (select 1 from public.seat_row
             where zone_id = v_zone and id <> p_row and sort_order > v_sort)
    or exists (select 1 from public.seat_row
                where zone_id = v_zone and id <> p_row and seat_count < 5)
  ) then
    raise exception 'short_row_last' using errcode = 'LL422';
  end if;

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
