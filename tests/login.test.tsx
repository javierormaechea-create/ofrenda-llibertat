// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LoginScreen } from '../src/auth/LoginScreen'

// Vitest carga el .env del proyecto; sin este doble la prueba hablaría con el
// Supabase real. El backend falso solo necesita lo que toca la pantalla.
const { backend } = vi.hoisted(() => ({
  backend: {
    mode: 'supabase' as const,
    signIn: vi.fn(async () => {}),
    signUp: vi.fn(async () => ({ needsConfirmation: false })),
    signInWithGoogle: vi.fn(async () => {}),
    sendReset: vi.fn(async () => {}),
  },
}))

vi.mock('../src/auth/AuthContext', () => ({
  useAuth: () => ({ backend, user: null, loading: false }),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Acceso sin correo de la falla configurado', () => {
  it('no ofrece recuperar la contraseña por correo y dice quién la restablece', () => {
    render(<LoginScreen />)

    expect(screen.queryByRole('button', { name: 'He olvidado mi contraseña' })).toBeNull()
    expect(screen.getByText(/Avísale a la comisión y te la restablece/)).toBeTruthy()
    // Nunca se pide un correo de recuperación que no llegaría.
    expect(backend.sendReset).not.toHaveBeenCalled()
  })

  it('enseña las normas antes de entrar, sin las que atañen a la comisión', () => {
    render(<LoginScreen />)

    const normas = within(screen.getByRole('region', { name: 'Normas de la Ofrenda' }))
    expect(normas.getByText(/Hasta/).textContent).toContain('5 plazas por inscripción')
    expect(normas.getByText(/misma zona/)).toBeTruthy()
    expect(normas.getByText(/retenidas 10 minutos/)).toBeTruthy()
    expect(normas.getByText(/liberar plazas/)).toBeTruthy()
    // Lo que solo le importa a la comisión no se enseña al fallero.
    expect(normas.queryByText(/La comisión apunta/)).toBeNull()
    expect(normas.queryByText(/sin tope/)).toBeNull()
  })

  it('el resto del acceso sigue igual: se entra con email y contraseña', async () => {
    render(<LoginScreen />)

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'fallera@example.com' },
    })
    fireEvent.change(screen.getByLabelText('Contraseña'), {
      target: { value: 'secreta' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Entrar en mi cuenta' }))

    await vi.waitFor(() =>
      expect(backend.signIn).toHaveBeenCalledWith('fallera@example.com', 'secreta'),
    )
  })
})
