-- ============================================================================
-- 0027 · Resumen por ofrenda y auditoría filtrada por ofrenda
--
-- La comisión necesita ver de un vistazo cuántas plazas hay ocupadas y libres
-- en cada bloque de Valencia y de Burjassot, y poder filtrar el rastro de la
-- auditoría por la ofrenda afectada.
--
-- La función antigua `admin_list_audit_pagina` de 7 argumentos se queda igual:
-- la web publicada la sigue llamando. La nueva añade `p_ofrenda` al final.
-- ============================================================================

-- ¿Este movimiento toca una plaza, persona, fila, zona o resguardo de esa
-- ofrenda? Los movimientos generales (cuentas, edición, purga) no pertenecen
-- a ninguna ofrenda y no salen al filtrar por una.
create or replace function public.audit_entry_in_venue(
  p_entity text,
  p_entity_id text,
  p_before jsonb,
  p_after jsonb,
  p_slug text
) returns boolean
language sql stable security definer set search_path = public as $$
  with ids as (
    select distinct valor #>> '{}' as id
      from jsonb_path_query(coalesce(p_before, 'null'::jsonb), '$.**.seat') as valor
    union
    select distinct valor #>> '{}'
      from jsonb_path_query(coalesce(p_after, 'null'::jsonb), '$.**.seat') as valor
    union
    select distinct valor #>> '{}'
      from jsonb_path_query(coalesce(p_before, 'null'::jsonb), '$.**.seats[*]') as valor
    union
    select distinct valor #>> '{}'
      from jsonb_path_query(coalesce(p_after, 'null'::jsonb), '$.**.seats[*]') as valor
  ),
  lugares as (
    select v.slug
      from ids
      join public.seat s on s.id::text = ids.id
      join public.seat_row r on r.id = s.row_id
      join public.zone z on z.id = r.zone_id
      join public.venue v on v.id = z.venue_id
    union
    select v.slug
      from ids
      join public.inscription i on i.id::text = ids.id
      join public.venue v on v.id = i.venue_id
    union
    select v.slug
      from public.participant pa
      join public.venue v on v.id = pa.venue_id
     where pa.id::text = p_entity_id
    union
    select v.slug
      from public.inscription i
      join public.venue v on v.id = i.venue_id
     where i.id::text = p_entity_id
    union
    select v.slug
      from public.seat s
      join public.seat_row r on r.id = s.row_id
      join public.zone z on z.id = r.zone_id
      join public.venue v on v.id = z.venue_id
     where s.id::text = p_entity_id
    union
    select v.slug
      from public.seat_row r
      join public.zone z on z.id = r.zone_id
      join public.venue v on v.id = z.venue_id
     where r.id::text = p_entity_id
    union
    select v.slug
      from public.zone z
      join public.venue v on v.id = z.venue_id
     where z.id::text = p_entity_id
    union
    select v.slug
      from public.change_request c
      join public.inscription i on i.id = c.inscription_id
      join public.venue v on v.id = i.venue_id
     where c.id::text = p_entity_id
    union
    select v.slug
      from public.participant pa
      join public.inscription i on i.id = pa.inscription_id
      join public.venue v on v.id = i.venue_id
     where pa.id::text = p_entity_id
  )
  select exists (select 1 from lugares where lugares.slug = p_slug);
$$;

revoke all on function public.audit_entry_in_venue(text, text, jsonb, jsonb, text)
  from public, anon, authenticated;

