-- ============================================================================
-- 0006 · Acceso de los 750: la lista se gestiona desde el panel
-- HISTÓRICO: el acceso es libre desde 0008, que borra estas tablas y funciones.
--
-- Hasta ahora `member_allowlist` solo se podía rellenar a mano en el SQL Editor.
-- Con 750 falleros eso dejaba la puerta cerrada de facto: únicamente entraba
-- quien estuviera escrito uno a uno. Esta migración añade:
--
--   1. Altas masivas desde el panel (pegar la lista del censo).
--   2. Solicitudes de alta: quien no está en la lista pide entrar desde la
--      pantalla de acceso y la comisión lo aprueba con un clic.
--   3. Consulta de la lista con el estado de cada correo (con cuenta o no).
--
-- El trigger `enforce_member_allowlist` (0003) sigue siendo la única puerta:
-- nada de esto abre el registro a correos ajenos.
-- ============================================================================

alter table public.member_allowlist add column if not exists note text;

comment on column public.member_allowlist.note is
  'De dónde salió el alta (censo, solicitud aprobada, alta manual).';

-- ---------------------------------------------------------------------------
-- Solicitudes de alta
-- ---------------------------------------------------------------------------
create table public.access_request (
  id          uuid primary key default gen_random_uuid(),
  email       text not null check (email = lower(btrim(email)) and position('@' in email) > 1),
  full_name   text,
  message     text,
  status      text not null default 'open' check (status in ('open', 'done', 'rejected')),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.profile(id)
);

-- Una sola solicitud abierta por correo: si alguien vuelve a pedir el alta, no
-- se acumulan filas ni se duplica el aviso en el panel.
create unique index access_request_open_email
  on public.access_request (email) where status = 'open';

alter table public.access_request enable row level security;
revoke all on public.access_request from anon, authenticated;
grant select on public.access_request to authenticated;

create policy access_request_read on public.access_request for select to authenticated
  using (public.is_admin());

comment on table public.access_request is
  'Peticiones de alta de falleros que aún no están en member_allowlist. Se atienden desde la pestaña Acceso del panel.';

-- ---------------------------------------------------------------------------
-- ¿Este correo puede registrarse? Ya existe en 0003 (`is_member_email_allowed`).
-- Aquí solo se valida el formato en un único sitio.
-- ---------------------------------------------------------------------------
create function public.is_valid_email(p_email text) returns boolean
language sql immutable as $$
  select coalesce(p_email, '') ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$';
$$;

