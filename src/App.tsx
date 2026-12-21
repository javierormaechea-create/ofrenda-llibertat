import { useCallback, useEffect, useState } from 'react'
import { AuthProvider } from './auth/AuthProvider'
import { DemoNotice } from './components/DemoNotice'
import { useAuth } from './auth/AuthContext'
import { LoginScreen } from './auth/LoginScreen'
import { PlanPage } from './plano/PlanPage'
import { MiInscripcion } from './mi/MiInscripcion'
import { AdminPage } from './admin/AdminPage'
import { Manual } from './manual/Manual'
import { Privacidad } from './legal/Privacidad'
import { describeError } from './lib/backend'
import type { Plan } from './lib/types'

type Tab = 'plano' | 'mi' | 'admin'

export function App() {
  return (
    <AuthProvider>
      <DemoNotice />
      <Shell />
    </AuthProvider>
  )
}

function Shell() {
  const { backend, user, loading } = useAuth()
  const [tab, setTab] = useState<Tab>('plano')
  const [plan, setPlan] = useState<Plan | null>(null)
  const [error, setError] = useState('')
  const [manual, setManual] = useState(false)
  const [privacy, setPrivacy] = useState(false)

  const loadPlan = useCallback(
    async (venueSlug?: string) => {
      try {
        const next = await backend.loadPlan(venueSlug)
        setPlan(next)
        setError('')
      } catch (err) {
        setError(describeError(err))
      }
    },
    [backend],
  )

  useEffect(() => {
    if (user) void loadPlan()
  }, [user, loadPlan])

  // Actualización en vivo (Realtime en Supabase; en demo, al confirmar ya se refresca)
  useEffect(() => {
    if (!user) return
    let timer: number | undefined
    const unsubscribe = backend.subscribePlan(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => void loadPlan(plan?.venue?.slug), 800)
    })
    return () => {
      window.clearTimeout(timer)
      unsubscribe()
    }
  }, [user, backend, loadPlan])

  // Si la cuenta deja de ser administradora (o se recarga sin serlo), la pestaña
  // de administración no puede quedarse seleccionada mostrando un hueco vacío.
  useEffect(() => {
    if (plan && tab === 'admin' && !plan.isAdmin) setTab('plano')
  }, [plan, tab])

  if (manual) return <Manual onClose={() => setManual(false)} />

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-stone-500">
        Cargando…
      </div>
    )
  }

  if (!user) return <LoginScreen onOpenManual={() => setManual(true)} />

  async function signOut() {
    await backend.signOut()
    setPlan(null)
    setTab('plano')
  }

  return (
    <div className="app-shell min-h-screen pb-16">
      {plan?.venues && plan.venues.length > 1 && (
        <div className="border-b border-[#8a1c2b]/20 bg-[#8a1c2b]/5 no-print">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-2">
            <span className="text-xs font-semibold tracking-wide text-[#8a1c2b] uppercase">
              Ofrenda:
            </span>
            {plan.venues.map((venue) => {
              const activa = venue.slug === plan.venue?.slug
              return (
                <button
                  key={venue.slug}
                  type="button"
                  onClick={() => {
                    if (!activa) void loadPlan(venue.slug)
                  }}
                  aria-pressed={activa}
                  className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
                    activa
                      ? 'bg-[#8a1c2b] text-white shadow-sm'
                      : 'border border-[#8a1c2b]/30 bg-white text-[#8a1c2b]'
                  }`}
                >
                  {venue.name}
                </button>
              )
            })}
          </div>
        </div>
      )}

      <header className="border-b border-stone-200 bg-white no-print">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#8a1c2b] text-sm font-bold text-white">
              FL
            </span>
            <div>
              <p className="text-sm font-semibold text-stone-900">Ofrenda de Flores</p>
              <p className="text-xs text-stone-500">Falla Llibertat · Valencia</p>
            </div>
          </div>

          <nav className="order-3 flex w-full max-w-full flex-wrap items-center gap-1 rounded-lg bg-stone-100 p-1 text-sm sm:order-none sm:w-auto">
            <TabButton active={tab === 'plano'} onClick={() => setTab('plano')}>
              Plano
            </TabButton>
            <TabButton active={tab === 'mi'} onClick={() => setTab('mi')}>
              Mi inscripción
            </TabButton>
            {plan?.isAdmin && (
              <TabButton active={tab === 'admin'} onClick={() => setTab('admin')}>
                Administración
              </TabButton>
            )}
            <TabButton active={false} onClick={() => setManual(true)}>
              Manual
            </TabButton>
          </nav>

          <div className="flex items-center gap-3 text-xs text-stone-600">
            <span className="hidden sm:inline">{user.fullName || user.email}</span>
            <button
              type="button"
              onClick={() => void signOut()}
              className="rounded-lg border border-stone-300 px-2.5 py-1.5 font-medium text-stone-700"
            >
              Salir
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6">
        {error && (
          <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
        )}

        {!plan && !error && <p className="text-sm text-stone-500">Cargando el plano…</p>}

        {plan && tab === 'plano' && (
          <PlanPage
            key={plan.venue?.slug ?? 'plano'}
            plan={plan}
            onRefresh={() => loadPlan(plan.venue?.slug)}
            onVenueChange={(slug) => void loadPlan(slug)}
          />
        )}
        {plan && tab === 'mi' && <MiInscripcion onVerPlano={() => setTab('plano')} />}
        {plan && tab === 'admin' && plan.isAdmin && (
          <AdminPage
            key={`admin-${plan.venue?.slug ?? 'plano'}`}
            plan={plan}
            onRefresh={() => loadPlan(plan.venue?.slug)}
          />
        )}
      </main>

      <footer className="mx-auto max-w-6xl px-4 pb-8 text-center text-xs text-stone-400 no-print">
        Plazas de la Ofrenda · {plan?.edition.year ?? ''} · Datos tratados según la{' '}
        <button
          type="button"
          onClick={() => setPrivacy(true)}
          className="underline underline-offset-2 hover:text-stone-600"
        >
          política de privacidad
        </button>{' '}
        de la comisión
      </footer>

      {privacy && <Privacidad onClose={() => setPrivacy(false)} />}
    </div>
  )
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-md px-3 py-1.5 font-medium transition ${
        active ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-600'
      }`}
    >
      {children}
    </button>
  )
}