-- La misma auditoría paginada de 0024, con un filtro más: p_ofrenda (slug).
create or replace function public.admin_list_audit_pagina_ofrenda(
  p_desde date default null,
  p_hasta date default null,
  p_texto text default null,
  p_limite int default 200,
  p_accion text default null,
  p_antes_fecha timestamptz default null,
  p_antes_id bigint default null,
  p_ofrenda text default null
) returns table (
  id bigint,
  created_at timestamptz,
  action text,
  entity text,
  entity_id text,
  actor_name text,
  actor_email text,
  before_json jsonb,
  after_json jsonb
) language plpgsql stable security definer set search_path = public as $$
declare
  v_texto text := translate(lower(btrim(coalesce(p_texto, ''))), 'áéíóúüñ', 'aeiouun');
  v_patron text := '%' || replace(replace(replace(v_texto, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_codigo text := upper(regexp_replace(coalesce(p_texto, ''), '\s+', '', 'g'));
  v_desde timestamptz := p_desde::timestamp at time zone 'Europe/Madrid';
  v_hasta timestamptz := (p_hasta + 1)::timestamp at time zone 'Europe/Madrid';
  v_ofrenda text := nullif(btrim(coalesce(p_ofrenda, '')), '');
  v_ins uuid;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = 'LL403';
  end if;

  if v_texto = '' then
    return query
      select a.id,
             a.created_at,
             a.action,
             a.entity,
             a.entity_id,
             p.full_name,
             p.email,
             a.before_json,
             a.after_json
        from public.audit_log a
        left join public.profile p on p.id = a.actor_id
       where (v_desde is null or a.created_at >= v_desde)
         and (v_hasta is null or a.created_at < v_hasta)
         and (p_accion is null or a.action = p_accion)
         and (v_ofrenda is null
              or public.audit_entry_in_venue(a.entity, a.entity_id, a.before_json,
                                             a.after_json, v_ofrenda))
         and (p_antes_fecha is null
              or a.created_at < p_antes_fecha
              or (a.created_at = p_antes_fecha and a.id < coalesce(p_antes_id, 0)))
       order by a.created_at desc, a.id desc
       limit least(greatest(coalesce(p_limite, 200), 1), 500);
    return;
  end if;

  if v_codigo ~ '^LLI-[0-9]{4}-[0-9]{4}$' then
    select i.id into v_ins from public.inscription i where upper(i.code) = v_codigo;
  end if;

  return query
    select a.id,
           a.created_at,
           a.action,
           a.entity,
           a.entity_id,
           p.full_name,
           p.email,
           a.before_json,
           a.after_json
      from public.audit_log a
      left join public.profile p on p.id = a.actor_id
      left join lateral (
        select string_agg(distinct z.name || ' ' || r.label || ' plaza ' || s.position, ' ') as texto
          from (
            select distinct valor #>> '{}' as seat_id
              from jsonb_path_query(a.before_json, '$.**.seat') as valor
            union
            select distinct valor #>> '{}'
              from jsonb_path_query(a.after_json, '$.**.seat') as valor
            union
            select distinct valor #>> '{}'
              from jsonb_path_query(a.before_json, '$.**.seats[*]') as valor
            union
            select distinct valor #>> '{}'
              from jsonb_path_query(a.after_json, '$.**.seats[*]') as valor
          ) ids
          join public.seat s on s.id::text = ids.seat_id
          join public.seat_row r on r.id = s.row_id
          join public.zone z on z.id = r.zone_id
      ) plano on true
     where (v_desde is null or a.created_at >= v_desde)
       and (v_hasta is null or a.created_at < v_hasta)
       and (p_accion is null or a.action = p_accion)
       and (v_ofrenda is null
            or public.audit_entry_in_venue(a.entity, a.entity_id, a.before_json,
                                           a.after_json, v_ofrenda))
       and (p_antes_fecha is null
            or a.created_at < p_antes_fecha
            or (a.created_at = p_antes_fecha and a.id < coalesce(p_antes_id, 0)))
       and (
         translate(
              lower(concat_ws(' ', p.full_name, p.email, a.entity_id,
                              a.before_json::text, a.after_json::text, plano.texto)),
              'áéíóúüñ', 'aeiouun'
            ) like v_patron
         or (v_ins is not null and (
              a.entity_id = v_ins::text
              or a.before_json::text like '%' || v_ins::text || '%'
              or a.after_json::text like '%' || v_ins::text || '%'
              or exists (
                select 1 from public.participant pa
                 where pa.id::text = a.entity_id and pa.inscription_id = v_ins
              )
            ))
       )
     order by a.created_at desc, a.id desc
     limit least(greatest(coalesce(p_limite, 200), 1), 500);
end $$;

revoke all on function public.admin_list_audit_pagina_ofrenda(date, date, text, int, text, timestamptz, bigint, text)
  from public, anon;
grant execute on function public.admin_list_audit_pagina_ofrenda(date, date, text, int, text, timestamptz, bigint, text)
  to authenticated;

-- Plazas ocupadas y libres por ofrenda y bloque de la edición abierta (o de la
-- última si no hay ninguna abierta). Una plaza libre no tiene persona, no está
-- bloqueada, no está retenida y no está apartada.
create or replace function public.admin_seat_summary_por_edicion(p_edition uuid)
returns table (
  venue_name text,
  venue_slug text,
  zone_name text,
  zone_slug text,
  total int,
  occupied int,
  free int
) language plpgsql stable security definer set search_path = public as $$
declare
  v_edition uuid;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = 'LL403';
  end if;

  if p_edition is not null then
    v_edition := p_edition;
  else
    select e.id into v_edition
      from public.edition e
     where e.status = 'open'
     order by e.year desc
     limit 1;
    if v_edition is null then
      select e.id into v_edition
        from public.edition e
       order by e.year desc
       limit 1;
    end if;
  end if;
  if v_edition is null then return; end if;

  return query
    select v.name,
           v.slug,
           z.name,
           z.slug,
           count(s.id)::int,
           count(p.id)::int,
           count(s.id) filter (
             where p.id is null
               and not s.blocked
               and s.reserved_for is null
               and h.user_id is null
           )::int
      from public.venue v
      join public.zone z on z.venue_id = v.id
      join public.seat_row r on r.zone_id = z.id
      join public.seat s on s.row_id = r.id
      left join public.participant p on p.seat_id = s.id
      left join public.seat_hold h on h.seat_id = s.id and h.expires_at > now()
     where v.edition_id = v_edition
     group by v.id, v.name, v.slug, v.sort_order, z.id, z.name, z.slug, z.sort_order
     order by v.sort_order, z.sort_order;
end $$;

revoke all on function public.admin_seat_summary_por_edicion(uuid) from public, anon;
grant execute on function public.admin_seat_summary_por_edicion(uuid) to authenticated;

-- Resumen de la edición abierta (o de la última si no hay ninguna abierta).
create or replace function public.admin_seat_summary()
returns table (
  venue_name text,
  venue_slug text,
  zone_name text,
  zone_slug text,
  total int,
  occupied int,
  free int
) language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = 'LL403';
  end if;
  return query select * from public.admin_seat_summary_por_edicion(null);
end $$;

revoke all on function public.admin_seat_summary() from public, anon;
grant execute on function public.admin_seat_summary() to authenticated;

notify pgrst, 'reload schema';
