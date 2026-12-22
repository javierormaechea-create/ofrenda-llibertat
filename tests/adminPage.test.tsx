// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AdminPage } from '../src/admin/AdminPage'
import { AuthContext, type AuthState } from '../src/auth/AuthContext'
import type { Backend } from '../src/lib/backend'
import type { AdminInscription, AdminRequest, Plan, PlanSeat } from '../src/lib/types'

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
  {
    id: 'r2',
    inscriptionCode: 'LLI-2027-0002',
    userName: 'Bea Sanz',
    userEmail: 'bea@example.com',
    message: 'Quiero cambiar de plaza.',
    status: 'open',
    createdAt: '2026-12-03T10:00:00.000Z',
    resolvedAt: null,
  },
]

const inscripcionesMock: AdminInscription[] = [
  {
    id: 'i1',
    code: 'LLI-2027-0001',
    createdAt: TARDE,
    status: 'confirmed' as const,
    reviewFlag: false,
    assisted: false,
    userEmail: 'ana@example.com',
    userName: 'Ana Pérez',
    zoneName: 'Infantil',
    venueName: 'Valencia',
    venueSlug: 'valencia',
    people: [
      {
        id: 'p1',
        firstName: 'Ana',
        lastName1: 'Pérez',
        lastName2: '',
        name: 'Ana Pérez',
        seatId: 'plaza-infantil-1-1',
        seatLabel: 'Infantil · Fila 1 · plaza 1',
      },
    ],
  },
  {
    id: 'i2',
    code: 'LLI-2027-0002',
    createdAt: '2026-12-03T10:00:00.000Z',
    status: 'confirmed' as const,
    reviewFlag: false,
    assisted: false,
    userEmail: 'bea@example.com',
    userName: 'Bea Sanz',
    zoneName: 'Carros',
    venueName: 'Burjassot',
    venueSlug: 'burjassot',
    people: [
      {
        id: 'p2',
        firstName: 'Bea',
        lastName1: 'Sanz',
        lastName2: '',
        name: 'Bea Sanz',
        seatId: 'plaza-burjassot-carros-1-1',
        seatLabel: 'Carros · Fila 1 · plaza 1',
      },
    ],
  },
]

const resumenMock = [
  {
    venueName: 'Valencia',
    venueSlug: 'valencia',
    zoneName: 'Infantil',
    zoneSlug: 'infantil',
    total: 100,
    occupied: 12,
    free: 85,
  },
  {
    venueName: 'Valencia',
    venueSlug: 'valencia',
    zoneName: 'Parejas',
    zoneSlug: 'parejas',
    total: 60,
    occupied: 3,
    free: 54,
  },
  {
    venueName: 'Burjassot',
    venueSlug: 'burjassot',
    zoneName: 'Carros',
    zoneSlug: 'carros',
    total: 60,
    occupied: 3,
    free: 57,
  },
]

