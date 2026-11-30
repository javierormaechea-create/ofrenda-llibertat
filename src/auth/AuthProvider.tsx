import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { AuthContext } from './AuthContext'
import { demoBackend } from '../lib/demoBackend'
import { supabaseBackend, supabaseConfigured } from '../lib/supabaseBackend'
import type { AuthUser } from '../lib/types'

export function AuthProvider({ children }: { children: ReactNode }) {
  const backend = useMemo(() => (supabaseConfigured ? supabaseBackend : demoBackend), [])
  const [user, setUser] = useState<AuthUser | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    void backend
      .getSession()
      .then((session) => {
        if (active) setUser(session)
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    const unsubscribe = backend.onAuthChange((next) => {
      if (active) setUser(next)
    })

    return () => {
      active = false
      unsubscribe()
    }
  }, [backend])

  return (
    <AuthContext.Provider value={{ backend, user, loading }}>{children}</AuthContext.Provider>
  )
}
