// Prueba de carga controlada contra producción.
//
// Crea cuentas de prueba, las mete todas a la vez, y cada una elige y confirma
// plazas en paralelo, con una carrera deliberada por la misma butaca. Al
// terminar borra todo (cuentas, inscripciones, integrantes, retenciones,
// solicitudes y rastro de auditoría) y comprueba que la base queda como estaba.
//
// Uso:
//   CARGA_PRODUCCION=1 node scripts/carga.mjs
//   CARGA_PRODUCCION=1 CARGA_FILAS=131 CARGA_CORREDORES=9 node scripts/carga.mjs
//
// Nunca toca la cuenta de administración: solo borra correos «carga.<marca>.*».

import { readFileSync } from 'node:fs'

if (process.env.CARGA_PRODUCCION !== '1') {
  console.error('Falta CARGA_PRODUCCION=1: esta prueba escribe en producción.')
  process.exit(1)
}

const env = Object.fromEntries(
  readFileSync('.env', 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.includes('=') && !line.startsWith('#'))
    .map((line) => {
      const i = line.indexOf('=')
      return [line.slice(0, i).trim(), line.slice(i + 1).trim().replace(/^"|"$/g, '')]
    }),
)
const BASE = env.VITE_SUPABASE_URL
const ANON = env.VITE_SUPABASE_ANON_KEY
const mgmt = readFileSync('secrets/supabase.token', 'utf8').trim()
const REF = new globalThis.URL(BASE).host.split('.')[0]
if (REF !== 'ldwuxloszrvmqfeotcim') {
  console.error(`Proyecto inesperado: ${REF}`)
  process.exit(1)
}

const FILAS = Number(process.env.CARGA_FILAS ?? 131)
const CORREDORES = Number(process.env.CARGA_CORREDORES ?? 9)
const stamp = Date.now()
const prefijo = `carga.${stamp}.`
const PASSWORD = `Carga-${stamp}-segura`

async function sql(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${mgmt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  })
  if (!res.ok) throw new Error(`sql ${res.status}: ${(await res.text()).slice(0, 300)}`)
  return res.json()
}

const service = await fetch(
  `https://api.supabase.com/v1/projects/${REF}/api-keys?reveal=true`,
  { headers: { Authorization: `Bearer ${mgmt}` } },
)
  .then((r) => r.json())
  .then((keys) => keys.find((k) => k.name === 'service_role')?.api_key)
if (!service) throw new Error('No se pudo obtener la clave de servicio')

const inicial = (
  await sql(`
    select
      (select count(*)::int from public.profile) as cuentas,
      (select count(*)::int from auth.users) as usuarios_auth,
      (select count(*)::int from public.inscription) as inscripciones,
      (select count(*)::int from public.participant) as integrantes,
      (select count(*)::int from public.seat_hold) as retenciones,
      (select count(*)::int from public.hold_event) as eventos,
      (select count(*)::int from public.change_request) as solicitudes,
      (select count(*)::int from public.audit_log) as auditoria,
      (select count(*)::int from public.seat s
        where not exists (select 1 from public.participant p where p.seat_id = s.id)) as libres
  `)
)[0]
const secuenciaInicial = (
  await sql(`select last_value::bigint as v, is_called from public.inscription_seq`)
)[0]

const filas = await sql(`
  select e.id::text as edition_id, v.name as ofrenda, v.slug as venue,
         z.slug, z.name as zona, r.label as fila,
         r.id::text as row_id, array_agg(s.id::text order by s.position) as seat_ids
    from public.edition e
    join public.venue v on v.edition_id = e.id
    join public.zone z on z.edition_id = e.id and z.venue_id = v.id
    join public.seat_row r on r.zone_id = z.id
    join public.seat s on s.row_id = r.id
   where e.status = 'open' and not s.blocked
     and not public.admin_only_seat(s.id)
     and not exists (select 1 from public.participant p where p.seat_id = s.id)
     and not exists (select 1 from public.seat_hold h
                      where h.seat_id = s.id and h.expires_at > now())
   group by e.id, v.id, v.sort_order, v.name, v.slug,
            z.id, z.slug, z.name, z.sort_order,
            r.id, r.label, r.sort_order, z.seats_per_row
  having count(*) = z.seats_per_row
   order by v.sort_order, z.sort_order, r.sort_order`)

if (filas.length < FILAS + 1) {
  throw new Error(`Solo hay ${filas.length} filas completas libres; hacen falta ${FILAS + 1}`)
}
const edition = filas[0].edition_id
const carrera = filas.at(-1)
const propias = filas.slice(0, FILAS)
const plazasPropias = propias.reduce((sum, fila) => sum + fila.seat_ids.length, 0)

console.log(`Carga ${stamp}: ${FILAS} filas (${plazasPropias} plazas) + ${CORREDORES} por la misma butaca`)
console.log(`Carrera: ${carrera.ofrenda} · ${carrera.zona} · ${carrera.fila} · butaca ${carrera.seat_ids[2]}`)

