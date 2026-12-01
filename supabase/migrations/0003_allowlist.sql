-- ============================================================================
-- 0003 · Lista de falleros autorizados (registro cerrado)
-- HISTÓRICO: el acceso es libre desde 0008, que borra esta lista y su trigger.
--
-- El alta de cuentas deja de ser abierta: solo puede registrarse quien figure
-- en `member_allowlist`. La comprobación vive en un trigger BEFORE INSERT sobre
-- auth.users, así que no depende del cliente ni de la política de la app: una
-- llamada directa a /auth/v1/signup con un correo ajeno también falla.
--
-- Para dar de alta a la comisión, en el SQL Editor:
--   insert into public.member_allowlist (email, full_name) values
--     ('persona@correo.com', 'Nombre Apellidos')
--   on conflict (email) do update set active = true;
--
-- Alta masiva desde una lista pegada:
--   insert into public.member_allowlist (email)
--   select lower(btrim(e)) from unnest(array['a@x.com','b@y.com']) as e
--   on conflict (email) do nothing;
-- ============================================================================

create table public.member_allowlist (
  email      text primary key check (email = lower(btrim(email)) and position('@' in email) > 1),
  full_name  text,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.member_allowlist enable row level security;

-- La lista es interna: solo la administración la lee, y nadie la escribe
-- directamente (se gestiona desde el SQL Editor o, más adelante, desde el panel).
revoke all on public.member_allowlist from anon, authenticated;
grant select on public.member_allowlist to authenticated;

create policy allowlist_read on public.member_allowlist for select to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------------------
-- ¿Este correo puede registrarse? Normaliza mayúsculas y espacios, así que
-- "  Ana@Falla.TEST " encuentra a "ana@falla.test".
-- ---------------------------------------------------------------------------
create function public.is_member_email_allowed(p_email text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
      from public.member_allowlist m
     where m.active
       and m.email = lower(btrim(coalesce(p_email, '')))
  );
$$;

grant execute on function public.is_member_email_allowed(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Puerta de entrada. Un correo que no está en la lista no llega a crear
-- usuario: auth.users no recibe la fila y el perfil tampoco se crea.
-- ---------------------------------------------------------------------------
create function public.enforce_member_allowlist() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member_email_allowed(new.email) then
    raise exception 'email_not_allowed'
      using errcode = 'LL403',
            hint = 'Pide a la comisión que dé de alta tu correo antes de registrarte.';
  end if;
  return new;
end $$;

create trigger enforce_member_allowlist
  before insert on auth.users
  for each row execute function public.enforce_member_allowlist();

comment on table public.member_allowlist is
  'Correos con derecho a crear cuenta. Se gestiona desde el SQL Editor; el alta las comprueba con el trigger enforce_member_allowlist.';
