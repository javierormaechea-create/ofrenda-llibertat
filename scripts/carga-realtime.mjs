// Carga realista contra producción: confirmaciones simultáneas de falleros y
// conexiones Realtime hasta el límite del plan, con limpieza garantizada.
//
// Uso: CARGA_PRODUCCION=1 node --env-file=.env scripts/carga-realtime.mjs
//
// Crea 30 cuentas de prueba (el cupo de Auth por IP es 30 cada 5 minutos),
// cada una confirma una fila completa a la vez (6 plazas; 8 en Familias), y
// abre conexiones Realtime anónimas hasta pasar el límite del proyecto. Mide
// también la entrega de cambios a oyentes autenticados. Los nombres son únicos
// por ofrenda. Al terminar borra cuentas, inscripciones, integrantes,
// retenciones y auditoría, y deja la secuencia como estaba.

import { readFileSync, existsSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'

if (process.env.CARGA_PRODUCCION !== '1') {
  console.error('Falta CARGA_PRODUCCION=1: esta prueba escribe en producción.')
  process.exit(1)
}

const BASE = process.env.VITE_SUPABASE_URL
const ANON = process.env.VITE_SUPABASE_ANON_KEY
if (!BASE || !ANON) throw new Error('faltan VITE_SUPABASE_URL o VITE_SUPABASE_ANON_KEY')
const REF = new globalThis.URL(BASE).host.split('.')[0]
if (REF !== 'ldwuxloszrvmqfeotcim') throw new Error(`proyecto inesperado: ${REF}`)

const mgmt = existsSync('secrets/supabase.token')
  ? readFileSync('secrets/supabase.token', 'utf8').trim()
  : ''
const stamp = Date.now()
const prefijo = `carga.rt.${stamp}.`
const PASSWORD = `Carga-rt-${stamp}-segura`
const USUARIOS = Number(process.env.CARGA_USUARIOS ?? 30)
const CONEXIONES = Number(process.env.CARGA_CONEXIONES ?? 215)
const OYENTES = 10
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function sql(query) {
  if (!mgmt) throw new Error('falta secrets/supabase.token para leer y limpiar')
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${mgmt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  })
  if (!res.ok) throw new Error(`sql ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return res.json()
}

const service = await fetch(`https://api.supabase.com/v1/projects/${REF}/api-keys?reveal=true`, {
  headers: { Authorization: `Bearer ${mgmt}` },
})
  .then((r) => r.json())
  .then((keys) => keys.find((k) => k.name === 'service_role')?.api_key)
if (!service) throw new Error('sin clave de servicio para crear y borrar las cuentas')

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
  select e.id::text edition_id, v.name as ofrenda, v.slug as venue,
         z.name as zona, r.id::text row_id, r.label,
         array_agg(s.id::text order by s.position) seat_ids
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
            z.id, z.name, z.sort_order, r.id, r.label, r.sort_order, z.seats_per_row
  having count(*) = z.seats_per_row
   order by v.sort_order, z.sort_order, r.sort_order`)
if (filas.length < USUARIOS) throw new Error(`solo ${filas.length} filas libres; hacen falta ${USUARIOS}`)
const edition = filas[0].edition_id

async function crearUsuario(i) {
  const email = `${prefijo}${i}@example.com`
  const res = await fetch(`${BASE}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD, email_confirm: true }),
  })
  if (!res.ok) throw new Error(`alta ${res.status}: ${(await res.text()).slice(0, 120)}`)
  return email
}

