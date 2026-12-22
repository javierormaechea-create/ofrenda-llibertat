// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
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
  const rect = container.querySelector('g.seat rect[data-face="true"]') as SVGRectElement
  const svg = container.querySelector('svg') as SVGSVGElement
  return {
    container,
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

  it('a 390 px la zona táctil llega a 44×44 sin agrandar el dibujo ni pisar la butaca de al lado', () => {
    // Tarjeta del plano en una ventana de 390 px: 390 menos los márgenes de la página.
    conAnchoDeTarjeta(358)
    const { container, seatW, seatH } = pintar()
    const caja = (el: Element) => ({
      x: Number(el.getAttribute('x')),
      y: Number(el.getAttribute('y')),
      w: Number(el.getAttribute('width')),
      h: Number(el.getAttribute('height')),
    })

    const grupos = [...container.querySelectorAll('g.seat')]
    const zonas = grupos.map((g) => caja(g.querySelector('rect[data-hit="true"]') as Element))
    const caras = grupos.map((g) => caja(g.querySelector('rect[data-face="true"]') as Element))

    expect(zonas).toHaveLength(5)
    for (const [i, zona] of zonas.entries()) {
      // El dibujo sigue siendo la butaca de siempre y por debajo del mínimo táctil.
      expect(caras[i].w).toBe(seatW)
      expect(caras[i].h).toBe(seatH)
      expect(caras[i].w).toBeLessThan(44)

      // La zona táctil, invisible, sí llega a lo recomendado para el dedo.
      expect(zona.w).toBeGreaterThanOrEqual(44)
      expect(zona.h).toBeGreaterThanOrEqual(44)
      expect(zona.x).toBeLessThanOrEqual(caras[i].x)
      expect(zona.y).toBeLessThanOrEqual(caras[i].y)
      expect(zona.x + zona.w).toBeGreaterThanOrEqual(caras[i].x + caras[i].w)
      expect(zona.y + zona.h).toBeGreaterThanOrEqual(caras[i].y + caras[i].h)
    }

    // Ni se solapan entre vecinas de la misma fila (un toque no cae en la de al lado).
    for (let i = 1; i < zonas.length; i += 1) {
      expect(zonas[i].x).toBeGreaterThanOrEqual(zonas[i - 1].x + zonas[i - 1].w)
    }

    const primera = grupos[0].querySelector('rect[data-hit="true"]') as Element
    expect(primera.getAttribute('fill')).toBe('transparent')
    expect(primera.getAttribute('pointer-events')).toBe('all')
  })

  it('al pasar el ratón por una plaza ocupada enseña el nombre sin tocarla', () => {
    conAnchoDeTarjeta(900)
    const conNombre: Plan = {
      ...plan,
      zones: [
        {
          ...plan.zones[0],
          rows: [
            {
              ...plan.zones[0].rows[0],
              seats: plan.zones[0].rows[0].seats.map((s, i) =>
                i === 1 ? { ...s, participantId: 'p-1', name: 'Ana Pérez' } : s,
              ),
            },
          ],
        },
      ],
    }
    const { container } = render(
      <SeatMap plan={conNombre} userId={null} selected={[]} onSeatClick={() => {}} />,
    )
    const grupos = [...container.querySelectorAll('g.seat')]
    expect(container.querySelector('[data-tooltip]')).toBeNull()

    // Una plaza libre no enseña ningún nombre.
    fireEvent.mouseEnter(grupos[0])
    expect(container.querySelector('[data-tooltip]')).toBeNull()

    // En una ocupada, el nombre sale al instante y se va al salir.
    fireEvent.mouseEnter(grupos[1])
    expect(container.querySelector('[data-tooltip]')?.textContent).toBe('Ana Pérez')
    fireEvent.mouseLeave(grupos[1])
    expect(container.querySelector('[data-tooltip]')).toBeNull()

    // Lo mismo con el teclado, al poner el foco en la plaza.
    fireEvent.focus(grupos[1])
    expect(container.querySelector('[data-tooltip]')?.textContent).toBe('Ana Pérez')
    fireEvent.blur(grupos[1])
    expect(container.querySelector('[data-tooltip]')).toBeNull()

    // Al pulsar se quita el globo: el aviso único lo pinta la página.
    fireEvent.mouseEnter(grupos[1])
    fireEvent.click(grupos[1])
    expect(container.querySelector('[data-tooltip]')).toBeNull()
  })

  it('pinta en gris las plazas de la comisión aunque estén libres', () => {
    conAnchoDeTarjeta(900)
    const conComision: Plan = {
      ...plan,
      isAdmin: true,
      zones: [
        {
          ...plan.zones[0],
          rows: [
            {
              ...plan.zones[0].rows[0],
              seats: plan.zones[0].rows[0].seats.map((s, i) =>
                i === 1 ? { ...s, adminOnly: true } : s,
              ),
            },
          ],
        },
      ],
    }
    const { container } = render(
      <SeatMap plan={conComision} userId={null} selected={[]} onSeatClick={() => {}} />,
    )
    const caras = [...container.querySelectorAll('g.seat rect[data-face="true"]')]
    expect(caras[0].getAttribute('fill')).toBe('#2e9e5b')
    expect(caras[1].getAttribute('fill')).toBe('#9aa3ad')
    expect(caras[1].parentElement?.getAttribute('aria-label')).toBe(
      'Infantil, Fila 1, plaza 2, solo comisión',
    )
  })

  it('el gris de comisión no cambia los demás estados de una plaza', () => {
    conAnchoDeTarjeta(900)
    const base = seat('infantil', 'Infantil', 'fila-1', 1)
    const conEstados: Plan = {
      ...plan,
      isAdmin: true,
      zones: [
        {
          ...plan.zones[0],
          rows: [
            {
              ...plan.zones[0].rows[0],
              seats: [
                { ...base, seatId: 'sel', adminOnly: true },
                { ...base, seatId: 'taken', adminOnly: true, participantId: 'p-1', name: 'Ana' },
                { ...base, seatId: 'reserved', adminOnly: true, reservedFor: 'Familia' },
                { ...base, seatId: 'blocked', adminOnly: true, blocked: true },
                { ...base, seatId: 'held', adminOnly: true, holdUserId: 'u-9' },
                { ...base, seatId: 'free', adminOnly: true },
              ],
            },
          ],
        },
      ],
    }
    const { container } = render(
      <SeatMap
        plan={conEstados}
        userId="u-1"
        selected={['sel']}
        onSeatClick={() => {}}
      />,
    )
    const caras = [...container.querySelectorAll('g.seat rect[data-face="true"]')]
    const etiquetas = [...container.querySelectorAll('g.seat')].map((g) =>
      g.getAttribute('aria-label'),
    )
    // Solo la libre de comisión cambia a gris; el resto conserva su color y su texto.
    expect(caras.map((c) => c.getAttribute('fill'))).toEqual([
      '#2f6fed',
      '#c9453d',
      '#b45309',
      '#9aa3ad',
      'url(#held)',
      '#9aa3ad',
    ])
    expect(etiquetas).toEqual([
      'Infantil, Fila 1, plaza 1, seleccionada',
      'Infantil, Fila 1, plaza 1, ocupada por Ana',
      'Infantil, Fila 1, plaza 1, apartada para Familia',
      'Infantil, Fila 1, plaza 1, bloqueada',
      'Infantil, Fila 1, plaza 1, retenida por otra persona',
      'Infantil, Fila 1, plaza 1, solo comisión',
    ])
  })
})
