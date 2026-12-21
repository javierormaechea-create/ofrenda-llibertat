// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { demoBackend } from '../src/lib/demoBackend'
import type { Person } from '../src/lib/types'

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
  isHolder: false,
}

beforeEach(() => {
  localStorage.clear()
})

describe('la bolsa de plazas liberadas en la demo', () => {
  it('enseña la plaza que acaba de quedar libre, sin el nombre de nadie', async () => {
    await demoBackend.signIn('admin@falla.test', 'secreta')
    await demoBackend.adminCreateAssisted([ana.seatId], [ana], 'clave-demo')
    await demoBackend.adminRemoveParticipant(`p-${ana.seatId}`)

    const plazas = await demoBackend.releasedSeats()

    expect(plazas).toHaveLength(1)
    expect(plazas[0]).toMatchObject({
      seatId: ana.seatId,
      zoneName: 'Carros',
      rowLabel: 'Fila 1',
      position: 3,
    })
    // Solo la plaza: nada de quien la tenía.
    expect(JSON.stringify(plazas)).not.toContain('Ana')
    expect(JSON.stringify(plazas)).not.toContain('Pérez')
  })

  it('una anulación libera una plaza por cada persona', async () => {
    await demoBackend.signIn('admin@falla.test', 'secreta')
    await demoBackend.adminCreateAssisted([ana.seatId, luis.seatId], [ana, luis], 'clave-demo')
    const [inscripcion] = await demoBackend.adminListInscriptions()
    await demoBackend.adminCancelInscription(inscripcion.id)

    const plazas = await demoBackend.releasedSeats()

    expect(plazas.map((plaza) => plaza.seatId).sort()).toEqual([ana.seatId, luis.seatId].sort())
  })

  it('no enseña una plaza que ya está ocupada otra vez', async () => {
    await demoBackend.signIn('admin@falla.test', 'secreta')
    await demoBackend.adminCreateAssisted([ana.seatId], [ana], 'clave-demo')
    await demoBackend.adminRemoveParticipant(`p-${ana.seatId}`)
    await demoBackend.adminCreateAssisted([ana.seatId], [ana], 'otra-clave')

    expect(await demoBackend.releasedSeats()).toEqual([])
  })

  it('mover a alguien no llena la bolsa: su plaza no se libera', async () => {
    await demoBackend.signIn('admin@falla.test', 'secreta')
    await demoBackend.adminCreateAssisted([ana.seatId], [ana], 'clave-demo')
    await demoBackend.adminMoveParticipant(`p-${ana.seatId}`, 'plaza-valencia-carros-1-5')

    expect(await demoBackend.releasedSeats()).toEqual([])
  })
})