function pintar(
  planParaPintar: Plan = plan,
  solicitudesParaPintar: AdminRequest[] = solicitudes,
  inscripcionesParaPintar = inscripcionesMock,
  overrides: Partial<Backend> = {},
) {
  const backend = {
    adminListInscriptions: async () => inscripcionesParaPintar,
    adminListUsers: async () => [],
    adminListRequests: async () => solicitudesParaPintar,
    adminSeatSummary: async () => resumenMock,
    ...overrides,
  } as unknown as Backend
  const value: AuthState = {
    backend,
    user: { id: 'u1', email: 'comision@falla.test', fullName: 'Comisión' },
    loading: false,
  }
  render(
    <AuthContext.Provider value={value}>
      <AdminPage plan={planParaPintar} onRefresh={async () => {}} />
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

it('filtra las inscripciones y el CSV por ofrenda', async () => {
  let csv = ''
  let nombreCsv = ''
  vi.stubGlobal(
    'Blob',
    class {
      constructor(partes: string[]) {
        csv = partes.join('')
      }
    },
  )
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:falso', revokeObjectURL: () => {} }))
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    nombreCsv = this.download
  })

  pintar()
  fireEvent.click(screen.getByRole('button', { name: 'Inscripciones' }))
  expect(await screen.findByText('LLI-2027-0001')).toBeTruthy()
  expect(screen.getByText('LLI-2027-0002')).toBeTruthy()

  fireEvent.change(screen.getByLabelText('Ofrenda'), { target: { value: 'burjassot' } })

  expect(screen.queryByText('LLI-2027-0001')).toBeNull()
  expect(screen.getByText('LLI-2027-0002')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Exportar CSV' }))
  expect(csv).toContain('LLI-2027-0002')
  expect(csv).toContain('Bea Sanz')
  expect(csv).not.toContain('LLI-2027-0001')
  expect(csv).not.toContain('Ana Pérez')
  expect(csv).toContain('confirmada')
  expect(csv).not.toContain('confirmed')
  expect(nombreCsv).toBe('ofrenda-2027-por-plazas-burjassot.csv')
})

it('avisa cuando no hay inscripciones de la ofrenda filtrada', async () => {
  pintar(plan, solicitudes, [inscripcionesMock[0]])
  fireEvent.click(screen.getByRole('button', { name: 'Inscripciones' }))
  await screen.findByText('LLI-2027-0001')

  // La única inscripción es de Valencia: al filtrar por Burjassot no queda ninguna.
  fireEvent.change(screen.getByLabelText('Ofrenda'), { target: { value: 'burjassot' } })
  expect(screen.getByText('No hay inscripciones de esa ofrenda.')).toBeTruthy()
  expect(screen.queryByText('LLI-2027-0001')).toBeNull()
})

it('fija y quita el plazo de cambios y anulaciones', async () => {
  const adminSetChangeDeadline = vi.fn(async (_deadline: string | null) => {})
  pintar(plan, solicitudes, inscripcionesMock, { adminSetChangeDeadline })
  fireEvent.click(screen.getByRole('button', { name: 'Resumen' }))

  expect(await screen.findByText('Plazo para cambios y anulaciones')).toBeTruthy()
  expect(screen.getByText('Ahora mismo no hay plazo límite.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Guardar plazo' })).toHaveProperty('disabled', true)

  fireEvent.change(screen.getByLabelText('Fecha y hora'), {
    target: { value: '2027-03-20T23:59' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Guardar plazo' }))

  await waitFor(() => expect(adminSetChangeDeadline).toHaveBeenCalledTimes(1))
  const fecha = adminSetChangeDeadline.mock.calls[0][0] as string
  // 23:59 en Valencia (horario de invierno) son las 22:59 UTC.
  expect(fecha).toBe('2027-03-20T22:59:00.000Z')
})

it('filtra por el bloque actual de las personas tras cambiar de bloque', async () => {
  const cambiada: AdminInscription = {
    ...inscripcionesMock[0],
    zoneName: 'Familias',
    people: [
      {
        ...inscripcionesMock[0].people[0],
        seatId: 'plaza-valencia-carros-2-1',
        seatLabel: 'Carros · Fila 2 · plaza 1',
      },
    ],
  }
  const resumen = [
    {
      venueName: 'Valencia',
      venueSlug: 'valencia',
      zoneName: 'Familias',
      zoneSlug: 'familias',
      total: 80,
      occupied: 0,
      free: 80,
    },
    {
      venueName: 'Valencia',
      venueSlug: 'valencia',
      zoneName: 'Carros',
      zoneSlug: 'carros',
      total: 60,
      occupied: 1,
      free: 59,
    },
  ]
  pintar(plan, solicitudes, [cambiada], { adminSeatSummary: async () => resumen })
  fireEvent.click(screen.getByRole('button', { name: 'Inscripciones' }))
  await screen.findByText('LLI-2027-0001')

  fireEvent.change(screen.getByLabelText('Bloque'), { target: { value: 'familias' } })
  expect(screen.queryByText('LLI-2027-0001')).toBeNull()

  fireEvent.change(screen.getByLabelText('Bloque'), { target: { value: 'carros' } })
  expect(screen.getByText('LLI-2027-0001')).toBeTruthy()
})

it('filtra las solicitudes por ofrenda', async () => {
  pintar()
  fireEvent.click(screen.getByRole('button', { name: 'Solicitudes' }))
  expect(await screen.findByText('LLI-2027-0001')).toBeTruthy()
  expect(screen.getByText('LLI-2027-0002')).toBeTruthy()
  expect(screen.getByText('Valencia', { selector: 'span' })).toBeTruthy()
  expect(screen.getByText('Burjassot', { selector: 'span' })).toBeTruthy()

  fireEvent.change(screen.getByLabelText('Ofrenda'), { target: { value: 'burjassot' } })
  expect(screen.queryByText('LLI-2027-0001')).toBeNull()
  expect(screen.getByText('LLI-2027-0002')).toBeTruthy()

  fireEvent.change(screen.getByLabelText('Ofrenda'), { target: { value: 'valencia' } })
  expect(screen.getByText('LLI-2027-0001')).toBeTruthy()
  expect(screen.queryByText('LLI-2027-0002')).toBeNull()

  fireEvent.change(screen.getByLabelText('Ofrenda'), { target: { value: '' } })
  expect(screen.getByText('LLI-2027-0001')).toBeTruthy()
  expect(screen.getByText('LLI-2027-0002')).toBeTruthy()
})

it('avisa cuando no hay solicitudes de la ofrenda filtrada', async () => {
  pintar(plan, [solicitudes[0]])
  fireEvent.click(screen.getByRole('button', { name: 'Solicitudes' }))
  await screen.findByText('LLI-2027-0001')

  // La única solicitud es de Valencia: al filtrar por Burjassot no queda ninguna.
  fireEvent.change(screen.getByLabelText('Ofrenda'), { target: { value: 'burjassot' } })
  expect(screen.getByText('No hay solicitudes de esa ofrenda.')).toBeTruthy()
  expect(screen.queryByText('LLI-2027-0001')).toBeNull()
})

it('cuenta las inscripciones de la ofrenda activa en las tarjetas superiores', async () => {
  pintar({
    ...plan,
    venue: { id: 'valencia', name: 'Valencia', slug: 'valencia', sortOrder: 1 },
    venues: [
      { id: 'valencia', name: 'Valencia', slug: 'valencia', sortOrder: 1 },
      { id: 'burjassot', name: 'Burjassot', slug: 'burjassot', sortOrder: 2 },
    ],
  })

  const tarjetas = screen.getByText('Plazas').closest('section') as HTMLElement
  fireEvent.click(screen.getByRole('button', { name: 'Inscripciones' }))
  await screen.findByText('LLI-2027-0001')
  const tarjeta = within(tarjetas)
    .getAllByText('Inscripciones')
    .map((texto) => texto.closest('div'))
    .find(Boolean) as HTMLElement
  expect(tarjeta.textContent).toContain('1')
  expect(tarjeta.textContent).not.toContain('2')
})

it('muestra las plazas ocupadas y libres por ofrenda y bloque', async () => {
  pintar()
  fireEvent.click(screen.getByRole('button', { name: 'Resumen' }))

  const seccion = (await screen.findByRole('heading', { name: 'Resumen por ofrenda y bloque' }))
    .closest('section') as HTMLElement

  const filaValencia = within(seccion).getByText('Infantil').closest('tr') as HTMLElement
  expect(within(filaValencia).getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
    'Infantil',
    '12',
    '85',
    '100',
  ])
  const filaParejas = within(seccion).getByText('Parejas').closest('tr') as HTMLElement
  expect(within(filaParejas).getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
    'Parejas',
    '3',
    '54',
    '60',
  ])
  const filaBurjassot = within(seccion).getByText('Carros').closest('tr') as HTMLElement
  expect(within(filaBurjassot).getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
    'Carros',
    '3',
    '57',
    '60',
  ])
  expect(within(seccion).getByText('15 ocupadas · 139 libres · 160 plazas')).toBeTruthy()
  expect(within(seccion).getByText('3 ocupadas · 57 libres · 60 plazas')).toBeTruthy()
  const totalValencia = within(seccion).getByText('Total Valencia').closest('tr') as HTMLElement
  expect(within(totalValencia).getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
    'Total Valencia',
    '15',
    '139',
    '160',
  ])
  const totalBurjassot = within(seccion).getByText('Total Burjassot').closest('tr') as HTMLElement
  expect(within(totalBurjassot).getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
    'Total Burjassot',
    '3',
    '57',
    '60',
  ])
})

