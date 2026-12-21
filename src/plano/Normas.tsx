import { useState, type ReactNode } from 'react'

// Una sola fuente para las normas: las mismas en el acceso (antes de tener
// cuenta) y dentro del plano, con los números de la edición en curso.
export type NormasDatos = {
  isAdmin: boolean
  /** null = aún no se conoce (acceso sin conexión): esa regla no se enseña. */
  maxPerUser: number | null
  sameZoneRule: boolean | null
}

// El tope de plazas es el de los falleros. La comisión apunta desde el panel y
// no tiene límite, así que esa regla no se le enseña: estas normas no hablan de
// lo que puede hacer la comisión.
export function reglasDeLaOfrenda({
  isAdmin,
  maxPerUser,
  sameZoneRule,
}: NormasDatos): ReactNode[] {
  return [
    ...(!isAdmin && maxPerUser !== null
      ? [
          <>
            Hasta <strong>{maxPerUser} plazas por inscripción</strong>, titular incluido (8 si
            alguna plaza es de Familias). Si sois más, habla con la comisión.
          </>,
        ]
      : []),
    ...(sameZoneRule
      ? [
          <>
            Todas las plazas de una inscripción, de la <strong>misma zona</strong> (bloque).
          </>,
        ]
      : []),
    <>
      Hay dos ofrendas: <strong>Valencia</strong> y <strong>Burjassot</strong>. Cada una tiene su
      propio plano: apuntarte a una no ocupa plaza en la otra.
    </>,
    <>
      Los bloques son Carros, Niñas, Niños, Familias, Parejas, Mujeres y Hombres. Puedes mezclar
      bloques en una misma inscripción.
    </>,
    <>
      Cada persona indica si es <strong>fallera o no</strong>. Quien no es fallero lleva un
      asterisco (*) en su plaza.
    </>,
    <>
      Las <strong>dos últimas filas de Mujeres y Hombres</strong> se ven pero solo las abre la
      comisión.
    </>,
    <>
      Las plazas quedan <strong>retenidas 10 minutos</strong> mientras rellenas los datos; si se
      agota el tiempo, se liberan solas.
    </>,
    <>
      Dentro del plazo, puedes <strong>cambiar de plaza, liberar plazas o anular tu
      inscripción</strong> desde «Mi inscripción». Los nombres solo los cambia la comisión.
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
          Continuant amb l’aprovat en{' '}
          <strong>junta extraordinària del dia 10 de gener de 2024</strong> sobre la desfilada en
          família en les ofrenes tant de Burjassot com de València, les normes continuaran sent les
          mateixes amb les mateixes condicions i regles a seguir.
        </p>
        <h4 className="mt-3 text-xs font-bold tracking-wide text-amber-900 uppercase">
          Manera de desfilar
        </h4>
        <dl className="mt-1 grid gap-1">
          <div>
            <dt className="inline font-semibold">FAMÍLIES:</dt>{' '}
            <dd className="inline">
              Sempre amb mínim un infantil, parella del braç, xiquets de la mà.
            </dd>
          </div>
          <div>
            <dt className="inline font-semibold">PARELLES:</dt>{' '}
            <dd className="inline">Es desfilarà del braç per a identificar el format.</dd>
          </div>
          <div>
            <dt className="inline font-semibold">GRUPALS:</dt>{' '}
            <dd className="inline">
              Manera de desfilar tradicional, 6 persones per fila, enviar files completes.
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
