import { useMemo, useState } from 'react'
import type { AdminPerson, PlanSeat } from '../lib/types'

export type PersonDialogMode = 'edit' | 'move'

/**
 * Un solo diálogo para dos tareas del panel: corregir el nombre de un integrante
 * y cambiarlo de butaca. La plaza nunca se toca al editar, y el nombre nunca se
 * toca al mover, para que cada acción deje una huella clara en la auditoría.
 *
 * Al mover se pregunta primero la fila y después la plaza, como en la compra de
 * entradas de un cine o un estadio: se ve el destino antes de confirmarlo.
 */
export function PersonDialog({
  mode,
  person,
  seats,
  busy,
  onClose,
  onSave,
}: {
  mode: PersonDialogMode
  person: AdminPerson
  seats: PlanSeat[]
  busy: boolean
  onClose: () => void
  onSave: (values: {
    firstName: string
    lastName1: string
    lastName2: string
    seatId: string
  }) => void
}) {
  const [firstName, setFirstName] = useState(person.firstName)
  const [lastName1, setLastName1] = useState(person.lastName1)
  const [lastName2, setLastName2] = useState(person.lastName2)

  const rows = useMemo(() => {
    const groups = new Map<string, PlanSeat[]>()
    for (const seat of seats) {
      const list = groups.get(seat.rowLabel) ?? []
      list.push(seat)
      groups.set(seat.rowLabel, list)
    }
    return [...groups.entries()].map(([label, list]) => ({
      label,
      seats: [...list].sort((a, b) => a.position - b.position),
    }))
  }, [seats])

  const [rowLabel, setRowLabel] = useState(rows[0]?.label ?? '')
  const [seatId, setSeatId] = useState(rows[0]?.seats[0]?.seatId ?? '')

  const rowSeats = rows.find((row) => row.label === rowLabel)?.seats ?? []
  const chosen = seats.find((seat) => seat.seatId === seatId)

  const valid =
    mode === 'edit' ? firstName.trim() !== '' && lastName1.trim() !== '' : seatId !== ''

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-stone-900/50 p-4">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="persona-titulo"
        onSubmit={(event) => {
          event.preventDefault()
          if (!valid || busy) return
          onSave({ firstName, lastName1, lastName2, seatId })
        }}
        className="my-8 w-full max-w-md rounded-2xl bg-white p-5 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="persona-titulo" className="text-lg font-bold text-stone-900">
            {mode === 'edit' ? 'Corregir nombre' : '¿Dónde lo quieres asignar?'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-2 py-1 text-stone-400 hover:text-stone-700"
            aria-label="Cerrar"
          >
            ✕
          </button>
        </div>

        <p className="mt-1 text-sm text-stone-600">
          {person.name} · ahora en {person.seatLabel}
        </p>

        {mode === 'edit' ? (
          <div className="mt-4 space-y-3">
            <label className="block text-sm font-medium text-stone-700">
              Nombre
              <input
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 outline-none focus:border-[#8a1c2b]"
              />
            </label>
            <label className="block text-sm font-medium text-stone-700">
              Primer apellido
              <input
                value={lastName1}
                onChange={(e) => setLastName1(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 outline-none focus:border-[#8a1c2b]"
              />
            </label>
            <label className="block text-sm font-medium text-stone-700">
              Segundo apellido
              <input
                value={lastName2}
                onChange={(e) => setLastName2(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 outline-none focus:border-[#8a1c2b]"
                placeholder="Opcional"
              />
            </label>
          </div>
        ) : rows.length === 0 ? (
          <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            No quedan plazas libres en esta zona. Para mover a esta persona hay que liberar
            una antes (mover a alguien o quitar a otra persona de su plaza).
          </p>
        ) : (
          <div className="mt-4 space-y-3">
            <label className="block text-sm font-medium text-stone-700">
              Fila
              <select
                value={rowLabel}
                onChange={(e) => {
                  const next = rows.find((row) => row.label === e.target.value)
                  setRowLabel(e.target.value)
                  setSeatId(next?.seats[0]?.seatId ?? '')
                }}
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2"
              >
                {rows.map((row) => (
                  <option key={row.label} value={row.label}>
                    {row.label} · {row.seats.length} libres
                  </option>
                ))}
              </select>
            </label>

            <div>
              <p className="text-sm font-medium text-stone-700">Plaza</p>
              <div className="mt-1 flex flex-wrap gap-2">
                {rowSeats.map((seat) => (
                  <button
                    key={seat.seatId}
                    type="button"
                    onClick={() => setSeatId(seat.seatId)}
                    aria-pressed={seat.seatId === seatId}
                    className={`h-10 w-10 rounded-lg border text-sm font-semibold transition ${
                      seat.seatId === seatId
                        ? 'border-[#8a1c2b] bg-[#8a1c2b] text-white'
                        : 'border-stone-300 bg-white text-stone-700 hover:border-stone-400'
                    }`}
                  >
                    {seat.position}
                  </button>
                ))}
              </div>
            </div>

            <p className="rounded-lg bg-stone-50 px-3 py-2 text-sm text-stone-700">
              {chosen ? (
                <>
                  Nuevo destino: <span className="font-semibold">{chosen.rowLabel} · plaza{' '}
                  {chosen.position}</span>
                </>
              ) : (
                'Elige fila y plaza.'
              )}
            </p>

            <p className="text-xs text-stone-500">
              Solo se puede mover dentro de la misma zona: la inscripción entera comparte zona
              (norma de la ofrenda). Las plazas bloqueadas o retenidas no aparecen.
            </p>
          </div>
        )}

        <div className="mt-5 flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={!valid || busy}
            className="flex-1 rounded-lg bg-[#8a1c2b] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          >
            {busy ? 'Guardando…' : mode === 'edit' ? 'Guardar' : 'Mover aquí'}
          </button>
        </div>
      </form>
    </div>
  )
}