const usuarios = [
  ...propias.map((fila, i) => ({
    kind: 'fila',
    indice: i,
    email: `${prefijo}f${i}@example.com`,
    fila,
  })),
  ...Array.from({ length: CORREDORES }, (_, i) => ({
    kind: 'carrera',
    indice: i,
    email: `${prefijo}c${i}@example.com`,
  })),
]

async function crear(usuario) {
  const res = await fetch(`${BASE}/auth/v1/admin/users`, {
    method: 'POST',
    headers: {
      apikey: service,
      Authorization: `Bearer ${service}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: usuario.email,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: 'Carga Controlada' },
    }),
  })
  if (!res.ok) throw new Error(`alta ${res.status}: ${(await res.text()).slice(0, 160)}`)
  return (await res.json()).id
}

async function entrar(usuario) {
  const t0 = Date.now()
  try {
    const res = await fetch(`${BASE}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: ANON, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: usuario.email, password: PASSWORD }),
      signal: AbortSignal.timeout(120_000),
    })
    const body = await res.json().catch(() => ({}))
    return {
      status: res.status,
      ms: Date.now() - t0,
      token: body.access_token,
      error: body.error_description ?? body.msg ?? body.error ?? '',
    }
  } catch (err) {
    return { status: 0, ms: Date.now() - t0, error: String(err?.message ?? err) }
  }
}

function errorDe(body) {
  if (!body || typeof body !== 'object') return ''
  const b = body
  return [b.message, b.details, b.hint, b.code].filter(Boolean).join(' | ').slice(0, 200)
}

