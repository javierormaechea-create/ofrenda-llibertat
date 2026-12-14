// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Auditoria, contextoDe, describirAuditoria } from '../src/admin/Auditoria'
import { AuthContext, type AuthState } from '../src/auth/AuthContext'
import type { Backend } from '../src/lib/backend'
import type { AdminInscription, AuditEntry, AuditFiltros, Plan, PlanSeat } from '../src/lib/types'
import { migraciones } from '../scripts/migraciones.mjs'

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
          seats: [
            plaza('plaza-infantil-1-1', 1),
            plaza('plaza-infantil-1-2', 2),
            plaza('plaza-infantil-1-3', 3),
          ],
        },
      ],
    },
  ],
  isAdmin: true,
}

const inscriptions: AdminInscription[] = [
  {
    id: 'ins-1',
    code: 'LLI-2027-0001',
    createdAt: '2026-12-01T09:00:00.000Z',
    status: 'confirmed',
    reviewFlag: false,
    assisted: false,
    userEmail: 'luis@example.com',
    userName: 'Luis Ferrer',
    zoneName: 'Infantil',
    people: [
      {
        id: 'p-luis',
        seatId: 'plaza-infantil-1-2',
        firstName: 'Luis',
        lastName1: 'Ferrer',
        lastName2: '',
        name: 'Luis Ferrer',
        seatLabel: 'Fila 1 · plaza 2',
      },
    ],
  },
]

const quitar: AuditEntry = {
  id: 2,
  createdAt: '2026-12-02T08:15:00.000Z',
  action: 'participant.remove',
  entity: 'participant',
  entityId: 'p-ana',
  actorName: 'Comisión',
  actorEmail: 'comision@falla.test',
  before: { name: 'Ana Pérez', seat: 'plaza-infantil-1-3' },
  after: { left: 1 },
}

const mover: AuditEntry = {
  id: 1,
  createdAt: '2026-12-01T18:00:00.000Z',
  action: 'participant.move',
  entity: 'participant',
  entityId: 'p-luis',
  actorName: 'Comisión',
  actorEmail: 'comision@falla.test',
  before: { seat: 'plaza-infantil-1-1' },
  after: { seat: 'plaza-infantil-1-2' },
}

const llamadas: Array<AuditFiltros | undefined> = []

function estado(entradas: AuditEntry[], overrides: Partial<Backend> = {}): AuthState {
  const backend = {
    adminListAudit: async (filtros?: AuditFiltros) => {
      llamadas.push(filtros)
      return entradas
    },
    ...overrides,
  } as unknown as Backend
  return {
    backend,
    user: { id: 'u1', email: 'comision@falla.test', fullName: 'Comisión' },
    loading: false,
  }
}

function pintar(value: AuthState) {
  render(
    <AuthContext.Provider value={value}>
      <Auditoria plan={plan} inscriptions={inscriptions} />
    </AuthContext.Provider>,
  )
}

afterEach(() => {
  cleanup()
  llamadas.length = 0
})

