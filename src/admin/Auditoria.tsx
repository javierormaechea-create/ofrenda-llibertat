import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { describeError } from '../lib/backend'
import { descargarCsv } from '../lib/csv'
import { horaDeValencia } from '../lib/diaValencia'
import { ofrendasDelPlan } from '../lib/ofrendas'
import type { AdminInscription, AuditEntry, AuditFiltros, Plan } from '../lib/types'

/** Cómo se cuenta cada acción; lo que no esté aquí se enseña tal cual. */
const ACCIONES: Record<string, string> = {
  'participant.move': 'Cambió una persona de plaza',
  'participant.move_self': 'Cambió una plaza desde su cuenta',
  'participant.remove': 'Quitó una persona de su plaza',
  'participant.remove_self': 'Liberó una plaza desde su cuenta',
  'participant.rename': 'Corrigió un nombre',
  'inscription.cancel': 'Anuló una inscripción',
  'inscription.cancel_self': 'Anuló su inscripción desde su cuenta',
  'inscription.create': 'Inscribió',
  'inscription.create_assisted': 'Inscribió desde la comisión',
  'seat.block': 'Bloqueó o desbloqueó una plaza',
  'seat.admin_release': 'Abrió o cerró una plaza de la comisión',
  'row.reserve': 'Apartó o liberó una fila',
  'row.create': 'Añadió una fila',
  'row.resize': 'Cambió las plazas de una fila',
  'row.move': 'Cambió una fila de zona o de sitio',
  'row.delete': 'Eliminó una fila',
  'zone.create': 'Añadió una zona',
  'zone.update': 'Cambió una zona',
  'zone.delete': 'Eliminó una zona',
  'edition.status': 'Abrió o cerró las inscripciones',
  'edition.change_deadline': 'Cambió el plazo de cambios y anulaciones',
  'edition.prepare': 'Preparó la edición siguiente',
  'data.purge': 'Borró datos caducados',
  'profile.update': 'Cambió sus datos de perfil',
  'profile.role': 'Cambió un rol',
  'profile.active': 'Activó o desactivó una cuenta',
  'profile.delete': 'Eliminó una cuenta',
  'request.resolve': 'Resolvió una solicitud',
}

const etiquetaDeAccion = (accion: string) => ACCIONES[accion] ?? accion

/** El tipo de rastro en palabras que se entienden sin conocer la base. */
const ENTIDADES: Record<string, string> = {
  participant: 'Persona',
  inscription: 'Inscripción',
  seat: 'Plaza',
  seat_row: 'Fila',
  zone: 'Zona',
  profile: 'Cuenta',
  edition: 'Edición',
  change_request: 'Solicitud',
}

/** Los nombres de los campos del antes y el después. */
const CAMPOS: Record<string, string> = {
  first: 'Nombre',
  last1: 'Primer apellido',
  last2: 'Segundo apellido',
  name: 'Nombre',
  holder: 'Titular',
  seat: 'Plaza',
  seats: 'Plazas',
  inscription: 'Inscripción',
  code: 'Resguardo',
  status: 'Estado',
  left: 'Quedan',
  year: 'Año',
  copied_from: 'Copiada de',
  reason: 'Motivo',
  blocked: 'Bloqueada',
  admin_released: 'Abierta a todos',
  label: 'Nombre',
  role: 'Rol',
  active: 'Activa',
  email: 'Correo',
  zone: 'Zona',
  row: 'Fila',
  count: 'Plazas',
  reference: 'Día de referencia',
  people: 'Personas',
  requests: 'Solicitudes',
  personas: 'Personas',
  reserved_for: 'Reservada para',
  deadline: 'Plazo para cambios y anulaciones',
}

const etiquetaDeCampo = (campo: string) => CAMPOS[campo] ?? campo

export type Contexto = {
  /** Plaza → «Zona · Fila 3 · plaza 2». */
  plazas: Map<string, string>
  /** Persona → nombre completo, para las que siguen en la inscripción. */
  personas: Map<string, string>
  /** Inscripción → código del resguardo. */
  inscripciones: Map<string, string>
}

