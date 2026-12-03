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

const STORAGE = 'ofrenda-demo-v2'

type Occupied = { name: string; email: string; participantId?: string }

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
  /** Filas apartadas para las familias de honor: plaza → para quién. */
  reserved: Record<string, string>
  /** Rastro de lo que se hace en la demo, como el de la base real. */
  audit: AuditEntry[]
  auditSequence: number
}

// Norma de la ofrenda: filas de 5 (750 plazas en total).
const rowsOf = (count: number) => Array.from({ length: count }, () => 5)

const ZONE_DEFS = [
  { slug: 'infantil', name: 'Infantil', bg: '#eaf7ef', fg: '#17603c', rows: rowsOf(30) },
  { slug: 'familias', name: 'Familias', bg: '#eaf1fb', fg: '#1d4f8f', rows: rowsOf(40) },
  { slug: 'mujeres', name: 'Mujeres', bg: '#fdeef3', fg: '#8c2a4f', rows: rowsOf(40) },
  { slug: 'hombres', name: 'Hombres', bg: '#fdf3e6', fg: '#8a5115', rows: rowsOf(40) },
]

const defaultLayout = () =>
  Object.fromEntries(ZONE_DEFS.map((z) => [z.slug, [...z.rows]])) as Record<string, number[]>

const emptyState = (): DemoState => ({
  users: [],
  currentUserId: null,
  layout: defaultLayout(),
  taken: {},
  blocked: {},
  inscriptions: [],
  requests: [],
  disabled: [],
  roles: {},
  sequence: 0,
  editionYear: 2027,
  reserved: {},
  audit: [],
  auditSequence: 0,
})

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

const seatId = (slug: string, row: number, position: number) => `plaza-${slug}-${row}-${position}`
const zoneId = (slug: string) => `zona-${slug}`

function seatLabel(id: string): string {
  const parts = id.split('-')
  return `Fila ${parts[2]} · plaza ${parts[3]}`
}

