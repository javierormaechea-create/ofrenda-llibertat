/**
 * Modo demostración: mismo contrato que Supabase, datos en localStorage.
 * Sirve para probar la interfaz sin credenciales. En cuanto existan
 * VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY, la app usa la base real.
 */
import type {
  AdminInscription,
  AdminRequest,
  AdminUser,
  AuditEntry,
  AuditFiltros,
  AuthUser,
  MyInscription,
  Plan,
  PlanSeat,
  PlanZone,
} from './types'
import { BackendError, describeError, type Backend } from './backend'
import { diaDeValencia } from './diaValencia'
import { slugDeOfrenda } from './ofrendas'

export const DEMO_STORAGE = 'ofrenda-demo-v2'
const STORAGE = DEMO_STORAGE

/** Una edición ya cerrada: sus datos solo se van con la purga. */
type EdicionPasada = { year: number; inscriptions: AdminInscription[]; requests: AdminRequest[] }

type Occupied = { name: string; email: string; participantId?: string; isFallero?: boolean }

type DemoState = {
  users: Array<AuthUser & { password: string }>
  currentUserId: string | null
  layout: Record<string, number[]>
  taken: Record<string, Occupied>
  blocked: Record<string, string>
  inscriptions: AdminInscription[]
  requests: AdminRequest[]
  disabled: string[]
  roles: Record<string, 'fallero' | 'admin'>
  sequence: number
  editionYear: number
  /** Plazo para cambios y anulación desde «Mi inscripción»; null = sin plazo. */
  changeDeadline: string | null
  /** Filas apartadas para las familias de honor: plaza → para quién. */
  reserved: Record<string, string>
  /** Plazas de las filas de la comisión que la comisión abrió para todos. */
  released: Record<string, boolean>
  /** Rastro de lo que se hace en la demo, como el de la base real. */
  audit: AuditEntry[]
  auditSequence: number
  /** Ediciones ya cerradas: la purga se lleva las que han caducado. */
  pasadas: EdicionPasada[]
}

const VENUES = [
  { slug: 'valencia', name: 'Valencia' },
  { slug: 'burjassot', name: 'Burjassot' },
]

const ZONE_DEFS = [
  { slug: 'carros', name: 'Carros', bg: '#fff7e6', fg: '#8a5115', seats: 6, adminOnly: 0 },
  { slug: 'ninas', name: 'Niñas', bg: '#fdeef3', fg: '#8c2a4f', seats: 6, adminOnly: 0 },
  { slug: 'ninos', name: 'Niños', bg: '#eaf1fb', fg: '#1d4f8f', seats: 6, adminOnly: 0 },
  { slug: 'familias', name: 'Familias', bg: '#eaf7ef', fg: '#17603c', seats: 8, adminOnly: 0 },
  { slug: 'parejas', name: 'Parejas', bg: '#f3eefe', fg: '#5b2a86', seats: 6, adminOnly: 0 },
  { slug: 'mujeres', name: 'Mujeres', bg: '#fdf0e9', fg: '#8c3b1f', seats: 6, adminOnly: 2 },
  { slug: 'hombres', name: 'Hombres', bg: '#eaf6f8', fg: '#155e75', seats: 6, adminOnly: 2 },
]

/** 10 filas por bloque, con las plazas por fila de cada bloque. */
const defaultRows = (zone: (typeof ZONE_DEFS)[number]) =>
  Array.from({ length: 10 }, () => zone.seats)

const layoutKey = (venue: string, slug: string) => `${venue}:${slug}`

const defaultLayout = () =>
  Object.fromEntries(
    VENUES.flatMap((venue) =>
      ZONE_DEFS.map((zone) => [layoutKey(venue.slug, zone.slug), defaultRows(zone)]),
    ),
  ) as Record<string, number[]>

/**
 * Edición anterior caducada: en la demo enseña la purga sin tocar la edición en
 * curso. Sus identificadores no chocan con los de la edición abierta.
 */
const PASADA = { year: 2024, inscription: 'ins-2024-0001', request: 'req-2024-0001' }

const inscripcionesPasadas = (): AdminInscription[] => [
  {
    id: PASADA.inscription,
    code: 'LLI-2024-0001',
    createdAt: '2024-03-02T10:00:00.000Z',
    status: 'confirmed',
    reviewFlag: false,
    assisted: true,
    userEmail: '',
    userName: 'Rosa Beltrán',
    zoneName: 'Mujeres',
    people: [
      {
        id: 'p-2024-1',
        seatId: 'plaza-mujeres-8-1',
        firstName: 'Rosa',
        lastName1: 'Beltrán',
        lastName2: '',
        name: 'Rosa Beltrán',
        seatLabel: 'Fila 8 · plaza 1',
      },
      {
        id: 'p-2024-2',
        seatId: 'plaza-mujeres-8-2',
        firstName: 'Nuria',
        lastName1: 'Beltrán',
        lastName2: '',
        name: 'Nuria Beltrán',
        seatLabel: 'Fila 8 · plaza 2',
      },
    ],
  },
]

const solicitudesPasadas = (): AdminRequest[] => [
  {
    id: PASADA.request,
    inscriptionCode: 'LLI-2024-0001',
    userName: 'Rosa Beltrán',
    userEmail: '',
    message: 'Queríamos cambiar a la fila 9.',
    status: 'done',
    createdAt: '2024-03-10T12:00:00.000Z',
    resolvedAt: '2024-03-11T09:00:00.000Z',
  },
]

/** Quién hizo los movimientos del rastro sembrado. */
const COMISION = { actorName: 'Comisión', actorEmail: 'admin@falla.test' }

/** Movimientos de ejemplo de la edición pasada: llenan más de una página. */
const MOVIMIENTOS_DE_EJEMPLO = 220

const rellenoPasado = (): AuditEntry[] =>
  Array.from({ length: MOVIMIENTOS_DE_EJEMPLO }, (_, i) => {
    const ida = (i % 5) + 1
    const vuelta = (ida % 5) + 1
    const fila = 8 + (i % 3)
    return {
      id: i + 3,
      createdAt: new Date(Date.UTC(2024, 1, 1, 8, 0) + i * 3_600_000).toISOString(),
      action: 'participant.move',
      entity: 'participant',
      entityId: i % 2 === 0 ? 'p-2024-1' : 'p-2024-2',
      actorName: 'Junta Directiva',
      actorEmail: 'junta@falla.test',
      before: {
        name: i % 2 === 0 ? 'Rosa Beltrán' : 'Nuria Beltrán',
        seat: `plaza-mujeres-${fila}-${ida}`,
        inscription: PASADA.inscription,
      },
      after: {
        seat: `plaza-mujeres-${fila}-${vuelta}`,
        inscription: PASADA.inscription,
      },
    }
  })

/** El rastro de esa edición: se va con ella cuando la comisión purga. */
const rastroPasado = (): AuditEntry[] => [
  {
    id: 1,
    createdAt: '2024-03-02T10:00:00.000Z',
    action: 'inscription.create_assisted',
    entity: 'inscription',
    entityId: PASADA.inscription,
    ...COMISION,
    before: null,
    after: { seats: ['plaza-mujeres-8-1', 'plaza-mujeres-8-2'], code: 'LLI-2024-0001' },
  },
  {
    id: 2,
    createdAt: '2024-03-05T18:20:00.000Z',
    action: 'participant.remove',
    entity: 'participant',
    entityId: 'p-2024-2',
    ...COMISION,
    before: { name: 'Nuria Beltrán', seat: 'plaza-mujeres-8-2', inscription: PASADA.inscription },
    after: { left: 1 },
  },
  ...rellenoPasado(),
]

/**
 * Edición en curso sembrada: una inscripción de la comisión con dos personas
 * y sus movimientos, para que el panel no arranque con 0 inscripciones.
 */
