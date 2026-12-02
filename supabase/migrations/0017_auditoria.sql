-- Auditoría para la comisión: quién movió, liberó o anuló qué, con su nombre y
-- su correo, y filtros por persona y por fechas.
--
-- Solo la administración puede llamarla: no se concede a `anon` y dentro se
-- comprueba `is_admin()`, así que un fallero no ve el rastro de nadie. La app
-- tampoco lee `audit_log` directamente desde el plano: todo pasa por aquí.
--
-- Las fechas son días completos en hora de Valencia (Europe/Madrid): «hasta el
-- 2» incluye todo el día 2, y una acción de las 00:30 de Madrid cae en su día,
-- no en el anterior por estar en UTC.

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
     where (p_desde is null or a.created_at >= (p_desde::timestamp at time zone 'Europe/Madrid'))
       and (p_hasta is null or a.created_at < ((p_hasta + 1)::timestamp at time zone 'Europe/Madrid'))
       and (
         v_texto = ''
         or translate(
              lower(concat_ws(' ', p.full_name, p.email, a.entity_id,
                              a.before_json::text, a.after_json::text)),
              'áéíóúüñ', 'aeiouun'
            ) like '%' || v_texto || '%'
       )
     order by a.created_at desc, a.id desc
     limit least(greatest(coalesce(p_limite, 200), 1), 500);
end $$;

revoke all on function public.admin_list_audit(date, date, text, int) from public, anon;
grant execute on function public.admin_list_audit(date, date, text, int) to authenticated;

notify pgrst, 'reload schema';
