-- ---------------------------------------------------------------------------
-- 0016 · Normas de la Ofrenda legibles sin cuenta
--
-- La pantalla de acceso enseña las normas antes de entrar, pero RLS solo deja
-- leer `edition` a las cuentas autenticadas. Esta función devuelve únicamente
-- los dos valores que necesita ese texto (tope de plazas y norma de una sola
-- zona) de la edición abierta, sin ningún dato personal: así el acceso dice lo
-- mismo que el plano aunque la edición cambie de un año a otro.
-- ---------------------------------------------------------------------------
create or replace function public.normas_publicas()
returns table (max_per_user integer, same_zone_rule boolean)
language sql
stable
security definer
set search_path = public
as $$
  select e.max_per_user, e.same_zone_rule
    from public.edition e
   order by (e.status = 'open') desc, e.year desc
   limit 1
$$;

comment on function public.normas_publicas() is
  'Tope de plazas y norma de zona de la edición abierta; legible sin cuenta.';

revoke all on function public.normas_publicas() from public;
grant execute on function public.normas_publicas() to anon, authenticated;