const ACTUAL = { inscription: 'ins-2027-0001', code: 'LLI-2027-0001' }

const inscripcionesActuales = (): AdminInscription[] => [
  {
    id: ACTUAL.inscription,
    code: ACTUAL.code,
    createdAt: '2027-03-01T10:00:00.000Z',
    status: 'confirmed',
    reviewFlag: false,
    assisted: true,
    userEmail: '',
    userName: 'Marta Solís',
    zoneName: 'Familias',
    venueName: 'Valencia',
    venueSlug: 'valencia',
    people: [
      {
        id: 'p-2027-1',
        seatId: 'plaza-valencia-familias-2-1',
        firstName: 'Marta',
        lastName1: 'Solís',
        lastName2: '',
        name: 'Marta Solís',
        seatLabel: 'Familias · Fila 2 · plaza 1',
        isFallero: true,
      },
      {
        id: 'p-2027-2',
        seatId: 'plaza-valencia-familias-2-3',
        firstName: 'Pau',
        lastName1: 'Solís',
        lastName2: '',
        name: 'Pau Solís',
        seatLabel: 'Familias · Fila 2 · plaza 3',
        isFallero: true,
      },
    ],
  },
]

/** Las plazas que ocupa la inscripción sembrada en la edición en curso. */
const ocupadasActuales = (): Record<string, Occupied> => ({
  'plaza-valencia-familias-2-1': {
    name: 'Marta Solís',
    email: '',
    participantId: 'p-2027-1',
    isFallero: true,
  },
  'plaza-valencia-familias-2-3': {
    name: 'Pau Solís',
    email: '',
    participantId: 'p-2027-2',
    isFallero: true,
  },
})

/** El rastro de la edición en curso: se queda aunque la comisión purgue la pasada. */
const rastroActual = (): AuditEntry[] => [
  {
    id: 223,
    createdAt: '2027-03-01T10:00:00.000Z',
    action: 'inscription.create_assisted',
    entity: 'inscription',
    entityId: ACTUAL.inscription,
    ...COMISION,
    before: null,
    after: {
      seats: ['plaza-valencia-familias-2-1', 'plaza-valencia-familias-2-3'],
      code: ACTUAL.code,
      holder: 'Marta Solís',
    },
  },
  {
    id: 224,
    createdAt: '2027-03-02T09:15:00.000Z',
    action: 'participant.rename',
    entity: 'participant',
    entityId: 'p-2027-2',
    ...COMISION,
    before: { first: 'Pau', last1: 'Soler', last2: '', inscription: ACTUAL.inscription },
    after: { first: 'Pau', last1: 'Solís', last2: '', inscription: ACTUAL.inscription },
  },
  {
    id: 225,
    createdAt: '2027-03-19T23:30:00.000Z',
    action: 'participant.move',
    entity: 'participant',
    entityId: 'p-2027-2',
    ...COMISION,
    before: { name: 'Pau Solís', seat: 'plaza-valencia-familias-2-2', inscription: ACTUAL.inscription },
    after: { seat: 'plaza-valencia-familias-2-3', inscription: ACTUAL.inscription },
  },
]

const emptyState = (): DemoState => {
  const audit = [...rastroActual(), ...rastroPasado()]
  return {
    users: [],
    currentUserId: null,
    layout: defaultLayout(),
    taken: ocupadasActuales(),
    blocked: {},
    inscriptions: inscripcionesActuales(),
    requests: [],
    disabled: [],
    roles: {},
    // La inscripción sembrada es la 1: las nuevas siguen por la 2.
    sequence: 1,
    editionYear: 2027,
    changeDeadline: null,
    reserved: {},
    released: {},
    pasadas: [
      {
        year: PASADA.year,
        inscriptions: inscripcionesPasadas(),
        requests: solicitudesPasadas(),
      },
    ],
    audit,
    // El último identificador del rastro inicial, para no repetirlo al anotar.
    auditSequence: audit.length,
  }
}

function read(): DemoState {
  try {
    const raw = localStorage.getItem(STORAGE)
    if (!raw) return emptyState()
    const parsed = JSON.parse(raw) as Partial<DemoState>
    return {
      ...emptyState(),
      ...parsed,
      layout: { ...defaultLayout(), ...(parsed.layout ?? {}) },
    }
  } catch {
    return emptyState()
  }
}

function write(state: DemoState) {
  localStorage.setItem(STORAGE, JSON.stringify(state))
}

const listeners = new Set<(user: AuthUser | null) => void>()

function currentUser(state: DemoState): AuthUser | null {
  const user = state.users.find((u) => u.id === state.currentUserId)
  return user ? { id: user.id, email: user.email, fullName: user.fullName } : null
}

const seatId = (venue: string, slug: string, row: number, position: number) =>
  `plaza-${venue}-${slug}-${row}-${position}`
const zoneId = (venue: string, slug: string) => `zona-${venue}-${slug}`
const rowId = (venue: string, slug: string, row: number) => `fila-${venue}-${slug}-${row}`

const zoneDef = (slug: string) => ZONE_DEFS.find((zone) => zone.slug === slug)
const venueDef = (slug: string) => VENUES.find((venue) => venue.slug === slug)

/** Lee una plaza; acepta también los identificadores antiguos (sin ofrenda). */
function parseSeat(id: string) {
  const parts = id.split('-')
  if (parts.length >= 5) {
    return {
      venue: parts[1],
      slug: parts[2],
      row: Number(parts[3]),
      position: Number(parts[4]),
    }
  }
  return { venue: 'valencia', slug: parts[1], row: Number(parts[2]), position: Number(parts[3]) }
}

function parseZone(id: string) {
  const parts = id.split('-')
  if (parts.length >= 4) return { venue: parts[1], slug: parts[2] }
  return { venue: 'valencia', slug: parts[1] }
}

function parseRow(id: string) {
  const parts = id.split('-')
  if (parts.length >= 5) {
    return { venue: parts[1], slug: parts[2], row: Number(parts[3]) }
  }
  return { venue: 'valencia', slug: parts[1], row: Number(parts[2]) }
}

function seatLabel(id: string): string {
  const seat = parseSeat(id)
  const zone = zoneDef(seat.slug)
  return `${zone?.name ?? seat.slug} · Fila ${seat.row} · plaza ${seat.position}`
}

function rowsOfZone(state: DemoState, venue: string, zone: (typeof ZONE_DEFS)[number]) {
  return state.layout[layoutKey(venue, zone.slug)] ?? defaultRows(zone)
}

function isAdminOnlyRow(state: DemoState, venue: string, slug: string, rowNumber: number) {
  const zone = zoneDef(slug)
  if (!zone || zone.adminOnly === 0) return false
  const rows = rowsOfZone(state, venue, zone)
  return rowNumber > rows.length - zone.adminOnly
}

const normName = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()

