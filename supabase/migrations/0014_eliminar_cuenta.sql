-- ---------------------------------------------------------------------------
-- 0014 · Eliminar una cuenta de verdad (derecho de supresión)
--
-- Borra la cuenta de acceso, el perfil, sus inscripciones y sus peticiones, y
-- deja libres sus plazas. El rastro de auditoría se conserva, pero sin el
-- nombre de quien lo hizo: la fila queda con actor nulo. Lo que se anota de la
-- baja es solo cuántas inscripciones había, sin datos personales.
--
-- No puede eliminar su propia cuenta (nadie se echa a sí misma por error) ni
-- dejar la comisión sin ninguna administradora activa.
-- ---------------------------------------------------------------------------
create function public.admin_delete_user(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_role text;
  v_active boolean;
  v_inscriptions int;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if p_user = auth.uid() then
    raise exception 'self_delete' using errcode = 'LL422';
  end if;

  select role, is_active into v_role, v_active
    from public.profile where id = p_user;
  if not found then raise exception 'user_not_found' using errcode = 'LL422'; end if;

  if v_role = 'admin' and v_active
     and (select count(*) from public.profile where role = 'admin' and is_active) <= 1 then
    raise exception 'last_admin' using errcode = 'LL422';
  end if;

  select count(*) into v_inscriptions
    from public.inscription where user_id = p_user;

  -- Al borrar las inscripciones se van sus personas y las plazas quedan libres.
  delete from public.inscription where user_id = p_user;

  -- Sus peticiones se borran; las que resolvió se conservan sin quién las resolvió.
  delete from public.change_request where user_id = p_user;
  update public.change_request set resolved_by = null where resolved_by = p_user;

  -- La auditoría es un registro de la comisión, no del fallero: se queda sin actor.
  update public.audit_log set actor_id = null where actor_id = p_user;

  delete from public.profile where id = p_user;  -- retenciones e historial incluidos
  delete from auth.users where id = p_user;      -- la cuenta de acceso

  perform public.log_audit('profile.delete', 'profile', p_user::text,
    jsonb_build_object('inscripciones', v_inscriptions), null);
end $$;

revoke all on function public.admin_delete_user(uuid) from public, anon;
grant execute on function public.admin_delete_user(uuid) to authenticated;
