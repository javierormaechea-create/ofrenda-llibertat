export type VenueInfo = {
  id: string
  name: string
  slug: string
  sortOrder: number
}

export type Edition = {
  id: string
  year: number
  title: string
  status: 'draft' | 'open' | 'closed'
  maxPerUser: number
  sameZoneRule: boolean
  /** Hasta cuándo se puede cambiar de plaza o anular desde «Mi inscripción». */
  changeDeadline?: string | null
}

export type PlanSeat = {
  seatId: string
  position: number
  rowId: string
  rowLabel: string
  zoneId: string
  zoneName: string
  zoneSlug: string
  colorBg: string
  colorFg: string
  blocked: boolean
  blockReason: string | null
  participantId: string | null
  name: string | null
  holdUserId: string | null
  holdExpires: string | null
  /** Fila apartada para una familia de honor; null = plaza normal. */
  reservedFor: string | null
  /** Solo cuando la plaza está ocupada: false = no fallero/a (lleva asterisco). */
  isFallero?: boolean | null
  /** Fila reservada a la comisión y aún no abierta: se ve en gris y el fallero no la elige. */
  adminOnly?: boolean
  /** Plaza de las filas de la comisión que la comisión abrió para todos. */
  adminReleased?: boolean
  /** Plaza de las dos últimas filas (abierta o no), para la acción de la comisión. */
  commissionRow?: boolean
}

export type PlanRow = {
  id: string
  label: string
  sortOrder: number
  gapAfter: number
  seats: PlanSeat[]
}

export type PlanZone = {
  id: string
  name: string
  slug: string
  colorBg: string
  colorFg: string
  sortOrder: number
  /** Plazas por fila del bloque (6; Familias 8). */
  seatsPerRow?: number
  /** Últimas filas que solo puede abrir la comisión (Mujeres y Hombres: 2). */
  adminOnlyLastRows?: number
  rows: PlanRow[]
}

export type Plan = {
  edition: Edition
  /** Zonas de la ofrenda activa. */
  zones: PlanZone[]
  isAdmin: boolean
  /** Ofrenda activa y lista de ofrendas de la edición. */
  venue?: VenueInfo
  venues?: VenueInfo[]
}

/** Resumen de plazas de un bloque de una ofrenda, para el panel de la comisión. */
export type VenueSeatSummary = {
  venueName: string
  venueSlug: string
  zoneName: string
  zoneSlug: string
  total: number
  occupied: number
  free: number
}

export type AuthUser = {
  id: string
  email: string
  fullName: string
}

export type Person = {
  seatId: string
  firstName: string
  lastName1: string
  lastName2: string
  isHolder: boolean
  /** false = no fallero/a (lleva asterisco). Por defecto, fallero/a. */
  isFallero?: boolean
}

export type MyInscription = {
  id: string
  code: string
  createdAt: string
  zoneName: string
  venueName?: string
  venueSlug?: string
  changeDeadline?: string | null
  people: { id: string; name: string; seatLabel: string; isFallero?: boolean }[]
}

export type MyChangeRequest = {
  id: string
  message: string
  status: 'open' | 'done' | 'rejected'
  createdAt: string
}

export type AdminPerson = {
  id: string
  seatId: string
  firstName: string
  lastName1: string
  lastName2: string
  name: string
  seatLabel: string
  isFallero?: boolean
}

export type AdminInscription = {
  id: string
  code: string
  createdAt: string
  status: 'confirmed' | 'cancelled'
  reviewFlag: boolean
  /** Apuntada por la comisión sin cuenta ni correo. */
  assisted: boolean
  userEmail: string
  userName: string
  zoneName: string
  venueName?: string
  venueSlug?: string
  people: AdminPerson[]
}

export type AdminUser = {
  id: string
  email: string
  fullName: string
  phone: string | null
  role: 'fallero' | 'admin'
  isActive: boolean
  createdAt: string
  inscriptionCode: string | null
}

export type AdminRequest = {
  id: string
  inscriptionCode: string
  userName: string
  userEmail: string
  message: string
  status: 'open' | 'done' | 'rejected'
  createdAt: string
  resolvedAt: string | null
}

/** Una plaza que se liberó hace poco y sigue libre: el aviso de «Mi inscripción». */
export type ReleasedSeat = {
  seatId: string
  zoneName: string
  rowLabel: string
  position: number
  releasedAt: string
}

export type PurgeReport = { year: number; people: number; requests: number }

/** Una línea de la auditoría, ya con el nombre y el correo de quien actuó. */
export type AuditEntry = {
  id: number
  createdAt: string
  action: string
  entity: string
  entityId: string
  actorName: string | null
  actorEmail: string | null
  before: unknown
  after: unknown
}

export type AuditFiltros = {
  /** Día completo en hora de Valencia, en formato AAAA-MM-DD. */
  desde?: string
  hasta?: string
  /** Nombre, correo, plaza o identificador; sin acentos ni mayúsculas. */
  texto?: string
  /** Solo las líneas de esa acción, tal como la anota la base. */
  accion?: string
  /** Slug de la ofrenda (valencia o burjassot); vacío = todas. */
  ofrenda?: string
  /** Página siguiente: la última línea ya vista, que ya no se repite. */
  antesDe?: { createdAt: string; id: number }
  limite?: number
}

export type SeatState =
  | 'free'
  | 'selected'
  | 'mine'
  | 'held'
  | 'taken'
  | 'blocked'
  | 'reserved'
