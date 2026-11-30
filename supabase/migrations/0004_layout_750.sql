-- ============================================================================
-- 0004 · Reparto real del plano: 750 plazas, una por fallero
--   Infantil 150 · Familias 200 · Mujeres 200 · Hombres 200, en filas de 10.
--
-- Idempotente: completa las filas que ya existan hasta 10 plazas y añade las
-- que falten. No borra ninguna plaza, así que conserva retenciones e
-- inscripciones. Aborta si el total no son exactamente 750.
-- ============================================================================

do $do$
declare
  v_zone  record;
  v_row   uuid;
  v_nrows int;
  v_have  int;
  v_i     int;
  v_total int;
  v_seats constant int := 10;
begin
  for v_zone in
    select z.id, z.slug
      from public.zone z
      join public.edition e on e.id = z.edition_id
     where e.year = 2027
  loop
    v_nrows := case v_zone.slug
                 when 'infantil' then 15
                 when 'familias' then 20
                 when 'mujeres'  then 20
                 when 'hombres'  then 20
               end;
    if v_nrows is null then
      continue;
    end if;

    -- 1) Filas existentes: completar hasta 10 plazas respetando lo ocupado.
    for v_row in
      select id from public.seat_row where zone_id = v_zone.id order by sort_order, id
    loop
      insert into public.seat (row_id, position)
      select v_row, g
        from generate_series(1, v_seats) g
       where not exists (
         select 1 from public.seat s where s.row_id = v_row and s.position = g
       );
    end loop;

    -- 2) Filas que falten para el reparto.
    select count(*) into v_have from public.seat_row where zone_id = v_zone.id;
    for v_i in v_have + 1 .. v_nrows loop
      insert into public.seat_row (zone_id, label, seat_count, sort_order, gap_after)
      values (v_zone.id, 'Fila ' || v_i, v_seats, v_i, 3)
      returning id into v_row;
      insert into public.seat (row_id, position)
      select v_row, g from generate_series(1, v_seats) g;
    end loop;

    -- 3) El recuento de la fila manda sobre el número real de plazas.
    update public.seat_row r
       set seat_count = (select count(*) from public.seat s where s.row_id = r.id)
     where r.zone_id = v_zone.id;
  end loop;

  -- Solo las cuatro zonas oficiales: una zona añadida a mano desde el panel
  -- no debe romper la migración al volver a aplicarla.
  select count(*) into v_total
    from public.seat s
    join public.seat_row r on r.id = s.row_id
    join public.zone z      on z.id = r.zone_id
    join public.edition e   on e.id = z.edition_id
   where e.year = 2027
     and z.slug in ('infantil', 'familias', 'mujeres', 'hombres');

  if v_total <> 750 then
    raise exception 'layout_750: se esperaban 750 plazas y hay %', v_total
      using errcode = 'LL422';
  end if;
end $do$;
