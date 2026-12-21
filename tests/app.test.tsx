// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../src/App'

// Vitest carga el .env del proyecto: sin este doble, la app usaría el Supabase
// real y la prueba dependería de la red y de una sesión de verdad.
vi.mock('../src/lib/supabaseBackend', () => ({
  supabaseConfigured: false,
  supabaseBackend: {},
}))

// La app en modo demo guarda la sesión en localStorage: se siembra una cuenta
// administradora para llegar a la aplicación con sesión abierta.
const STORAGE = 'ofrenda-demo-v2'

beforeEach(() => {
  localStorage.setItem(
    STORAGE,
    JSON.stringify({
      users: [
        {
          id: 'u1',
          email: 'admin@falla.test',
          fullName: 'Comisión',
          password: 'secreta',
        },
      ],
      currentUserId: 'u1',
      roles: { u1: 'admin' },
    }),
  )
})

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('Aplicación con sesión abierta', () => {
  it('abre la política de privacidad desde el pie', async () => {
    render(<App />)

    // La cabecera solo aparece con sesión y el plano cargado.
    expect(await screen.findByRole('button', { name: 'Salir' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'política de privacidad' }))
    expect(screen.getByRole('dialog', { name: 'Política de privacidad' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Entendido' }))
    expect(screen.queryByRole('dialog', { name: 'Política de privacidad' })).toBeNull()
  })

  it('cambia el fondo de la aplicación al cambiar de ofrenda', async () => {
    render(<App />)
    const btnBurjassot = await screen.findByRole('button', { name: 'Burjassot' })

    const shell = document.querySelector('.app-shell')
    expect(shell?.className).toContain('tema-valencia')
    expect(document.documentElement.dataset.ofrenda).toBe('valencia')

    fireEvent.click(btnBurjassot)

    await waitFor(() => expect(shell?.className).toContain('tema-burjassot'))
    expect(document.documentElement.dataset.ofrenda).toBe('burjassot')

    fireEvent.click(screen.getByRole('button', { name: 'Valencia' }))
    await waitFor(() => expect(shell?.className).toContain('tema-valencia'))
  })

  it('enseña «sin personas» en una inscripción anulada, sin dejar el hueco', async () => {
    // Como queda una inscripción anulada: sin gente, que se borra en la base.
    const estado = JSON.parse(localStorage.getItem(STORAGE) ?? '{}')
    estado.inscriptions = [
      {
        id: 'i1',
        code: 'LLI-2027-0009',
        createdAt: '2026-12-03T10:00:00.000Z',
        status: 'cancelled',
        reviewFlag: false,
        assisted: true,
        userEmail: '',
        userName: 'Ana Pérez',
        zoneName: 'Infantil',
        people: [],
      },
    ]
    localStorage.setItem(STORAGE, JSON.stringify(estado))

    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Administración' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Inscripciones' }))

    expect(await screen.findByText('Sin personas')).toBeTruthy()
    expect(screen.getByText('anulada')).toBeTruthy()
  })
})
