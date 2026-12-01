/**
 * Pruebas del núcleo contra Postgres real (PGlite: el mismo motor, compilado a WASM).
 * Se aplican las migraciones y el seed tal cual, y se ejercitan las funciones
 * transaccionales: retención, confirmación, conflictos, reglas, idempotencia,
 * RLS y operaciones de administración.
 *
 * En un equipo con Docker, `supabase start` añade PostgREST, Auth y Realtime;
 * estas pruebas cubren la parte que no puede fallar: el SQL.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const C = '33333333-3333-4333-8333-333333333333'

let db: PGlite
let edition: string
let rowId: string
let seats: string[] = []
let womenSeats: string[]
let menSeats: string[]
let inscriptionA: string

async function as(uid: string | null) {
  await db.exec(`select set_config('request.jwt.claim.sub', '${uid ?? ''}', false)`)
}

/** Ejecuta y exige un error que contenga el código dado. */
async function expectCode(fn: () => Promise<unknown>, code: string) {
  let caught: unknown = null
  try {
    await fn()
  } catch (error) {
    caught = error
  }
  expect(caught, `se esperaba el error ${code}`).toBeTruthy()
  const err = caught as { code?: string; message?: string }
  expect(`${err.code ?? ''} ${err.message ?? ''}`).toContain(code)
}

const people = (ids: string[], holder = 'Ana') =>
  JSON.stringify(
    ids.map((seatId, index) => ({
      seat_id: seatId,
      first_name: index === 0 ? holder : 'Luis',
      last_name1: 'Ferrer',
      last_name2: index === 0 ? 'Gomis' : null,
      is_holder: index === 0,
    })),
  )

const hold = (ids: string[]) =>
  db.query('select * from public.hold_seats($1::uuid[], $2::uuid)', [ids, edition])

const confirm = (ids: string[], key: string, payload = people(ids)) =>
  db.query<{ inscription_id: string; code: string }>(
    'select * from public.confirm_inscription($1::uuid[], $2::jsonb, $3::uuid, $4::uuid)',
    [ids, payload, edition, key],
  )

const seatsOf = (slug: string) =>
  db.query<{ id: string }>(
    `select s.id from public.seat s
       join public.seat_row r on r.id = s.row_id
       join public.zone z on z.id = r.zone_id
      where z.slug = $1
      order by r.sort_order, s.position`,
    [slug],
  )

beforeAll(async () => {
  db = new PGlite()

  // Shim mínimo de lo que Supabase ya trae: esquema auth, auth.uid() y roles.
  await db.exec(`
    create schema if not exists auth;
    create table auth.users (
      id uuid primary key,
      email text,
      raw_user_meta_data jsonb default '{}'::jsonb
    );
    create function auth.uid() returns uuid language sql stable as
      $fn$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $fn$;
    do $do$
    begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then
        create role anon nologin;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then
        create role authenticated nologin;
      end if;
    end $do$;
  `)

  await db.exec(read('supabase/migrations/0001_schema.sql'))
  await db.exec(read('supabase/migrations/0002_functions.sql'))
  await db.exec(read('supabase/migrations/0003_allowlist.sql'))
  await db.exec(read('supabase/seed.sql'))
  // Las migraciones del reparto real deben poder aplicarse sobre un plano ya creado.
  await db.exec(read('supabase/migrations/0004_layout_750.sql'))
  await db.exec(read('supabase/migrations/0005_filas_jcf.sql'))
  await db.exec(read('supabase/migrations/0006_acceso.sql'))

  // El registro está cerrado: sin estos correos, ni siquiera las pruebas podrían
  // crear cuentas. `baja@falla.test` existe pero desactivado.
  await db.exec(`
    insert into public.member_allowlist (email, full_name) values
      ('ana@falla.test',   'Ana Ferrer'),
      ('bruno@falla.test', 'Bruno Sanz'),
      ('carla@falla.test', 'Carla Mir'),
      ('dana@falla.test',  'Dana Puig'),
      ('baja@falla.test',  'Baja Voluntaria');
    update public.member_allowlist set active = false where email = 'baja@falla.test';
  `)

  await db.exec(`
    insert into auth.users (id, email, raw_user_meta_data) values
      ('${A}', 'ana@falla.test', '{"full_name":"Ana Ferrer"}'::jsonb),
      ('${B}', 'bruno@falla.test', '{"full_name":"Bruno Sanz"}'::jsonb),
      ('${C}', 'carla@falla.test', '{"full_name":"Carla Mir"}'::jsonb);
  `)

  const ed = await db.query<{ id: string }>('select id from public.edition where year = 2027')
  edition = ed.rows[0].id

  // La cuota anti-acaparamiento se prueba en su propio bloque, con el límite
  // bajado a propósito para no depender de cuántas retenciones haga cada test.
  await db.query('update public.edition set hold_limit_per_hour = 50')

  const row = await db.query<{ id: string }>(`
    select r.id from public.seat_row r
      join public.zone z on z.id = r.zone_id
     where z.slug = 'infantil'
     order by r.sort_order limit 1`)
  rowId = row.rows[0].id
  seats = (await db.query<{ id: string }>(
    'select id from public.seat where row_id = $1 order by position',
    [rowId],
  )).rows.map((r) => r.id)

  womenSeats = (await seatsOf('mujeres')).rows.map((r) => r.id)
  menSeats = (await seatsOf('hombres')).rows.map((r) => r.id)

  const profiles = await db.query<{ n: number }>('select count(*)::int as n from public.profile')
  expect(profiles.rows[0].n).toBe(3)
})

