import { useState, type ReactNode } from 'react'

// Una sola fuente para las normas: las mismas en el acceso (antes de tener
// cuenta) y dentro del plano, con los números de la edición en curso.
export type NormasDatos = {
  isAdmin: boolean
  /** null = aún no se conoce (acceso sin conexión): esa regla no se enseña. */
  maxPerUser: number | null
  sameZoneRule: boolean | null
}

// Lo que atañe a la comisión (cuánta gente puede apuntar de una vez) no se
// enseña a los falleros: solo lo ve la propia comisión en el panel.
export function reglasDeLaOfrenda({
  isAdmin,
  maxPerUser,
  sameZoneRule,
}: NormasDatos): ReactNode[] {
  return [
    ...(isAdmin
      ? [
          <>
            La comisión apunta <strong>sin tope</strong> de plazas por inscripción.
          </>,
        ]
      : maxPerUser !== null
        ? [
            <>
              Hasta <strong>{maxPerUser} plazas por inscripción</strong>. Si sois más, habla con
              la comisión.
            </>,
          ]
        : []),
    ...(sameZoneRule
      ? [
          <>
            Todas las plazas de una inscripción, de la <strong>misma zona</strong>: Infantil,
            Familias, Mujeres u Hombres.
          </>,
        ]
      : []),
    <>
      Las plazas quedan <strong>retenidas 10 minutos</strong> mientras rellenas los datos; si se
      agota el tiempo, se liberan solas.
    </>,
    <>
      Al confirmar, las plazas y los nombres solo los cambia la comisión. Tú puedes{' '}
      <strong>liberar plazas</strong> desde «Mi inscripción».
    </>,
    <>
      Cada plaza ocupada dice <strong>quién la reserva</strong> al tocarla, y la lista completa
      está en «Quién está apuntado».
    </>,
  ]
}

export function Normas({
  datos,
  className = '',
  plegable = true,
}: {
  datos: NormasDatos
  className?: string
  plegable?: boolean
}) {
  // Se ven al entrar; en el móvil ocupan media pantalla y se pueden plegar para
  // llegar antes al plano.
  const [abiertas, setAbiertas] = useState(true)
  const reglas = reglasDeLaOfrenda(datos)

  return (
    <section
      aria-labelledby="normas"
      className={`rounded-2xl border border-amber-300 bg-amber-50 p-4 shadow-sm ${className}`}
    >
      <div className="flex items-start justify-between gap-2">
        <h3 id="normas" className="text-sm font-bold tracking-wide text-amber-900 uppercase">
          Normas de la Ofrenda
        </h3>
        {plegable && (
          <button
            type="button"
            onClick={() => setAbiertas((abiertasAhora) => !abiertasAhora)}
            aria-expanded={abiertas}
            aria-controls="normas-lista"
            className="shrink-0 rounded-lg border border-amber-300 px-2.5 py-1 text-xs font-semibold text-amber-900 lg:hidden"
          >
            {abiertas ? 'Ocultar' : 'Ver normas'}
          </button>
        )}
      </div>
      {/* Lo aprobado en junta no cambia con la edición: va antes que las
          reglas de la edición y se pliega junto con ellas en el móvil. */}
      <div
        id="manera-de-desfilar"
        className={`mt-2 rounded-xl border border-amber-200 bg-amber-100/70 p-3 text-sm leading-relaxed text-amber-950 ${
          plegable && !abiertas ? 'hidden lg:block' : ''
        }`}
      >
        <p>
          Según lo aprobado en la <strong>junta extraordinaria del 10 de enero de 2024</strong>{' '}
          sobre la desfilada en familia en las ofrendas, tanto de Burjassot como de València, las
          normas siguen siendo las mismas, con las mismas condiciones y las mismas reglas.
        </p>
        <h4 className="mt-3 text-xs font-bold tracking-wide text-amber-900 uppercase">
          Manera de desfilar
        </h4>
        <dl className="mt-1 grid gap-1">
          <div>
            <dt className="inline font-semibold">Familias:</dt>{' '}
            <dd className="inline">
              siempre con un mínimo de un infantil, la pareja del brazo y los niños de la mano.
            </dd>
          </div>
          <div>
            <dt className="inline font-semibold">Parejas:</dt>{' '}
            <dd className="inline">se desfila del brazo, para identificar el formato.</dd>
          </div>
          <div>
            <dt className="inline font-semibold">Grupales:</dt>{' '}
            <dd className="inline">
              manera de desfilar tradicional de 6 personas por fila, enviando filas completas.
            </dd>
          </div>
        </dl>
      </div>
      <ol
        id="normas-lista"
        className={`mt-2 grid gap-2 text-sm leading-relaxed text-amber-950 sm:grid-cols-2 ${
          plegable ? `lg:grid ${abiertas ? '' : 'hidden'}` : ''
        }`}
      >
        {reglas.map((rule, index) => (
          <li key={index} className="flex gap-2">
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#8a1c2b] text-[11px] font-bold text-white">
              {index + 1}
            </span>
            <span>{rule}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}
