import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { describeError } from '../lib/backend'
import { descargarCsv } from '../lib/csv'
import {
  fechaLargaDeValencia,
  horaCortaDeValencia,
  horaDeValencia,
  instanteDeValencia,
  valorLocalDeValencia,
} from '../lib/diaValencia'
import { ofrendasDelPlan, slugDeOfrenda } from '../lib/ofrendas'
import { zonaDePersona, zonasDePersonas } from '../lib/zonas'
import type {
  AdminInscription,
  AdminPerson,
  AdminRequest,
  AdminUser,
  Plan,
  PlanSeat,
  PlanZone,
  PurgeReport,
  VenueSeatSummary,
} from '../lib/types'
import { SeatMap } from '../plano/SeatMap'
import { Auditoria } from './Auditoria'
import { PersonDialog, type PersonDialogMode } from './PersonDialog'
import { PrintPlan } from './PrintPlan'

type Tab = 'plano' | 'resumen' | 'inscripciones' | 'solicitudes' | 'usuarios' | 'auditoria'

/** Familias a las que se les aparta una fila, con el nombre que se ve en el plano. */
const FAMILIAS_HONOR = [
  { label: 'Familia de la Fallera Mayor', corta: 'Fallera Mayor' },
  { label: 'Familia de la Fallera Infantil', corta: 'Fallera Infantil' },
  { label: 'Familia del Presidente Infantil', corta: 'Presidente Infantil' },
  { label: 'Familia de los Presidentes', corta: 'Presidentes' },
]

const TABS: { id: Tab; label: string }[] = [
  { id: 'plano', label: 'Plano' },
  { id: 'resumen', label: 'Resumen' },
  { id: 'inscripciones', label: 'Inscripciones' },
  { id: 'solicitudes', label: 'Solicitudes' },
  { id: 'usuarios', label: 'Cuentas' },
  { id: 'auditoria', label: 'Auditoría' },
]