// Ninguna prueba puede dejar la sesión suplantando a otro rol o usuario.
afterEach(async () => {
  await db.exec('reset role')
  await as(null)
})

describe('reserva y confirmación', () => {
  it('retiene y confirma una familia de 2 y genera resguardo', async () => {
    await as(A)
    const held = await hold(seats.slice(0, 2))
    expect(held.rows).toHaveLength(2)

    const res = await confirm(seats.slice(0, 2), crypto.randomUUID())
    expect(res.rows[0].code).toMatch(/^LLI-2027-\d{4}$/)
    inscriptionA = res.rows[0].inscription_id

    const stored = await db.query<{ n: number }>(
      'select count(*)::int as n from public.participant where inscription_id = $1',
      [inscriptionA],
    )
    expect(stored.rows[0].n).toBe(2)
  })

  it('no permite una segunda inscripción activa de la misma cuenta', async () => {
    await as(A)
    await hold(seats.slice(2, 4))
    await expectCode(() => confirm(seats.slice(2, 4), crypto.randomUUID()), 'LL409')
    await db.query('select public.release_my_holds()')
  })

  it('es idempotente: la misma clave no duplica la inscripción', async () => {
    await as(B)
    await hold(seats.slice(2, 4))
    const key = crypto.randomUUID()
    const first = await confirm(seats.slice(2, 4), key, people(seats.slice(2, 4), 'Bruno'))
    const second = await confirm(seats.slice(2, 4), key, people(seats.slice(2, 4), 'Bruno'))
    expect(second.rows[0].inscription_id).toBe(first.rows[0].inscription_id)

    const count = await db.query<{ n: number }>('select count(*)::int as n from public.inscription')
    expect(count.rows[0].n).toBe(2)
  })

  it('no permite retener una plaza ya ocupada', async () => {
    await as(C)
    await expectCode(() => hold([seats[0]]), 'LL409')
  })
})

describe('reglas de negocio', () => {
  it('rechaza más de 5 integrantes', async () => {
    await as(C)
    await expectCode(() => hold(womenSeats.slice(0, 6)), 'LL422')
  })

  it('rechaza mezclar zonas cuando la regla está activa', async () => {
    await as(C)
    await hold([womenSeats[0], menSeats[0]])
    await expectCode(() => confirm([womenSeats[0], menSeats[0]], crypto.randomUUID()), 'LL422')
  })

  it('exige nombre y primer apellido de cada integrante', async () => {
    await as(C)
    await hold([womenSeats[1]])
    const bad = JSON.stringify([{ seat_id: womenSeats[1], first_name: '   ', last_name1: 'Mir' }])
    await expectCode(() => confirm([womenSeats[1]], crypto.randomUUID(), bad), 'LL422')
  })

  it('sin retención vigente no se confirma', async () => {
    await as(C)
    await expectCode(() => confirm([womenSeats[2]], crypto.randomUUID()), 'LL410')
  })
})

describe('aislamiento (RLS)', () => {
  it('un anónimo no puede leer los nombres', async () => {
    await db.exec('set role anon')
    await expectCode(() => db.query('select * from public.participant'), '42501')
    await db.exec('reset role')
  })

  it('un fallero solo ve su propia inscripción', async () => {
    await db.exec('set role authenticated')

    await as(C)
    const none = await db.query<{ n: number }>('select count(*)::int as n from public.inscription')
    expect(none.rows[0].n).toBe(0)

    await as(B)
    const mine = await db.query<{ n: number }>('select count(*)::int as n from public.inscription')
    expect(mine.rows[0].n).toBe(1)

    await db.exec('reset role')
    await as(null)
  })
})

