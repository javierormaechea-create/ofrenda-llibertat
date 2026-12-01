// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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
})
