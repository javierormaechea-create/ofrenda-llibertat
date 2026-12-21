// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { DEMO_STORAGE, demoBackend } from '../src/lib/demoBackend'
import type { Person } from '../src/lib/types'

const ana: Person = {
  seatId: 'plaza-valencia-carros-1-3',
  firstName: 'Ana',
  lastName1: 'Pérez',
  lastName2: '',
  isHolder: true,
}

beforeEach(() => {
  localStorage.clear()
})

describe('preparar la edición siguiente en la demo', () => {
  it('conserva el rastro y anota el cambio, como la base', async () => {
    await demoBackend.signIn('admin@falla.test', 'secreta')
    await demoBackend.adminCreateAssisted([ana.seatId], [ana], 'clave-demo')
    const antes = await demoBackend.adminListAudit({ limite: 500 })

    await demoBackend.adminPrepareNextEdition(2028)

    const despues = await demoBackend.adminListAudit({ limite: 500 })
    // Una línea nueva por encima y las de antes, intactas.
    expect(despues).toHaveLength(antes.length + 1)
    expect(despues[0]).toMatchObject({
      action: 'edition.prepare',
      entity: 'edition',
      entityId: 'edicion-2028',
      after: { year: 2028, copiada_de: 2027 },
    })
    expect(despues.slice(1).map((entrada) => entrada.id).sort()).toEqual(
      antes.map((entrada) => entrada.id).sort(),
    )

    // La edición nueva empieza sin inscripciones y el plano sigue entero.
    expect(await demoBackend.adminListInscriptions()).toEqual([])
    const plan = await demoBackend.loadPlan()
    expect(plan.edition.year).toBe(2028)

    // La edición que se deja atrás se guarda entera, como en la base: sus
    // inscripciones y solicitudes solo se van con la purga.
    const guardado = JSON.parse(localStorage.getItem(DEMO_STORAGE) ?? '{}')
    expect(guardado.pasadas.at(-1)).toMatchObject({ year: 2027, requests: [] })
    expect(guardado.pasadas.at(-1).inscriptions[0].people[0].name).toBe('Ana Pérez')
  })
})
