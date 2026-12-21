// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  Auditoria,
  contextoDe,
  describirAuditoria,
  detalleDe,
  filasDeAuditoria,
} from '../src/admin/Auditoria'
import { AuthContext, type AuthState } from '../src/auth/AuthContext'
import type { Backend } from '../src/lib/backend'
import type { AdminInscription, AuditEntry, AuditFiltros, Plan, PlanSeat } from '../src/lib/types'
import { migraciones } from '../scripts/migraciones.mjs'

function plaza(id: string, position: number): PlanSeat {
  return {
    seatId: id,
    position,
    rowId: 'fila-infantil-1',
    rowLabel: 'Fila 1',
    zoneId: 'zona-infantil',
    zoneName: 'Infantil',
    zoneSlug: 'infantil',
    colorBg: '#eef7f1',
    colorFg: '#1f6f4a',
    blocked: false,
    blockReason: null,
    participantId: null,
    name: null,
    holdUserId: null,
    holdExpires: null,
    reservedFor: null,
  }
}

const plan: Plan = {
  edition: {
    id: 'edicion-2027',
    year: 2027,
    title: 'Ofrenda de Flores 2027',
    status: 'open',
    maxPerUser: 5,
    sameZoneRule: true,
  },
  zones: [
    {
      id: 'zona-infantil',
      name: 'Infantil',
      slug: 'infantil',
      colorBg: '#eef7f1',
      colorFg: '#1f6f4a',
      sortOrder: 1,
      rows: [
        {
          id: 'fila-infantil-1',
          label: 'Fila 1',
          sortOrder: 1,
          gapAfter: 0,
          seats: [
            plaza('plaza-infantil-1-1', 1),
            plaza('plaza-infantil-1-2', 2),
            plaza('plaza-infantil-1-3', 3),
          ],
        },
      ],
    },
  ],
  isAdmin: true,
}

const inscriptions: AdminInscription[] = [
  {
    id: 'ins-1',
    code: 'LLI-2027-0001',
    createdAt: '2026-12-01T09:00:00.000Z',
    status: 'confirmed',
    reviewFlag: false,
    assisted: false,
    userEmail: 'luis@example.com',
    userName: 'Luis Ferrer',
    zoneName: 'Infantil',
    people: [
      {
        id: 'p-luis',
        seatId: 'plaza-infantil-1-2',
        firstName: 'Luis',
        lastName1: 'Ferrer',
        lastName2: '',
        name: 'Luis Ferrer',
        seatLabel: 'Fila 1 · plaza 2',
      },
    ],
  },
]

const quitar: AuditEntry = {
  id: 2,
  createdAt: '2026-12-02T08:15:00.000Z',
  action: 'participant.remove',
  entity: 'participant',
  entityId: 'p-ana',
  actorName: 'Comisión',
  actorEmail: 'comision@falla.test',
  before: { name: 'Ana Pérez', seat: 'plaza-infantil-1-3' },
  after: { left: 1 },
}

const mover: AuditEntry = {
  id: 1,
  createdAt: '2026-12-01T18:00:00.000Z',
  action: 'participant.move',
  entity: 'participant',
  entityId: 'p-luis',
  actorName: 'Comisión',
  actorEmail: 'comision@falla.test',
  before: { seat: 'plaza-infantil-1-1' },
  after: { seat: 'plaza-infantil-1-2' },
}

const llamadas: Array<AuditFiltros | undefined> = []

function estado(entradas: AuditEntry[], overrides: Partial<Backend> = {}): AuthState {
  const backend = {
    adminListAudit: async (filtros?: AuditFiltros) => {
      llamadas.push(filtros)
      return entradas
    },
    adminListAuditInscriptions: async () => inscriptions,
    ...overrides,
  } as unknown as Backend
  return {
    backend,
    user: { id: 'u1', email: 'comision@falla.test', fullName: 'Comisión' },
    loading: false,
  }
}

function pintar(value: AuthState) {
  render(
    <AuthContext.Provider value={value}>
      <Auditoria plan={plan} inscriptions={inscriptions} />
    </AuthContext.Provider>,
  )
}

afterEach(() => {
  cleanup()
  llamadas.length = 0
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  // La dirección de una prueba no puede cambiar la búsqueda de la siguiente.
  window.history.replaceState(null, '', '/')
})