const objeto = (valor: unknown): Record<string, unknown> =>
  valor && typeof valor === 'object' && !Array.isArray(valor)
    ? (valor as Record<string, unknown>)
    : {}

const cadena = (valor: unknown) => (typeof valor === 'string' ? valor : '')

function nombreCompleto(valor: unknown) {
  const datos = objeto(valor)
  return [cadena(datos.first), cadena(datos.last1), cadena(datos.last2)]
    .filter(Boolean)
    .join(' ')
}

/** Traduce los identificadores del rastro a lo que se ve en el plano. */
export function contextoDe(plan: Plan, inscripciones: AdminInscription[]): Contexto {
  const plazas = new Map<string, string>()
  for (const zona of plan.zones) {
    for (const fila of zona.rows) {
      for (const plaza of fila.seats) {
        plazas.set(plaza.seatId, `${zona.name} · ${fila.label} · plaza ${plaza.position}`)
      }
    }
  }
  const personas = new Map<string, string>()
  const porInscripcion = new Map<string, string>()
  for (const inscripcion of inscripciones) {
    porInscripcion.set(inscripcion.id, inscripcion.code)
    for (const persona of inscripcion.people) personas.set(persona.id, persona.name)
  }
  return { plazas, personas, inscripciones: porInscripcion }
}

function plazaDe(id: unknown, contexto: Contexto) {
  const clave = cadena(id)
  if (!clave) return 'su plaza'
  return contexto.plazas.get(clave) ?? `plaza ${clave}`
}

function codigoDe(id: string, contexto: Contexto) {
  return contexto.inscripciones.get(id) ?? id
}

/** La frase que resuelve «yo tenía esa plaza» sin tener que interpretar el JSON. */
export function describirAuditoria(entrada: AuditEntry, contexto: Contexto): string {
  const antes = objeto(entrada.before)
  const despues = objeto(entrada.after)
  const quien =
    cadena(antes.name) || contexto.personas.get(entrada.entityId) || cadena(despues.name)

  switch (entrada.action) {
    case 'participant.move':
      return `Movió a ${quien || 'una persona'} de ${plazaDe(antes.seat, contexto)} a ${plazaDe(
        despues.seat,
        contexto,
      )}`

    case 'participant.move_self':
      return `Cambió la plaza de ${quien || 'una persona'} de ${plazaDe(
        antes.seat,
        contexto,
      )} a ${plazaDe(despues.seat, contexto)}`

    case 'participant.remove': {
      const quedan = Number(despues.left ?? 0)
      const resto =
        quedan === 0
          ? '; la inscripción queda anulada'
          : quedan === 1
            ? '; queda 1 persona en la inscripción'
            : quedan > 1
              ? `; quedan ${quedan} personas en la inscripción`
              : ''
      return `Quitó a ${quien || 'una persona'} de ${plazaDe(antes.seat, contexto)}${resto}`
    }

    case 'participant.remove_self':
      return `Liberó ${plazaDe(antes.seat, contexto)} de su inscripción`

    case 'participant.rename':
      return `Corrigió el nombre ${nombreCompleto(antes)} a ${nombreCompleto(despues)}`

    case 'inscription.cancel':
    case 'inscription.cancel_self': {
      const gente = Array.isArray(entrada.before) ? entrada.before : []
      const nombres = gente
        .map((persona) => {
          const datos = objeto(persona)
          const nombre = cadena(datos.name)
          return nombre ? `${nombre} (${plazaDe(datos.seat, contexto)})` : ''
        })
        .filter(Boolean)
      const propia = entrada.action === 'inscription.cancel_self'
      const prefijo = propia ? 'Anuló su inscripción' : 'Anuló la inscripción'
      return nombres.length ? `${prefijo} de ${nombres.join(', ')}` : prefijo
    }

    case 'edition.change_deadline': {
      const deadline = cadena(despues.deadline)
      return deadline
        ? `Fijó el plazo de cambios y anulaciones hasta el ${horaDeValencia(deadline)} (hora de Valencia)`
        : 'Quitó el plazo de cambios y anulaciones'
    }

    case 'inscription.create':
    case 'inscription.create_assisted': {
      const plazas = Array.isArray(despues.seats) ? despues.seats.length : 0
      const codigo = cadena(despues.code)
      const cuantas =
        plazas === 1 ? '1 plaza' : plazas > 1 ? `${plazas} plazas` : 'una inscripción'
      return `Apuntó ${cuantas}${codigo ? ` con el código ${codigo}` : ''}`
    }

    default:
      return etiquetaDeAccion(entrada.action)
  }
}

