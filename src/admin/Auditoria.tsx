import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { describeError } from '../lib/backend'
import { horaDeValencia } from '../lib/diaValencia'
import type { AdminInscription, AuditEntry, Plan } from '../lib/types'

/** Cómo se cuenta cada acción; lo que no esté aquí se enseña tal cual. */
const ACCIONES: Record<string, string> = {
  'participant.move': 'Cambió una persona de plaza',
  'participant.remove': 'Quitó una persona de su plaza',
  'participant.remove_self': 'Liberó una plaza desde su cuenta',
  'participant.rename': 'Corrigió un nombre',
  'inscription.cancel': 'Anuló una inscripción',
  'inscription.create': 'Inscribió',
  'inscription.create_assisted': 'Inscribió desde la comisión',
  'seat.block': 'Bloqueó o desbloqueó una plaza',
  'row.reserve': 'Apartó o liberó una fila',
  'row.create': 'Añadió una fila',
  'row.resize': 'Cambió las plazas de una fila',
  'row.move': 'Cambió una fila de zona o de sitio',
  'row.delete': 'Eliminó una fila',
  'zone.create': 'Añadió una zona',
  'zone.update': 'Cambió una zona',
  'zone.delete': 'Eliminó una zona',
  'edition.status': 'Abrió o cerró las inscripciones',
  'edition.prepare': 'Preparó la edición siguiente',
  'data.purge': 'Borró datos caducados',
  'profile.update': 'Cambió sus datos de perfil',
  'profile.role': 'Cambió un rol',
  'profile.active': 'Activó o desactivó una cuenta',
  'profile.delete': 'Eliminó una cuenta',
  'request.resolve': 'Resolvió una solicitud',
}

type Contexto = {
  /** Plaza → «Zona · Fila 3 · plaza 2». */
  plazas: Map<string, string>
  /** Persona → nombre completo, para las que siguen en la inscripción. */
  personas: Map<string, string>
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
  for (const inscripcion of inscripciones) {
    for (const persona of inscripcion.people) personas.set(persona.id, persona.name)
  }
  return { plazas, personas }
}

function plazaDe(id: unknown, contexto: Contexto) {
  const clave = cadena(id)
  if (!clave) return 'su plaza'
  return contexto.plazas.get(clave) ?? `plaza ${clave}`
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

    case 'inscription.cancel': {
      const gente = Array.isArray(entrada.before) ? entrada.before : []
      const nombres = gente
        .map((persona) => {
          const datos = objeto(persona)
          const nombre = cadena(datos.name)
          return nombre ? `${nombre} (${plazaDe(datos.seat, contexto)})` : ''
        })
        .filter(Boolean)
      return nombres.length
        ? `Anuló la inscripción de ${nombres.join(', ')}`
        : 'Anuló una inscripción'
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
      return ACCIONES[entrada.action] ?? entrada.action
  }
}

type Filtros = { desde: string; hasta: string; texto: string }

const SIN_FILTROS: Filtros = { desde: '', hasta: '', texto: '' }

/** Cuántos movimientos se piden de una vez; el servidor no pasa de 500. */
const LIMITE = 200

export function Auditoria({
  plan,
  inscriptions,
}: {
  plan: Plan
  inscriptions: AdminInscription[]
}) {
  const { backend } = useAuth()
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [texto, setTexto] = useState('')
  const [entradas, setEntradas] = useState<AuditEntry[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')

  const hayFiltros = Boolean(desde || hasta || texto)
  // Días en texto AAAA-MM-DD: se comparan como texto y el orden es el mismo.
  const fechasAlReves = Boolean(desde && hasta && desde > hasta)

  const contexto = useMemo(() => contextoDe(plan, inscriptions), [plan, inscriptions])

  const cargar = useCallback(
    async (filtros: Filtros) => {
      setCargando(true)
      setError('')
      try {
        setEntradas(
          await backend.adminListAudit({
            desde: filtros.desde || undefined,
            hasta: filtros.hasta || undefined,
            texto: filtros.texto.trim() || undefined,
            limite: LIMITE,
          }),
        )
      } catch (err) {
        setError(describeError(err))
      } finally {
        setCargando(false)
      }
    },
    [backend],
  )

  useEffect(() => {
    void cargar(SIN_FILTROS)
  }, [cargar])

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-4">
      <h3 className="font-semibold text-stone-900">Auditoría</h3>
      <p className="mb-3 text-sm text-stone-600">
        Quién movió, liberó o anuló cada plaza, quién cambió una fila o sus datos y cuándo. Sirve
        para resolver un «yo tenía esa plaza» sin depender de la memoria de nadie.
      </p>

      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (fechasAlReves) return
          void cargar({ desde, hasta, texto })
        }}
        className="mb-4 flex flex-wrap items-end gap-3 rounded-xl bg-stone-50 p-3"
      >
        <label className="text-sm font-medium text-stone-700">
          Desde
          <input
            type="date"
            value={desde}
            onChange={(event) => setDesde(event.target.value)}
            className="mt-1 block rounded-lg border border-stone-300 px-2 py-1.5 text-sm"
          />
        </label>
        <label className="text-sm font-medium text-stone-700">
          Hasta
          <input
            type="date"
            value={hasta}
            onChange={(event) => setHasta(event.target.value)}
            className="mt-1 block rounded-lg border border-stone-300 px-2 py-1.5 text-sm"
          />
        </label>
        <label className="min-w-52 flex-1 text-sm font-medium text-stone-700">
          Persona o plaza
          <input
            type="search"
            value={texto}
            onChange={(event) => setTexto(event.target.value)}
            placeholder="Nombre, correo, código, zona, fila o plaza"
            className="mt-1 block w-full rounded-lg border border-stone-300 px-2 py-1.5 text-sm"
          />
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
              setDesde('')
              setHasta('')
              setTexto('')
              void cargar(SIN_FILTROS)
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
          No hay movimientos con esos filtros. Prueba a quitar la fecha, a buscar solo por el
          apellido o a limpiar los filtros.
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
                <pre className="mt-1 overflow-auto rounded bg-stone-50 p-2 text-[11px] text-stone-600">
                  {JSON.stringify({ antes: entrada.before, despues: entrada.after }, null, 2)}
                </pre>
                <p className="mt-1 text-[11px] text-stone-400">
                  {entrada.action} · {entrada.entity} · {entrada.entityId}
                </p>
              </details>
            </li>
          ))}
        </ol>
      )}

      {!cargando && entradas.length === LIMITE && (
        <p className="mt-3 text-xs text-stone-500">
          Se ven los {LIMITE} movimientos más recientes: pon una fecha o un nombre para encontrar
          algo más antiguo.
        </p>
      )}
    </section>
  )
}
