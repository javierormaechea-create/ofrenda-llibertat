// Prueba el flujo completo contra el Supabase real, como lo hace la app:
// alta pública, sesión, plano con RLS, retención, confirmación, idempotencia,
// «Mi inscripción» y resguardo. Deja la base como estaba (compara con la foto
// inicial) y borra las cuentas de prueba al terminar.
//
// Uso: FLUJO_PRODUCCION=1 node --env-file=.env scripts/prueba-flujo-real.mjs
//
// Nunca imprime claves: la de servicio se pide al panel y solo se usa en
// memoria.

import { readFileSync, existsSync } from 'node:fs'

if (process.env.FLUJO_PRODUCCION !== '1') {
  console.error('Falta FLUJO_PRODUCCION=1: esta prueba escribe en producción.')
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
if (!mgmt) throw new Error('falta secrets/supabase.token para limpiar')

const stamp = Date.now()
const prefijo = `flujo.real.${stamp}.`
const PASSWORD = `Flujo-${stamp}-segura`
const email1 = `${prefijo}1@example.com`
const email2 = `${prefijo}2@example.com`

const ok = []
const fallos = []
const notas = []

function check(nombre, condicion, detalle = '') {
  if (condicion) ok.push(`${nombre}${detalle ? ` (${detalle})` : ''}`)
  else fallos.push(`${nombre}${detalle ? ` (${detalle})` : ''}`)
  console.log(`${condicion ? 'OK  ' : 'FALLO'} ${nombre}${detalle ? ` — ${detalle}` : ''}`)
}

async function sql(query) {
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
if (!service) throw new Error('sin clave de servicio')

async function json(res) {
  const text = await res.text()
  try {
    return { status: res.status, body: text ? JSON.parse(text) : null }
  } catch {
    return { status: res.status, body: text.slice(0, 200) }
  }
}

const authHeaders = (token) => ({
  apikey: ANON,
  Authorization: `Bearer ${token ?? ANON}`,
  'Content-Type': 'application/json',
})

async function signUp(email, name) {
  const res = await fetch(`${BASE}/auth/v1/signup`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ email, password: PASSWORD, data: { full_name: name } }),
  })
  return json(res)
}