it('abre Inscripciones filtrada al pulsar una ofrenda o un bloque del Resumen', async () => {
  pintar()
  fireEvent.click(screen.getByRole('button', { name: 'Resumen' }))

  const seccion = (await screen.findByRole('heading', { name: 'Resumen por ofrenda y bloque' }))
    .closest('section') as HTMLElement
  await within(seccion).findByRole('button', { name: 'Infantil' })

  fireEvent.click(within(seccion).getByRole('button', { name: 'Valencia' }))
  await screen.findByText('LLI-2027-0001')
  expect(screen.getByLabelText('Ofrenda')).toHaveProperty('value', 'valencia')
  expect(screen.getByLabelText('Bloque')).toHaveProperty('value', '')
  expect(screen.queryByText('LLI-2027-0002')).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Resumen' }))
  const seccionDeNuevo = (
    await screen.findByRole('heading', { name: 'Resumen por ofrenda y bloque' })
  ).closest('section') as HTMLElement
  fireEvent.click(within(seccionDeNuevo).getByRole('button', { name: 'Infantil' }))
  await screen.findByText('LLI-2027-0001')
  expect(screen.getByLabelText('Ofrenda')).toHaveProperty('value', 'valencia')
  expect(screen.getByLabelText('Bloque')).toHaveProperty('value', 'infantil')
  expect(screen.getByText('LLI-2027-0001')).toBeTruthy()
  expect(screen.queryByText('LLI-2027-0002')).toBeNull()
})

