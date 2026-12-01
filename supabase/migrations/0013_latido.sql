-- ---------------------------------------------------------------------------
-- 0013 · Latido del proyecto
--
-- El plan gratuito pausa el proyecto tras siete días sin actividad. Para poder
-- despertarlo con la clave pública (que no puede leer ninguna tabla, a
-- propósito), esta función devuelve solo la hora del servidor: es una consulta
-- real a la base y no expone ningún dato.
-- ---------------------------------------------------------------------------
create function public.latido() returns timestamptz
language sql stable security definer set search_path = public as $$
  select now()
$$;

revoke all on function public.latido() from public;
grant execute on function public.latido() to anon, authenticated;
