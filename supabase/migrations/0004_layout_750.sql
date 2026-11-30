-- ============================================================================
-- 0004 · Reparto real del plano: 750 plazas en filas de 5
--   Infantil 150 · Familias 200 · Mujeres 200 · Hombres 200
--
-- Norma de desfile de la Ofrenda (Junta Central Fallera): las comisiones
-- desfilan en filas de 5 falleras/os como mínimo; si el total no es múltiplo
-- de 5 se forman filas de 4 y una de 3, siempre al final. Aquí cada fila es un
-- grupo de cinco.
--
-- Idempotente: reordena las plazas de cada zona (conserva su id, y con él las
-- retenciones e inscripciones) en filas de 5, y numera las filas de nuevo. No
-- borra ninguna plaza. Aborta si el total no cuadra con el reparto.
-- ============================================================================

do $do$
declare
  v_zone    record;
  v_ids     uuid[];
  v_row_ids uuid[];
  v_n       int;
  v_rows    int;
  v_target  int;
  v_total   int;
  v_i       int;
  v_bad     int;
  v_short   int;
  v_seats constant int := 5;
begin
  for v_zone in
    select z.id, z.slug
      from public.zone z
      join public.edition e on e.id = z.edition_id
     where e.year = 2027
       and z.slug in ('infantil', 'familias', 'mujeres', 'hombres')
  loop
    v_target := case v_zone.slug
                  when 'infantil' then 150
                  when 'familias' then 200
                  when 'mujeres'  then 200
                  when 'hombres'  then 200
                end;

    -- 1) Orden actual de las plazas de la zona: fila a fila y butaca a butaca.
    select array_agg(s.id order by r.sort_order, s.position)
      into v_ids
      from public.seat s
      join public.seat_row r on r.id = s.row_id
     where r.zone_id = v_zone.id;

    v_n := coalesce(array_length(v_ids, 1), 0);
    if v_n <> v_target then
      raise exception 'layout_jcf: % tiene % plazas y deberían ser %',
        v_zone.slug, v_n, v_target
        using errcode = 'LL422';
    end if;
    if (v_n % v_seats) not in (0, 3, 4) then
      raise exception 'layout_jcf: % no se puede repartir en filas de 5 con una última de 3 o 4',
        v_zone.slug
        using errcode = 'LL422';
    end if;

    -- 2) Asegurar que hay filas suficientes para el nuevo reparto.
    v_rows := (v_n + v_seats - 1) / v_seats;
    select count(*) into v_i from public.seat_row where zone_id = v_zone.id;
    while v_i < v_rows loop
      insert into public.seat_row (zone_id, label, seat_count, sort_order, gap_after)
      values (v_zone.id, 'Fila', 0,
              (select coalesce(max(sort_order), 0) + 1 from public.seat_row where zone_id = v_zone.id),
              3);
      v_i := v_i + 1;
    end loop;

    select array_agg(id order by sort_order, id)
      into v_row_ids
      from public.seat_row
     where zone_id = v_zone.id;

    -- 3) Apartar las plazas de su posición actual para poder recolocarlas sin
    --    chocar con la clave única (fila, posición).
    update public.seat s
       set position = s.position + 1000
      from public.seat_row r
     where r.id = s.row_id
       and r.zone_id = v_zone.id;

    -- 4) Repartirlas de cinco en cinco, en el mismo orden que tenían.
    for v_i in 1 .. v_n loop
      update public.seat
         set row_id   = v_row_ids[(v_i - 1) / v_seats + 1],
             position = (v_i - 1) % v_seats + 1
       where id = v_ids[v_i];
    end loop;

    -- 5) Las filas de ejemplo que se quedan sin plazas desaparecen.
    delete from public.seat_row r
     where r.zone_id = v_zone.id
       and not exists (select 1 from public.seat s where s.row_id = r.id);

    -- 6) Numerar las filas en orden y ajustar su recuento.
    update public.seat_row r
       set sort_order = o.n,
           label = 'Fila ' || o.n,
           seat_count = (select count(*) from public.seat s where s.row_id = r.id)
      from (
        select id, row_number() over (order by sort_order, id) as n
          from public.seat_row
         where zone_id = v_zone.id
      ) o
     where o.id = r.id;
  end loop;

  -- 7) Comprobaciones finales: 750 plazas y todas las filas de 3 a 5, con las
  --    cortas (3 o 4) solo al final de su zona y como mucho una.
  select count(*) into v_total
    from public.seat s
    join public.seat_row r on r.id = s.row_id
    join public.zone z      on z.id = r.zone_id
    join public.edition e   on e.id = z.edition_id
   where e.year = 2027
     and z.slug in ('infantil', 'familias', 'mujeres', 'hombres');

  if v_total <> 750 then
    raise exception 'layout_jcf: se esperaban 750 plazas y hay %', v_total
      using errcode = 'LL422';
  end if;

  select count(*) into v_bad
    from (
      select r.id
        from public.seat_row r
        join public.zone z on z.id = r.zone_id
        join public.seat s on s.row_id = r.id
       where z.slug in ('infantil', 'familias', 'mujeres', 'hombres')
       group by r.id
      having count(*) not between 3 and 5
    ) t;
  if v_bad > 0 then
    raise exception 'layout_jcf: % filas fuera de la norma (3 a 5 plazas)', v_bad
      using errcode = 'LL422';
  end if;

  select count(*) into v_short
    from public.seat_row r
    join public.zone z on z.id = r.zone_id
   where z.slug in ('infantil', 'familias', 'mujeres', 'hombres')
     and r.seat_count < 5
     and exists (
       select 1 from public.seat_row o
        where o.zone_id = r.zone_id and o.sort_order > r.sort_order
     );
  if v_short > 0 then
    raise exception 'layout_jcf: % filas de 3 o 4 plazas no están al final', v_short
      using errcode = 'LL422';
  end if;
end $do$;