describe('registro cerrado a la lista de falleros', () => {
  it('deja crear cuenta a un correo autorizado y le hace el perfil', async () => {
    await db.exec(`
      insert into auth.users (id, email) values
        ('44444444-4444-4444-8444-444444444444', 'dana@falla.test');
    `)
    const p = await db.query<{ role: string }>(
      "select role from public.profile where email = 'dana@falla.test'",
    )
    expect(p.rows[0]?.role).toBe('fallero')
  })

  it('rechaza un correo que no está en la lista y no deja perfil', async () => {
    await expectCode(
      () =>
        db.exec(`
          insert into auth.users (id, email) values
            ('55555555-5555-4555-8555-555555555555', 'intruso@example.com');
        `),
      'LL403',
    )
    const p = await db.query<{ n: number }>(
      "select count(*)::int as n from public.profile where email = 'intruso@example.com'",
    )
    expect(p.rows[0].n).toBe(0)
  })

  it('también rechaza a quien fue dado de baja de la lista', async () => {
    await expectCode(
      () =>
        db.exec(`
          insert into auth.users (id, email) values
            ('66666666-6666-4666-8666-666666666666', 'baja@falla.test');
        `),
      'LL403',
    )
  })

  it('normaliza mayúsculas y espacios al comprobar', async () => {
    const ok = await db.query<{ ok: boolean }>(
      "select public.is_member_email_allowed('  Ana@Falla.TEST ') as ok",
    )
    expect(ok.rows[0].ok).toBe(true)
    const no = await db.query<{ ok: boolean }>(
      "select public.is_member_email_allowed('otro@example.com') as ok",
    )
    expect(no.rows[0].ok).toBe(false)
  })

  it('un anónimo no puede leer la lista', async () => {
    await db.exec('set role anon')
    await expectCode(() => db.query('select * from public.member_allowlist'), '42501')
    await db.exec('reset role')
  })

  it('un fallero tampoco: la lista solo la ve la administración', async () => {
    await db.exec('set role authenticated')
    await as(C)
    const mine = await db.query<{ n: number }>(
      'select count(*)::int as n from public.member_allowlist',
    )
    expect(mine.rows[0].n).toBe(0)
    await db.exec('reset role')
    await as(null)
  })
})

describe('cuota de retenciones por hora', () => {
  it('el límite por defecto es 5, configurable por edición', async () => {
    const def = await db.query<{ column_default: string }>(
      `select column_default from information_schema.columns
        where table_schema = 'public' and table_name = 'edition'
          and column_name = 'hold_limit_per_hour'`,
    )
    expect(def.rows[0].column_default).toContain('5')
  })

  it('rechaza la retención que supera el límite y respeta la anterior', async () => {
    await db.query('update public.edition set hold_limit_per_hour = 3')
    await as(C)
    await db.query('delete from public.hold_event where user_id = $1', [C])
    await db.query('select public.release_my_holds()')

    const free = (await seatsOf('hombres')).rows.map((r) => r.id)
    await hold([free[0]])
    await hold([free[1]])
    await hold([free[2]])
    await expectCode(() => hold([free[3]]), 'LL429')

    // El intento rechazado no rompe nada: sigue retenida la última válida.
    const held = await db.query<{ seat_id: string }>(
      'select seat_id from public.seat_hold where user_id = $1',
      [C],
    )
    expect(held.rows).toHaveLength(1)
    expect(held.rows[0].seat_id).toBe(free[2])

    await db.query('update public.edition set hold_limit_per_hour = 50')
    await db.query('select public.release_my_holds()')
  })

  it('las retenciones de hace más de una hora ya no cuentan', async () => {
    await db.query('update public.edition set hold_limit_per_hour = 1')
    await as(C)
    await db.query('delete from public.hold_event where user_id = $1', [C])
    await db.query('select public.release_my_holds()')
    await db.query(
      `insert into public.hold_event (user_id, seat_count, created_at)
       values ($1, 1, now() - interval '90 minutes')`,
      [C],
    )

    const free = (await seatsOf('hombres')).rows.map((r) => r.id)
    const got = await hold([free[0]])
    expect(got.rows).toHaveLength(1)

    await db.query('update public.edition set hold_limit_per_hour = 50')
    await db.query('select public.release_my_holds()')
  })

  it('la cuota es por cuenta: agotarla no bloquea a otra persona', async () => {
    await db.query('update public.edition set hold_limit_per_hour = 1')
    const free = (await seatsOf('hombres')).rows.map((r) => r.id)

    await as(C)
    await db.query('delete from public.hold_event where user_id = $1', [C])
    await hold([free[0]])
    await expectCode(() => hold([free[1]]), 'LL429')

    await as(B)
    await db.query('delete from public.hold_event where user_id = $1', [B])
    await db.query('select public.release_my_holds()')
    const ok = await hold([free[2]])
    expect(ok.rows).toHaveLength(1)

    await db.query('update public.edition set hold_limit_per_hour = 50')
    await db.query('select public.release_my_holds()')
  })
})

