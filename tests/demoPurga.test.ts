// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { demoBackend } from '../src/lib/demoBackend'

beforeEach(() => {
  localStorage.clear()
})

describe('la purga en la demo', () => {
  it('«comprobar» cuenta la edición caducada y no borra nada', async () => {
    await demoBackend.signIn('admin@falla.test', 'secreta')

    expect(await demoBackend.adminPurge(false)).toEqual([{ year: 2024, people: 2, requests: 1 }])

    // El rastro de esa edición sigue entero, con sus más de 200 líneas, y la
    // edición en curso conserva las suyas de 2027.
    const antes = await demoBackend.adminListAudit({ limite: 500 })
    expect(antes.filter((entrada) => entrada.createdAt.startsWith('2024')).length).toBeGreaterThan(200)
    expect(antes.some((entrada) => entrada.createdAt.startsWith('2027'))).toBe(true)
  })

  it('«purgar» se lleva personas, solicitudes y rastro, y deja la línea de la purga', async () => {
    await demoBackend.signIn('admin@falla.test', 'secreta')

    expect(await demoBackend.adminPurge(true)).toEqual([{ year: 2024, people: 2, requests: 1 }])

    const rastro = await demoBackend.adminListAudit()
    expect(rastro[0].action).toBe('data.purge')
    // La fecha de referencia es el día de Valencia del reloj fijo de la demo.
    expect(rastro[0].after).toEqual({ reference: '2027-03-20' })
    // La edición en curso conserva su rastro; el de 2024 ya no está.
    expect(rastro.every((entrada) => entrada.createdAt.startsWith('2027'))).toBe(true)
    expect(rastro.some((entrada) => entrada.action === 'participant.move')).toBe(true)
    // Sin datos personales de la edición purgada en lo que queda.
    expect(JSON.stringify(rastro)).not.toContain('Beltrán')
    expect(JSON.stringify(rastro)).not.toContain('LLI-2024-0001')

    // Como el SQL: la edición sigue ahí, ya sin nada que borrar.
    expect(await demoBackend.adminPurge(false)).toEqual([{ year: 2024, people: 0, requests: 0 }])
  })
})
