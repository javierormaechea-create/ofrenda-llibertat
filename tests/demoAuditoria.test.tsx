// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Auditoria } from '../src/admin/Auditoria'
import { AuthContext } from '../src/auth/AuthContext'
import { demoBackend } from '../src/lib/demoBackend'
import type { Person } from '../src/lib/types'

const ana: Person = {
  seatId: 'plaza-infantil-1-3',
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
})

describe('la auditoría en modo demostración', () => {
  it('busca por zona, fila, plaza, apellido y código de resguardo', async () => {
    await inscribirDesdeLaComision()

    const buscar = async (texto: string) => (await demoBackend.adminListAudit({ texto })).length

    expect(await buscar('infantil')).toBe(1)
    expect(await buscar('fila 1 plaza 3')).toBe(1)
    // Sin acentos, como el servidor: «perez» encuentra «Pérez».
    expect(await buscar('perez')).toBe(1)
    // El resguardo, tal cual se escribe aunque sea en minúsculas.
    expect(await buscar(' lli-2027-0001 ')).toBe(1)
    // Otra zona no tiene nada que ver.
    expect(await buscar('hombres')).toBe(0)
  })

  it('sigue el rastro de una inscripción por su código, también al quitar a alguien', async () => {
    await inscribirDesdeLaComision()
    await demoBackend.adminRemoveParticipant(`p-${ana.seatId}`)

    const porCodigo = await demoBackend.adminListAudit({ texto: 'LLI-2027-0001' })
    expect(porCodigo.map((entrada) => entrada.action)).toEqual([
      'participant.remove',
      'inscription.create_assisted',
    ])
  })

  it('cuenta los días en hora de Valencia, no en UTC', async () => {
    // La demo fecha el rastro con un reloj fijo, sin mirar el día real: el
    // primer movimiento cae a las 00:31 del día 3 en Valencia, aunque en UTC
    // todavía sea día 2.
    await inscribirDesdeLaComision()

    expect(await demoBackend.adminListAudit({ desde: '2026-12-03' })).toHaveLength(1)
    // Lo anterior al día 3 solo es la edición antigua: nada de hoy cae antes.
    expect(
      (await demoBackend.adminListAudit({ hasta: '2026-12-02' })).every((entrada) =>
        entrada.createdAt.startsWith('2024'),
      ),
    ).toBe(true)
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

  it('no deja mirar la auditoría a quien no es de la comisión', async () => {
    await demoBackend.signIn('fallera@falla.test', 'secreta')

    await expect(demoBackend.adminListAudit()).rejects.toMatchObject({ code: 'LL403' })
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

    expect(await screen.findByText(/Apuntó 1 plaza con el código LLI-2027-0001/)).toBeTruthy()
    // Con el rastro de ejemplo, el botón de más páginas sale sin editar nada.
    expect(screen.getByRole('button', { name: 'Ver 200 más' })).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Persona o plaza'), {
      target: { value: 'LLI-2027-0001' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))
    expect(await screen.findByText(/Apuntó 1 plaza con el código LLI-2027-0001/)).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Persona o plaza'), { target: { value: 'hombres' } })
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))
    expect(await screen.findByText(/No hay movimientos con esos filtros/)).toBeTruthy()
  })
})