it('abre o cierra plazas de comisión solo en las filas de la comisión', async () => {
  const adminReleaseSeat = vi.fn(async (_seatId: string, _released: boolean) => {})
  const conComision: Plan = {
    ...plan,
    zones: [
      {
        ...plan.zones[0],
        rows: [
          {
            ...plan.zones[0].rows[0],
            seats: [
              { ...plaza('plaza-infantil-1-1', 1), commissionRow: true },
              plaza('plaza-infantil-1-2', 2),
            ],
          },
        ],
      },
    ],
  }
  pintar(conComision, solicitudes, inscripcionesMock, { adminReleaseSeat })
  fireEvent.click(screen.getByLabelText('Modo abrir plazas de comisión'))

  fireEvent.click(screen.getByRole('button', { name: 'Infantil, Fila 1, plaza 1, libre' }))
  await waitFor(() =>
    expect(adminReleaseSeat).toHaveBeenCalledWith('plaza-infantil-1-1', true),
  )

  // Una plaza normal no se puede abrir por esta vía.
  fireEvent.click(screen.getByRole('button', { name: 'Infantil, Fila 1, plaza 2, libre' }))
  expect(adminReleaseSeat).toHaveBeenCalledTimes(1)
})

it('filtra por estado, sin correo y con solicitud pendiente, y enlaza los avisos del Resumen', async () => {
  const conAvisos: AdminInscription[] = [
    { ...inscripcionesMock[0], assisted: true },
    { ...inscripcionesMock[1], status: 'cancelled' },
  ]
  pintar(plan, solicitudes, conAvisos)

  fireEvent.click(screen.getByRole('button', { name: 'Resumen' }))
  await screen.findByRole('heading', { name: 'Avisos' })
  fireEvent.click(screen.getByRole('button', { name: 'Sin correo' }))
  await screen.findByText('LLI-2027-0001')
  expect(screen.getByRole('checkbox', { name: 'Sin correo' })).toHaveProperty('checked', true)
  expect(screen.queryByText('LLI-2027-0002')).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Resumen' }))
  await screen.findByRole('heading', { name: 'Avisos' })
  fireEvent.click(screen.getByRole('button', { name: 'Con solicitud pendiente' }))
  await screen.findByText('LLI-2027-0001')
  expect(screen.getByRole('checkbox', { name: 'Con solicitud pendiente' })).toHaveProperty(
    'checked',
    true,
  )
  expect(screen.getByText('LLI-2027-0002')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Resumen' }))
  await screen.findByRole('heading', { name: 'Avisos' })
  fireEvent.click(screen.getByRole('button', { name: 'Anuladas' }))
  await screen.findByText('LLI-2027-0002')
  expect(screen.getByLabelText('Estado')).toHaveProperty('value', 'cancelled')
  expect(screen.queryByText('LLI-2027-0001')).toBeNull()

  fireEvent.change(screen.getByLabelText('Estado'), { target: { value: 'confirmed' } })
  fireEvent.click(screen.getByRole('checkbox', { name: 'Sin correo' }))
  expect(screen.getByText('LLI-2027-0001')).toBeTruthy()
  expect(screen.queryByText('LLI-2027-0002')).toBeNull()
})