async function rpc(token, nombre, cuerpo) {
  const t0 = Date.now()
  try {
    const res = await fetch(`${BASE}/rest/v1/rpc/${nombre}`, {
      method: 'POST',
      headers: {
        apikey: ANON,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(120_000),
    })
    const body = await res.json().catch(() => ({}))
    return { status: res.status, ms: Date.now() - t0, body, error: errorDe(body) }
  } catch (err) {
    return { status: 0, ms: Date.now() - t0, error: String(err?.message ?? err) }
  }
}

function resumen(nombre, resultados) {
  const estados = {}
  for (const r of resultados) estados[r.status] = (estados[r.status] ?? 0) + 1
  const tiempos = resultados.map((r) => r.ms).sort((a, b) => a - b)
  const p = (q) => tiempos[Math.min(tiempos.length - 1, Math.floor(tiempos.length * q))]
  console.log(
    `${nombre}: ${JSON.stringify(estados)} · mediana ${p(0.5)} ms · p95 ${p(0.95)} ms · max ${tiempos.at(-1)} ms`,
  )
  const errores = [...new Set(resultados.filter((r) => r.error).map((r) => r.error))]
  for (const e of errores.slice(0, 6)) console.log(`  error: ${e}`)
}

let salida = ''
try {
  // 1. Altas (en tandas para no saturar el panel de Auth).
  const ids = []
  for (let i = 0; i < usuarios.length; i += 10) {
    const tanda = await Promise.all(usuarios.slice(i, i + 10).map(crear))
    ids.push(...tanda)
    process.stdout.write(`\raltas: ${ids.length}/${usuarios.length}`)
  }
  console.log('\naltas terminadas')

  // 2. Todas las sesiones a la vez.
  const entradas = await Promise.all(usuarios.map(entrar))
  resumen('entradas', entradas)
  usuarios.forEach((u, i) => {
    u.token = entradas[i].token
    u.entrada = entradas[i]
  })
  const conSesion = usuarios.filter((u) => u.token)

  // 3. Carrera: todos por la misma butaca a la vez.
  const asientoCarrera = carrera.seat_ids[2]
  const corredores = conSesion.filter((u) => u.kind === 'carrera')
  const agarres = await Promise.all(
    corredores.map((u) => rpc(u.token, 'hold_seats', { p_seat_ids: [asientoCarrera], p_edition: edition })),
  )
  resumen('carrera · retener la misma butaca', agarres)
  const ganadores = corredores.filter((_, i) => agarres[i].status === 200)
  const confirmacionesCarrera = await Promise.all(
    ganadores.map((u) =>
      rpc(u.token, 'confirm_inscription', {
        p_seat_ids: [asientoCarrera],
        p_people: [
          {
            seat_id: asientoCarrera,
            first_name: 'Carrera',
            last_name1: 'Controlada',
            last_name2: `${stamp}`,
            is_holder: true,
          },
        ],
        p_edition: edition,
        p_key: crypto.randomUUID(),
      }),
    ),
  )
  resumen('carrera · confirmar', confirmacionesCarrera)
  const ganadoresOk = confirmacionesCarrera.filter((r) => r.status === 200).length

  // 4. Llenado: cada cuenta su fila completa, todo a la vez.
  const duenos = conSesion.filter((u) => u.kind === 'fila')
  const retenciones = await Promise.all(
    duenos.map((u) => rpc(u.token, 'hold_seats', { p_seat_ids: u.fila.seat_ids, p_edition: edition })),
  )
  resumen('llenado · retener la fila completa', retenciones)

  const conRetencion = duenos.filter((_, i) => retenciones[i].status === 200)
  const confirmaciones = await Promise.all(
    conRetencion.map((u) =>
      rpc(u.token, 'confirm_inscription', {
        p_seat_ids: u.fila.seat_ids,
        p_people: u.fila.seat_ids.map((seatId, n) => ({
          seat_id: seatId,
          first_name: `Persona${n + 1}`,
          last_name1: 'Carga',
          last_name2: `${stamp} F${u.indice}`,
          is_holder: n === 0,
        })),
        p_edition: edition,
        p_key: crypto.randomUUID(),
      }),
    ),
  )
  resumen('llenado · confirmar', confirmaciones)
  const filasOk = confirmaciones.filter((r) => r.status === 200).length
  const plazasOk = confirmaciones.reduce(
    (sum, r, i) => sum + (r.status === 200 ? conRetencion[i].fila.seat_ids.length : 0),
    0,
  )

  // 5. Lo que ha quedado de verdad en la base.
  const [estado] = await sql(`
    select
      (select count(*)::int from public.participant) as integrantes,
      (select count(*)::int from public.inscription where status = 'confirmed') as inscripciones,
      (select count(*)::int from public.seat_hold) as retenciones_vivas,
      (select count(*)::int from public.seat s
        where not exists (select 1 from public.participant p where p.seat_id = s.id)) as libres,
      (select count(distinct code)::int from public.inscription) as codigos,
      (select count(*)::int from (select seat_id from public.participant
         group by seat_id having count(*) > 1) d) as butacas_duplicadas,
      (select count(*)::int from public.profile where email like '${prefijo}%') as cuentas
  `)
  salida = [
    `Sesiones: ${conSesion.length}/${usuarios.length}`,
    `Carrera: ${ganadores.length} ganaron la retención, ${ganadoresOk} confirmaron (se esperaba 1)`,
    `Llenado: ${filasOk}/${duenos.length} filas confirmadas (${plazasOk} plazas)`,
    `Base: ${JSON.stringify(estado)}`,
  ].join('\n')
  console.log('\n' + salida)
} finally {
  // 6. Limpieza y comprobación de que no queda nada.
  try {
    await sql(`
      delete from public.audit_log where actor_id in (select id from auth.users where email like '${prefijo}%');
      delete from public.change_request where user_id in (select id from auth.users where email like '${prefijo}%')
         or resolved_by in (select id from auth.users where email like '${prefijo}%');
      delete from public.participant where inscription_id in (
        select i.id from public.inscription i join auth.users u on u.id = i.user_id
         where u.email like '${prefijo}%');
      delete from public.inscription where user_id in (select id from auth.users where email like '${prefijo}%');
      delete from public.seat_hold where user_id in (select id from auth.users where email like '${prefijo}%');
      delete from public.hold_event where user_id in (select id from auth.users where email like '${prefijo}%');
      delete from public.profile where id in (select id from auth.users where email like '${prefijo}%');
      delete from auth.users where email like '${prefijo}%';
      select setval('public.inscription_seq', ${Number(secuenciaInicial.v)}, ${secuenciaInicial.is_called ? 'true' : 'false'});
    `)
    const [fin] = await sql(`
      select
        (select count(*)::int from public.profile) as cuentas,
        (select count(*)::int from auth.users) as usuarios_auth,
        (select count(*)::int from public.inscription) as inscripciones,
        (select count(*)::int from public.participant) as integrantes,
        (select count(*)::int from public.seat_hold) as retenciones,
        (select count(*)::int from public.hold_event) as eventos,
        (select count(*)::int from public.change_request) as solicitudes,
        (select count(*)::int from public.audit_log) as auditoria,
        (select count(*)::int from public.seat s
          where not exists (select 1 from public.participant p where p.seat_id = s.id)) as libres,
        (select count(*)::int from auth.users where email like '${prefijo}%') as restos_auth,
        (select last_value::bigint from public.inscription_seq) as secuencia,
        (select is_called from public.inscription_seq) as secuencia_usada
    `)
    const diferencias = Object.keys(inicial).filter((clave) => fin[clave] !== inicial[clave])
    if (
      diferencias.length > 0 ||
      fin.restos_auth !== 0 ||
      Number(fin.secuencia) !== Number(secuenciaInicial.v) ||
      fin.secuencia_usada !== secuenciaInicial.is_called
    ) {
      console.error(`LIMPIEZA INCOMPLETA (${prefijo}): ${JSON.stringify({ inicial, fin, diferencias })}`)
      process.exitCode = 1
    } else {
      console.log(`Limpieza: ${JSON.stringify(fin)} · base igual que al empezar`)
    }
  } catch (err) {
    console.error(`LIMPIEZA INCOMPLETA (${prefijo}): ${err.message}`)
    process.exitCode = 1
  }
}
