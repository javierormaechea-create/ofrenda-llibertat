import { useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { BackendError, describeError } from '../lib/backend'
import type { Person, Plan, PlanSeat } from '../lib/types'
import { Normas } from './Normas'
import { SeatMap, freeSeat, seatState } from './SeatMap'
import { Receipt } from './Receipt'
import { PrintPlan } from '../admin/PrintPlan'

type Step = 'select' | 'people' | 'review'

function findSeat(plan: Plan, id: string): PlanSeat | undefined {
  for (const zone of plan.zones) {
    for (const row of zone.rows) {
      const seat = row.seats.find((s) => s.seatId === id)
      if (seat) return seat
    }
  }
  return undefined
}

export function PlanPage({
  plan,
  onRefresh,
  onVenueChange,
}: {
  plan: Plan
  onRefresh: () => Promise<void>
  /** Cambia a la otra ofrenda desde el resguardo. */
  onVenueChange?: (slug: string) => void
}) {
  const { backend, user } = useAuth()
  const [printOpen, setPrintOpen] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [step, setStep] = useState<Step>('select')
  const [people, setPeople] = useState<Person[]>([])
  const [expiresAt, setExpiresAt] = useState<string | null>(null)
  const [remaining, setRemaining] = useState(0)
  const [accepted, setAccepted] = useState(false)
  const [modal, setModal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [detail, setDetail] = useState<PlanSeat | null>(null)
  const [receipt, setReceipt] = useState<{
    code: string
    people: Person[]
    assisted: boolean
    otherVenueName?: string
    otherVenueSlug?: string
  } | null>(null)
  const [assisted, setAssisted] = useState(false)
  const [key, setKey] = useState(() => crypto.randomUUID())
  const [pickedZone, setPickedZone] = useState<string | null>(null)
  // Buscador de «Quién está apuntado» y plaza que se resalta al tocarla.
  const [busca, setBusca] = useState('')
  const [resaltada, setResaltada] = useState<string | null>(null)
  const hasHold = useRef(false)
  const panelRef = useRef<HTMLElement>(null)
  const mapaRef = useRef<HTMLElement>(null)
  const listaRef = useRef<HTMLDetailsElement>(null)
  const filaRef = useRef<HTMLButtonElement>(null)

  const max = plan.edition.maxPerUser
  // La comisión apunta grupos enteros; el fallero tiene 6 plazas (8 si alguna es
  // de Familias). El tope se calcula con las plazas elegidas.
  const capFor = (seatIds: string[]) => {
    if (plan.isAdmin) return Infinity
    const plazas = seatIds
      .map((id) => findSeat(plan, id))
      .map((seat) => plan.zones.find((zone) => zone.id === seat?.zoneId)?.seatsPerRow ?? max)
    return Math.max(max, ...plazas)
  }
  const limit = capFor(selected)
  const selectedSeats = useMemo(
    () => selected.map((id) => findSeat(plan, id)).filter((s): s is PlanSeat => Boolean(s)),
    [plan, selected],
  )

  // Una zona a la vez: 750 butacas seguidas son una página eterna en el móvil.
  // La pestaña activa se deduce de la elegida o, si no se ha tocado, de la
  // primera plaza: así sigue a la selección sin estado que sincronizar.
  const zoneId =
    pickedZone && plan.zones.some((zone) => zone.id === pickedZone)
      ? pickedZone
      : (selectedSeats[0]?.zoneId ?? plan.zones[0]?.id ?? '')
  const mapPlan = useMemo(
    () => ({ ...plan, zones: plan.zones.filter((zone) => zone.id === zoneId) }),
    [plan, zoneId],
  )
  // Quién está apuntado, con nombre y plaza: la comisión y los falleros
  // pueden revisarlo de una vez, sin ir plaza a plaza por el plano.
  const occupied = useMemo(
    () =>
      plan.zones.flatMap((zone) =>
        zone.rows.flatMap((row) =>
          row.seats
            .filter((seat) => seat.participantId)
            .map((seat) => ({
              seatId: seat.seatId,
              zoneId: zone.id,
              zoneName: zone.name,
              rowLabel: row.label,
              position: seat.position,
              name: seat.name,
              isFallero: seat.isFallero,
            })),
        ),
      ),
    [plan],
  )

  // Buscar sin acentos ni mayúsculas: «perez» encuentra «Pérez».
  const visibles = useMemo(() => {
    const limpia = (texto: string) =>
      texto
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
    const q = limpia(busca.trim())
    if (!q) return occupied
    return occupied.filter((seat) =>
      limpia(
        `${seat.name ?? ''} ${seat.zoneName} ${seat.rowLabel} plaza ${seat.position}`,
      ).includes(q),
    )
  }, [occupied, busca])

  /** Lleva el plano a esa butaca y la deja marcada. */
  function verEnElPlano(seat: (typeof occupied)[number]) {
    setResaltada(seat.seatId)
    setPickedZone(seat.zoneId)
    const completa = findSeat(plan, seat.seatId)
    if (completa) setDetail(completa)
    window.setTimeout(() => mapaRef.current?.scrollIntoView?.({ block: 'start' }), 80)
  }

  /** Abre «Quién está apuntado» con esa persona visible y marcada. */
  function verEnLista(seat: PlanSeat) {
    setDetail(null)
    setBusca('')
    setResaltada(seat.seatId)
    const lista = listaRef.current
    if (lista) lista.open = true
    window.setTimeout(() => {
      const fila = filaRef.current
      if (fila) {
        fila.scrollIntoView?.({ block: 'center' })
        fila.focus?.({ preventScroll: true })
      } else {
        lista?.scrollIntoView?.({ block: 'center' })
      }
    }, 80)
  }

  const zoneTabs = plan.zones.map((zone) => {
    const seats = zone.rows.flatMap((row) => row.seats)
    return {
      id: zone.id,
      name: zone.name,
      color: zone.colorFg,
      bg: zone.colorBg,
      free: seats.filter(freeSeat).length,
      chosen: seats.filter((seat) => selected.includes(seat.seatId)).length,
      adminOnlyRows: zone.adminOnlyLastRows ?? 0,
    }
  })

  // En el móvil el panel va debajo del plano: al pasar a rellenar datos o a
  // revisar, hay que llevarlo a la vista o parece que el botón no hizo nada.
  useEffect(() => {
    if (step === 'select') return
    if (window.matchMedia?.('(min-width: 1024px)').matches) return
    panelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }, [step])

  // Cuenta atrás de la retención
  useEffect(() => {
    if (!expiresAt) return
    const tick = () => {
      const left = Math.max(0, new Date(expiresAt).getTime() - Date.now())
      setRemaining(Math.floor(left / 1000))
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [expiresAt])

  // Al salir del plano no se dejan butacas retenidas: bloquearían a los demás
  // diez minutos y gastarían cuota en el siguiente intento.
  useEffect(
    () => () => {
      if (hasHold.current) void backend.releaseHolds()
    },
    [backend],
  )

  // Si otra persona ocupa una plaza que tenías seleccionada, la quitamos
  useEffect(() => {
    if (step !== 'select' || selected.length === 0) return
    const gone = selected.filter((id) => {
      const seat = findSeat(plan, id)
      return !seat || seat.participantId || seat.blocked
    })
    if (gone.length > 0) {
      setSelected((current) => current.filter((id) => !gone.includes(id)))
      setError('Alguien acaba de ocupar una de las plazas que habías elegido. Elige otra.')
    }
  }, [plan, step, selected])

  const clock = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(
    remaining % 60,
  ).padStart(2, '0')}`

  function toggle(seat: PlanSeat) {
    setError('')
    // Con los datos empezados el plano no es interactivo: no hay forma de que
    // la selección y los nombres se descuadren.
    const state = seatState(seat, selected, user?.id ?? null)
    // Las plazas apartadas son de una familia de honor: el fallero solo puede
    // verlas; la comisión sí las coge para sentarla.
    if (
      state === 'taken' ||
      state === 'blocked' ||
      state === 'held' ||
      (state === 'reserved' && !plan.isAdmin)
    ) {
      // Tocar una plaza ocupada deja un único aviso flotante con su nombre y un
      // botón para verlo en «Quién está apuntado», sin arrastrar la página.
      setDetail(seat)
      return
    }
    // Tocar el plano manda: se quita el resaltado de la lista.
    setResaltada(null)
    if (state === 'selected') {
      setSelected((current) => current.filter((id) => id !== seat.seatId))
      return
    }
    const nextLimit = capFor([...selected, seat.seatId])
    if (selected.length >= nextLimit) {
      setError(`Puedes elegir como máximo ${nextLimit} plazas por inscripción.`)
      return
    }
    const currentZone = selected.length ? findSeat(plan, selected[0])?.zoneId : undefined
    if (plan.edition.sameZoneRule && currentZone && currentZone !== seat.zoneId) {
      setError('Todas las plazas deben ser de la misma zona. Quita las anteriores o elige aquí.')
      return
    }
    setSelected((current) => [...current, seat.seatId])
  }

  async function startPeople() {
    if (selected.length === 0) {
      setError('Elige al menos una plaza en el plano.')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (assisted) {
        // Sin cuenta no hay retención que gastar: la comisión escribe los nombres
        // y confirma en el mismo paso.
        setExpiresAt(null)
      } else {
        const hold = await backend.holdSeats(selected)
        setExpiresAt(hold.expiresAt)
      }

      const parts = assisted ? [] : (user?.fullName ?? '').trim().split(/\s+/)
      const holder: Pick<Person, 'firstName' | 'lastName1' | 'lastName2'> = {
        firstName: parts[0] ?? '',
        lastName1: parts[1] ?? '',
        lastName2: parts.slice(2).join(' '),
      }
      // Si la reserva caducó y la persona vuelve a elegir las mismas plazas, los
      // nombres ya escritos se recuperan en lugar de empezar de cero.
      setPeople((previous) =>
        selected.map((seatId, index) => {
          const earlier = previous.find((person) => person.seatId === seatId)
          if (earlier) return { ...earlier, isHolder: index === 0 }
          return {
            seatId,
            firstName: index === 0 ? holder.firstName : '',
            lastName1: index === 0 ? holder.lastName1 : '',
            lastName2: index === 0 ? holder.lastName2 : '',
            isHolder: index === 0,
            isFallero: true,
          }
        }),
      )
      hasHold.current = !assisted
      setStep('people')
    } catch (err) {
      setError(describeError(err))
      await onRefresh()
      setSelected([])
    } finally {
      setBusy(false)
    }
  }

  function updatePerson(
    index: number,
    field: 'firstName' | 'lastName1' | 'lastName2',
    value: string,
  ) {
    setPeople((current) =>
      current.map((person, i) => (i === index ? { ...person, [field]: value } : person)),
    )
  }

  function setFallero(index: number, value: boolean) {
    setPeople((current) =>
      current.map((person, i) => (i === index ? { ...person, isFallero: value } : person)),
    )
  }

  function goReview() {
    const incomplete = people.some(
      (person) => !person.firstName.trim() || !person.lastName1.trim(),
    )
    if (incomplete) {
      setError('Cada persona necesita nombre y primer apellido.')
      return
    }
    setError('')
    setStep('review')
  }

  async function confirm() {
    setBusy(true)
    setError('')
    try {
      const result = assisted
        ? await backend.adminCreateAssisted(selected, people, key)
        : await backend.confirm(selected, people, key)
      // Si la cuenta no tiene inscripción en la otra ofrenda, el resguardo
      // ofrece apuntarse a ella.
      let otherVenueName: string | undefined
      let otherVenueSlug: string | undefined
      if (!assisted && plan.venue && plan.venues) {
        const otra = plan.venues.find((v) => v.slug !== plan.venue?.slug)
        if (otra) {
          try {
            const mias = (await backend.myInscriptions?.()) ?? []
            if (!mias.some((i) => i.venueName === otra.name)) {
              otherVenueName = otra.name
              otherVenueSlug = otra.slug
            }
          } catch {
            // Si no se puede comprobar, no se ofrece el atajo.
          }
        }
      }
      setReceipt({
        code: result.code,
        people,
        assisted,
        otherVenueName,
        otherVenueSlug,
      })
      setModal(false)
      setStep('select')
      setPeople([])
      setSelected([])
      setAccepted(false)
      setExpiresAt(null)
      setAssisted(false)
      setPickedZone(null)
      // Cada inscripción nueva necesita su propia clave: con la misma, el
      // reintento idempotente devolvería el resguardo anterior.
      setKey(crypto.randomUUID())
      hasHold.current = false
      await onRefresh()
    } catch (err) {
      setError(describeError(err))
      setModal(false)
      if (
        err instanceof BackendError &&
        (err.code === 'LL409' || err.code === 'LL410')
      ) {
        setStep('select')
        setSelected([])
        setAccepted(false)
        await onRefresh()
      }
    } finally {
      setBusy(false)
    }
  }

  const oscuro = plan.venue?.slug === 'burjassot'

  if (receipt) {
    return (
      <Receipt
        code={receipt.code}
        people={receipt.people}
        plan={plan}
        assisted={receipt.assisted}
        venueName={plan.venue?.name}
        otherVenueName={receipt.otherVenueName}
        onGoOther={
          receipt.otherVenueSlug
            ? () => {
                onVenueChange?.(receipt.otherVenueSlug as string)
                setReceipt(null)
              }
            : undefined
        }
        onDone={() => setReceipt(null)}
        onRefresh={onRefresh}
      />
    )
  }

  return (
    <div className="grid gap-6 pb-20 lg:grid-cols-[1fr_360px] lg:pb-0">
      <section ref={mapaRef} className="min-w-0 scroll-mt-20">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            {plan.venue && (
              <p className="mb-1 inline-flex rounded-full bg-[#8a1c2b] px-3 py-1 text-xs font-bold tracking-wide text-white uppercase">
                Ofrenda de {plan.venue.name}
              </p>
            )}
            <h2 className={`text-xl font-bold ${oscuro ? 'text-stone-50' : 'text-stone-900'}`}>
              {plan.edition.title}
            </h2>
            <p className={`text-sm ${oscuro ? 'text-stone-300' : 'text-stone-600'}`}>
              {plan.zones.reduce(
                (sum, zone) =>
                  sum +
                  zone.rows.reduce(
                    (count, row) =>
                      count +
                      row.seats.filter(
                        (seat) => !seat.participantId && !seat.blocked && !seat.holdUserId,
                      ).length,
                    0,
                  ),
                0,
              )}{' '}
              plazas libres
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPrintOpen(true)}
              className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm font-medium text-stone-700"
            >
              Imprimir plano
            </button>
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                plan.edition.status === 'open'
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-stone-200 text-stone-700'
              }`}
            >
              {plan.edition.status === 'open' ? 'Inscripciones abiertas' : 'Inscripciones cerradas'}
            </span>
          </div>
        </div>

        <Normas
          className="mt-4"
          datos={{
            isAdmin: plan.isAdmin,
            maxPerUser: max,
            sameZoneRule: plan.edition.sameZoneRule,
          }}
        />

        {zoneTabs.length > 1 && (
          <div className="mb-3 grid grid-cols-4 gap-1.5 sm:grid-cols-7 sm:gap-2">
            {zoneTabs.map((zone) => {
              const active = zone.id === zoneId
              return (
                <button
                  key={zone.id}
                  type="button"
                  onClick={() => setPickedZone(zone.id)}
                  aria-pressed={active}
                  className={`min-w-0 rounded-xl border px-1.5 py-1.5 text-left leading-tight transition sm:px-3 sm:py-2 ${
                    active
                      ? 'border-stone-300 shadow-sm'
                      : 'border-stone-200 opacity-75 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: active ? zone.bg : '#ffffff' }}
                >
                  <span
                    className="block text-[11px] font-semibold sm:text-sm"
                    style={{ color: zone.color }}
                  >
                    {zone.name}
                  </span>
                  <span className="block text-[10px] text-stone-600 sm:text-xs">
                    {zone.free} libres
                    {zone.chosen > 0
                      ? ` · ${zone.chosen} elegida${zone.chosen === 1 ? '' : 's'}`
                      : ''}
                  </span>
                  {zone.adminOnlyRows > 0 && (
                    <span
                      className="mt-0.5 block text-[9px] font-medium leading-[1.15] text-stone-600 sm:text-[10px]"
                      title={`Las ${zone.adminOnlyRows} últimas filas son solo para la comisión`}
                    >
                      {zone.adminOnlyRows === 1
                        ? 'Última fila: solo comisión'
                        : `Últimas ${zone.adminOnlyRows} filas: solo comisión`}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        )}

        <SeatMap
          plan={mapPlan}
          userId={user?.id ?? null}
          selected={selected}
          onSeatClick={toggle}
          interactive={step === 'select'}
          highlight={resaltada}
          oscuro={oscuro}
        />
      </section>

      {/* En ordenador el aviso va dentro de la columna lateral, sin tapar el plano.
          En el móvil queda fijo abajo para no perderlo al hacer scroll. */}
      <aside
        ref={panelRef}
        className="space-y-4 scroll-mt-4 lg:sticky lg:top-14 lg:self-start"
      >
        {detail && (
          <div
            role="status"
            className="fixed inset-x-4 bottom-24 z-30 mx-auto max-w-md rounded-xl border border-stone-300 bg-white p-3 text-sm shadow-xl lg:static lg:max-w-none"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-stone-900">
                  {detail.name ??
                    (detail.blocked
                      ? 'Plaza bloqueada'
                      : detail.reservedFor
                        ? `Apartada para ${detail.reservedFor}`
                        : 'Plaza retenida')}
                  {detail.name && detail.isFallero === false && ' *'}
                </p>
                <p className="text-stone-600">
                  {detail.zoneName} · {detail.rowLabel} · plaza {detail.position}
                </p>
                {detail.blocked && detail.blockReason && (
                  <p className="mt-1 text-stone-500">Motivo: {detail.blockReason}</p>
                )}
                {detail.participantId && detail.name && (
                  <button
                    type="button"
                    onClick={() => verEnLista(detail)}
                    className="mt-2 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                  >
                    Ver en Quién está apuntado
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="text-stone-400 hover:text-stone-700"
                aria-label="Cerrar detalle"
              >
                ✕
              </button>
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-stone-900">
              {step === 'select' && 'Tu selección'}
              {step === 'people' && 'Datos de los integrantes'}
              {step === 'review' && 'Revisión final'}
            </h3>
                          {step === 'select' ? (
              <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-semibold text-stone-700">
                {plan.isAdmin ? selected.length : `${selected.length}/${limit}`}
              </span>
            ) : assisted ? (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">
                Sin cuenta
              </span>
            ) : (
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                  remaining > 60 ? 'bg-blue-100 text-blue-800' : 'bg-amber-100 text-amber-900'
                }`}
              >
                {clock}
              </span>
            )}
          </div>

          {error && (
            <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
          )}

          {step === 'select' && (
            <>
              {selectedSeats.length === 0 ? (
                <p className="mt-3 text-sm leading-relaxed text-stone-600">
                  Pulsa una plaza verde para elegirla. Toca una plaza roja para ver quién la
                  ocupa, o abre «Quién está apuntado» para ver la lista entera.{' '}
                  {plan.edition.sameZoneRule
                    ? 'Todas las plazas deben ser de la misma zona: cambia de zona con las pestañas de arriba.'
                    : 'Puedes mezclar bloques: cambia de bloque con las pestañas de arriba.'}
                </p>
              ) : (
                <ul className="mt-3 space-y-1.5 text-sm">
                  {selectedSeats.map((seat) => (
                    <li key={seat.seatId} className="flex items-center justify-between gap-2">
                      <span className="text-stone-700">
                        {seat.zoneName} · {seat.rowLabel} · plaza {seat.position}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggle(seat)}
                        className="text-xs text-stone-500 underline-offset-2 hover:underline"
                      >
                        quitar
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {plan.isAdmin && (
                <label className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-950">
                  <input
                    type="checkbox"
                    checked={assisted}
                    onChange={(e) => setAssisted(e.target.checked)}
                    className="mt-0.5 h-4 w-4"
                  />
                  <span>
                    <strong>Apuntar sin correo (solo comisión).</strong> Marca esta casilla si la
                    persona no tiene cuenta en la web ni correo. Tú escribes sus datos y sus
                    plazas, y al confirmar se genera un resguardo con código para entregárselo.
                    Esa persona no podrá entrar en «Mi inscripción»; los cambios los hará la
                    comisión. No se retienen plazas.
                  </span>
                </label>
              )}
              <button
                type="button"
                onClick={() => void startPeople()}
                disabled={busy || plan.edition.status !== 'open' || selected.length === 0}
                className="mt-4 w-full rounded-lg bg-[#8a1c2b] px-4 py-2.5 font-semibold text-white transition hover:bg-[#6b1421] disabled:opacity-50"
              >
                {busy ? 'Reteniendo plazas…' : 'Continuar'}
              </button>
            </>
          )}

          {step === 'people' && (
            <>
              {!assisted && remaining <= 0 && (
                <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  La reserva temporal ha caducado. Vuelve a elegir las plazas.
                </p>
              )}
              <div className="mt-3 space-y-3">
                {people.map((person, index) => {
                  const seat = findSeat(plan, person.seatId)
                  return (
                    <div key={person.seatId} className="rounded-xl bg-stone-50 p-3">
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-stone-500">
                        {person.isHolder ? 'Titular · ' : ''}
                        {seat ? `${seat.zoneName} · ${seat.rowLabel} · plaza ${seat.position}` : ''}
                      </p>
                      <div className="grid gap-2">
                        <input
                          value={person.firstName}
                          onChange={(e) => updatePerson(index, 'firstName', e.target.value)}
                          placeholder="Nombre"
                          aria-label="Nombre"
                          className="w-full min-w-0 rounded-lg border border-stone-300 px-2.5 py-1.5"
                        />
                        <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0">
                          <input
                            value={person.lastName1}
                            onChange={(e) => updatePerson(index, 'lastName1', e.target.value)}
                            placeholder="Primer apellido"
                            aria-label="Primer apellido"
                            className="w-full min-w-0 rounded-lg border border-stone-300 px-2.5 py-1.5"
                          />
                          <input
                            value={person.lastName2}
                            onChange={(e) => updatePerson(index, 'lastName2', e.target.value)}
                            placeholder="Segundo apellido"
                            aria-label="Segundo apellido (opcional)"
                            className="w-full min-w-0 rounded-lg border border-stone-300 px-2.5 py-1.5"
                          />
                        </div>
                        <label className="flex items-center gap-2 text-sm text-stone-700">
                          <input
                            type="checkbox"
                            checked={person.isFallero !== false}
                            onChange={(e) => setFallero(index, e.target.checked)}
                            className="h-4 w-4"
                          />
                          <span>
                            Es fallero/a{' '}
                            <span className="text-xs text-stone-500">
                              (si no lo marcas, sale con asterisco *)
                            </span>
                          </span>
                        </label>
                      </div>
                    </div>
                  )
                })}
              </div>
              <p className="mt-3 text-xs text-stone-500">
                Si inscribes a menores, declaras ser su padre, madre o tutor legal.
              </p>
              <div className="mt-4 flex gap-2">
                <button
                  type="button"
                  onClick={() => setStep('select')}
                  className="flex-1 rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium text-stone-700"
                >
                  Volver
                </button>
                <button
                  type="button"
                  onClick={goReview}
                  className="flex-1 rounded-lg bg-[#8a1c2b] px-3 py-2 text-sm font-semibold text-white hover:bg-[#6b1421]"
                >
                  Revisar
                </button>
              </div>
            </>
          )}

          {step === 'review' && (
            <>
              <table className="mt-3 w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-stone-500">
                    <th className="pb-2">Persona</th>
                    <th className="pb-2">Plaza</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {people.map((person) => {
                    const seat = findSeat(plan, person.seatId)
                    return (
                      <tr key={person.seatId}>
                        <td className="py-2 pr-2 text-stone-800">
                          {[person.firstName, person.lastName1, person.lastName2]
                            .filter(Boolean)
                            .join(' ')}
                          {person.isFallero === false && ' *'}
                        </td>
                        <td className="py-2 text-stone-600">
                          {seat
                            ? `${seat.zoneName} · ${seat.rowLabel} · plaza ${seat.position}`
                            : ''}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>

              <label className="mt-4 flex items-start gap-2 text-sm text-stone-700">
                <input
                  type="checkbox"
                  checked={accepted}
                  onChange={(e) => setAccepted(e.target.checked)}
                  className="mt-0.5 h-4 w-4"
                />
                <span>
                  He revisado los nombres y las posiciones seleccionadas y confirmo que los
                  datos son correctos.
                </span>
              </label>

              <button
                type="button"
                disabled={!accepted || (!assisted && remaining <= 0)}
                onClick={() => setModal(true)}
                className="mt-4 w-full rounded-lg bg-[#8a1c2b] px-4 py-2.5 font-semibold text-white transition hover:bg-[#6b1421] disabled:opacity-50"
              >
                Confirmar inscripción
              </button>
              <button
                type="button"
                onClick={() => setStep('people')}
                className="mt-2 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium text-stone-700"
              >
                Volver y revisar
              </button>
            </>
          )}
        </div>

        <p
          className={`px-1 text-xs leading-relaxed ${
            oscuro ? 'text-stone-300' : 'text-stone-500'
          }`}
        >
          {assisted
            ? 'Inscripción de la comisión sin cuenta ni correo: no se retienen plazas. Al confirmar se genera el resguardo que se entrega al titular.'
            : 'Las plazas se retienen 10 minutos mientras rellenas los datos. Una vez confirmada, puedes cambiar de plaza, liberar plazas o anular la inscripción desde «Mi inscripción» dentro del plazo; para corregir un nombre, habla con la organización.'}
        </p>

        {occupied.length > 0 && (
          <details
            ref={listaRef}
            className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm"
          >
            <summary className="cursor-pointer font-semibold text-stone-900">
              Quién está apuntado ({occupied.length})
            </summary>
            <p className="mt-1 text-xs text-stone-500">
              Escribe un nombre o una plaza y toca el resultado para verlo en el plano.
            </p>
            <input
              type="search"
              value={busca}
              onChange={(event) => setBusca(event.target.value)}
              placeholder="Nombre, fila o plaza"
              aria-label="Buscar en quién está apuntado"
              className="mt-2 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-sm"
            />
            {occupied.some((seat) => seat.isFallero === false) && (
              <p className="mt-1 text-xs text-stone-500">* No fallero/a</p>
            )}
            <ul className="mt-2 max-h-72 divide-y divide-stone-100 overflow-auto text-sm">
              {visibles.map((seat) => {
                const activa = seat.seatId === resaltada
                return (
                  <li key={seat.seatId}>
                    <button
                      type="button"
                      ref={activa ? filaRef : undefined}
                      onClick={() => verEnElPlano(seat)}
                      aria-pressed={activa}
                      aria-label={`Ver en el plano ${seat.name ?? 'esta plaza'}, ${seat.zoneName} ${seat.rowLabel} plaza ${seat.position}`}
                      className={`-mx-1 w-full rounded px-1 py-1.5 text-left transition ${
                        activa ? 'bg-amber-100 ring-1 ring-amber-400' : 'hover:bg-stone-50'
                      }`}
                    >
                      <span className="block font-medium leading-snug text-stone-900">
                        {seat.name ?? '—'}
                        {seat.isFallero === false && ' *'}
                      </span>
                      <span className="block text-xs text-stone-500">
                        {seat.zoneName} · {seat.rowLabel} · plaza {seat.position}
                      </span>
                    </button>
                  </li>
                )
              })}
              {visibles.length === 0 && (
                <li className="py-2 text-sm text-stone-500">
                  Nadie coincide con «{busca.trim()}».
                </li>
              )}
            </ul>
            {busca.trim() !== '' && visibles.length > 0 && (
              <p className="mt-1 text-xs text-stone-500">
                {visibles.length} de {occupied.length}
              </p>
            )}
          </details>
        )}
      </aside>

      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
          >
            <h3 id="confirm-title" className="text-lg font-bold text-stone-900">
              ¿Estás seguro de confirmar la inscripción?
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-stone-600">
              {assisted
                ? 'Se creará una inscripción sin cuenta ni correo, a nombre del titular. El resguardo se podrá imprimir al terminar.'
                : 'Después podrás cambiar de plaza, quitar a personas o anular la inscripción desde «Mi inscripción» dentro del plazo; los nombres los corrige la organización.'}
            </p>
            <ul className="mt-3 space-y-1 text-sm text-stone-700">
              {people.map((person) => (
                <li key={person.seatId}>
                  {[person.firstName, person.lastName1, person.lastName2]
                    .filter(Boolean)
                    .join(' ')}
                  {person.isFallero === false && ' *'}
                </li>
              ))}
            </ul>
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => setModal(false)}
                className="flex-1 rounded-lg border border-stone-300 px-4 py-2.5 font-medium text-stone-700"
              >
                Volver y revisar
              </button>
              <button
                type="button"
                onClick={() => void confirm()}
                disabled={busy}
                className="flex-1 rounded-lg bg-[#8a1c2b] px-4 py-2.5 font-semibold text-white hover:bg-[#6b1421] disabled:opacity-60"
              >
                {busy ? 'Confirmando…' : 'Confirmar inscripción'}
              </button>
            </div>
          </div>
        </div>
      )}

      {printOpen && <PrintPlan plan={plan} onClose={() => setPrintOpen(false)} />}

      {/* En el móvil el panel de selección queda al final de un plano largo:
          esta barra deja siempre a mano el recuento y el botón de seguir. */}
      {step === 'select' && selected.length > 0 && (
        <div className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-stone-200 bg-white/95 px-4 py-3 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] backdrop-blur lg:hidden">
          <div className="mx-auto flex max-w-6xl items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-stone-900">
                {selected.length === 1 ? '1 plaza elegida' : `${selected.length} plazas elegidas`}
              </p>
              <p className="truncate text-xs text-stone-600">
                {selectedSeats.map((seat) => `${seat.rowLabel} · ${seat.position}`).join(' · ')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void startPeople()}
              disabled={busy || plan.edition.status !== 'open'}
              aria-label="Continuar con las plazas elegidas"
              className="shrink-0 rounded-lg bg-[#8a1c2b] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
            >
              {busy ? 'Reteniendo…' : 'Continuar'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