export function AdminPage({
  plan,
  onRefresh,
}: {
  plan: Plan
  onRefresh: () => Promise<void>
}) {
  const { backend, user: me } = useAuth()
  const [tab, setTab] = useState<Tab>('plano')
  const [inscriptions, setInscriptions] = useState<AdminInscription[]>([])
  const [users, setUsers] = useState<AdminUser[]>([])
  const [requests, setRequests] = useState<AdminRequest[]>([])
  const [summary, setSummary] = useState<VenueSeatSummary[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [blockMode, setBlockMode] = useState(false)
  const [releaseMode, setReleaseMode] = useState(false)
  const [zoneForRow, setZoneForRow] = useState(plan.zones[0]?.id ?? '')
  const [query, setQuery] = useState('')
  const [venueFilter, setVenueFilter] = useState('')
  const [zoneFilter, setZoneFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'confirmed' | 'cancelled'>('all')
  const [onlyAssisted, setOnlyAssisted] = useState(false)
  const [onlyPendingRequest, setOnlyPendingRequest] = useState(false)
  const [requestVenueFilter, setRequestVenueFilter] = useState('')
  const [purge, setPurge] = useState<PurgeReport[] | null>(null)
  const [printOpen, setPrintOpen] = useState(false)
  const [deadlineInput, setDeadlineInput] = useState(() =>
    plan.edition.changeDeadline ? valorLocalDeValencia(plan.edition.changeDeadline) : '',
  )
  const deadlineFecha = deadlineInput ? instanteDeValencia(deadlineInput) : null
  const [dialog, setDialog] = useState<{
    mode: PersonDialogMode
    person: AdminPerson
    inscription: AdminInscription
  } | null>(null)

  async function load() {
    try {
      const [nextInscriptions, nextUsers, nextRequests, nextSummary] = await Promise.all([
        backend.adminListInscriptions(),
        backend.adminListUsers(),
        backend.adminListRequests(),
        backend.adminSeatSummary(),
      ])
      setInscriptions(nextInscriptions)
      setUsers(nextUsers)
      setRequests(nextRequests)
      setSummary(nextSummary)
    } catch (err) {
      setError(describeError(err))
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const stats = useMemo(() => {
    const seats = plan.zones.flatMap((zone) => zone.rows.flatMap((row) => row.seats))
    return {
      total: seats.length,
      taken: seats.filter((seat) => seat.participantId).length,
      free: seats.filter(
        (seat) =>
          !seat.participantId && !seat.blocked && !seat.holdUserId && !seat.reservedFor,
      ).length,
      blocked: seats.filter((seat) => seat.blocked).length,
      inscriptions: inscriptions.filter(
        (i) => i.status === 'confirmed' && (!plan.venue || slugDeOfrenda(i) === plan.venue.slug),
      ).length,
      open: requests.filter((request) => request.status === 'open').length,
    }
  }, [plan, inscriptions, requests])

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
      await onRefresh()
      await load()
      return true
    } catch (err) {
      setError(describeError(err))
      return false
    } finally {
      setBusy(false)
    }
  }

  function onSeatClick(seat: PlanSeat) {
    if (releaseMode) {
      if (!seat.commissionRow) return
      void run(() => backend.adminReleaseSeat(seat.seatId, !seat.adminReleased))
      return
    }
    if (!blockMode) return
    const reason = seat.blocked
      ? ''
      : window.prompt('Motivo del bloqueo (por ejemplo: Fallera Mayor):', 'Reservada para la organización') ?? ''
    void run(() => backend.adminBlockSeat(seat.seatId, !seat.blocked, reason))
  }

  async function savePerson(values: {
    firstName: string
    lastName1: string
    lastName2: string
    seatId: string
  }) {
    if (!dialog) return
    const ok = await run(async () => {
      if (dialog.mode === 'edit') {
        await backend.adminUpdateParticipant(dialog.person.id, {
          firstName: values.firstName,
          lastName1: values.lastName1,
          lastName2: values.lastName2,
        })
      } else {
        await backend.adminMoveParticipant(dialog.person.id, values.seatId)
      }
    })
    if (ok) setDialog(null)
  }

  const ofrendas = ofrendasDelPlan(plan)

  const pendingRequestCodes = useMemo(
    () =>
      new Set(
        requests
          .filter((request) => request.status === 'open')
          .map((request) => request.inscriptionCode.trim().toUpperCase()),
      ),
    [requests],
  )
  const zoneNamesBySlug = useMemo(
    () =>
      new Map(
        (summary ?? []).map((row) => [`${row.venueSlug}:${row.zoneSlug}`, row.zoneName]),
      ),
    [summary],
  )
  const availableZones = useMemo(() => {
    const zones = new Map<string, string>()
    for (const row of summary ?? []) {
      if (venueFilter && row.venueSlug !== venueFilter) continue
      if (!zones.has(row.zoneSlug)) zones.set(row.zoneSlug, row.zoneName)
    }
    return [...zones.entries()].map(([slug, name]) => ({ slug, name }))
  }, [summary, venueFilter])
  const avisos = useMemo(
    () => ({
      cancelled: inscriptions.filter((inscription) => inscription.status === 'cancelled').length,
      assisted: inscriptions.filter((inscription) => inscription.assisted).length,
      pending: inscriptions.filter((inscription) =>
        pendingRequestCodes.has(inscription.code.toUpperCase()),
      ).length,
    }),
    [inscriptions, pendingRequestCodes],
  )

  const needle = query.trim().toLowerCase()
  const filtered = inscriptions.filter((inscription) => {
    const venue = slugDeOfrenda(inscription)
    if (venueFilter && venue !== venueFilter) return false
    const zonas = zonasDePersonas(inscription.people, inscription.zoneName)
    if (zoneFilter) {
      const zoneName = zoneNamesBySlug.get(`${venue}:${zoneFilter}`)
      if (
        !zoneName ||
        !zonas.some((zona) => zona.trim().toLowerCase() === zoneName.trim().toLowerCase())
      ) {
        return false
      }
    }
    if (statusFilter !== 'all' && inscription.status !== statusFilter) return false
    if (onlyAssisted && !inscription.assisted) return false
    if (onlyPendingRequest && !pendingRequestCodes.has(inscription.code.toUpperCase())) return false
    if (!needle) return true
    return (
      inscription.code.toLowerCase().includes(needle) ||
      inscription.userEmail.toLowerCase().includes(needle) ||
      inscription.userName.toLowerCase().includes(needle) ||
      zonas.some((zona) => zona.toLowerCase().includes(needle)) ||
      (inscription.venueName ?? '').toLowerCase().includes(needle) ||
      inscription.people.some((person) => person.name.toLowerCase().includes(needle))
    )
  })
  const hasMoreFilters =
    Boolean(zoneFilter) || statusFilter !== 'all' || onlyAssisted || onlyPendingRequest

  function openInscripciones(
    filtros: {
      venue?: string
      zone?: string
      status?: 'all' | 'confirmed' | 'cancelled'
      assisted?: boolean
      pending?: boolean
    } = {},
  ) {
    setVenueFilter(filtros.venue ?? '')
    setZoneFilter(filtros.zone ?? '')
    setStatusFilter(filtros.status ?? 'all')
    setOnlyAssisted(filtros.assisted ?? false)
    setOnlyPendingRequest(filtros.pending ?? false)
    setQuery('')
    setTab('inscripciones')
  }

  function exportCsv() {
    const rows: string[][] = [
      ['Código', 'Ofrenda', 'Persona', 'Plaza', 'Bloque', 'Cuenta', 'Email', 'Estado', 'Fecha'],
    ]
    for (const inscription of filtered) {
      for (const person of inscription.people) {
        rows.push([
          inscription.code,
          inscription.venueName ?? plan.venue?.name ?? '',
          `${person.name}${person.isFallero === false ? ' *' : ''}`,
          person.seatLabel,
          zonaDePersona(person, inscription.zoneName),
          inscription.userName,
          inscription.userEmail,
          inscription.status === 'confirmed' ? 'confirmada' : 'anulada',
          horaDeValencia(inscription.createdAt),
        ])
      }
    }
    descargarCsv(
      rows,
      `ofrenda-${plan.edition.year}-por-plazas${venueFilter ? `-${venueFilter}` : ''}.csv`,
    )
  }

  function freeSeatsFor(inscription: AdminInscription): PlanSeat[] {
    // Mover solo dentro de la misma ofrenda; el bloque puede cambiar.
    if (inscription.venueName && plan.venue && inscription.venueName !== plan.venue.name) {
      return []
    }
    return plan.zones
      .flatMap((zone) => zone.rows.flatMap((row) => row.seats))
      .filter((seat) => !seat.participantId && !seat.blocked && !seat.holdUserId)
  }

  // `summary` se lee al cargar el panel; null significa «cargando».
  const venueByCode = useMemo(
    () =>
      new Map(
        inscriptions.map((inscription) => [
          inscription.code.toUpperCase(),
          { slug: slugDeOfrenda(inscription), name: inscription.venueName ?? '' },
        ]),
      ),
    [inscriptions],
  )

  const venueOfRequest = (request: AdminRequest) =>
    venueByCode.get(request.inscriptionCode.toUpperCase())
  const venueNameOfRequest = (request: AdminRequest) => venueOfRequest(request)?.name ?? ''
  const filteredRequests = requests.filter((request) => {
    if (!requestVenueFilter) return true
    return venueOfRequest(request)?.slug === requestVenueFilter
  })

  const resumen = useMemo(() => {
    const grupos = new Map<
      string,
      { venueName: string; rows: VenueSeatSummary[]; occupied: number; free: number; total: number }
    >()
    for (const row of summary ?? []) {
      let group = grupos.get(row.venueSlug)
      if (!group) {
        group = { venueName: row.venueName, rows: [], occupied: 0, free: 0, total: 0 }
        grupos.set(row.venueSlug, group)
      }
      group.rows.push(row)
      group.occupied += row.occupied
      group.free += row.free
      group.total += row.total
    }
    return [...grupos.entries()].map(([venueSlug, group]) => ({ venueSlug, ...group }))
  }, [summary])

  const oscuro = plan.venue?.slug === 'burjassot'

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className={`text-xl font-bold ${oscuro ? 'text-stone-50' : 'text-stone-900'}`}>
            Administración
          </h2>
          <p className={`text-sm ${oscuro ? 'text-stone-300' : 'text-stone-600'}`}>
            {plan.edition.title}
            {plan.venue ? ` · Ofrenda de ${plan.venue.name}` : ''} ·{' '}
            {plan.edition.status === 'open' ? 'abierta' : 'cerrada'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={exportCsv}
            className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-700"
          >
            Exportar CSV
          </button>
          <button
            type="button"
            onClick={() => setPrintOpen(true)}
            className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-700"
          >
            Imprimir plano
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(() =>
                backend.adminSetEditionStatus(
                  plan.edition.status === 'open' ? 'closed' : 'open',
                ),
              )
            }
            className="rounded-lg bg-stone-800 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
          >
            {plan.edition.status === 'open' ? 'Cerrar inscripciones' : 'Reabrir inscripciones'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              const nextYear = plan.edition.year + 1
              const ok = window.confirm(
                `¿Preparar la edición de ${nextYear}?\n\n` +
                  `Se cerrará la de ${plan.edition.year} y se creará la de ${nextYear} con el mismo ` +
                  'plano y todas las plazas libres. Las inscripciones de este año se conservan, ' +
                  'pero dejan de verse en «Mi inscripción».',
              )
              if (!ok) return
              void run(async () => {
                await backend.adminPrepareNextEdition(nextYear)
              })
            }}
            className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-700 disabled:opacity-60"
          >
            Preparar edición {plan.edition.year + 1}
          </button>
        </div>
      </header>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      )}

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          ['Plazas', stats.total],
          ['Libres', stats.free],
          ['Ocupadas', stats.taken],
          ['Bloqueadas', stats.blocked],
          ['Inscripciones', stats.inscriptions],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-xl border border-stone-200 bg-white p-3">
            <p className="text-xs uppercase tracking-wide text-stone-500">{label}</p>
            <p className="text-2xl font-bold text-stone-900">{value}</p>
          </div>
        ))}
      </section>

      <nav
        className={`flex max-w-full flex-wrap gap-1 rounded-xl p-1 text-sm font-medium ${
          oscuro ? 'bg-white/10' : 'bg-stone-100'
        }`}
      >
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-2 transition ${
              tab === item.id
                ? 'bg-white text-stone-900 shadow-sm'
                : oscuro
                  ? 'text-stone-300 hover:text-white'
                  : 'text-stone-600'
            }`}
          >
            {item.label}
            {item.id === 'solicitudes' && stats.open > 0 && (
              <span className="rounded-full bg-[#8a1c2b] px-1.5 py-0.5 text-[10px] font-bold text-white">
                {stats.open}
              </span>
            )}
          </button>
        ))}
      </nav>

      {tab === 'plano' && (
        <section className="rounded-2xl border border-stone-200 bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-stone-900">Plano</h3>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label className="flex items-center gap-2 text-stone-700">
                <input
                  type="checkbox"
                  checked={blockMode}
                  onChange={(e) => {
                    setBlockMode(e.target.checked)
                    if (e.target.checked) setReleaseMode(false)
                  }}
                  className="h-4 w-4"
                />
                Modo bloquear plazas
              </label>
              <label className="flex items-center gap-2 text-stone-700">
                <input
                  type="checkbox"
                  checked={releaseMode}
                  onChange={(e) => {
                    setReleaseMode(e.target.checked)
                    if (e.target.checked) setBlockMode(false)
                  }}
                  className="h-4 w-4"
                />
                Modo abrir plazas de comisión
              </label>
              <select
                value={zoneForRow}
                onChange={(e) => setZoneForRow(e.target.value)}
                className="rounded-lg border border-stone-300 px-2 py-1.5"
              >
                {plan.zones.map((zone) => (
                  <option key={zone.id} value={zone.id}>
                    {zone.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(() =>
                    backend.adminAddRow(
                      zoneForRow,
                      '',
                      plan.zones.find((zone) => zone.id === zoneForRow)?.seatsPerRow ?? 6,
                    ),
                  )
                }
                className="rounded-lg bg-[#8a1c2b] px-3 py-1.5 font-semibold text-white disabled:opacity-60"
              >
                Añadir fila
              </button>
            </div>
          </div>
          <p className="mb-3 text-xs text-stone-500">
            Filas de 6 plazas (Familias: 8). Se pueden añadir o quitar filas por bloque. Las dos
            últimas filas de Mujeres y Hombres solo las abre la comisión. Con «Modo abrir plazas de
            comisión», toca una plaza de esas filas para abrirla o cerrarla a los falleros.
          </p>

          <SeatMap plan={plan} userId={null} selected={[]} onSeatClick={onSeatClick} />

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {plan.zones.map((zone) => (
              <ZoneRows
                key={zone.id}
                zone={zone}
                busy={busy}
                onDelete={(rowId) => void run(() => backend.adminDeleteRow(rowId))}
                onReserve={(rowId, label) =>
                  void run(async () => {
                    await backend.adminReserveRow(rowId, label)
                    await onRefresh()
                  })
                }
              />
            ))}
          </div>
        </section>
      )}

      {tab === 'resumen' && (
        <section className="rounded-2xl border border-stone-200 bg-white p-4">
          <h3 className="font-semibold text-stone-900">Resumen por ofrenda y bloque</h3>
          <p className="mt-1 text-sm text-stone-600">
            Plazas ocupadas y libres de {plan.edition.title}. Las plazas bloqueadas, retenidas o
            apartadas no cuentan como libres.
          </p>

          <div className="mt-4">
            <h4 className="text-sm font-semibold text-stone-900">Avisos</h4>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              <button
                type="button"
                aria-label="Anuladas"
                onClick={() => openInscripciones({ status: 'cancelled' })}
                className="flex items-center justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-left text-sm text-stone-700 hover:border-stone-300 hover:bg-stone-100"
              >
                <span>Anuladas</span>
                <span className="font-bold text-stone-900">{avisos.cancelled}</span>
              </button>
              <button
                type="button"
                aria-label="Sin correo"
                onClick={() => openInscripciones({ assisted: true })}
                className="flex items-center justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-left text-sm text-stone-700 hover:border-stone-300 hover:bg-stone-100"
              >
                <span>Sin correo</span>
                <span className="font-bold text-stone-900">{avisos.assisted}</span>
              </button>
              <button
                type="button"
                aria-label="Con solicitud pendiente"
                onClick={() => openInscripciones({ pending: true })}
                className="flex items-center justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-left text-sm text-stone-700 hover:border-stone-300 hover:bg-stone-100"
              >
                <span>Con solicitud pendiente</span>
                <span className="font-bold text-stone-900">{avisos.pending}</span>
              </button>
            </div>
          </div>

          {summary === null && !error && (
            <p className="py-4 text-sm text-stone-500">Cargando el resumen…</p>
          )}
          {summary !== null && resumen.length === 0 && !error && (
            <p className="py-4 text-sm text-stone-500">No hay bloques que resumir en esta edición.</p>
          )}

          <div className="mt-4 space-y-6">
            {resumen.map((group) => (
              <div key={group.venueSlug}>
                <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className="font-semibold text-stone-900">
                    <button
                      type="button"
                      onClick={() => openInscripciones({ venue: group.venueSlug })}
                      className="underline-offset-2 hover:underline"
                    >
                      {group.venueName}
                    </button>
                  </h4>
                  <p className="text-sm text-stone-600">
                    {group.occupied} ocupadas · {group.free} libres · {group.total} plazas
                  </p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs uppercase tracking-wide text-stone-500">
                        <th className="pb-2">Bloque</th>
                        <th className="pb-2 text-right">Ocupadas</th>
                        <th className="pb-2 text-right">Libres</th>
                        <th className="pb-2 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {group.rows.map((row) => (
                        <tr key={row.zoneSlug}>
                          <td className="py-2 text-stone-800">
                            <button
                              type="button"
                              onClick={() =>
                                openInscripciones({ venue: group.venueSlug, zone: row.zoneSlug })
                              }
                              className="text-left underline-offset-2 hover:underline"
                            >
                              {row.zoneName}
                            </button>
                          </td>
                          <td className="py-2 text-right text-stone-700">{row.occupied}</td>
                          <td className="py-2 text-right text-stone-700">{row.free}</td>
                          <td className="py-2 text-right text-stone-500">{row.total}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-stone-200 font-semibold text-stone-800">
                        <td className="pt-2">Total {group.venueName}</td>
                        <td className="pt-2 text-right">{group.occupied}</td>
                        <td className="pt-2 text-right">{group.free}</td>
                        <td className="pt-2 text-right">{group.total}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-6 rounded-xl border border-stone-200 bg-stone-50 p-4">
            <h4 className="font-semibold text-stone-900">Plazo para cambios y anulaciones</h4>
            <p className="mt-1 text-sm text-stone-600">
              Hasta esta fecha y hora (hora de Valencia), cada cuenta puede cambiar plazas o
              anular su inscripción desde «Mi inscripción». Sin plazo, sigue abierto mientras la
              edición esté abierta.
            </p>
            <p className="mt-2 text-sm text-stone-700">
              {plan.edition.changeDeadline
                ? `Ahora mismo termina el ${fechaLargaDeValencia(plan.edition.changeDeadline)} a las ${horaCortaDeValencia(plan.edition.changeDeadline)}.`
                : 'Ahora mismo no hay plazo límite.'}
            </p>
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="text-sm text-stone-700">
                Fecha y hora
                <input
                  type="datetime-local"
                  value={deadlineInput}
                  onChange={(e) => setDeadlineInput(e.target.value)}
                  className="mt-1 block rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-sm"
                />
              </label>
              <button
                type="button"
                disabled={busy || !deadlineFecha}
                onClick={() => {
                  if (!deadlineFecha) return
                  void run(() => backend.adminSetChangeDeadline(deadlineFecha.toISOString()))
                }}
                className="rounded-lg bg-[#8a1c2b] px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                Guardar plazo
              </button>
              {plan.edition.changeDeadline && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setDeadlineInput('')
                    void run(() => backend.adminSetChangeDeadline(null))
                  }}
                  className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-700 disabled:opacity-60"
                >
                  Quitar plazo
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {tab === 'inscripciones' && (
        <section className="rounded-2xl border border-stone-200 bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-stone-900">Inscripciones</h3>
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-sm text-stone-700">
                Ofrenda
                <select
                  value={venueFilter}
                  onChange={(e) => {
                    setVenueFilter(e.target.value)
                    setZoneFilter('')
                  }}
                  className="ml-2 rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-sm"
                >
                  <option value="">Todas</option>
                  {ofrendas.map((venue) => (
                    <option key={venue.slug} value={venue.slug}>
                      {venue.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm text-stone-700">
                Bloque
                <select
                  value={zoneFilter}
                  onChange={(e) => setZoneFilter(e.target.value)}
                  className="ml-2 rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-sm"
                >
                  <option value="">Todos</option>
                  {availableZones.map((zone) => (
                    <option key={zone.slug} value={zone.slug}>
                      {zone.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm text-stone-700">
                Estado
                <select
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as 'all' | 'confirmed' | 'cancelled')
                  }
                  className="ml-2 rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-sm"
                >
                  <option value="all">Todas</option>
                  <option value="confirmed">Confirmadas</option>
                  <option value="cancelled">Anuladas</option>
                </select>
              </label>
              <label className="flex items-center gap-1.5 text-sm text-stone-700">
                <input
                  type="checkbox"
                  checked={onlyAssisted}
                  onChange={(e) => setOnlyAssisted(e.target.checked)}
                  className="h-4 w-4"
                />
                Sin correo
              </label>
              <label className="flex items-center gap-1.5 text-sm text-stone-700">
                <input
                  type="checkbox"
                  checked={onlyPendingRequest}
                  onChange={(e) => setOnlyPendingRequest(e.target.checked)}
                  className="h-4 w-4"
                />
                Con solicitud pendiente
              </label>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar por nombre, email, código o zona"
                className="w-full rounded-lg border border-stone-300 px-3 py-1.5 text-sm sm:w-80"
              />
            </div>
          </div>
          <p className="mb-3 text-xs text-stone-500">
            ¿Sin cuenta ni correo? En <strong>Plano</strong> marca <strong>«Apuntar sin correo»</strong>,
            elige plazas y rellena datos. Al confirmar: resguardo con código. No podrá entrar en
            «Mi inscripción»; los cambios los harás tú.
          </p>

          <div className="overflow-x-auto">
            {/* En móvil cada fila es una tarjeta: código y estado arriba,
                cuenta y anular debajo, y las personas a lo ancho. */}
            <table className="w-full text-sm max-sm:block">
              <thead className="max-sm:hidden">
                <tr className="text-left text-xs uppercase tracking-wide text-stone-500">
                  <th className="pb-2">Código</th>
                  <th className="pb-2">Cuenta</th>
                  <th className="pb-2">Personas</th>
                  <th className="pb-2">Estado</th>
                  <th className="pb-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 max-sm:block">
                {filtered.map((inscription) => (
                  <tr
                    key={inscription.id}
                    className="max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-x-3 max-sm:gap-y-1 max-sm:py-3"
                  >
                    <td className="align-top sm:py-2 sm:pr-3 max-sm:order-1">
                      <div className="font-mono text-xs text-stone-800">{inscription.code}</div>
                      {inscription.venueName && (
                        <div className="text-xs text-stone-500">{inscription.venueName}</div>
                      )}
                    </td>
                    <td className="align-top text-stone-700 sm:py-2 sm:pr-3 max-sm:order-3">
                      <div>{inscription.userName || 'Sin titular'}</div>
                      {inscription.assisted ? (
                        <div className="text-xs font-medium text-amber-800">
                          Sin correo · apuntada por la comisión
                        </div>
                      ) : (
                        <div className="text-xs text-stone-500">{inscription.userEmail}</div>
                      )}
                    </td>
                    <td className="align-top text-stone-700 sm:py-2 sm:pr-3 max-sm:order-5 max-sm:col-span-2">
                      {inscription.people.length === 0 && (
                        <div className="text-xs text-stone-400">Sin personas</div>
                      )}
                      {inscription.people.map((person) => (
                        <div
                          key={person.id}
                          className="flex flex-wrap items-center gap-1.5 py-0.5 text-xs"
                        >
                          <span>
                            {person.name}
                            {person.isFallero === false && ' *'} · {person.seatLabel}
                          </span>
                          {inscription.status === 'confirmed' && (
                            <span className="flex gap-1">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setDialog({ mode: 'edit', person, inscription })}
                                className="rounded border border-stone-200 px-1.5 text-[11px] text-stone-600 hover:bg-stone-50"
                              >
                                Editar
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setDialog({ mode: 'move', person, inscription })}
                                className="rounded border border-stone-200 px-1.5 text-[11px] text-stone-600 hover:bg-stone-50"
                              >
                                Mover
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      `¿Quitar a ${person.name} de su plaza? La plaza queda libre y la acción se registra.`,
                                    )
                                  ) {
                                    void run(() => backend.adminRemoveParticipant(person.id))
                                  }
                                }}
                                className="rounded border border-stone-200 px-1.5 text-[11px] text-red-700 hover:bg-red-50"
                              >
                                Quitar
                              </button>
                            </span>
                          )}
                        </div>
                      ))}
                    </td>
                    <td className="align-top sm:py-2 sm:pr-3 max-sm:order-2 max-sm:text-right">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                          inscription.status === 'confirmed'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-stone-200 text-stone-600'
                        }`}
                      >
                        {inscription.status === 'confirmed' ? 'confirmada' : 'anulada'}
                      </span>
                    </td>
                    <td className="align-top text-right sm:py-2 max-sm:order-4">
                      {inscription.status === 'confirmed' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (
                              window.confirm(
                                '¿Anular esta inscripción? Las plazas quedarán libres y la acción queda registrada.',
                              )
                            ) {
                              void run(() => backend.adminCancelInscription(inscription.id))
                            }
                          }}
                          className="text-xs font-medium text-red-700 underline-offset-2 hover:underline"
                        >
                          Anular
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-4 text-sm text-stone-500 max-sm:block">
                      {venueFilter && !needle && !hasMoreFilters
                        ? 'No hay inscripciones de esa ofrenda.'
                        : 'No hay inscripciones que coincidan.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'auditoria' && <Auditoria plan={plan} inscriptions={inscriptions} />}

      {tab === 'solicitudes' && (
        <section className="rounded-2xl border border-stone-200 bg-white p-4">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-stone-900">Solicitudes de cambio</h3>
            <label className="text-sm text-stone-700">
              Ofrenda
              <select
                value={requestVenueFilter}
                onChange={(e) => setRequestVenueFilter(e.target.value)}
                className="ml-2 rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-sm"
              >
                <option value="">Todas</option>
                {ofrendas.map((venue) => (
                  <option key={venue.slug} value={venue.slug}>
                    {venue.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="mb-3 text-sm text-stone-600">
            Lo que piden los falleros desde «Mi inscripción». Al resolverlo, el fallero lo ve en
            su resguardo.
          </p>

          {filteredRequests.length === 0 && (
            <p className="py-4 text-sm text-stone-500">
              {requests.length === 0 ? 'No hay solicitudes.' : 'No hay solicitudes de esa ofrenda.'}
            </p>
          )}

          <ul className="space-y-2">
            {filteredRequests.map((request) => (
              <li
                key={request.id}
                className={`rounded-xl border p-3 ${
                  request.status === 'open' ? 'border-amber-300 bg-amber-50/60' : 'border-stone-200'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm">
                    <span className="font-mono text-xs text-stone-700">{request.inscriptionCode}</span>
                    {venueNameOfRequest(request) && (
                      <span className="ml-2 rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-stone-600">
                        {venueNameOfRequest(request)}
                      </span>
                    )}
                    <span className="mx-2 text-stone-400">·</span>
                    <span className="font-medium text-stone-800">{request.userName}</span>
                    <span className="ml-2 text-xs text-stone-500">{request.userEmail}</span>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                      request.status === 'open'
                        ? 'bg-amber-200 text-amber-900'
                        : request.status === 'done'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-stone-200 text-stone-600'
                    }`}
                  >
                    {request.status === 'open'
                      ? 'pendiente'
                      : request.status === 'done'
                        ? 'resuelta'
                        : 'rechazada'}
                  </span>
                </div>
                <p className="mt-2 whitespace-pre-line text-sm text-stone-700">{request.message}</p>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-xs text-stone-500">
                    {horaDeValencia(request.createdAt)}
                  </span>
                  {request.status === 'open' && (
                    <span className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void run(() => backend.adminResolveRequest(request.id, 'done'))}
                        className="rounded-lg bg-[#8a1c2b] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
                      >
                        Marcar resuelta
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void run(() => backend.adminResolveRequest(request.id, 'rejected'))
                        }
                        className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 disabled:opacity-60"
                      >
                        Rechazar
                      </button>
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === 'usuarios' && (
        <section className="rounded-2xl border border-stone-200 bg-white p-4">
          <h3 className="mb-1 font-semibold text-stone-900">Cuentas</h3>
          <p className="mb-3 text-sm text-stone-600">
            Desactivar una cuenta le impide reservar y confirmar, pero no borra su inscripción.
          «Eliminar» borra la cuenta y sus datos personales, y no se puede deshacer.
          </p>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-stone-500">
                  <th className="pb-2">Persona</th>
                  <th className="hidden pb-2 sm:table-cell">Inscripción</th>
                  <th className="pb-2">Rol</th>
                  <th className="hidden pb-2 sm:table-cell">Estado</th>
                  <th className="pb-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {users.map((user) => (
                  <tr key={user.id}>
                    <td className="py-2 pr-3">
                      <div className="text-stone-800">{user.fullName}</div>
                      <div className="text-xs text-stone-500">{user.email}</div>
                    </td>
                    <td className="hidden py-2 pr-3 font-mono text-xs text-stone-600 sm:table-cell">
                      {user.inscriptionCode ?? '—'}
                    </td>
                    <td className="py-2 pr-3">
                      <select
                        value={user.role}
                        disabled={busy}
                        onChange={(e) =>
                          void run(() =>
                            backend.adminSetUserRole(
                              user.id,
                              e.target.value as 'fallero' | 'admin',
                            ),
                          )
                        }
                        className="rounded-lg border border-stone-300 px-2 py-1 text-xs"
                      >
                        <option value="fallero">fallero</option>
                        <option value="admin">admin</option>
                      </select>
                    </td>
                    <td className="hidden py-2 pr-3 sm:table-cell">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                          user.isActive
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-stone-200 text-stone-600'
                        }`}
                      >
                        {user.isActive ? 'activa' : 'desactivada'}
                      </span>
                    </td>
                    <td className="py-2 text-right">
                      <div className="flex flex-col items-end gap-1 sm:flex-row sm:items-center sm:justify-end sm:gap-3">
                        <button
                          type="button"
                          disabled={busy || me?.id === user.id}
                          title={
                            me?.id === user.id
                              ? 'No puedes desactivar tu propia cuenta'
                              : undefined
                          }
                          onClick={() =>
                            void run(() => backend.adminSetUserActive(user.id, !user.isActive))
                          }
                          className="text-xs font-medium text-stone-700 underline-offset-2 hover:underline disabled:text-stone-400 disabled:no-underline"
                        >
                          {user.isActive ? 'Desactivar' : 'Activar'}
                        </button>
                        <button
                          type="button"
                          disabled={busy || me?.id === user.id}
                          title={
                            me?.id === user.id
                              ? 'No puedes eliminar tu propia cuenta'
                              : undefined
                          }
                          onClick={() => {
                            const inscripcion = user.inscriptionCode
                              ? ` También se borra su inscripción ${user.inscriptionCode} y sus plazas quedan libres.`
                              : ''
                            const ok = window.confirm(
                              `¿Eliminar la cuenta de ${user.fullName} (${user.email})?\n\n` +
                                'Se borran la cuenta, su perfil y sus peticiones, y no se puede deshacer.' +
                                `${inscripcion}\n\n` +
                                'En la auditoría solo queda la fecha y cuántas inscripciones tenía, sin ' +
                                'ningún dato personal.',
                            )
                            if (!ok) return
                            void run(() => backend.adminDeleteUser(user.id))
                          }}
                          className="text-xs font-medium text-red-700 underline-offset-2 hover:underline disabled:text-stone-400 disabled:no-underline"
                        >
                          Eliminar
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {users.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-4 text-sm text-stone-500">
                      Todavía no hay cuentas.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="mt-5 rounded-xl border border-stone-200 bg-stone-50 p-3">
            <h4 className="text-sm font-semibold text-stone-900">Purga de datos</h4>
            <p className="mt-1 text-xs leading-relaxed text-stone-600">
              La política de privacidad guarda los nombres de una edición hasta un año después
              de su Ofrenda. «Comprobar» no borra nada; «Purgar» elimina los integrantes, las
              solicitudes y el rastro de movimientos de esas ediciones, y solo deja anotado que se
              purgaron.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(async () => setPurge(await backend.adminPurge(false)))}
                className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 disabled:opacity-60"
              >
                Comprobar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      '¿Purgar los datos de las ediciones caducadas? Los nombres, las solicitudes y el rastro de movimientos se borran y no se pueden recuperar.',
                    )
                  ) {
                    void run(async () => setPurge(await backend.adminPurge(true)))
                  }
                }}
                className="rounded-lg bg-stone-800 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
              >
                Purgar ahora
              </button>
            </div>
            {purge &&
              (purge.length === 0 ? (
                <p className="mt-2 text-xs text-stone-500">
                  No hay ediciones que hayan superado el año de conservación.
                </p>
              ) : (
                <ul className="mt-2 space-y-0.5 text-xs text-stone-700">
                  {purge.map((row) => (
                    <li key={row.year}>
                      {row.year}: {row.people} personas, {row.requests} solicitudes
                    </li>
                  ))}
                </ul>
              ))}
          </div>
        </section>
      )}

      {dialog && (
        <PersonDialog
          mode={dialog.mode}
          person={dialog.person}
          seats={freeSeatsFor(dialog.inscription)}
          busy={busy}
          onClose={() => setDialog(null)}
          onSave={(values) => void savePerson(values)}
        />
      )}

      {printOpen && <PrintPlan plan={plan} onClose={() => setPrintOpen(false)} />}
    </div>
  )
}

function ZoneRows({
  zone,
  busy,
  onDelete,
  onReserve,
}: {
  zone: PlanZone
  busy: boolean
  onDelete: (rowId: string) => void
  onReserve: (rowId: string, label: string | null) => void
}) {
  return (
    <div className="rounded-xl border border-stone-200 p-3">
      <p className="mb-2 text-sm font-semibold" style={{ color: zone.colorFg }}>
        {zone.name}
      </p>
      <ul className="space-y-1.5 text-xs">
        {zone.rows.map((row) => (
          <li key={row.id} className="flex items-center justify-between gap-1">
            <span className="text-stone-600">
              {row.label} · {row.seats.length}
            </span>
            <span className="flex items-center gap-1">
              <select
                value={row.seats[0]?.reservedFor ?? ''}
                disabled={busy}
                onChange={(event) => {
                  const value = event.target.value
                  if (value === '__otra') {
                    const escrito = window.prompt(
                      `¿Para quién se aparta ${row.label}?`,
                      'Familia de la Fallera Mayor',
                    )
                    if (escrito === null) return
                    onReserve(row.id, escrito.trim() || null)
                    return
                  }
                  onReserve(row.id, value || null)
                }}
                aria-label={`Reserva de ${row.label}`}
                className={`max-w-[9rem] rounded border px-1 py-0.5 text-[11px] ${
                  row.seats[0]?.reservedFor
                    ? 'border-amber-400 bg-amber-50 text-amber-900'
                    : 'border-stone-300 text-stone-600'
                }`}
              >
                <option value="">Sin reserva</option>
                {FAMILIAS_HONOR.map((familia) => (
                  <option key={familia.label} value={familia.label}>
                    {familia.corta}
                  </option>
                ))}
                {row.seats[0]?.reservedFor &&
                  !FAMILIAS_HONOR.some((familia) => familia.label === row.seats[0].reservedFor) && (
                    <option value={row.seats[0].reservedFor}>{row.seats[0].reservedFor}</option>
                  )}
                <option value="__otra">Otra…</option>
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`¿Eliminar ${row.label}? Solo se permite si está vacía.`)) {
                    onDelete(row.id)
                  }
                }}
                className="h-6 rounded border border-stone-300 px-1.5 text-stone-500 disabled:opacity-40"
                aria-label={`Eliminar ${row.label}`}
              >
                ✕
              </button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