async function signIn(email) {
  const res = await fetch(`${BASE}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ email, password: PASSWORD }),
  })
  return json(res)
}

async function rest(path, token) {
  return json(await fetch(`${BASE}/rest/v1/${path}`, { headers: authHeaders(token) }))
}

async function rpc(nombre, cuerpo, token) {
  const res = await fetch(`${BASE}/rest/v1/rpc/${nombre}`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(cuerpo),
  })
  return json(res)
}

const foto = async () =>
  (
    await sql(`
      select (select count(*)::int from public.profile) as cuentas,
             (select count(*)::int from public.inscription) as inscripciones,
             (select count(*)::int from public.participant) as integrantes,
             (select count(*)::int from public.seat_hold) as retenciones,
             (select count(*)::int from public.hold_event) as eventos,
             (select count(*)::int from public.audit_log) as auditoria,
             (select last_value from public.inscription_seq) as secuencia,
             (select is_called from public.inscription_seq) as secuencia_usada`)
  )[0]

let antes = null

try {
  antes = await foto()
  console.log(`Base inicial: ${JSON.stringify(antes)}\n`)

  // 1. Alta pública, igual que la pantalla de «Crear cuenta».
  const alta = await signUp(email1, 'Prueba Flujo Real')
  const sesionAlta = alta.body?.access_token ?? ''
  check(
    'alta pública responde 200',
    alta.status === 200,
    `HTTP ${alta.status}${alta.body?.msg ? ` · ${alta.body.msg}` : ''}`,
  )
  if (sesionAlta) {
    notas.push('El alta devuelve sesión al momento (mailer_autoconfirm activo).')
  } else {
    notas.push(
      'El alta NO devuelve sesión: la app pide confirmar el correo y, sin SMTP, ese correo no llega.',
    )
    // Para poder seguir probando el resto del flujo se confirma desde el panel.
    await fetch(`${BASE}/auth/v1/admin/users/${alta.body?.id}`, {
      method: 'PUT',
      headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email_confirm: true }),
    })
  }

  // 2. Sesión por contraseña y perfil (lo que hace getSession).
  const entrada = await signIn(email1)
  const token = entrada.body?.access_token ?? ''
  check('entrada por contraseña', Boolean(token), `HTTP ${entrada.status}`)
  if (!token) throw new Error('sin sesión no se puede seguir')

  const perfil = await rest(
    `profile?select=full_name,role&id=eq.${entrada.body.user.id}`,
    token,
  )
  check(
    'perfil creado con el nombre del alta',
    perfil.body?.[0]?.full_name === 'Prueba Flujo Real',
    JSON.stringify(perfil.body?.[0] ?? perfil.body),
  )

  // 3. Plano con RLS, como loadPlan.
  const edicion = await rest('edition?select=*&status=eq.open&limit=1', token)
  const ed = edicion.body?.[0]
  check('plano: edición abierta visible', Boolean(ed), ed ? `${ed.year} · ${ed.title}` : 'sin edición')
  if (!ed) throw new Error('no hay edición abierta')

  const mapa = await rest(
    `seat_map?select=seat_id,row_id,row_label,zone_name,position&edition_id=eq.${ed.id}` +
      '&participant_id=is.null&blocked=eq.false&hold_user_id=is.null&order=zone_order,row_order,position',
    token,
  )
  const libres = Array.isArray(mapa.body) ? mapa.body : []
  check('plano: butacas libres visibles con RLS', libres.length > 0, `${libres.length} libres`)

  const porFila = new Map()
  for (const s of libres) {
    const lista = porFila.get(s.row_id) ?? []
    lista.push(s)
    porFila.set(s.row_id, lista)
  }
  const fila = [...porFila.values()].find((lista) => lista.length >= 2)
  if (!fila) throw new Error('no hay fila con dos butacas libres')
  const plazas = fila.slice(0, 2)
  const seatIds = plazas.map((s) => s.seat_id)
  console.log(
    `\nPlazas elegidas: ${plazas.map((s) => `${s.zone_name} · ${s.row_label} · plaza ${s.position}`).join(' + ')}\n`,
  )

  // 4. Retención de 10 minutos.
  const retencion = await rpc('hold_seats', { p_seat_ids: seatIds, p_edition: ed.id }, token)
  const expira = retencion.body?.[0]?.expires_at ?? ''
  const minutos = expira ? Math.round((new Date(expira) - Date.now()) / 60000) : -1
  check('retención aceptada', retencion.status === 200, `HTTP ${retencion.status}`)
  check('retención de ~10 minutos', minutos >= 9 && minutos <= 10, `${minutos} min`)

  const retenidas = await rest(
    `seat_map?select=seat_id,hold_user_id&seat_id=in.(${seatIds.join(',')})`,
    token,
  )
  const ajenas = (retenidas.body ?? []).filter((s) => s.hold_user_id)
  check(
    'el plano marca las plazas como retenidas',
    ajenas.length === seatIds.length,
    `${ajenas.length}/${seatIds.length}`,
  )

  const retenidasEnBase = await sql(
    `select count(*)::int as n from public.seat_hold where seat_id in (${seatIds
      .map((id) => `'${id}'`)
      .join(',')})`,
  )
  check('retención guardada en la tabla', retenidasEnBase[0].n === seatIds.length, `${retenidasEnBase[0].n} filas`)

  // 5. Otra cuenta no puede quedarse las mismas plazas.
  const alta2 = await signUp(email2, 'Otra Persona')
  if (!alta2.body?.access_token) {
    await fetch(`${BASE}/auth/v1/admin/users/${alta2.body?.id}`, {
      method: 'PUT',
      headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email_confirm: true }),
    })
  }
  const entrada2 = await signIn(email2)
  const token2 = entrada2.body?.access_token ?? ''
  const ajena = await rpc('hold_seats', { p_seat_ids: seatIds, p_edition: ed.id }, token2)
  check(
    'otra cuenta no puede retener una plaza retenida',
    ajena.status >= 400,
    `HTTP ${ajena.status} · ${ajena.body?.message ?? ajena.body?.code ?? ''}`,
  )

  // 6. Confirmación con clave de idempotencia.
  const clave = crypto.randomUUID()
  const personas = plazas.map((s, i) => ({
    seat_id: s.seat_id,
    first_name: i === 0 ? 'Prueba' : 'Menor',
    last_name1: 'Flujo',
    last_name2: i === 0 ? 'Real' : null,
    is_holder: i === 0,
  }))
  const confirmacion = await rpc(
    'confirm_inscription',
    { p_seat_ids: seatIds, p_people: personas, p_edition: ed.id, p_key: clave },
    token,
  )
  const codigo = confirmacion.body?.[0]?.code ?? ''
  check('confirmación aceptada', confirmacion.status === 200 && Boolean(codigo), `HTTP ${confirmacion.status} · ${codigo || JSON.stringify(confirmacion.body)}`)
  check('código de resguardo con formato LLI-AÑO-NNNN', /^LLI-\d{4}-\d{4,}$/.test(codigo), codigo)

  const otraVez = await rpc(
    'confirm_inscription',
    { p_seat_ids: seatIds, p_people: personas, p_edition: ed.id, p_key: clave },
    token,
  )
  check(
    'reintentar con la misma clave no duplica',
    otraVez.body?.[0]?.code === codigo,
    `${otraVez.status} · ${otraVez.body?.[0]?.code ?? JSON.stringify(otraVez.body).slice(0, 80)}`,
  )
  const inscripciones = await sql(
    `select count(*)::int as n from public.inscription where user_id = '${entrada.body.user.id}'`,
  )
  check('solo una inscripción en la cuenta', inscripciones[0].n === 1, `${inscripciones[0].n}`)

  // 7. Retención liberada y plazas ocupadas.
  const restos = await sql(
    `select (select count(*)::int from public.seat_hold where seat_id in (${seatIds
      .map((id) => `'${id}'`)
      .join(',')})) as retenciones,
            (select count(*)::int from public.participant where seat_id in (${seatIds
              .map((id) => `'${id}'`)
              .join(',')})) as integrantes`,
  )
  check('la confirmación libera la retención', restos[0].retenciones === 0, `${restos[0].retenciones} retenciones`)
  check('las plazas quedan ocupadas', restos[0].integrantes === seatIds.length, `${restos[0].integrantes} integrantes`)

  // 8. «Mi inscripción», con la misma consulta que la app (y su etiqueta).
  const mia = await rest(
    `inscription?select=id,code,created_at,zone:zone_id(name),participant(id,first_name,last_name1,last_name2,is_holder,seat:seat_id(position,seat_row:row_id(label)))` +
      `&user_id=eq.${entrada.body.user.id}&status=eq.confirmed&order=created_at.desc&limit=1`,
    token,
  )
  const ins = mia.body?.[0]
  check('«Mi inscripción» devuelve la inscripción', Boolean(ins), ins?.code ?? JSON.stringify(mia.body).slice(0, 80))
  if (ins) {
    const etiquetas = ins.participant.map(
      (p) => `${p.seat?.seat_row?.label ?? ''} · plaza ${p.seat?.position ?? ''}`,
    )
    check(
      'etiquetas de plaza con «plaza N»',
      etiquetas.every((e) => /· plaza \d+$/.test(e)),
      etiquetas.join(' / '),
    )
    check('zona de la inscripción', Boolean(ins.zone?.name), ins.zone?.name ?? '—')
  }

  const mapaDespues = await rest(
    `seat_map?select=seat_id,participant_id&seat_id=in.(${seatIds.join(',')})`,
    token,
  )
  check(
    'el plano muestra las plazas ocupadas al resto',
    (mapaDespues.body ?? []).every((s) => s.participant_id),
    `${(mapaDespues.body ?? []).filter((s) => s.participant_id).length}/${seatIds.length}`,
  )

  // 9. RLS: sin sesión no se ve el plano.
  const anonimo = await fetch(`${BASE}/rest/v1/seat_map?select=seat_id&limit=1`, {
    headers: { apikey: ANON },
  })
  check('sin sesión no se ve el plano', anonimo.status >= 400, `HTTP ${anonimo.status}`)
} catch (err) {
  fallos.push(`excepción: ${err.message}`)
  console.error(`\nEXCEPCIÓN: ${err.message}`)
} finally {
  // 10. Limpieza total y comparación con la foto inicial.
  try {
    await sql(`
      delete from public.audit_log where actor_id in (select id from auth.users where email like '${prefijo}%');
      delete from public.participant where inscription_id in (
        select i.id from public.inscription i join auth.users u on u.id = i.user_id
         where u.email like '${prefijo}%');
      delete from public.inscription where user_id in (select id from auth.users where email like '${prefijo}%');
      delete from public.seat_hold where user_id in (select id from auth.users where email like '${prefijo}%');
      delete from public.hold_event where user_id in (select id from auth.users where email like '${prefijo}%');
      delete from public.change_request where user_id in (select id from auth.users where email like '${prefijo}%');
      delete from public.profile where id in (select id from auth.users where email like '${prefijo}%');
      delete from auth.users where email like '${prefijo}%';
      ${
        antes
          ? `select setval('public.inscription_seq', ${antes.secuencia}, ${antes.secuencia_usada});`
          : ''
      }
    `)
    const despues = await foto()
    check('limpieza: base igual que al empezar', JSON.stringify(despues) === JSON.stringify(antes), JSON.stringify(despues))
  } catch (err) {
    fallos.push(`LIMPIEZA INCOMPLETA (${prefijo}): ${err.message}`)
    console.error(`LIMPIEZA INCOMPLETA (${prefijo}): ${err.message}`)
  }

  console.log(`\n${'='.repeat(60)}`)
  console.log(`Comprobaciones: ${ok.length} OK · ${fallos.length} fallos`)
  for (const f of fallos) console.log(`  FALLO: ${f}`)
  for (const n of notas) console.log(`  NOTA: ${n}`)
  if (fallos.length) process.exitCode = 1
}
