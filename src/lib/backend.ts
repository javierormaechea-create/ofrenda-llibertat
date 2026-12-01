import type {
  AccessRequest,
  AccessRequestResult,
  AdminInscription,
  AdminRequest,
  AdminUser,
  AllowlistEntry,
  AllowlistImport,
  AuthUser,
  MyInscription,
  Person,
  Plan,
  PurgeReport,
} from './types'

export class BackendError extends Error {
  code: string

  constructor(code: string, message: string) {
    super(message)
    this.code = code
    this.name = 'BackendError'
  }
}

/** Traduce los códigos SQLSTATE de las funciones a algo que entienda una persona. */
export function describeError(error: unknown): string {
  if (error instanceof BackendError) return error.message
  const err = error as { code?: string; message?: string }
  const code = err?.code ?? ''
  const message = err?.message ?? ''

  if (message.includes('already_inscribed') || code === 'LL409') {
    if (message.includes('already_inscribed')) {
      return 'Ya tienes una inscripción confirmada en esta edición. Puedes consultarla en "Mi inscripción".'
    }
    return 'Alguien acaba de ocupar una de las plazas. Hemos actualizado el plano: elige otras.'
  }
  if (message.includes('hold_rate_limited') || code === 'LL429') {
    return 'Has cambiado de plazas demasiadas veces en la última hora. Espera unos minutos y vuelve a intentarlo: las plazas que habías retenido se liberan solas.'
  }
  if (message.includes('hold_expired') || code === 'LL410') {
    return 'Tu reserva temporal caducó mientras rellenabas los datos. Vuelve a elegir las plazas; no hemos perdido nada de lo que escribiste.'
  }
  if (message.includes('cross_zone')) return 'Todas las plazas deben ser de la misma zona.'
  if (message.includes('too_many')) {
    return 'No puedes inscribir a más personas de las que permite esta edición.'
  }
  if (message.includes('seat_blocked')) return 'Esa plaza está bloqueada por la organización.'
  if (message.includes('edition_closed')) return 'Las inscripciones de esta edición están cerradas.'
  if (message.includes('seat_not_found')) return 'Esa plaza ya no existe. Actualiza el plano.'
  if (message.includes('bad_name')) return 'El nombre y el primer apellido no pueden quedar vacíos.'
  if (message.includes('bad_count')) return 'Número de plazas no válido para esta edición.'
  if (message.includes('people_mismatch')) {
    return 'Los datos de los integrantes no cuadran con las plazas elegidas. Vuelve a repasarlos.'
  }
  if (message.includes('bad_size')) {
    return 'Una fila no puede tener más de 200 plazas ni menos de una.'
  }
  if (message.includes('zone_not_empty')) {
    return 'No se puede borrar una zona que todavía tiene filas.'
  }
  if (message.includes('missing_name')) return 'El nombre de la cuenta no puede quedar vacío.'
  if (message.includes('missing_message')) return 'Escribe qué necesitas cambiar.'
  if (message.includes('bad_status') || message.includes('bad_role')) {
    return 'Ese valor no es válido. Recarga la página y vuelve a intentarlo.'
  }
  if (message.includes('auth_required')) return 'Tu sesión ha caducado. Vuelve a entrar.'
  if (message.includes('seat_occupied')) {
    return 'Esa plaza está ocupada: mueve antes a quien la ocupa.'
  }
  if (message.includes('participant_not_found')) return 'Esa persona ya no está en la inscripción. Recarga la lista.'
  if (message.includes('self_deactivate')) return 'No puedes desactivar tu propia cuenta.'
  if (message.includes('request_closed')) return 'Esa solicitud ya estaba resuelta. Recarga la bandeja.'
  if (message.includes('request_not_found')) return 'Esa solicitud ya no existe.'
  if (message.includes('user_not_found')) return 'Esa cuenta ya no existe.'
  if (message.includes('seats_occupied')) {
    return 'No se puede reducir: una de las plazas que se quitarían está ocupada. Reubica antes a esa persona.'
  }
  if (message.includes('jcf_row_size')) {
    return 'La ofrenda se desfila en filas de 5. Solo la última fila puede tener 3 o 4 plazas.'
  }
  if (message.includes('short_row_last')) {
    return 'Las filas de 3 o 4 plazas solo pueden ser la última de la zona, y solo una.'
  }
  if (message.includes('bad_email')) {
    return 'Ese correo no parece válido. Revísalo y vuelve a intentarlo.'
  }
  if (message.includes('allowlist_not_found')) {
    return 'Ese correo ya no está en la lista. Recarga la página.'
  }
  if (message.includes('too_many_entries')) {
    return 'Pega como mucho 1.000 correos en cada tanda.'
  }
  if (message.includes('bad_entries')) {
    return 'No hemos podido leer la lista de correos. Revisa el formato.'
  }
  if (message.includes('last_admin')) return 'No puedes dejar la comisión sin ningún administrador activo.'
  if (message.includes('account_disabled')) return 'Tu cuenta está desactivada. Habla con la organización.'
  if (code === 'LL403' || message.includes('forbidden')) return 'No tienes permiso para hacer eso.'
  if (code === '42501' || message.includes('permission denied')) {
    return 'No tienes permiso para ver esos datos.'
  }
  if (message.includes('Invalid login credentials')) return 'Email o contraseña incorrectos.'
  if (message.includes('Email not confirmed')) {
    return 'Todavía no has confirmado tu email. Revisa el correo que te enviamos.'
  }
  if (message.includes('already registered')) return 'Ese email ya tiene cuenta. Prueba a entrar.'
  if (message.includes('email_not_allowed')) {
    return 'Ese correo no está en la lista de falleros de la comisión. Pide a la organización que te dé de alta.'
  }
  // Lo que devuelve Supabase Auth cuando el trigger rechaza la fila de auth.users.
  if (message.includes('Database error saving new user')) {
    return 'Ese correo no está en la lista de falleros de la comisión. Pide a la organización que te dé de alta.'
  }
  if (message.includes('Password should be')) return 'La contraseña debe tener al menos 6 caracteres.'
  if (message.includes('over_email_send_rate_limit') || message.includes('rate limit')) {
    return 'Se han enviado demasiados correos en la última hora. Inténtalo más tarde.'
  }
  return message || 'Ha ocurrido un error inesperado. Inténtalo de nuevo.'
}

