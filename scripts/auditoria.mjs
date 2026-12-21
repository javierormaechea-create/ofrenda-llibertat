// Auditoría de extremo a extremo contra el proyecto real de Supabase.
//
// Recorre lo que hace un fallero de verdad (alta, elegir plazas, confirmar,
// consultar su inscripción, pedir un cambio) y lo que hace la administración
// (listar, corregir, mover, bloquear, resolver, anular), con la clave anónima
// real y las mismas llamadas que hace la web. Limpia todo lo que crea.
//
//   node scripts/auditoria.mjs
//
// Las pruebas de `npm test` cubren el SQL; esto cubre el camino que recorre la
// persona, que es donde se escapó el fallo del acceso.

import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'

const REF = 'ldwuxloszrvmqfeotcim'
const env = readFileSync('.env', 'utf8')
const pick = (name) => env.match(new RegExp(`^${name}=(.*)$`, 'm'))?.[1]?.trim()
const url = pick('VITE_SUPABASE_URL')
const anonKey = pick('VITE_SUPABASE_ANON_KEY')
if (!url || !anonKey) {
  console.error('Faltan VITE_SUPABASE_URL o VITE_SUPABASE_ANON_KEY en .env')
  process.exit(1)
}

const token = readFileSync('secrets/supabase.token', 'utf8').trim()

let failures = 0

/** El día de Valencia, como AAAA-MM-DD, igual que el resto de fechas de la app. */
const diaDeValencia = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date())

async function sql(query, params = []) {
  // La Management API no acepta parámetros: se interpola solo lo que genera
  // este script (correos y UUID), nunca texto de fuera.
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, params }),
  })
  if (!res.ok) throw new Error(`SQL ${res.status}: ${(await res.text()).slice(0, 300)}`)
  return res.json()
}

