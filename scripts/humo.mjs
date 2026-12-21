// Humo con navegador real sobre la web publicada: la abre a 390 y a 1280 px,
// comprueba las normas del acceso, entra con una cuenta para ver el plano y
// falla si la consola del navegador escupe un error.
//
// Solo lee: no reserva plazas, no confirma inscripciones y no crea cuentas.
// Por eso el plano necesita HUMO_EMAIL y HUMO_PASSWORD (una cuenta que ya
// exista); sin ellas se comprueba el acceso y se avisa de lo que queda sin
// mirar, en vez de inventar datos en la base.
//
// Uso local: npm run humo
// Variables: APP_URL (por defecto la web publicada), VITE_SUPABASE_URL,
//            VITE_SUPABASE_ANON_KEY, HUMO_EMAIL y HUMO_PASSWORD.

import { writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

const APP = process.env.APP_URL ?? 'https://javierormaechea-create.github.io/ofrenda-llibertat/'
const BASE = process.env.VITE_SUPABASE_URL
const ANON = process.env.VITE_SUPABASE_ANON_KEY
const EMAIL = process.env.HUMO_EMAIL
const PASSWORD = process.env.HUMO_PASSWORD
const TIMEOUT = 20_000

const VISTAS = [
  { nombre: '390', ancho: 390, alto: 844, movil: true },
  { nombre: '1280', ancho: 1280, alto: 900, movil: false },
]

const comprobaciones = []
const avisos = []

function anotar(vista, nombre, ok, detalle) {
  comprobaciones.push({ vista, nombre, ok, detalle })
  console.log(`${ok ? 'OK  ' : 'FALLO'} [${vista}] ${nombre}: ${detalle}`)
}

function exigir(condicion, mensaje) {
  if (!condicion) throw new Error(mensaje)
}

async function comprobar(vista, nombre, fn) {
  try {
    anotar(vista, nombre, true, await fn())
    return true
  } catch (err) {
    anotar(vista, nombre, false, String(err?.message ?? err))
    return false
  }
}

// Los valores reales de la edición abierta, por la misma función pública que
// usa el acceso. Sin Supabase configurado (build de demostración) no hay nada
// que comparar y las comprobaciones se quedan en «hay un tope».
async function normasDeLaEdicion() {
  if (!BASE || !ANON) return null
  const res = await fetch(`${BASE}/rest/v1/rpc/normas_publicas`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(TIMEOUT),
  })
  exigir(res.ok, `normas_publicas responde ${res.status}`)
  const [fila] = await res.json()
  exigir(
    fila && typeof fila.max_per_user === 'number' && typeof fila.same_zone_rule === 'boolean',
    'normas_publicas no devuelve el tope y la regla de zona',
  )
  return { max: fila.max_per_user, mismaZona: fila.same_zone_rule }
}

async function abrirNavegador() {
  const errores = []
  // El Chromium de Playwright si está instalado; si no, el Chrome del equipo.
  for (const opciones of [{}, { channel: 'chrome' }]) {
    try {
      return await chromium.launch({ headless: true, ...opciones })
    } catch (err) {
      errores.push(String(err?.message ?? err).split('\n')[0])
    }
  }
  throw new Error(
    `no se pudo abrir ningún navegador (instala uno con "npx playwright-core install chromium"): ${errores.join(' · ')}`,
  )
}

const limpio = (texto) => texto.replace(/\s+/g, ' ').trim()

