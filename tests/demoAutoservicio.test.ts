// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { demoBackend } from '../src/lib/demoBackend'
import type { Person } from '../src/lib/types'

beforeEach(() => {
  localStorage.clear()
})

async function inscribirAAna() {
  await demoBackend.signIn('ana@falla.test', 'secreta')
  const plan = await demoBackend.loadPlan('valencia')
  const libres = plan.zones
    .flatMap((zona) => zona.rows.flatMap((fila) => fila.seats))
    .filter(
      (plaza) =>
        !plaza.participantId && !plaza.blocked && !plaza.holdUserId && !plaza.reservedFor,
    )
  const [origen, destino] = libres
  const persona: Person = {
    seatId: origen.seatId,
    firstName: 'Ana',
    lastName1: 'Prueba',
    lastName2: '',
    isHolder: true,
  }
  await demoBackend.holdSeats([origen.seatId])
  await demoBackend.confirm([origen.seatId], [persona], 'clave-autoservicio')
  return { origen: origen.seatId, destino: destino.seatId }
}

describe('autoservicio en la demo', () => {
  it('cambia a una persona de plaza y lo deja en la auditoría', async () => {
    const { origen, destino } = await inscribirAAna()
    const [mía] = await demoBackend.myInscriptions()
    const persona = mía.people[0]

    await demoBackend.changeMySeat(persona.id, destino)
    const [después] = await demoBackend.myInscriptions()
    expect(después.people[0].seatLabel).toContain('plaza 2')

    const plan = await demoBackend.loadPlan('valencia')
    const plazas = plan.zones.flatMap((zona) => zona.rows.flatMap((fila) => fila.seats))
    expect(plazas.find((plaza) => plaza.seatId === origen)?.participantId).toBeNull()
    expect(plazas.find((plaza) => plaza.seatId === destino)?.participantId).toBeTruthy()

    await demoBackend.signOut()
    await demoBackend.signIn('admin@falla.test', 'secreta')
    const audit = await demoBackend.adminListAudit({ accion: 'participant.move_self' })
    expect(audit[0].before).toMatchObject({ seat: origen })
    expect(audit[0].after).toMatchObject({ seat: destino })
  })

  it('no deja cambiar la plaza de otra cuenta', async () => {
    await inscribirAAna()
    const [mía] = await demoBackend.myInscriptions()
    await demoBackend.signOut()
    await demoBackend.signIn('otro@falla.test', 'secreta')
    await expect(demoBackend.changeMySeat(mía.people[0].id, 'plaza-valencia-carros-2-1')).rejects.toMatchObject({
      code: 'LL422',
      message: expect.stringContaining('Esa persona'),
    })
  })

  it('cierra cambios y anulaciones al pasar el plazo y los reabre si se amplía', async () => {
    const { origen, destino } = await inscribirAAna()
    const [mía] = await demoBackend.myInscriptions()
    const personaId = mía.people[0].id

    await demoBackend.signOut()
    await demoBackend.signIn('admin@falla.test', 'secreta')
    await demoBackend.adminSetChangeDeadline(new Date(Date.now() - 60_000).toISOString())
    await demoBackend.signOut()
    await demoBackend.signIn('ana@falla.test', 'secreta')

    await expect(demoBackend.changeMySeat(personaId, destino)).rejects.toMatchObject({ code: 'LL422' })
    await expect(demoBackend.cancelMyInscription(mía.id)).rejects.toMatchObject({ code: 'LL422' })
    await expect(demoBackend.removeMyParticipant(personaId)).rejects.toMatchObject({ code: 'LL422' })
    expect((await demoBackend.myInscriptions())[0].changeDeadline).toBeTruthy()

    await demoBackend.signOut()
    await demoBackend.signIn('admin@falla.test', 'secreta')
    await demoBackend.adminSetChangeDeadline(new Date(Date.now() + 60_000).toISOString())
    await demoBackend.signOut()
    await demoBackend.signIn('ana@falla.test', 'secreta')
    await demoBackend.changeMySeat(personaId, destino)
    await demoBackend.cancelMyInscription(mía.id)

    expect(await demoBackend.myInscriptions()).toEqual([])
    const plan = await demoBackend.loadPlan('valencia')
    const plaza = plan.zones
      .flatMap((zona) => zona.rows.flatMap((fila) => fila.seats))
      .find((candidate) => candidate.seatId === destino)
    expect(plaza?.participantId).toBeNull()
    expect(origen).toBeTruthy()

    await demoBackend.signOut()
    await demoBackend.signIn('admin@falla.test', 'secreta')
    const audit = await demoBackend.adminListAudit({ accion: 'inscription.cancel_self' })
    expect(audit).toHaveLength(1)
  })

  it('solo la comisión puede fijar el plazo', async () => {
    await demoBackend.signIn('ana@falla.test', 'secreta')
    await expect(demoBackend.adminSetChangeDeadline(null)).rejects.toMatchObject({ code: 'LL403' })
  })
})
