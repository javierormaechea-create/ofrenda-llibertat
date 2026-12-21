import { useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { describeError } from '../lib/backend'
import { fechaLargaDeValencia, horaDeValencia } from '../lib/diaValencia'
import type { MyChangeRequest, MyInscription } from '../lib/types'
import { BolsaLiberadas } from './BolsaLiberadas'

export function MiInscripcion({ onVerPlano }: { onVerPlano?: () => void } = {}) {
  const { backend } = useAuth()
  const [inscriptions, setInscriptions] = useState<MyInscription[]>([])
  const [requests, setRequests] = useState<MyChangeRequest[]>([])
  const [requestsError, setRequestsError] = useState('')
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  const [dataError, setDataError] = useState('')
  const [busy, setBusy] = useState(false)

  // Las inscripciones y las solicitudes se piden por separado: si falla una,
  // la otra se sigue mostrando. El resguardo no depende del listado.
  useEffect(() => {
    let active = true
    void backend
      .myInscriptions()
      .then((result) => {
        if (active) setInscriptions(result)
      })
      .catch((err) => {
        if (active) setError(describeError(err))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [backend])

  useEffect(() => {
    let active = true
    void backend
      .myRequests()
      .then((mine) => {
        if (!active) return
        setRequests(mine)
        setRequestsError('')
      })
      .catch((err) => {
        if (active) setRequestsError(describeError(err))
      })
    return () => {
      active = false
    }
  }, [backend])

  if (loading) return <p className="text-sm text-stone-500">Cargando tu inscripción…</p>

  if (inscriptions.length === 0) {
    return (
      <div className="mx-auto max-w-xl space-y-6">
        {/* El aviso de plazas liberadas es justo para quien aún no tiene plaza. */}
        <BolsaLiberadas onVerPlano={onVerPlano} />
        <div className="rounded-2xl border border-stone-200 bg-white p-6 text-center">
          <h2 className="text-lg font-bold text-stone-900">
            {error ? 'No hemos podido cargar tu inscripción' : 'Todavía no tienes inscripción'}
          </h2>
          <p className="mt-2 text-sm text-stone-600">
            {error || 'Cuando confirmes tus plazas aparecerán aquí, con su código de resguardo.'}
          </p>
        </div>
      </div>
    )
  }

  async function downloadData() {
    setDataError('')
    try {
      const data = await backend.myData()
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `mis-datos-ofrenda-${inscriptions[0]?.code ?? 'ofrenda'}.json`
      // En el documento y con la URL viva un instante: si se revoca en el acto,
      // algunos navegadores cancelan la descarga.
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 0)
    } catch (err) {
      setDataError(describeError(err))
    }
  }

  async function remove(person: { id: string; name: string }) {
    if (
      !window.confirm(
        `¿Quitar a ${person.name} de su plaza? Queda libre y no se puede deshacer.`,
      )
    ) {
      return
    }
    setBusy(true)
    setError('')
    try {
      await backend.removeMyParticipant(person.id)
      setInscriptions(await backend.myInscriptions())
    } catch (err) {
      setError(describeError(err))
    } finally {
      setBusy(false)
    }
  }

  async function send() {
    setError('')
    try {
      await backend.requestChange(message, inscriptions[0]?.id)
      setSent(true)
      setMessage('')
      try {
        setRequests(await backend.myRequests())
        setRequestsError('')
      } catch (err) {
        setRequestsError(describeError(err))
      }
    } catch (err) {
      setError(describeError(err))
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <BolsaLiberadas onVerPlano={onVerPlano} />

      {inscriptions.map((inscription) => (
        <div
          key={inscription.id}
          className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.25em] text-[#8a1c2b]">
                Mi inscripción{inscription.venueName ? ` · ${inscription.venueName}` : ''}
              </p>
              <h2 className="mt-1 text-2xl font-bold text-stone-900">{inscription.code}</h2>
              <p className="text-sm text-stone-600">
                {inscription.venueName ? `Ofrenda de ${inscription.venueName} · ` : ''}
                {inscription.zoneName ? `Zona ${inscription.zoneName} · ` : ''}
                {fechaLargaDeValencia(inscription.createdAt)}
              </p>
            </div>
            <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
              Confirmada
            </span>
          </div>

          <table className="mt-5 w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-stone-500">
                <th className="pb-2">Persona</th>
                <th className="pb-2">Plaza</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {inscription.people.map((person) => (
                <tr key={person.id}>
                  <td className="py-2 pr-3 text-stone-800">
                    {person.name}
                    {person.isFallero === false && ' *'}
                  </td>
                  <td className="py-2 text-stone-600">{person.seatLabel}</td>
                  <td className="py-2 text-right">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void remove(person)}
                      className="text-xs font-medium text-red-700 underline-offset-2 hover:underline disabled:opacity-50"
                    >
                      Quitar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {inscription.people.some((person) => person.isFallero === false) && (
            <p className="mt-2 text-xs text-stone-500">* No fallero/a</p>
          )}
        </div>
      ))}

      <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
        {error && (
          <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
        )}
        <p className="text-xs leading-relaxed text-stone-500">
          Puedes quitar a una persona de tu inscripción: su plaza queda libre. Nunca puedes tocar
          plazas de otra cuenta. Para cambiar una plaza por otra, usa el formulario de abajo.
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void downloadData()}
            className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-700"
          >
            Descargar mis datos
          </button>
          <span className="text-xs text-stone-500">
            Un archivo JSON con tu cuenta, tus inscripciones y tus solicitudes.
          </span>
        </div>
        {dataError && (
          <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{dataError}</p>
        )}
      </div>

      <div className="rounded-2xl border border-stone-200 bg-white p-6">
        <h3 className="font-semibold text-stone-900">Solicitar un cambio</h3>
        <p className="mt-1 text-sm text-stone-600">
          Cuéntanos qué necesitas y la organización lo revisará.
        </p>
        {sent ? (
          <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            Solicitud enviada. Verás aquí si la comisión la marca resuelta o rechazada.
          </p>
        ) : (
          <>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={4}
              placeholder="Por ejemplo: cambiar a mi hijo de la fila 3 a la fila 4."
              className="mt-3 w-full rounded-lg border border-stone-300 px-3 py-2"
            />
            {error && (
              <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
            )}
            <button
              type="button"
              onClick={() => void send()}
              disabled={!message.trim()}
              className="mt-3 rounded-lg bg-[#8a1c2b] px-4 py-2 text-sm font-semibold text-white hover:bg-[#6b1421] disabled:opacity-50"
            >
              Enviar solicitud
            </button>
          </>
        )}
      </div>

      {(requests.length > 0 || requestsError) && (
        <div className="rounded-2xl border border-stone-200 bg-white p-6">
          <h3 className="font-semibold text-stone-900">Tus solicitudes</h3>
          {requestsError && (
            <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              No se han podido cargar tus solicitudes. Tu resguardo sigue disponible; vuelve a
              entrar más tarde para verlas.
            </p>
          )}
          <ul className="mt-3 space-y-2">
            {requests.map((request) => (
              <li key={request.id} className="rounded-xl border border-stone-200 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                      request.status === 'open'
                        ? 'bg-amber-100 text-amber-900'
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
                  <span className="text-xs text-stone-500">
                    {horaDeValencia(request.createdAt)}
                  </span>
                </div>
                <p className="mt-2 whitespace-pre-line text-sm text-stone-700">
                  {request.message}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
