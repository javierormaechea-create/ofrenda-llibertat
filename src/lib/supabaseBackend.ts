import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type {
  AdminInscription,
  MyInscription,
  Plan,
  PlanSeat,
  PlanZone,
  VenueSeatSummary,
} from './types'
import { BackendError, describeError, type Backend } from './backend'
import { diaDeValencia } from './diaValencia'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabaseConfigured = Boolean(url && anonKey)

const client: SupabaseClient | null = supabaseConfigured
  ? createClient(url as string, anonKey as string, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
  : null

function db(): SupabaseClient {
  if (!client) throw new BackendError('NO_CLIENT', 'Supabase no está configurado.')
  return client
}

function fail(error: unknown): never {
  throw new BackendError(
    (error as { code?: string })?.code ?? 'UNKNOWN',
    describeError(error),
  )
}

type SeatRow = {
  seat_id: string
  position: number
  blocked: boolean
  block_reason: string | null
  row_id: string
  row_label: string
  row_order: number
  gap_after: number | string
  zone_id: string
  zone_name: string
  zone_slug: string
  color_bg: string
  zone_order: number
  participant_id: string | null
  first_name: string | null
  last_name1: string | null
  last_name2: string | null
  hold_user_id: string | null
  hold_expires: string | null
  reserved_for: string | null
  is_fallero: boolean | null
  seats_per_row: number
  admin_only_last_rows: number
  admin_only: boolean
  admin_released: boolean
  venue_id: string
  venue_name: string
  venue_slug: string
  venue_order: number
}

const fullName = (first: string | null, l1: string | null, l2: string | null) =>
  [first, l1, l2].filter(Boolean).join(' ').trim() || null

export const supabaseBackend: Backend = {
  mode: 'supabase',

  async getSession() {
    const { data, error } = await db().auth.getUser()
    if (error) {
      // Token guardado de una cuenta borrada o caducada: se descarta para no
      // repetir 403 en cada carga de la página.
      const status = (error as { status?: number }).status
      if (status === 401 || status === 403) {
        await db().auth.signOut({ scope: 'local' })
      }
      return null
    }
    if (!data.user) return null
    const { data: profile } = await db()
      .from('profile')
      .select('full_name')
      .eq('id', data.user.id)
      .maybeSingle()
    return {
      id: data.user.id,
      email: data.user.email ?? '',
      fullName: (profile as { full_name?: string } | null)?.full_name ?? '',
    }
  },

  onAuthChange(callback) {
    const { data } = db().auth.onAuthStateChange(() => {
      // Supabase desaconseja llamar a la API de auth dentro del callback (puede
      // quedarse esperando a sí misma), así que se difiere al siguiente tick.
      window.setTimeout(() => {
        void this.getSession().then(callback)
      }, 0)
    })
    return () => data.subscription.unsubscribe()
  },

  async signIn(email, password, captchaToken) {
    const { error } = await db().auth.signInWithPassword({
      email,
      password,
      ...(captchaToken ? { options: { captchaToken } } : {}),
    })
    if (error) fail(error)
  },

  async signUp(email, password, name, captchaToken) {
    const normalized = email.trim().toLowerCase()
    const { data, error } = await db().auth.signUp({
      email: normalized,
      password,
      options: {
        data: { full_name: name },
        ...(captchaToken ? { captchaToken } : {}),
      },
    })
    if (error) fail(error)
    return { needsConfirmation: !data.session }
  },

  async signInWithGoogle() {
    const { error } = await db().auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin + window.location.pathname },
    })
    if (error) fail(error)
  },

  async signOut() {
    await db().auth.signOut()
  },

  async sendReset(email, captchaToken) {
    const { error } = await db().auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin + window.location.pathname,
      ...(captchaToken ? { captchaToken } : {}),
    })
    if (error) fail(error)
  },

  async loadPlan(venueSlug?: string): Promise<Plan> {
    const { data: editions, error } = await db()
      .from('edition')
      .select('*')
      .order('year', { ascending: false })
    if (error) fail(error)
    const editions_ = (editions ?? []) as Array<Record<string, unknown>>
    const editionRow =
      editions_.find((e) => e.status === 'open') ?? editions_[0]
    if (!editionRow) throw new BackendError('NO_EDITION', 'Todavía no hay ninguna edición creada.')

    const { data: venueRows, error: venuesError } = await db()
      .from('venue')
      .select('id, name, slug, sort_order')
      .eq('edition_id', editionRow.id as string)
      .order('sort_order')
    if (venuesError) fail(venuesError)
    const venues = ((venueRows ?? []) as Array<{ id: string; name: string; slug: string; sort_order: number }>).map(
      (v) => ({ id: v.id, name: v.name, slug: v.slug, sortOrder: v.sort_order }),
    )
    const venue = venues.find((v) => v.slug === venueSlug) ?? venues[0]
    if (!venue) throw new BackendError('NO_VENUE', 'Todavía no hay ninguna ofrenda creada.')

    const [{ data: me }, { data: seats, error: seatsError }] = await Promise.all([
      db().from('profile').select('role').eq('id', (await db().auth.getUser()).data.user?.id ?? '').maybeSingle(),
      db()
        .from('seat_map')
        .select('*')
        .eq('edition_id', editionRow.id as string)
        .eq('venue_id', venue.id)
        .order('zone_order'),
    ])
    if (seatsError) fail(seatsError)
    const isAdmin = (me as { role?: string } | null)?.role === 'admin'

    const byZone = new Map<string, PlanZone>()
    const byRow = new Map<string, PlanZone['rows'][number]>()

    for (const raw of (seats ?? []) as SeatRow[]) {
      let zone = byZone.get(raw.zone_id)
      if (!zone) {
        zone = {
          id: raw.zone_id,
          name: raw.zone_name,
          slug: raw.zone_slug,
          colorBg: raw.color_bg,
          colorFg: '#1c1917',
          sortOrder: raw.zone_order,
          seatsPerRow: raw.seats_per_row,
          adminOnlyLastRows: raw.admin_only_last_rows,
          rows: [],
        }
        byZone.set(raw.zone_id, zone)
      }
      let row = byRow.get(raw.row_id)
      if (!row) {
        row = {
          id: raw.row_id,
          label: raw.row_label,
          sortOrder: raw.row_order,
          gapAfter: Number(raw.gap_after ?? 3),
          seats: [],
        }
        byRow.set(raw.row_id, row)
        zone.rows.push(row)
      }
      // Si la comisión abre una plaza de sus filas, deja de estar reservada.
      const commissionRow = raw.admin_only
      const adminReleased = commissionRow && raw.admin_released
      const adminOnly = commissionRow && !adminReleased
      const seat: PlanSeat = {
        seatId: raw.seat_id,
        position: raw.position,
        rowId: raw.row_id,
        rowLabel: raw.row_label,
        zoneId: raw.zone_id,
        zoneName: raw.zone_name,
        zoneSlug: raw.zone_slug,
        colorBg: raw.color_bg,
        colorFg: '#1c1917',
        // Las plazas reservadas a la comisión se ven en gris; el fallero no las
        // elige y la comisión sí (por eso para ella no cuentan como bloqueadas).
        adminOnly,
        adminReleased,
        commissionRow,
        blocked: raw.blocked || (!isAdmin && adminOnly),
        blockReason:
          raw.block_reason ??
          (!isAdmin && adminOnly ? 'Solo la comisión puede apuntar en estas filas' : null),
        participantId: raw.participant_id,
        name: fullName(raw.first_name, raw.last_name1, raw.last_name2),
        holdUserId: raw.hold_user_id,
        holdExpires: raw.hold_expires,
        reservedFor: (raw.reserved_for as string | null) ?? null,
        isFallero: raw.participant_id ? raw.is_fallero !== false : null,
      }
      row.seats.push(seat)
    }

    const zones = [...byZone.values()]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((zone) => ({
        ...zone,
        rows: zone.rows
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((row) => ({
            ...row,
            seats: row.seats.sort((a, b) => a.position - b.position),
          })),
      }))

    return {
      edition: {
        id: editionRow.id as string,
        year: editionRow.year as number,
        title: editionRow.title as string,
        status: editionRow.status as Plan['edition']['status'],
        // La comisión apunta sin tope: el límite de la edición es solo para falleros.
        maxPerUser: isAdmin ? 750 : (editionRow.max_per_user as number),
        sameZoneRule: Boolean(editionRow.same_zone_rule),
        changeDeadline: (editionRow.change_deadline as string | null) ?? null,
      },
      zones,
      isAdmin,
      venue,
      venues,
    }
  },

  // Lo llama el acceso sin sesión: la base expone solo estos dos valores.
  async releasedSeats(dias = 7) {
    const { data, error } = await db().rpc('released_seats', { p_dias: dias })
    if (error) fail(error)
    const rows = (data ?? []) as Array<{
      seat_id: string
      zone_name: string
      row_label: string
      position: number
      released_at: string
    }>
    return rows.map((row) => ({
      seatId: row.seat_id,
      zoneName: row.zone_name,
      rowLabel: row.row_label,
      position: row.position,
      releasedAt: row.released_at,
    }))
  },

  async loadNormas() {
    const { data, error } = await db().rpc('normas_publicas')
    if (error) fail(error)
    const row = ((data ?? []) as Array<{ max_per_user: number; same_zone_rule: boolean }>)[0]
    if (!row) return null
    return { maxPerUser: row.max_per_user, sameZoneRule: row.same_zone_rule }
  },

  subscribePlan(onChange) {
    const channel = db()
      .channel('plano')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'participant' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'seat_hold' }, onChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'seat' }, onChange)
      .subscribe()
    return () => {
      void db().removeChannel(channel)
    }
  },

  async holdSeats(seatIds) {
    const plan = await this.loadPlan()
    const { data, error } = await db().rpc('hold_seats', {
      p_seat_ids: seatIds,
      p_edition: plan.edition.id,
    })
    if (error) fail(error)
    const rows = (data ?? []) as Array<{ expires_at: string }>
    if (rows.length === 0) throw new BackendError('LL409', describeError({ code: 'LL409' }))
    return { expiresAt: rows[0].expires_at }
  },

  async releaseHolds() {
    const { error } = await db().rpc('release_my_holds')
    if (error) fail(error)
  },

  async confirm(seatIds, people, key) {
    const plan = await this.loadPlan()
    const { data, error } = await db().rpc('confirm_inscription', {
      p_seat_ids: seatIds,
      p_people: people.map((p) => ({
        seat_id: p.seatId,
        first_name: p.firstName,
        last_name1: p.lastName1,
        last_name2: p.lastName2 || null,
        is_holder: p.isHolder,
        is_fallero: p.isFallero !== false,
      })),
      p_edition: plan.edition.id,
      p_key: key,
    })
    if (error) fail(error)
    const rows = (data ?? []) as Array<{ code: string }>
    return { code: rows[0]?.code ?? '' }
  },

  async myInscriptions(): Promise<MyInscription[]> {
    // Filtrado por `user_id` a propósito: la política de lectura deja ver a un
    // admin TODAS las inscripciones, así que sin este filtro «Mi inscripción»
    // le devolvería la última de cualquier fallero en lugar de la suya.
    const { data: auth } = await db().auth.getUser()
    const userId = auth.user?.id
    if (!userId) return []
    const { data, error } = await db()
      .from('inscription')
      .select(
        'id, code, created_at, venue:venue_id(name, slug), zone:zone_id(name), edition:edition_id(change_deadline), participant(id, first_name, last_name1, last_name2, is_holder, is_fallero, seat:seat_id(position, seat_row:row_id(label, zone:zone_id(name))))',
      )
      .eq('user_id', userId)
      .eq('status', 'confirmed')
      .order('created_at', { ascending: false })
    if (error) fail(error)
    const rows = (data ?? []) as unknown as Array<{
      id: string
      code: string
      created_at: string
      venue: { name: string; slug: string } | null
      zone: { name: string } | null
      edition: { change_deadline: string | null } | null
      participant: Array<{
        id: string
        first_name: string
        last_name1: string
        last_name2: string | null
        is_fallero: boolean
        seat: {
          position: number
          seat_row: { label: string; zone: { name: string } | null } | null
        } | null
      }>
    }>
    return rows.map((row) => ({
      id: row.id,
      code: row.code,
      createdAt: row.created_at,
      zoneName: row.zone?.name ?? '',
      venueName: row.venue?.name ?? '',
      venueSlug: row.venue?.slug ?? '',
      changeDeadline: row.edition?.change_deadline ?? null,
      people: (row.participant ?? []).map((p) => ({
        id: p.id,
        name: [p.first_name, p.last_name1, p.last_name2].filter(Boolean).join(' '),
        seatLabel: `${p.seat?.seat_row?.zone?.name ? `${p.seat.seat_row.zone.name} · ` : ''}${p.seat?.seat_row?.label ?? ''} · plaza ${p.seat?.position ?? ''}`,
        isFallero: p.is_fallero !== false,
      })),
    }))
  },

  async myInscription(): Promise<MyInscription | null> {
    return (await this.myInscriptions())[0] ?? null
  },

  async myRequests() {
    const { data: auth } = await db().auth.getUser()
    const userId = auth.user?.id
    if (!userId) return []
    const { data, error } = await db()
      .from('change_request')
      .select('id, message, status, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
    if (error) fail(error)
    return (data ?? []).map((row) => ({
      id: row.id as string,
      message: row.message as string,
      status: row.status as 'open' | 'done' | 'rejected',
      createdAt: row.created_at as string,
    }))
  },

  async removeMyParticipant(participantId) {
    const { error } = await db().rpc('remove_my_participant', {
      p_participant: participantId,
    })
    if (error) fail(error)
  },

  async changeMySeat(participantId, seatId) {
    const { error } = await db().rpc('change_my_seat', {
      p_participant: participantId,
      p_seat: seatId,
    })
    if (error) fail(error)
  },

  async cancelMyInscription(inscriptionId) {
    const { error } = await db().rpc('cancel_my_inscription', {
      p_inscription: inscriptionId,
    })
    if (error) fail(error)
  },

  async requestChange(message, inscriptionId) {
    const mine = inscriptionId
      ? (await this.myInscriptions()).find((i) => i.id === inscriptionId)
      : (await this.myInscriptions())[0]
    if (!mine) throw new BackendError('NO_INSCRIPTION', 'No tienes inscripción activa.')
    const { error } = await db().rpc('create_change_request', {
      p_inscription: mine.id,
      p_message: message,
    })
    if (error) fail(error)
  },

  async adminAddRow(zoneId, label, seats) {
    const { error } = await db().rpc('admin_add_row', {
      p_zone: zoneId,
      p_label: label,
      p_seats: seats,
      p_gap: 3,
      p_sort: null,
    })
    if (error) fail(error)
  },

  async adminSetRowSeats(rowId, seats) {
    const { error } = await db().rpc('admin_set_row_seats', { p_row: rowId, p_seats: seats })
    if (error) fail(error)
  },

  async adminDeleteRow(rowId) {
    const { error } = await db().rpc('admin_delete_row', { p_row: rowId })
    if (error) fail(error)
  },

  async adminReserveRow(rowId, label) {
    const { error } = await db().rpc('admin_reserve_row', { p_row: rowId, p_label: label })
    if (error) fail(error)
  },

  async adminBlockSeat(seatId, blocked, reason) {
    const { error } = await db().rpc('admin_block_seat', {
      p_seat: seatId,
      p_blocked: blocked,
      p_reason: reason,
    })
    if (error) fail(error)
  },

  async adminReleaseSeat(seatId, released) {
    const { error } = await db().rpc('admin_release_seat', {
      p_seat: seatId,
      p_released: released,
    })
    if (error) fail(error)
  },

  async adminCancelInscription(id) {
    const { error } = await db().rpc('admin_cancel_inscription', { p_inscription: id })
    if (error) fail(error)
  },

  async adminSetEditionStatus(status) {
    const plan = await this.loadPlan()
    const { error } = await db().rpc('admin_set_edition_status', {
      p_edition: plan.edition.id,
      p_status: status,
    })
    if (error) fail(error)
  },

  async adminSetChangeDeadline(deadline) {
    const plan = await this.loadPlan()
    const { error } = await db().rpc('admin_set_change_deadline', {
      p_edition: plan.edition.id,
      p_deadline: deadline,
    })
    if (error) fail(error)
  },

  async adminDeleteUser(userId) {
    const { error } = await db().rpc('admin_delete_user', { p_user: userId })
    if (error) fail(error)
  },

  async adminPrepareNextEdition(year) {
    const { error } = await db().rpc('admin_prepare_next_edition', { p_year: year })
    if (error) fail(error)
  },

  async adminListInscriptions(): Promise<AdminInscription[]> {
    const { data, error } = await db()
      .from('inscription')
      .select(
        'id, code, created_at, status, review_flag, user_id, holder_name, user:user_id(full_name, email), venue:venue_id(name, slug), zone:zone_id(name), participant(id, seat_id, first_name, last_name1, last_name2, is_fallero, seat:seat_id(position, seat_row:row_id(label, zone:zone_id(name))))',
      )
      .order('created_at', { ascending: false })
    if (error) fail(error)
    const rows = (data ?? []) as unknown as Array<{
      id: string
      code: string
      created_at: string
      status: 'confirmed' | 'cancelled'
      review_flag: boolean
      user_id: string | null
      holder_name: string | null
      user: { full_name: string; email: string } | null
      venue: { name: string; slug: string } | null
      zone: { name: string } | null
      participant: Array<{
        id: string
        seat_id: string
        first_name: string
        last_name1: string
        last_name2: string | null
        is_fallero: boolean
        seat: {
          position: number
          seat_row: { label: string; zone: { name: string } | null } | null
        } | null
      }>
    }>
    return rows.map((row) => ({
      id: row.id,
      code: row.code,
      createdAt: row.created_at,
      status: row.status,
      reviewFlag: row.review_flag,
      assisted: !row.user_id,
      userEmail: row.user?.email ?? '',
      userName: row.user?.full_name ?? row.holder_name ?? '',
      zoneName: row.zone?.name ?? '',
      venueName: row.venue?.name ?? '',
      venueSlug: row.venue?.slug ?? '',
      people: (row.participant ?? []).map((p) => ({
        id: p.id,
        seatId: p.seat_id,
        firstName: p.first_name,
        lastName1: p.last_name1,
        lastName2: p.last_name2 ?? '',
        name: [p.first_name, p.last_name1, p.last_name2].filter(Boolean).join(' '),
        seatLabel: `${p.seat?.seat_row?.zone?.name ? `${p.seat.seat_row.zone.name} · ` : ''}${p.seat?.seat_row?.label ?? ''} · plaza ${p.seat?.position ?? ''}`,
        isFallero: p.is_fallero !== false,
      })),
    }))
  },

  // En la base, `adminListInscriptions` ya devuelve las inscripciones de todas
  // las ediciones: sirve tal cual para traducir los resguardos del rastro.
  async adminListAuditInscriptions(): Promise<AdminInscription[]> {
    return this.adminListInscriptions()
  },

  async adminCreateAssisted(seatIds, people, key) {
    const plan = await this.loadPlan()
    const { data, error } = await db().rpc('admin_create_assisted_inscription', {
      p_seat_ids: seatIds,
      p_people: people.map((p) => ({
        seat_id: p.seatId,
        first_name: p.firstName,
        last_name1: p.lastName1,
        last_name2: p.lastName2 || null,
        is_holder: p.isHolder,
        is_fallero: p.isFallero !== false,
      })),
      p_edition: plan.edition.id,
      p_key: key,
    })
    if (error) fail(error)
    const rows = (data ?? []) as Array<{ code: string }>
    return { code: rows[0]?.code ?? '' }
  },

  async adminMoveParticipant(participantId, seatId) {
    const { error } = await db().rpc('admin_move_participant', {
      p_participant: participantId,
      p_seat: seatId,
    })
    if (error) fail(error)
  },

  async adminRemoveParticipant(participantId) {
    const { error } = await db().rpc('admin_remove_participant', {
      p_participant: participantId,
    })
    if (error) fail(error)
  },

  async adminUpdateParticipant(participantId, person) {
    const { error } = await db().rpc('admin_update_participant', {
      p_participant: participantId,
      p_first: person.firstName,
      p_last1: person.lastName1,
      p_last2: person.lastName2,
    })
    if (error) fail(error)
  },

  async adminListUsers() {
    const { data, error } = await db().rpc('admin_list_users')
    if (error) fail(error)
    const rows = (data ?? []) as Array<{
      id: string
      email: string
      full_name: string
      phone: string | null
      role: 'fallero' | 'admin'
      is_active: boolean
      created_at: string
      inscription_code: string | null
    }>
    return rows.map((row) => ({
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      phone: row.phone,
      role: row.role,
      isActive: row.is_active,
      createdAt: row.created_at,
      inscriptionCode: row.inscription_code,
    }))
  },

  async adminSetUserRole(userId, role) {
    const { error } = await db().rpc('admin_set_role', { p_user: userId, p_role: role })
    if (error) fail(error)
  },

  async adminSetUserActive(userId, active) {
    const { error } = await db().rpc('admin_set_user_active', {
      p_user: userId,
      p_active: active,
    })
    if (error) fail(error)
  },

  async adminListRequests() {
    const { data, error } = await db().rpc('admin_list_change_requests')
    if (error) fail(error)
    const rows = (data ?? []) as Array<{
      id: string
      inscription_code: string
      user_name: string
      user_email: string
      message: string
      status: 'open' | 'done' | 'rejected'
      created_at: string
      resolved_at: string | null
    }>
    return rows.map((row) => ({
      id: row.id,
      inscriptionCode: row.inscription_code,
      userName: row.user_name,
      userEmail: row.user_email,
      message: row.message,
      status: row.status,
      createdAt: row.created_at,
      resolvedAt: row.resolved_at,
    }))
  },

  async adminResolveRequest(requestId, status) {
    const { error } = await db().rpc('admin_resolve_change_request', {
      p_id: requestId,
      p_status: status,
    })
    if (error) fail(error)
  },

  async adminListAudit(filtros = {}) {
    const { data, error } = await db().rpc('admin_list_audit_pagina_ofrenda', {
      p_desde: filtros.desde || null,
      p_hasta: filtros.hasta || null,
      p_texto: filtros.texto?.trim() || null,
      p_limite: filtros.limite ?? 200,
      p_accion: filtros.accion || null,
      p_antes_fecha: filtros.antesDe?.createdAt ?? null,
      p_antes_id: filtros.antesDe?.id ?? null,
      p_ofrenda: filtros.ofrenda || null,
    })
    if (error) fail(error)
    const rows = (data ?? []) as Array<{
      id: number
      created_at: string
      action: string
      entity: string
      entity_id: string
      actor_name: string | null
      actor_email: string | null
      before_json: unknown
      after_json: unknown
    }>
    return rows.map((row) => ({
      id: row.id,
      createdAt: row.created_at,
      action: row.action,
      entity: row.entity,
      entityId: row.entity_id,
      actorName: row.actor_name,
      actorEmail: row.actor_email,
      before: row.before_json,
      after: row.after_json,
    }))
  },

  async adminSeatSummary(): Promise<VenueSeatSummary[]> {
    const { data, error } = await db().rpc('admin_seat_summary')
    if (error) fail(error)
    const rows = (data ?? []) as Array<{
      venue_name: string
      venue_slug: string
      zone_name: string
      zone_slug: string
      total: number
      occupied: number
      free: number
    }>
    return rows.map((row) => ({
      venueName: row.venue_name,
      venueSlug: row.venue_slug,
      zoneName: row.zone_name,
      zoneSlug: row.zone_slug,
      total: row.total,
      occupied: row.occupied,
      free: row.free,
    }))
  },

  async myData() {
    const { data, error } = await db().rpc('my_data')
    if (error) fail(error)
    return (data ?? {}) as Record<string, unknown>
  },

  async adminPurge(apply) {
    // Sin `p_apply` no borra: solo cuenta lo que se llevaría por delante.
        // La fecha de referencia va siempre: el SQL no lee el reloj del servidor.
    // Es el día de Valencia, como el resto de fechas de la app.
    const reference = diaDeValencia()
    const { data, error } = await db().rpc('admin_purge_expired_editions', {
      p_apply: apply,
      p_reference: reference,
    })
    if (error) fail(error)
    return ((data ?? []) as Array<{ year: number; people: number; requests: number }>).map(
      (row) => ({ year: row.year, people: row.people, requests: row.requests }),
    )
  },
}