describe('Auditoría de la comisión', () => {
  it('cuenta quién quitó o movió cada plaza, con nombre, correo y fecha', async () => {
    pintar(estado([quitar, mover]))

    expect(
      await screen.findByText(
        'Quitó a Ana Pérez de Infantil · Fila 1 · plaza 3; queda 1 persona en la inscripción',
      ),
    ).toBeTruthy()
    // La persona que se movió sigue en la inscripción: el nombre sale de ahí.
    expect(
      screen.getByText(
        'Movió a Luis Ferrer de Infantil · Fila 1 · plaza 1 a Infantil · Fila 1 · plaza 2',
      ),
    ).toBeTruthy()
    expect(screen.getAllByText('Comisión')).toHaveLength(2)
    expect(screen.getAllByText('comision@falla.test')).toHaveLength(2)
    expect(screen.getAllByText(/2026/)).toHaveLength(2)
  })

  it('pinta la fecha en Valencia, así que cuadra con el filtro del día', async () => {
    // Las 23:30 UTC del día 2 son las 00:30 del día 3 en Valencia.
    pintar(estado([{ ...quitar, id: 30, createdAt: '2026-12-02T23:30:00.000Z' }]))

    expect(await screen.findByText('03/12/2026, 00:30:00')).toBeTruthy()
  })

  it('pide al servidor solo las fechas y el texto que escribe la comisión', async () => {
    pintar(estado([quitar]))

    await screen.findByText(/Quitó a Ana Pérez/)
    expect(llamadas[0]).toEqual({ desde: undefined, hasta: undefined, texto: undefined, limite: 200 })

    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-11-30' } })
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-12-02' } })
    fireEvent.change(screen.getByLabelText('Persona o plaza'), { target: { value: ' ana ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))

    await waitFor(() =>
      expect(llamadas.at(-1)).toEqual({
        desde: '2026-11-30',
        hasta: '2026-12-02',
        texto: 'ana',
        limite: 200,
      }),
    )
  })

  it('si el servidor no deja mirar, lo dice en vez de enseñar una lista vacía', async () => {
    pintar(
      estado([], {
        adminListAudit: async () => {
          // Lo que devuelve PostgREST cuando la función rechaza a un fallero.
          throw { code: 'LL403', message: 'forbidden' }
        },
      }),
    )

    const aviso = await screen.findByRole('alert')
    expect(aviso.textContent).toContain('No tienes permiso para hacer eso.')
    expect(screen.queryByText(/No hay movimientos con esos filtros/)).toBeNull()
  })

  it('con filtros que no encuentran nada lo explica y sugiere quitarlos', async () => {
    pintar(estado([]))

    expect(await screen.findByText(/No hay movimientos con esos filtros/)).toBeTruthy()
  })

  it('«ver más» pide la página siguiente con el cursor de la última línea y la añade', async () => {
    const primera = Array.from({ length: 200 }, (_, i) => ({ ...quitar, id: 1000 - i }))
    const segunda = [{ ...quitar, id: 700, createdAt: '2026-11-01T10:00:00.000Z' }]
    let vuelta = 0
    pintar(
      estado([], {
        adminListAudit: async (filtros?: AuditFiltros) => {
          llamadas.push(filtros)
          return [primera, segunda][vuelta++] ?? []
        },
      }),
    )

    await waitFor(() => expect(screen.getAllByText(/Quitó a Ana Pérez/)).toHaveLength(200))
    fireEvent.click(screen.getByRole('button', { name: 'Ver 200 más' }))

    await waitFor(() => expect(screen.getAllByText(/Quitó a Ana Pérez/)).toHaveLength(201))
    // La página siguiente empieza después de la última línea vista (id 801).
    expect(llamadas[1]).toEqual({
      desde: undefined,
      hasta: undefined,
      texto: undefined,
      limite: 200,
      antesDe: { createdAt: quitar.createdAt, id: 801 },
    })
    // Ya no hay más: el botón desaparece.
    expect(screen.queryByRole('button', { name: 'Ver 200 más' })).toBeNull()
    expect(screen.getByText(/No hay más movimientos con esos filtros/)).toBeTruthy()
  })

  it('filtra por tipo de acción con las etiquetas que ya se ven', async () => {
    pintar(estado([quitar]))
    await screen.findByText(/Quitó a Ana Pérez/)

    fireEvent.change(screen.getByLabelText('Tipo de acción'), {
      target: { value: 'participant.remove' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))

    await waitFor(() =>
      expect(llamadas.at(-1)).toEqual({
        desde: undefined,
        hasta: undefined,
        texto: undefined,
        limite: 200,
        accion: 'participant.remove',
      }),
    )
    // El desplegable enseña la frase, no la clave de la base.
    expect(screen.getByRole('option', { name: 'Quitó una persona de su plaza' })).toBeTruthy()
  })

  it('guarda los filtros en la dirección y los vuelve a leer al abrir el enlace', async () => {
    window.history.replaceState(null, '', '/?desde=2026-11-30&texto=ana&accion=participant.move')
    pintar(estado([quitar]))

    await waitFor(() => expect(llamadas[0]).toBeDefined())
    expect(llamadas[0]).toEqual({
      desde: '2026-11-30',
      hasta: undefined,
      texto: 'ana',
      accion: 'participant.move',
      limite: 200,
    })
    expect((screen.getByLabelText('Desde') as HTMLInputElement).value).toBe('2026-11-30')
    expect((screen.getByLabelText('Persona o plaza') as HTMLInputElement).value).toBe('ana')

    // Al buscar, la dirección cambia para poder compartirla.
    fireEvent.change(screen.getByLabelText('Persona o plaza'), { target: { value: 'perez' } })
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))
    await waitFor(() => expect(window.location.search).toContain('texto=perez'))
    expect(window.location.search).toContain('desde=2026-11-30')
    expect(window.location.search).toContain('accion=participant.move')
  })

  it('filtra por ofrenda y lo guarda en la dirección', async () => {
    pintar(estado([quitar]))
    await screen.findByText(/Quitó a Ana Pérez/)

    fireEvent.change(screen.getByLabelText('Ofrenda'), { target: { value: 'burjassot' } })
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))

    await waitFor(() => expect(llamadas.at(-1)?.ofrenda).toBe('burjassot'))
    expect(window.location.search).toContain('ofrenda=burjassot')

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))
    await waitFor(() => expect(llamadas.at(-1)?.ofrenda).toBeUndefined())
    expect(window.location.search).toBe('')
  })

  it('«limpiar filtros» vacía los campos, la dirección y pide la lista sin filtros', async () => {
    pintar(estado([quitar]))
    await screen.findByText(/Quitó a Ana Pérez/)

    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-11-30' } })
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-12-02' } })
    fireEvent.change(screen.getByLabelText('Persona o plaza'), { target: { value: 'ana' } })
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))
    await waitFor(() =>
      expect(llamadas.at(-1)).toEqual({
        desde: '2026-11-30',
        hasta: '2026-12-02',
        texto: 'ana',
        limite: 200,
      }),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))

    await waitFor(() =>
      expect(llamadas.at(-1)).toEqual({
        desde: undefined,
        hasta: undefined,
        texto: undefined,
        limite: 200,
      }),
    )
    expect((screen.getByLabelText('Desde') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('Hasta') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('Persona o plaza') as HTMLInputElement).value).toBe('')
    expect(window.location.search).toBe('')
    // Sin filtros puestos, el botón sobra.
    expect(screen.queryByRole('button', { name: 'Limpiar filtros' })).toBeNull()
  })

  it('«exportar CSV» baja todas las líneas que cumplen los filtros, no solo las cargadas', async () => {
    let csv = ''
    vi.stubGlobal(
      'Blob',
      class {
        constructor(partes: string[]) {
          csv = partes.join('')
        }
      },
    )
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:falso', revokeObjectURL: () => {} }),
    )
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    // La lista carga 200 líneas; la exportación pide páginas de 500 hasta acabar.
    const cargadas = Array.from({ length: 200 }, (_, i) => ({ ...quitar, id: 2000 - i }))
    const resto = [{ ...quitar, id: 1, createdAt: '2026-10-01T10:00:00.000Z' }]
    pintar(
      estado([], {
        adminListAudit: async (filtros?: AuditFiltros) => {
          llamadas.push(filtros)
          if (filtros?.limite === 500) {
            return filtros.antesDe
              ? resto
              : Array.from({ length: 500 }, (_, i) => ({ ...quitar, id: 5000 - i }))
          }
          return cargadas
        },
      }),
    )

    await waitFor(() => expect(screen.getAllByText(/Quitó a Ana Pérez/)).toHaveLength(200))
    fireEvent.change(screen.getByLabelText('Persona o plaza'), { target: { value: 'ana' } })
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))
    await waitFor(() => expect(llamadas).toHaveLength(2))
    const boton = await screen.findByRole('button', { name: 'Exportar CSV' })

    fireEvent.click(boton)

    await waitFor(() => expect(csv).toContain('01/10/2026, 12:00:00'))
    const deExportacion = llamadas.filter((filtros) => filtros?.limite === 500)
    expect(deExportacion).toHaveLength(2)
    expect(deExportacion[0]).toEqual({ desde: undefined, hasta: undefined, texto: 'ana', limite: 500 })
    expect(deExportacion[1]).toEqual({
      desde: undefined,
      hasta: undefined,
      texto: 'ana',
      antesDe: { createdAt: quitar.createdAt, id: 4501 },
      limite: 500,
    })
    // Cabecera más 501 líneas: las 500 de la primera página y la última.
    expect(csv.trim().split('\r\n')).toHaveLength(502)
  })

  it('el CSV de auditoría lleva la ofrenda filtrada en el nombre', async () => {
    let nombreCsv = ''
    vi.stubGlobal('Blob', class {})
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:falso', revokeObjectURL: () => {} }),
    )
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      nombreCsv = this.download
    })
    window.history.replaceState(null, '', '/?ofrenda=burjassot')

    pintar(estado([quitar]))
    fireEvent.click(await screen.findByRole('button', { name: 'Exportar CSV' }))

    await waitFor(() =>
      expect(llamadas.at(-1)?.ofrenda).toBe('burjassot'),
    )
    await waitFor(() => expect(nombreCsv).toBe('ofrenda-2027-auditoria-burjassot.csv'))
  })

  it('no deja ninguna acción del rastro con su clave cruda', () => {
    const acciones = new Set<string>()
    for (const fichero of migraciones()) {
      const sql = readFileSync(fichero, 'utf8')
      for (const encontrada of sql.matchAll(/log_audit\('([a-z_.]+)'/g)) acciones.add(encontrada[1])
    }
    expect(acciones.size).toBeGreaterThan(10)

    const contexto = contextoDe(plan, inscriptions)
    const crudas = [...acciones].filter(
      (accion) => describirAuditoria({ ...mover, action: accion }, contexto) === accion,
    )
    expect(crudas).toEqual([])
  })

  it('avisa si «Desde» es posterior a «Hasta» y no busca', async () => {
    pintar(estado([quitar]))
    await screen.findByText(/Quitó a Ana Pérez/)
    const antes = llamadas.length

    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-12-05' } })
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-12-01' } })
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))

    expect(screen.getByText(/«Desde» es posterior a «Hasta»/)).toBeTruthy()
    expect(llamadas.length).toBe(antes)
  })
})

