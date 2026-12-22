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
import { read as readMigration } from './read-migrations'
import { migraciones } from '../scripts/migraciones.mjs'

/** Migración tras la que entra el seed: ya hay esquema y aún no el reparto real. */
const SEED_TRAS = '0003_allowlist.sql'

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
      first_name: index === 0 ? holder : `Invitado ${holder} ${index}`,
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

const seatsOf = (slug: string, venue = 'valencia') =>
  db.query<{ id: string }>(
    `select s.id from public.seat s
       join public.seat_row r on r.id = s.row_id
       join public.zone z on z.id = r.zone_id
       join public.venue v on v.id = z.venue_id
      where z.slug = $1 and v.slug = $2
      order by r.sort_order, s.position`,
    [slug, venue],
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

  // Las migraciones se leen de la carpeta, en orden: la lista no se copia aquí.
  // El seed entra con el esquema creado y antes del reparto real (0004), que parte
  // de un plano existente.
  for (const file of migraciones()) {
    await db.exec(readMigration(file))
    if (file.endsWith(SEED_TRAS)) await db.exec(readMigration('supabase/seed.sql'))
  }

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
      join public.venue v on v.id = z.venue_id
     where z.slug = 'carros' and v.slug = 'valencia'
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
  it('rechaza más de 6 integrantes en bloques de 6', async () => {
    await as(C)
    await expectCode(() => hold(womenSeats.slice(0, 7)), 'LL422')
  })

  it('permite mezclar bloques en la misma ofrenda', async () => {
    await as(C)
    const got = await hold([womenSeats[0], menSeats[0]])
    expect(got.rows).toHaveLength(2)
    await db.query('select public.release_my_holds()')
  })

  it('admite hasta 8 plazas si se incluye Familias', async () => {
    await as(C)
    const fam = (await seatsOf('familias')).rows.map((r) => r.id).filter((id) => !seats.includes(id)).slice(0, 8)
    await hold(fam)
    await db.query('select public.release_my_holds()')
  })

  it('exige nombre y primer apellido de cada integrante', async () => {
    await as(C)
    await hold([womenSeats[1]])
    const bad = JSON.stringify([{ seat_id: womenSeats[1], first_name: '   ', last_name1: 'Mir' }])
    await expectCode(() => confirm([womenSeats[1]], crypto.randomUUID(), bad), 'LL422')
  })

  it('sin retención vigente no se confirma', async () => {
    await as(C)
    await expectCode(
      () =>
        confirm(
          [womenSeats[2]],
          crypto.randomUUID(),
          people([womenSeats[2]], 'Sin Retención'),
        ),
      'LL410',
    )
  })
})

