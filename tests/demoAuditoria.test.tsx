// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
  vi.useRealTimers()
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
    // Las 23:30 UTC del 2 de diciembre son las 00:30 del día 3 en Valencia.
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-02T23:30:00Z'))
    await inscribirDesdeLaComision()
    vi.useRealTimers()

    expect(await demoBackend.adminListAudit({ desde: '2026-12-03' })).toHaveLength(1)
    expect(await demoBackend.adminListAudit({ hasta: '2026-12-02' })).toHaveLength(0)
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
