-- ============================================================================
-- 0001 · Esquema, vista del plano y políticas RLS
-- Ejecutar en el SQL Editor de Supabase o con `supabase db push`.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Perfil 1:1 con auth.users. El rol NUNCA se lee de los metadatos del cliente.
-- ---------------------------------------------------------------------------
create table public.profile (
  id              uuid primary key references auth.users(id) on delete cascade,
  email           text not null,
  full_name       text not null,
  phone           text,
  role            text not null default 'fallero' check (role in ('fallero','admin')),
  is_active       boolean not null default true,
  consent_at      timestamptz not null default now(),
  consent_version text not null default 'v1',
  created_at      timestamptz not null default now()
);
create unique index profile_email_key on public.profile (lower(email));

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profile (id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(nullif(new.raw_user_meta_data->>'full_name', ''),
             split_part(coalesce(new.email, 'fallero'), '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Edición anual
-- ---------------------------------------------------------------------------
create table public.edition (
  id             uuid primary key default gen_random_uuid(),
  year           int not null unique,
  title          text not null,
  status         text not null default 'draft' check (status in ('draft','open','closed')),
  max_per_user   int not null default 5,
  -- Retenciones que una misma cuenta puede crear por hora. Con 10 minutos de
  -- vida, renovar sin parar exige 6/hora: con 5 nadie puede encadenar.
  hold_limit_per_hour int not null default 5 check (hold_limit_per_hour between 1 and 60),
  same_zone_rule boolean not null default true,
  rules_json     jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Zonas y filas
-- ---------------------------------------------------------------------------
create table public.zone (
  id         uuid primary key default gen_random_uuid(),
  edition_id uuid not null references public.edition(id) on delete cascade,
  name       text not null,
  slug       text not null,
  color_bg   text not null,
  color_fg   text not null,
  sort_order int not null,
  unique (edition_id, slug)
);

create table public.seat_row (
  id         uuid primary key default gen_random_uuid(),
  zone_id    uuid not null references public.zone(id) on delete restrict,
  label      text not null,
  seat_count int not null check (seat_count between 0 and 200),
  sort_order int not null,
  gap_after  numeric not null default 3,
  note       text
);

create table public.seat (
  id           uuid primary key default gen_random_uuid(),
  row_id       uuid not null references public.seat_row(id) on delete restrict,
  position     int not null check (position > 0),
  blocked      boolean not null default false,
  block_reason text,
  unique (row_id, position)
);

-- ---------------------------------------------------------------------------
-- Retención temporal de plazas
-- ---------------------------------------------------------------------------
create table public.seat_hold (
  seat_id    uuid primary key references public.seat(id) on delete cascade,
  user_id    uuid not null references public.profile(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index seat_hold_exp on public.seat_hold (expires_at);
create index seat_hold_user on public.seat_hold (user_id);

-- Registro de retenciones concedidas (solo crece desde hold_seats). Sirve para
-- la cuota por hora: los fallos no se apuntan, porque no ocupan ninguna butaca.
create table public.hold_event (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profile(id) on delete cascade,
  seat_count int not null,
  created_at timestamptz not null default now()
);
create index hold_event_user_time on public.hold_event (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Inscripción (una activa por cuenta y edición) e integrantes
-- ---------------------------------------------------------------------------
create sequence public.inscription_seq;

create table public.inscription (
  id              uuid primary key default gen_random_uuid(),
  code            text not null unique,
  user_id         uuid not null references public.profile(id),
  edition_id      uuid not null references public.edition(id),
  zone_id         uuid not null references public.zone(id),
  status          text not null default 'confirmed' check (status in ('confirmed','cancelled')),
  review_flag     boolean not null default false,
  -- El máximo real lo pone `edition.max_per_user` y lo comprueba la función;
  -- aquí solo se exige que haya al menos una persona.
  seat_count      int not null check (seat_count > 0),
  idempotency_key uuid not null,
  created_at      timestamptz not null default now(),
  cancelled_at    timestamptz,
  unique (user_id, idempotency_key)
);
create unique index inscription_one_active
  on public.inscription (user_id, edition_id) where status = 'confirmed';

create table public.participant (
  id             uuid primary key default gen_random_uuid(),
  inscription_id uuid not null references public.inscription(id) on delete cascade,
  seat_id        uuid not null unique references public.seat(id) on delete restrict,
  first_name     text not null,
  last_name1     text not null,
  last_name2     text,
  normalized     text not null,
  is_holder      boolean not null default false,
  created_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Peticiones de cambio del fallero y auditoría
-- ---------------------------------------------------------------------------
create table public.change_request (
  id             uuid primary key default gen_random_uuid(),
  inscription_id uuid not null references public.inscription(id) on delete cascade,
  user_id        uuid not null references public.profile(id),
  message        text not null,
  status         text not null default 'open' check (status in ('open','done','rejected')),
  created_at     timestamptz not null default now(),
  resolved_by    uuid references public.profile(id),
  resolved_at    timestamptz
);

create table public.audit_log (
  id          bigint generated always as identity primary key,
  actor_id    uuid references public.profile(id),
  action      text not null,
  entity      text not null,
  entity_id   text not null,
  before_json jsonb,
  after_json  jsonb,
  ip_hash     text,
  created_at  timestamptz not null default now()
);

create index idx_seat_row_pos on public.seat (row_id, position);
create index idx_insp_edition on public.inscription (edition_id, zone_id);

-- ---------------------------------------------------------------------------
-- Vista del plano: estado derivado, nunca almacenado
-- ---------------------------------------------------------------------------
create view public.seat_map with (security_invoker = true) as
select s.id            as seat_id,
       s.position,
       s.blocked,
       s.block_reason,
       r.id            as row_id,
       r.label         as row_label,
       r.sort_order    as row_order,
       r.gap_after,
       z.id            as zone_id,
       z.name          as zone_name,
       z.slug          as zone_slug,
       z.color_bg,
       z.sort_order    as zone_order,
       e.id            as edition_id,
       e.year,
       p.id            as participant_id,
       p.first_name,
       p.last_name1,
       p.last_name2,
       h.user_id       as hold_user_id,
       h.expires_at    as hold_expires
  from public.seat s
  join public.seat_row r on r.id = s.row_id
  join public.zone z     on z.id = r.zone_id
  join public.edition e  on e.id = z.edition_id
  left join public.participant p on p.seat_id = s.id
  left join public.seat_hold  h on h.seat_id = s.id and h.expires_at > now();

-- ---------------------------------------------------------------------------
-- RLS: sin política = denegado. Ninguna tabla concede escritura directa.
-- ---------------------------------------------------------------------------
alter table public.profile        enable row level security;
alter table public.edition        enable row level security;
alter table public.zone           enable row level security;
alter table public.seat_row       enable row level security;
alter table public.seat           enable row level security;
alter table public.seat_hold      enable row level security;
alter table public.hold_event     enable row level security;
alter table public.inscription    enable row level security;
alter table public.participant    enable row level security;
alter table public.change_request enable row level security;
alter table public.audit_log      enable row level security;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profile
                  where id = auth.uid() and role = 'admin' and is_active);
$$;

create policy profile_read on public.profile for select to authenticated
  using (id = auth.uid() or public.is_admin());
create policy edition_read on public.edition for select to authenticated using (true);
create policy zone_read    on public.zone    for select to authenticated using (true);
create policy row_read     on public.seat_row for select to authenticated using (true);
create policy seat_read    on public.seat    for select to authenticated using (true);
create policy participant_read on public.participant for select to authenticated using (true);
create policy inscription_read on public.inscription for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy hold_read on public.seat_hold for select to authenticated using (true);
create policy request_read on public.change_request for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy audit_read on public.audit_log for select to authenticated
  using (public.is_admin());

-- Permisos base: solo lectura para `authenticated`; `anon` no ve nada.
revoke all on all tables in schema public from anon, authenticated;
grant usage on schema public to authenticated;
grant select on public.profile, public.edition, public.zone, public.seat_row,
                public.seat, public.seat_hold, public.inscription,
                public.participant, public.change_request, public.audit_log
  to authenticated;
grant select on public.seat_map to authenticated;
