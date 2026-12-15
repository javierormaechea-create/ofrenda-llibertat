// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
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
    loadNormas: vi.fn(async () => ({ maxPerUser: 5, sameZoneRule: true })),
  },
}))

vi.mock('../src/auth/AuthContext', () => ({
  useAuth: () => ({ backend, user: null, loading: false }),
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  delete window.turnstile
})

describe('Acceso sin correo de la falla configurado', () => {
  it('no ofrece recuperar la contraseña por correo y dice quién la restablece', () => {
    render(<LoginScreen />)

    expect(screen.queryByRole('button', { name: 'He olvidado mi contraseña' })).toBeNull()
    expect(screen.getByText(/Avísale a la comisión y te la restablece/)).toBeTruthy()
    // Nunca se pide un correo de recuperación que no llegaría.
    expect(backend.sendReset).not.toHaveBeenCalled()
  })

  it('enseña las normas antes de entrar, sin las que atañen a la comisión', async () => {
    render(<LoginScreen />)

    const normas = within(screen.getByRole('region', { name: 'Normas de la Ofrenda' }))
    expect((await normas.findByText(/Hasta/)).textContent).toContain('5 plazas por inscripción')
    expect(normas.getByText(/misma zona/)).toBeTruthy()
    expect(normas.getByText(/retenidas 10 minutos/)).toBeTruthy()
    expect(normas.getByText(/liberar plazas/)).toBeTruthy()
    // Lo que solo le importa a la comisión no se enseña al fallero.
    expect(normas.queryByText(/La comisión apunta/)).toBeNull()
    expect(normas.queryByText(/sin tope/)).toBeNull()
  })

  it('lee de la base el tope y la norma de zona en lugar de llevarlos escritos', async () => {
    backend.loadNormas.mockResolvedValueOnce({ maxPerUser: 6, sameZoneRule: false })
    render(<LoginScreen />)

    const normas = within(screen.getByRole('region', { name: 'Normas de la Ofrenda' }))
    expect((await normas.findByText(/Hasta/)).textContent).toContain('6 plazas por inscripción')
    // Con la norma de una sola zona desactivada, no se anuncia.
    expect(normas.queryByText(/misma zona/)).toBeNull()
  })

  it('si no puede leer la edición, no inventa el tope ni la norma de zona', async () => {
    backend.loadNormas.mockRejectedValueOnce(new Error('sin conexión'))
    render(<LoginScreen />)

    const normas = within(screen.getByRole('region', { name: 'Normas de la Ofrenda' }))
    expect(normas.getByText(/retenidas 10 minutos/)).toBeTruthy()
    await vi.waitFor(() => expect(backend.loadNormas).toHaveBeenCalled())
    expect(normas.queryByText(/plazas por inscripción/)).toBeNull()
    expect(normas.queryByText(/misma zona/)).toBeNull()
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

  it('con Turnstile configurado pide la verificación y manda el testigo', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'clave-publica')
    let resolver: ((token: string) => void) | undefined
    window.turnstile = {
      render: vi.fn((_contenedor, opciones) => {
        resolver = opciones.callback
        return 'widget-1'
      }),
      reset: vi.fn(),
      remove: vi.fn(),
    }
    render(<LoginScreen />)

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'fallera@example.com' },
    })
    fireEvent.change(screen.getByLabelText('Contraseña'), {
      target: { value: 'secreta' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Entrar en mi cuenta' }))

    expect(await screen.findByText('Completa la verificación de seguridad.')).toBeTruthy()
    expect(backend.signIn).not.toHaveBeenCalled()

    act(() => resolver?.('testigo-turnstile'))
    fireEvent.click(screen.getByRole('button', { name: 'Entrar en mi cuenta' }))

    await vi.waitFor(() =>
      expect(backend.signIn).toHaveBeenCalledWith(
        'fallera@example.com',
        'secreta',
        'testigo-turnstile',
      ),
    )
    expect(window.turnstile.reset).toHaveBeenCalled()
  })
})