describe('aislamiento (RLS)', () => {
  it('un anónimo no puede leer los nombres', async () => {
    await db.exec('set role anon')
    await expectCode(() => db.query('select * from public.participant'), '42501')
    await db.exec('reset role')
  })

  it('deja leer el tope y la norma de zona sin sesión', async () => {
    const esperado = await db.query<{ max_per_user: number; same_zone_rule: boolean }>(
      "select max_per_user, same_zone_rule from public.edition where status = 'open' limit 1",
    )

    await db.exec('set role anon')
    const res = await db.query<{ max_per_user: number; same_zone_rule: boolean }>(
      'select * from public.normas_publicas()',
    )
    await db.exec('reset role')

    expect(res.rows).toEqual(esperado.rows)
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

describe('registro abierto: entra cualquier persona', () => {
  it('crea cuenta y perfil a un correo que no está en ninguna lista', async () => {
    await db.exec(`
      insert into auth.users (id, email, raw_user_meta_data) values
        ('44444444-4444-4444-8444-444444444444', 'dana@falla.test', '{"full_name":"Dana Puig"}'::jsonb),
        ('55555555-5555-4555-8555-555555555555', 'intruso@example.com', '{}'::jsonb);
    `)
    const rows = await db.query<{ email: string; role: string }>(
      `select email, role from public.profile
        where email in ('dana@falla.test', 'intruso@example.com') order by email`,
    )
    expect(rows.rows.map((r) => [r.email, r.role])).toEqual([
      ['dana@falla.test', 'fallero'],
      ['intruso@example.com', 'fallero'],
    ])

    // Sin nombre en los metadatos, el perfil usa la parte local del correo.
    const name = await db.query<{ full_name: string }>(
      "select full_name from public.profile where email = 'intruso@example.com'",
    )
    expect(name.rows[0].full_name).toBe('intruso')
  })

  it('también entra un correo que antes se habría rechazado', async () => {
    await db.exec(`
      insert into auth.users (id, email) values
        ('66666666-6666-4666-8666-666666666666', 'baja@falla.test');
    `)
    const p = await db.query<{ n: number }>(
      "select count(*)::int as n from public.profile where email = 'baja@falla.test'",
    )
    expect(p.rows[0].n).toBe(1)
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

  it('no admite tamaños de fila distintos al del bloque: 6 (Familias: 8)', async () => {
    await db.exec(`update public.profile set role = 'admin' where id = '${A}'`)
    await as(A)
    for (const size of [1, 2, 5, 7, 10]) {
      await expectCode(
        () => db.query('select public.admin_set_row_seats($1::uuid, $2::int)', [rowId, size]),
        'LL422',
      )
    }
    const n = await db.query<{ n: number }>(
      'select count(*)::int as n from public.seat where row_id = $1',
      [rowId],
    )
    expect(n.rows[0].n).toBe(6)
  })

  it('no reduce una fila si la plaza a quitar está ocupada', async () => {
    // Una cuenta nueva ocupa la última butaca; la prueba es del guardia de tamaño.
    const G = '88888888-8888-4888-8888-888888888888'
    await db.exec(`
      insert into auth.users (id, email) values ('${G}', 'guarda@falla.test');
    `)
    const last = await db.query<{ id: string }>(
      `select r.id from public.seat_row r
         join public.zone z on z.id = r.zone_id
         join public.venue v on v.id = z.venue_id
        where z.slug = 'carros' and v.slug = 'valencia'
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
    await hold([lastSeats[5]])
    await confirm([lastSeats[5]], crypto.randomUUID(), people([lastSeats[5]], 'Guarda'))

    await as(A)
    await expectCode(
      () => db.query('select public.admin_set_row_seats($1::uuid, $2::int)', [lastRow, 5]),
      'LL422',
    )
    const left = await db.query<{ n: number }>(
      'select count(*)::int as n from public.participant where seat_id = $1',
      [lastSeats[5]],
    )
    expect(left.rows[0].n).toBe(1)

    // Deja el plano como estaba para las pruebas siguientes.
    await db.query('delete from public.participant where seat_id = $1', [lastSeats[5]])
  })

  it('añade y quita filas con el tamaño del bloque (6; Familias 8)', async () => {
    await as(A)
    const zone = await db.query<{ id: string }>(
      `select z.id from public.zone z
         join public.venue v on v.id = z.venue_id
        where z.slug = 'carros' and v.slug = 'valencia'`,
    )
    const zoneId = zone.rows[0].id

    await expectCode(
      () =>
        db.query('select public.admin_add_row($1::uuid, $2::text, $3::int)', [
          zoneId,
          'Fila extra',
          5,
        ]),
      'LL422',
    )
    const added = await db.query<{ id: string }>(
      'select public.admin_add_row($1::uuid, $2::text, $3::int) as id',
      [zoneId, 'Fila extra', 6],
    )
    const extraId = added.rows[0].id
    const n = await db.query<{ n: number }>(
      'select count(*)::int as n from public.seat where row_id = $1',
      [extraId],
    )
    expect(n.rows[0].n).toBe(6)
    await db.query('select public.admin_delete_row($1::uuid)', [extraId])
    const gone = await db.query('select 1 from public.seat_row where id = $1', [extraId])
    expect(gone.rows).toHaveLength(0)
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

  it('no mueve a una plaza ocupada ni a otra ofrenda', async () => {
    await as(A)
    await expectCode(
      () =>
        db.query('select public.admin_move_participant($1::uuid, $2::uuid)', [
          peopleIds[1],
          menFree[14],
        ]),
      'LL409',
    )
    const women = (await seatsOf('mujeres', 'burjassot')).rows.map((r) => r.id)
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
    const venue = await db.query<{ id: string }>(
      `insert into public.venue (edition_id, name, slug, sort_order)
       values ($1, 'Valencia', 'valencia', 1) returning id`,
      [ed.rows[0].id],
    )
    const zone = await db.query<{ id: string }>(
      `insert into public.zone (edition_id, venue_id, name, slug, color_bg, color_fg, sort_order)
       values ($1, $2, 'Ensayo', 'ensayo', '#ffffff', '#000000', 1) returning id`,
      [ed.rows[0].id, venue.rows[0].id],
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

  it('admite 8 integrantes en Familias', async () => {
    const free = (await seatsOf('familias')).rows.map((r) => r.id).slice(0, 8)

    await as(E)
    await db.query('delete from public.hold_event where user_id = $1', [E])
    await db.query('select public.release_my_holds()')
    await hold(free)
    const res = await confirm(free, crypto.randomUUID(), people(free, 'Eva'))
    expect(res.rows[0].code).toMatch(/^LLI-2027-/)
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
    // La política dice que el consentimiento queda con fecha y versión.
    const account = (res.rows[0].d as { account: Record<string, unknown> }).account
    expect(account.consent_version).toBe('v1')
    expect(account.consent_at).toBeTruthy()
  })

  it('sin sesión no hay datos que descargar', async () => {
    await as(null)
    await expectCode(() => db.query('select public.my_data()'), 'LL403')
  })

  it('la comprobación de la purga cuenta sin borrar nada', async () => {
    await as(A)
    const auditBefore = await db.query<{ n: number }>(
      'select count(*)::int as n from public.audit_log',
    )

    const dry = await db.query<{ year: number; people: number }>(
      "select * from public.admin_purge_expired_editions(false, '2030-01-01')",
    )
    expect(dry.rows).toHaveLength(1)
    expect(dry.rows[0].year).toBe(2027)
    expect(dry.rows[0].people).toBeGreaterThan(0)

    const left = await db.query<{ n: number }>('select count(*)::int as n from public.participant')
    expect(left.rows[0].n).toBeGreaterThan(0)
    // Comprobar tampoco se lleva el rastro por delante.
    const auditAfter = await db.query<{ n: number }>(
      'select count(*)::int as n from public.audit_log',
    )
    expect(auditAfter.rows[0].n).toBe(auditBefore.rows[0].n)
  })

  it('con la fecha de hoy no hay nada caducado', async () => {
    await as(A)
    const now = await db.query('select * from public.admin_purge_expired_editions(false, current_date)')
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

  it('purgar borra nombres, solicitudes y su rastro, y es idempotente', async () => {
    await as(A)
    // Butacas que el rastro citaba antes de la purga.
    const citadas = (
      await db.query<{ seat: string }>(
        `select distinct coalesce(before_json->>'seat', after_json->>'seat') as seat
           from public.audit_log
          where action = 'participant.move'`,
      )
    ).rows.map((row) => row.seat)
    expect(citadas.length).toBeGreaterThan(0)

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

    // Del rastro no queda ningún nombre, código de resguardo ni butaca de la
    // edición: solo la anotación de la purga.
    const restos = await db.query<{ n: number }>(
      `select count(*)::int as n from public.audit_log
        where coalesce(before_json::text, '') ~ any($1::text[])
           or coalesce(after_json::text, '')  ~ any($1::text[])`,
      [['Ferrer|Gomis|LLI-2027', ...citadas]],
    )
    expect(restos.rows[0].n).toBe(0)

    const again = await db.query<{ people: number }>(
      "select * from public.admin_purge_expired_editions(true, '2030-01-01')",
    )
    expect(again.rows[0].people).toBe(0)
  })
})

describe('reparto del plano: dos ofrendas y siete bloques', () => {
  it('hay dos ofrendas con 7 bloques y 10 filas cada una', async () => {
    const venues = await db.query<{ slug: string; n: number }>(
      `select v.slug, count(distinct z.id)::int as n
         from public.venue v
         join public.edition e on e.id = v.edition_id and e.year = 2027
         join public.zone z on z.venue_id = v.id
        group by v.slug order by v.slug`,
    )
    expect(venues.rows).toEqual([
      { slug: 'burjassot', n: 7 },
      { slug: 'valencia', n: 7 },
    ])

    const bloques = await db.query<{ slug: string; filas: number; plazas: number; tam: number }>(
      `select z.slug, count(distinct r.id)::int as filas,
              count(s.id)::int as plazas, z.seats_per_row as tam
         from public.zone z
         join public.venue v on v.id = z.venue_id
         join public.edition e on e.id = v.edition_id and e.year = 2027
         join public.seat_row r on r.zone_id = z.id
         join public.seat s on s.row_id = r.id
        where v.slug = 'valencia'
        group by z.slug, z.seats_per_row, z.sort_order
        order by z.sort_order`,
    )
    expect(bloques.rows.map((r) => r.slug)).toEqual([
      'carros',
      'ninas',
      'ninos',
      'familias',
      'parejas',
      'mujeres',
      'hombres',
    ])
    for (const bloque of bloques.rows) {
      expect(bloque.filas).toBe(10)
      expect(bloque.plazas).toBe(10 * bloque.tam)
      expect(bloque.tam).toBe(bloque.slug === 'familias' ? 8 : 6)
    }
    expect(bloques.rows.reduce((sum, r) => sum + r.plazas, 0)).toBe(440)
  })

  it('las dos últimas filas de Mujeres y Hombres solo las abre la comisión', async () => {
    const rows = await db.query<{ slug: string; admin_only: number; total: number }>(
      `select z.slug,
              count(distinct r.id) filter (where z.admin_only_last_rows > 0 and (select count(*)
                from public.seat_row r2 where r2.zone_id = z.id
                 and r2.sort_order > r.sort_order) < z.admin_only_last_rows)::int as admin_only,
              count(distinct r.id)::int as total
         from public.zone z
         join public.venue v on v.id = z.venue_id
         join public.edition e on e.id = v.edition_id and e.year = 2027
         join public.seat_row r on r.zone_id = z.id
        where v.slug = 'valencia' and z.slug in ('mujeres','hombres','carros')
        group by z.slug order by z.slug`,
    )
    const by = Object.fromEntries(rows.rows.map((r) => [r.slug, r.admin_only]))
    expect(by).toEqual({ carros: 0, hombres: 2, mujeres: 2 })

    // Un fallero no puede retener una plaza de esas filas; la comisión sí.
    const last = (
      await db.query<{ id: string }>(
        `select s.id from public.seat s
           join public.seat_row r on r.id = s.row_id
           join public.zone z on z.id = r.zone_id
           join public.venue v on v.id = z.venue_id
          where v.slug = 'valencia' and z.slug = 'mujeres' and r.sort_order = 10
            and s.position = 1 and not s.blocked`,
      )
    ).rows[0].id
    await as(C)
    await db.query('select public.release_my_holds()')
    await expectCode(() => hold([last]), 'admin_only_row')
    await db.exec(`update public.profile set role = 'admin' where id = '${A}'`)
    await as(A)
    const ok = await hold([last])
    expect(ok.rows).toHaveLength(1)
    await db.query('select public.release_my_holds()')
  })
})

describe('la comisión apunta sin tope', () => {
  let bigInscription = ''

  const freeSeats = async (slug: string, limit: number) =>
    (
      await db.query<{ id: string }>(
        `select s.id from public.seat s
           join public.seat_row r on r.id = s.row_id
           join public.zone z on z.id = r.zone_id
           join public.venue v on v.id = z.venue_id
          where z.slug = $1 and v.slug = 'valencia' and not s.blocked
            and not exists (select 1 from public.participant p where p.seat_id = s.id)
          order by r.sort_order, s.position
          limit $2`,
        [slug, limit],
      )
    ).rows.map((r) => r.id)

  it('un admin inscribe a 6 personas de una vez y puede repetir con otro grupo', async () => {
    await as(B)
    await db.exec(`update public.profile set role = 'admin' where id = '${B}'`)
    const ids = await freeSeats('familias', 8)
    expect(ids).toHaveLength(8)

    const six = ids.slice(0, 6)
    await hold(six)
    const res = await confirm(six, crypto.randomUUID(), people(six, 'Comisión Uno'))
    expect(res.rows[0].code).toMatch(/^LLI-2027-\d{4}$/)
    bigInscription = res.rows[0].inscription_id

    const stored = await db.query<{ n: number }>(
      'select count(*)::int as n from public.participant where inscription_id = $1',
      [bigInscription],
    )
    expect(stored.rows[0].n).toBe(6)

    // La comisión apunta a otra familia desde la misma cuenta sin quedar bloqueada.
    const pair = ids.slice(6, 8)
    await hold(pair)
    const second = await confirm(pair, crypto.randomUUID(), people(pair, 'Comisión Dos'))
    expect(second.rows[0].code).toMatch(/^LLI-2027-\d{4}$/)
  })

  it('quitar a una persona libera su plaza y deja al resto en su sitio', async () => {
    await as(B)
    const [person] = (
      await db.query<{ id: string; seat_id: string }>(
        'select id, seat_id from public.participant where inscription_id = $1 order by seat_id limit 1',
        [bigInscription],
      )
    ).rows

    await db.query('select public.admin_remove_participant($1::uuid)', [person.id])

    const freed = await db.query('select 1 from public.participant where seat_id = $1', [
      person.seat_id,
    ])
    expect(freed.rows).toHaveLength(0)

    const left = await db.query<{ n: number }>(
      'select count(*)::int as n from public.participant where inscription_id = $1',
      [bigInscription],
    )
    expect(left.rows[0].n).toBe(5)

    const audit = await db.query<{ n: number }>(
      "select count(*)::int as n from public.audit_log where action = 'participant.remove'",
    )
    expect(audit.rows[0].n).toBe(1)
  })

  it('al quitar a la última persona la inscripción queda anulada', async () => {
    await as(B)
    const remaining = await db.query<{ id: string }>(
      'select id from public.participant where inscription_id = $1',
      [bigInscription],
    )
    for (const row of remaining.rows) {
      await db.query('select public.admin_remove_participant($1::uuid)', [row.id])
    }

    const state = await db.query<{ status: string }>(
      'select status from public.inscription where id = $1',
      [bigInscription],
    )
    expect(state.rows[0].status).toBe('cancelled')
  })

  it('un fallero sigue limitado a 6 plazas (8 en Familias)', async () => {
    await as(C)
    const ids = await freeSeats('mujeres', 7)
    expect(ids).toHaveLength(7)
    await expectCode(() => hold(ids), 'bad_count')
    const ocho = await freeSeats('familias', 9)
    expect(ocho).toHaveLength(9)
    await expectCode(() => hold(ocho), 'bad_count')
  })
})

describe('inscripción asistida sin correo', () => {
  const asistidas: string[] = []

  const libres = async (slug: string, limit: number) =>
    (
      await db.query<{ id: string }>(
        `select s.id from public.seat s
           join public.seat_row r on r.id = s.row_id
           join public.zone z on z.id = r.zone_id
           join public.venue v on v.id = z.venue_id
          where z.slug = $1 and v.slug = 'valencia' and not s.blocked
            and not exists (select 1 from public.participant p where p.seat_id = s.id)
          order by r.sort_order, s.position
          limit $2`,
        [slug, limit],
      )
    ).rows.map((r) => r.id)

  const crear = (ids: string[], key: string, payload = people(ids, 'Titular')) =>
    db.query<{ inscription_id: string; code: string }>(
      'select * from public.admin_create_assisted_inscription($1::uuid[], $2::jsonb, $3::uuid, $4::uuid)',
      [ids, payload, edition, key],
    )

  it('la comisión apunta a alguien sin cuenta y le da resguardo', async () => {
    await as(B)
    const ids = await libres('hombres', 2)
    const res = await crear(ids, crypto.randomUUID())
    expect(res.rows[0].code).toMatch(/^LLI-2027-\d{4}$/)
    const id = res.rows[0].inscription_id
    asistidas.push(id)

    const row = await db.query<{
      user_id: string | null
      holder_name: string
      created_by_admin: boolean
      created_by: string
      status: string
    }>(
      'select user_id, holder_name, created_by_admin, created_by, status from public.inscription where id = $1',
      [id],
    )
    expect(row.rows[0].user_id).toBeNull()
    expect(row.rows[0].holder_name).toBe('Titular Ferrer Gomis')
    expect(row.rows[0].created_by_admin).toBe(true)
    expect(row.rows[0].created_by).toBe(B)
    expect(row.rows[0].status).toBe('confirmed')

    const personas = await db.query<{ n: number }>(
      'select count(*)::int as n from public.participant where inscription_id = $1',
      [id],
    )
    expect(personas.rows[0].n).toBe(2)

    const audit = await db.query<{ n: number }>(
      "select count(*)::int as n from public.audit_log where action = 'inscription.create_assisted' and entity_id = $1",
      [id],
    )
    expect(audit.rows[0].n).toBe(1)
  })

  it('un fallero no puede crear una inscripción asistida', async () => {
    await as(C)
    const ids = await libres('hombres', 1)
    await expectCode(() => crear(ids, crypto.randomUUID()), 'LL403')
  })

  it('no pisa una butaca ya ocupada', async () => {
    await as(B)
    const [ocupada] = (
      await db.query<{ seat_id: string }>(
        'select seat_id from public.participant where inscription_id = $1 limit 1',
        [asistidas[0]],
      )
    ).rows
    await expectCode(() => crear([ocupada.seat_id], crypto.randomUUID()), 'LL409')
  })

  it('el reintento con la misma clave no duplica el resguardo', async () => {
    await as(B)
    const ids = await libres('hombres', 1)
    const key = crypto.randomUUID()
    const first = await crear(ids, key, people(ids, 'Titular Dos'))
    const second = await crear(ids, key, people(ids, 'Titular Dos'))
    expect(second.rows[0].inscription_id).toBe(first.rows[0].inscription_id)
    expect(second.rows[0].code).toBe(first.rows[0].code)
    asistidas.push(first.rows[0].inscription_id)
  })

  it('anularla libera las plazas y no deja cuentas', async () => {
    await as(B)
    for (const id of asistidas) {
      await db.query('select public.admin_cancel_inscription($1::uuid)', [id])
    }
    const ocupadas = await db.query<{ n: number }>(
      'select count(*)::int as n from public.participant where inscription_id = any($1::uuid[])',
      [asistidas],
    )
    expect(ocupadas.rows[0].n).toBe(0)

    await db.query('delete from public.inscription where id = any($1::uuid[])', [asistidas])
    const cuentas = await db.query<{ n: number }>(
      "select count(*)::int as n from public.profile where email like '%titular%'",
    )
    expect(cuentas.rows[0].n).toBe(0)
  })
})

describe('cada cuenta quita solo lo suyo', () => {
  const D = '44444444-4444-4444-8444-444444444444'
  let mineId = ''

  it('prepara una inscripción de Dani con dos plazas', async () => {
    await db.exec(`
      insert into auth.users (id, email, raw_user_meta_data)
      values ('${D}', 'dani@falla.test', '{"full_name":"Dani"}'::jsonb)
      on conflict (id) do nothing
    `)
    await as(D)
    const seatsFree = (
      await db.query<{ id: string }>(
        `select s.id from public.seat s
           join public.seat_row r on r.id = s.row_id
           join public.zone z on z.id = r.zone_id
           join public.venue v on v.id = z.venue_id
          where z.slug = 'familias' and v.slug = 'valencia' and not s.blocked
            and not exists (select 1 from public.participant p where p.seat_id = s.id)
          order by r.sort_order, s.position
          limit 2`,
      )
    ).rows.map((r) => r.id)

    await hold(seatsFree)
    const res = await confirm(seatsFree, crypto.randomUUID(), people(seatsFree, 'Dani'))
    mineId = res.rows[0].inscription_id
    expect(mineId).toBeTruthy()
  })

  it('no puede quitar la plaza de otra cuenta', async () => {
    await as(D)
    const [other] = (
      await db.query<{ id: string }>(
        `select p.id from public.participant p
           join public.inscription i on i.id = p.inscription_id
          where i.user_id <> '${D}' and i.status = 'confirmed'
          limit 1`,
      )
    ).rows
    expect(other).toBeTruthy()

    await expectCode(
      () => db.query('select public.remove_my_participant($1::uuid)', [other.id]),
      'participant_not_found',
    )

    const still = await db.query('select 1 from public.participant where id = $1', [other.id])
    expect(still.rows).toHaveLength(1)
  })

  it('quita a una persona de su inscripción y libera su plaza', async () => {
    await as(D)
    const [person] = (
      await db.query<{ id: string; seat_id: string }>(
        'select id, seat_id from public.participant where inscription_id = $1 limit 1',
        [mineId],
      )
    ).rows

    await db.query('select public.remove_my_participant($1::uuid)', [person.id])

    const freed = await db.query('select 1 from public.participant where seat_id = $1', [
      person.seat_id,
    ])
    expect(freed.rows).toHaveLength(0)

    const left = await db.query<{ n: number }>(
      'select count(*)::int as n from public.participant where inscription_id = $1',
      [mineId],
    )
    expect(left.rows[0].n).toBe(1)

    const audit = await db.query<{
      before: { seat: string; inscription: string }
      after: { left: number }
    }>(
      `select before_json as before, after_json as after from public.audit_log
        where action = 'participant.remove_self' and entity_id = $1
        order by id desc limit 1`,
      [person.id],
    )
    expect(audit.rows[0].before).toMatchObject({ seat: person.seat_id, inscription: mineId })
    expect(audit.rows[0].after.left).toBe(1)
  })

  it('al quitar a la última persona la inscripción queda anulada', async () => {
    await as(D)
    const [last] = (
      await db.query<{ id: string }>(
        'select id from public.participant where inscription_id = $1',
        [mineId],
      )
    ).rows

    await db.query('select public.remove_my_participant($1::uuid)', [last.id])

    const state = await db.query<{ status: string }>(
      'select status from public.inscription where id = $1',
      [mineId],
    )
    expect(state.rows[0].status).toBe('cancelled')
  })
})

describe('el manual dice la verdad', () => {
  const D = '44444444-4444-4444-8444-444444444444'
  let sueltaId = ''

  it('acepta dos butacas no consecutivas de la misma zona', async () => {
    await as(D)
    await db.query('select public.release_my_holds()')

    const free = (
      await db.query<{ id: string; row_id: string; position: number }>(
        `select s.id, s.row_id, s.position
           from public.seat s
           join public.seat_row r on r.id = s.row_id
           join public.zone z on z.id = r.zone_id
           join public.venue v on v.id = z.venue_id
          where z.slug = 'mujeres' and v.slug = 'valencia' and not s.blocked
            and r.sort_order <= 8
            and not exists (select 1 from public.participant p where p.seat_id = s.id)
          order by r.sort_order, s.position`,
      )
    ).rows

    const byRow = new Map<string, { id: string; position: number }[]>()
    for (const seat of free) {
      const list = byRow.get(seat.row_id) ?? []
      list.push({ id: seat.id, position: seat.position })
      byRow.set(seat.row_id, list)
    }

    let pair: string[] | null = null
    for (const list of byRow.values()) {
      for (let i = 0; i < list.length && !pair; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) {
          // Hueco en medio: la app solo exige misma zona, no butacas seguidas.
          if (list[j].position - list[i].position > 1) {
            pair = [list[i].id, list[j].id]
            break
          }
        }
      }
    }
    expect(pair).toBeTruthy()

    await hold(pair!)
    const res = await confirm(pair!, crypto.randomUUID(), people(pair!, 'Suelta'))
    expect(res.rows[0].code).toMatch(/^LLI-2027-\d{4}$/)
    sueltaId = res.rows[0].inscription_id
  })

  it('un fallero ve el estado de su solicitud y no el de otras cuentas', async () => {
    await as(D)
    expect(sueltaId).toBeTruthy()
    await db.query('select public.create_change_request($1::uuid, $2::text)', [
      sueltaId,
      'Quiero saber el estado de esta solicitud',
    ])

    const own = await db.query<{ status: string }>(
      'select status from public.change_request where inscription_id = $1',
      [sueltaId],
    )
    expect(own.rows[0]?.status).toBe('open')

    await db.exec('set role authenticated')
    await as(C)
    const none = await db.query('select id from public.change_request')
    expect(none.rows).toHaveLength(0)
    await db.exec('reset role')
  })
})

describe('auditoría de la comisión', () => {
  // Dos filas de rastro con identificadores irrepetibles: una a las 23:30 de
  // Madrid del 30 de noviembre y otra a las 00:30 del 2 de diciembre.
  beforeAll(async () => {
    await db.query(
      `insert into public.audit_log
         (actor_id, action, entity, entity_id, before_json, after_json, created_at)
       values ($1, 'participant.remove', 'participant', 'z1',
               '{"name":"Zoé March","seat":"plaza-inexistente-1"}'::jsonb,
               '{"left":1}'::jsonb, '2026-11-30T22:30:00Z')`,
      [A],
    )
    await db.query(
      `insert into public.audit_log
         (actor_id, action, entity, entity_id, before_json, after_json, created_at)
       values ($1, 'participant.move', 'participant', 'z2',
               '{"seat":"plaza-inexistente-1"}'::jsonb,
               '{"seat":"plaza-inexistente-2"}'::jsonb, '2026-12-01T23:30:00Z')`,
      [B],
    )
  })

  it('trae quién actuó, con nombre y correo, y el antes y el después', async () => {
    await as(A)
    const rows = await db.query<{
      entity_id: string
      actor_name: string | null
      actor_email: string | null
      before_json: { name?: string }
      after_json: { left?: number }
    }>(`select entity_id, actor_name, actor_email, before_json, after_json
          from public.admin_list_audit_pagina() where entity_id in ('z1', 'z2')`)

    const retirar = rows.rows.find((row) => row.entity_id === 'z1')
    expect(retirar?.actor_name).toBe('Ana Ferrer')
    expect(retirar?.actor_email).toBe('ana@falla.test')
    expect(retirar?.before_json.name).toBe('Zoé March')
    expect(retirar?.after_json.left).toBe(1)
    expect(rows.rows.find((row) => row.entity_id === 'z2')?.actor_name).toBe('Bruno Sanz')
  })

  it('busca por persona sin acentos y por plaza, y filtra por días de Valencia', async () => {
    await as(A)

    const porNombre = await db.query<{ entity_id: string }>(
      'select entity_id from public.admin_list_audit_pagina(null, null, $1)',
      ['zoe'],
    )
    expect(porNombre.rows.map((row) => row.entity_id)).toEqual(['z1'])

    const porPlaza = await db.query<{ entity_id: string }>(
      'select entity_id from public.admin_list_audit_pagina(null, null, $1)',
      ['plaza-inexistente-2'],
    )
    expect(porPlaza.rows.map((row) => row.entity_id)).toEqual(['z2'])

    // El texto es texto: «%» y «_» no hacen de comodines.
    const comodin = async (texto: string) =>
      (
        await db.query<{ entity_id: string }>(
          'select entity_id from public.admin_list_audit_pagina(null, null, $1)',
          [texto],
        )
      ).rows
    expect(await comodin('%')).toHaveLength(0)
    // Sin escapar, «z%» y «z_» se llevarían las dos filas de «z1» y «z2».
    expect(await comodin('z%')).toHaveLength(0)
    expect(await comodin('z_')).toHaveLength(0)
    // Y el nombre que lleva un porcentaje se encuentra escribiéndolo tal cual.
    expect(await comodin('zoe')).toHaveLength(1)

    // La de las 23:30 UTC del 30 de noviembre es del día 30 en Valencia.
    const dia30 = await db.query<{ entity_id: string }>(
      `select entity_id from public.admin_list_audit_pagina('2026-11-30', '2026-11-30')`,
    )
    expect(dia30.rows.map((row) => row.entity_id)).toContain('z1')
    expect(dia30.rows.map((row) => row.entity_id)).not.toContain('z2')

    // La de las 23:30 UTC del 1 de diciembre ya es día 2 en Valencia.
    const dia1 = await db.query<{ entity_id: string }>(
      `select entity_id from public.admin_list_audit_pagina('2026-12-01', '2026-12-01')`,
    )
    expect(dia1.rows.map((row) => row.entity_id)).not.toContain('z2')

    const dia2 = await db.query<{ entity_id: string }>(
      `select entity_id from public.admin_list_audit_pagina('2026-12-02', '2026-12-02')`,
    )
    expect(dia2.rows.map((row) => row.entity_id)).toContain('z2')
  })

  it('encuentra por zona, fila y número de plaza, no solo por el identificador de la butaca', async () => {
    await as(A)

    // Una fila de «Mujeres» con su etiqueta real: no se escribe «Fila 3» a mano
    // en la prueba, se toma la del plano, igual que haría la comisión.
    const fila = (
      await db.query<{ zona: string; fila: string; seats: string[] }>(
        `select z.name as zona, r.label as fila,
                array_agg(s.id::text order by s.position) as seats
           from public.seat_row r
           join public.zone z on z.id = r.zone_id
           join public.venue v on v.id = z.venue_id
           join public.seat s on s.row_id = r.id
          where z.slug = 'mujeres' and v.slug = 'valencia'
          group by z.name, r.label, r.sort_order
          order by r.sort_order desc
          limit 1`,
      )
    ).rows[0]
    expect(fila.fila).toMatch(/^Fila \d+$/)

    await db.query(
      `insert into public.audit_log
         (actor_id, action, entity, entity_id, before_json, after_json, created_at)
       values ($1, 'participant.move', 'participant', 'z3',
               jsonb_build_object('name', 'Nuria Plano', 'seat', $2::text),
               jsonb_build_object('seat', $3::text), '2026-12-02T10:00:00Z')`,
      [A, fila.seats[0], fila.seats[1]],
    )

    const busca = async (texto: string) =>
      (
        await db.query<{ entity_id: string }>(
          'select entity_id from public.admin_list_audit_pagina(null, null, $1)',
          [texto],
        )
      ).rows.map((row) => row.entity_id)

    // «Infantil», «Fila 3»…: el rastro solo guarda el identificador, así que la
    // etiqueta tiene que resolverla el servidor.
    expect(await busca(fila.zona)).toContain('z3')
    expect(await busca(fila.fila)).toContain('z3')
    expect(await busca(`${fila.zona} ${fila.fila}`)).toEqual(expect.arrayContaining(['z3']))
    expect(await busca(`${fila.fila} plaza 2`)).toContain('z3')

    // Y el identificador exacto sigue encontrándolo.
    expect(await busca(fila.seats[0])).toContain('z3')

    // Una zona que no toca no lo devuelve: la etiqueta se resuelve de verdad.
    expect(await busca('Hombres Fila 3')).not.toContain('z3')
  })

  it('sin texto trae los movimientos y con la zona los encuentra igual', async () => {
    await as(A)

    // Una fila con una butaca de «Mujeres», para probar la rama con texto.
    const plaza = (
      await db.query<{ id: string }>(
        `select s.id::text as id
           from public.seat s
           join public.seat_row r on r.id = s.row_id
           join public.zone z on z.id = r.zone_id
          where z.slug = 'mujeres'
          limit 1`,
      )
    ).rows[0].id
    await db.query(
      `insert into public.audit_log
         (actor_id, action, entity, entity_id, before_json, after_json, created_at)
       values ($1, 'participant.move', 'participant', 'z4',
               jsonb_build_object('seat', $2::text), '{"left":1}'::jsonb,
               '2026-12-02T12:00:00Z')`,
      [A, plaza],
    )

    // Sin texto, la rama corta: las filas salen, lo más reciente primero.
    const lista = await db.query<{ entity_id: string }>(
      `select entity_id from public.admin_list_audit_pagina() where entity_id in ('z1', 'z2', 'z4')`,
    )
    expect(lista.rows.map((row) => row.entity_id)).toEqual(['z4', 'z2', 'z1'])

    // Un texto en blanco es como no tenerlo: mismas filas y mismo orden.
    const blanco = await db.query<{ entity_id: string }>(
      `select entity_id from public.admin_list_audit_pagina(null, null, '   ')
        where entity_id in ('z1', 'z2', 'z4')`,
    )
    expect(blanco.rows.map((row) => row.entity_id)).toEqual(['z4', 'z2', 'z1'])

    // Y con texto sí se traduce la zona, que es lo que la rama corta se salta.
    const zona = await db.query<{ entity_id: string }>(
      'select entity_id from public.admin_list_audit_pagina(null, null, $1)',
      ['mujeres'],
    )
    expect(zona.rows.map((row) => row.entity_id)).toContain('z4')
    expect(zona.rows.map((row) => row.entity_id)).not.toContain('z1')
  })

  it('avanza de página sin repetir líneas y filtra por tipo de acción', async () => {
    await as(A)

    // Cinco líneas propias en octubre: tres con la misma fecha, para probar el
    // desempate del cursor por identificador.
    const fechas = [
      '2026-10-01T10:00:00Z',
      '2026-10-01T10:00:00Z',
      '2026-10-01T10:00:00Z',
      '2026-10-02T10:00:00Z',
      '2026-10-03T10:00:00Z',
    ]
    for (const [indice, fecha] of fechas.entries()) {
      await db.query(
        `insert into public.audit_log (actor_id, action, entity, entity_id, created_at)
         values ($1, $2, 'participant', $3, $4)`,
        [
          A,
          indice < 3 ? 'participant.remove' : 'participant.move',
          `pag${indice + 1}`,
          fecha,
        ],
      )
    }

    const base = `select id::text as id, entity_id, created_at::text as fecha
                    from public.admin_list_audit_pagina('2026-10-01', '2026-10-03', null, 2`
    type Fila = { id: string; entity_id: string; fecha: string }
    const ids: string[] = []
    let cursor: { fecha: string; id: string } | undefined
    for (let vuelta = 0; vuelta < 5; vuelta += 1) {
      const anterior = cursor
      const filas = await db.query<Fila>(
        anterior ? `${base}, null, $1::timestamptz, $2::bigint)` : `${base})`,
        anterior ? [anterior.fecha, anterior.id] : [],
      )
      for (const fila of filas.rows) ids.push(fila.entity_id)
      const ultima: Fila | undefined = filas.rows[filas.rows.length - 1]
      cursor = ultima ? { fecha: ultima.fecha, id: ultima.id } : undefined
      if (!ultima) break
    }

    // De lo más nuevo a lo más viejo, sin repetir ni saltar líneas.
    expect(ids).toEqual(['pag5', 'pag4', 'pag3', 'pag2', 'pag1'])

    // El filtro por acción deja solo esas líneas, también con el cursor.
    const retiradas = await db.query<{ entity_id: string }>(
      `select entity_id from public.admin_list_audit_pagina(
         '2026-10-01', '2026-10-03', null, 200, 'participant.remove')`,
    )
    expect(retiradas.rows.map((fila) => fila.entity_id)).toEqual(['pag3', 'pag2', 'pag1'])
  })

  it('no deja leer la auditoría a un fallero ni sin sesión', async () => {
    await as(C)
    await expectCode(() => db.query('select * from public.admin_list_audit_pagina()'), 'LL403')

    await db.exec('set role anon')
    await expectCode(() => db.query('select * from public.admin_list_audit_pagina()'), '42501')
    await expectCode(
      () => db.query('select * from public.admin_list_audit_pagina()'),
      '42501',
    )
  })

  it('ya no queda la función vieja de cuatro argumentos', async () => {
    const existe = await db.query<{ n: string }>(
      `select count(*)::text as n
         from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'admin_list_audit'`,
    )
    expect(existe.rows[0]?.n).toBe('0')

    await as(A)
    await expectCode(() => db.query('select * from public.admin_list_audit()'), '42883')
  })
})

describe('bolsa de plazas liberadas', () => {
  let libre: string
  let antigua: string

  const plazaLibre = async (salvo?: string) => {
    const row = await db.query<{ id: string }>(
      `select s.id from public.seat s
         join public.seat_row r on r.id = s.row_id
         join public.zone z on z.id = r.zone_id
        where z.slug = 'hombres' and not s.blocked
          and not public.admin_only_seat(s.id)
          and ($1::uuid is null or s.id <> $1::uuid)
          and not exists (select 1 from public.participant p where p.seat_id = s.id)
          and not exists (
            select 1 from public.seat_hold h where h.seat_id = s.id and h.expires_at > now()
          )
        order by r.sort_order desc, s.position desc limit 1`,
      [salvo ?? null],
    )
    return row.rows[0].id
  }

  const anotarLiberacion = (seat: string, hace: string) =>
    db.query(
      `insert into public.audit_log
         (actor_id, action, entity, entity_id, before_json, after_json, created_at)
       values ($1, 'participant.remove', 'participant', 'bolsa',
               jsonb_build_object('name', 'Prueba Bolsa', 'seat', $2::text),
               '{"left":1}'::jsonb, now() - $3::interval)`,
      [A, seat, hace],
    )

  beforeAll(async () => {
    libre = await plazaLibre()
    antigua = await plazaLibre(libre)
    await anotarLiberacion(libre, '1 hour')
    await anotarLiberacion(antigua, '40 days')
  })

  it('enseña la plaza que acaba de quedar libre, sin quién la tenía', async () => {
    await as(C)
    const rows = await db.query<Record<string, unknown>>('select * from public.released_seats()')
    const encontrada = rows.rows.find((row) => row.seat_id === libre)

    expect(encontrada).toBeTruthy()
    expect(encontrada?.zone_name).toBe('Hombres')
    expect(String(encontrada?.row_label)).toMatch(/^Fila \d+$/)
    expect(typeof encontrada?.position).toBe('number')
    // Solo zona, fila, plaza y fecha: ni nombres ni correos de nadie.
    expect(Object.keys(encontrada ?? {}).sort()).toEqual([
      'position',
      'released_at',
      'row_label',
      'seat_id',
      'zone_name',
    ])
  })

  it('deja fuera lo liberado hace más de una semana', async () => {
    await as(C)
    const semana = await db.query<{ seat_id: string }>('select seat_id from public.released_seats()')
    expect(semana.rows.map((row) => row.seat_id)).not.toContain(antigua)

    const mes = await db.query<{ seat_id: string }>('select seat_id from public.released_seats(60)')
    expect(mes.rows.map((row) => row.seat_id)).toContain(antigua)
  })

  it('la quita en cuanto la plaza vuelve a estar ocupada o bloqueada', async () => {
    await as(A)
    await db.query(`select public.admin_block_seat($1::uuid, true, 'prueba bolsa')`, [libre])

    await as(C)
    const bloqueada = await db.query<{ seat_id: string }>('select seat_id from public.released_seats()')
    expect(bloqueada.rows.map((row) => row.seat_id)).not.toContain(libre)

    await as(A)
    await db.query(`select public.admin_block_seat($1::uuid, false, '')`, [libre])
    const otraVez = await db.query<{ seat_id: string }>(
      'select seat_id from public.released_seats() where seat_id = $1',
      [libre],
    )
    expect(otraVez.rows).toHaveLength(1)
  })

  it('no enseña al fallero las plazas de las filas que solo abre la comisión', async () => {
    const soloComision = (
      await db.query<{ id: string }>(
        `select s.id from public.seat s
           join public.seat_row r on r.id = s.row_id
           join public.zone z on z.id = r.zone_id
           join public.venue v on v.id = z.venue_id
          where z.slug = 'hombres' and v.slug = 'valencia' and r.sort_order = 10
            and not s.blocked
            and not exists (select 1 from public.participant p where p.seat_id = s.id)
            and not exists (
              select 1 from public.seat_hold h where h.seat_id = s.id and h.expires_at > now()
            )
          order by s.position limit 1`,
      )
    ).rows[0].id
    await anotarLiberacion(soloComision, '1 hour')

    await as(C)
    const fallero = await db.query<{ seat_id: string }>(
      'select seat_id from public.released_seats() where seat_id = $1',
      [soloComision],
    )
    expect(fallero.rows).toHaveLength(0)

    await as(A)
    const comision = await db.query<{ seat_id: string }>(
      'select seat_id from public.released_seats() where seat_id = $1',
      [soloComision],
    )
    expect(comision.rows).toHaveLength(1)
  })

  it('no la puede leer quien no tiene sesión', async () => {
    await db.exec('set role anon')
    await expectCode(() => db.query('select * from public.released_seats()'), '42501')
  })
})

describe('auditoría por código de resguardo', () => {
  // Una cuenta propia: las demás ya tienen su inscripción de otros bloques y
  // solo se puede confirmar una por cuenta.
  const E = '55555555-5555-4555-8555-555555555555'

  it('con el código se reconstruye apuntar, mover, liberar y anular', async () => {
    await db.exec('reset role')
    await db.query(
      `insert into auth.users (id, email, raw_user_meta_data)
       values ($1, 'codigo@falla.test', '{"full_name":"Eva Código"}'::jsonb)
       on conflict (id) do nothing`,
      [E],
    )
    await as(E)
    await db.query('select public.release_my_holds()')

    const libres = (
      await db.query<{ id: string }>(
        `select s.id from public.seat s
           join public.seat_row r on r.id = s.row_id
           join public.zone z on z.id = r.zone_id
           join public.venue v on v.id = z.venue_id
          where z.slug = 'mujeres' and v.slug = 'valencia' and not s.blocked
            and not exists (select 1 from public.participant p where p.seat_id = s.id)
          order by r.sort_order, s.position
          limit 3`,
      )
    ).rows.map((row) => row.id)
    expect(libres).toHaveLength(3)

    await hold([libres[0], libres[1]])
    const alta = await confirm(
      [libres[0], libres[1]],
      crypto.randomUUID(),
      people([libres[0], libres[1]], 'Código'),
    )
    const inscripcion = alta.rows[0].inscription_id
    const codigo = alta.rows[0].code
    expect(codigo).toMatch(/^LLI-2027-\d{4}$/)

    const gente = (
      await db.query<{ id: string }>(
        'select id from public.participant where inscription_id = $1 order by seat_id',
        [inscripcion],
      )
    ).rows.map((row) => row.id)
    expect(gente).toHaveLength(2)

    // La comisión mueve a una persona, quita a la otra y anula la inscripción.
    await as(A)
    await db.query('select public.admin_move_participant($1::uuid, $2::uuid)', [
      gente[1],
      libres[2],
    ])
    await db.query('select public.admin_remove_participant($1::uuid)', [gente[0]])
    await db.query('select public.admin_cancel_inscription($1::uuid)', [inscripcion])

    const filas = await db.query<{ action: string; entity: string; entity_id: string }>(
      'select action, entity, entity_id from public.admin_list_audit_pagina(null, null, $1)',
      // En minúsculas y con un espacio de más: el código se reconoce igual.
      [` ${codigo.toLowerCase()} `],
    )

    // Lo más reciente primero: anular, liberar, mover y apuntar.
    expect(filas.rows.map((row) => row.action)).toEqual([
      'inscription.cancel',
      'participant.remove',
      'participant.move',
      'inscription.create',
    ])

    // Todas las filas son de esta inscripción y de sus personas, no de otra.
    for (const fila of filas.rows) {
      if (fila.entity === 'inscription') expect(fila.entity_id).toBe(inscripcion)
      else expect(gente).toContain(fila.entity_id)
    }

    const ajeno = await db.query(
      'select id from public.admin_list_audit_pagina(null, null, $1)',
      ['LLI-2027-9999'],
    )
    expect(ajeno.rows).toHaveLength(0)
  })
})

describe('reglas de las dos ofrendas', () => {
  const H = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const I = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

  const libre = async (slug: string, venue: string) =>
    (
      await db.query<{ id: string }>(
        `select s.id from public.seat s
           join public.seat_row r on r.id = s.row_id
           join public.zone z on z.id = r.zone_id
           join public.venue v on v.id = z.venue_id
          where z.slug = $1 and v.slug = $2 and not s.blocked
            and not exists (select 1 from public.participant p where p.seat_id = s.id)
            and not exists (select 1 from public.seat_hold h where h.seat_id = s.id)
          order by r.sort_order, s.position
          limit 1`,
        [slug, venue],
      )
    ).rows[0].id

  const persona = (seatId: string, nombre: string, isFallero: boolean) =>
    JSON.stringify([
      {
        seat_id: seatId,
        first_name: nombre,
        last_name1: 'Tour',
        last_name2: null,
        is_holder: true,
        is_fallero: isFallero,
      },
    ])

  it('una cuenta puede apuntarse a las dos ofrendas y repetir nombre entre ellas', async () => {
    await db.exec(`
      insert into auth.users (id, email) values
        ('${H}', 'helena@falla.test'),
        ('${I}', 'ivan@falla.test')
      on conflict (id) do nothing;
    `)

    const val = await libre('carros', 'valencia')
    const bur = await libre('carros', 'burjassot')

    await as(H)
    await db.query('select public.release_my_holds()')
    await hold([val])
    const una = await confirm([val], crypto.randomUUID(), persona(val, 'Lucía', false))
    expect(una.rows[0].code).toMatch(/^LLI-2027-/)

    await db.query('select public.release_my_holds()')
    await hold([bur])
    const dos = await confirm([bur], crypto.randomUUID(), persona(bur, 'Lucía', true))
    expect(dos.rows[0].code).toMatch(/^LLI-2027-/)
    expect(dos.rows[0].code).not.toBe(una.rows[0].code)

    const guardados = await db.query<{ venue: string; is_fallero: boolean }>(
      `select v.slug as venue, p.is_fallero
         from public.participant p
         join public.inscription i on i.id = p.inscription_id
         join public.venue v on v.id = i.venue_id
        where i.user_id = $1
        order by v.slug`,
      [H],
    )
    expect(guardados.rows).toEqual([
      { venue: 'burjassot', is_fallero: true },
      { venue: 'valencia', is_fallero: false },
    ])

    // Otra cuenta no puede repetir ese nombre dentro de la misma ofrenda.
    const bur2 = await libre('carros', 'burjassot')
    await as(I)
    await db.query('select public.release_my_holds()')
    await hold([bur2])
    await expectCode(
      () => confirm([bur2], crypto.randomUUID(), persona(bur2, 'Lucía', true)),
      'duplicate_name',
    )
    await db.query('select public.release_my_holds()')
  })

  it('bloquea las dos últimas filas al fallero y las recalcula si se quita una', async () => {
    const ultima = await db.query<{ id: string }>(
      `select s.id from public.seat s
         join public.seat_row r on r.id = s.row_id
         join public.zone z on z.id = r.zone_id
         join public.venue v on v.id = z.venue_id
        where z.slug = 'mujeres' and v.slug = 'burjassot' and r.sort_order = 10
          and s.position = 1`,
    )
    await as(H)
    await expectCode(() => hold([ultima.rows[0].id]), 'admin_only_row')

    await as(A)
    await db.query('select public.release_my_holds()')
    const ok = await hold([ultima.rows[0].id])
    expect(ok.rows).toHaveLength(1)
    await db.query('select public.release_my_holds()')

    // La fila 8 pasa a ser de las dos últimas cuando se quita la 10.
    const fila8 = await db.query<{ seat: string; solo_admin: boolean }>(
      `select s.id as seat, public.admin_only_seat(s.id) as solo_admin
         from public.seat s
         join public.seat_row r on r.id = s.row_id
         join public.zone z on z.id = r.zone_id
         join public.venue v on v.id = z.venue_id
        where z.slug = 'mujeres' and v.slug = 'burjassot' and r.sort_order = 8
          and s.position = 1`,
    )
    expect(fila8.rows[0].solo_admin).toBe(false)
    const fila10 = (
      await db.query<{ id: string }>(
        `select r.id from public.seat_row r
           join public.zone z on z.id = r.zone_id
           join public.venue v on v.id = z.venue_id
          where z.slug = 'mujeres' and v.slug = 'burjassot' and r.sort_order = 10`,
      )
    ).rows[0].id
    await db.query('delete from public.seat where row_id = $1', [fila10])
    await db.query('delete from public.seat_row where id = $1', [fila10])
    const despues = await db.query<{ solo_admin: boolean }>(
      'select public.admin_only_seat($1::uuid) as solo_admin',
      [fila8.rows[0].seat],
    )
    expect(despues.rows[0].solo_admin).toBe(true)
  })

  it('la base rechaza por sí sola retener o asignar esas filas a un fallero', async () => {
    const ultima = (
      await db.query<{ id: string }>(
        `select s.id from public.seat s
           join public.seat_row r on r.id = s.row_id
           join public.zone z on z.id = r.zone_id
           join public.venue v on v.id = z.venue_id
          where z.slug = 'mujeres' and v.slug = 'valencia' and r.sort_order = 10
            and s.position = 1`,
      )
    ).rows[0].id

    await as(C)
    await expectCode(
      () =>
        db.query(
          `insert into public.seat_hold (seat_id, user_id, expires_at)
           values ($1, $2, now() + interval '10 minutes')`,
          [ultima, C],
        ),
      'admin_only_row',
    )

    const persona = (
      await db.query<{ id: string }>('select id from public.participant limit 1')
    ).rows[0].id
    await expectCode(
      () =>
        db.query('update public.participant set seat_id = $1 where id = $2', [
          ultima,
          persona,
        ]),
      'admin_only_row',
    )
  })

  it('solo la comisión puede abrir una plaza de sus filas para un fallero', async () => {
    const ultima = (
      await db.query<{ id: string }>(
        `select s.id from public.seat s
           join public.seat_row r on r.id = s.row_id
           join public.zone z on z.id = r.zone_id
           join public.venue v on v.id = z.venue_id
          where z.slug = 'mujeres' and v.slug = 'valencia' and r.sort_order = 10
            and s.position = 1`,
      )
    ).rows[0].id
    const normal = (
      await db.query<{ id: string }>(
        `select s.id from public.seat s
           join public.seat_row r on r.id = s.row_id
           join public.zone z on z.id = r.zone_id
           join public.venue v on v.id = z.venue_id
          where z.slug = 'mujeres' and v.slug = 'valencia' and r.sort_order = 1
            and s.position = 1`,
      )
    ).rows[0].id

    await as(H)
    await expectCode(
      () => db.query('select public.admin_release_seat($1::uuid, true)', [ultima]),
      'forbidden',
    )
    await expectCode(() => hold([ultima]), 'admin_only_row')

    await as(A)
    await db.query('select public.release_my_holds()')
    await db.query('select public.admin_release_seat($1::uuid, true)', [ultima])
    const abierta = await db.query<{ solo_admin: boolean; fila_comision: boolean }>(
      `select public.admin_only_seat($1::uuid) as solo_admin,
              public.commission_row_seat($1::uuid) as fila_comision`,
      [ultima],
    )
    expect(abierta.rows[0]).toEqual({ solo_admin: false, fila_comision: true })
    const vista = await db.query<{ admin_only: boolean; admin_released: boolean }>(
      'select admin_only, admin_released from public.seat_map where seat_id = $1',
      [ultima],
    )
    expect(vista.rows[0]).toEqual({ admin_only: true, admin_released: true })
    await expectCode(
      () => db.query('select public.admin_release_seat($1::uuid, true)', [normal]),
      'not_admin_only_seat',
    )

    await as(H)
    const ok = await hold([ultima])
    expect(ok.rows).toHaveLength(1)
    await db.query('select public.release_my_holds()')

    await as(A)
    await db.query('select public.admin_release_seat($1::uuid, false)', [ultima])
    await as(H)
    await expectCode(() => hold([ultima]), 'admin_only_row')

    await as(A)
    const rastro = await db.query<{ n: number }>(
      `select count(*)::int as n from public.audit_log
        where action = 'seat.admin_release' and entity_id = $1`,
      [ultima],
    )
    expect(rastro.rows[0].n).toBe(2)
  })
})

describe('resumen de plazas y auditoría por ofrenda', () => {
  it('cuenta como libres solo las plazas sin persona, bloqueo, retención ni reserva', async () => {
    await as(A)
    const nueva = await db.query<{ id: string }>(
      `insert into public.edition (year, title, status, hold_limit_per_hour)
       values (2031, 'Ensayo resumen', 'open', 50) returning id`,
    )
    const nuevaEdicion = nueva.rows[0].id
    const venue = await db.query<{ id: string }>(
      `insert into public.venue (edition_id, name, slug, sort_order)
       values ($1, 'Valencia', 'valencia', 1) returning id`,
      [nuevaEdicion],
    )
    const zona = await db.query<{ id: string }>(
      `insert into public.zone (edition_id, venue_id, name, slug, color_bg, color_fg, sort_order)
       values ($1, $2, 'Resumen', 'resumen', '#ffffff', '#000000', 1) returning id`,
      [nuevaEdicion, venue.rows[0].id],
    )
    const fila = await db.query<{ id: string }>(
      `insert into public.seat_row (zone_id, label, seat_count, sort_order)
       values ($1, 'Fila 1', 6, 1) returning id`,
      [zona.rows[0].id],
    )
    const plazas = (
      await db.query<{ id: string }>(
        `insert into public.seat (row_id, position)
         select $1, generate_series(1, 6) returning id`,
        [fila.rows[0].id],
      )
    ).rows.map((row) => row.id)

    const resumen = async () =>
      (
        await db.query<{ total: number; occupied: number; free: number }>(
          `select total, occupied, free
             from public.admin_seat_summary_por_edicion($1)
            where venue_slug = 'valencia' and zone_slug = 'resumen'`,
          [nuevaEdicion],
        )
      ).rows[0]

    expect(await resumen()).toMatchObject({ total: 6, occupied: 0, free: 6 })

    await db.query('select public.admin_block_seat($1::uuid, true, $2::text)', [plazas[0], 'Reservada'])
    expect(await resumen()).toMatchObject({ total: 6, occupied: 0, free: 5 })
    await db.query('select public.admin_block_seat($1::uuid, false, $2::text)', [plazas[0], ''])
    expect(await resumen()).toMatchObject({ total: 6, occupied: 0, free: 6 })

    await db.query('select public.release_my_holds()')
    await db.query('select * from public.hold_seats($1::uuid[], $2::uuid)', [[plazas[1]], nuevaEdicion])
    expect(await resumen()).toMatchObject({ total: 6, occupied: 0, free: 5 })
    await db.query('select public.release_my_holds()')
    expect(await resumen()).toMatchObject({ total: 6, occupied: 0, free: 6 })

    await db.query('select public.admin_reserve_row($1::uuid, $2::text)', [
      fila.rows[0].id,
      'Familia de honor',
    ])
    expect(await resumen()).toMatchObject({ total: 6, occupied: 0, free: 0 })
    await db.query('select public.admin_reserve_row($1::uuid, null::text)', [fila.rows[0].id])
    expect(await resumen()).toMatchObject({ total: 6, occupied: 0, free: 6 })

    const alta = await db.query<{ inscription_id: string }>(
      'select * from public.admin_create_assisted_inscription($1::uuid[], $2::jsonb, $3::uuid, $4::uuid)',
      [[plazas[2]], people([plazas[2]], 'Resumen'), nuevaEdicion, crypto.randomUUID()],
    )
    expect(await resumen()).toMatchObject({ total: 6, occupied: 1, free: 5 })

    await db.query('select public.admin_cancel_inscription($1::uuid)', [
      alta.rows[0].inscription_id,
    ])
    await db.query('delete from public.inscription where id = $1', [alta.rows[0].inscription_id])
    await db.query('delete from public.seat where row_id = $1', [fila.rows[0].id])
    await db.query('delete from public.seat_row where id = $1', [fila.rows[0].id])
    await db.query('delete from public.zone where id = $1', [zona.rows[0].id])
    await db.query('delete from public.venue where id = $1', [venue.rows[0].id])
    await db.query('delete from public.edition where id = $1', [nuevaEdicion])
  })

  it('resume las plazas ocupadas y libres de cada ofrenda y bloque', async () => {
    await as(A)
    const rows = await db.query<{
      venue_slug: string
      zone_slug: string
      total: number
      occupied: number
      free: number
    }>('select * from public.admin_seat_summary_por_edicion($1)', [edition])

    expect(rows.rows.filter((row) => row.venue_slug === 'valencia')).toHaveLength(7)
    expect(rows.rows.filter((row) => row.venue_slug === 'burjassot')).toHaveLength(7)
    for (const row of rows.rows) {
      expect(row.total).toBeGreaterThan(0)
      expect(row.occupied).toBeGreaterThanOrEqual(0)
      expect(row.free).toBeGreaterThanOrEqual(0)
      expect(row.occupied + row.free).toBeLessThanOrEqual(row.total)
    }

    // La función sin argumentos resume la edición abierta.
    const abierta = await db.query<{ venue_slug: string }>('select * from public.admin_seat_summary()')
    expect(abierta.rows.length).toBeGreaterThan(0)

    await as(C)
    await expectCode(() => db.query('select * from public.admin_seat_summary()'), 'LL403')
    await expectCode(
      () => db.query('select * from public.admin_seat_summary_por_edicion($1)', [edition]),
      'LL403',
    )
  })

  it('filtra la auditoría por la ofrenda de las plazas citadas', async () => {
    const valencia = (await seatsOf('carros', 'valencia')).rows[0].id
    const burjassot = (await seatsOf('carros', 'burjassot')).rows[0].id
    await db.query(
      `insert into public.audit_log
         (actor_id, action, entity, entity_id, before_json, after_json, created_at)
       values ($1, 'participant.move', 'participant', 'ofr-valencia',
               jsonb_build_object('seat', $2::text), '{"left":1}'::jsonb, '2026-12-03T12:00:00Z'),
              ($1, 'participant.move', 'participant', 'ofr-burjassot',
               jsonb_build_object('seat', $3::text), '{"left":1}'::jsonb, '2026-12-03T12:01:00Z')`,
      [A, valencia, burjassot],
    )

    await as(A)
    const deValencia = await db.query<{ entity_id: string }>(
      `select entity_id from public.admin_list_audit_pagina_ofrenda(
         null, null, null, 200, null, null, null, 'valencia')
        where entity_id in ('ofr-valencia', 'ofr-burjassot')`,
    )
    expect(deValencia.rows.map((row) => row.entity_id)).toEqual(['ofr-valencia'])

    const deBurjassot = await db.query<{ entity_id: string }>(
      `select entity_id from public.admin_list_audit_pagina_ofrenda(
         null, null, null, 200, null, null, null, 'burjassot')
        where entity_id in ('ofr-valencia', 'ofr-burjassot')`,
    )
    expect(deBurjassot.rows.map((row) => row.entity_id)).toEqual(['ofr-burjassot'])

    // Un cambio de nombre guarda la inscripción, no la plaza. Aunque la persona
    // ya no exista, su ofrenda se conoce por esa inscripción.
    const inscripcionValencia = (
      await db.query<{ id: string }>(
        `select i.id from public.inscription i
           join public.venue v on v.id = i.venue_id
          where v.slug = 'valencia'
          limit 1`,
      )
    ).rows[0].id
    await db.query(
      `insert into public.audit_log
         (actor_id, action, entity, entity_id, before_json, after_json, created_at)
       values ($1, 'participant.rename', 'participant', 'persona-ya-quitada',
               jsonb_build_object('first', 'Ana', 'inscription', $2::text),
               '{"first":"Ane"}'::jsonb, '2026-12-03T12:02:00Z')`,
      [A, inscripcionValencia],
    )
    const renameValencia = await db.query<{ entity_id: string }>(
      `select entity_id from public.admin_list_audit_pagina_ofrenda(
         null, null, null, 200, null, null, null, 'valencia')
        where entity_id = 'persona-ya-quitada'`,
    )
    expect(renameValencia.rows.map((row) => row.entity_id)).toEqual(['persona-ya-quitada'])
    const renameBurjassot = await db.query<{ entity_id: string }>(
      `select entity_id from public.admin_list_audit_pagina_ofrenda(
         null, null, null, 200, null, null, null, 'burjassot')
        where entity_id = 'persona-ya-quitada'`,
    )
    expect(renameBurjassot.rows).toHaveLength(0)

    // Con texto y ofrenda a la vez también filtra.
    const conTexto = await db.query<{ entity_id: string }>(
      `select entity_id from public.admin_list_audit_pagina_ofrenda(
         null, null, 'carros', 200, null, null, null, 'burjassot')
        where entity_id in ('ofr-valencia', 'ofr-burjassot')`,
    )
    expect(conTexto.rows.map((row) => row.entity_id)).toEqual(['ofr-burjassot'])

    await as(C)
    await expectCode(
      () => db.query(`select * from public.admin_list_audit_pagina_ofrenda(null, null, null, 200, null, null, null, 'valencia')`),
      'LL403',
    )
  })
})

describe('autoservicio de cambios y anulación con plazo', () => {
  const E = '55555555-5555-4555-8555-555555555555'
  let miInscripcion = ''
  let persona = ''
  let plazaVieja = ''
  let plazaNueva = ''

  const libresValencia = async (limite: number) =>
    (
      await db.query<{ id: string }>(
        `select s.id from public.seat s
           join public.seat_row r on r.id = s.row_id
           join public.zone z on z.id = r.zone_id
           join public.venue v on v.id = z.venue_id
          where z.slug = 'carros' and v.slug = 'valencia' and not s.blocked
            and s.reserved_for is null
            and not exists (select 1 from public.participant p where p.seat_id = s.id)
          order by r.sort_order, s.position
          limit $1`,
        [limite],
      )
    ).rows.map((row) => row.id)

  it('prepara una inscripción de Eva para probar el autoservicio', async () => {
    await db.exec(`
      insert into auth.users (id, email, raw_user_meta_data)
      values ('${E}', 'eva@falla.test', '{"full_name":"Eva"}'::jsonb)
      on conflict (id) do nothing;
    `)
    await as(E)
    const libres = await libresValencia(2)
    expect(libres).toHaveLength(2)
    ;[plazaVieja, plazaNueva] = libres
    await hold([plazaVieja])
    const res = await confirm([plazaVieja], crypto.randomUUID(), people([plazaVieja], 'Eva'))
    miInscripcion = res.rows[0].inscription_id
    persona = (
      await db.query<{ id: string }>(
        'select id from public.participant where inscription_id = $1',
        [miInscripcion],
      )
    ).rows[0].id
  })

  it('cambia a una persona a otra plaza libre y lo anota en la auditoría', async () => {
    await as(E)
    await db.query('select public.change_my_seat($1::uuid, $2::uuid)', [persona, plazaNueva])

    const vieja = await db.query('select 1 from public.participant where seat_id = $1', [plazaVieja])
    expect(vieja.rows).toHaveLength(0)
    const nueva = await db.query('select 1 from public.participant where seat_id = $1', [plazaNueva])
    expect(nueva.rows).toHaveLength(1)

    const audit = await db.query<{ before: { seat: string }; after: { seat: string } }>(
      `select before_json as before, after_json as after from public.audit_log
        where action = 'participant.move_self' order by id desc limit 1`,
    )
    expect(audit.rows[0].before.seat).toBe(plazaVieja)
    expect(audit.rows[0].after.seat).toBe(plazaNueva)
  })

  it('no deja tocar la inscripción de otra cuenta ni cambiar a otra ofrenda', async () => {
    await as(B)
    await expectCode(
      () => db.query('select public.change_my_seat($1::uuid, $2::uuid)', [persona, plazaVieja]),
      'participant_not_found',
    )
    await expectCode(
      () => db.query('select public.cancel_my_inscription($1::uuid)', [miInscripcion]),
      'inscription_not_found',
    )

    await as(E)
    const otraOfrenda = (
      await db.query<{ id: string }>(
        `select s.id from public.seat s
           join public.seat_row r on r.id = s.row_id
           join public.zone z on z.id = r.zone_id
           join public.venue v on v.id = z.venue_id
          where z.slug = 'carros' and v.slug = 'burjassot' and not s.blocked
            and s.reserved_for is null
            and not exists (select 1 from public.participant p where p.seat_id = s.id)
          order by r.sort_order, s.position limit 1`,
      )
    ).rows[0].id
    await expectCode(
      () => db.query('select public.change_my_seat($1::uuid, $2::uuid)', [persona, otraOfrenda]),
      'cross_venue',
    )
  })

  it('respeta el plazo para cambiar, liberar y anular', async () => {
    await as(E)
    await expectCode(
      () => db.query('select public.admin_set_change_deadline($1::uuid, now() - interval \'1 minute\')', [edition]),
      'LL403',
    )
    await as(A)
    await db.query('select public.admin_set_change_deadline($1::uuid, $2::timestamptz)', [
      edition,
      null,
    ])
    await db.query('select public.admin_set_change_deadline($1::uuid, now() - interval \'1 minute\')', [
      edition,
    ])

    await as(E)
    await expectCode(
      () => db.query('select public.change_my_seat($1::uuid, $2::uuid)', [persona, plazaVieja]),
      'self_service_closed',
    )
    await expectCode(
      () => db.query('select public.cancel_my_inscription($1::uuid)', [miInscripcion]),
      'self_service_closed',
    )
    await expectCode(
      () => db.query('select public.remove_my_participant($1::uuid)', [persona]),
      'self_service_closed',
    )

    await as(A)
    await db.query('select public.admin_set_change_deadline($1::uuid, now() + interval \'1 day\')', [
      edition,
    ])
    const auditPlazo = await db.query<{ n: number }>(
      "select count(*)::int as n from public.audit_log where action = 'edition.change_deadline'",
    )
    expect(auditPlazo.rows[0].n).toBeGreaterThanOrEqual(3)

    await as(E)
    await db.query('select public.cancel_my_inscription($1::uuid)', [miInscripcion])
    const estado = await db.query<{ status: string }>(
      'select status from public.inscription where id = $1',
      [miInscripcion],
    )
    expect(estado.rows[0].status).toBe('cancelled')
    const quedan = await db.query<{ n: number }>(
      'select count(*)::int as n from public.participant where inscription_id = $1',
      [miInscripcion],
    )
    expect(quedan.rows[0].n).toBe(0)
    const auditAnular = await db.query<{ n: number }>(
      "select count(*)::int as n from public.audit_log where action = 'inscription.cancel_self'",
    )
    expect(auditAnular.rows[0].n).toBe(1)

    await db.query('update public.edition set change_deadline = null where id = $1', [edition])
  })

  it('no deja mezclar bloques al cambiar de plaza si la edición exige una sola zona', async () => {
    const F = '66666666-6666-4666-8666-666666666666'
    await db.exec(`
      insert into auth.users (id, email, raw_user_meta_data)
      values ('${F}', 'fran@falla.test', '{"full_name":"Fran"}'::jsonb)
      on conflict (id) do nothing;
    `)
    await as(F)
    const libres = await libresValencia(2)
    expect(libres).toHaveLength(2)
    await hold(libres)
    const res = await confirm(libres, crypto.randomUUID(), people(libres, 'Fran'))
    const inscripcion = res.rows[0].inscription_id
    const persona = (
      await db.query<{ id: string }>(
        'select id from public.participant where inscription_id = $1 order by id limit 1',
        [inscripcion],
      )
    ).rows[0].id
    const otroBloque = (
      await db.query<{ id: string }>(
        `select s.id from public.seat s
           join public.seat_row r on r.id = s.row_id
           join public.zone z on z.id = r.zone_id
           join public.venue v on v.id = z.venue_id
          where z.slug = 'ninas' and v.slug = 'valencia' and not s.blocked
            and s.reserved_for is null
            and not exists (select 1 from public.participant p where p.seat_id = s.id)
          order by r.sort_order, s.position limit 1`,
      )
    ).rows[0].id

    await as(A)
    await db.query('update public.edition set same_zone_rule = true where id = $1', [edition])
    await as(F)
    await expectCode(
      () =>
        db.query('select public.change_my_seat($1::uuid, $2::uuid)', [persona, otroBloque]),
      'cross_zone',
    )

    await as(A)
    await db.query('update public.edition set same_zone_rule = false where id = $1', [edition])
    await as(F)
    await db.query('select public.change_my_seat($1::uuid, $2::uuid)', [persona, otroBloque])
    const nueva = await db.query('select 1 from public.participant where seat_id = $1', [
      otroBloque,
    ])
    expect(nueva.rows).toHaveLength(1)
  })
})

describe('las migraciones', () => {
  it('no falta ninguna: los números van del 0001 al último, sin saltos', () => {
    const numeros = migraciones().map((file) => Number(file.match(/(\d{4})_[^\\/]*$/)?.[1]))
    expect(numeros.length).toBeGreaterThan(0)
    expect(numeros).toEqual(numeros.map((_, index) => index + 1))
  })

  it('todas traen SQL y existe la migración donde entra el seed', () => {
    for (const file of migraciones()) {
      expect(readMigration(file).trim().length, file).toBeGreaterThan(0)
    }
    expect(migraciones().some((file) => file.endsWith(SEED_TRAS))).toBe(true)
  })
})
