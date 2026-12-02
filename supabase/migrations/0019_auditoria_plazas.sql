-- La búsqueda de la auditoría entiende el plano.
--
-- El rastro guarda el identificador de la butaca, no su etiqueta: buscar
-- «Infantil» o «Fila 3» no encontraba nada. Aquí se traducen esos
-- identificadores a «zona fila plaza número» contra el plano actual y se
-- añaden al texto donde se busca, así que la caja encuentra los movimientos
-- por zona, fila o número de plaza sin que el navegador tenga que mandar nada
-- más. Todo sigue pasando por `is_admin()`: nadie más puede llamarla.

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
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = 'LL403';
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
     where (p_desde is null or a.created_at >= (p_desde::timestamp at time zone 'Europe/Madrid'))
       and (p_hasta is null or a.created_at < ((p_hasta + 1)::timestamp at time zone 'Europe/Madrid'))
       and (
         v_texto = ''
         or translate(
              lower(concat_ws(' ', p.full_name, p.email, a.entity_id,
                              a.before_json::text, a.after_json::text, plano.texto)),
              'áéíóúüñ', 'aeiouun'
            ) like '%' || v_texto || '%'
       )
     order by a.created_at desc, a.id desc
     limit least(greatest(coalesce(p_limite, 200), 1), 500);
end $$;

revoke all on function public.admin_list_audit(date, date, text, int) from public, anon;
grant execute on function public.admin_list_audit(date, date, text, int) to authenticated;

notify pgrst, 'reload schema';
