// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Auditoria } from '../src/admin/Auditoria'
import { AuthContext } from '../src/auth/AuthContext'
import { demoBackend } from '../src/lib/demoBackend'
import type { Person } from '../src/lib/types'

const ana: Person = {
  seatId: 'plaza-valencia-carros-1-3',
  firstName: 'Ana',
  lastName1: 'Pérez',
  lastName2: '',
  isHolder: true,
}

async function inscribirDesdeLaComision() {
  await demoBackend.signIn('admin@falla.test', 'secreta')
  await demoBackend.adminCreateAssisted([ana.seatId], [ana], 'clave-demo')
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  // La dirección de una prueba no puede cambiar la búsqueda de la siguiente.
  window.history.replaceState(null, '', '/')
})

describe('la auditoría en modo demostración', () => {
  it('busca por zona, fila, plaza, apellido y código de resguardo', async () => {
    await inscribirDesdeLaComision()

    const buscar = async (texto: string) => (await demoBackend.adminListAudit({ texto })).length

    expect(await buscar('carros')).toBe(1)
    expect(await buscar('fila 1 plaza 3')).toBe(1)
    // Sin acentos, como el servidor: «perez» encuentra «Pérez».
    expect(await buscar('perez')).toBe(1)
    // El resguardo nuevo, tal cual se escribe aunque sea en minúsculas.
    expect(await buscar(' lli-2027-0002 ')).toBe(1)
    // Otro bloque no tiene nada que ver.
    expect(await buscar('parejas')).toBe(0)
  })

  it('sigue el rastro de una inscripción por su código, también al quitar a alguien', async () => {
    await inscribirDesdeLaComision()
    await demoBackend.adminRemoveParticipant(`p-${ana.seatId}`)

    const porCodigo = await demoBackend.adminListAudit({ texto: 'LLI-2027-0002' })
    expect(porCodigo.map((entrada) => entrada.action)).toEqual([
      'participant.remove',
      'inscription.create_assisted',
    ])
  })

  it('cuenta los días en hora de Valencia, no en UTC', async () => {
    // El movimiento sembrado es del 19 de marzo a las 23:30 UTC: en Valencia ya
    // es el día 20. El rastro nuevo se fecha en 2027, con el reloj fijo.
    await inscribirDesdeLaComision()

    const dia20 = await demoBackend.adminListAudit({ desde: '2027-03-20', hasta: '2027-03-20' })
    expect(dia20.map((entrada) => entrada.action)).toEqual(
      expect.arrayContaining(['participant.move', 'inscription.create_assisted']),
    )
    const hasta19 = (await demoBackend.adminListAudit({ hasta: '2027-03-19' })).filter((entrada) =>
      entrada.createdAt.startsWith('2027'),
    )
    expect(hasta19.map((entrada) => entrada.action)).toEqual([
      'participant.rename',
      'inscription.create_assisted',
    ])
  })

  it('avanza de página y filtra por acción, como el servidor', async () => {
    await inscribirDesdeLaComision()
    await demoBackend.adminRemoveParticipant(`p-${ana.seatId}`)

    const todas = await demoBackend.adminListAudit()
    expect(todas.slice(0, 2).map((entrada) => entrada.action)).toEqual([
      'participant.remove',
      'inscription.create_assisted',
    ])

    // El rastro de ejemplo ya llena una página: hay «Ver 200 más» sin tocar nada.
    const pagina = await demoBackend.adminListAudit()
    expect(pagina).toHaveLength(200)
    const ultima = pagina.at(-1)!
    const siguiente = await demoBackend.adminListAudit({
      antesDe: { createdAt: ultima.createdAt, id: ultima.id },
    })
    expect(siguiente.length).toBeGreaterThan(0)
    expect(siguiente.length).toBeLessThan(200)

    // La página siguiente empieza después de la última línea vista.
    const primera = await demoBackend.adminListAudit({ limite: 1 })
    const segunda = await demoBackend.adminListAudit({
      limite: 1,
      antesDe: { createdAt: primera[0].createdAt, id: primera[0].id },
    })
    expect(segunda).toHaveLength(1)
    expect(segunda[0].id).not.toBe(primera[0].id)

    const retiradas = await demoBackend.adminListAudit({ accion: 'participant.remove' })
    expect(retiradas.map((entrada) => entrada.action)).toEqual([
      'participant.remove',
      'participant.remove',
    ])
  })

  it('toma «%» y «_» como texto, no como comodines', async () => {
    await inscribirDesdeLaComision()
    // Esta línea lleva «copiada_de» en el después: un guion bajo de verdad.
    await demoBackend.adminPrepareNextEdition(2028)
    const total = await demoBackend.adminListAudit()

    // Ninguna línea lleva un porcentaje: no se lo lleva todo.
    expect(await demoBackend.adminListAudit({ texto: '%' })).toHaveLength(0)
    // Y «_» solo encuentra las que llevan ese carácter.
    const conGuion = await demoBackend.adminListAudit({ texto: '_' })
    expect(conGuion).toHaveLength(1)
    expect(conGuion[0]?.action).toBe('edition.prepare')
    expect(conGuion.length).toBeLessThan(total.length)
  })

  it('separa la auditoría por ofrenda y resume las plazas de las dos', async () => {
    const bea: Person = {
      seatId: 'plaza-burjassot-carros-1-1',
      firstName: 'Bea',
      lastName1: 'Sanz',
      lastName2: '',
      isHolder: true,
    }
    await inscribirDesdeLaComision()
    await demoBackend.adminCreateAssisted([bea.seatId], [bea], 'clave-burjassot')

    const valencia = await demoBackend.adminListAudit({ ofrenda: 'valencia' })
    const burjassot = await demoBackend.adminListAudit({ ofrenda: 'burjassot' })

    expect(burjassot.map((entrada) => entrada.action)).toEqual(['inscription.create_assisted'])
    expect(JSON.stringify(burjassot[0].after)).toContain(bea.seatId)
    expect(valencia.some((entrada) => entrada.action === 'inscription.create_assisted')).toBe(true)
    expect(JSON.stringify(valencia)).not.toContain(bea.seatId)

    const resumen = await demoBackend.adminSeatSummary()
    expect(resumen.filter((row) => row.venueSlug === 'valencia')).toHaveLength(7)
    expect(resumen.filter((row) => row.venueSlug === 'burjassot')).toHaveLength(7)
    expect(
      resumen.find((row) => row.venueSlug === 'burjassot' && row.zoneSlug === 'carros'),
    ).toMatchObject({ total: 60, occupied: 1, free: 59 })
    expect(
      resumen.find((row) => row.venueSlug === 'valencia' && row.zoneSlug === 'familias'),
    ).toMatchObject({ total: 80, occupied: 2, free: 78 })

    // Bloqueadas, retenidas y apartadas no cuentan como libres.
    await demoBackend.adminBlockSeat('plaza-burjassot-carros-1-2', true, 'Prueba')
    const bloqueada = await demoBackend.adminSeatSummary()
    expect(
      bloqueada.find((row) => row.venueSlug === 'burjassot' && row.zoneSlug === 'carros'),
    ).toMatchObject({ total: 60, occupied: 1, free: 58 })
    await demoBackend.adminBlockSeat('plaza-burjassot-carros-1-2', false, '')

    await demoBackend.adminReserveRow('fila-burjassot-carros-2', 'Familia de honor')
    const apartada = await demoBackend.adminSeatSummary()
    expect(
      apartada.find((row) => row.venueSlug === 'burjassot' && row.zoneSlug === 'carros'),
    ).toMatchObject({ total: 60, occupied: 1, free: 53 })
    await demoBackend.adminReserveRow('fila-burjassot-carros-2', null)
  })

  it('no deja mirar la auditoría a quien no es de la comisión', async () => {
    await demoBackend.signIn('fallera@falla.test', 'secreta')

    await expect(demoBackend.adminListAudit()).rejects.toMatchObject({ code: 'LL403' })
  })

  it('arranca con una inscripción y movimientos de la edición actual', async () => {
    await demoBackend.signIn('admin@falla.test', 'secreta')

    const inscripciones = await demoBackend.adminListInscriptions()
    expect(inscripciones).toHaveLength(1)
    expect(inscripciones[0]).toMatchObject({ code: 'LLI-2027-0001', status: 'confirmed' })

    const plan = await demoBackend.loadPlan()
    const ocupadas = plan.zones
      .flatMap((zona) => zona.rows.flatMap((fila) => fila.seats))
      .filter((plaza) => plaza.participantId)
    expect(ocupadas).toHaveLength(2)

    const rastro = await demoBackend.adminListAudit({ desde: '2027-01-01' })
    expect(rastro.map((entrada) => entrada.action)).toEqual([
      'participant.move',
      'participant.rename',
      'inscription.create_assisted',
    ])
    expect(rastro.every((entrada) => entrada.createdAt.startsWith('2027'))).toBe(true)
  })

  it('la caja de la auditoría encuentra el resguardo y avisa cuando no hay nada', async () => {
    await inscribirDesdeLaComision()
    const plan = await demoBackend.loadPlan()

    render(
      <AuthContext.Provider
        value={{
          backend: demoBackend,
          user: { id: 'u-admin', email: 'admin@falla.test', fullName: 'Comisión' },
          loading: false,
        }}
      >
        <Auditoria plan={plan} inscriptions={[]} />
      </AuthContext.Provider>,
    )

    expect(await screen.findByText(/Apuntó 1 plaza con el código LLI-2027-0002/)).toBeTruthy()
    // Con el rastro de ejemplo, el botón de más páginas sale sin editar nada.
    expect(screen.getByRole('button', { name: 'Ver 200 más' })).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Persona o plaza'), {
      target: { value: 'LLI-2027-0002' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))
    expect(await screen.findByText(/Apuntó 1 plaza con el código LLI-2027-0002/)).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Persona o plaza'), { target: { value: 'parejas' } })
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))
    expect(await screen.findByText(/No hay movimientos con esos filtros/)).toBeTruthy()
  })

  it('«ver detalle» traduce el resguardo y las personas de una edición pasada', async () => {
    await demoBackend.signIn('admin@falla.test', 'secreta')
    const plan = await demoBackend.loadPlan()

    render(
      <AuthContext.Provider
        value={{
          backend: demoBackend,
          user: { id: 'u-admin', email: 'admin@falla.test', fullName: 'Comisión' },
          loading: false,
        }}
      >
        <Auditoria plan={plan} inscriptions={[]} />
      </AuthContext.Provider>,
    )

    const fila = (await screen.findByText(/Quitó a Nuria Beltrán/)).closest('li') as HTMLElement
    fireEvent.click(within(fila).getByText('Ver detalle'))

    expect(await within(fila).findByText('LLI-2024-0001')).toBeTruthy()
    expect(within(fila).queryByText('ins-2024-0001')).toBeNull()
    // El identificador de la persona también sale de la inscripción pasada.
    expect(within(fila).getAllByText('Nuria Beltrán').length).toBeGreaterThan(1)
  })
})