function buildPlan(state: DemoState): Plan {
  const zones: PlanZone[] = ZONE_DEFS.map((zone, zoneIndex) => {
    const rowCounts = state.layout[zone.slug] ?? zone.rows
    return {
      id: zoneId(zone.slug),
      name: zone.name,
      slug: zone.slug,
      colorBg: zone.bg,
      colorFg: zone.fg,
      sortOrder: zoneIndex + 1,
      rows: rowCounts.map((seatCount, rowIndex) => ({
        id: `fila-${zone.slug}-${rowIndex + 1}`,
        label: `Fila ${rowIndex + 1}`,
        sortOrder: rowIndex + 1,
        gapAfter: 3,
        seats: Array.from({ length: seatCount }, (_, i) => {
          const id = seatId(zone.slug, rowIndex + 1, i + 1)
          const taken = state.taken[id]
          const seat: PlanSeat = {
            seatId: id,
            position: i + 1,
            rowId: `fila-${zone.slug}-${rowIndex + 1}`,
            rowLabel: `Fila ${rowIndex + 1}`,
            zoneId: zoneId(zone.slug),
            zoneName: zone.name,
            zoneSlug: zone.slug,
            colorBg: zone.bg,
            colorFg: zone.fg,
            blocked: Boolean(state.blocked[id]),
            blockReason: state.blocked[id] ?? null,
            participantId: taken ? `p-${id}` : null,
            name: taken?.name ?? null,
            holdUserId: null,
            holdExpires: null,
            reservedFor: state.reserved?.[id] ?? null,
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
      maxPerUser: 5,
      sameZoneRule: true,
    },
    zones,
    isAdmin: esAdmin(state),
  }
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
    createdAt: new Date().toISOString(),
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

/** El día de Valencia de una fecha, como AAAA-MM-DD, igual que los filtros. */
function diaDeValencia(iso: string) {
  const partes = new Intl.DateTimeFormat('es-ES', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(iso))
  const valor = (tipo: string) => partes.find((parte) => parte.type === tipo)?.value ?? ''
  return `${valor('year')}-${valor('month')}-${valor('day')}`
}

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

/** «Infantil Fila 1 plaza 3», la etiqueta que se ve en el plano. */
function etiquetaDePlaza(id: string) {
  const [, slug, fila, plaza] = id.split('-')
  const zona = ZONE_DEFS.find((z) => z.slug === slug)
  return zona && fila && plaza ? `${zona.name} Fila ${fila} plaza ${plaza}` : ''
}

/** Los mismos filtros que `admin_list_audit`: fechas de Valencia y texto sin acentos. */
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

  return entradas
    .filter((entrada) => {
      const dia = diaDeValencia(entrada.createdAt)
      if ((desde && dia < desde) || (hasta && dia > hasta)) return false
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

  async loadPlan() {
    return buildPlan(read())
  },

  async loadNormas() {
    const { edition } = buildPlan(read())
    return { maxPerUser: edition.maxPerUser, sameZoneRule: edition.sameZoneRule }
  },

  async releasedSeats() {
    // En demostración no hay rastro de quién dejó qué, así que la bolsa va vacía.
    return []
  },

  subscribePlan() {
    return () => undefined
  },

  async holdSeats(ids) {
    const state = read()
    const plan = buildPlan(state)
    const seats = plan.zones.flatMap((z) => z.rows.flatMap((r) => r.seats))

    if (ids.length < 1 || ids.length > plan.edition.maxPerUser) {
      throw new BackendError('LL422', describeError({ message: 'too_many' }))
    }
    if (state.inscriptions.some((i) => i.userEmail === currentUser(state)?.email && i.status === 'confirmed')) {
      throw new BackendError('LL409', describeError({ message: 'already_inscribed' }))
    }
    for (const id of ids) {
      const seat = seats.find((s) => s.seatId === id)
      if (!seat) throw new BackendError('LL422', 'Esa plaza no existe.')
      if (seat.participantId) throw new BackendError('LL409', describeError({ message: 'seat_taken' }))
      if (seat.blocked) throw new BackendError('LL422', describeError({ message: 'seat_blocked' }))
      if (seat.reservedFor && !esAdmin(state)) {
        throw new BackendError('LL422', describeError({ message: 'seat_reserved' }))
      }
    }
    const zones = new Set(ids.map((id) => seats.find((s) => s.seatId === id)?.zoneId))
    if (plan.edition.sameZoneRule && zones.size > 1) {
      throw new BackendError('LL422', describeError({ message: 'cross_zone' }))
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
    if (state.inscriptions.some((i) => i.userEmail === me.email && i.status === 'confirmed')) {
      throw new BackendError('LL409', describeError({ message: 'already_inscribed' }))
    }
    const plan = buildPlan(state)
    const seats = plan.zones.flatMap((z) => z.rows.flatMap((r) => r.seats))
    for (const id of ids) {
      if (state.taken[id]) throw new BackendError('LL409', describeError({ message: 'seat_taken' }))
    }
    const zone = seats.find((s) => s.seatId === ids[0])?.zoneName ?? ''

    state.sequence += 1
    const inscription: AdminInscription = {
      id: `ins-${state.sequence}-${key.slice(0, 4)}`,
      code: `LLI-2027-${String(state.sequence).padStart(4, '0')}`,
      createdAt: new Date().toISOString(),
      status: 'confirmed',
      reviewFlag: false,
      assisted: false,
      userEmail: me.email,
      userName: me.fullName,
      zoneName: zone,
      people: people.map((p) => ({
        id: `p-${p.seatId}`,
        seatId: p.seatId,
        firstName: p.firstName,
        lastName1: p.lastName1,
        lastName2: p.lastName2,
        name: [p.firstName, p.lastName1, p.lastName2].filter(Boolean).join(' '),
        seatLabel: seatLabel(p.seatId),
      })),
    }
    state.inscriptions.unshift(inscription)
    for (const person of people) {
      state.taken[person.seatId] = {
        name: [person.firstName, person.lastName1, person.lastName2].filter(Boolean).join(' '),
        email: me.email,
        participantId: `p-${person.seatId}`,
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
    const plan = buildPlan(state)
    const seats = plan.zones.flatMap((z) => z.rows.flatMap((r) => r.seats))
    for (const id of ids) {
      if (state.taken[id]) throw new BackendError('LL409', describeError({ message: 'seat_taken' }))
    }
    const zone = seats.find((s) => s.seatId === ids[0])?.zoneName ?? ''
    const holder = people.find((p) => p.isHolder) ?? people[0]
    const holderName = [holder?.firstName, holder?.lastName1, holder?.lastName2]
      .filter(Boolean)
      .join(' ')

    state.sequence += 1
    const inscription: AdminInscription = {
      id: `ins-${state.sequence}-${key.slice(0, 4)}`,
      code: `LLI-2027-${String(state.sequence).padStart(4, '0')}`,
      createdAt: new Date().toISOString(),
      status: 'confirmed',
      reviewFlag: false,
      assisted: true,
      userEmail: '',
      userName: holderName,
      zoneName: zone,
      people: people.map((p) => ({
        id: `p-${p.seatId}`,
        seatId: p.seatId,
        firstName: p.firstName,
        lastName1: p.lastName1,
        lastName2: p.lastName2,
        name: [p.firstName, p.lastName1, p.lastName2].filter(Boolean).join(' '),
        seatLabel: seatLabel(p.seatId),
      })),
    }
    state.inscriptions.unshift(inscription)
    for (const person of people) {
      state.taken[person.seatId] = {
        name: [person.firstName, person.lastName1, person.lastName2].filter(Boolean).join(' '),
        email: '',
        participantId: `p-${person.seatId}`,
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

  async myInscription(): Promise<MyInscription | null> {
    const state = read()
    const me = currentUser(state)
    if (!me) return null
    const found = state.inscriptions.find(
      (i) => i.userEmail === me.email && i.status === 'confirmed',
    )
    return found
      ? {
          id: found.id,
          code: found.code,
          createdAt: found.createdAt,
          zoneName: found.zoneName,
          people: found.people,
        }
      : null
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

  async requestChange(message) {
    if (!message.trim()) throw new BackendError('LL422', 'Escribe qué necesitas cambiar.')
    const state = read()
    const me = currentUser(state)
    const mine = state.inscriptions.find(
      (i) => i.userEmail === me?.email && i.status === 'confirmed',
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
    if (seats < 3 || seats > 5) {
      throw new BackendError('LL422', describeError({ message: 'jcf_row_size' }))
    }
    const state = read()
    const slug = zone.replace('zona-', '')
    const rows = state.layout[slug] ?? []
    if (seats < 5 && rows.some((count) => count < 5)) {
      throw new BackendError('LL422', describeError({ message: 'short_row_last' }))
    }
    state.layout[slug] = [...rows, seats]
    notify(state)
    void label
  },

  async adminSetRowSeats(row, seats) {
    if (seats < 3 || seats > 5) {
      throw new BackendError('LL422', describeError({ message: 'jcf_row_size' }))
    }
    const state = read()
    const [, slug, rowNumber] = row.split('-')
    const index = Number(rowNumber) - 1
    const rows = state.layout[slug] ?? []
    const current = rows[index]
    if (current === undefined) throw new BackendError('LL422', 'Fila desconocida.')
    if (
      seats < 5 &&
      (index !== rows.length - 1 || rows.some((count, i) => i !== index && count < 5))
    ) {
      throw new BackendError('LL422', describeError({ message: 'short_row_last' }))
    }
    if (seats < current) {
      for (let position = seats + 1; position <= current; position += 1) {
        if (state.taken[seatId(slug, Number(rowNumber), position)]) {
          throw new BackendError('LL422', describeError({ message: 'seats_occupied' }))
        }
      }
    }
    rows[index] = seats
    state.layout[slug] = rows
    notify(state)
  },

  async adminDeleteRow(row) {
    const state = read()
    const [, slug, rowNumber] = row.split('-')
    const index = Number(rowNumber) - 1
    const rows = state.layout[slug] ?? []
    const count = rows[index] ?? 0
    for (let position = 1; position <= count; position += 1) {
      if (state.taken[seatId(slug, Number(rowNumber), position)]) {
        throw new BackendError('LL422', describeError({ message: 'seats_occupied' }))
      }
    }
    rows.splice(index, 1)
    state.layout[slug] = rows
    notify(state)
  },

  async adminReserveRow(rowId, label) {
    const state = read()
    const seats = buildPlan(state)
      .zones.flatMap((zone) => zone.rows.flatMap((row) => row.seats))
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

  async adminCancelInscription(id) {
    const state = read()
    const target = state.inscriptions.find((i) => i.id === id)
    if (!target) throw new BackendError('LL422', 'Inscripción no encontrada.')
    const gente = target.people.map((person) => ({ name: person.name, seat: person.seatId }))
    target.status = 'cancelled'
    for (const [seat, occupant] of Object.entries(state.taken)) {
      if (occupant.email === target.userEmail) delete state.taken[seat]
    }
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

  async adminPrepareNextEdition(year) {
    const state = read()
    if (!Number.isInteger(year) || year <= state.editionYear) {
      throw new BackendError('LL422', 'El año nuevo tiene que ser posterior al actual.')
    }
    // Edición nueva: el mismo plano, todas las plazas libres y sin inscripciones.
    state.editionYear = year
    state.taken = {}
    state.blocked = {}
    state.inscriptions = []
    state.requests = []
    state.sequence = 0
    state.audit = []
    state.auditSequence = 0
    notify(state)
  },

  async adminListInscriptions() {
    return read().inscriptions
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
    if (seat.split('-')[1] !== person.seatId.split('-')[1]) {
      throw new BackendError('LL422', describeError({ message: 'cross_zone' }))
    }
    const antes = person.seatId
    delete state.taken[person.seatId]
    state.taken[seat] = { name: person.name, email: inscription.userEmail, participantId }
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
      const inscription = state.inscriptions.find(
        (i) => i.userEmail === user.email && i.status === 'confirmed',
      )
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
        inscriptionCode: inscription?.code ?? null,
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
    return filtrarAuditoria(state.audit ?? [], state.inscriptions, filtros)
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
          zone: i.zoneName,
          people: i.people.map((p) => ({ name: p.name, seat: p.seatLabel })),
        })),
      change_requests: state.requests
        .filter((r) => r.userEmail === me.email)
        .map((r) => ({ message: r.message, status: r.status, created_at: r.createdAt })),
    }
  },

  async adminPurge() {
    // En demo la edición siempre es la vigente: nada ha caducado todavía.
    return []
  },
}
