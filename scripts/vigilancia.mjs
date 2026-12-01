// Vigilancia de la Ofrenda: comprueba la web publicada, que el alta funcione,
// que el plano se pueda cargar y que la base cuadre. No modifica la app.
//
// Crea una cuenta de sondeo con el alta real y la borra al terminar (necesita
// la clave de servicio: SUPABASE_SERVICE_ROLE_KEY o `secrets/supabase.token`
// en local). Sale con código 1 si algo falla y escribe `vigilancia-informe.md`
// para que el workflow lo pegue en el aviso.
//
// Uso local: node scripts/vigilancia.mjs
// Variables: APP_URL, VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY,
//            SUPABASE_SERVICE_ROLE_KEY (o secrets/supabase.token).

import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const APP = process.env.APP_URL ?? 'https://javierormaechea-create.github.io/ofrenda-llibertat/'
const BASE = process.env.VITE_SUPABASE_URL
const ANON = process.env.VITE_SUPABASE_ANON_KEY
const TIMEOUT = 20_000

const comprobaciones = []
let usuarioSonda = null

function anotar(nombre, ok, detalle, ms) {
  comprobaciones.push({ nombre, ok, detalle, ms })
  console.log(`${ok ? 'OK  ' : 'FALLO'} ${nombre}: ${detalle}${ms != null ? ` (${ms} ms)` : ''}`)
}

async function medir(nombre, fn) {
  const t0 = Date.now()
  try {
    const detalle = await fn()
    anotar(nombre, true, detalle, Date.now() - t0)
    return true
  } catch (err) {
    anotar(nombre, false, String(err?.message ?? err), Date.now() - t0)
    return false
  }
}

function exigir(condicion, mensaje) {
  if (!condicion) throw new Error(mensaje)
}

async function pedir(url, opciones = {}) {
  const res = await fetch(url, { ...opciones, signal: AbortSignal.timeout(TIMEOUT) })
  const texto = await res.text()
  return { res, texto }
}