async function revisarVista(navegador, vista, normas) {
  const contexto = await navegador.newContext({
    viewport: { width: vista.ancho, height: vista.alto },
    locale: 'es-ES',
    timezoneId: 'Europe/Madrid',
  })
  const pagina = await contexto.newPage()
  const errores = []
  pagina.on('console', (mensaje) => {
    if (mensaje.type() !== 'error') return
    const donde = mensaje.location()?.url ?? ''
    // GitHub Pages no sirve /favicon.ico y el navegador lo pide solo; es ruido
    // del dominio, no de la app, y no dice nada de lo que ve el fallero.
    if (donde.includes('/favicon.ico')) return
    errores.push(`consola: ${mensaje.text()}${donde ? ` (${donde})` : ''}`)
  })
  pagina.on('pageerror', (error) => errores.push(`error de guion: ${error.message}`))
  pagina.on('requestfailed', (peticion) =>
    errores.push(
      `petición fallida: ${peticion.url()} (${peticion.failure()?.errorText ?? 'sin detalle'})`,
    ),
  )

  const id = vista.nombre
  let etiquetas = []

  try {
    await comprobar(id, 'abre la web', async () => {
      const respuesta = await pagina.goto(APP, { waitUntil: 'domcontentloaded' })
      exigir(respuesta, 'la web no responde')
      exigir(respuesta.status() === 200, `la web responde ${respuesta.status()}`)
      await pagina
        .getByRole('heading', { name: 'Normas de la Ofrenda' })
        .first()
        .waitFor({ timeout: TIMEOUT })
      await pagina
        .getByRole('button', { name: 'Entrar en mi cuenta' })
        .waitFor({ timeout: TIMEOUT })
      return `${respuesta.status()} · ${vista.ancho}×${vista.alto}`
    })

    await comprobar(id, 'normas del acceso', async () => {
      const lista = pagina.locator('#normas-lista')
      await lista.waitFor({ timeout: TIMEOUT })
      exigir(await lista.isVisible(), 'las normas no se ven al entrar')
      // Las normas de la edición llegan por la lectura pública: se espera a que
      // aparezcan en vez de leer la lista antes de que conteste la base.
      if (normas) {
        await pagina.waitForFunction(
          (texto) => document.body.innerText.includes(texto),
          `Hasta ${normas.max} plazas por inscripción`,
          { timeout: TIMEOUT },
        )
      } else {
        await pagina.waitForFunction(
          () => /Hasta \d+ plazas por inscripción/.test(document.body.innerText),
          undefined,
          { timeout: TIMEOUT },
        )
      }
      const texto = limpio(await lista.innerText())
      exigir(/retenidas 10 minutos/.test(texto), 'falta la regla de los 10 minutos')
      exigir(!/sin tope/.test(texto), 'el acceso enseña la regla de la comisión')
      if (normas) {
        exigir(
          texto.includes(`Hasta ${normas.max} plazas por inscripción`),
          `no dice el tope de la edición (${normas.max} plazas): ${texto.slice(0, 160)}`,
        )
        exigir(
          /misma zona/.test(texto) === normas.mismaZona,
          `la regla de una sola zona no coincide con la edición (${normas.mismaZona})`,
        )
        return `tope de ${normas.max} · misma zona ${normas.mismaZona ? 'sí' : 'no'} · 10 minutos`
      }
      exigir(/Hasta \d+ plazas por inscripción/.test(texto), 'no enseña el tope de plazas')
      return 'normas con tope de plazas'
    })

    await comprobar(id, 'manera de desfilar', async () => {
      // El acuerdo de la junta va antes que las reglas de la edición y no se
      // pierde al plegar la lista en el ordenador.
      const acuerdo = pagina.locator('#manera-de-desfilar')
      await acuerdo.waitFor({ timeout: TIMEOUT })
      exigir(await acuerdo.isVisible(), 'no se ve cómo se desfila')
      const texto = limpio(await acuerdo.innerText())
      exigir(
        /junta extraordinària del dia 10 de gener de 2024/.test(texto),
        'la manera de desfilar no cita la junta',
      )
      // El acuerdo se enseña en valencià, tal como se aprobó en junta.
      for (const formato of ['FAMÍLIES', 'PARELLES', 'GRUPALS', '6 persones per fila']) {
        exigir(texto.includes(formato), `la manera de desfilar no dice «${formato}»`)
      }
      return 'FAMÍLIES · PARELLES · GRUPALS'
    })

    await comprobar(id, 'normas plegables', async () => {
      const lista = pagina.locator('#normas-lista')
      if (vista.movil) {
        const plegar = pagina.getByRole('button', { name: 'Ocultar' })
        exigir(await plegar.isVisible(), 'en el móvil no sale el botón de plegar')
        await plegar.click()
        exigir(!(await lista.isVisible()), 'al plegar siguen viéndose las normas')
        const desplegar = pagina.getByRole('button', { name: 'Ver normas' })
        await desplegar.click()
        exigir(await lista.isVisible(), 'al desplegar no vuelven las normas')
        return 'se pliegan y se despliegan'
      }
      exigir(
        !(await pagina.getByRole('button', { name: 'Ocultar' }).isVisible()),
        'en el ordenador aparece el botón de plegar y las normas deben verse siempre',
      )
      exigir(await lista.isVisible(), 'en el ordenador no se ven las normas')
      return 'siempre visibles'
    })

    if (EMAIL && PASSWORD) {
      const entrado = await comprobar(id, 'entra con la cuenta de sondeo', async () => {
        await pagina.getByLabel('Email').fill(EMAIL)
        await pagina.getByLabel('Contraseña').fill(PASSWORD)
        await pagina.getByRole('button', { name: 'Entrar en mi cuenta' }).click()
        await pagina
          .getByRole('heading', { name: /Ofrenda de Flores \d{4}/ })
          .first()
          .waitFor({ timeout: TIMEOUT })
        return 'sesión abierta'
      })

      if (entrado) {
        await comprobar(id, 'plano', async () => {
          const titulo = limpio(
            await pagina.getByRole('heading', { name: /Ofrenda de Flores \d{4}/ }).first().innerText(),
          )
          const libres = limpio(await pagina.getByText(/^\d+ plazas libres$/).first().innerText())
          const zonas = pagina.getByRole('button', {
            name: /^(Carros|Niñas|Niños|Familias|Parejas|Mujeres|Hombres)\s+\d+ libres/,
          })
          const cuantas = await zonas.count()
          exigir(cuantas === 7, `hay ${cuantas} bloques (se esperan 7)`)
          const activa = limpio(
            (await pagina.locator('button[aria-pressed="true"]').first().innerText()).split('\n')[0],
          )
          // Las butacas son grupos del SVG con role=button, no <button>.
          etiquetas = await pagina
            .locator(`[role="button"][aria-label^="${activa}, "]`)
            .evaluateAll((nodos) => nodos.map((nodo) => nodo.getAttribute('aria-label') ?? ''))
          exigir(etiquetas.length > 0, `la zona ${activa} no pinta butacas`)
          const raras = etiquetas.filter(
            (etiqueta) =>
              !/, (libre|ocupada por .+|retenida por ti|retenida por otra persona|bloqueada|apartada para .+)$/.test(
                etiqueta,
              ),
          )
          exigir(raras.length === 0, `butacas sin estado legible: ${raras.slice(0, 3).join(' / ')}`)
          return `${titulo} · ${libres} · 7 bloques · ${etiquetas.length} butacas en ${activa}`
        })

        await comprobar(id, 'quién está apuntado', async () => {
          const ocupadas = etiquetas.filter((etiqueta) => etiqueta.includes(', ocupada por ')).length
          const resumen = pagina.getByText(/^Quién está apuntado \(\d+\)$/)
          const aparece = (await resumen.count()) > 0
          exigir(
            ocupadas > 0 ? aparece : !aparece,
            ocupadas > 0
              ? 'hay plazas ocupadas y no sale la lista de quién está apuntado'
              : 'sale la lista de quién está apuntado sin nadie ocupando plaza',
          )
          if (!aparece) return 'sin plazas ocupadas en el plano'
          const total = Number(limpio(await resumen.first().innerText()).match(/\((\d+)\)/)?.[1] ?? 0)
          await resumen.first().click()
          exigir(
            await pagina.getByLabel('Buscar en quién está apuntado').isVisible(),
            'la lista no tiene buscador',
          )
          const filas = await pagina.locator('button[aria-label^="Ver en el plano "]').count()
          exigir(filas === total, `la lista enseña ${filas} filas y el título dice ${total}`)
          return `${total} personas · ${filas} filas`
        })

        await comprobar(id, 'normas del plano', async () => {
          const texto = limpio(await pagina.locator('#normas-lista').innerText())
          exigir(/retenidas 10 minutos/.test(texto), 'el plano no enseña las normas')
          exigir(!/sin tope/.test(texto), 'las normas del plano hablan de lo que puede la comisión')
          if (normas) {
            // Con la cuenta de sondeo (comisión) no sale la regla del tope: solo
            // se comprueba el número cuando la sesión es de un fallero.
            const conTope = texto.includes(`Hasta ${normas.max} plazas por inscripción`)
            if (conTope) {
              exigir(
                /misma zona/.test(texto) === normas.mismaZona,
                `la regla de una sola zona no coincide con la edición (${normas.mismaZona})`,
              )
            }
            return conTope ? `tope de ${normas.max} · 10 minutos` : 'sin tope para la comisión · 10 minutos'
          }
          return 'las mismas reglas que en el acceso'
        })
      }
    }

    await comprobar(id, 'consola limpia', async () => {
      exigir(errores.length === 0, errores.slice(0, 3).join(' | '))
      return 'sin errores ni peticiones fallidas'
    })
  } catch (err) {
    anotar(id, 'revisión', false, String(err?.message ?? err))
  } finally {
    await contexto.close()
  }
}