describe('administración', () => {
  it('un fallero no puede tocar el plano', async () => {
    await as(A)
    await expectCode(
      () => db.query('select public.admin_set_row_seats($1::uuid, $2::int)', [rowId, 5]),
      'LL403',
    )
  })

  it('no admite filas fuera de la norma de la ofrenda: de 3 a 5 plazas', async () => {
    await db.exec(`update public.profile set role = 'admin' where id = '${A}'`)
    await as(A)
    for (const size of [1, 2, 6, 10]) {
      await expectCode(
        () => db.query('select public.admin_set_row_seats($1::uuid, $2::int)', [rowId, size]),
        'LL422',
      )
    }
    const n = await db.query<{ n: number }>(
      'select count(*)::int as n from public.seat where row_id = $1',
      [rowId],
    )
    expect(n.rows[0].n).toBe(5)
  })

  it('no reduce una fila si la plaza a quitar está ocupada', async () => {
    // Una cuenta nueva ocupa la última butaca; la prueba es del guardia de tamaño.
    const G = '88888888-8888-4888-8888-888888888888'
    await db.exec(`
      insert into public.member_allowlist (email) values ('guarda@falla.test');
      insert into auth.users (id, email) values ('${G}', 'guarda@falla.test');
    `)
    const last = await db.query<{ id: string }>(
      `select r.id from public.seat_row r
         join public.zone z on z.id = r.zone_id
        where z.slug = 'infantil'
        order by r.sort_order desc limit 1`,
    )
    const lastRow = last.rows[0].id
    const lastSeats = (
      await db.query<{ id: string }>(
        'select id from public.seat where row_id = $1 order by position',
        [lastRow],
      )
    ).rows.map((r) => r.id)

    await as(G)
    await hold([lastSeats[4]])
    await confirm([lastSeats[4]], crypto.randomUUID())

    await as(A)
    await expectCode(
      () => db.query('select public.admin_set_row_seats($1::uuid, $2::int)', [lastRow, 4]),
      'LL422',
    )
    const left = await db.query<{ n: number }>(
      'select count(*)::int as n from public.participant where seat_id = $1',
      [lastSeats[4]],
    )
    expect(left.rows[0].n).toBe(1)

    // Deja el plano como estaba para las pruebas siguientes.
    await db.query('delete from public.participant where seat_id = $1', [lastSeats[4]])
  })

  it('deja una fila de 4 solo al final y como mucho una', async () => {
    await as(A)
    const last = await db.query<{ id: string }>(
      `select r.id from public.seat_row r
         join public.zone z on z.id = r.zone_id
        where z.slug = 'infantil'
        order by r.sort_order desc limit 1`,
    )
    const lastRow = last.rows[0].id

    await expectCode(
      () => db.query('select public.admin_set_row_seats($1::uuid, $2::int)', [rowId, 4]),
      'LL422',
    )
    await db.query('select public.admin_set_row_seats($1::uuid, $2::int)', [lastRow, 4])

    const zone = await db.query<{ id: string }>(
      `select z.id from public.zone z where z.slug = 'infantil'`,
    )
    await expectCode(
      () =>
        db.query('select public.admin_add_row($1::uuid, $2::text, $3::int)', [
          zone.rows[0].id,
          'Fila extra',
          4,
        ]),
      'LL422',
    )

    await db.query('select public.admin_set_row_seats($1::uuid, $2::int)', [lastRow, 5])
    const n = await db.query<{ n: number }>(
      'select count(*)::int as n from public.seat where row_id = $1',
      [lastRow],
    )
    expect(n.rows[0].n).toBe(5)
  })

  it('bloquea plazas libres y no ocupadas', async () => {
    await as(A)
    await expectCode(
      () =>
        db.query('select public.admin_block_seat($1::uuid, true, $2::text)', [
          seats[2],
          'Reservada',
        ]),
      'LL422',
    )
    await db.query('select public.admin_block_seat($1::uuid, true, $2::text)', [
      seats[4],
      'Fallera Mayor',
    ])
    const seat = await db.query<{ blocked: boolean }>(
      'select blocked from public.seat where id = $1',
      [seats[4]],
    )
    expect(seat.rows[0].blocked).toBe(true)
  })

  it('anular una inscripción libera las plazas y deja auditoría', async () => {
    await as(A)
    await db.query('select public.admin_cancel_inscription($1::uuid)', [inscriptionA])

    const left = await db.query<{ n: number }>(
      'select count(*)::int as n from public.participant where inscription_id = $1',
      [inscriptionA],
    )
    expect(left.rows[0].n).toBe(0)

    await as(C)
    const held = await hold([seats[0]])
    expect(held.rows).toHaveLength(1)

    const audit = await db.query<{ n: number }>(
      "select count(*)::int as n from public.audit_log where action = 'inscription.cancel'",
    )
    expect(audit.rows[0].n).toBe(1)
  })
})

