-- La búsqueda de la auditoría toma el texto como texto, no como comodines.
--
-- El texto que escribe la comisión iba directo al `like`, así que `%` y `_`
-- actuaban de comodines: escribir `%` devolvía todos los movimientos y `_`
-- hacía de hueco. En una caja que promete buscar nombres y plazas, eso engaña:
-- quien escribe un guion bajo para buscar un correo se lleva otra cosa.
--
-- Ahora los comodines del texto se escapan antes de armar el patrón, y el patrón
-- se arma una sola vez. Todo lo demás sigue igual que en `0022`: sin texto la
-- función vuelve antes, y con texto traduce las butacas y busca el resguardo.

create or replace function public.admin_list_audit(
  p_desde date default null,
  p_hasta date default null,
  p_texto text default null,
  p_limite int default 200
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
  -- Sin acentos y en minúsculas: «perez» encuentra «Pérez».
  v_texto text := translate(lower(btrim(coalesce(p_texto, ''))), 'áéíóúüñ', 'aeiouun');
  -- El texto dentro del `like`, con `\`, `%` y `_` escapados: así «%» busca un
  -- porcentaje y no todo.
  v_patron text := '%' || replace(replace(replace(v_texto, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  -- El código del resguardo, tal cual se escribe aunque sea en minúsculas.
  v_codigo text := upper(regexp_replace(coalesce(p_texto, ''), '\s+', '', 'g'));
  -- Las fechas llegan como días de Valencia: el corte se calcula una sola vez y
  -- lo usan las dos ramas.
  v_desde timestamptz := p_desde::timestamp at time zone 'Europe/Madrid';
  v_hasta timestamptz := (p_hasta + 1)::timestamp at time zone 'Europe/Madrid';
  v_ins uuid;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = 'LL403';
  end if;

  -- Sin texto no hay resguardo que buscar ni butaca que traducir: la lista de
  -- los últimos movimientos sale directa, sin pasar por el plano.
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
        -- Los identificadores de butaca que aparezcan en el antes o el después,
        -- tanto sueltos (`seat`) como en listas (`seats`), traducidos a la
        -- etiqueta que se ve en el plano.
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
       and (
         translate(
              lower(concat_ws(' ', p.full_name, p.email, a.entity_id,
                              a.before_json::text, a.after_json::text, plano.texto)),
              'áéíóúüñ', 'aeiouun'
            ) like v_patron
         -- El resguardo: todo lo de esa inscripción, aunque la fila solo lleve
         -- identificadores.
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

revoke all on function public.admin_list_audit(date, date, text, int) from public, anon;
grant execute on function public.admin_list_audit(date, date, text, int) to authenticated;

notify pgrst, 'reload schema';
