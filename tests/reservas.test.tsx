// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { demoBackend } from '../src/lib/demoBackend'

const STORAGE = 'ofrenda-demo-v2'
const FILA = 'fila-valencia-carros-1'

function sembrar(currentUserId = 'u1') {
  localStorage.clear()
  localStorage.setItem(
    STORAGE,
    JSON.stringify({
      users: [
        { id: 'u1', email: 'admin@falla.test', fullName: 'Comisión', password: 'secreta' },
        { id: 'u2', email: 'ana@example.com', fullName: 'Ana Pérez', password: 'secreta' },
      ],
      currentUserId,
      roles: {},
      taken: {},
      inscriptions: [],
      requests: [],
    }),
  )
}

/** Cambia de sesión sin borrar lo que ya hay guardado (la reserva, por ejemplo). */
function como(userId: string) {
  const state = JSON.parse(localStorage.getItem(STORAGE) ?? '{}')
  localStorage.setItem(STORAGE, JSON.stringify({ ...state, currentUserId: userId }))
}

beforeEach(() => sembrar())

describe('Filas apartadas para las familias de honor', () => {
  it('las aparta con su etiqueta y las quita del plano de los falleros', async () => {
    await demoBackend.adminReserveRow(FILA, 'Familia de la Fallera Mayor')

    const plan = await demoBackend.loadPlan()
    const fila = plan.zones[0].rows[0]
    expect(fila.seats.map((seat) => seat.reservedFor)).toEqual([
      'Familia de la Fallera Mayor',
      'Familia de la Fallera Mayor',
      'Familia de la Fallera Mayor',
      'Familia de la Fallera Mayor',
      'Familia de la Fallera Mayor',
      'Familia de la Fallera Mayor',
    ])

    await demoBackend.adminReserveRow(FILA, null)
    const despues = await demoBackend.loadPlan()
    expect(despues.zones[0].rows[0].seats.every((seat) => seat.reservedFor === null)).toBe(true)
  })

  it('un fallero no puede retener una plaza apartada', async () => {
    await demoBackend.adminReserveRow(FILA, 'Familia de la Fallera Infantil')
    como('u2')

    await expect(demoBackend.holdSeats(['plaza-valencia-carros-1-1'])).rejects.toThrow(/apartada/)
  })

  it('la comisión sí puede sentar a la familia en su fila', async () => {
    await demoBackend.adminReserveRow(FILA, 'Familia de los Presidentes')
    como('u1')

    const { expiresAt } = await demoBackend.holdSeats(['plaza-valencia-carros-1-1'])
    expect(expiresAt).toBeTruthy()
  })

  it('no deja apartar una fila con gente sentada', async () => {
    localStorage.setItem(
      STORAGE,
      JSON.stringify({
        users: [{ id: 'u1', email: 'admin@falla.test', fullName: 'Comisión', password: 'secreta' }],
        currentUserId: 'u1',
        roles: {},
        taken: {
          'plaza-valencia-carros-1-1': {
            name: 'Ana Pérez',
            email: 'ana@example.com',
            participantId: 'p1',
          },
        },
        inscriptions: [],
        requests: [],
      }),
    )

    await expect(demoBackend.adminReserveRow(FILA, 'Familia de la Fallera Mayor')).rejects.toThrow(
      /ocupada/,
    )
  })
})