describe('reubicar, corregir nombres y gestionar cuentas', () => {
  const peopleIds: string[] = []
  let menFree: string[] = []
  let carlaInscription = ''

  it('prepara una inscripción de Carla para mover y editar', async () => {
    await as(C)
    await db.query('select public.release_my_holds()')
    await db.query('delete from public.hold_event where user_id = $1', [C])

    menFree = (await seatsOf('hombres')).rows.map((r) => r.id)
    await hold([menFree[10], menFree[11]])
    const res = await confirm(
      [menFree[10], menFree[11]],
      crypto.randomUUID(),
      people([menFree[10], menFree[11]], 'Carla'),
    )
    carlaInscription = res.rows[0].inscription_id

    const rows = await db.query<{ id: string }>(
      'select id from public.participant where inscription_id = $1 order by seat_id',
      [carlaInscription],
    )
    peopleIds.push(...rows.rows.map((r) => r.id))
    expect(peopleIds).toHaveLength(2)
  })

  it('mueve a una persona a una butaca libre de la misma zona y lo audita', async () => {
    await as(A)
    await db.query('select public.admin_move_participant($1::uuid, $2::uuid)', [
      peopleIds[0],
      menFree[14],
    ])
    const moved = await db.query<{ seat_id: string }>(
      'select seat_id from public.participant where id = $1',
      [peopleIds[0]],
    )
    expect(moved.rows[0].seat_id).toBe(menFree[14])

    const audit = await db.query<{ n: number }>(
      "select count(*)::int as n from public.audit_log where action = 'participant.move'",
    )
    expect(audit.rows[0].n).toBe(1)
  })

  it('no mueve a una plaza ocupada ni a otra zona', async () => {
    await as(A)
    await expectCode(
      () =>
        db.query('select public.admin_move_participant($1::uuid, $2::uuid)', [
          peopleIds[1],
          menFree[14],
        ]),
      'LL409',
    )
    const women = (await seatsOf('mujeres')).rows.map((r) => r.id)
    await expectCode(
      () =>
        db.query('select public.admin_move_participant($1::uuid, $2::uuid)', [
          peopleIds[1],
          women[0],
        ]),
      'LL422',
    )
  })

  it('corrige el nombre y recalcula el índice de búsqueda', async () => {
    await as(A)
    await db.query('select public.admin_update_participant($1::uuid, $2::text, $3::text, $4::text)', [
      peopleIds[1],
      '  Carla ',
      'Mir',
      'Sanz',
    ])
    const row = await db.query<{ first_name: string; last_name2: string; normalized: string }>(
      'select first_name, last_name2, normalized from public.participant where id = $1',
      [peopleIds[1]],
    )
    expect(row.rows[0].first_name).toBe('Carla')
    expect(row.rows[0].last_name2).toBe('Sanz')
    expect(row.rows[0].normalized).toContain('carla mir sanz')
  })

  it('rechaza un nombre vacío y no deja editar a un fallero', async () => {
    await as(A)
    await expectCode(
      () =>
        db.query('select public.admin_update_participant($1::uuid, $2::text, $3::text, $4::text)', [
          peopleIds[1],
          '   ',
          'Mir',
          null,
        ]),
      'LL422',
    )
    await as(C)
    await expectCode(
      () =>
        db.query('select public.admin_update_participant($1::uuid, $2::text, $3::text, $4::text)', [
          peopleIds[1],
          'Otra',
          'Mir',
          null,
        ]),
      'LL403',
    )
  })

  it('lista las cuentas solo para la administración', async () => {
    await as(A)
    const rows = await db.query<{ n: number }>(
      'select count(*)::int as n from public.admin_list_users()',
    )
    expect(rows.rows[0].n).toBeGreaterThanOrEqual(3)

    await as(C)
    await expectCode(() => db.query('select * from public.admin_list_users()'), 'LL403')
    await expectCode(() => db.query('select * from public.admin_list_change_requests()'), 'LL403')
  })

  it('desactivar una cuenta le impide reservar y nadie puede desactivarse a sí mismo', async () => {
    await as(A)
    await db.query('select public.admin_set_user_active($1::uuid, false)', [C])

    await as(C)
    await expectCode(() => hold([menFree[1]]), 'LL403')

    await as(A)
    await db.query('select public.admin_set_user_active($1::uuid, true)', [C])
    await expectCode(
      () => db.query('select public.admin_set_user_active($1::uuid, false)', [A]),
      'LL422',
    )
  })

  it('la bandeja lista las solicitudes y solo se resuelven una vez', async () => {
    await as(C)
    await db.query('select public.create_change_request($1::uuid, $2::text)', [
      carlaInscription,
      'Queremos cambiar a la niña de fila para estar juntos',
    ])

    await as(A)
    const list = await db.query<{ id: string; status: string; inscription_code: string }>(
      'select id, status, inscription_code from public.admin_list_change_requests()',
    )
    expect(list.rows[0].status).toBe('open')
    expect(list.rows[0].inscription_code).toMatch(/^LLI-/)

    const requestId = list.rows[0].id
    await db.query('select public.admin_resolve_change_request($1::uuid, $2::text)', [
      requestId,
      'done',
    ])
    const resolved = await db.query<{ status: string; resolved_by: string | null }>(
      'select status, resolved_by from public.change_request where id = $1',
      [requestId],
    )
    expect(resolved.rows[0].status).toBe('done')
    expect(resolved.rows[0].resolved_by).toBe(A)

    await expectCode(
      () =>
        db.query('select public.admin_resolve_change_request($1::uuid, $2::text)', [
          requestId,
          'rejected',
        ]),
      'LL422',
    )
    const audit = await db.query<{ n: number }>(
      "select count(*)::int as n from public.audit_log where action = 'request.resolve'",
    )
    expect(audit.rows[0].n).toBe(1)
  })
})

