-- ============================================================================
-- 0008 · Sin lista: el acceso es libre
--
-- 0007 quitó el trigger, pero quedaban la lista, las solicitudes de alta y sus
-- funciones. Aquí se eliminan del todo: no hay ninguna noción de "autorizado".
-- Cualquier persona crea su cuenta con correo y contraseña o con Google.
-- ============================================================================

drop function if exists public.admin_resolve_access_request(uuid, text);
drop function if exists public.admin_list_access_requests();
drop function if exists public.request_access(text, text, text);
drop function if exists public.admin_save_allowlist(jsonb);
drop function if exists public.admin_set_allowlist_active(text, boolean);
drop function if exists public.admin_delete_allowlist(text);
drop function if exists public.admin_list_allowlist();
drop function if exists public.is_member_email_allowed(text);

drop table if exists public.access_request;
drop table if exists public.member_allowlist;