/** Traduce un valor del antes o el después para que se lea sin la base delante. */
function valorDe(clave: string, valor: unknown, contexto: Contexto): string {
  if (valor === null || valor === undefined) return '—'
  if (Array.isArray(valor)) {
    if (valor.length === 0) return 'ninguna'
    if (clave === 'seats') {
      return valor.map((id) => plazaDe(id, contexto)).join(' · ')
    }
    return valor
      .map((elemento) => {
        const datos = objeto(elemento)
        const nombre = cadena(datos.name)
        const plaza = cadena(datos.seat)
        if (nombre || plaza) {
          if (nombre && plaza) return `${nombre} (${plazaDe(plaza, contexto)})`
          return nombre || plazaDe(plaza, contexto)
        }
        return valorDe(clave, elemento, contexto)
      })
      .join(' · ')
  }
  if (typeof valor === 'object') {
    return Object.entries(objeto(valor))
      .map(([campo, contenido]) => `${etiquetaDeCampo(campo)}: ${valorDe(campo, contenido, contexto)}`)
      .join(' · ')
  }
  if (typeof valor === 'boolean') return valor ? 'Sí' : 'No'
  const texto = String(valor)
  if (clave === 'deadline') return horaDeValencia(texto)
  if (clave === 'seat') return plazaDe(texto, contexto)
  if (clave === 'inscription') return codigoDe(texto, contexto)
  return texto
}

/** A quién o a qué se refiere la línea: un nombre, una plaza o un resguardo. */
function identificar(entrada: AuditEntry, contexto: Contexto): string {
  const id = entrada.entityId
  switch (entrada.entity) {
    case 'participant':
      return contexto.personas.get(id) ?? 'persona que ya no está en la inscripción'
    case 'inscription':
      return codigoDe(id, contexto)
    case 'seat':
      return contexto.plazas.get(id) ?? id
    case 'edition':
      return id === 'expired' ? 'Ediciones caducadas' : id
    default:
      return id
  }
}

export type DatoAuditoria = { etiqueta: string; valor: string }

/** El detalle de una línea, con los identificadores ya traducidos. */
export function detalleDe(entrada: AuditEntry, contexto: Contexto): DatoAuditoria[] {
  const datos: DatoAuditoria[] = [
    { etiqueta: 'Acción', valor: etiquetaDeAccion(entrada.action) },
    { etiqueta: 'Entidad', valor: ENTIDADES[entrada.entity] ?? entrada.entity },
    { etiqueta: 'Identificador', valor: identificar(entrada, contexto) },
  ]
  const antes = Array.isArray(entrada.before)
    ? { personas: entrada.before }
    : objeto(entrada.before)
  const despues = objeto(entrada.after)

  const anadir = (prefijo: string, valores: Record<string, unknown>) => {
    for (const [campo, valor] of Object.entries(valores)) {
      datos.push({
        etiqueta: `${prefijo} · ${etiquetaDeCampo(campo)}`,
        valor: valorDe(campo, valor, contexto),
      })
    }
  }
  anadir('Antes', antes)
  anadir('Después', despues)
  return datos
}

