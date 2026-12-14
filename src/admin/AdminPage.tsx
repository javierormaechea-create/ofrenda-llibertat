import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { describeError } from '../lib/backend'
import { horaDeValencia } from '../lib/diaValencia'
import type {
  AdminInscription,
  AdminPerson,
  AdminRequest,
  AdminUser,
  Plan,
  PlanSeat,
  PlanZone,
  PurgeReport,
} from '../lib/types'
import { SeatMap } from '../plano/SeatMap'
import { Auditoria } from './Auditoria'
import { PersonDialog, type PersonDialogMode } from './PersonDialog'
import { PrintPlan } from './PrintPlan'

type Tab = 'plano' | 'inscripciones' | 'solicitudes' | 'usuarios' | 'auditoria'

/** Familias a las que se les aparta una fila, con el nombre que se ve en el plano. */
const FAMILIAS_HONOR = [
  { label: 'Familia de la Fallera Mayor', corta: 'Fallera Mayor' },
  { label: 'Familia de la Fallera Infantil', corta: 'Fallera Infantil' },
  { label: 'Familia del Presidente Infantil', corta: 'Presidente Infantil' },
  { label: 'Familia de los Presidentes', corta: 'Presidentes' },
]

const TABS: { id: Tab; label: string }[] = [
  { id: 'plano', label: 'Plano' },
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
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [blockMode, setBlockMode] = useState(false)
  const [newRowSeats, setNewRowSeats] = useState(5)
  const [zoneForRow, setZoneForRow] = useState(plan.zones[0]?.id ?? '')
  const [query, setQuery] = useState('')
  const [purge, setPurge] = useState<PurgeReport[] | null>(null)
  const [printOpen, setPrintOpen] = useState(false)
  const [dialog, setDialog] = useState<{
    mode: PersonDialogMode
    person: AdminPerson
    inscription: AdminInscription
  } | null>(null)

  async function load() {
    try {
      const [nextInscriptions, nextUsers, nextRequests] = await Promise.all([
        backend.adminListInscriptions(),
        backend.adminListUsers(),
        backend.adminListRequests(),
      ])
      setInscriptions(nextInscriptions)
      setUsers(nextUsers)
      setRequests(nextRequests)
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
      free: seats.filter((seat) => !seat.participantId && !seat.blocked && !seat.holdUserId).length,
      blocked: seats.filter((seat) => seat.blocked).length,
      inscriptions: inscriptions.filter((i) => i.status === 'confirmed').length,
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

  function exportCsv() {
    const rows: string[][] = [
      ['Código', 'Persona', 'Plaza', 'Zona', 'Cuenta', 'Email', 'Estado', 'Fecha'],
    ]
    for (const inscription of inscriptions) {
      for (const person of inscription.people) {
        rows.push([
          inscription.code,
          person.name,
          person.seatLabel,
          inscription.zoneName,
          inscription.userName,
          inscription.userEmail,
          inscription.status,
          horaDeValencia(inscription.createdAt),
        ])
      }
    }
    const csv = rows
      .map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(';'))
      .join('\r\n')
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `ofrenda-${plan.edition.year}-por-plazas.csv`
    // El enlace tiene que estar en el documento y la URL no se puede revocar
    // en el mismo instante: en varios navegadores eso cancela la descarga.
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 0)
  }

  function freeSeatsFor(inscription: AdminInscription): PlanSeat[] {
    const zone = plan.zones.find((candidate) => candidate.name === inscription.zoneName)
    if (!zone) return []
    return zone.rows
      .flatMap((row) => row.seats)
      .filter((seat) => !seat.participantId && !seat.blocked && !seat.holdUserId)
  }

  const needle = query.trim().toLowerCase()
  const filtered = inscriptions.filter((inscription) => {
    if (!needle) return true
    return (
      inscription.code.toLowerCase().includes(needle) ||
      inscription.userEmail.toLowerCase().includes(needle) ||
      inscription.userName.toLowerCase().includes(needle) ||
      inscription.zoneName.toLowerCase().includes(needle) ||
      inscription.people.some((person) => person.name.toLowerCase().includes(needle))
    )
  })

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-stone-900">Administración</h2>
          <p className="text-sm text-stone-600">
            {plan.edition.title} · {plan.edition.status === 'open' ? 'abierta' : 'cerrada'}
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

      <nav className="flex max-w-full flex-wrap gap-1 rounded-xl bg-stone-100 p-1 text-sm font-medium">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-2 transition ${
              tab === item.id ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-600'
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
                  onChange={(e) => setBlockMode(e.target.checked)}
                  className="h-4 w-4"
                />
                Modo bloquear plazas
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
              <input
                type="number"
                min={3}
                max={5}
                value={newRowSeats}
                onChange={(e) => setNewRowSeats(Number(e.target.value))}
                className="w-20 rounded-lg border border-stone-300 px-2 py-1.5"
                aria-label="Plazas de la fila nueva"
                title="Norma de la ofrenda: 5 plazas por fila (3 o 4 solo al final)"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(() => backend.adminAddRow(zoneForRow, '', newRowSeats))}
                className="rounded-lg bg-[#8a1c2b] px-3 py-1.5 font-semibold text-white disabled:opacity-60"
              >
                Añadir fila
              </button>
            </div>
          </div>
          <p className="mb-3 text-xs text-stone-500">
            Norma de la ofrenda: filas de 5. Solo la última fila de cada zona puede
            tener 3 o 4 plazas.
          </p>

          <SeatMap plan={plan} userId={null} selected={[]} onSeatClick={onSeatClick} />

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {plan.zones.map((zone) => (
              <ZoneRows
                key={zone.id}
                zone={zone}
                busy={busy}
                onResize={(rowId, seats) => void run(() => backend.adminSetRowSeats(rowId, seats))}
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

      {tab === 'inscripciones' && (
        <section className="rounded-2xl border border-stone-200 bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-stone-900">Inscripciones</h3>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar por nombre, email, código o zona"
              className="w-full rounded-lg border border-stone-300 px-3 py-1.5 text-sm sm:w-80"
            />
          </div>
          <p className="mb-3 text-xs text-stone-500">
            Para apuntar a alguien sin correo, ve a <strong>Plano</strong> y marca{' '}
            <strong>«Apuntar sin correo»</strong>: se genera su resguardo sin crear cuenta.
          </p>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-stone-500">
                  <th className="pb-2">Código</th>
                  <th className="pb-2">Cuenta</th>
                  <th className="pb-2">Personas</th>
                  <th className="pb-2">Estado</th>
                  <th className="pb-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {filtered.map((inscription) => (
                  <tr key={inscription.id}>
                    <td className="py-2 pr-3 align-top font-mono text-xs text-stone-800">
                      {inscription.code}
                    </td>
                    <td className="py-2 pr-3 align-top text-stone-700">
                      <div>{inscription.userName || 'Sin titular'}</div>
                      {inscription.assisted ? (
                        <div className="text-xs font-medium text-amber-800">
                          Sin correo · apuntada por la comisión
                        </div>
                      ) : (
                        <div className="text-xs text-stone-500">{inscription.userEmail}</div>
                      )}
                    </td>
                    <td className="py-2 pr-3 align-top text-stone-700">
                      {inscription.people.length === 0 && (
                        <div className="text-xs text-stone-400">Sin personas</div>
                      )}
                      {inscription.people.map((person) => (
                        <div
                          key={person.id}
                          className="flex flex-wrap items-center gap-1.5 py-0.5 text-xs"
                        >
                          <span>
                            {person.name} · {person.seatLabel}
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
                    <td className="py-2 pr-3 align-top">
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
                    <td className="py-2 align-top text-right">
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
                    <td colSpan={5} className="py-4 text-sm text-stone-500">
                      No hay inscripciones que coincidan.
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
          <h3 className="mb-1 font-semibold text-stone-900">Solicitudes de cambio</h3>
          <p className="mb-3 text-sm text-stone-600">
            Lo que piden los falleros desde «Mi inscripción». Al resolverlo, el fallero lo ve en
            su resguardo.
          </p>

          {requests.length === 0 && (
            <p className="py-4 text-sm text-stone-500">No hay solicitudes.</p>
          )}

          <ul className="space-y-2">
            {requests.map((request) => (
              <li
                key={request.id}
                className={`rounded-xl border p-3 ${
                  request.status === 'open' ? 'border-amber-300 bg-amber-50/60' : 'border-stone-200'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm">
                    <span className="font-mono text-xs text-stone-700">{request.inscriptionCode}</span>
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
  onResize,
  onDelete,
  onReserve,
}: {
  zone: PlanZone
  busy: boolean
  onResize: (rowId: string, seats: number) => void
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
                disabled={busy || row.seats.length <= 3}
                onClick={() => onResize(row.id, row.seats.length - 1)}
                className="h-6 w-6 rounded border border-stone-300 text-stone-700 disabled:opacity-40"
                aria-label={`Quitar una plaza a ${row.label}`}
              >
                −
              </button>
              <button
                type="button"
                disabled={busy || row.seats.length >= 5}
                onClick={() => onResize(row.id, row.seats.length + 1)}
                className="h-6 w-6 rounded border border-stone-300 text-stone-700 disabled:opacity-40"
                aria-label={`Añadir una plaza a ${row.label}`}
              >
                +
              </button>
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
