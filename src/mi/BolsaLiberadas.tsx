import { useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { fechaDeValencia } from '../lib/diaValencia'
import type { ReleasedSeat } from '../lib/types'

/**
 * Aviso de la bolsa: plazas que quedaron libres hace poco (al quitar a alguien
 * o al anular una inscripción) y siguen libres. Es solo un aviso dentro de la
 * app, sin correos: si no hay plazas, o si la consulta falla, no se pinta nada
 * y el resguardo de «Mi inscripción» se ve igual.
 */
export function BolsaLiberadas({ onVerPlano }: { onVerPlano?: () => void }) {
  const { backend } = useAuth()
  const [plazas, setPlazas] = useState<ReleasedSeat[]>([])

  useEffect(() => {
    let vivo = true
    // Envuelto en promesa: si el backend no trae la consulta, el aviso
    // simplemente no sale en vez de romper la pantalla.
    void Promise.resolve()
      .then(() => backend.releasedSeats())
      .then((lista) => {
        if (vivo) setPlazas(lista)
      })
      .catch(() => {
        // Sin datos no hay aviso: el resguardo es lo importante.
      })
    return () => {
      vivo = false
    }
  }, [backend])

  if (plazas.length === 0) return null

  const visibles = plazas.slice(0, 6)

  return (
    <section className="rounded-2xl border border-emerald-300 bg-emerald-50 p-5">
      <h2 className="text-base font-bold text-emerald-950">Plazas liberadas</h2>
      <p className="mt-1 text-sm leading-relaxed text-emerald-900">
        {plazas.length === 1
          ? 'Se ha liberado 1 plaza estos días y sigue libre.'
          : `Se han liberado ${plazas.length} plazas estos días y siguen libres.`}{' '}
        Si te falta alguna, cógela en el plano antes de que vuelva a ocuparse. No enviamos
        correos: el aviso está aquí.
      </p>
      <ul className="mt-3 flex flex-wrap gap-2 text-sm">
        {visibles.map((plaza) => (
          <li
            key={plaza.seatId}
            className="rounded-full border border-emerald-300 bg-white px-3 py-1 text-emerald-900"
            title={`Liberada el ${fechaDeValencia(plaza.releasedAt)}`}
          >
            {plaza.zoneName} · {plaza.rowLabel} · plaza {plaza.position}
          </li>
        ))}
        {plazas.length > visibles.length && (
          <li className="px-1 py-1 text-xs text-emerald-800">
            y {plazas.length - visibles.length} más
          </li>
        )}
      </ul>
      {onVerPlano && (
        <button
          type="button"
          onClick={onVerPlano}
          className="mt-4 rounded-lg bg-[#8a1c2b] px-4 py-2 text-sm font-semibold text-white hover:bg-[#6b1421]"
        >
          Ver el plano
        </button>
      )}
    </section>
  )
}
