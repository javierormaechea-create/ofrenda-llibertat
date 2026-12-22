import { useCallback, useMemo, useRef, useState } from 'react'
import type { Plan, PlanSeat, SeatState } from '../lib/types'

const SEAT_MIN = 28
const SEAT_MAX = 96
const GAP = 5
/** Hueco vertical entre butacas: completa la zona táctil sin tocar el dibujo. */
const ROW_GAP = 14
const LABEL_W = 86
const PAD = 16
const ZONE_HEADER = 34
const ZONE_FOOT = 16
const ZONE_GAP = 18

const FILL: Record<SeatState, string> = {
  free: '#2e9e5b',
  selected: '#2f6fed',
  mine: '#0f766e',
  held: 'url(#held)',
  taken: '#c9453d',
  blocked: '#9aa3ad',
  reserved: '#b45309',
}

/** Única definición de butaca disponible: plano, pestañas y administración. */
export const freeSeat = (seat: PlanSeat) =>
  !seat.participantId && !seat.blocked && !seat.holdUserId && !seat.reservedFor

export function seatState(
  seat: PlanSeat,
  selected: string[],
  userId: string | null,
): SeatState {
  if (selected.includes(seat.seatId)) return 'selected'
  if (seat.participantId) return 'taken'
  if (seat.reservedFor) return 'reserved'
  if (seat.blocked) return 'blocked'
  // Distinguir la retención propia de la ajena: si no, al recargar el plano
  // tus propias butacas aparecen como de otra persona y no dejan elegirlas.
  if (seat.holdUserId) return userId && seat.holdUserId === userId ? 'mine' : 'held'
  return 'free'
}

const nombreVisible = (seat: PlanSeat) =>
  seat.name ? `${seat.name}${seat.isFallero === false ? ' *' : ''}` : null

/** Plaza libre de las filas de la comisión: se pinta gris, pero se puede elegir. */
const esSoloComision = (seat: PlanSeat, state: SeatState) =>
  state === 'free' && Boolean(seat.adminOnly)

function ariaLabel(seat: PlanSeat, state: SeatState) {
  const base = `${seat.zoneName}, ${seat.rowLabel}, plaza ${seat.position}`
  if (state === 'taken' && seat.name) return `${base}, ocupada por ${nombreVisible(seat)}`
  if (state === 'selected') return `${base}, seleccionada`
  if (state === 'mine') return `${base}, retenida por ti`
  if (state === 'blocked') return `${base}, bloqueada`
  if (esSoloComision(seat, state)) return `${base}, solo comisión`
  if (state === 'reserved') {
    return `${base}, apartada para ${seat.reservedFor ?? 'una familia de honor'}`
  }
  if (state === 'held') return `${base}, retenida por otra persona`
  return `${base}, libre`
}

type Props = {
  plan: Plan
  userId: string | null
  selected: string[]
  onSeatClick: (seat: PlanSeat) => void
  /** En los pasos de datos y revisión el plano solo informa: no se toca. */
  interactive?: boolean
  /** Plaza que viene marcada desde «Quién está apuntado»: se rodea. */
  highlight?: string | null
  /** La leyenda va sobre fondo oscuro (tema de Burjassot). */
  oscuro?: boolean
}

