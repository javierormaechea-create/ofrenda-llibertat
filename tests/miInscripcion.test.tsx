// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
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
    myInscription: async () => inscripcion,
    myRequests: async () => [],
    ...overrides,
  } as unknown as Backend
  return { backend, user: { id: 'u1', email: 'ana@falla.test', fullName: 'Ana' }, loading: false }
}

function pintar(value: AuthState) {
  render(
    <AuthContext.Provider value={value}>
      <MiInscripcion />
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
  })

  it('si falla la inscripción, lo dice en vez de fingir que no existe', async () => {
    pintar(
      estado({
        myInscription: async () => {
          throw new Error('sin conexión')
        },
      }),
    )

    expect(await screen.findByText('No hemos podido cargar tu inscripción')).toBeTruthy()
    expect(screen.queryByText('Todavía no tienes inscripción')).toBeNull()
  })
})
