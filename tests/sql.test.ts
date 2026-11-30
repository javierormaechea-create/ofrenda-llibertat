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
  await db.exec(read('supabase/seed.sql'))

  await db.exec(`
    insert into auth.users (id, email, raw_user_meta_data) values
      ('${A}', 'ana@falla.test', '{"full_name":"Ana Ferrer"}'::jsonb),
      ('${B}', 'bruno@falla.test', '{"full_name":"Bruno Sanz"}'::jsonb),
      ('${C}', 'carla@falla.test', '{"full_name":"Carla Mir"}'::jsonb);
  `)

  const ed = await db.query<{ id: string }>('select id from public.edition where year = 2027')
  edition = ed.rows[0].id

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

describe('administración', () => {
  it('un fallero no puede tocar el plano', async () => {
    await as(A)
    await expectCode(
      () => db.query('select public.admin_set_row_seats($1::uuid, $2::int)', [rowId, 5]),
      'LL403',
    )
  })

  it('no reduce una fila si la plaza a quitar está ocupada', async () => {
    await db.exec(`update public.profile set role = 'admin' where id = '${A}'`)
    await as(A)
    await expectCode(
      () => db.query('select public.admin_set_row_seats($1::uuid, $2::int)', [rowId, 1]),
      'LL422',
    )
    await db.query('select public.admin_set_row_seats($1::uuid, $2::int)', [rowId, 5])
    const n = await db.query<{ n: number }>(
      'select count(*)::int as n from public.seat where row_id = $1',
      [rowId],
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