function buildPlan(state: DemoState, venueSlug?: string): Plan {
  const venue = venueDef(venueSlug ?? '') ?? VENUES[0]
  const isAdmin = esAdmin(state)
  const venues = VENUES.map((item, index) => ({
    id: `venue-${item.slug}`,
    name: item.name,
    slug: item.slug,
    sortOrder: index + 1,
  }))
  const zones: PlanZone[] = ZONE_DEFS.map((zone, zoneIndex) => {
    const rowCounts = rowsOfZone(state, venue.slug, zone)
    return {
      id: zoneId(venue.slug, zone.slug),
      name: zone.name,
      slug: zone.slug,
      colorBg: zone.bg,
      colorFg: zone.fg,
      sortOrder: zoneIndex + 1,
      seatsPerRow: zone.seats,
      adminOnlyLastRows: zone.adminOnly,
      rows: rowCounts.map((seatCount, rowIndex) => ({
        id: rowId(venue.slug, zone.slug, rowIndex + 1),
        label: `Fila ${rowIndex + 1}`,
        sortOrder: rowIndex + 1,
        gapAfter: 3,
        seats: Array.from({ length: seatCount }, (_, i) => {
          const id = seatId(venue.slug, zone.slug, rowIndex + 1, i + 1)
          const taken = state.taken[id]
          const commissionRow = isAdminOnlyRow(state, venue.slug, zone.slug, rowIndex + 1)
          const released = commissionRow && Boolean(state.released?.[id])
          const adminOnly = commissionRow && !released
          const blocked = Boolean(state.blocked[id]) || (!isAdmin && adminOnly)
          const seat: PlanSeat = {
            seatId: id,
            position: i + 1,
            rowId: rowId(venue.slug, zone.slug, rowIndex + 1),
            rowLabel: `Fila ${rowIndex + 1}`,
            zoneId: zoneId(venue.slug, zone.slug),
            zoneName: zone.name,
            zoneSlug: zone.slug,
            colorBg: zone.bg,
            colorFg: zone.fg,
            adminOnly,
            adminReleased: released,
            commissionRow,
            blocked,
            blockReason:
              state.blocked[id] ??
              (!isAdmin && adminOnly ? 'Solo la comisión puede apuntar en estas filas' : null),
            participantId: taken ? `p-${id}` : null,
            name: taken?.name ?? null,
            holdUserId: null,
            holdExpires: null,
            reservedFor: state.reserved?.[id] ?? null,
            isFallero: taken ? taken.isFallero !== false : null,
          }
          return seat
        }),
      })),
    }
  })

  return {
    edition: {
      id: `edicion-${state.editionYear}`,
      year: state.editionYear,
      title: `Ofrenda de Flores ${state.editionYear}`,
      status: 'open',
      maxPerUser: 6,
      sameZoneRule: false,
      changeDeadline: state.changeDeadline ?? null,
    },
    zones,
    isAdmin,
    venue: venues.find((item) => item.slug === venue.slug),
    venues,
  }
}

function selfServiceOpen(state: DemoState) {
  if (!state.changeDeadline) return true
  return Date.now() <= Date.parse(state.changeDeadline)
}

function esAdmin(state: DemoState) {
  const me = currentUser(state)
  if (!me) return false
  return (state.roles[me.email] ?? (me.email === 'admin@falla.test' ? 'admin' : 'fallero')) === 'admin'
}

function notify(state: DemoState) {
  write(state)
  const user = currentUser(state)
  listeners.forEach((listener) => listener(user))
}

/**
 * Reloj fijo de la demo: cada línea del rastro suma un minuto a esta hora.
 * Así los recuentos y las fechas no cambian con el día en que se abre la
 * demo. 2027-03-20T18:00Z son las 19:00 del día 20 en Valencia.
 */
const DEMO_CLOCK = Date.UTC(2027, 2, 20, 18, 0)

/** Anota un movimiento con quien lo hizo, como `log_audit` en la base. */
function logAudit(
  state: DemoState,
  action: string,
  entity: string,
  entityId: string,
  before: unknown,
  after: unknown,
) {
  const me = currentUser(state)
  state.auditSequence += 1
  state.audit.unshift({
    id: state.auditSequence,
    createdAt: new Date(DEMO_CLOCK + state.auditSequence * 60_000).toISOString(),
    action,
    entity,
    entityId,
    actorName: me?.fullName ?? null,
    actorEmail: me?.email ?? null,
    before,
    after,
  })
}

const sinAcentos = (texto: string) =>
  texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

/** Las plazas citadas en el antes o el después, sueltas (`seat`) o en lista (`seats`). */
function asientosEn(valor: unknown): string[] {
  if (Array.isArray(valor)) return valor.flatMap(asientosEn)
  if (!valor || typeof valor !== 'object') return []
  return Object.entries(valor as Record<string, unknown>).flatMap(([clave, contenido]) => {
    if (clave === 'seat') return typeof contenido === 'string' ? [contenido] : []
    if (clave === 'seats') {
      return Array.isArray(contenido)
        ? contenido.filter((id): id is string => typeof id === 'string')
        : []
    }
    return asientosEn(contenido)
  })
}

/** «Carros Fila 1 plaza 3», la etiqueta que se ve en el plano. */
function etiquetaDePlaza(id: string) {
  const parsed = parseSeat(id)
  const zona = zoneDef(parsed.slug)
  return zona && parsed.row && parsed.position
    ? `${zona.name} Fila ${parsed.row} plaza ${parsed.position}`
    : ''
}

/** Ids de inscripción citados en el antes o el después (`inscription`). */
function inscripcionesEn(valor: unknown): string[] {
  if (Array.isArray(valor)) return valor.flatMap(inscripcionesEn)
  if (!valor || typeof valor !== 'object') return []
  return Object.entries(valor as Record<string, unknown>).flatMap(([clave, contenido]) => {
    if (clave === 'inscription' && typeof contenido === 'string') return [contenido]
    return inscripcionesEn(contenido)
  })
}

/** Si un movimiento toca plazas, personas o resguardos de esa ofrenda. */
function entradaEsDeOfrenda(
  entrada: AuditEntry,
  inscripciones: AdminInscription[],
  ofrenda: string,
): boolean {
  const slugs = new Set<string>()
  const anadir = (slug: string) => {
    if (venueDef(slug)) slugs.add(slug)
  }
  for (const id of [...asientosEn(entrada.before), ...asientosEn(entrada.after)]) {
    anadir(parseSeat(id).venue)
  }
  const citadas = [...inscripcionesEn(entrada.before), ...inscripcionesEn(entrada.after)]
  for (const inscripcion of inscripciones) {
    if (
      citadas.includes(inscripcion.id) ||
      entrada.entityId === inscripcion.id ||
      inscripcion.people.some((persona) => persona.id === entrada.entityId)
    ) {
      anadir(slugDeOfrenda(inscripcion))
    }
  }
  if (entrada.entityId.startsWith('plaza-')) anadir(parseSeat(entrada.entityId).venue)
  if (entrada.entityId.startsWith('zona-')) anadir(parseZone(entrada.entityId).venue)
  if (entrada.entityId.startsWith('fila-')) anadir(parseRow(entrada.entityId).venue)
  return slugs.has(ofrenda)
}

