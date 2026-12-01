import type { Person, Plan } from '../lib/types'

function seatLabel(plan: Plan, seatId: string) {
  for (const zone of plan.zones) {
    for (const row of zone.rows) {
      const seat = row.seats.find((s) => s.seatId === seatId)
      if (seat) return `${zone.name} · ${row.label} · plaza ${seat.position}`
    }
  }
  return ''
}

export function Receipt({
  code,
  people,
  plan,
  assisted = false,
  onDone,
  onRefresh,
}: {
  code: string
  people: Person[]
  plan: Plan
  assisted?: boolean
  onDone: () => void
  onRefresh: () => Promise<void>
}) {
  const zone = people.length ? seatLabel(plan, people[0].seatId).split(' · ')[0] : ''

  return (
    <div className="mx-auto max-w-2xl">
      <div className="rounded-2xl border border-emerald-200 bg-white p-6 shadow-sm print:border-0 print:shadow-none">
        <p className="text-xs font-semibold uppercase tracking-[0.25em] text-emerald-700">
          Inscripción confirmada
        </p>
        <h2 className="mt-2 text-2xl font-bold text-stone-900">{code}</h2>
        <p className="mt-1 text-sm text-stone-600">
          {plan.edition.title} · Zona {zone} ·{' '}
          {new Date().toLocaleDateString('es-ES', {
            day: '2-digit',
            month: 'long',
            year: 'numeric',
          })}
        </p>

        <table className="mt-6 w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-stone-500">
              <th className="pb-2">Persona</th>
              <th className="pb-2">Plaza</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {people.map((person) => (
              <tr key={person.seatId}>
                <td className="py-2 pr-3 text-stone-800">
                  {[person.firstName, person.lastName1, person.lastName2]
                    .filter(Boolean)
                    .join(' ')}
                  {person.isHolder && (
                    <span className="ml-2 rounded bg-stone-100 px-1.5 py-0.5 text-[10px] uppercase text-stone-600">
                      titular
                    </span>
                  )}
                </td>
                <td className="py-2 text-stone-600">{seatLabel(plan, person.seatId)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <p className="mt-6 rounded-lg bg-stone-50 px-3 py-2 text-xs leading-relaxed text-stone-600">
          {assisted
            ? 'Guarda o imprime este resguardo. Esta inscripción no está vinculada a ninguna cuenta ni correo: para cualquier cambio, habla con la comisión con este código.'
            : 'Guarda o imprime este resguardo. En «Mi inscripción» puedes consultarla y liberar plazas; para cambiar una plaza o corregir un nombre, solicítalo a la organización.'}
        </p>

        <div className="mt-6 flex flex-wrap gap-2 no-print">
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded-lg bg-[#8a1c2b] px-4 py-2.5 font-semibold text-white hover:bg-[#6b1421]"
          >
            Imprimir o guardar PDF
          </button>
          <button
            type="button"
            onClick={() => {
              void onRefresh()
              onDone()
            }}
            className="rounded-lg border border-stone-300 px-4 py-2.5 font-medium text-stone-700"
          >
            Volver al plano
          </button>
        </div>
      </div>
    </div>
  )
}
