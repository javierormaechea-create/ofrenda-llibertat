// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MiInscripcion } from '../src/mi/MiInscripcion'
import { AuthContext, type AuthState } from '../src/auth/AuthContext'
import type { Backend } from '../src/lib/backend'

const inscripcion = {
  id: '11111111-1111-4111-8111-111111111111',
  code: 'LLI-2027-0001',
  createdAt: '2026-12-01T10:00:00.000Z',
  zoneName: 'Familias',
  people: [{ id: 'p1', name: 'Ana Carga', seatLabel: 'Familias · Fila 1 · plaza 1' }],
}

function estado(overrides: Partial<Backend>): AuthState {
  const backend = {
    myInscriptions: async () => [inscripcion],
    myRequests: async () => [],
    releasedSeats: async () => [],
    ...overrides,
  } as unknown as Backend
  return { backend, user: { id: 'u1', email: 'ana@falla.test', fullName: 'Ana' }, loading: false }
}

function pintar(value: AuthState, onVerPlano?: () => void) {
  render(
    <AuthContext.Provider value={value}>
      <MiInscripcion onVerPlano={onVerPlano} />
    </AuthContext.Provider>,
  )
}

afterEach(cleanup)

describe('Mi inscripción', () => {
  it('mantiene el resguardo si fallan las solicitudes', async () => {
    pintar(
      estado({
        myRequests: async () => {
          throw new Error('sin conexión')
        },
      }),
    )

    expect(await screen.findByText('LLI-2027-0001')).toBeTruthy()
    expect(screen.queryByText('Todavía no tienes inscripción')).toBeNull()
    expect(await screen.findByText(/No se han podido cargar tus solicitudes/)).toBeTruthy()
    // El día en que se apuntó, en Valencia.
    expect(screen.getByText(/01 de diciembre de 2026/)).toBeTruthy()
  })

  it('si falla la inscripción, lo dice en vez de fingir que no existe', async () => {
    pintar(
      estado({
        myInscriptions: async () => {
          throw new Error('sin conexión')
        },
      }),
    )

    expect(await screen.findByText('No hemos podido cargar tu inscripción')).toBeTruthy()
    expect(screen.queryByText('Todavía no tienes inscripción')).toBeNull()
  })
})

describe('Bolsa de plazas liberadas', () => {
  const liberadas = [
    {
      seatId: 's1',
      zoneName: 'Infantil',
      rowLabel: 'Fila 1',
      position: 3,
      releasedAt: '2026-12-01T10:00:00.000Z',
    },
    {
      seatId: 's2',
      zoneName: 'Familias',
      rowLabel: 'Fila 2',
      position: 4,
      releasedAt: '2026-12-02T09:00:00.000Z',
    },
  ]

  it('avisa de las plazas liberadas en «Mi inscripción» y lleva al plano', async () => {
    const verPlano = vi.fn()
    pintar(estado({ releasedSeats: async () => liberadas }), verPlano)

    expect(await screen.findByText(/Se han liberado 2 plazas/)).toBeTruthy()
    // La fecha del aviso, en Valencia.
    expect(screen.getByTitle('Liberada el 01/12/2026')).toBeTruthy()
    expect(screen.getByText('Infantil · Fila 1 · plaza 3')).toBeTruthy()
    expect(screen.getByText('Familias · Fila 2 · plaza 4')).toBeTruthy()
    expect(screen.getByText(/No enviamos correos/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Ver el plano' }))
    expect(verPlano).toHaveBeenCalledTimes(1)
  })

  it('sin plazas liberadas no enseña el aviso', async () => {
    pintar(estado({ releasedSeats: async () => [] }))

    expect(await screen.findByText('LLI-2027-0001')).toBeTruthy()
    expect(screen.queryByText('Plazas liberadas')).toBeNull()
  })

  it('si la bolsa falla, el resguardo se sigue viendo', async () => {
    pintar(
      estado({
        releasedSeats: async () => {
          throw new Error('sin conexión')
        },
      }),
    )

    expect(await screen.findByText('LLI-2027-0001')).toBeTruthy()
    expect(screen.queryByText('Plazas liberadas')).toBeNull()
  })
})
