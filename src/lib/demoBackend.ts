/**
 * Modo demostración: mismo contrato que Supabase, datos en localStorage.
 * Sirve para probar la interfaz sin credenciales. En cuanto existan
 * VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY, la app usa la base real.
 */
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
  allowlist: AllowlistEntry[]
  accessRequests: AccessRequest[]
  sequence: number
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
  allowlist: [],
  accessRequests: [],
  sequence: 0,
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
  return `Fila ${parts[2]} · ${parts[3]}`
}

function buildPlan(state: DemoState): Plan {
  const me = currentUser(state)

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
          }
          return seat
        }),
      })),
    }
  })

  return {
    edition: {
      id: 'edicion-2027',
      year: 2027,
      title: 'Ofrenda de Flores 2027',
      status: 'open',
      maxPerUser: 5,
      sameZoneRule: true,
    },
    zones,
    isAdmin: me ? (state.roles[me.email] ?? (me.email === 'admin@falla.test' ? 'admin' : 'fallero')) === 'admin' : false,
  }
}

function notify(state: DemoState) {
  write(state)
  const user = currentUser(state)
  listeners.forEach((listener) => listener(user))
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

  async requestAccess(email, fullName, message): Promise<AccessRequestResult> {
    const state = read()
    const normalized = email.trim().toLowerCase()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized)) {
      throw new BackendError('LL422', describeError({ message: 'bad_email' }))
    }
    const existing = state.allowlist.find((entry) => entry.email === normalized)
    if (existing?.active) return 'already_allowed'
    if (state.accessRequests.some((r) => r.email === normalized && r.status === 'open')) {
      return 'pending'
    }
    state.accessRequests.unshift({
      id: `solicitud-${Date.now()}`,
      email: normalized,
      fullName: fullName.trim() || null,
      message: message.trim() || null,
      status: 'open',
      createdAt: new Date().toISOString(),
      resolvedAt: null,
      hasAccount: state.users.some((u) => u.email.toLowerCase() === normalized),
    })
    notify(state)
    return 'created'
  },

  async loadPlan() {
    return buildPlan(read())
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
    target.status = 'cancelled'
    for (const [seat, occupant] of Object.entries(state.taken)) {
      if (occupant.email === target.userEmail) delete state.taken[seat]
    }
    notify(state)
  },

  async adminSetEditionStatus(status) {
    if (status !== 'open') {
      throw new BackendError('DEMO', 'En modo demo la edición se mantiene abierta.')
    }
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
    delete state.taken[person.seatId]
    state.taken[seat] = { name: person.name, email: inscription.userEmail, participantId }
    person.seatId = seat
    person.seatLabel = seatLabel(seat)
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
    person.firstName = firstName
    person.lastName1 = lastName1
    person.lastName2 = lastName2
    person.name = [firstName, lastName1, lastName2].filter(Boolean).join(' ')
    const occupant = state.taken[person.seatId]
    if (occupant) occupant.name = person.name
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

  async adminListRequests() {
    return read().requests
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

  async adminListAllowlist(): Promise<AllowlistEntry[]> {
    const state = read()
    return state.allowlist.map((entry) => ({
      ...entry,
      hasAccount: state.users.some((u) => u.email.toLowerCase() === entry.email),
    }))
  },

  async adminSaveAllowlist(entries): Promise<AllowlistImport> {
    const state = read()
    const result: AllowlistImport = { added: 0, updated: 0, skipped: 0 }
    for (const entry of entries) {
      const email = entry.email.trim().toLowerCase()
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        result.skipped += 1
        continue
      }
      const index = state.allowlist.findIndex((candidate) => candidate.email === email)
      if (index >= 0) {
        state.allowlist[index] = {
          ...state.allowlist[index],
          fullName: entry.fullName.trim() || state.allowlist[index].fullName,
          active: true,
        }
        result.updated += 1
      } else {
        state.allowlist.push({
          email,
          fullName: entry.fullName.trim() || null,
          active: true,
          createdAt: new Date().toISOString(),
          hasAccount: false,
          lastSignInAt: null,
        })
        result.added += 1
      }
    }
    notify(state)
    return result
  },

  async adminSetAllowlistActive(email, active) {
    const state = read()
    const entry = state.allowlist.find((candidate) => candidate.email === email.toLowerCase())
    if (!entry) throw new BackendError('LL422', describeError({ message: 'allowlist_not_found' }))
    entry.active = active
    notify(state)
  },

  async adminDeleteAllowlist(email) {
    const state = read()
    const before = state.allowlist.length
    state.allowlist = state.allowlist.filter(
      (candidate) => candidate.email !== email.toLowerCase(),
    )
    if (state.allowlist.length === before) {
      throw new BackendError('LL422', describeError({ message: 'allowlist_not_found' }))
    }
    notify(state)
  },

  async adminListAccessRequests() {
    return read().accessRequests
  },

  async adminResolveAccessRequest(id, status) {
    const state = read()
    const request = state.accessRequests.find((candidate) => candidate.id === id)
    if (!request) throw new BackendError('LL422', describeError({ message: 'request_not_found' }))
    if (request.status !== 'open') {
      throw new BackendError('LL422', describeError({ message: 'request_closed' }))
    }
    request.status = status
    request.resolvedAt = new Date().toISOString()
    if (status === 'done') {
      const entry = state.allowlist.find((candidate) => candidate.email === request.email)
      if (entry) entry.active = true
      else
        state.allowlist.push({
          email: request.email,
          fullName: request.fullName,
          active: true,
          createdAt: new Date().toISOString(),
          hasAccount: false,
          lastSignInAt: null,
        })
    }
    notify(state)
  },

  async adminPurge() {
    // En demo la edición siempre es la vigente: nada ha caducado todavía.
    return []
  },
}