/** Lo que se ve en la lista, con la misma fecha de Valencia, en filas de CSV. */
export function filasDeAuditoria(entradas: AuditEntry[], contexto: Contexto): string[][] {
  return [
    ['Fecha', 'Persona', 'Correo', 'Acción', 'Detalle'],
    ...entradas.map((entrada) => [
      horaDeValencia(entrada.createdAt),
      entrada.actorName ?? 'Cuenta eliminada',
      entrada.actorEmail ?? '',
      etiquetaDeAccion(entrada.action),
      describirAuditoria(entrada, contexto),
    ]),
  ]
}

type Filtros = { desde: string; hasta: string; texto: string; accion: string; ofrenda: string }

type Cursor = NonNullable<AuditFiltros['antesDe']>

const SIN_FILTROS: Filtros = { desde: '', hasta: '', texto: '', accion: '', ofrenda: '' }

const PARAMS = Object.keys(SIN_FILTROS) as (keyof Filtros)[]

/** Cuántos movimientos se piden de una vez; el servidor no pasa de 500. */
const LIMITE = 200

/** El máximo que admite el servidor en una página, para exportar de una vez. */
const LIMITE_EXPORTACION = 500

/** Lo que se manda al servidor: los filtros escritos y, si toca, la página siguiente. */
function consulta(cuales: Filtros, limite: number, antesDe?: Cursor) {
  return {
    desde: cuales.desde || undefined,
    hasta: cuales.hasta || undefined,
    texto: cuales.texto.trim() || undefined,
    accion: cuales.accion || undefined,
    ofrenda: cuales.ofrenda || undefined,
    limite,
    antesDe,
  }
}

/** Los filtros de la dirección de la página: el enlace abre la misma búsqueda. */
function filtrosDeLaUrl(): Filtros {
  const params = new URLSearchParams(window.location.search)
  const filtros = { ...SIN_FILTROS }
  for (const clave of PARAMS) filtros[clave] = params.get(clave) ?? ''
  return filtros
}

function guardarFiltrosEnLaUrl(filtros: Filtros) {
  const url = new URL(window.location.href)
  for (const clave of PARAMS) {
    const valor = filtros[clave].trim()
    if (valor) url.searchParams.set(clave, valor)
    else url.searchParams.delete(clave)
  }
  window.history.replaceState(null, '', url)
}

const ACCIONES_ORDENADAS = Object.entries(ACCIONES).sort((a, b) => a[1].localeCompare(b[1], 'es'))

