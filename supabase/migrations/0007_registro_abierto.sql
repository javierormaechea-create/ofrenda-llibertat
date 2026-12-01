-- ============================================================================
-- 0007 · Acceso abierto: entra cualquier persona
--
-- Se retira el trigger que exigía figurar en `member_allowlist` para crear
-- cuenta. Desde ahora cualquiera puede registrarse con su correo o con Google.
--
-- No se borra ningún dato: la lista y las funciones de 0003/0006 se conservan
-- como histórico, pero ya no condicionan el alta.
-- ============================================================================

drop trigger if exists enforce_member_allowlist on auth.users;
drop function if exists public.enforce_member_allowlist();

comment on table public.member_allowlist is
  'Histórico de correos de la comisión. Desde 0007 el registro es abierto y esta lista ya no condiciona el alta.';
