// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AdminPage } from '../src/admin/AdminPage'
import { AuthContext, type AuthState } from '../src/auth/AuthContext'
import type { Backend } from '../src/lib/backend'
import type { AdminRequest, Plan, PlanSeat } from '../src/lib/types'

// Las 23:30 UTC del 2 de diciembre son las 00:30 del día 3 en Valencia.
const TARDE = '2026-12-02T23:30:00.000Z'
const EN_VALENCIA = '03/12/2026, 00:30:00'

function plaza(id: string, position: number): PlanSeat {
  return {
    seatId: id,
    position,
    rowId: 'fila-infantil-1',
    rowLabel: 'Fila 1',
    zoneId: 'zona-infantil',
    zoneName: 'Infantil',
    zoneSlug: 'infantil',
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
    id: 'edicion-2027',
    year: 2027,
    title: 'Ofrenda de Flores 2027',
    status: 'open',
    maxPerUser: 5,
    sameZoneRule: true,
  },
  isAdmin: true,
  zones: [
    {
      id: 'zona-infantil',
      name: 'Infantil',
      slug: 'infantil',
      colorBg: '#eef7f1',
      colorFg: '#1f6f4a',
      sortOrder: 1,
      rows: [
        {
          id: 'fila-infantil-1',
          label: 'Fila 1',
          sortOrder: 1,
          gapAfter: 0,
          seats: [plaza('plaza-infantil-1-1', 1), plaza('plaza-infantil-1-2', 2)],
        },
      ],
    },
  ],
}

const solicitudes: AdminRequest[] = [
  {
    id: 'r1',
    inscriptionCode: 'LLI-2027-0001',
    userName: 'Ana Pérez',
    userEmail: 'ana@example.com',
    message: 'Quiero cambiar de fila.',
    status: 'open',
    createdAt: TARDE,
    resolvedAt: null,
  },
]

function pintar() {
  const backend = {
    adminListInscriptions: async () => [
      {
        id: 'i1',
        code: 'LLI-2027-0001',
        createdAt: TARDE,
        status: 'confirmed',
        reviewFlag: false,
        assisted: false,
        userEmail: 'ana@example.com',
        userName: 'Ana Pérez',
        zoneName: 'Infantil',
        people: [
          {
            id: 'p1',
            name: 'Ana Pérez',
            email: 'ana@example.com',
            seatId: 'plaza-infantil-1-1',
            seatLabel: 'Infantil · Fila 1 · plaza 1',
          },
        ],
      },
    ],
    adminListUsers: async () => [],
    adminListRequests: async () => solicitudes,
  } as unknown as Backend
  const value: AuthState = {
    backend,
    user: { id: 'u1', email: 'comision@falla.test', fullName: 'Comisión' },
    loading: false,
  }
  render(
    <AuthContext.Provider value={value}>
      <AdminPage plan={plan} onRefresh={async () => {}} />
    </AuthContext.Provider>,
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('el CSV lleva la fecha de la inscripción en hora de Valencia', async () => {
  let csv = ''
  vi.stubGlobal(
    'Blob',
    class {
      constructor(partes: string[]) {
        csv = partes.join('')
      }
    },
  )
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:falso', revokeObjectURL: () => {} }))
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

  pintar()
  fireEvent.click(screen.getByRole('button', { name: 'Inscripciones' }))
  await screen.findByText('LLI-2027-0001')
  fireEvent.click(screen.getByRole('button', { name: 'Exportar CSV' }))

  expect(csv).toContain(EN_VALENCIA)
  // El 2 de diciembre a las 23:30 UTC no es el día del CSV: en Valencia ya es el 3.
  expect(csv).not.toContain('02/12/2026, 23:30:00')
  click.mockRestore()
})

it('la fecha de cada solicitud sale en hora de Valencia', async () => {
  pintar()
  fireEvent.click(screen.getByRole('button', { name: 'Solicitudes' }))

  expect(await screen.findByText(EN_VALENCIA)).toBeTruthy()
})
