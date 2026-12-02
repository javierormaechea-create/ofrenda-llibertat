// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SeatMap } from '../src/plano/SeatMap'
import type { Plan, PlanSeat } from '../src/lib/types'

function seat(zoneId: string, zoneName: string, rowId: string, position: number): PlanSeat {
  return {
    seatId: `${rowId}-${position}`,
    position,
    rowId,
    rowLabel: 'Fila 1',
    zoneId,
    zoneName,
    zoneSlug: zoneId,
    colorBg: '#eef7f1',
    colorFg: '#1f6f4a',
    blocked: false,
    blockReason: null,
    participantId: null,
    name: null,
    holdUserId: null,
    holdExpires: null,
    reservedFor: null,
  }
}

const plan: Plan = {
  edition: {
    id: 'e1',
    year: 2027,
    title: 'Ofrenda de Flores 2027',
    status: 'open',
    maxPerUser: 5,
    sameZoneRule: true,
  },
  isAdmin: false,
  zones: [
    {
      id: 'infantil',
      name: 'Infantil',
      slug: 'infantil',
      colorBg: '#eef7f1',
      colorFg: '#1f6f4a',
      sortOrder: 1,
      rows: [
        {
          id: 'fila-1',
          label: 'Fila 1',
          sortOrder: 1,
          gapAfter: 0,
          seats: [1, 2, 3, 4, 5].map((position) =>
            seat('infantil', 'Infantil', 'fila-1', position),
          ),
        },
      ],
    },
  ],
}

// jsdom no mide: se simula el ancho de la tarjeta del plano.
function conAnchoDeTarjeta(width: number) {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => width,
  })
}

afterEach(() => {
  cleanup()
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
})

function pintar() {
  const { container } = render(
    <SeatMap plan={plan} userId={null} selected={[]} onSeatClick={() => {}} />,
  )
  const rect = container.querySelector('g.seat rect') as SVGRectElement
  const svg = container.querySelector('svg') as SVGSVGElement
  return {
    seatW: Number(rect.getAttribute('width')),
    seatH: Number(rect.getAttribute('height')),
    svgW: Number(svg.getAttribute('width')),
  }
}

describe('Plano responsivo', () => {
  it('en el móvil la butaca se toca con el dedo y el plano no desborda', () => {
    conAnchoDeTarjeta(358)
    const { seatW, seatH, svgW } = pintar()
    expect(seatW).toBeGreaterThanOrEqual(40)
    expect(seatH).toBeGreaterThanOrEqual(32)
    expect(svgW).toBeLessThanOrEqual(358)
  })

  it('en el ordenador las butacas crecen sin salirse de la tarjeta', () => {
    conAnchoDeTarjeta(900)
    const { seatW, svgW } = pintar()
    expect(seatW).toBeGreaterThan(40)
    expect(seatW).toBeLessThanOrEqual(96)
    expect(svgW).toBeLessThanOrEqual(900)
  })
})
