-- ---------------------------------------------------------------------------
-- 0012 · Preparar la edición del año siguiente
--
-- La comisión publica una Ofrenda cada año. Para no montar a mano 750 butacas
-- nuevas, esta función copia el plano de la edición en curso (zonas, filas y
-- plazas, todas libres) en la del año pedido, la deja abierta y cierra la
-- anterior. Las inscripciones antiguas se quedan donde están: el histórico no
-- se toca.
-- ---------------------------------------------------------------------------
create function public.admin_prepare_next_edition(p_year int, p_title text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_source public.edition;
  v_id uuid;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if p_year is null or p_year < 2000 or p_year > 2100 then
    raise exception 'bad_year' using errcode = 'LL422';
  end if;
  if exists (select 1 from public.edition where year = p_year) then
    raise exception 'edition_exists' using errcode = 'LL422';
  end if;

  -- Se copia la edición abierta o, si no hay ninguna, la última por año.
  select * into v_source from public.edition
   order by (status = 'open') desc, year desc
   limit 1;
  if v_source.id is null then
    raise exception 'no_edition' using errcode = 'LL422';
  end if;

  insert into public.edition
    (year, title, status, max_per_user, hold_limit_per_hour, same_zone_rule, rules_json)
  values
    (p_year,
     coalesce(nullif(btrim(coalesce(p_title, '')), ''), 'Ofrenda de Flores ' || p_year),
     'open', v_source.max_per_user, v_source.hold_limit_per_hour,
     v_source.same_zone_rule, v_source.rules_json)
  returning id into v_id;

  insert into public.zone (edition_id, name, slug, color_bg, color_fg, sort_order)
  select v_id, z.name, z.slug, z.color_bg, z.color_fg, z.sort_order
    from public.zone z
   where z.edition_id = v_source.id;

  insert into public.seat_row (zone_id, label, seat_count, sort_order, gap_after, note)
  select nz.id, r.label, r.seat_count, r.sort_order, r.gap_after, r.note
    from public.seat_row r
    join public.zone z on z.id = r.zone_id
    join public.zone nz on nz.edition_id = v_id and nz.slug = z.slug
   where z.edition_id = v_source.id;

  insert into public.seat (row_id, position)
  select nr.id, s.position
    from public.seat s
    join public.seat_row r on r.id = s.row_id
    join public.zone z on z.id = r.zone_id
    join public.zone nz on nz.edition_id = v_id and nz.slug = z.slug
    join public.seat_row nr on nr.zone_id = nz.id
                            and nr.sort_order = r.sort_order
                            and nr.label = r.label
   where z.edition_id = v_source.id;

  -- Solo puede haber una edición abierta: es la que ve el público.
  update public.edition set status = 'closed' where id <> v_id and status = 'open';

  perform public.log_audit('edition.prepare', 'edition', v_id::text, null,
    jsonb_build_object('year', p_year, 'copiada_de', v_source.year));

  return v_id;
end $$;

revoke all on function public.admin_prepare_next_edition(int, text) from public, anon;
grant execute on function public.admin_prepare_next_edition(int, text) to authenticated;
