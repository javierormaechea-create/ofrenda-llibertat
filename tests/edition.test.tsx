// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { demoBackend } from '../src/lib/demoBackend'

const STORAGE = 'ofrenda-demo-v2'

// Sesión de administración en el modo demo, que guarda todo en localStorage.
beforeEach(() => {
  localStorage.setItem(
    STORAGE,
    JSON.stringify({
      users: [{ id: 'u1', email: 'admin@falla.test', fullName: 'Comisión', password: 'secreta' }],
      currentUserId: 'u1',
      roles: { u1: 'admin' },
    }),
  )
})

const seatsOf = (plan: Awaited<ReturnType<typeof demoBackend.loadPlan>>) =>
  plan.zones.flatMap((zone) => zone.rows.flatMap((row) => row.seats))

describe('Preparar la edición del año siguiente', () => {
  it('cierra la actual y publica la siguiente con el mismo plano y todo libre', async () => {
    const before = await demoBackend.loadPlan()
    expect(before.edition.year).toBe(2027)
    const beforeSeats = seatsOf(before)

    await demoBackend.adminPrepareNextEdition(before.edition.year + 1)
    const after = await demoBackend.loadPlan()

    expect(after.edition.year).toBe(2028)
    expect(after.edition.title).toBe('Ofrenda de Flores 2028')
    expect(after.edition.status).toBe('open')
    // Mismas zonas y mismas 750 plazas, todas libres.
    expect(after.zones.map((zone) => zone.slug)).toEqual(before.zones.map((zone) => zone.slug))
    expect(seatsOf(after)).toHaveLength(beforeSeats.length)
    expect(seatsOf(after).every((seat) => !seat.participantId && !seat.blocked)).toBe(true)
  })

  it('no deja preparar un año que no es posterior al actual', async () => {
    const before = await demoBackend.loadPlan()
    await expect(demoBackend.adminPrepareNextEdition(before.edition.year)).rejects.toThrow(
      /posterior/,
    )
    expect((await demoBackend.loadPlan()).edition.year).toBe(2027)
  })
})