async function claveDeServicio() {
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) return process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!existsSync('secrets/supabase.token')) {
    throw new Error('falta SUPABASE_SERVICE_ROLE_KEY y no hay secrets/supabase.token para limpiar el sondeo')
  }
  const mgmt = readFileSync('secrets/supabase.token', 'utf8').trim()
  const ref = new globalThis.URL(BASE).host.split('.')[0]
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/api-keys?reveal=true`, {
    headers: { Authorization: `Bearer ${mgmt}` },
    signal: AbortSignal.timeout(TIMEOUT),
  })
  exigir(res.ok, `no se pudieron leer las claves del proyecto (${res.status})`)
  const claves = await res.json()
  const clave = claves.find((k) => k.name === 'service_role')?.api_key
  exigir(clave, 'el proyecto no devolvió la clave de servicio')
  return clave
}

if (process.env.VIGILANCIA_FORZAR_FALLO === '1') {
  anotar('aviso de prueba', false, 'fallo simulado para comprobar que el aviso llega')
}

if (!BASE || !ANON) {
  anotar('configuración', false, 'faltan VITE_SUPABASE_URL o VITE_SUPABASE_ANON_KEY')
} else {
  await medir('web publicada', async () => {
    const { res, texto } = await pedir(APP)
    exigir(res.status === 200, `la web responde ${res.status}`)
    const src = texto.match(/assets\/index-[^"']+\.js/)
    exigir(src, 'la página no enlaza el bundle de la app')
    const { res: js, texto: codigo } = await pedir(new globalThis.URL(src[0], APP))
    exigir(js.status === 200, `el bundle responde ${js.status}`)
    exigir(codigo.length > 100_000, `el bundle parece vacío (${codigo.length} bytes)`)
    return `HTML y ${src[0]} (${Math.round(codigo.length / 1024)} KB)`
  })

  const marca = Date.now()
  const email = `vigilancia.${marca}@example.com`
  const password = `Vigilancia-${marca}-${Math.random().toString(36).slice(2)}`
  let token = null
  let edition = null
  let seats = []

  await medir('alta de fallero', async () => {
    const { res, texto } = await pedir(`${BASE}/auth/v1/signup`, {
      method: 'POST',
      headers: { apikey: ANON, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, data: { full_name: 'Sonda de vigilancia' } }),
    })
    const cuerpo = JSON.parse(texto || '{}')
    exigir(
      res.status === 200,
      res.status === 429
        ? 'el alta recibe 429 (límite de Auth por IP)'
        : `el alta responde ${res.status}: ${cuerpo.msg ?? cuerpo.error_description ?? cuerpo.message ?? ''}`.trim(),
    )
    exigir(cuerpo.access_token, 'el alta no devuelve sesión (¿confirmación de correo activada?)')
    exigir(cuerpo.user?.email === email, 'el alta devuelve otro correo')
    token = cuerpo.access_token
    usuarioSonda = cuerpo.user.id
    return `cuenta ${email} con sesión`
  })

  if (token) {
    const cabeceras = { apikey: ANON, Authorization: `Bearer ${token}` }

    await medir('plano cargado', async () => {
      const { res: resEd, texto: txtEd } = await pedir(
        `${BASE}/rest/v1/edition?select=*&status=eq.open`,
        { headers: cabeceras },
      )
      exigir(resEd.ok, `la edición responde ${resEd.status}`)
      const abiertas = JSON.parse(txtEd || '[]')
      exigir(abiertas.length === 1, `hay ${abiertas.length} ediciones abiertas (se espera 1)`)
      edition = abiertas[0]

      const { res, texto } = await pedir(
        `${BASE}/rest/v1/seat_map?select=*&edition_id=eq.${edition.id}&order=zone_order`,
        { headers: cabeceras },
      )
      exigir(res.ok, `el plano responde ${res.status}`)
      seats = JSON.parse(texto || '[]')
      exigir(seats.length === 750, `el plano tiene ${seats.length} plazas (se esperan 750)`)

      const zonas = new Set(seats.map((s) => s.zone_slug))
      exigir(zonas.size === 4, `hay ${zonas.size} zonas (se esperan 4)`)

      const filas = new Map()
      for (const seat of seats) {
        const fila = filas.get(seat.row_id) ?? { zone: seat.zone_slug, order: seat.row_order, seats: 0 }
        fila.seats += 1
        filas.set(seat.row_id, fila)
      }
      exigir(filas.size === 150, `hay ${filas.size} filas (se esperan 150)`)
      const ultimaPorZona = new Map()
      for (const fila of filas.values()) {
        ultimaPorZona.set(fila.zone, Math.max(ultimaPorZona.get(fila.zone) ?? 0, fila.order))
      }
      for (const fila of filas.values()) {
        exigir(fila.seats <= 5, `una fila tiene ${fila.seats} plazas`)
        if (fila.order !== ultimaPorZona.get(fila.zone)) {
          exigir(fila.seats === 5, `una fila que no es la última tiene ${fila.seats} plazas`)
        }
      }
      return `${seats.length} plazas · ${filas.size} filas · ${zonas.size} zonas`
    })

    await medir('ocupación del plano', async () => {
      exigir(edition, 'sin edición abierta: no se puede comprobar la ocupación')
      const ocupadas = seats.filter((s) => s.participant_id)
      const retenciones = seats.filter((s) => s.hold_user_id)
      const caducadas = retenciones.filter(
        (s) => s.hold_expires && new Date(s.hold_expires).getTime() < Date.now() - 20 * 60_000,
      )
      exigir(ocupadas.length <= 750, `el plano marca ${ocupadas.length} ocupadas (máximo 750)`)
      return `${ocupadas.length} ocupadas · ${750 - ocupadas.length} libres · ${retenciones.length} retenidas (${caducadas.length} caducadas)`
    })
  }

  // Limpieza del sondeo, pase lo que pase.
  if (usuarioSonda) {
    await medir('limpieza del sondeo', async () => {
      try {
        const clave = await claveDeServicio()
        const { res, texto } = await pedir(`${BASE}/auth/v1/admin/users/${usuarioSonda}`, {
          method: 'DELETE',
          headers: { apikey: clave, Authorization: `Bearer ${clave}` },
        })
        exigir(res.ok, `no se pudo borrar la cuenta de sondeo (${res.status} ${texto.slice(0, 120)})`)
        return `cuenta ${usuarioSonda} borrada`
      } finally {
        usuarioSonda = null
      }
    })
  }
}

const fallos = comprobaciones.filter((c) => !c.ok)
const ahora = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
const informe = [
  `## Vigilancia de la Ofrenda · ${ahora}`,
  '',
  ...comprobaciones.map(
    (c) => `- ${c.ok ? '✅' : '❌'} **${c.nombre}**: ${c.detalle}${c.ms != null ? ` _(${c.ms} ms)_` : ''}`,
  ),
  '',
  fallos.length === 0
    ? 'Todo responde: la web, el alta, el plano y la base cuadran.'
    : `**${fallos.length} comprobación(es) fallando.** Revisa el run y la base antes de abrir.`,
].join('\n')

writeFileSync('vigilancia-informe.md', informe + '\n')
console.log(`\n${fallos.length === 0 ? 'Vigilancia OK' : `Vigilancia con ${fallos.length} fallo(s)`}`)
process.exit(fallos.length === 0 ? 0 : 1)
