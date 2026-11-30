import { useMemo, useState } from 'react'
import type { AdminPerson, PlanSeat } from '../lib/types'

export type PersonDialogMode = 'edit' | 'move'

/**
 * Un solo diálogo para dos tareas del panel: corregir el nombre de un integrante
 * y cambiarlo de butaca. La plaza nunca se toca al editar, y el nombre nunca se
 * toca al mover, para que cada acción deje una huella clara en la auditoría.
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
  const [seatId, setSeatId] = useState(seats[0]?.seatId ?? '')

  const byRow = useMemo(() => {
    const groups = new Map<string, PlanSeat[]>()
    for (const seat of seats) {
      const list = groups.get(seat.rowLabel) ?? []
      list.push(seat)
      groups.set(seat.rowLabel, list)
    }
    return [...groups.entries()]
  }, [seats])

  const valid = mode === 'edit' ? firstName.trim() !== '' && lastName1.trim() !== '' : seatId !== ''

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
            {mode === 'edit' ? 'Corregir nombre' : 'Cambiar de plaza'}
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
          {person.name} · {person.seatLabel}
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
        ) : (
          <div className="mt-4">
            <label className="block text-sm font-medium text-stone-700">
              Plaza libre en la misma zona
              <select
                value={seatId}
                onChange={(e) => setSeatId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2"
                required
              >
                {byRow.length === 0 && <option value="">No quedan plazas libres en esta zona</option>}
                {byRow.map(([label, list]) => (
                  <optgroup key={label} label={label}>
                    {list.map((seat) => (
                      <option key={seat.seatId} value={seat.seatId}>
                        {seat.rowLabel} · plaza {seat.position}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <p className="mt-2 text-xs text-stone-500">
              No se puede cambiar de zona: la inscripción entera comparte zona. Si hace falta,
              anula la inscripción y vuelve a hacerla.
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
            {busy ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </form>
    </div>
  )
}
