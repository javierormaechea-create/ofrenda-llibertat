import { createContext, useContext } from 'react'
import type { Backend } from '../lib/backend'
import type { AuthUser } from '../lib/types'

export type AuthState = {
  backend: Backend
  user: AuthUser | null
  loading: boolean
}

export const AuthContext = createContext<AuthState | null>(null)

export function useAuth(): AuthState {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth fuera del proveedor')
  return value
}