export function SeatMap({
  plan,
  userId,
  selected,
  onSeatClick,
  interactive = true,
  highlight = null,
  oscuro = false,
}: Props) {
  const [zoom, setZoom] = useState(1)
  const [boxWidth, setBoxWidth] = useState(0)
  const [flotante, setFlotante] = useState<{ nombre: string; cx: number; top: number } | null>(
    null,
  )
  const observer = useRef<ResizeObserver | null>(null)

  // El ancho real de la tarjeta decide el tamaño de la butaca: en el móvil se
  // toca con el dedo y en el ordenador no queda media tarjeta vacía. Se mide
  // desde la propia referencia, sin un efecto aparte pendiente del nodo.
  const measure = useCallback((element: HTMLDivElement | null) => {
    observer.current?.disconnect()
    if (!element) return
    const update = () => setBoxWidth(element.clientWidth)
    update()
    if (typeof ResizeObserver === 'undefined') return
    observer.current = new ResizeObserver(update)
    observer.current.observe(element)
  }, [])

  const layout = useMemo(() => {
    const maxSeats = Math.max(
      1,
      ...plan.zones.flatMap((zone) => zone.rows.map((row) => row.seats.length)),
    )
    // Antes de medir, un ancho de móvil: si no, el primer pintado desborda
    // la página y arrastra un scroll horizontal en todo el plano.
    const card = Math.max(280, boxWidth || 360)
    const usable = Math.max(180, card - 16 - LABEL_W - PAD * 2)
    const seatW = Math.max(
      SEAT_MIN,
      Math.min(SEAT_MAX, Math.floor((usable - (maxSeats - 1) * GAP) / maxSeats)),
    )
    // 32 px de alto mínimo: la butaca se toca con el dedo sin apuntar de más.
    const seatH = Math.max(32, Math.min(44, Math.round(seatW * 0.55)))
    const rowH = seatH + ROW_GAP

    // El ancho es el de la rejilla de butacas, no el de la tarjeta: así la
    // zona no deja una franja vacía a la derecha en pantallas grandes.
    const width = PAD * 2 + LABEL_W + maxSeats * (seatW + GAP) - GAP

    let cursor = 0
    const zones = plan.zones.map((zone) => {
      const rowHeights = zone.rows.map((row) => rowH + Math.min(16, row.gapAfter * 3))
      const height =
        ZONE_HEADER + rowHeights.reduce((total, value) => total + value, 0) + ZONE_FOOT
      const top = cursor
      cursor += height + ZONE_GAP

      let rowY = top + ZONE_HEADER
      const rows = zone.rows.map((row) => {
        const y = rowY
        rowY += rowH + Math.min(16, row.gapAfter * 3)
        return { row, y }
      })
      return { zone, top, height, rows }
    })

    return { width, height: Math.max(cursor, 120), zones, seatW, seatH }
  }, [plan, boxWidth])

  // El nombre flota encima de la butaca, dentro del plano y sin tapar el ratón.
  const anchoFlotante = flotante
    ? Math.min(layout.width - 8, Math.max(36, flotante.nombre.length * 6.4 + 16))
    : 0
  const xFlotante = flotante
    ? Math.max(4, Math.min(layout.width - anchoFlotante - 4, flotante.cx - anchoFlotante / 2))
    : 0
  const yFlotante = flotante ? Math.max(4, flotante.top - 26) : 0

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Legend oscuro={oscuro} />
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.6, Math.round((z - 0.1) * 10) / 10))}
            className="h-8 w-8 rounded-md border border-stone-300 bg-white text-lg leading-none text-stone-700"
            aria-label="Alejar el plano"
          >
            −
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="h-8 rounded-md border border-stone-300 bg-white px-2 text-xs font-medium text-stone-700"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.8, Math.round((z + 0.1) * 10) / 10))}
            className="h-8 w-8 rounded-md border border-stone-300 bg-white text-lg leading-none text-stone-700"
            aria-label="Acercar el plano"
          >
            +
          </button>
        </div>
      </div>

      <div ref={measure} className="overflow-auto rounded-2xl border border-stone-200 bg-white p-2">
        <svg
          role="group"
          aria-label="Plano de la Ofrenda"
          width={layout.width * zoom}
          height={layout.height * zoom}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="mx-auto block"
        >
          <defs>
            <pattern
              id="held"
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <rect width="6" height="6" fill="#c2c8cf" />
              <line x1="0" y1="0" x2="0" y2="6" stroke="#8b939c" strokeWidth="2" />
            </pattern>
          </defs>

          {layout.zones.map(({ zone, top, height, rows }) => {
            const total = zone.rows.reduce((sum, row) => sum + row.seats.length, 0)
            const free = zone.rows.reduce(
              (sum, row) => sum + row.seats.filter(freeSeat).length,
              0,
            )

            return (
              <g key={zone.id}>
                <rect
                  x={0}
                  y={top}
                  width={layout.width}
                  height={height}
                  rx={14}
                  fill={zone.colorBg}
                  stroke={zone.colorFg}
                  strokeOpacity={0.18}
                />
                <text
                  x={PAD}
                  y={top + 22}
                  fill={zone.colorFg}
                  fontSize={14}
                  fontWeight={700}
                >
                  {zone.name}
                </text>
                <text x={PAD + LABEL_W} y={top + 22} fill="#57534e" fontSize={11}>
                  {free} libres de {total}
                </text>

                {rows.map(({ row, y }) => (
                  <g key={row.id}>
                    <text x={PAD} y={y + layout.seatH / 2 + 4} fill="#78716c" fontSize={11}>
                      {row.label}
                    </text>
                    {row.seats.map((seat) => {
                      const state = seatState(seat, selected, userId)
                      // Las filas de la comisión se pintan en gris también para la
                      // comisión, aunque ella sí puede elegirlas (se ponen en azul).
                      const soloComision = esSoloComision(seat, state)
                      const x = PAD + LABEL_W + (seat.position - 1) * (layout.seatW + GAP)
                      // Solo las plazas ocupadas tienen un nombre que enseñar.
                      const nombre = state === 'taken' ? nombreVisible(seat) : null
                      const mostrarNombre = () => {
                        if (nombre) {
                          setFlotante({ nombre, cx: x + layout.seatW / 2, top: y })
                        }
                      }
                      return (
                        <g
                          key={seat.seatId}
                          role={interactive ? 'button' : undefined}
                          tabIndex={interactive ? 0 : undefined}
                          aria-label={ariaLabel(seat, state)}
                          onMouseEnter={mostrarNombre}
                          onMouseLeave={() => setFlotante(null)}
                          onFocus={mostrarNombre}
                          onBlur={() => setFlotante(null)}
                          onClick={
                            interactive
                              ? () => {
                                  // Al pulsar, el aviso único lo pinta la página; se
                                  // quita el globo de hover para no duplicarlo.
                                  setFlotante(null)
                                  onSeatClick(seat)
                                }
                              : undefined
                          }
                          onKeyDown={
                            interactive
                              ? (event) => {
                                  if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault()
                                    setFlotante(null)
                                    onSeatClick(seat)
                                  }
                                }
                              : undefined
                          }
                          className={
                            interactive ? 'seat cursor-pointer focus:outline-none' : 'seat'
                          }
                        >
                          {!nombre && <title>{ariaLabel(seat, state)}</title>}
                          {highlight === seat.seatId && (
                            <rect
                              data-highlight="true"
                              x={x - 3}
                              y={y - 3}
                              width={layout.seatW + 6}
                              height={layout.seatH + 6}
                              rx={9}
                              fill="none"
                              stroke="#8a1c2b"
                              strokeWidth={3}
                            />
                          )}
                          {/* Zona táctil invisible: ocupa la celda entera de la
                              butaca (su ancho más el hueco y su alto de fila), así
                              el dedo acierta a 390 px (46×46) sin agrandar el
                              dibujo ni pisar la butaca de al lado. */}
                          <rect
                            data-hit="true"
                            x={x - GAP / 2}
                            y={y - ROW_GAP / 2}
                            width={layout.seatW + GAP}
                            height={layout.seatH + ROW_GAP}
                            fill="transparent"
                            pointerEvents="all"
                          />
                          <rect
                            data-face="true"
                            x={x}
                            y={y}
                            width={layout.seatW}
                            height={layout.seatH}
                            rx={6}
                            fill={soloComision ? FILL.blocked : FILL[state]}
                            stroke={state === 'selected' ? '#1e3a8a' : '#00000018'}
                            strokeWidth={state === 'selected' ? 2 : 1}
                          />
                          <text
                            x={x + layout.seatW / 2}
                            y={y + layout.seatH / 2}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontSize={Math.min(16, Math.max(10, Math.round(layout.seatH * 0.45)))}
                            fontWeight={600}
                            fill={state === 'blocked' || soloComision ? '#2b2b2b' : '#ffffff'}
                          >
                            {seat.position}
                          </text>
                        </g>
                      )
                    })}
                  </g>
                ))}
              </g>
            )
          })}

          {flotante && (
            <g data-tooltip="true" pointerEvents="none">
              <rect
                x={xFlotante}
                y={yFlotante}
                width={anchoFlotante}
                height={20}
                rx={5}
                fill="#1c1917"
                opacity={0.95}
              />
              <text
                x={xFlotante + anchoFlotante / 2}
                y={yFlotante + 14}
                textAnchor="middle"
                fontSize={11}
                fontWeight={600}
                fill="#ffffff"
              >
                {flotante.nombre}
              </text>
            </g>
          )}
        </svg>
      </div>
    </div>
  )
}

function Legend({ oscuro }: { oscuro: boolean }) {
  const items: Array<[SeatState | 'blocked', string]> = [
    ['free', 'Libre'],
    ['taken', 'Ocupada'],
    ['blocked', 'Bloqueada'],
    ['reserved', 'Apartada'],
    ['held', 'Retenida'],
    ['selected', 'Tu selección'],
    ['mine', 'Tu reserva'],
  ]
  return (
    <ul
      className={`flex flex-wrap items-center gap-3 text-xs ${
        oscuro ? 'text-stone-300' : 'text-stone-600'
      }`}
    >
      {items.map(([state, label]) => (
        <li key={label} className="flex items-center gap-1.5">
          <span
            className="inline-block h-3.5 w-3.5 rounded"
            style={{
              background:
                state === 'held'
                  ? 'repeating-linear-gradient(45deg, #c2c8cf 0 3px, #8b939c 3px 5px)'
                  : FILL[state],
            }}
          />
          {label}
        </li>
      ))}
      <li className={oscuro ? 'text-stone-400' : 'text-stone-500'}>* No fallero/a</li>
    </ul>
  )
}