let navegador = null
try {
  const normas = await normasDeLaEdicion()
  if (!EMAIL || !PASSWORD) {
    avisos.push(
      'Faltan HUMO_EMAIL y HUMO_PASSWORD: se comprueba el acceso, pero el plano queda sin mirar (no se crean cuentas para no escribir en la base).',
    )
  }
  navegador = await abrirNavegador()
  for (const vista of VISTAS) await revisarVista(navegador, vista, normas)
} catch (err) {
  anotar('—', 'arranque', false, String(err?.message ?? err))
} finally {
  await navegador?.close()
}

const fallos = comprobaciones.filter((comprobacion) => !comprobacion.ok)
const ahora = new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
const informe = [
  `## Humo de la Ofrenda · ${ahora}`,
  '',
  ...comprobaciones.map(
    (comprobacion) =>
      `- ${comprobacion.ok ? '✅' : '❌'} **${comprobacion.vista}** · ${comprobacion.nombre}: ${comprobacion.detalle}`,
  ),
  '',
  ...avisos.map((aviso) => `> ⚠️ ${aviso}`),
  ...(avisos.length > 0 ? [''] : []),
  fallos.length === 0
    ? 'La web publicada abre a 390 y 1280, enseña las normas de la edición y el plano, y la consola está limpia.'
    : `**${fallos.length} comprobación(es) fallando.** Revisa el run antes de dar la web por buena.`,
].join('\n')

writeFileSync('humo-informe.md', informe + '\n')
console.log(`\n${fallos.length === 0 ? 'Humo OK' : `Humo con ${fallos.length} fallo(s)`}`)
for (const aviso of avisos) console.log(`AVISO ${aviso}`)
process.exit(fallos.length === 0 ? 0 : 1)