export function Auditoria({
  plan,
  inscriptions,
}: {
  plan: Plan
  inscriptions: AdminInscription[]
}) {
  const { backend } = useAuth()
  const [filtros, setFiltros] = useState<Filtros>(filtrosDeLaUrl)
  const [aplicados, setAplicados] = useState<Filtros>(filtros)
  const { desde, hasta, texto, accion, ofrenda } = filtros
  const ofrendas = ofrendasDelPlan(plan)
  const [entradas, setEntradas] = useState<AuditEntry[]>([])
  const [hayMas, setHayMas] = useState(false)
  const [cargando, setCargando] = useState(true)
  const [cargandoMas, setCargandoMas] = useState(false)
  const [exportando, setExportando] = useState(false)
  const [error, setError] = useState('')

  const hayFiltros = Boolean(desde || hasta || texto || accion || ofrenda)
  // Días en texto AAAA-MM-DD: se comparan como texto y el orden es el mismo.
  const fechasAlReves = Boolean(desde && hasta && desde > hasta)

  const [inscripcionesAuditoria, setInscripcionesAuditoria] = useState<AdminInscription[]>([])

  // Las inscripciones de ediciones pasadas ya no están en el panel, pero el
  // rastro las nombra: se piden para traducir su resguardo y sus personas.
  useEffect(() => {
    let vivo = true
    backend
      .adminListAuditInscriptions()
      .then((todas) => {
        if (vivo) setInscripcionesAuditoria(todas)
      })
      .catch(() => {
        // Si falla, el detalle sigue traduciendo con las inscripciones del panel.
      })
    return () => {
      vivo = false
    }
  }, [backend])

  const contexto = useMemo(
    () => contextoDe(plan, [...inscripcionesAuditoria, ...inscriptions]),
    [plan, inscripcionesAuditoria, inscriptions],
  )

  const pedir = useCallback(
    async (cuales: Filtros, antesDe?: Cursor) => {
      const mas = Boolean(antesDe)
      if (mas) setCargandoMas(true)
      else setCargando(true)
      setError('')
      try {
        const pagina = await backend.adminListAudit(consulta(cuales, LIMITE, antesDe))
        setEntradas((previas) => (mas ? [...previas, ...pagina] : pagina))
        setHayMas(pagina.length === LIMITE)
      } catch (err) {
        setError(describeError(err))
      } finally {
        if (mas) setCargandoMas(false)
        else setCargando(false)
      }
    },
    [backend],
  )

  useEffect(() => {
    void pedir(filtros)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedir])

  const buscar = (cuales: Filtros) => {
    guardarFiltrosEnLaUrl(cuales)
    setAplicados(cuales)
    void pedir(cuales)
  }

  /** Recorre todas las páginas de los filtros aplicados y las baja en un solo CSV. */
  const exportar = async () => {
    setExportando(true)
    setError('')
    try {
      const todas: AuditEntry[] = []
      let antesDe: Cursor | undefined
      for (;;) {
        const pagina = await backend.adminListAudit(
          consulta(aplicados, LIMITE_EXPORTACION, antesDe),
        )
        todas.push(...pagina)
        if (pagina.length < LIMITE_EXPORTACION) break
        const ultima = pagina[pagina.length - 1]
        antesDe = { createdAt: ultima.createdAt, id: ultima.id }
      }
      descargarCsv(
        filasDeAuditoria(todas, contexto),
        `ofrenda-${plan.edition.year}-auditoria${aplicados.ofrenda ? `-${aplicados.ofrenda}` : ''}.csv`,
      )
    } catch (err) {
      setError(describeError(err))
    } finally {
      setExportando(false)
    }
  }

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-4">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold text-stone-900">Auditoría</h3>
        {entradas.length > 0 && !cargando && (
          <button
            type="button"
            disabled={exportando}
            title="Incluye todas las líneas que cumplen los filtros, no solo las cargadas en pantalla"
            onClick={() => void exportar()}
            className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm font-medium text-stone-700 disabled:opacity-60"
          >
            {exportando ? 'Exportando…' : 'Exportar CSV'}
          </button>
        )}
      </div>
      <p className="mb-3 text-sm text-stone-600">
        Quién movió, liberó o anuló cada plaza, quién cambió una fila o sus datos y cuándo. Sirve
        para resolver un «yo tenía esa plaza» sin depender de la memoria de nadie.
      </p>

      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (fechasAlReves) return
          buscar(filtros)
        }}
        className="mb-4 flex flex-wrap items-end gap-3 rounded-xl bg-stone-50 p-3"
      >
        <label className="text-sm font-medium text-stone-700">
          Desde
          <input
            type="date"
            value={desde}
            onChange={(event) => setFiltros({ ...filtros, desde: event.target.value })}
            className="mt-1 block rounded-lg border border-stone-300 px-2 py-1.5 text-sm"
          />
        </label>
        <label className="text-sm font-medium text-stone-700">
          Hasta
          <input
            type="date"
            value={hasta}
            onChange={(event) => setFiltros({ ...filtros, hasta: event.target.value })}
            className="mt-1 block rounded-lg border border-stone-300 px-2 py-1.5 text-sm"
          />
        </label>
        <label className="min-w-52 flex-1 text-sm font-medium text-stone-700">
          Persona o plaza
          <input
            type="search"
            value={texto}
            onChange={(event) => setFiltros({ ...filtros, texto: event.target.value })}
            placeholder="Nombre, correo, código, zona, fila o plaza"
            className="mt-1 block w-full rounded-lg border border-stone-300 px-2 py-1.5 text-sm"
          />
        </label>
        <label className="text-sm font-medium text-stone-700">
          Ofrenda
          <select
            value={ofrenda}
            onChange={(event) => setFiltros({ ...filtros, ofrenda: event.target.value })}
            className="mt-1 block rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-sm"
          >
            <option value="">Todas</option>
            {ofrendas.map((venue) => (
              <option key={venue.slug} value={venue.slug}>
                {venue.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium text-stone-700">
          Tipo de acción
          <select
            value={accion}
            onChange={(event) => setFiltros({ ...filtros, accion: event.target.value })}
            className="mt-1 block max-w-64 rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-sm"
          >
            <option value="">Todas</option>
            {ACCIONES_ORDENADAS.map(([clave, etiqueta]) => (
              <option key={clave} value={clave}>
                {etiqueta}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          disabled={cargando}
          className="rounded-lg bg-[#8a1c2b] px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
        >
          {cargando ? 'Buscando…' : 'Buscar'}
        </button>
        {hayFiltros && (
          <button
            type="button"
            disabled={cargando}
            onClick={() => {
              setFiltros(SIN_FILTROS)
              buscar(SIN_FILTROS)
            }}
            className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium text-stone-700 disabled:opacity-60"
          >
            Limpiar filtros
          </button>
        )}
      </form>

      {fechasAlReves && (
        <p role="alert" className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          «Desde» es posterior a «Hasta»: entre esas dos fechas no hay ningún día. Cambia una de
          las dos o pulsa «Limpiar filtros».
        </p>
      )}

      {error && (
        <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {cargando && <p className="py-4 text-sm text-stone-500">Buscando en la auditoría…</p>}

      {!cargando && !error && entradas.length === 0 && (
        <p className="py-4 text-sm text-stone-500">
          No hay movimientos con esos filtros. Prueba a quitar la fecha, cambiar la ofrenda o el
          tipo de acción, buscar solo por el apellido o limpiar los filtros.
        </p>
      )}

      {!cargando && entradas.length > 0 && (
        <ol className="space-y-2">
          {entradas.map((entrada) => (
            <li key={entrada.id} className="rounded-xl border border-stone-200 p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm">
                  <strong className="font-semibold text-stone-900">
                    {entrada.actorName ?? 'Cuenta eliminada'}
                  </strong>
                  {entrada.actorEmail && (
                    <span className="ml-2 text-xs text-stone-500">{entrada.actorEmail}</span>
                  )}
                </p>
                <time className="text-xs text-stone-500" dateTime={entrada.createdAt}>
                  {horaDeValencia(entrada.createdAt)}
                </time>
              </div>
              <p className="mt-1 text-sm text-stone-800">
                {describirAuditoria(entrada, contexto)}
              </p>
              <details className="mt-1">
                <summary className="cursor-pointer text-xs text-stone-500">Ver detalle</summary>
                <dl className="mt-1 space-y-0.5 rounded bg-stone-50 p-2 text-[11px] text-stone-600">
                  {detalleDe(entrada, contexto).map((dato) => (
                    <div key={dato.etiqueta} className="flex gap-2">
                      <dt className="shrink-0 font-medium">{dato.etiqueta}</dt>
                      <dd className="break-words">{dato.valor}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            </li>
          ))}
        </ol>
      )}

      {!cargando && hayMas && (
        <div className="mt-3">
          <button
            type="button"
            disabled={cargandoMas}
            onClick={() => {
              const ultima = entradas[entradas.length - 1]
              void pedir(aplicados, { createdAt: ultima.createdAt, id: ultima.id })
            }}
            className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-700 disabled:opacity-60"
          >
            {cargandoMas ? 'Buscando más…' : `Ver ${LIMITE} más`}
          </button>
          <p className="mt-1 text-xs text-stone-500">
            Los movimientos salen de lo más nuevo a lo más viejo.
          </p>
        </div>
      )}

      {!cargando && !hayMas && entradas.length > 0 && (
        <p className="mt-3 text-xs text-stone-500">No hay más movimientos con esos filtros.</p>
      )}
    </section>
  )
}
