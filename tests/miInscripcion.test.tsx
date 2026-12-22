// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MiInscripcion } from '../src/mi/MiInscripcion'
import { AuthContext, type AuthState } from '../src/auth/AuthContext'
import type { Backend } from '../src/lib/backend'
import type { Plan, PlanSeat } from '../src/lib/types'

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

  it('muestra la zona actual y no la antigua tras cambiar de bloque', async () => {
    const cambiada = {
      ...inscripcion,
      venueName: 'Valencia',
      zoneName: 'Familias',
      people: [{ id: 'p1', name: 'Ana Carga', seatLabel: 'Carros · Fila 2 · plaza 1' }],
    }
    pintar(estado({ myInscriptions: async () => [cambiada] }))

    expect(await screen.findByText(/Ofrenda de Valencia · Zona Carros ·/)).toBeTruthy()
    expect(screen.queryByText(/Zona Familias/)).toBeNull()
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

describe('Autoservicio con plazo', () => {
  const abierta = {
    ...inscripcion,
    venueSlug: 'valencia',
    changeDeadline: '2099-01-01T00:00:00.000Z',
  }
  const cerrada = {
    ...inscripcion,
    venueSlug: 'valencia',
    changeDeadline: '2020-01-01T00:00:00.000Z',
  }

  const butaca = (
    seatId: string,
    position: number,
    extra: Partial<PlanSeat> = {},
  ): PlanSeat => ({
    seatId,
    position,
    rowId: 'r1',
    rowLabel: 'Fila 1',
    zoneId: 'z1',
    zoneName: 'Familias',
    zoneSlug: 'familias',
    colorBg: '#eef7f1',
    colorFg: '#1f6f4a',
    blocked: false,
    blockReason: null,
    participantId: null,
    name: null,
    holdUserId: null,
    holdExpires: null,
    reservedFor: null,
    ...extra,
  })

  const planCambio: Plan = {
    edition: {
      id: 'e1',
      year: 2027,
      title: 'Ofrenda de Flores 2027',
      status: 'open',
      maxPerUser: 6,
      sameZoneRule: false,
    },
    isAdmin: false,
    zones: [
      {
        id: 'z1',
        name: 'Familias',
        slug: 'familias',
        colorBg: '#eef7f1',
        colorFg: '#1f6f4a',
        sortOrder: 1,
        rows: [
          {
            id: 'r1',
            label: 'Fila 1',
            sortOrder: 1,
            gapAfter: 0,
            seats: [
              butaca('actual', 1, { participantId: 'p1', name: 'Ana Carga' }),
              butaca('libre', 2),
              butaca('ocupada', 3, { participantId: 'otro', name: 'Otra Persona' }),
              butaca('bloqueada', 4, { blocked: true, blockReason: 'Reservada' }),
            ],
          },
        ],
      },
    ],
  }

  it('cambia de plaza solo a una libre y avisa del plazo', async () => {
    const changeMySeat = vi.fn(async () => {})
    const loadPlan = vi.fn(async () => planCambio)
    pintar(estado({ myInscriptions: async () => [abierta], changeMySeat, loadPlan }))

    expect(await screen.findByText(/Puedes cambiar de plaza o anular tu inscripción hasta el/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar plaza' }))

    const dialogo = await screen.findByRole('dialog', { name: 'Cambiar plaza de Ana Carga' })
    const select = within(dialogo).getByLabelText('Nueva plaza')
    expect(within(select).getByRole('option', { name: 'Fila 1 · plaza 2' })).toBeTruthy()
    expect(within(select).queryByRole('option', { name: /plaza 3/ })).toBeNull()
    expect(within(select).queryByRole('option', { name: /plaza 4/ })).toBeNull()

    fireEvent.change(select, { target: { value: 'libre' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar cambio' }))

    await waitFor(() => expect(changeMySeat).toHaveBeenCalledWith('p1', 'libre'))
    expect(await screen.findByText(/Plaza cambiada/)).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('con un solo bloque permitido solo muestra plazas de ese bloque', async () => {
    const planUnBloque: Plan = {
      edition: { ...planCambio.edition, sameZoneRule: true },
      isAdmin: false,
      zones: [
        {
          id: 'z1',
          name: 'Familias',
          slug: 'familias',
          colorBg: '#eef7f1',
          colorFg: '#1f6f4a',
          sortOrder: 1,
          rows: [
            {
              id: 'r1',
              label: 'Fila 1',
              sortOrder: 1,
              gapAfter: 0,
              seats: [
                butaca('actual', 1, { participantId: 'p1', name: 'Ana Carga' }),
                butaca('libre-fam', 2),
              ],
            },
          ],
        },
        {
          id: 'z2',
          name: 'Carros',
          slug: 'carros',
          colorBg: '#eef7f1',
          colorFg: '#1f6f4a',
          sortOrder: 2,
          rows: [
            {
              id: 'r2',
              label: 'Fila 2',
              sortOrder: 1,
              gapAfter: 0,
              seats: [butaca('libre-carros', 2)],
            },
          ],
        },
      ],
    }
    const changeMySeat = vi.fn(async () => {})
    const loadPlan = vi.fn(async () => planUnBloque)
    pintar(estado({ myInscriptions: async () => [abierta], changeMySeat, loadPlan }))

    fireEvent.click(await screen.findByRole('button', { name: 'Cambiar plaza' }))

    const dialogo = await screen.findByRole('dialog', { name: 'Cambiar plaza de Ana Carga' })
    expect(
      within(dialogo).getByText(/Esta edición exige un solo bloque/),
    ).toBeTruthy()
    const select = within(dialogo).getByLabelText('Nueva plaza')
    expect(within(select).getByRole('option', { name: 'Fila 1 · plaza 2' })).toBeTruthy()
    expect(within(select).queryByRole('option', { name: 'Fila 2 · plaza 2' })).toBeNull()
  })

  it('cierra el cambio, la baja y la anulación cuando termina el plazo', async () => {
    pintar(estado({ myInscriptions: async () => [cerrada] }))

    expect(await screen.findByText(/El plazo para cambiar plazas o anular la inscripción terminó/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Cambiar plaza' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Quitar' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Anular inscripción' })).toBeNull()
  })

  it('anula la inscripción completa y deja el aviso', async () => {
    let mias = [abierta]
    const cancelMyInscription = vi.fn(async () => {
      mias = []
    })
    const confirmar = vi.spyOn(window, 'confirm').mockReturnValue(true)
    pintar(estado({ myInscriptions: async () => mias, cancelMyInscription }))

    fireEvent.click(await screen.findByRole('button', { name: 'Anular inscripción' }))

    await waitFor(() => expect(cancelMyInscription).toHaveBeenCalledWith(abierta.id))
    expect(await screen.findByText('Todavía no tienes inscripción')).toBeTruthy()
    expect(screen.getByText(/Has anulado la inscripción LLI-2027-0001/)).toBeTruthy()
    confirmar.mockRestore()
  })
})