describe('Auditoría de la comisión', () => {
  it('cuenta quién quitó o movió cada plaza, con nombre, correo y fecha', async () => {
    pintar(estado([quitar, mover]))

    expect(
      await screen.findByText(
        'Quitó a Ana Pérez de Infantil · Fila 1 · plaza 3; queda 1 persona en la inscripción',
      ),
    ).toBeTruthy()
    // La persona que se movió sigue en la inscripción: el nombre sale de ahí.
    expect(
      screen.getByText(
        'Movió a Luis Ferrer de Infantil · Fila 1 · plaza 1 a Infantil · Fila 1 · plaza 2',
      ),
    ).toBeTruthy()
    expect(screen.getAllByText('Comisión')).toHaveLength(2)
    expect(screen.getAllByText('comision@falla.test')).toHaveLength(2)
    expect(screen.getAllByText(/2026/)).toHaveLength(2)
  })

  it('pinta la fecha en Valencia, así que cuadra con el filtro del día', async () => {
    // Las 23:30 UTC del día 2 son las 00:30 del día 3 en Valencia.
    pintar(estado([{ ...quitar, id: 30, createdAt: '2026-12-02T23:30:00.000Z' }]))

    expect(await screen.findByText('03/12/2026, 00:30:00')).toBeTruthy()
  })

  it('pide al servidor solo las fechas y el texto que escribe la comisión', async () => {
    pintar(estado([quitar]))

    await screen.findByText(/Quitó a Ana Pérez/)
    expect(llamadas[0]).toEqual({ desde: undefined, hasta: undefined, texto: undefined, limite: 200 })

    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-11-30' } })
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-12-02' } })
    fireEvent.change(screen.getByLabelText('Persona o plaza'), { target: { value: ' ana ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))

    await waitFor(() =>
      expect(llamadas.at(-1)).toEqual({
        desde: '2026-11-30',
        hasta: '2026-12-02',
        texto: 'ana',
        limite: 200,
      }),
    )
  })

  it('si el servidor no deja mirar, lo dice en vez de enseñar una lista vacía', async () => {
    pintar(
      estado([], {
        adminListAudit: async () => {
          // Lo que devuelve PostgREST cuando la función rechaza a un fallero.
          throw { code: 'LL403', message: 'forbidden' }
        },
      }),
    )

    const aviso = await screen.findByRole('alert')
    expect(aviso.textContent).toContain('No tienes permiso para hacer eso.')
    expect(screen.queryByText(/No hay movimientos con esos filtros/)).toBeNull()
  })

  it('con filtros que no encuentran nada lo explica y sugiere quitarlos', async () => {
    pintar(estado([]))

    expect(await screen.findByText(/No hay movimientos con esos filtros/)).toBeTruthy()
  })

  it('avisa cuando la lista llega al tope y pide acotar', async () => {
    // El servidor corta en 200: si llegan justo 200, puede haber más.
    pintar(estado(Array.from({ length: 200 }, (_, i) => ({ ...quitar, id: 100 + i }))))
    expect(await screen.findByText(/Se ven los 200 movimientos más recientes/)).toBeTruthy()

    cleanup()
    pintar(estado(Array.from({ length: 199 }, (_, i) => ({ ...quitar, id: 400 + i }))))
    expect((await screen.findAllByText(/Quitó a Ana Pérez/)).length).toBeGreaterThan(0)
    expect(screen.queryByText(/Se ven los 200 movimientos más recientes/)).toBeNull()
  })

  it('«limpiar filtros» vacía los tres campos y pide la lista sin filtros', async () => {
    pintar(estado([quitar]))
    await screen.findByText(/Quitó a Ana Pérez/)

    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-11-30' } })
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-12-02' } })
    fireEvent.change(screen.getByLabelText('Persona o plaza'), { target: { value: 'ana' } })
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))
    await waitFor(() =>
      expect(llamadas.at(-1)).toEqual({
        desde: '2026-11-30',
        hasta: '2026-12-02',
        texto: 'ana',
        limite: 200,
      }),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))

    await waitFor(() =>
      expect(llamadas.at(-1)).toEqual({
        desde: undefined,
        hasta: undefined,
        texto: undefined,
        limite: 200,
      }),
    )
    expect((screen.getByLabelText('Desde') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('Hasta') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('Persona o plaza') as HTMLInputElement).value).toBe('')
    // Sin filtros puestos, el botón sobra.
    expect(screen.queryByRole('button', { name: 'Limpiar filtros' })).toBeNull()
  })

  it('no deja ninguna acción del rastro con su clave cruda', () => {
    const acciones = new Set<string>()
    for (const fichero of migraciones()) {
      const sql = readFileSync(fichero, 'utf8')
      for (const encontrada of sql.matchAll(/log_audit\('([a-z_.]+)'/g)) acciones.add(encontrada[1])
    }
    expect(acciones.size).toBeGreaterThan(10)

    const contexto = contextoDe(plan, inscriptions)
    const crudas = [...acciones].filter(
      (accion) => describirAuditoria({ ...mover, action: accion }, contexto) === accion,
    )
    expect(crudas).toEqual([])
  })

  it('avisa si «Desde» es posterior a «Hasta» y no busca', async () => {
    pintar(estado([quitar]))
    await screen.findByText(/Quitó a Ana Pérez/)
    const antes = llamadas.length

    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-12-05' } })
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-12-01' } })
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))

    expect(screen.getByText(/«Desde» es posterior a «Hasta»/)).toBeTruthy()
    expect(llamadas.length).toBe(antes)
  })
})
