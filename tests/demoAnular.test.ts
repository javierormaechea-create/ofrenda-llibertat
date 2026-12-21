// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { demoBackend } from '../src/lib/demoBackend'
import type { Person, PlanSeat } from '../src/lib/types'

const ana: Person = {
  seatId: 'plaza-valencia-carros-1-3',
  firstName: 'Ana',
  lastName1: 'Pérez',
  lastName2: '',
  isHolder: true,
}

const luis: Person = {
  seatId: 'plaza-valencia-carros-1-4',
  firstName: 'Luis',
  lastName1: 'Ferrer',
  lastName2: '',
  isHolder: true,
}

beforeEach(() => {
  localStorage.clear()
})

describe('anular una inscripción en la demo', () => {
  it('libera solo sus plazas, no las de otra inscripción sin correo', async () => {
    await demoBackend.signIn('admin@falla.test', 'secreta')
    // Las dos desde la comisión: ninguna tiene correo de titular.
    await demoBackend.adminCreateAssisted([ana.seatId], [ana], 'clave-ana')
    await demoBackend.adminCreateAssisted([luis.seatId], [luis], 'clave-luis')

    const inscripciones = await demoBackend.adminListInscriptions()
    const deAna = inscripciones.find((inscripcion) =>
      inscripcion.people.some((persona) => persona.seatId === ana.seatId),
    )
    if (!deAna) throw new Error('no encuentro la inscripción de Ana')
    await demoBackend.adminCancelInscription(deAna.id)

    const plan = await demoBackend.loadPlan()
    const plaza = (seatId: string) =>
      plan.zones
        .flatMap((zona) => zona.rows.flatMap((fila) => fila.seats))
        .find((butaca: PlanSeat) => butaca.seatId === seatId)

    // La anulada queda libre…
    expect(plaza(ana.seatId)?.participantId).toBeNull()
    // …y la otra sigue ocupada por quien era.
    expect(plaza(luis.seatId)?.name).toBe('Luis Ferrer')
  })

  it('deja la inscripción anulada y sin personas, como la base', async () => {
    await demoBackend.signIn('admin@falla.test', 'secreta')
    await demoBackend.adminCreateAssisted([ana.seatId], [ana], 'clave-ana')

    const [antes] = await demoBackend.adminListInscriptions()
    expect(antes.people).toHaveLength(1)
    await demoBackend.adminCancelInscription(antes.id)

    const [despues] = await demoBackend.adminListInscriptions()
    expect(despues.id).toBe(antes.id)
    expect(despues.status).toBe('cancelled')
    expect(despues.people).toEqual([])

    // Quién estaba y en qué plaza sigue en el rastro, para poder contarlo.
    const [linea] = await demoBackend.adminListAudit()
    expect(linea.action).toBe('inscription.cancel')
    expect(linea.before).toEqual([{ name: 'Ana Pérez', seat: ana.seatId }])
  })
})
