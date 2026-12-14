// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrintPlan } from '../src/admin/PrintPlan'
import type { Plan, PlanSeat, PlanZone } from '../src/lib/types'

function asiento(
  rowId: string,
  position: number,
  nombre: string | null = null,
  blocked = false,
  reservedFor: string | null = null,
): PlanSeat {
  return {
    seatId: `${rowId}-${position}`,
    position,
    rowId,
    rowLabel: 'Fila',
    zoneId: 'infantil',
    zoneName: 'Infantil',
    zoneSlug: 'infantil',
    colorBg: '#eef7f1',
    colorFg: '#1f6f4a',
    blocked,
    blockReason: null,
    participantId: nombre ? `p-${rowId}-${position}` : null,
    name: nombre,
    holdUserId: null,
    holdExpires: null,
    reservedFor,
  }
}

function zona(id: string, nombre: string, filas: number): PlanZone {
  return {
    id,
    name: nombre,
    slug: id,
    colorBg: '#eef7f1',
    colorFg: '#1f6f4a',
    sortOrder: 1,
    rows: Array.from({ length: filas }, (_, index) => {
      const rowId = `${id}-f${index + 1}`
      return {
        id: rowId,
        label: `Fila ${index + 1}`,
        sortOrder: index + 1,
        gapAfter: 0,
        seats: [
          // Solo la primera fila de la primera zona tiene gente.
          asiento(rowId, 1, id === 'infantil' && index === 0 ? 'Patry Yosima' : null),
          asiento(
            rowId,
            2,
            null,
            id === 'infantil' && index === 1,
            id === 'infantil' && index === 1 ? 'Familia de la Fallera Mayor' : null,
          ),
        ],
      }
    }),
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
  isAdmin: true,
  zones: [zona('infantil', 'Infantil', 5), zona('familias', 'Familias', 2)],
}

const pintar = () => render(<PrintPlan plan={plan} onClose={() => {}} />)
const nombre = () => screen.queryByText('Patry Yosima')

beforeEach(() => localStorage.clear())
afterEach(cleanup)
afterEach(() => vi.useRealTimers())

describe('Imprimir el plano', () => {
  it('fecha el plano con el día de Valencia, no con el del navegador', () => {
    vi.useFakeTimers()
    // Las 23:30 UTC del 2 de diciembre ya son el día 3 en Valencia.
    vi.setSystemTime(new Date('2026-12-02T23:30:00Z'))

    pintar()
    expect(screen.getAllByText('03 de diciembre de 2026').length).toBeGreaterThan(0)
  })
  it('escribe el nombre de quien ha reservado', () => {
    pintar()
    expect(nombre()).toBeTruthy()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Nombres' }))
    expect(nombre()).toBeNull()
  })

  const cabeceras = () =>
    screen.getAllByRole('heading', { level: 3 }).map((node) => node.textContent)

  it('reparte la zona en varias hojas y las numera', () => {
    pintar()
    expect(screen.getAllByText('hoja 1 de 1').length).toBe(2)

    // Con cuatro filas por hoja, las cinco de Infantil salen en dos hojas.
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '4' } })
    expect(screen.getByText('hoja 1 de 2')).toBeTruthy()
    expect(screen.getByText('hoja 2 de 2')).toBeTruthy()
    // Cada hoja lleva su cabecera de zona, para no perder el contexto al imprimir.
    expect(cabeceras().filter((name) => name === 'Infantil')).toHaveLength(2)
  })

  it('deja fuera las zonas que se desmarcan', () => {
    pintar()
    expect(cabeceras()).toContain('Familias')

    fireEvent.click(screen.getByRole('checkbox', { name: 'Familias' }))
    expect(cabeceras()).not.toContain('Familias')
    expect(cabeceras()).toContain('Infantil')
  })

  it('puede saltarse las filas donde no hay nadie', () => {
    pintar()
    expect(screen.getAllByText('Fila 5').length).toBe(1)

    fireEvent.click(screen.getByRole('checkbox', { name: 'Saltar filas sin nadie' }))
    expect(screen.queryByText('Fila 5')).toBeNull()
    expect(screen.getByText('Fila 1')).toBeTruthy()
  })

  it('marca las plazas bloqueadas', () => {
    pintar()
    expect(screen.getByText('bloqueada')).toBeTruthy()
  })

  it('escribe para qué familia está apartada una fila', () => {
    pintar()
    expect(screen.getByText('Familia de la Fallera Mayor')).toBeTruthy()
  })

  it('descarta las zonas de la edición anterior y las imprime todas', () => {
    // Al preparar el año que viene las zonas se recrean con otros ids: la
    // selección guardada ya no coincide con ninguna.
    localStorage.setItem(
      'ofrenda-impresion-v1',
      JSON.stringify({ zones: ['zona-vieja-infantil', 'zona-vieja-familias'] }),
    )

    pintar()

    const nombres = cabeceras()
    expect(nombres).toContain('Infantil')
    expect(nombres).toContain('Familias')
    expect(screen.queryByText('No hay nada que imprimir con estas opciones.')).toBeNull()
    // Los ids que ya no existen no se vuelven a guardar.
    expect(JSON.parse(localStorage.getItem('ofrenda-impresion-v1') ?? '{}').zones).toEqual([])
  })
})