/** Configuración de Auth del proyecto, sin leer secretos. */
async function authConfig() {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/config/auth`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) throw new Error(`config/auth ${res.status}`)
  return res.json()
}

/**
 * Modo `--solo-lectura`: no crea nada, solo comprueba que el proyecto está como
 * debe. Sirve para pasarlo en producción antes de abrir las inscripciones.
 */
async function auditReadOnly() {
  const [state] = await sql(`
    select
      (select count(*)::int from public.edition where status = 'open') as ediciones_abiertas,
      (select count(*)::int from public.venue v
         join public.edition e on e.id = v.edition_id and e.status = 'open') as ofrendas,
      (select count(*)::int from public.seat s
         join public.seat_row r on r.id = s.row_id
         join public.zone z on z.id = r.zone_id
         join public.edition e on e.id = z.edition_id and e.status = 'open') as plazas,
      (select count(*)::int from public.seat_row r
         join public.zone z on z.id = r.zone_id
         join public.edition e on e.id = z.edition_id and e.status = 'open') as filas,
      (select count(*)::int from public.zone z
         join public.edition e on e.id = z.edition_id and e.status = 'open') as zonas,
      (select count(*)::int from public.participant) as personas,
      (select count(*)::int from public.inscription where status = 'confirmed') as inscripciones,
      (select count(*)::int from pg_class
        where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity) as tablas_sin_rls,
      (select count(*)::int from pg_class
        where relnamespace = 'public'::regnamespace and relname in ('member_allowlist','access_request')) as tablas_lista,
      (select count(*)::int from pg_proc
        where pronamespace = 'public'::regnamespace
          and proname in ('hold_seats','confirm_inscription','my_data','release_my_holds')) as funciones_clave,
      (select count(*)::int from public.seat_row r
         join public.zone z on z.id = r.zone_id
         join public.edition e on e.id = z.edition_id and e.status = 'open'
        where r.seat_count <> z.seats_per_row or r.seat_count not in (6, 8)) as filas_fuera_de_norma,
      (select count(*)::int from public.zone z
         join public.edition e on e.id = z.edition_id and e.status = 'open'
        where z.slug in ('mujeres','hombres') and z.admin_only_last_rows = 2) as zonas_reservadas
  `)

  check('una edición abierta', state.ediciones_abiertas === 1, String(state.ediciones_abiertas))
  check('dos ofrendas (Valencia y Burjassot)', state.ofrendas === 2, String(state.ofrendas))
  check('14 bloques (7 por ofrenda)', state.zonas === 14, String(state.zonas))
  check('880 plazas repartidas', state.plazas === 880, String(state.plazas))
  check('140 filas en el plano', state.filas === 140, String(state.filas))
  check('filas de 6 u 8 plazas (Familias 8)', state.filas_fuera_de_norma === 0, String(state.filas_fuera_de_norma))
  check('últimas 2 filas de Mujeres y Hombres reservadas', state.zonas_reservadas === 4, String(state.zonas_reservadas))
  check('RLS en todas las tablas', state.tablas_sin_rls === 0, String(state.tablas_sin_rls))
  check('sin restos de la lista de acceso', state.tablas_lista === 0, String(state.tablas_lista))
  check('funciones clave presentes', state.funciones_clave === 4, String(state.funciones_clave))
  console.log(`INFO  ${state.inscripciones} inscripciones · ${state.personas} personas inscritas`)

  const auth = await authConfig()
  const warnings = []
  if (!auth.smtp_host) warnings.push('sin SMTP: no salen correos de confirmación ni de recuperación')
  if (auth.mailer_autoconfirm) warnings.push('alta sin confirmar el correo: cualquiera puede usar el de otra persona')
  if (!auth.security_captcha_enabled) warnings.push('sin captcha: un script puede crear cuentas en serie')
  if (auth.rate_limit_email_sent <= 2) warnings.push('límite de 2 correos/hora (proveedor interno de Supabase)')
  if (!auth.external_google_enabled) warnings.push('Google desactivado')
  // Los avisos no son fallos de la app: son ajustes que dependen de cuentas
  // externas (SMTP, captcha). Se listan para que la lista de apertura sea real.
  for (const warning of warnings) console.log(`AVISO ${warning}`)
  if (warnings.length === 0) console.log('OK    configuración de acceso completa')
}

if (process.argv.includes('--solo-lectura')) {
  try {
    await auditReadOnly()
  } catch (error) {
    console.error('La comprobación se ha cortado:', error.message)
    failures += 1
  }
  console.log(failures === 0 ? '\nCOMPROBACIÓN DE PRODUCCIÓN OK' : `\nCOMPROBACIÓN CON ${failures} FALLO(S)`)
  process.exit(failures === 0 ? 0 : 1)
}

const stamp = Date.now()
const emailA = `auditoria.a.${stamp}@example.com`
const emailB = `auditoria.b.${stamp}@example.com`
const emailC = `auditoria.c.${stamp}@example.com`
const password = 'Auditoria123!'

function check(name, ok, detail = '') {
  console.log(`${ok ? 'OK   ' : 'FALLO'} ${name}${detail && !ok ? ` → ${detail}` : ''}`)
  if (!ok) failures += 1
}

function client() {
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}

const seats = []
let inicial = {
  inscripciones_totales: 0,
  integrantes_totales: 0,
  retenciones_totales: 0,
  plazas_ocupadas: 0,
}
let edition = ''
let inscriptionId = ''
let participantIds = []
let adminSeat = ''
let assistedInscription = ''

async function cleanup() {
  const emails = `'${emailA}', '${emailB}', '${emailC}'`
  try {
    await sql(`
      delete from public.participant where inscription_id = '${assistedInscription || '00000000-0000-0000-0000-000000000000'}';
      delete from public.inscription where id = '${assistedInscription || '00000000-0000-0000-0000-000000000000'}';
      delete from public.change_request where user_id in (select id from public.profile where email in (${emails}));
      delete from public.participant where inscription_id in (select i.id from public.inscription i join public.profile p on p.id = i.user_id where p.email in (${emails}));
      delete from public.inscription where user_id in (select id from public.profile where email in (${emails}));
      delete from public.audit_log where actor_id in (select id from public.profile where email in (${emails}));
      delete from public.seat_hold where user_id in (select id from public.profile where email in (${emails}));
      update public.seat set blocked = false, block_reason = null where id = '${adminSeat || '00000000-0000-0000-0000-000000000000'}';
      delete from auth.users where email in (${emails});
    `)
  } catch (error) {
    console.error('Limpieza incompleta:', error.message)
    failures += 1
  }
}

try {
  // Recuento de partida: la auditoría debe dejar la base como estaba, no
  // vacía. Así sigue sirviendo con falleros reales ya inscritos.
  ;[inicial] = await sql(`
    select
      (select count(*)::int from public.inscription) as inscripciones_totales,
      (select count(*)::int from public.participant) as integrantes_totales,
      (select count(*)::int from public.seat_hold where expires_at > now()) as retenciones_totales,
      (select count(*)::int from public.seat s
        where exists (select 1 from public.participant p where p.seat_id = s.id)) as plazas_ocupadas
  `)
  console.log(
    `INFO  recuento inicial: ${inicial.inscripciones_totales} inscripciones, ` +
      `${inicial.integrantes_totales} integrantes, ${inicial.retenciones_totales} retenciones, ` +
      `${inicial.plazas_ocupadas} plazas ocupadas`,
  )

  // ---------------------------------------------------------------- alta
  const a = client()
  const signUp = await a.auth.signUp({
    email: emailA,
    password,
    options: { data: { full_name: 'Auditoría A' } },
  })
  check('alta con correo nuevo', !signUp.error && Boolean(signUp.data.session), signUp.error?.message)
  const uidA = signUp.data.user?.id ?? ''
  const profileA = await a.from('profile').select('full_name, role').eq('id', uidA).maybeSingle()
  check(
    'perfil creado con su nombre',
    profileA.data?.full_name === 'Auditoría A' && profileA.data?.role === 'fallero',
    JSON.stringify(profileA.data ?? profileA.error),
  )

  // ------------------------------------------------------------- el plano
  const editionRow = await a.from('edition').select('*').order('year', { ascending: false })
  const openEdition = (editionRow.data ?? []).find((row) => row.status === 'open')
  check('hay edición abierta', Boolean(openEdition), editionRow.error?.message)
  edition = openEdition?.id ?? ''

  const map = await a
    .from('seat_map')
    .select('*')
    .eq('edition_id', edition)
    .order('zone_order')
  const allSeats = map.data ?? []
  check('el plano se lee entero', allSeats.length === 880, `${allSeats.length} plazas`)

  const free = allSeats.filter(
    (seat) =>
      seat.venue_slug === 'valencia' && !seat.participant_id && !seat.blocked && !seat.hold_user_id,
  )
  // La auditoría no exige el plano vacío: solo que queden plazas suficientes
  // para sus propias pruebas (2 + 6 + 2 y algún margen).
  check('hay plazas libres para la auditoría', free.length >= 12, `${free.length} libres`)
  const byRow = new Map()
  for (const seat of free) {
    if (seat.zone_slug !== 'familias' || seat.venue_slug !== 'valencia') continue
    const list = byRow.get(seat.row_id) ?? []
    list.push(seat)
    byRow.set(seat.row_id, list)
  }
  const row = [...byRow.values()].find((list) => list.length >= 2) ?? []
  seats.push(row[0]?.seat_id, row[1]?.seat_id)
  check('hay dos plazas libres en la misma fila', seats.every(Boolean))

  // --------------------------------------------------------- reservar
  const held = await a.rpc('hold_seats', { p_seat_ids: seats, p_edition: edition })
  check('retener dos plazas', !held.error && held.data?.length === 2, held.error?.message)

  // --------------------------------------------------------- confirmar
  const key = crypto.randomUUID()
  const confirmed = await a.rpc('confirm_inscription', {
    p_seat_ids: seats,
    p_people: seats.map((seat_id, index) => ({
      seat_id,
      first_name: index === 0 ? 'Auditoría' : 'Acompañante',
      last_name1: 'Prueba',
      last_name2: null,
      is_holder: index === 0,
    })),
    p_edition: edition,
    p_key: key,
  })
  check(
    'confirmar la inscripción y obtener resguardo',
    !confirmed.error && /^LLI-\d{4}-\d{4}$/.test(confirmed.data?.[0]?.code ?? ''),
    confirmed.error?.message,
  )
  inscriptionId = confirmed.data?.[0]?.inscription_id ?? ''

  // Idempotencia: el mismo botón dos veces no duplica.
  const again = await a.rpc('confirm_inscription', {
    p_seat_ids: seats,
    p_people: seats.map((seat_id, index) => ({
      seat_id,
      first_name: index === 0 ? 'Auditoría' : 'Acompañante',
      last_name1: 'Prueba',
      last_name2: null,
      is_holder: index === 0,
    })),
    p_edition: edition,
    p_key: key,
  })
  check(
    'reintentar con la misma clave no duplica',
    again.data?.[0]?.inscription_id === inscriptionId,
    again.error?.message,
  )

  // ------------------------------------------------ lo que ve el fallero
  const mine = await a
    .from('inscription')
    .select(
      'id, code, created_at, zone:zone_id(name), participant(id, first_name, last_name1, seat:seat_id(position, seat_row:row_id(label)))',
    )
    .eq('user_id', uidA)
    .eq('status', 'confirmed')
    .maybeSingle()
  check(
    '«Mi inscripción» devuelve la suya con sus personas',
    !mine.error && mine.data?.participant?.length === 2,
    mine.error?.message ?? JSON.stringify(mine.data),
  )
  participantIds = (mine.data?.participant ?? []).map((p) => p.id)

  // ------------------------- cada cuenta quita solo sus propias plazas
  const c = client()
  const signUpC = await c.auth.signUp({
    email: emailC,
    password,
    options: { data: { full_name: 'Auditoría C' } },
  })
  check('alta de una tercera cuenta', !signUpC.error && Boolean(signUpC.data.session), signUpC.error?.message)

  const steal = await c.rpc('remove_my_participant', { p_participant: participantIds[0] })
  check(
    'un fallero no puede quitar la plaza de otra cuenta',
    steal.error?.code === 'LL422',
    steal.error?.message ?? 'no falló',
  )
  const stillOwned = await c.from('participant').select('id').eq('id', participantIds[0])
  check('la plaza ajena sigue ocupada', (stillOwned.data ?? []).length === 1)

  // Su propia plaza sí puede liberarla.
  const cSeat = free.find((seat) => !seats.includes(seat.seat_id) && seat.zone_slug === 'familias')
  if (cSeat) {
    await c.rpc('hold_seats', { p_seat_ids: [cSeat.seat_id], p_edition: edition })
    const cConfirm = await c.rpc('confirm_inscription', {
      p_seat_ids: [cSeat.seat_id],
      p_people: [
        {
          seat_id: cSeat.seat_id,
          first_name: 'Auditoría',
          last_name1: 'C',
          last_name2: null,
          is_holder: true,
        },
      ],
      p_edition: edition,
      p_key: crypto.randomUUID(),
    })
    check('una cuenta normal confirma su propia plaza', !cConfirm.error, cConfirm.error?.message)

    const cPerson = await c
      .from('participant')
      .select('id')
      .eq('inscription_id', cConfirm.data?.[0]?.inscription_id ?? '')
      .maybeSingle()
    const cRemove = await c.rpc('remove_my_participant', { p_participant: cPerson.data?.id })
    check('quitar una plaza propia', !cRemove.error, cRemove.error?.message)

    const cFreed = await c.from('participant').select('id').eq('seat_id', cSeat.seat_id)
    check('su plaza queda libre', (cFreed.data ?? []).length === 0)
  }
  await c.auth.signOut()

  const afterMap = await a.from('seat_map').select('*').eq('edition_id', edition)
  const taken = (afterMap.data ?? []).filter((seat) => seats.includes(seat.seat_id) && seat.participant_id)
  check('el plano marca las plazas como ocupadas', taken.length === 2)

  const data = await a.rpc('my_data')
  check(
    'descargar mis datos (RGPD)',
    !data.error && JSON.stringify(data.data ?? {}).includes(emailA),
    data.error?.message,
  )

  const change = await a.rpc('create_change_request', {
    p_inscription: inscriptionId,
    p_message: 'Auditoría: quiero cambiar un apellido',
  })
  check('pedir un cambio', !change.error, change.error?.message)

  // Retener otra plaza estando ya inscrito está permitido; lo que no puede
  // pasar es confirmar una segunda inscripción.
  const extraSeat = free.find(
    (seat) => seat.zone_slug === 'familias' && !seats.includes(seat.seat_id),
  )
  const second = await a.rpc('hold_seats', {
    p_seat_ids: [extraSeat?.seat_id],
    p_edition: edition,
  })
  check('retener otra plaza no rompe nada', !second.error, second.error?.message)

  const secondConfirm = await a.rpc('confirm_inscription', {
    p_seat_ids: [extraSeat?.seat_id],
    p_people: [
      {
        seat_id: extraSeat?.seat_id,
        first_name: 'Otra',
        last_name1: 'Prueba',
        last_name2: null,
        is_holder: true,
      },
    ],
    p_edition: edition,
    p_key: crypto.randomUUID(),
  })
  check(
    'no deja una segunda inscripción',
    secondConfirm.error?.code === 'LL409',
    secondConfirm.error?.message ?? 'no falló',
  )
  await a.rpc('release_my_holds')

  // ------------------------------------------------------------- sesión
  await a.auth.signOut()
  const b = client()
  const signIn = await b.auth.signInWithPassword({ email: emailA, password })
  check('volver a entrar con la contraseña', !signIn.error, signIn.error?.message)

  const other = await b.from('inscription').select('id').neq('user_id', uidA)
  check('un fallero no ve inscripciones ajenas', (other.data ?? []).length === 0)

  const forbidden = await b.rpc('admin_list_users')
  check(
    'un fallero no puede usar el panel',
    Boolean(forbidden.error) && forbidden.error.code === 'LL403',
    forbidden.error?.message ?? 'no falló',
  )

  // -------------------------------------------------------- administración
  await sql(`update public.profile set role = 'admin' where email = '${emailA}'`)
  const admin = b
  const users = await admin.rpc('admin_list_users')
  check('el panel lista las cuentas', !users.error && (users.data ?? []).length >= 2, users.error?.message)

  const inscriptions = await admin
    .from('inscription')
    .select('id, code, status, user:user_id(full_name, email), participant(id, first_name, seat_id)')
    .eq('id', inscriptionId)
  check('el panel lista la inscripción', !inscriptions.error && inscriptions.data?.length === 1)

  const requests = await admin.rpc('admin_list_change_requests')
  const request = (requests.data ?? []).find((row) => row.inscription_code === mine.data?.code)
  check('el panel ve la solicitud de cambio', Boolean(request), requests.error?.message)
  if (request) {
    const resolved = await admin.rpc('admin_resolve_change_request', {
      p_id: request.id,
      p_status: 'done',
    })
    check('resolver la solicitud', !resolved.error, resolved.error?.message)
  }

  if (participantIds[0]) {
    const edited = await admin.rpc('admin_update_participant', {
      p_participant: participantIds[0],
      p_first: 'Corregida',
      p_last1: 'Prueba',
      p_last2: '',
    })
    check('corregir un nombre', !edited.error, edited.error?.message)
    const name = await admin.from('participant').select('first_name').eq('id', participantIds[0]).maybeSingle()
    check('el nombre corregido se guarda', name.data?.first_name === 'Corregida')
  }

  const firstSeat = allSeats.find((s) => s.seat_id === seats[0])
  const freeElsewhere = (allSeats ?? []).find(
    (seat) =>
      seat.zone_slug === firstSeat?.zone_slug &&
      seat.venue_slug === firstSeat?.venue_slug &&
      !seat.participant_id &&
      !seat.blocked &&
      !seat.hold_user_id &&
      !seats.includes(seat.seat_id),
  )
  if (participantIds[1] && freeElsewhere) {
    const moved = await admin.rpc('admin_move_participant', {
      p_participant: participantIds[1],
      p_seat: freeElsewhere.seat_id,
    })
    check('mover a una persona', !moved.error, moved.error?.message)
    const now = await admin.from('participant').select('seat_id').eq('id', participantIds[1]).maybeSingle()
    check('la persona queda en la plaza nueva', now.data?.seat_id === freeElsewhere.seat_id)
  }

  const blockTarget = free.find(
    (seat) => !seats.includes(seat.seat_id) && seat.zone_slug === 'mujeres',
  )
  adminSeat = blockTarget?.seat_id ?? ''
  if (adminSeat) {
    const blocked = await admin.rpc('admin_block_seat', {
      p_seat: adminSeat,
      p_blocked: true,
      p_reason: 'Auditoría',
    })
    check('bloquear una plaza', !blocked.error, blocked.error?.message)
    const unblocked = await admin.rpc('admin_block_seat', {
      p_seat: adminSeat,
      p_blocked: false,
      p_reason: '',
    })
    check('desbloquearla otra vez', !unblocked.error, unblocked.error?.message)
  }

  const purge = await admin.rpc('admin_purge_expired_editions', {
    p_apply: false,
    p_reference: diaDeValencia(),
  })
  check('comprobar la purga sin borrar', !purge.error, purge.error?.message)

  // ---------------------------------- la comisión apunta sin el tope de 5
  const fresh = await admin.from('seat_map').select('*').eq('edition_id', edition)
  const group = (fresh.data ?? [])
    .filter(
      (seat) =>
        seat.venue_slug === 'valencia' &&
        seat.zone_slug === 'familias' &&
        !seat.participant_id &&
        !seat.blocked &&
        !seat.hold_user_id &&
        !seats.includes(seat.seat_id),
    )
    .slice(0, 6)
  check('hay seis plazas libres para el grupo grande', group.length === 6)

  if (group.length === 6) {
    const groupSeats = group.map((seat) => seat.seat_id)
    const bigHold = await admin.rpc('hold_seats', { p_seat_ids: groupSeats, p_edition: edition })
    check(
      'un admin retiene seis plazas de una vez',
      !bigHold.error && bigHold.data?.length === 6,
      bigHold.error?.message,
    )

    const bigConfirm = await admin.rpc('confirm_inscription', {
      p_seat_ids: groupSeats,
      p_people: groupSeats.map((seat_id, index) => ({
        seat_id,
        first_name: `Grupo${index + 1}`,
        last_name1: 'Auditoría',
        last_name2: null,
        is_holder: index === 0,
      })),
      p_edition: edition,
      p_key: crypto.randomUUID(),
    })
    const bigId = bigConfirm.data?.[0]?.inscription_id ?? ''
    check(
      'un admin inscribe a seis personas',
      !bigConfirm.error && /^LLI-\d{4}-\d{4}$/.test(bigConfirm.data?.[0]?.code ?? ''),
      bigConfirm.error?.message,
    )

    const groupPeople = await admin
      .from('participant')
      .select('id, seat_id')
      .eq('inscription_id', bigId)
      .order('seat_id')
    check('el grupo grande tiene seis integrantes', (groupPeople.data ?? []).length === 6)

    const destination = (fresh.data ?? []).find(
      (seat) =>
        seat.venue_slug === 'valencia' &&
        seat.zone_slug === 'familias' &&
        !seat.participant_id &&
        !seat.blocked &&
        !seat.hold_user_id &&
        !groupSeats.includes(seat.seat_id),
    )
    const first = groupPeople.data?.[0]
    if (first && destination) {
      const movedGroup = await admin.rpc('admin_move_participant', {
        p_participant: first.id,
        p_seat: destination.seat_id,
      })
      check('mover a una persona del grupo grande', !movedGroup.error, movedGroup.error?.message)
      const now = await admin
        .from('participant')
        .select('seat_id')
        .eq('id', first.id)
        .maybeSingle()
      check('la persona del grupo queda en la plaza nueva', now.data?.seat_id === destination.seat_id)
      const oldSeat = await admin
        .from('participant')
        .select('id')
        .eq('seat_id', first.seat_id)
      check('su plaza anterior queda libre', (oldSeat.data ?? []).length === 0)
    }

    const second = groupPeople.data?.[1]
    if (second) {
      const removed = await admin.rpc('admin_remove_participant', { p_participant: second.id })
      check('quitar a una persona del puesto', !removed.error, removed.error?.message)

      const freedSeat = await admin.from('participant').select('id').eq('seat_id', second.seat_id)
      check('la plaza de quien se va queda libre', (freedSeat.data ?? []).length === 0)

      const left = await admin
        .from('participant')
        .select('id')
        .eq('inscription_id', bigId)
      check('quedan cinco integrantes en el grupo', (left.data ?? []).length === 5)

      const state = await admin
        .from('inscription')
        .select('status')
        .eq('id', bigId)
        .maybeSingle()
      check('la inscripción del grupo sigue confirmada', state.data?.status === 'confirmed')
    }
  }

  // ------------------------------------ inscripción asistida (sin correo)
  const ahoraLibre = await admin.from('seat_map').select('*').eq('edition_id', edition)
  const assistedSeats = (ahoraLibre.data ?? [])
    .filter(
      (seat) =>
        seat.venue_slug === 'valencia' &&
        seat.zone_slug === 'familias' &&
        !seat.participant_id &&
        !seat.blocked &&
        !seat.hold_user_id,
    )
    .slice(0, 2)
  check('hay dos plazas para apuntar sin correo', assistedSeats.length === 2)

  if (assistedSeats.length === 2) {
    const ids = assistedSeats.map((seat) => seat.seat_id)
    const assisted = await admin.rpc('admin_create_assisted_inscription', {
      p_seat_ids: ids,
      p_people: ids.map((seat_id, index) => ({
        seat_id,
        first_name: index === 0 ? 'Asistida' : 'Acompanante',
        last_name1: 'Auditoria',
        last_name2: null,
        is_holder: index === 0,
      })),
      p_edition: edition,
      p_key: crypto.randomUUID(),
    })
    assistedInscription = assisted.data?.[0]?.inscription_id ?? ''
    check(
      'la comisión apunta sin correo y con resguardo',
      !assisted.error && /^LLI-\d{4}-\d{4}$/.test(assisted.data?.[0]?.code ?? ''),
      assisted.error?.message,
    )

    if (assistedInscription) {
      const row = await admin
        .from('inscription')
        .select('user_id, holder_name, created_by_admin')
        .eq('id', assistedInscription)
        .maybeSingle()
      check(
        'la inscripción no tiene cuenta ni correo',
        row.data?.user_id === null && row.data?.holder_name === 'Asistida Auditoria',
      )
      const gente = await admin
        .from('participant')
        .select('id')
        .eq('inscription_id', assistedInscription)
      check('el resguardo incluye sus dos plazas', (gente.data ?? []).length === 2)

      const listed = await admin
        .from('inscription')
        .select('id, user_id, holder_name, user:user_id(full_name, email)')
        .eq('id', assistedInscription)
        .maybeSingle()
      check(
        'el panel la lista con su titular y sin cuenta',
        !listed.error && listed.data?.user_id === null && listed.data?.holder_name === 'Asistida Auditoria',
        listed.error?.message,
      )

      const cancelledAssisted = await admin.rpc('admin_cancel_inscription', {
        p_inscription: assistedInscription,
      })
      check(
        'anular la inscripción sin correo',
        !cancelledAssisted.error,
        cancelledAssisted.error?.message,
      )
      const freedAssisted = await admin.from('seat_map').select('*').in('seat_id', ids)
      check(
        'sus plazas quedan libres al anular',
        (freedAssisted.data ?? []).every((seat) => !seat.participant_id),
      )
    }
  }

  const cancelled = await admin.rpc('admin_cancel_inscription', { p_inscription: inscriptionId })
  check('anular la inscripción', !cancelled.error, cancelled.error?.message)

  const freed = await admin.from('seat_map').select('*').eq('edition_id', edition)
  const still = (freed.data ?? []).filter((seat) => seats.includes(seat.seat_id) && seat.participant_id)
  check('anular libera las plazas', still.length === 0)

  // ------------------------------------------------------- Google (inicio)
  const google = await fetch(
    `${url}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent('https://javierormaechea-create.github.io/ofrenda-llibertat/')}`,
    { headers: { apikey: anonKey }, redirect: 'manual' },
  )
  const location = google.headers.get('location') ?? ''
  check(
    'Google sigue configurado',
    google.status === 302 && location.includes('accounts.google.com'),
    `${google.status} ${location.slice(0, 80)}`,
  )
} catch (error) {
  console.error('La auditoría se ha cortado:', error.message)
  failures += 1
} finally {
  // Solo para comprobar que la detección de restos funciona: deja la base sucia
  // a propósito. Nunca se usa en una pasada normal.
  if (process.env.AUDITORIA_DEJAR_RESTOS === '1') {
    console.log('\nAVISO: limpieza omitida a propósito (AUDITORIA_DEJAR_RESTOS=1)')
  } else {
    await cleanup()
  }
}

// Prueba de la propia comprobación: deja una retención a propósito para ver
// que el delta final la detecta. Se retira después de comprobar el fallo.
let retencionPrueba = ''
if (process.env.AUDITORIA_DEJAR_RETENCION === '1') {
  try {
    const [creada] = await sql(`
      with admin as (
        select id from public.profile where role = 'admin' order by created_at limit 1
      ), libre as (
        select s.id from public.seat s
         where not s.blocked
           and not exists (select 1 from public.participant p where p.seat_id = s.id)
           and not exists (select 1 from public.seat_hold h
                            where h.seat_id = s.id and h.expires_at > now())
         order by s.id limit 1
      ), creada as (
        insert into public.seat_hold (seat_id, user_id, expires_at)
        select libre.id, admin.id, now() + interval '10 minutes'
          from libre, admin
        on conflict (seat_id) do nothing
        returning seat_id
      )
      select seat_id from creada
    `)
    retencionPrueba = creada?.seat_id ?? ''
    console.log(
      retencionPrueba
        ? `AVISO: retención de prueba creada a propósito en ${retencionPrueba} (AUDITORIA_DEJAR_RETENCION=1)`
        : 'AVISO: no se pudo crear la retención de prueba (sin cuenta admin o sin plazas libres)',
    )
    if (!retencionPrueba) failures += 1
  } catch (error) {
    console.error('No se pudo crear la retención de prueba:', error.message)
    failures += 1
  }
}

// La limpieza no se da por buena porque no dé error: se comprueba en la base
// contra el recuento inicial (delta cero), no contra una base vacía.
const leftovers = await sql(`
  select
    (select count(*)::int from public.profile
      where email in ('${emailA}', '${emailB}', '${emailC}')) as cuentas,
    (select count(*)::int from public.inscription i
       join public.profile p on p.id = i.user_id
      where p.email in ('${emailA}', '${emailB}', '${emailC}')) as inscripciones,
    (select count(*)::int from public.participant pt
       join public.inscription i on i.id = pt.inscription_id
       join public.profile p on p.id = i.user_id
      where p.email in ('${emailA}', '${emailB}', '${emailC}')) as integrantes,
    (select count(*)::int from public.seat_hold h
       join public.profile p on p.id = h.user_id
      where p.email in ('${emailA}', '${emailB}', '${emailC}')) as retenciones,
    (select count(*)::int from public.inscription) as inscripciones_totales,
    (select count(*)::int from public.participant) as integrantes_totales,
    (select count(*)::int from public.seat_hold where expires_at > now()) as retenciones_totales,
    (select count(*)::int from public.seat s
      where exists (select 1 from public.participant p where p.seat_id = s.id)) as plazas_ocupadas
