import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { describeError } from '../lib/backend'
import type { AdminInscription, Plan, PlanSeat, PlanZone } from '../lib/types'
import { SeatMap } from '../plano/SeatMap'

export function AdminPage({
  plan,
  onRefresh,
}: {
  plan: Plan
  onRefresh: () => Promise<void>
}) {
  const { backend } = useAuth()
  const [inscriptions, setInscriptions] = useState<AdminInscription[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [blockMode, setBlockMode] = useState(false)
  const [newRowSeats, setNewRowSeats] = useState(6)
  const [zoneForRow, setZoneForRow] = useState(plan.zones[0]?.id ?? '')
  const [query, setQuery] = useState('')

  const load = async () => {
    try {
      setInscriptions(await backend.adminListInscriptions())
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
      people: inscriptions
        .filter((i) => i.status === 'confirmed')
        .reduce((sum, i) => sum + i.people.length, 0),
    }
  }, [plan, inscriptions])

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
      await onRefresh()
      await load()
    } catch (err) {
      setError(describeError(err))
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
          new Date(inscription.createdAt).toLocaleString('es-ES'),
        ])
      }
    }
    const csv = rows
      .map((row) => row.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(';'))
      .join('\r\n')
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `ofrenda-${plan.edition.year}-por-plazas.csv`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  const filtered = inscriptions.filter((inscription) => {
    const needle = query.trim().toLowerCase()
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
            onClick={() => window.print()}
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
              min={1}
              max={200}
              value={newRowSeats}
              onChange={(e) => setNewRowSeats(Number(e.target.value))}
              className="w-20 rounded-lg border border-stone-300 px-2 py-1.5"
              aria-label="Plazas de la fila nueva"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(() => backend.adminAddRow(zoneForRow, '', newRowSeats))
              }
              className="rounded-lg bg-[#8a1c2b] px-3 py-1.5 font-semibold text-white disabled:opacity-60"
            >
              Añadir fila
            </button>
          </div>
        </div>

        <SeatMap plan={plan} userId={null} selected={[]} onSeatClick={onSeatClick} />

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {plan.zones.map((zone) => (
            <ZoneRows
              key={zone.id}
              zone={zone}
              busy={busy}
              onResize={(rowId, seats) =>
                void run(() => backend.adminSetRowSeats(rowId, seats))
              }
              onDelete={(rowId) => void run(() => backend.adminDeleteRow(rowId))}
            />
          ))}
        </div>
      </section>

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
                  <td className="py-2 pr-3 font-mono text-xs text-stone-800">
                    {inscription.code}
                  </td>
                  <td className="py-2 pr-3 text-stone-700">
                    <div>{inscription.userName}</div>
                    <div className="text-xs text-stone-500">{inscription.userEmail}</div>
                  </td>
                  <td className="py-2 pr-3 text-stone-700">
                    {inscription.people.map((person) => (
                      <div key={person.seatLabel + person.name} className="text-xs">
                        {person.name} · {person.seatLabel}
                      </div>
                    ))}
                  </td>
                  <td className="py-2 pr-3">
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
                  <td className="py-2 text-right">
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
    </div>
  )
}

function ZoneRows({
  zone,
  busy,
  onResize,
  onDelete,
}: {
  zone: PlanZone
  busy: boolean
  onResize: (rowId: string, seats: number) => void
  onDelete: (rowId: string) => void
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
              <button
                type="button"
                disabled={busy || row.seats.length <= 1}
                onClick={() => onResize(row.id, row.seats.length - 1)}
                className="h-6 w-6 rounded border border-stone-300 text-stone-700 disabled:opacity-40"
                aria-label={`Quitar una plaza a ${row.label}`}
              >
                −
              </button>
              <button
                type="button"
                disabled={busy || row.seats.length >= 200}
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
