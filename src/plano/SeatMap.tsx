import { useMemo, useState } from 'react'
import type { Plan, PlanSeat, SeatState } from '../lib/types'

const SEAT = 28
const GAP = 5
const ROW_H = 38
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
}

export function seatState(
  seat: PlanSeat,
  selected: string[],
  userId: string | null,
): SeatState {
  if (selected.includes(seat.seatId)) return 'selected'
  if (seat.participantId) return 'taken'
  if (seat.blocked) return 'blocked'
  // Distinguir la retención propia de la ajena: si no, al recargar el plano
  // tus propias butacas aparecen como de otra persona y no dejan elegirlas.
  if (seat.holdUserId) return userId && seat.holdUserId === userId ? 'mine' : 'held'
  return 'free'
}

function ariaLabel(seat: PlanSeat, state: SeatState) {
  const base = `${seat.zoneName}, ${seat.rowLabel}, plaza ${seat.position}`
  if (state === 'taken' && seat.name) return `${base}, ocupada por ${seat.name}`
  if (state === 'selected') return `${base}, seleccionada`
  if (state === 'mine') return `${base}, retenida por ti`
  if (state === 'blocked') return `${base}, bloqueada`
  if (state === 'held') return `${base}, retenida por otra persona`
  return `${base}, libre`
}

type Props = {
  plan: Plan
  userId: string | null
  selected: string[]
  onSeatClick: (seat: PlanSeat) => void
}

export function SeatMap({ plan, userId, selected, onSeatClick }: Props) {
  const [zoom, setZoom] = useState(1)

  const layout = useMemo(() => {
    const maxSeats = Math.max(
      1,
      ...plan.zones.flatMap((zone) => zone.rows.map((row) => row.seats.length)),
    )
    const width = PAD * 2 + LABEL_W + maxSeats * (SEAT + GAP) + PAD
    let cursor = 0

    const zones = plan.zones.map((zone) => {
      const rowHeights = zone.rows.map((row) => ROW_H + Math.min(16, row.gapAfter * 3))
      const height =
        ZONE_HEADER + rowHeights.reduce((total, value) => total + value, 0) + ZONE_FOOT
      const top = cursor
      cursor += height + ZONE_GAP

      let rowY = top + ZONE_HEADER
      const rows = zone.rows.map((row) => {
        const y = rowY
        rowY += ROW_H + Math.min(16, row.gapAfter * 3)
        return { row, y }
      })
      return { zone, top, height, rows }
    })

    return { width, height: Math.max(cursor, 120), zones }
  }, [plan])

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Legend />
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

      <div className="overflow-auto rounded-2xl border border-stone-200 bg-white p-2">
        <svg
          role="group"
          aria-label="Plano de la Ofrenda"
          width={layout.width * zoom}
          height={layout.height * zoom}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="block"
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
              (sum, row) =>
                sum +
                row.seats.filter(
                  (seat) => !seat.participantId && !seat.blocked && !seat.holdUserId,
                ).length,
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
                    <text x={PAD} y={y + 19} fill="#78716c" fontSize={11}>
                      {row.label}
                    </text>
                    {row.seats.map((seat) => {
                      const state = seatState(seat, selected, userId)
                      const x = PAD + LABEL_W + (seat.position - 1) * (SEAT + GAP)
                      return (
                        <g
                          key={seat.seatId}
                          role="button"
                          tabIndex={0}
                          aria-label={ariaLabel(seat, state)}
                          onClick={() => onSeatClick(seat)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault()
                              onSeatClick(seat)
                            }
                          }}
                          className="seat cursor-pointer focus:outline-none"
                        >
                          <title>{ariaLabel(seat, state)}</title>
                          <rect
                            x={x}
                            y={y}
                            width={SEAT}
                            height={SEAT - 6}
                            rx={6}
                            fill={FILL[state]}
                            stroke={state === 'selected' ? '#1e3a8a' : '#00000018'}
                            strokeWidth={state === 'selected' ? 2 : 1}
                          />
                          <text
                            x={x + SEAT / 2}
                            y={y + (SEAT - 6) / 2}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontSize={11}
                            fontWeight={600}
                            fill={state === 'blocked' ? '#2b2b2b' : '#ffffff'}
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
        </svg>
      </div>
    </div>
  )
}

function Legend() {
  const items: Array<[SeatState | 'blocked', string]> = [
    ['free', 'Libre'],
    ['taken', 'Ocupada'],
    ['blocked', 'Bloqueada'],
    ['held', 'Retenida'],
    ['selected', 'Tu selección'],
    ['mine', 'Tu reserva'],
  ]
  return (
    <ul className="flex flex-wrap items-center gap-3 text-xs text-stone-600">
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
    </ul>
  )
}