`)
const restos = leftovers[0] ?? {}

check('sin cuentas de prueba', restos.cuentas === 0, String(restos.cuentas))
check('sin inscripciones de prueba', restos.inscripciones === 0, String(restos.inscripciones))
check('sin integrantes de prueba', restos.integrantes === 0, String(restos.integrantes))
check('sin retenciones de prueba', restos.retenciones === 0, String(restos.retenciones))
check(
  'sin inscripciones nuevas (delta 0)',
  restos.inscripciones_totales === inicial.inscripciones_totales,
  `${restos.inscripciones_totales} ahora, ${inicial.inscripciones_totales} al empezar`,
)
check(
  'sin integrantes nuevos (delta 0)',
  restos.integrantes_totales === inicial.integrantes_totales,
  `${restos.integrantes_totales} ahora, ${inicial.integrantes_totales} al empezar`,
)
check(
  'sin retenciones nuevas (delta 0)',
  restos.retenciones_totales === inicial.retenciones_totales,
  `${restos.retenciones_totales} ahora, ${inicial.retenciones_totales} al empezar`,
)
check(
  'sin plazas ocupadas nuevas (delta 0)',
  restos.plazas_ocupadas === inicial.plazas_ocupadas,
  `${restos.plazas_ocupadas} ahora, ${inicial.plazas_ocupadas} al empezar`,
)

console.log(
  `\nTras la limpieza: ${restos.cuentas ?? '?'} cuentas de prueba, ` +
    `${restos.inscripciones ?? '?'} inscripciones de prueba, ${restos.integrantes ?? '?'} integrantes de prueba, ` +
    `${restos.retenciones ?? '?'} retenciones de prueba`,
)
console.log(
  `Base: ${restos.inscripciones_totales ?? '?'} inscripciones, ${restos.integrantes_totales ?? '?'} integrantes, ` +
    `${restos.retenciones_totales ?? '?'} retenciones, ${restos.plazas_ocupadas ?? '?'} plazas ocupadas ` +
    `(al empezar: ${inicial.inscripciones_totales}, ${inicial.integrantes_totales}, ` +
    `${inicial.retenciones_totales}, ${inicial.plazas_ocupadas})`,
)
console.log(failures === 0 ? 'AUDITORÍA OK' : `AUDITORÍA CON ${failures} FALLO(S)`)

if (retencionPrueba) {
  await sql(`delete from public.seat_hold where seat_id = '${retencionPrueba}'`)
  console.log('Retención de prueba retirada; la base queda como estaba.')
}

process.exit(failures === 0 ? 0 : 1)