describe('el CSV y el detalle de la auditoría', () => {
  it('el CSV lleva las mismas columnas que la lista y la fecha de Valencia', () => {
    const contexto = contextoDe(plan, inscriptions)
    const filas = filasDeAuditoria([quitar, mover], contexto)

    expect(filas[0]).toEqual(['Fecha', 'Persona', 'Correo', 'Acción', 'Detalle'])
    expect(filas[1]).toEqual([
      '02/12/2026, 09:15:00',
      'Comisión',
      'comision@falla.test',
      'Quitó una persona de su plaza',
      'Quitó a Ana Pérez de Infantil · Fila 1 · plaza 3; queda 1 persona en la inscripción',
    ])
    expect(filas).toHaveLength(3)
  })

  it('«ver detalle» traduce las plazas y los resguardos, no enseña solo el JSON', async () => {
    const conResguardo: AuditEntry = {
      ...quitar,
      action: 'inscription.cancel',
      entity: 'inscription',
      entityId: 'ins-1',
      before: [{ name: 'Luis Ferrer', seat: 'plaza-infantil-1-2' }],
      after: { status: 'cancelled', inscription: 'ins-1' },
    }
    pintar(estado([conResguardo]))
    await screen.findByText(/Anuló la inscripción de Luis Ferrer/)

    fireEvent.click(screen.getByText('Ver detalle'))

    expect(screen.getByText('Antes · Personas')).toBeTruthy()
    expect(screen.getByText('Luis Ferrer (Infantil · Fila 1 · plaza 2)')).toBeTruthy()
    // El identificador de la inscripción se lee como su resguardo.
    expect(screen.getAllByText('LLI-2027-0001')).toHaveLength(2)
    expect(screen.getByText('Después · Estado')).toBeTruthy()
  })

  it('traduce también una línea sin personas, como mover una plaza', () => {
    const contexto = contextoDe(plan, inscriptions)
    const datos = detalleDe(mover, contexto)

    expect(datos).toContainEqual({ etiqueta: 'Antes · Plaza', valor: 'Infantil · Fila 1 · plaza 1' })
    expect(datos).toContainEqual({
      etiqueta: 'Después · Plaza',
      valor: 'Infantil · Fila 1 · plaza 2',
    })
  })
})

describe('la demo anota las mismas acciones que la base', () => {
  it('no inventa ningún nombre de acción que el SQL no use', () => {
    // El panel de la demo enseña frases ya escritas. Si una acción se llama
    // distinto que en el SQL, la demostración miente y nadie lo nota.
    const accionesSql = new Set<string>()
    for (const fichero of migraciones()) {
      const sql = readFileSync(fichero, 'utf8')
      for (const encontrada of sql.matchAll(
        /(?:log_audit\(|values \(v_user, )'([a-z]+\.[a-z_]+)'/g,
      )) {
        accionesSql.add(encontrada[1])
      }
    }

    const demo = readFileSync('src/lib/demoBackend.ts', 'utf8')
    const accionesDemo = new Set<string>()
    for (const encontrada of demo.matchAll(
      /logAudit\(\s*state,\s*'([a-z]+\.[a-z_]+)'|action: '([a-z]+\.[a-z_]+)'/g,
    )) {
      accionesDemo.add(encontrada[1] ?? encontrada[2])
    }

    expect(accionesDemo.size).toBeGreaterThan(5)
    expect([...accionesDemo].filter((accion) => !accionesSql.has(accion))).toEqual([])
  })
})
