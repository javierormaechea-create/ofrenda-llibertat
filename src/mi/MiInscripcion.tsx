import { useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { describeError } from '../lib/backend'
import {
  fechaLargaDeValencia,
  horaCortaDeValencia,
  horaDeValencia,
} from '../lib/diaValencia'
import type { MyChangeRequest, MyInscription, Plan } from '../lib/types'
import { zonasDePersonas } from '../lib/zonas'
import { freeSeat } from '../plano/SeatMap'
import { BolsaLiberadas } from './BolsaLiberadas'

const plazoAbierto = (inscription: MyInscription) =>
  !inscription.changeDeadline || Date.now() <= Date.parse(inscription.changeDeadline)

function textoDePlazo(inscription: MyInscription) {
  if (!inscription.changeDeadline) {
    return 'Puedes cambiar de plaza o anular tu inscripción mientras la edición siga abierta.'
  }
  const cuando = `${fechaLargaDeValencia(inscription.changeDeadline)} a las ${horaCortaDeValencia(
    inscription.changeDeadline,
  )} (hora de Valencia)`
  if (!plazoAbierto(inscription)) {
    return `El plazo para cambiar plazas o anular la inscripción terminó el ${cuando}. Para algo excepcional, escribe a la comisión en el formulario de abajo.`
  }
  return `Puedes cambiar de plaza o anular tu inscripción hasta el ${cuando}.`
}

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
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [changing, setChanging] = useState<{
    participantId: string
    name: string
    currentSeat: string
    inscription: MyInscription
  } | null>(null)
  const [changePlan, setChangePlan] = useState<Plan | null>(null)
  const [changeLoading, setChangeLoading] = useState(false)
  const [changeSeatId, setChangeSeatId] = useState('')
  const [changeError, setChangeError] = useState('')
  const [changeBusy, setChangeBusy] = useState(false)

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
        {notice && (
          <p
            role="status"
            className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
          >
            {notice}
          </p>
        )}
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
    setNotice('')
    try {
      await backend.removeMyParticipant(person.id)
      setInscriptions(await backend.myInscriptions())
      setNotice('Plaza liberada. El cambio queda registrado en la auditoría.')
    } catch (err) {
      setError(describeError(err))
    } finally {
      setBusy(false)
    }
  }

  async function cancelInscription(inscription: MyInscription) {
    if (
      !window.confirm(
        `¿Anular la inscripción ${inscription.code}? Se liberarán todas sus plazas y no se puede deshacer.`,
      )
    ) {
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await backend.cancelMyInscription(inscription.id)
      setInscriptions(await backend.myInscriptions())
      setNotice(
        `Has anulado la inscripción ${inscription.code}. Las plazas quedan libres y el cambio queda registrado en la auditoría.`,
      )
    } catch (err) {
      setError(describeError(err))
    } finally {
      setBusy(false)
    }
  }

  async function openChange(
    inscription: MyInscription,
    person: { id: string; name: string; seatLabel: string },
  ) {
    setChanging({
      participantId: person.id,
      name: person.name,
      currentSeat: person.seatLabel,
      inscription,
    })
    setChangePlan(null)
    setChangeSeatId('')
    setChangeError('')
    setChangeLoading(true)
    try {
      const plan = await backend.loadPlan(inscription.venueSlug ?? 'valencia')
      setChangePlan(plan)
    } catch (err) {
      setChangeError(describeError(err))
    } finally {
      setChangeLoading(false)
    }
  }

  async function saveChange() {
    if (!changing || !changeSeatId) return
    setChangeBusy(true)
    setChangeError('')
    try {
      await backend.changeMySeat(changing.participantId, changeSeatId)
      setInscriptions(await backend.myInscriptions())
      setChanging(null)
      setNotice('Plaza cambiada. El cambio queda registrado en la auditoría.')
    } catch (err) {
      setChangeError(describeError(err))
    } finally {
      setChangeBusy(false)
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

  // Cuando la edición exige un solo bloque, solo se puede cambiar dentro del
  // bloque actual: se ocultan los demás para no ofrecer algo que el servidor
  // rechazaría con cross_zone.
  const zonaActualCambio = changing?.currentSeat.split(' · ')[0]?.trim() ?? ''
  const zonasCambio =
    changePlan?.zones
      .map((zone) => ({
        id: zone.id,
        name: zone.name,
        seats: zone.rows.flatMap((row) =>
          row.seats
            .filter(freeSeat)
            .map((seat) => ({ id: seat.seatId, label: `${row.label} · plaza ${seat.position}` })),
        ),
      }))
      .filter((zone) => zone.seats.length > 0)
      .filter((zone) => !changePlan?.edition.sameZoneRule || zone.name === zonaActualCambio) ?? []
  const hayLibres = zonasCambio.length > 0

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <BolsaLiberadas onVerPlano={onVerPlano} />

      {notice && (
        <p
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
        >
          {notice}
        </p>
      )}

      {inscriptions.map((inscription) => {
        const abierto = plazoAbierto(inscription)
        const zonas = zonasDePersonas(inscription.people, inscription.zoneName)
        return (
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
                  {zonas.length > 0
                    ? `${zonas.length === 1 ? 'Zona' : 'Zonas'} ${zonas.join(', ')} · `
                    : ''}
                  {fechaLargaDeValencia(inscription.createdAt)}
                </p>
              </div>
              <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                Confirmada
              </span>
            </div>

            <p
              className={`mt-4 rounded-lg px-3 py-2 text-xs leading-relaxed ${
                abierto ? 'bg-stone-50 text-stone-600' : 'bg-amber-50 text-amber-900'
              }`}
            >
              {textoDePlazo(inscription)}
            </p>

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
                      {abierto && (
                        <div className="flex flex-wrap justify-end gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void openChange(inscription, person)}
                            className="text-xs font-medium text-[#8a1c2b] underline-offset-2 hover:underline disabled:opacity-50"
                          >
                            Cambiar plaza
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void remove(person)}
                            className="text-xs font-medium text-red-700 underline-offset-2 hover:underline disabled:opacity-50"
                          >
                            Quitar
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {inscription.people.some((person) => person.isFallero === false) && (
              <p className="mt-2 text-xs text-stone-500">* No fallero/a</p>
            )}

            {abierto && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-stone-100 pt-4">
                <p className="text-xs leading-relaxed text-stone-500">
                  El cambio es a una plaza libre de la misma ofrenda. No se puede cambiar a otra
                  ofrenda ni a filas reservadas. La plaza anterior queda libre.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void cancelInscription(inscription)}
                  className="rounded-lg border border-red-300 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                >
                  Anular inscripción
                </button>
              </div>
            )}
          </div>
        )
      })}

      <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
        {error && (
          <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
        )}
        <p className="text-xs leading-relaxed text-stone-500">
          Puedes cambiar de plaza, quitar a una persona o anular tu inscripción dentro del plazo.
          Todo cambio queda registrado en la auditoría. Nunca puedes tocar plazas de otra cuenta.
          Para corregir un nombre, usa el formulario de abajo.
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

      {changing && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cambio-plaza-title"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl">
            <h3 id="cambio-plaza-title" className="text-lg font-bold text-stone-900">
              Cambiar plaza de {changing.name}
            </h3>
            <p className="mt-1 text-sm text-stone-600">Plaza actual: {changing.currentSeat}</p>
            <p className="mt-2 text-xs leading-relaxed text-stone-500">
              Elige una plaza libre de la misma ofrenda. No se puede cambiar a otra ofrenda ni a
              filas reservadas. La plaza anterior queda libre y el cambio queda en la auditoría.
            </p>

            {changeLoading && <p className="mt-4 text-sm text-stone-500">Cargando plazas libres…</p>}
            {changeError && (
              <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                {changeError}
              </p>
            )}

            {changePlan?.edition.sameZoneRule && (
              <p className="mt-3 rounded-lg bg-stone-50 px-3 py-2 text-xs leading-relaxed text-stone-600">
                Esta edición exige un solo bloque: solo puedes cambiar a una plaza libre de tu
                bloque actual.
              </p>
            )}

            {!changeLoading && changePlan && (
              <>
                {!hayLibres ? (
                  <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    {changePlan?.edition.sameZoneRule
                      ? 'No hay plazas libres en tu bloque. Prueba más tarde o habla con la comisión.'
                      : 'No hay plazas libres en esta ofrenda. Prueba más tarde o habla con la comisión.'}
                  </p>
                ) : (
                  <label className="mt-4 block text-sm font-medium text-stone-700">
                    Nueva plaza
                    <select
                      value={changeSeatId}
                      onChange={(e) => setChangeSeatId(e.target.value)}
                      className="mt-1 block w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="">Elige una plaza libre</option>
                      {zonasCambio.map((zone) => (
                        <optgroup key={zone.id} label={zone.name}>
                          {zone.seats.map((seat) => (
                            <option key={seat.id} value={seat.id}>
                              {seat.label}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setChanging(null)}
                disabled={changeBusy}
                className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-700 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!changeSeatId || changeBusy || changeLoading}
                onClick={() => void saveChange()}
                className="rounded-lg bg-[#8a1c2b] px-4 py-2 text-sm font-semibold text-white hover:bg-[#6b1421] disabled:opacity-50"
              >
                Confirmar cambio
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