describe('las plazas pertenecen a su edición', () => {
  const E = '77777777-7777-4777-8777-777777777777'
  let otherSeat = ''

  it('prepara otra edición con su propia butaca y una cuenta nueva', async () => {
    const ed = await db.query<{ id: string }>(
      `insert into public.edition (year, title, status)
       values (2029, 'Ensayo 2029', 'open') returning id`,
    )
    const zone = await db.query<{ id: string }>(
      `insert into public.zone (edition_id, name, slug, color_bg, color_fg, sort_order)
       values ($1, 'Ensayo', 'ensayo', '#ffffff', '#000000', 1) returning id`,
      [ed.rows[0].id],
    )
    const row = await db.query<{ id: string }>(
      `insert into public.seat_row (zone_id, label, seat_count, sort_order)
       values ($1, 'Fila 1', 3, 1) returning id`,
      [zone.rows[0].id],
    )
    const seats = await db.query<{ id: string }>(
      `insert into public.seat (row_id, position)
       values ($1, 1), ($1, 2), ($1, 3) returning id`,
      [row.rows[0].id],
    )
    otherSeat = seats.rows[0].id

    await db.exec(`
      insert into public.member_allowlist (email) values ('eva@falla.test');
      insert into auth.users (id, email) values ('${E}', 'eva@falla.test');
    `)
  })

  it('no retiene butacas de otra edición', async () => {
    await as(E)
    await expectCode(() => hold([otherSeat]), 'LL422')
  })

  it('no confirma una inscripción con butacas de otra edición', async () => {
    await as(E)
    await db.query('select public.release_my_holds()')
    await db.query(
      `insert into public.seat_hold (seat_id, user_id, expires_at)
       values ($1, $2, now() + interval '10 minutes')`,
      [otherSeat, E],
    )
    await expectCode(() => confirm([otherSeat], crypto.randomUUID()), 'LL422')
    await db.query('delete from public.seat_hold where user_id = $1', [E])
  })

  it('admite 6 integrantes si la edición sube el máximo', async () => {
    await db.query('update public.edition set max_per_user = 6 where id = $1', [edition])
    const free = (await seatsOf('familias')).rows.map((r) => r.id).slice(0, 6)

    await as(E)
    await db.query('delete from public.hold_event where user_id = $1', [E])
    await db.query('select public.release_my_holds()')
    await hold(free)
    const res = await confirm(free, crypto.randomUUID(), people(free, 'Eva'))
    expect(res.rows[0].code).toMatch(/^LLI-2027-/)

    await db.query('update public.edition set max_per_user = 5 where id = $1', [edition])
  })
})