async function entrar(email) {
  const t0 = Date.now()
  const res = await fetch(`${BASE}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
    signal: AbortSignal.timeout(60_000),
  })
  const body = await res.json().catch(() => ({}))
  return {
    status: res.status,
    ms: Date.now() - t0,
    token: body.access_token,
    error: body.error_description ?? body.msg ?? body.error ?? '',
  }
}

async function rpc(token, nombre, cuerpo) {
  const t0 = Date.now()
  try {
    const res = await fetch(`${BASE}/rest/v1/rpc/${nombre}`, {
      method: 'POST',
      headers: { apikey: ANON, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(120_000),
    })
    const body = await res.json().catch(() => ({}))
    return {
      status: res.status,
      ms: Date.now() - t0,
      error: [body.message, body.code].filter(Boolean).join(' | ').slice(0, 160),
    }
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
  for (const e of errores.slice(0, 5)) console.log(`  error: ${e}`)
}

const clientes = []
const oyentes = []
let salida = ''

try {
  // 1. Cuentas de prueba y sesiones reales (cupo de Auth: 30 por IP).
  const emails = []
  for (let i = 0; i < USUARIOS; i += 10) {
    const tanda = Array.from({ length: Math.min(10, USUARIOS - i) }, (_, k) => crearUsuario(i + k))
    emails.push(...(await Promise.all(tanda)))
  }
  const entradas = await Promise.all(emails.map(entrar))
  resumen('entradas', entradas)
  const sesiones = entradas
    .map((e, i) => ({ email: emails[i], token: e.token }))
    .filter((s) => s.token)
  console.log(`sesiones utilizables: ${sesiones.length}/${USUARIOS}`)

  // 2. Conexiones Realtime anónimas: medir el techo real del proyecto.
  const estados = new Map()
  const inicio = Date.now()
  for (let i = 0; i < CONEXIONES; i++) {
    const client = createClient(BASE, ANON, {
      auth: { persistSession: false, autoRefreshToken: false },
      realtime: { params: { eventsPerSecond: 20 } },
    })
    const channel = client.channel(`carga-cap-${stamp}-${i}`, {
      config: { broadcast: { self: false } },
    })
    const rec = { i, client, channel, status: 'PENDIENTE', desde: Date.now() }
    channel.subscribe((status) => {
      rec.status = status
      if (!estados.has(status)) estados.set(status, 0)
      estados.set(status, (estados.get(status) ?? 0) + 1)
      if (status === 'SUBSCRIBED') rec.conectadoEn = Date.now() - rec.desde
    })
    clientes.push(rec)
    await sleep(20)
  }
  await sleep(15_000)

  const conectadas = clientes.filter((c) => c.status === 'SUBSCRIBED')
  const rechazadas = clientes.filter((c) => c.status !== 'SUBSCRIBED')
  const latencias = conectadas.map((c) => c.conectadoEn).sort((a, b) => a - b)
  console.log(
    `Realtime: ${conectadas.length}/${CONEXIONES} conectadas · ${rechazadas.length} sin conectar · ` +
      `subida ${Date.now() - inicio} ms · conexión mediana ${latencias[Math.floor(latencias.length / 2)] ?? '?'} ms`,
  )
  const razones = {}
  for (const r of rechazadas) razones[r.status] = (razones[r.status] ?? 0) + 1
  console.log(`estados finales: ${JSON.stringify(razones)}`)

  // Se cierran para no dejar el cupo del proyecto ocupado durante las confirmaciones.
  await Promise.allSettled(
    clientes.map(async (c) => {
      await c.client.removeChannel(c.channel)
      c.client.realtime.disconnect()
    }),
  )
  clientes.length = 0
  await sleep(2000)

  // 3. Oyentes autenticados al canal del plano, como en la app.
  for (const sesion of sesiones.slice(0, OYENTES)) {
    const client = createClient(BASE, ANON, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    client.realtime.setAuth(sesion.token)
    const eventos = []
    const channel = client.channel('plano-carga', { config: { broadcast: { self: false } } })
    channel
      .on('postgres_changes', { event: '*', schema: 'public', table: 'participant' }, (payload) => {
        eventos.push(Date.now())
      })
      .subscribe()
    oyentes.push({ client, channel, eventos })
    await sleep(100)
  }
  await sleep(4000)
  console.log(
    `oyentes: ${oyentes.length} conectados · ${oyentes.filter((o) => o.channel.state === 'joined').length} unidos al canal`,
  )

  // 4. Confirmaciones simultáneas: una fila completa por cuenta.
  const duenos = sesiones.map((s, i) => ({ ...s, indice: i, fila: filas[i] }))
  const retenciones = await Promise.all(
    duenos.map((d) =>
      rpc(d.token, 'hold_seats', { p_seat_ids: d.fila.seat_ids, p_edition: edition }),
    ),
  )
  resumen('retenciones simultáneas', retenciones)
  const conRetencion = duenos.filter((_, i) => retenciones[i].status === 200)
  const antes = Date.now()
  const confirmaciones = await Promise.all(
    conRetencion.map((d) =>
      rpc(d.token, 'confirm_inscription', {
        p_seat_ids: d.fila.seat_ids,
        p_people: d.fila.seat_ids.map((seatId, n) => ({
          seat_id: seatId,
          first_name: `Persona${n + 1}`,
          last_name1: 'Carga',
          last_name2: `${stamp} U${d.indice}`,
          is_holder: n === 0,
        })),
        p_edition: edition,
        p_key: crypto.randomUUID(),
      }),
    ),
  )
  resumen('confirmaciones simultáneas', confirmaciones)
  await sleep(6000)

  const recibidos = oyentes.map((o) => o.eventos.length)
  const esperados = conRetencion.reduce((sum, d) => sum + d.fila.seat_ids.length, 0)
  const latenciasEvento = oyentes
    .flatMap((o) => o.eventos.map((t) => t - antes))
    .sort((a, b) => a - b)
  console.log(
    `eventos Realtime: ${JSON.stringify(recibidos)} por oyente (esperados ${esperados}) · ` +
      `primero ${latenciasEvento[0] ?? '?'} ms · último ${latenciasEvento.at(-1) ?? '?'} ms`,
  )

  const [estado] = await sql(`
    select (select count(*)::int from public.participant) as integrantes,
           (select count(*)::int from public.inscription where status = 'confirmed') as inscripciones,
           (select count(*)::int from public.seat_hold) as retenciones,
           (select count(*)::int from public.seat s
             where not exists (select 1 from public.participant p where p.seat_id = s.id)) as libres`)
  salida = [
    `sesiones: ${sesiones.length}/${USUARIOS}`,
    `Realtime: ${conectadas.length}/${CONEXIONES} conexiones (el plan declara 200)`,
    `confirmaciones: ${confirmaciones.filter((r) => r.status === 200).length}/${conRetencion.length}`,
    `eventos por oyente: ${JSON.stringify(recibidos)} (esperados ${esperados})`,
    `base: ${JSON.stringify(estado)}`,
  ].join('\n')
  console.log('\n' + salida)
} finally {
  await Promise.allSettled(
    oyentes.map(async (o) => {
      await o.client.removeChannel(o.channel)
      o.client.realtime.disconnect()
    }),
  )
  await Promise.allSettled(
    clientes.map(async (c) => {
      await c.client.removeChannel(c.channel)
      c.client.realtime.disconnect()
    }),
  )
  await sleep(500)

  try {
    await sql(`
      delete from public.audit_log where actor_id in (select id from auth.users where email like '${prefijo}%');
      delete from public.participant where inscription_id in (
        select i.id from public.inscription i join auth.users u on u.id = i.user_id
         where u.email like '${prefijo}%');
      delete from public.inscription where user_id in (select id from auth.users where email like '${prefijo}%');
      delete from public.seat_hold where user_id in (select id from auth.users where email like '${prefijo}%');
      delete from public.hold_event where user_id in (select id from auth.users where email like '${prefijo}%');
      delete from public.change_request where user_id in (select id from auth.users where email like '${prefijo}%')
         or resolved_by in (select id from auth.users where email like '${prefijo}%');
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
        (select is_called from public.inscription_seq) as secuencia_usada`)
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
