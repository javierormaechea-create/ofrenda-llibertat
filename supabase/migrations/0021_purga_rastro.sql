-- La purga se lleva también el rastro de la edición caducada.
--
-- La política de privacidad promete conservar los datos «mientras dure la
-- edición de la Ofrenda y hasta un año después». La purga borraba integrantes y
-- solicitudes, pero `audit_log` se quedaba con los nombres para siempre:
-- `participant.remove` guarda el nombre y los apellidos en el antes,
-- `admin_update_participant` el nombre anterior, `inscription.cancel` la lista
-- de personas y `inscription.create` el código de resguardo. La promesa quedaba
-- a medias: los datos personales seguían ahí, solo que en otra tabla.
--
-- Ahora la purga borra también las líneas del rastro que hablan de esa edición:
-- las de sus inscripciones, sus personas y sus solicitudes, y las que citan
-- alguno de sus butacas (cada butaca es de una sola edición). Se hace antes de
-- borrar a las personas, que es cuando todavía se pueden enumerar. Lo que queda
-- de la purga es una única línea nueva, `data.purge`, sin ningún dato personal:
-- la comisión sigue sabiendo que se purgó y con qué fecha de referencia.
--
-- La simulación (`p_apply = false`) no borra nada, tampoco el rastro.
-- La fecha de referencia llega siempre como parámetro: quien purga pasa su
-- día, y el SQL no lee el reloj del servidor.
-- El rastro de las ediciones que aún no han caducado no se toca: la comisión
-- sigue pudiendo seguir el rastro de la Ofrenda en curso y del año siguiente.

-- PostgreSQL no deja quitar valores por defecto con `create or replace`, así
-- que se retira la versión anterior y se crea de nuevo: la fecha deja de ser
-- opcional.
drop function if exists public.admin_purge_expired_editions(boolean, date);

create function public.admin_purge_expired_editions(
  p_apply boolean, p_reference date
) returns table (year int, people int, requests int)
language plpgsql security definer set search_path = public as $$
declare
  v_editions uuid[];
  v_ids      text[];
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;

  -- El informe se calcula siempre antes de borrar: es lo que enseña el panel.
  return query
    select e.year,
           (select count(*)::int
              from public.participant pa
              join public.inscription i on i.id = pa.inscription_id
             where i.edition_id = e.id),
           (select count(*)::int
              from public.change_request c
              join public.inscription i on i.id = c.inscription_id
             where i.edition_id = e.id)
      from public.edition e
     where make_date(e.year, 12, 31) + interval '1 year' < p_reference;

  if not p_apply then
    return;
  end if;

  select array(
      select e.id
        from public.edition e
       where make_date(e.year, 12, 31) + interval '1 year' < p_reference
    ) into v_editions;

  -- Lo que identifica a la edición: sus inscripciones, sus personas, sus
  -- solicitudes y sus butacas (cada butaca es de una sola edición).
  select array(
      select i.id::text
        from public.inscription i
       where i.edition_id = any(v_editions)
      union
      select p.id::text
        from public.participant p
        join public.inscription i on i.id = p.inscription_id
       where i.edition_id = any(v_editions)
      union
      select c.id::text
        from public.change_request c
        join public.inscription i on i.id = c.inscription_id
       where i.edition_id = any(v_editions)
      union
      select s.id::text
        from public.seat s
        join public.seat_row r on r.id = s.row_id
        join public.zone z on z.id = r.zone_id
       where z.edition_id = any(v_editions)
    ) into v_ids;

  -- El rastro de esas ediciones, fuera: basta con que la línea nombre algo de la
  -- edición, como entidad o dentro del antes o del después, en cualquier nivel
  -- del json, para que se vaya con ella.
  delete from public.audit_log a
   where a.entity_id = any(v_ids)
      or exists (
            select 1
              from jsonb_path_query(
                     coalesce(a.before_json, '{}'::jsonb) || coalesce(a.after_json, '{}'::jsonb),
                     '$.**') as id
             where id #>> '{}' = any(v_ids));

  delete from public.change_request c
    using public.inscription i, public.edition e
   where i.id = c.inscription_id and e.id = i.edition_id
     and make_date(e.year, 12, 31) + interval '1 year' < p_reference;

  delete from public.participant pa
    using public.inscription i, public.edition e
   where pa.inscription_id = i.id and e.id = i.edition_id
     and make_date(e.year, 12, 31) + interval '1 year' < p_reference;

  perform public.log_audit('data.purge', 'edition', 'expired', null,
    jsonb_build_object('reference', p_reference));
end $$;

revoke all on function public.admin_purge_expired_editions(boolean, date) from public, anon;
grant execute on function public.admin_purge_expired_editions(boolean, date) to authenticated;

notify pgrst, 'reload schema';