describe('privacidad: descargar los datos propios y purgar al año', () => {
  it('my_data devuelve solo lo propio, con la inscripción y sus personas', async () => {
    await as(C)
    const res = await db.query<{ d: Record<string, unknown> }>('select public.my_data() as d')
    const text = JSON.stringify(res.rows[0].d)
    expect(text).toContain('carla@falla.test')
    expect(text).not.toContain('ana@falla.test')
    expect(text).toContain('LLI-')
    expect(text).toContain('change_requests')
    expect(text).toContain('consent_version')
  })

  it('sin sesión no hay datos que descargar', async () => {
    await as(null)
    await expectCode(() => db.query('select public.my_data()'), 'LL403')
  })

  it('la comprobación de la purga cuenta sin borrar nada', async () => {
    await as(A)
    const dry = await db.query<{ year: number; people: number }>(
      "select * from public.admin_purge_expired_editions(false, '2030-01-01')",
    )
    expect(dry.rows).toHaveLength(1)
    expect(dry.rows[0].year).toBe(2027)
    expect(dry.rows[0].people).toBeGreaterThan(0)

    const left = await db.query<{ n: number }>('select count(*)::int as n from public.participant')
    expect(left.rows[0].n).toBeGreaterThan(0)
  })

  it('con la fecha de hoy no hay nada caducado', async () => {
    await as(A)
    const now = await db.query('select * from public.admin_purge_expired_editions(false)')
    expect(now.rows).toHaveLength(0)
  })

  it('un fallero no puede purgar', async () => {
    await as(C)
    await expectCode(
      () =>
        db.query(
          "select * from public.admin_purge_expired_editions(true, '2030-01-01')",
        ),
      'LL403',
    )
  })

  it('purgar borra nombres y solicitudes, deja auditoría y es idempotente', async () => {
    await as(A)
    const applied = await db.query<{ people: number }>(
      "select * from public.admin_purge_expired_editions(true, '2030-01-01')",
    )
    expect(applied.rows[0].people).toBeGreaterThan(0)

    const people = await db.query<{ n: number }>('select count(*)::int as n from public.participant')
    expect(people.rows[0].n).toBe(0)
    const requests = await db.query<{ n: number }>(
      'select count(*)::int as n from public.change_request',
    )
    expect(requests.rows[0].n).toBe(0)

    const audit = await db.query<{ n: number }>(
      "select count(*)::int as n from public.audit_log where action = 'data.purge'",
    )
    expect(audit.rows[0].n).toBe(1)

    const again = await db.query<{ people: number }>(
      "select * from public.admin_purge_expired_editions(true, '2030-01-01')",
    )
    expect(again.rows[0].people).toBe(0)
  })
})

describe('reparto del plano', () => {
  // Las pruebas de administración modifican el plano; se vuelve a aplicar la
  // migración para comprobar que es idempotente y deja el reparto intacto.
  beforeAll(async () => {
    await db.exec(read('supabase/migrations/0004_layout_750.sql'))
  })

  it('son 750 plazas: Infantil 150, Familias 200, Mujeres 200, Hombres 200', async () => {
    const rows = await db.query<{ slug: string; n: number }>(
      `select z.slug, count(s.id)::int as n
         from public.zone z
         join public.seat_row r on r.zone_id = z.id
         join public.seat s on s.row_id = r.id
        where z.slug in ('infantil', 'familias', 'mujeres', 'hombres')
        group by z.slug`,
    )
    const bySlug = Object.fromEntries(rows.rows.map((r) => [r.slug, r.n]))
    expect(bySlug).toEqual({ infantil: 150, familias: 200, mujeres: 200, hombres: 200 })
    expect(rows.rows.reduce((sum, r) => sum + r.n, 0)).toBe(750)

    const filas = await db.query<{ n: number }>(
      `select count(*)::int as n from public.seat_row r
         join public.zone z on z.id = r.zone_id
        where z.slug in ('infantil', 'familias', 'mujeres', 'hombres')`,
    )
    expect(filas.rows[0].n).toBe(150)
  })

  it('todas las filas tienen 5 plazas y su recuento coincide', async () => {
    const bad = await db.query<{ n: number }>(
      `select count(*)::int as n from (
         select r.id
           from public.seat_row r
           join public.zone z on z.id = r.zone_id
           join public.seat s on s.row_id = r.id
          where z.slug in ('infantil', 'familias', 'mujeres', 'hombres')
          group by r.id, r.seat_count
         having count(*) <> 5 or count(*) <> r.seat_count
       ) t`,
    )
    expect(bad.rows[0].n).toBe(0)
  })
})

