import type {
  AdminInscription,
  AdminRequest,
  AdminUser,
  AuditEntry,
  AuditFiltros,
  AuthUser,
  MyChangeRequest,
  MyInscription,
  Person,
  Plan,
  PurgeReport,
  ReleasedSeat,
  VenueSeatSummary,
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
  if (message.includes('cross_venue')) return 'Todas las plazas deben ser de la misma ofrenda.'
  if (message.includes('admin_only_row')) {
    return 'Las dos últimas filas de Mujeres y Hombres solo las abre la comisión.'
  }
  if (message.includes('not_admin_only_seat')) {
    return 'Solo se pueden abrir plazas de las dos últimas filas de Mujeres y Hombres.'
  }
  if (message.includes('duplicate_name')) {
    return 'Ese nombre ya está apuntado en esta ofrenda. Cada persona solo puede tener una plaza.'
  }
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
  if (message.includes('edition_exists')) return 'Ya hay una edición de ese año.'
  if (message.includes('bad_year')) {
    return 'Ese año no es válido: tiene que estar entre 2000 y 2100.'
  }
  if (message.includes('no_edition')) return 'Todavía no hay ninguna edición que copiar.'
  if (message.includes('auth_required')) return 'Tu sesión ha caducado. Vuelve a entrar.'
  if (message.includes('seat_reserved')) {
    return 'Esa plaza está apartada para una familia de honor: no se puede reservar.'
  }
  if (message.includes('row_not_found')) return 'Esa fila ya no existe. Recarga el plano.'
  if (message.includes('seat_occupied')) {
    return 'Esa plaza está ocupada: mueve antes a quien la ocupa.'
  }
  if (message.includes('participant_not_found')) return 'Esa persona ya no está en la inscripción. Recarga la lista.'
  if (message.includes('self_deactivate')) return 'No puedes desactivar tu propia cuenta.'
  if (message.includes('self_delete')) {
    return 'No puedes eliminar tu propia cuenta: pídeselo a otra administradora.'
  }
  if (message.includes('self_service_closed')) {
    return 'El plazo para cambiar plazas o anular la inscripción ya ha terminado. Si necesitas algo excepcional, habla con la comisión.'
  }
  if (message.includes('inscription_not_found')) return 'Esa inscripción ya no está activa.'
  if (message.includes('seat_held')) {
    return 'Esa plaza está retenida por otra persona. Elige otra.'
  }
  if (message.includes('bad_deadline')) return 'La fecha límite no es válida.'
  if (message.includes('edition_not_found')) return 'La edición ya no existe.'
  if (message.includes('request_closed')) return 'Esa solicitud ya estaba resuelta. Recarga la bandeja.'
  if (message.includes('request_not_found')) return 'Esa solicitud ya no existe.'
  if (message.includes('user_not_found')) return 'Esa cuenta ya no existe.'
  if (message.includes('seats_occupied')) {
    return 'No se puede reducir: una de las plazas que se quitarían está ocupada. Reubica antes a esa persona.'
  }
  if (message.includes('jcf_row_size')) {
    return 'Las filas de este bloque tienen 6 plazas (Familias: 8).'
  }
  if (message.includes('short_row_last')) {
    return 'Las filas de 3 o 4 plazas solo pueden ser la última de la zona, y solo una.'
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
  if (message.includes('Password should be')) return 'La contraseña debe tener al menos 6 caracteres.'
  if (message.includes('over_email_send_rate_limit')) {
    return 'Se han enviado demasiados correos en la última hora. Inténtalo más tarde.'
  }
  if (code === '429' || message.toLowerCase().includes('rate limit')) {
    return 'Demasiados intentos seguidos desde esta conexión. Espera unos minutos y vuelve a intentarlo.'
  }
  return message || 'Ha ocurrido un error inesperado. Inténtalo de nuevo.'
}

export type Backend = {
  mode: 'supabase' | 'demo'
  getSession: () => Promise<AuthUser | null>
  onAuthChange: (callback: (user: AuthUser | null) => void) => () => void
  signIn: (email: string, password: string, captchaToken?: string) => Promise<void>
  signUp: (
    email: string,
    password: string,
    fullName: string,
    captchaToken?: string,
  ) => Promise<{ needsConfirmation: boolean }>
  signInWithGoogle: () => Promise<void>
  signOut: () => Promise<void>
  sendReset: (email: string, captchaToken?: string) => Promise<void>
  /** Plano de una ofrenda (por defecto, la primera: Valencia). */
  loadPlan: (venueSlug?: string) => Promise<Plan>
  /** Plazas que se liberaron hace poco y siguen libres. Sin nombres de nadie. */
  releasedSeats: (dias?: number) => Promise<ReleasedSeat[]>
  /** Tope de plazas y norma de zona de la edición abierta, sin necesidad de cuenta. */
  loadNormas: () => Promise<{ maxPerUser: number; sameZoneRule: boolean } | null>
  subscribePlan: (onChange: () => void) => () => void
  holdSeats: (seatIds: string[]) => Promise<{ expiresAt: string }>
  releaseHolds: () => Promise<void>
  confirm: (seatIds: string[], people: Person[], key: string) => Promise<{ code: string }>
  /** Inscripciones activas de la cuenta, una por ofrenda. */
  myInscriptions: () => Promise<MyInscription[]>
  /** Compatibilidad: la primera inscripción activa, o null. */
  myInscription: () => Promise<MyInscription | null>
  /** Copia completa de los datos de la cuenta, para el derecho de acceso. */
  myData: () => Promise<Record<string, unknown>>
  requestChange: (message: string, inscriptionId?: string) => Promise<void>
  /** Solicitudes de cambio de la cuenta, con su estado. */
  myRequests: () => Promise<MyChangeRequest[]>
  /** Libera una plaza de la propia inscripción; nunca la de otra cuenta. */
  removeMyParticipant: (participantId: string) => Promise<void>
  /** Cambia a una persona de la propia inscripción a otra plaza libre. */
  changeMySeat: (participantId: string, seatId: string) => Promise<void>
  /** Anula la propia inscripción y libera todas sus plazas. */
  cancelMyInscription: (inscriptionId: string) => Promise<void>

  adminAddRow: (zoneId: string, label: string, seats: number) => Promise<void>
  adminSetRowSeats: (rowId: string, seats: number) => Promise<void>
  adminDeleteRow: (rowId: string) => Promise<void>
  adminBlockSeat: (seatId: string, blocked: boolean, reason: string) => Promise<void>
  /** Abre o cierra una plaza de las filas de la comisión para que la use un fallero. */
  adminReleaseSeat: (seatId: string, released: boolean) => Promise<void>
  /** Aparta una fila entera para una familia de honor; null la libera. */
  adminReserveRow: (rowId: string, label: string | null) => Promise<void>
  adminCancelInscription: (id: string) => Promise<void>
  adminSetEditionStatus: (status: 'draft' | 'open' | 'closed') => Promise<void>
  /** Fija o quita el plazo para que cada cuenta cambie o anule su inscripción. */
  adminSetChangeDeadline: (deadline: string | null) => Promise<void>
  /** Cierra la edición en curso y crea la del año pedido con el mismo plano. */
  adminPrepareNextEdition: (year: number) => Promise<void>
  adminListInscriptions: () => Promise<AdminInscription[]>
  /** Inscripciones de todas las ediciones, también las pasadas, para traducir el rastro. */
  adminListAuditInscriptions: () => Promise<AdminInscription[]>
  /** Inscripción de la comisión para alguien sin cuenta ni correo. */
  adminCreateAssisted: (seatIds: string[], people: Person[], key: string) => Promise<{ code: string }>
  adminMoveParticipant: (participantId: string, seatId: string) => Promise<void>
  adminUpdateParticipant: (
    participantId: string,
    person: { firstName: string; lastName1: string; lastName2: string },
  ) => Promise<void>
  adminRemoveParticipant: (participantId: string) => Promise<void>
  adminListUsers: () => Promise<AdminUser[]>
  adminSetUserRole: (userId: string, role: 'fallero' | 'admin') => Promise<void>
  adminSetUserActive: (userId: string, active: boolean) => Promise<void>
  /** Borra la cuenta y sus datos; no puede ser la propia ni la última administradora. */
  adminDeleteUser: (userId: string) => Promise<void>
  adminListRequests: () => Promise<AdminRequest[]>
  /** Quién movió, liberó o anuló qué, filtrado por persona, ofrenda y fechas. Solo comisión. */
  adminListAudit: (filtros?: AuditFiltros) => Promise<AuditEntry[]>
  /** Plazas ocupadas y libres por ofrenda y bloque de la edición abierta. Solo comisión. */
  adminSeatSummary: () => Promise<VenueSeatSummary[]>
  adminResolveRequest: (requestId: string, status: 'done' | 'rejected') => Promise<void>
  adminPurge: (apply: boolean) => Promise<PurgeReport[]>
}
