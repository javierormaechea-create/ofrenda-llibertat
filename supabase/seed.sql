-- ============================================================================
-- Datos iniciales: edición 2027 con cuatro zonas y una distribución de ejemplo
-- (Infantil 2×6, Familias 3×6, Mujeres 4×6, Hombres 4×6). Todo editable desde
-- el panel de administración.
-- ============================================================================

insert into public.edition (year, title, status, max_per_user, same_zone_rule, rules_json)
values (2027, 'Ofrenda de Flores 2027', 'open', 5, true,
        '{"minPerRow":5,"endRows":[3,4],"rowGapM":3,"fallerasGapM":5,"presidentFirstRow":true}'::jsonb)
on conflict (year) do nothing;

insert into public.zone (edition_id, name, slug, color_bg, color_fg, sort_order)
select e.id, v.name, v.slug, v.bg, v.fg, v.ord
  from public.edition e,
       (values ('Infantil', 'infantil', '#eaf7ef', '#17603c', 1),
               ('Familias', 'familias', '#eaf1fb', '#1d4f8f', 2),
               ('Mujeres',  'mujeres',  '#fdeef3', '#8c2a4f', 3),
               ('Hombres',  'hombres',  '#fdf3e6', '#8a5115', 4)
       ) as v(name, slug, bg, fg, ord)
 where e.year = 2027
on conflict (edition_id, slug) do nothing;

do $do$
declare
  v_zone  record;
  v_row   uuid;
  i       int;
  k       int;
begin
  for v_zone in
    select z.id,
           case z.slug when 'infantil' then 2 when 'familias' then 3 else 4 end as nrows,
           6 as nseats
      from public.zone z
      join public.edition e on e.id = z.edition_id
     where e.year = 2027
  loop
    if not exists (select 1 from public.seat_row where zone_id = v_zone.id) then
      for i in 1 .. v_zone.nrows loop
        insert into public.seat_row (zone_id, label, seat_count, sort_order, gap_after)
        values (v_zone.id, 'Fila ' || i, v_zone.nseats, i, 3)
        returning id into v_row;
        for k in 1 .. v_zone.nseats loop
          insert into public.seat (row_id, position) values (v_row, k);
        end loop;
      end loop;
    end if;
  end loop;
end $do$;