describe('acceso de los 750: altas masivas y solicitudes', () => {
  const PATRICIA = '99999999-9999-4999-8999-999999999999'

  it('cualquier persona pide el alta una sola vez, sin ver la lista', async () => {
    await db.exec('set role anon')
    const created = await db.query<{ r: string }>(
      "select public.request_access('  Patsy_Pat22@Hotmail.com ', 'Patricia Yosima', 'Fila 12') as r",
    )
    expect(created.rows[0].r).toBe('created')

    const again = await db.query<{ r: string }>(
      "select public.request_access('patsy_pat22@hotmail.com') as r",
    )
    expect(again.rows[0].r).toBe('pending')

    const already = await db.query<{ r: string }>(
      "select public.request_access('ana@falla.test') as r",
    )
    expect(already.rows[0].r).toBe('already_allowed')

    await expectCode(() => db.query("select public.request_access('sin-arroba')"), 'LL422')
    await expectCode(() => db.query('select * from public.access_request'), '42501')
    await db.exec('reset role')
  })

  it('el panel ve la solicitud, la aprueba y ese correo ya puede registrarse', async () => {
    await as(A)
    const list = await db.query<{ id: string; email: string }>(
      "select id, email from public.admin_list_access_requests() where status = 'open'",
    )
    expect(list.rows).toHaveLength(1)
    expect(list.rows[0].email).toBe('patsy_pat22@hotmail.com')

    await db.query('select public.admin_resolve_access_request($1::uuid, $2::text)', [
      list.rows[0].id,
      'done',
    ])
    const allowed = await db.query<{ ok: boolean }>(
      "select public.is_member_email_allowed('patsy_pat22@hotmail.com') as ok",
    )
    expect(allowed.rows[0].ok).toBe(true)

    // Sin la aprobación este INSERT habría fallado con LL403.
    await db.exec(`
      insert into auth.users (id, email, raw_user_meta_data)
      values ('${PATRICIA}', 'patsy_pat22@hotmail.com',
              '{"full_name":"Patricia Yosima"}'::jsonb);
    `)
    const profile = await db.query<{ full_name: string }>(
      "select full_name from public.profile where email = 'patsy_pat22@hotmail.com'",
    )
    expect(profile.rows[0].full_name).toBe('Patricia Yosima')

    await expectCode(
      () =>
        db.query('select public.admin_resolve_access_request($1::uuid, $2::text)', [
          list.rows[0].id,
          'rejected',
        ]),
      'LL409',
    )

    const audit = await db.query<{ n: number }>(
      "select count(*)::int as n from public.audit_log where action = 'access.approve'",
    )
    expect(audit.rows[0].n).toBe(1)
  })

  it('el alta masiva normaliza, reactiva y descarta lo que no es un correo', async () => {
    await as(A)
    const payload = JSON.stringify([
      { email: '  Nueva@Falla.TEST ', full_name: 'Nueva Fallera' },
      { email: 'baja@falla.test', full_name: '' },
      { email: 'ana@falla.test', full_name: 'Ana Ferrer' },
      { email: 'sin-arroba', full_name: 'Nadie' },
      { email: 'nueva@falla.test', full_name: 'Nueva Fallera' },
    ])
    const res = await db.query<{ r: { added: number; updated: number; skipped: number } }>(
      'select public.admin_save_allowlist($1::jsonb) as r',
      [payload],
    )
    // nueva entra dos veces en la lista pegada: cuenta como un alta y un refresco.
    expect(res.rows[0].r).toEqual({ added: 1, updated: 3, skipped: 1 })

    const rows = await db.query<{ email: string; active: boolean; full_name: string | null }>(
      `select email, active, full_name from public.member_allowlist
        where email in ('nueva@falla.test', 'baja@falla.test', 'ana@falla.test') order by email`,
    )
    expect(rows.rows.map((r) => [r.email, r.active])).toEqual([
      ['ana@falla.test', true],
      ['baja@falla.test', true],
      ['nueva@falla.test', true],
    ])
    expect(rows.rows[0].full_name).toBe('Ana Ferrer')

    await db.exec(`
      insert into auth.users (id, email, raw_user_meta_data)
      values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'nueva@falla.test',
              '{"full_name":"Nueva Fallera"}'::jsonb);
    `)
    const listed = await db.query<{ has_account: boolean; last_sign_in_at: string | null }>(
      'select has_account, last_sign_in_at from public.admin_list_allowlist() where email = $1',
      ['nueva@falla.test'],
    )
    expect(listed.rows[0].has_account).toBe(true)
    expect(listed.rows[0].last_sign_in_at).toBeNull()

    const audit = await db.query<{ n: number }>(
      "select count(*)::int as n from public.audit_log where action = 'allowlist.import'",
    )
    expect(audit.rows[0].n).toBe(1)
  })

  it('un fallero no puede gestionar la lista ni aprobar solicitudes', async () => {
    await as(C)
    await expectCode(() => db.query('select * from public.admin_list_allowlist()'), 'LL403')
    await expectCode(
      () =>
        db.query(
          `select public.admin_save_allowlist('[{"email":"ajeno@example.com"}]'::jsonb)`,
        ),
      'LL403',
    )
    await expectCode(() => db.query('select * from public.admin_list_access_requests()'), 'LL403')
  })

  it('revocar y quitar correos deja la lista coherente', async () => {
    await as(A)
    await db.query("select public.admin_set_allowlist_active('nueva@falla.test', false)")
    const row = await db.query<{ active: boolean }>(
      "select active from public.member_allowlist where email = 'nueva@falla.test'",
    )
    expect(row.rows[0].active).toBe(false)

    await db.query("select public.admin_delete_allowlist('nueva@falla.test')")
    const gone = await db.query<{ n: number }>(
      "select count(*)::int as n from public.member_allowlist where email = 'nueva@falla.test'",
    )
    expect(gone.rows[0].n).toBe(0)

    await expectCode(
      () => db.query("select public.admin_delete_allowlist('nueva@falla.test')"),
      'LL404',
    )
  })
})