grant execute on function public.is_valid_email(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Solicitar el alta (lo puede llamar cualquiera: es la puerta de fuera)
-- ---------------------------------------------------------------------------
create function public.request_access(
  p_email text,
  p_name text default null,
  p_message text default null
) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_name  text := nullif(left(btrim(coalesce(p_name, '')), 120), '');
begin
  if not public.is_valid_email(v_email) then
    raise exception 'bad_email' using errcode = 'LL422';
  end if;

  -- Si ya está autorizado no hay nada que pedir: probablemente se equivocó de
  -- pestaña o usó otro correo al registrarse.
  if public.is_member_email_allowed(v_email) then
    return 'already_allowed';
  end if;

  insert into public.access_request (email, full_name, message)
  values (v_email, v_name, nullif(left(btrim(coalesce(p_message, '')), 500), ''))
  on conflict (email) where status = 'open' do nothing;

  if found then
    return 'created';
  end if;
  return 'pending';
end $$;

revoke all on function public.request_access(text, text, text) from public;
grant execute on function public.request_access(text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Panel · lista de autorizados
-- ---------------------------------------------------------------------------
create function public.admin_list_allowlist()
returns table (
  email            text,
  full_name        text,
  active           boolean,
  created_at       timestamptz,
  has_account      boolean,
  last_sign_in_at  timestamptz
)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  return query
    select m.email,
           m.full_name,
           m.active,
           m.created_at,
           u.id is not null,
           -- `to_jsonb` para no depender de la versión del esquema auth: en
           -- local (PGlite) la tabla de pruebas no tiene last_sign_in_at.
           (to_jsonb(u) ->> 'last_sign_in_at')::timestamptz
      from public.member_allowlist m
      left join auth.users u on lower(btrim(u.email)) = m.email
     order by m.active desc, m.email;
end $$;

-- ---------------------------------------------------------------------------
-- Panel · alta masiva
--
--   select public.admin_save_allowlist('[{"email":"ana@x.es","full_name":"Ana"}]'::jsonb);
--   → {"added": 1, "updated": 0, "skipped": 0}
--
-- Los correos inválidos se descartan y se cuentan; el resto entra en una sola
-- transacción, así que pegar 750 líneas no deja la lista a medias.
-- ---------------------------------------------------------------------------
create function public.admin_save_allowlist(p_entries jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_row     jsonb;
  v_email   text;
  v_name    text;
  v_had     boolean;
  v_added   int := 0;
  v_updated int := 0;
  v_skipped int := 0;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    raise exception 'bad_entries' using errcode = 'LL422';
  end if;
  if jsonb_array_length(p_entries) > 1000 then
    raise exception 'too_many_entries' using errcode = 'LL422';
  end if;

  for v_row in select value from jsonb_array_elements(p_entries) loop
    v_email := lower(btrim(coalesce(v_row ->> 'email', '')));
    v_name  := nullif(left(btrim(coalesce(v_row ->> 'full_name', '')), 120), '');

    if not public.is_valid_email(v_email) then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    select exists (select 1 from public.member_allowlist where email = v_email) into v_had;

    insert into public.member_allowlist as m (email, full_name, note)
    values (v_email, v_name, 'Alta desde el panel')
    on conflict (email) do update
       set active = true,
           -- No se pisa un nombre ya guardado con uno vacío.
           full_name = coalesce(excluded.full_name, m.full_name);

    if v_had then
      v_updated := v_updated + 1;
    else
      v_added := v_added + 1;
    end if;
  end loop;

  insert into public.audit_log (actor_id, action, entity, entity_id, after_json)
  values (auth.uid(), 'allowlist.import', 'member_allowlist', 'bulk',
          jsonb_build_object('added', v_added, 'updated', v_updated, 'skipped', v_skipped));

  return jsonb_build_object('added', v_added, 'updated', v_updated, 'skipped', v_skipped);
end $$;

create function public.admin_set_allowlist_active(p_email text, p_active boolean)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  update public.member_allowlist
     set active = p_active
   where email = lower(btrim(coalesce(p_email, '')));
  if not found then
    raise exception 'allowlist_not_found' using errcode = 'LL404';
  end if;
end $$;

create function public.admin_delete_allowlist(p_email text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  delete from public.member_allowlist where email = lower(btrim(coalesce(p_email, '')));
  if not found then
    raise exception 'allowlist_not_found' using errcode = 'LL404';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Panel · solicitudes de alta
-- ---------------------------------------------------------------------------
create function public.admin_list_access_requests()
returns table (
  id           uuid,
  email        text,
  full_name    text,
  message      text,
  status       text,
  created_at   timestamptz,
  resolved_at  timestamptz,
  has_account  boolean
)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  return query
    select r.id, r.email, r.full_name, r.message, r.status, r.created_at, r.resolved_at,
           exists (select 1 from auth.users u where lower(btrim(u.email)) = r.email)
      from public.access_request r
     order by (r.status = 'open') desc, r.created_at desc;
end $$;

create function public.admin_resolve_access_request(p_id uuid, p_status text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_email  text;
  v_name   text;
  v_status text;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = 'LL403'; end if;
  if p_status not in ('done', 'rejected') then
    raise exception 'bad_status' using errcode = 'LL422';
  end if;

  select r.email, r.full_name, r.status
    into v_email, v_name, v_status
    from public.access_request r
   where r.id = p_id
     for update;

  if not found then raise exception 'request_not_found' using errcode = 'LL404'; end if;
  if v_status <> 'open' then raise exception 'request_closed' using errcode = 'LL409'; end if;

  if p_status = 'done' then
    insert into public.member_allowlist as m (email, full_name, note)
    values (v_email, v_name, 'Solicitud aprobada en el panel')
    on conflict (email) do update
       set active = true,
           full_name = coalesce(m.full_name, excluded.full_name);
  end if;

  update public.access_request
     set status = p_status,
         resolved_at = now(),
         resolved_by = auth.uid()
   where id = p_id;

  insert into public.audit_log (actor_id, action, entity, entity_id, after_json)
  values (auth.uid(),
          case when p_status = 'done' then 'access.approve' else 'access.reject' end,
          'access_request', p_id::text, jsonb_build_object('email', v_email));
end $$;

revoke all on function public.admin_list_allowlist() from public, anon;
revoke all on function public.admin_save_allowlist(jsonb) from public, anon;
revoke all on function public.admin_set_allowlist_active(text, boolean) from public, anon;
revoke all on function public.admin_delete_allowlist(text) from public, anon;
revoke all on function public.admin_list_access_requests() from public, anon;
revoke all on function public.admin_resolve_access_request(uuid, text) from public, anon;

grant execute on function public.admin_list_allowlist() to authenticated;
grant execute on function public.admin_save_allowlist(jsonb) to authenticated;
grant execute on function public.admin_set_allowlist_active(text, boolean) to authenticated;
grant execute on function public.admin_delete_allowlist(text) to authenticated;
grant execute on function public.admin_list_access_requests() to authenticated;
grant execute on function public.admin_resolve_access_request(uuid, text) to authenticated;