export type Backend = {
  mode: 'supabase' | 'demo'
  getSession: () => Promise<AuthUser | null>
  onAuthChange: (callback: (user: AuthUser | null) => void) => () => void
  signIn: (email: string, password: string) => Promise<void>
  signUp: (
    email: string,
    password: string,
    fullName: string,
  ) => Promise<{ needsConfirmation: boolean }>
  signInWithGoogle: () => Promise<void>
  signOut: () => Promise<void>
  sendReset: (email: string) => Promise<void>
  /** Pide el alta a la comisión cuando el correo no está autorizado. */
  requestAccess: (
    email: string,
    fullName: string,
    message: string,
  ) => Promise<AccessRequestResult>

  loadPlan: () => Promise<Plan>
  subscribePlan: (onChange: () => void) => () => void
  holdSeats: (seatIds: string[]) => Promise<{ expiresAt: string }>
  releaseHolds: () => Promise<void>
  confirm: (seatIds: string[], people: Person[], key: string) => Promise<{ code: string }>
  myInscription: () => Promise<MyInscription | null>
  /** Copia completa de los datos de la cuenta, para el derecho de acceso. */
  myData: () => Promise<Record<string, unknown>>
  requestChange: (message: string) => Promise<void>

  adminAddRow: (zoneId: string, label: string, seats: number) => Promise<void>
  adminSetRowSeats: (rowId: string, seats: number) => Promise<void>
  adminDeleteRow: (rowId: string) => Promise<void>
  adminBlockSeat: (seatId: string, blocked: boolean, reason: string) => Promise<void>
  adminCancelInscription: (id: string) => Promise<void>
  adminSetEditionStatus: (status: 'draft' | 'open' | 'closed') => Promise<void>
  adminListInscriptions: () => Promise<AdminInscription[]>
  adminMoveParticipant: (participantId: string, seatId: string) => Promise<void>
  adminUpdateParticipant: (
    participantId: string,
    person: { firstName: string; lastName1: string; lastName2: string },
  ) => Promise<void>
  adminListUsers: () => Promise<AdminUser[]>
  adminSetUserRole: (userId: string, role: 'fallero' | 'admin') => Promise<void>
  adminSetUserActive: (userId: string, active: boolean) => Promise<void>
  adminListRequests: () => Promise<AdminRequest[]>
  adminResolveRequest: (requestId: string, status: 'done' | 'rejected') => Promise<void>
  adminListAllowlist: () => Promise<AllowlistEntry[]>
  adminSaveAllowlist: (
    entries: { email: string; fullName: string }[],
  ) => Promise<AllowlistImport>
  adminSetAllowlistActive: (email: string, active: boolean) => Promise<void>
  adminDeleteAllowlist: (email: string) => Promise<void>
  adminListAccessRequests: () => Promise<AccessRequest[]>
  adminResolveAccessRequest: (id: string, status: 'done' | 'rejected') => Promise<void>
  adminPurge: (apply: boolean) => Promise<PurgeReport[]>
}