/** Los mismos filtros que `admin_list_audit_pagina`: fechas de Valencia y texto sin acentos. */
function filtrarAuditoria(
  entradas: AuditEntry[],
  inscripciones: AdminInscription[],
  filtros: AuditFiltros | undefined,
): AuditEntry[] {
  const desde = filtros?.desde ?? ''
  const hasta = filtros?.hasta ?? ''
  const texto = sinAcentos((filtros?.texto ?? '').trim())
  const codigo = (filtros?.texto ?? '').replace(/\s+/g, '').toUpperCase()
  const buscada = /^LLI-[0-9]{4}-[0-9]{4}$/.test(codigo)
    ? inscripciones.find((inscripcion) => inscripcion.code.toUpperCase() === codigo)
    : undefined
  const limite = Math.min(Math.max(filtros?.limite ?? 200, 1), 500)
  const accion = filtros?.accion
  const ofrenda = filtros?.ofrenda
  const antesDe = filtros?.antesDe

  return entradas
    .filter((entrada) => {
      const dia = diaDeValencia(entrada.createdAt)
      if ((desde && dia < desde) || (hasta && dia > hasta)) return false
      if (accion && entrada.action !== accion) return false
      if (ofrenda && !entradaEsDeOfrenda(entrada, inscripciones, ofrenda)) return false
      // La página siguiente empieza después de la última línea vista, con el
      // mismo orden que la lista: fecha y, si empatan, identificador.
      if (
        antesDe &&
        (entrada.createdAt > antesDe.createdAt ||
          (entrada.createdAt === antesDe.createdAt && entrada.id >= antesDe.id))
      ) {
        return false
      }
      if (!texto) return true
      const plazas = [...new Set([...asientosEn(entrada.before), ...asientosEn(entrada.after)])]
        .map(etiquetaDePlaza)
        .join(' ')
      const pajar = sinAcentos(
        [
          entrada.actorName,
          entrada.actorEmail,
          entrada.entityId,
          plazas,
          JSON.stringify(entrada.before),
          JSON.stringify(entrada.after),
        ].join(' '),
      )
      // Compara texto, no comodines: «%» y «_» se buscan tal cual, como el
      // `like` escapado del SQL.
      if (pajar.includes(texto)) return true
      // El resguardo: todo lo de esa inscripción, aunque la fila solo lleve identificadores.
      if (!buscada) return false
      return (
        entrada.entityId === buscada.id ||
        JSON.stringify(entrada.before).includes(buscada.id) ||
        JSON.stringify(entrada.after).includes(buscada.id)
      )
    })
    .sort((a, b) => (a.createdAt === b.createdAt ? b.id - a.id : a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, limite)
}

export const demoBackend: Backend = {
  mode: 'demo',

  async getSession() {
    return currentUser(read())
  },

  onAuthChange(callback) {
    listeners.add(callback)
    return () => {
      listeners.delete(callback)
    }
  },

  async signIn(email, password) {
    const state = read()
    const normalized = email.trim().toLowerCase()
    if (!normalized || password.length < 6) {
      throw new BackendError(
        'AUTH',
        'Escribe tu email y una contraseña de al menos 6 caracteres.',
      )
    }
    if (state.disabled.includes(normalized)) {
      throw new BackendError('LL403', 'Tu cuenta está desactivada. Habla con la organización.')
    }
    // En demo no hay servidor de cuentas: la primera vez que entra un correo se
    // crea la cuenta, que es justo lo que promete la tarjeta de la entrada.
    let user = state.users.find((u) => u.email.toLowerCase() === normalized)
    if (!user) {
      user = {
        id: `u-${Date.now()}`,
        email: normalized,
        fullName: normalized.split('@')[0],
        password,
      }
      state.users.push(user)
    } else if (user.password !== password) {
      throw new BackendError('AUTH', 'Email o contraseña incorrectos.')
    }
    state.currentUserId = user.id
    notify(state)
  },

  async signUp(email, password, fullName) {
    if (password.length < 6) {
      throw new BackendError('AUTH', 'La contraseña debe tener al menos 6 caracteres.')
    }
    const state = read()
    if (state.users.some((u) => u.email.toLowerCase() === email.toLowerCase())) {
      throw new BackendError('AUTH', 'Ese email ya tiene cuenta. Prueba a entrar.')
    }
    const user: AuthUser = {
      id: `u-${Date.now()}`,
      email,
      fullName: fullName.trim() || email.split('@')[0],
    }
    state.users.push({ ...user, password })
    state.currentUserId = user.id
    notify(state)
    return { needsConfirmation: false }
  },

  async signInWithGoogle() {
    throw new BackendError(
      'DEMO',
      'Google necesita Supabase conectado. En modo demo entra con email y contraseña.',
    )
  },

  async signOut() {
    const state = read()
    state.currentUserId = null
    notify(state)
  },

  async sendReset() {
    throw new BackendError(
      'DEMO',
      'La recuperación por email necesita Supabase y un SMTP configurado.',
    )
  },

  async loadPlan(venueSlug?: string) {
    return buildPlan(read(), venueSlug)
  },

  async loadNormas() {
    const { edition } = buildPlan(read())
    return { maxPerUser: edition.maxPerUser, sameZoneRule: edition.sameZoneRule }
  },

  async releasedSeats(dias = 7) {
    // Como `released_seats` en la base: las plazas que el rastro dice que se
    // liberaron hace poco y siguen libres. El plazo se mide con el reloj fijo
    // de la demo, no con el día de hoy, así que el aviso no cambia de un día
    // para otro. Nunca sale quién la tenía.
    const state = read()
    const desde = DEMO_CLOCK - Math.max(dias, 1) * 24 * 60 * 60 * 1000
    const liberadas = new Map<string, number>()
    for (const entrada of state.audit) {
      const libera =
        entrada.action === 'participant.remove' ||
        entrada.action === 'participant.remove_self' ||
        entrada.action === 'inscription.cancel'
      if (!libera) continue
      const momento = Date.parse(entrada.createdAt)
      if (Number.isNaN(momento) || momento < desde) continue
      for (const plaza of asientosEn(entrada.before)) {
        const antes = liberadas.get(plaza)
        if (antes === undefined || antes < momento) liberadas.set(plaza, momento)
      }
    }

    return VENUES.flatMap((venue) => buildPlan(state, venue.slug).zones)
      .flatMap((zona) => zona.rows.flatMap((fila) => fila.seats))
      .filter(
        (plaza) =>
          liberadas.has(plaza.seatId) &&
          !plaza.participantId &&
          !plaza.blocked &&
          !plaza.reservedFor,
      )
      .map((plaza) => ({
        seatId: plaza.seatId,
        zoneName: plaza.zoneName,
        rowLabel: plaza.rowLabel,
        position: plaza.position,
        releasedAt: new Date(liberadas.get(plaza.seatId) ?? DEMO_CLOCK).toISOString(),
      }))
      .sort((a, b) => (a.releasedAt === b.releasedAt ? 0 : a.releasedAt < b.releasedAt ? 1 : -1))
      .slice(0, 50)
  },

  subscribePlan() {
    return () => undefined
  },

  async holdSeats(ids) {
    const state = read()
    const admin = esAdmin(state)
    if (ids.length < 1) {
      throw new BackendError('LL422', describeError({ message: 'bad_count' }))
    }
    const venue = parseSeat(ids[0]).venue
    if (ids.some((id) => parseSeat(id).venue !== venue)) {
      throw new BackendError('LL422', describeError({ message: 'cross_venue' }))
    }
    const plan = buildPlan(state, venue)
    const seats = plan.zones.flatMap((z) => z.rows.flatMap((r) => r.seats))
    const cap = admin
      ? 750
      : Math.max(
          plan.edition.maxPerUser,
          ...ids.map((id) => zoneDef(parseSeat(id).slug)?.seats ?? 0),
        )
    if (ids.length > cap) {
      throw new BackendError('LL422', describeError({ message: 'bad_count' }))
    }
    if (!admin && state.inscriptions.some((i) => i.userEmail === currentUser(state)?.email && i.status === 'confirmed' && (i.venueSlug ?? 'valencia') === venue)) {
      throw new BackendError('LL409', describeError({ message: 'already_inscribed' }))
    }
    for (const id of ids) {
      const seat = seats.find((s) => s.seatId === id)
      if (!seat) throw new BackendError('LL422', 'Esa plaza no existe.')
      if (seat.participantId) throw new BackendError('LL409', describeError({ message: 'seat_taken' }))
      const parsed = parseSeat(id)
      if (
        !admin &&
        isAdminOnlyRow(state, venue, parsed.slug, parsed.row) &&
        !state.released?.[id]
      ) {
        throw new BackendError('LL422', describeError({ message: 'admin_only_row' }))
      }
      if (seat.blocked) throw new BackendError('LL422', describeError({ message: 'seat_blocked' }))
      if (seat.reservedFor && !admin) {
        throw new BackendError('LL422', describeError({ message: 'seat_reserved' }))
      }
    }
    return { expiresAt: new Date(Date.now() + 10 * 60_000).toISOString() }
  },

  async releaseHolds() {
    return
  },

  async confirm(ids, people, key) {
    const state = read()
    const me = currentUser(state)
    if (!me) throw new BackendError('LL403', 'Necesitas iniciar sesión.')
    const admin = esAdmin(state)
    const venue = parseSeat(ids[0]).venue
    if (ids.some((id) => parseSeat(id).venue !== venue)) {
      throw new BackendError('LL422', describeError({ message: 'cross_venue' }))
    }
    const plan = buildPlan(state, venue)
    const seats = plan.zones.flatMap((z) => z.rows.flatMap((r) => r.seats))
    const cap = admin
      ? 750
      : Math.max(plan.edition.maxPerUser, ...ids.map((id) => zoneDef(parseSeat(id).slug)?.seats ?? 0))
    if (ids.length > cap) {
      throw new BackendError('LL422', describeError({ message: 'too_many' }))
    }
    if (!admin && state.inscriptions.some((i) => i.userEmail === me.email && i.status === 'confirmed' && (i.venueSlug ?? 'valencia') === venue)) {
      throw new BackendError('LL409', describeError({ message: 'already_inscribed' }))
    }
    for (const id of ids) {
      const seat = seats.find((s) => s.seatId === id)
      if (!seat) throw new BackendError('LL422', describeError({ message: 'seat_not_found' }))
      if (state.taken[id]) throw new BackendError('LL409', describeError({ message: 'seat_taken' }))
      const parsed = parseSeat(id)
      if (
        !admin &&
        isAdminOnlyRow(state, venue, parsed.slug, parsed.row) &&
        !state.released?.[id]
      ) {
        throw new BackendError('LL422', describeError({ message: 'admin_only_row' }))
      }
      if (seat.blocked) throw new BackendError('LL422', describeError({ message: 'seat_blocked' }))
      if (seat.reservedFor && !admin) {
        throw new BackendError('LL422', describeError({ message: 'seat_reserved' }))
      }
    }
    const names = people.map((p) => normName(`${p.firstName} ${p.lastName1} ${p.lastName2 ?? ''}`))
    if (new Set(names).size !== names.length) {
      throw new BackendError('LL422', describeError({ message: 'duplicate_name' }))
    }
    const ocupados = Object.entries(state.taken)
      .filter(([id]) => parseSeat(id).venue === venue)
      .map(([, occ]) => normName(occ.name))
    if (names.some((name) => ocupados.includes(name))) {
      throw new BackendError('LL422', describeError({ message: 'duplicate_name' }))
    }
    const zone = seats.find((s) => s.seatId === ids[0])?.zoneName ?? ''
    const venueName = venueDef(venue)?.name ?? 'Valencia'

    state.sequence += 1
    const inscription: AdminInscription = {
      id: `ins-${state.sequence}-${key.slice(0, 4)}`,
      code: `LLI-${state.editionYear}-${String(state.sequence).padStart(4, '0')}`,
      createdAt: new Date().toISOString(),
      status: 'confirmed',
      reviewFlag: false,
      assisted: false,
      userEmail: me.email,
      userName: me.fullName,
      zoneName: zone,
      venueName,
      venueSlug: venue,
      people: people.map((p) => ({
        id: `p-${p.seatId}`,
        seatId: p.seatId,
        firstName: p.firstName,
        lastName1: p.lastName1,
        lastName2: p.lastName2,
        name: [p.firstName, p.lastName1, p.lastName2].filter(Boolean).join(' '),
        seatLabel: seatLabel(p.seatId),
        isFallero: p.isFallero !== false,
      })),
    }
    state.inscriptions.unshift(inscription)
    for (const person of people) {
      state.taken[person.seatId] = {
        name: [person.firstName, person.lastName1, person.lastName2].filter(Boolean).join(' '),
        email: me.email,
        participantId: `p-${person.seatId}`,
        isFallero: person.isFallero !== false,
      }
    }
    // Como `log_audit` en la base: las plazas y el código, nada que el plano ya diga.
    logAudit(state, 'inscription.create', 'inscription', inscription.id, null, {
      seats: people.map((person) => person.seatId),
      code: inscription.code,
    })
    notify(state)
    return { code: inscription.code }
  },

  async adminCreateAssisted(ids, people, key) {
    const state = read()
    if (!currentUser(state)) throw new BackendError('LL403', 'Necesitas iniciar sesión.')
    const venue = parseSeat(ids[0]).venue
    if (ids.some((id) => parseSeat(id).venue !== venue)) {
      throw new BackendError('LL422', describeError({ message: 'cross_venue' }))
    }
    const plan = buildPlan(state, venue)
    const seats = plan.zones.flatMap((z) => z.rows.flatMap((r) => r.seats))
    for (const id of ids) {
      if (state.taken[id]) throw new BackendError('LL409', describeError({ message: 'seat_taken' }))
      const seat = seats.find((s) => s.seatId === id)
      if (!seat) throw new BackendError('LL422', describeError({ message: 'seat_not_found' }))
      if (seat.blocked) throw new BackendError('LL422', describeError({ message: 'seat_blocked' }))
    }
    const names = people.map((p) => normName(`${p.firstName} ${p.lastName1} ${p.lastName2 ?? ''}`))
    if (new Set(names).size !== names.length) {
      throw new BackendError('LL422', describeError({ message: 'duplicate_name' }))
    }
    const ocupados = Object.entries(state.taken)
      .filter(([id]) => parseSeat(id).venue === venue)
      .map(([, occ]) => normName(occ.name))
    if (names.some((name) => ocupados.includes(name))) {
      throw new BackendError('LL422', describeError({ message: 'duplicate_name' }))
    }
    const zone = seats.find((s) => s.seatId === ids[0])?.zoneName ?? ''
    const venueName = venueDef(venue)?.name ?? 'Valencia'
    const holder = people.find((p) => p.isHolder) ?? people[0]
    const holderName = [holder?.firstName, holder?.lastName1, holder?.lastName2]
      .filter(Boolean)
      .join(' ')

    state.sequence += 1
    const inscription: AdminInscription = {
      id: `ins-${state.sequence}-${key.slice(0, 4)}`,
      code: `LLI-${state.editionYear}-${String(state.sequence).padStart(4, '0')}`,
      createdAt: new Date().toISOString(),
      status: 'confirmed',
      reviewFlag: false,
      assisted: true,
      userEmail: '',
      userName: holderName,
      zoneName: zone,
      venueName,
      venueSlug: venue,
      people: people.map((p) => ({
        id: `p-${p.seatId}`,
        seatId: p.seatId,
        firstName: p.firstName,
        lastName1: p.lastName1,
        lastName2: p.lastName2,
        name: [p.firstName, p.lastName1, p.lastName2].filter(Boolean).join(' '),
        seatLabel: seatLabel(p.seatId),
        isFallero: p.isFallero !== false,
      })),
    }
    state.inscriptions.unshift(inscription)
    for (const person of people) {
      state.taken[person.seatId] = {
        name: [person.firstName, person.lastName1, person.lastName2].filter(Boolean).join(' '),
        email: '',
        participantId: `p-${person.seatId}`,
        isFallero: person.isFallero !== false,
      }
    }
    logAudit(state, 'inscription.create_assisted', 'inscription', inscription.id, null, {
      seats: people.map((person) => person.seatId),
      code: inscription.code,
      holder: holderName,
    })
    notify(state)
    return { code: inscription.code }
  },

  async myInscriptions(): Promise<MyInscription[]> {
    const state = read()
    const me = currentUser(state)
    if (!me) return []
    return state.inscriptions
      .filter((i) => i.userEmail === me.email && i.status === 'confirmed')
      .map((found) => ({
        id: found.id,
        code: found.code,
        createdAt: found.createdAt,
        zoneName: found.zoneName,
        venueName: found.venueName,
        venueSlug: found.venueSlug ?? 'valencia',
        changeDeadline: state.changeDeadline ?? null,
        people: found.people.map((p) => ({
          id: p.id,
          name: p.name,
          seatLabel: p.seatLabel,
          isFallero: p.isFallero !== false,
        })),
      }))
  },

  async myInscription(): Promise<MyInscription | null> {
    return (await this.myInscriptions())[0] ?? null
  },

  async myRequests() {
    const state = read()
    const me = currentUser(state)
    if (!me) return []
    return state.requests
      .filter((request) => request.userEmail === me.email)
      .map((request) => ({
        id: request.id,
        message: request.message,
        status: request.status,
        createdAt: request.createdAt,
      }))
  },

  async removeMyParticipant(participantId) {
    const state = read()
    const me = currentUser(state)
    const inscription = state.inscriptions.find(
      (i) =>
        i.userEmail === me?.email &&
        i.status === 'confirmed' &&
        i.people.some((p) => p.id === participantId),
    )
    const person = inscription?.people.find((p) => p.id === participantId)
    if (!inscription || !person) {
      throw new BackendError('LL422', describeError({ message: 'participant_not_found' }))
    }
    if (!selfServiceOpen(state)) {
      throw new BackendError('LL422', describeError({ message: 'self_service_closed' }))
    }
    delete state.taken[person.seatId]
    inscription.people = inscription.people.filter((p) => p.id !== participantId)
    if (inscription.people.length === 0) inscription.status = 'cancelled'
    logAudit(
      state,
      'participant.remove_self',
      'participant',
      participantId,
      { seat: person.seatId, inscription: inscription.id },
      { left: inscription.people.length },
    )
    notify(state)
  },

  async changeMySeat(participantId, seat) {
    const state = read()
    const me = currentUser(state)
    const inscription = state.inscriptions.find(
      (i) =>
        i.userEmail === me?.email &&
        i.status === 'confirmed' &&
        i.people.some((p) => p.id === participantId),
    )
    const person = inscription?.people.find((p) => p.id === participantId)
    if (!inscription || !person) {
      throw new BackendError('LL422', describeError({ message: 'participant_not_found' }))
    }
    if (!selfServiceOpen(state)) {
      throw new BackendError('LL422', describeError({ message: 'self_service_closed' }))
    }
    if (person.seatId === seat) return
    const oldSeat = person.seatId
    const to = parseSeat(seat)
    const from = parseSeat(oldSeat)
    if (from.venue !== to.venue) {
      throw new BackendError('LL422', describeError({ message: 'cross_venue' }))
    }
    const plan = buildPlan(state, to.venue)
    const target = plan.zones
      .flatMap((zone) => zone.rows.flatMap((row) => row.seats))
      .find((candidate) => candidate.seatId === seat)
    if (!target) throw new BackendError('LL422', describeError({ message: 'seat_not_found' }))
    if (state.taken[seat]) {
      throw new BackendError('LL409', describeError({ message: 'seat_taken' }))
    }
    if (target.blocked) {
      throw new BackendError('LL422', describeError({ message: 'seat_blocked' }))
    }
    if (target.reservedFor) {
      throw new BackendError('LL422', describeError({ message: 'seat_reserved' }))
    }
    if (
      !esAdmin(state) &&
      isAdminOnlyRow(state, to.venue, to.slug, to.row) &&
      !state.released?.[seat]
    ) {
      throw new BackendError('LL422', describeError({ message: 'admin_only_row' }))
    }
    delete state.taken[person.seatId]
    state.taken[seat] = {
      name: person.name,
      email: inscription.userEmail,
      participantId,
      isFallero: person.isFallero !== false,
    }
    person.seatId = seat
    person.seatLabel = seatLabel(seat)
    logAudit(
      state,
      'participant.move_self',
      'participant',
      participantId,
      { name: person.name, seat: oldSeat, inscription: inscription.id },
      { seat, inscription: inscription.id },
    )
    notify(state)
  },

  async cancelMyInscription(inscriptionId) {
    const state = read()
    const me = currentUser(state)
    const target = state.inscriptions.find(
      (i) =>
        i.id === inscriptionId &&
        i.userEmail === (me?.email ?? '') &&
        i.status === 'confirmed',
    )
    if (!target) {
      throw new BackendError('LL422', describeError({ message: 'inscription_not_found' }))
    }
    if (!selfServiceOpen(state)) {
      throw new BackendError('LL422', describeError({ message: 'self_service_closed' }))
    }
    const gente = target.people.map((person) => ({ name: person.name, seat: person.seatId }))
    for (const person of target.people) delete state.taken[person.seatId]
    target.status = 'cancelled'
    target.people = []
    logAudit(state, 'inscription.cancel_self', 'inscription', target.id, gente, {
      status: 'cancelled',
    })
    notify(state)
  },

  async requestChange(message, inscriptionId) {
    if (!message.trim()) throw new BackendError('LL422', 'Escribe qué necesitas cambiar.')
    const state = read()
    const me = currentUser(state)
    const mine = state.inscriptions.find(
      (i) =>
        i.userEmail === me?.email &&
        i.status === 'confirmed' &&
        (!inscriptionId || i.id === inscriptionId),
    )
    if (!mine) throw new BackendError('LL422', 'No tienes inscripción activa.')
    state.requests.unshift({
      id: `req-${Date.now()}`,
      inscriptionCode: mine.code,
      userName: mine.userName,
      userEmail: mine.userEmail,
      message: message.trim(),
      status: 'open',
      createdAt: new Date().toISOString(),
      resolvedAt: null,
    })
    notify(state)
  },

  async adminAddRow(zone, label, seats) {
    const state = read()
    const { venue, slug } = parseZone(zone)
    const def = zoneDef(slug)
    if (!def || seats !== def.seats) {
      throw new BackendError('LL422', describeError({ message: 'jcf_row_size' }))
    }
    const key = layoutKey(venue, slug)
    const rows = state.layout[key] ?? defaultRows(def)
    state.layout[key] = [...rows, seats]
    notify(state)
    void label
  },

  async adminSetRowSeats(row, seats) {
    const state = read()
    const { venue, slug, row: rowNumber } = parseRow(row)
    const def = zoneDef(slug)
    if (!def || seats !== def.seats) {
      throw new BackendError('LL422', describeError({ message: 'jcf_row_size' }))
    }
    const index = rowNumber - 1
    const key = layoutKey(venue, slug)
    const rows = state.layout[key] ?? (def ? defaultRows(def) : [])
    const current = rows[index]
    if (current === undefined) throw new BackendError('LL422', 'Fila desconocida.')
    if (seats < current) {
      for (let position = seats + 1; position <= current; position += 1) {
        if (state.taken[seatId(venue, slug, rowNumber, position)]) {
          throw new BackendError('LL422', describeError({ message: 'seats_occupied' }))
        }
      }
    }
    rows[index] = seats
    state.layout[key] = rows
    notify(state)
  },

  async adminDeleteRow(row) {
    const state = read()
    const { venue, slug, row: rowNumber } = parseRow(row)
    const def = zoneDef(slug)
    const index = rowNumber - 1
    const key = layoutKey(venue, slug)
    const rows = state.layout[key] ?? (def ? defaultRows(def) : [])
    const count = rows[index] ?? 0
    for (let position = 1; position <= count; position += 1) {
      if (state.taken[seatId(venue, slug, rowNumber, position)]) {
        throw new BackendError('LL422', describeError({ message: 'seats_occupied' }))
      }
    }
    rows.splice(index, 1)
    state.layout[key] = rows
    notify(state)
  },

  async adminReserveRow(rowId, label) {
    const state = read()
    const seats = VENUES.flatMap((venue) => buildPlan(state, venue.slug).zones)
      .flatMap((zone) => zone.rows.flatMap((row) => row.seats))
      .filter((seat) => seat.rowId === rowId)
    if (seats.length === 0) {
      throw new BackendError('LL422', describeError({ message: 'row_not_found' }))
    }
    if (seats.some((seat) => seat.participantId)) {
      throw new BackendError('LL422', describeError({ message: 'seat_occupied' }))
    }
    const clean = label?.trim() ? label.trim() : null
    state.reserved = { ...(state.reserved ?? {}) }
    for (const seat of seats) {
      if (clean) state.reserved[seat.seatId] = clean
      else delete state.reserved[seat.seatId]
    }
    notify(state)
  },

  async adminBlockSeat(seat, blocked, reason) {
    const state = read()
    if (blocked && state.taken[seat]) {
      throw new BackendError('LL422', 'Esa plaza está ocupada: no se puede bloquear.')
    }
    if (blocked) state.blocked[seat] = reason || 'Bloqueada por la organización'
    else delete state.blocked[seat]
    notify(state)
  },

  async adminReleaseSeat(seat, released) {
    const state = read()
    if (!esAdmin(state)) throw new BackendError('LL403', 'forbidden')
    const parsed = parseSeat(seat)
    if (!isAdminOnlyRow(state, parsed.venue, parsed.slug, parsed.row)) {
      throw new BackendError('LL422', describeError({ message: 'not_admin_only_seat' }))
    }
    const antes = Boolean(state.released?.[seat])
    state.released = { ...(state.released ?? {}) }
    if (released) state.released[seat] = true
    else delete state.released[seat]
    logAudit(state, 'seat.admin_release', 'seat', seat, { admin_released: antes }, { admin_released: released })
    notify(state)
  },

  async adminCancelInscription(id) {
    const state = read()
    const target = state.inscriptions.find((i) => i.id === id)
    if (!target) throw new BackendError('LL422', 'Inscripción no encontrada.')
    const gente = target.people.map((person) => ({ name: person.name, seat: person.seatId }))
    target.status = 'cancelled'
    // Solo las plazas de esta inscripción: las que no tienen correo comparten
    // `email: ''`, así que comparar por correo liberaba las de todas.
    for (const person of target.people) delete state.taken[person.seatId]
    // Como la base, que borra sus filas de `participant`: la inscripción se queda
    // anulada y sin gente. Quién estaba se guarda en el rastro de abajo.
    target.people = []
    logAudit(state, 'inscription.cancel', 'inscription', target.id, gente, {
      status: 'cancelled',
    })
    notify(state)
  },

  async adminSetEditionStatus(status) {
    if (status !== 'open') {
      throw new BackendError('DEMO', 'En modo demo la edición se mantiene abierta.')
    }
  },

  async adminSetChangeDeadline(deadline) {
    const state = read()
    if (!esAdmin(state)) throw new BackendError('LL403', 'forbidden')
    if (deadline !== null && Number.isNaN(Date.parse(deadline))) {
      throw new BackendError('LL422', describeError({ message: 'bad_deadline' }))
    }
    const antes = state.changeDeadline ?? null
    state.changeDeadline = deadline
    logAudit(state, 'edition.change_deadline', 'edition', `edicion-${state.editionYear}`, {
      deadline: antes,
    }, {
      deadline,
    })
    notify(state)
  },

  async adminPrepareNextEdition(year) {
    const state = read()
    if (!Number.isInteger(year) || year <= state.editionYear) {
      throw new BackendError('LL422', 'El año nuevo tiene que ser posterior al actual.')
    }
    const anterior = state.editionYear
    // La edición que se deja atrás se guarda entera, como en la base: sus
    // inscripciones y solicitudes solo se van con la purga.
    state.pasadas.push({ year: anterior, inscriptions: state.inscriptions, requests: state.requests })
    // Edición nueva: el mismo plano y todas las plazas libres.
    state.editionYear = year
    state.changeDeadline = null
    state.layout = defaultLayout()
    state.taken = {}
    state.blocked = {}
    state.released = {}
    state.inscriptions = []
    state.requests = []
    state.sequence = 0
    // El rastro no se toca: en la base dura hasta que la comisión purga.
    logAudit(state, 'edition.prepare', 'edition', `edicion-${year}`, null, {
      year,
      copiada_de: anterior,
    })
    notify(state)
  },

  async adminListInscriptions() {
    return read().inscriptions
  },

  async adminListAuditInscriptions() {
    const state = read()
    if (!esAdmin(state)) throw new BackendError('LL403', 'forbidden')
    return [
      ...state.inscriptions,
      ...state.pasadas.flatMap((edicion) => edicion.inscriptions),
    ]
  },

  async adminMoveParticipant(participantId, seat) {
    const state = read()
    const inscription = state.inscriptions.find((i) =>
      i.people.some((p) => p.id === participantId),
    )
    const person = inscription?.people.find((p) => p.id === participantId)
    if (!inscription || !person) {
      throw new BackendError('LL422', describeError({ message: 'participant_not_found' }))
    }
    if (state.taken[seat]) {
      throw new BackendError('LL409', describeError({ message: 'seat_taken' }))
    }
    if (state.blocked[seat]) {
      throw new BackendError('LL422', describeError({ message: 'seat_blocked' }))
    }
    if (parseSeat(seat).venue !== parseSeat(person.seatId).venue) {
      throw new BackendError('LL422', describeError({ message: 'cross_venue' }))
    }
    const antes = person.seatId
    delete state.taken[person.seatId]
    state.taken[seat] = {
      name: person.name,
      email: inscription.userEmail,
      participantId,
      isFallero: person.isFallero !== false,
    }
    person.seatId = seat
    person.seatLabel = seatLabel(seat)
    logAudit(
      state,
      'participant.move',
      'participant',
      participantId,
      { name: person.name, seat: antes, inscription: inscription.id },
      { seat, inscription: inscription.id },
    )
    notify(state)
  },

  async adminRemoveParticipant(participantId) {
    const state = read()
    const inscription = state.inscriptions.find((i) =>
      i.people.some((p) => p.id === participantId),
    )
    const person = inscription?.people.find((p) => p.id === participantId)
    if (!inscription || !person) {
      throw new BackendError('LL422', describeError({ message: 'participant_not_found' }))
    }
    delete state.taken[person.seatId]
    inscription.people = inscription.people.filter((p) => p.id !== participantId)
    if (inscription.people.length === 0) inscription.status = 'cancelled'
    logAudit(
      state,
      'participant.remove',
      'participant',
      participantId,
      { name: person.name, seat: person.seatId, inscription: inscription.id },
      { left: inscription.people.length },
    )
    notify(state)
  },

  async adminUpdateParticipant(participantId, values) {
    const state = read()
    const inscription = state.inscriptions.find((i) =>
      i.people.some((p) => p.id === participantId),
    )
    const person = inscription?.people.find((p) => p.id === participantId)
    if (!inscription || !person) {
      throw new BackendError('LL422', describeError({ message: 'participant_not_found' }))
    }
    const firstName = values.firstName.trim()
    const lastName1 = values.lastName1.trim()
    const lastName2 = values.lastName2.trim()
    if (!firstName || !lastName1) {
      throw new BackendError('LL422', describeError({ message: 'bad_name' }))
    }
    const venue = parseSeat(person.seatId).venue
    const norm = normName(`${firstName} ${lastName1} ${lastName2}`)
    const repetido = Object.entries(state.taken).some(
      ([id, occ]) =>
        id !== person.seatId && parseSeat(id).venue === venue && normName(occ.name) === norm,
    )
    if (repetido) {
      throw new BackendError('LL422', describeError({ message: 'duplicate_name' }))
    }
    const antes = {
      first: person.firstName,
      last1: person.lastName1,
      last2: person.lastName2,
      inscription: inscription.id,
    }
    person.firstName = firstName
    person.lastName1 = lastName1
    person.lastName2 = lastName2
    person.name = [firstName, lastName1, lastName2].filter(Boolean).join(' ')
    const occupant = state.taken[person.seatId]
    if (occupant) occupant.name = person.name
    logAudit(state, 'participant.rename', 'participant', participantId, antes, {
      first: firstName,
      last1: lastName1,
      last2: lastName2,
      inscription: inscription.id,
    })
    notify(state)
  },

  async adminListUsers(): Promise<AdminUser[]> {
    const state = read()
    return state.users.map((user) => {
      const role =
        state.roles[user.email] ?? (user.email === 'admin@falla.test' ? 'admin' : 'fallero')
      return {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        phone: null,
        role,
        isActive: !state.disabled.includes(user.email),
        createdAt: new Date().toISOString(),
        inscriptionCode:
          state.inscriptions
            .filter((i) => i.userEmail === user.email && i.status === 'confirmed')
            .map((i) => i.code)
            .join(' · ') || null,
      }
    })
  },

  async adminSetUserRole(userId, role) {
    const state = read()
    const user = state.users.find((u) => u.id === userId)
    if (!user) throw new BackendError('LL422', describeError({ message: 'user_not_found' }))
    state.roles[user.email] = role
    notify(state)
  },

  async adminSetUserActive(userId, active) {
    const state = read()
    const me = currentUser(state)
    const user = state.users.find((u) => u.id === userId)
    if (!user) throw new BackendError('LL422', describeError({ message: 'user_not_found' }))
    if (!active && user.id === me?.id) {
      throw new BackendError('LL422', describeError({ message: 'self_deactivate' }))
    }
    const disabled = new Set(state.disabled)
    if (active) disabled.delete(user.email)
    else disabled.add(user.email)
    state.disabled = [...disabled]
    notify(state)
  },

  async adminDeleteUser(userId) {
    const state = read()
    const me = currentUser(state)
    const user = state.users.find((u) => u.id === userId)
    if (!user) throw new BackendError('LL422', describeError({ message: 'user_not_found' }))
    if (user.id === me?.id) {
      throw new BackendError('LL422', describeError({ message: 'self_delete' }))
    }
    const roleOf = (email: string) =>
      state.roles[email] ?? (email === 'admin@falla.test' ? 'admin' : 'fallero')
    const admins = state.users.filter(
      (u) => roleOf(u.email) === 'admin' && !state.disabled.includes(u.email),
    )
    if (roleOf(user.email) === 'admin' && admins.length <= 1) {
      throw new BackendError('LL422', describeError({ message: 'last_admin' }))
    }

    // Su inscripción se va y sus plazas quedan libres.
    for (const inscription of state.inscriptions.filter((i) => i.userEmail === user.email)) {
      for (const person of inscription.people) delete state.taken[person.seatId]
    }
    state.inscriptions = state.inscriptions.filter((i) => i.userEmail !== user.email)
    state.requests = state.requests.filter((r) => r.userEmail !== user.email)
    state.users = state.users.filter((u) => u.id !== userId)
    delete state.roles[user.email]
    state.disabled = state.disabled.filter((email) => email !== user.email)
    notify(state)
  },

  async adminListRequests() {
    return read().requests
  },

  async adminListAudit(filtros) {
    // En demo el rastro vive en localStorage, pero la búsqueda se comporta igual:
    // fechas de Valencia, texto sin acentos y también el código de resguardo.
    const state = read()
    if (!esAdmin(state)) throw new BackendError('LL403', 'forbidden')
    const todas = [
      ...state.inscriptions,
      ...state.pasadas.flatMap((edicion) => edicion.inscriptions),
    ]
    return filtrarAuditoria(state.audit ?? [], todas, filtros)
  },

  async adminSeatSummary() {
    const state = read()
    if (!esAdmin(state)) throw new BackendError('LL403', 'forbidden')
    return VENUES.flatMap((venue) => {
      const plan = buildPlan(state, venue.slug)
      return plan.zones.map((zone) => {
        const seats = zone.rows.flatMap((row) => row.seats)
        return {
          venueName: venue.name,
          venueSlug: venue.slug,
          zoneName: zone.name,
          zoneSlug: zone.slug,
          total: seats.length,
          occupied: seats.filter((seat) => seat.participantId).length,
          free: seats.filter(
            (seat) =>
              !seat.participantId && !seat.blocked && !seat.holdUserId && !seat.reservedFor,
          ).length,
        }
      })
    })
  },

  async adminResolveRequest(requestId, status) {
    const state = read()
    const request = state.requests.find((r) => r.id === requestId)
    if (!request) throw new BackendError('LL422', describeError({ message: 'request_not_found' }))
    if (request.status !== 'open') {
      throw new BackendError('LL422', describeError({ message: 'request_closed' }))
    }
    request.status = status
    request.resolvedAt = new Date().toISOString()
    notify(state)
  },

  async myData() {
    const state = read()
    const me = currentUser(state)
    if (!me) throw new BackendError('LL403', 'Necesitas iniciar sesión.')
    return {
      exported_at: new Date().toISOString(),
      account: { email: me.email, full_name: me.fullName },
      inscriptions: state.inscriptions
        .filter((i) => i.userEmail === me.email)
        .map((i) => ({
          code: i.code,
          status: i.status,
          created_at: i.createdAt,
          venue: i.venueName ?? 'Valencia',
          zone: i.zoneName,
          people: i.people.map((p) => ({ name: p.name, seat: p.seatLabel, is_fallero: p.isFallero !== false })),
        })),
      change_requests: state.requests
        .filter((r) => r.userEmail === me.email)
        .map((r) => ({ message: r.message, status: r.status, created_at: r.createdAt })),
    }
  },

  async adminPurge(apply) {
    const state = read()
    if (!esAdmin(state)) throw new BackendError('LL403', 'forbidden')

    // La misma regla que el SQL: caduca el 31 de diciembre del año de la edición
    // más un año. El día de referencia sale del reloj fijo de la demo, así que no
    // cambia con el día en que se abre.
    const referencia = diaDeValencia(new Date(DEMO_CLOCK))
    const caducadas = state.pasadas.filter((edicion) => `${edicion.year + 1}-12-31` < referencia)

    // El informe se calcula antes de borrar: es lo que enseña el panel.
    const informe = caducadas.map((edicion) => ({
      year: edicion.year,
      people: edicion.inscriptions.reduce((total, ins) => total + ins.people.length, 0),
      requests: edicion.requests.length,
    }))
    if (!apply) return informe

    // El rastro de esas ediciones, fuera: la línea que las nombra o que cita a sus
    // personas o solicitudes, en el antes o en el después.
    const ids = caducadas.flatMap((edicion) => [
      ...edicion.inscriptions.map((ins) => ins.id),
      ...edicion.inscriptions.flatMap((ins) => ins.people.map((person) => person.id)),
      ...edicion.requests.map((request) => request.id),
    ])
    state.audit = state.audit.filter((entrada) => {
      const citado = JSON.stringify([entrada.before, entrada.after])
      return !ids.includes(entrada.entityId) && !ids.some((id) => citado.includes(id))
    })
    // La edición sigue ahí, ya sin nada que borrar, como en la base.
    for (const edicion of caducadas) {
      edicion.inscriptions = []
      edicion.requests = []
    }

    // Queda solo la anotación de que se purgó, con la fecha de referencia.
    logAudit(state, 'data.purge', 'edition', 'expired', null, { reference: referencia })
    notify(state)
    return informe
  },
}
