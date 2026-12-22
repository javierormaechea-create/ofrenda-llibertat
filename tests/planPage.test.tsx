// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { PlanPage } from '../src/plano/PlanPage'
import { AuthContext, type AuthState } from '../src/auth/AuthContext'
import type { Backend } from '../src/lib/backend'
import type { Plan, PlanSeat } from '../src/lib/types'

function seat(
  zoneId: string,
  zoneName: string,
  rowId: string,
  rowLabel: string,
  position: number,
): PlanSeat {
  return {
    seatId: `${rowId}-${position}`,
    position,
    rowId,
    rowLabel,
    zoneId,
    zoneName,
    zoneSlug: zoneId,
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

function zone(id: string, name: string) {
  return {
    id,
    name,
    slug: id,
    colorBg: '#eef7f1',
    colorFg: '#1f6f4a',
    sortOrder: 1,
    rows: [
      {
        id: `${id}-f1`,
        label: 'Fila 1',
        sortOrder: 1,
        gapAfter: 0,
        seats: [1, 2, 3].map((position) => seat(id, name, `${id}-f1`, 'Fila 1', position)),
      },
      {
        id: `${id}-f2`,
        label: 'Fila 2',
        sortOrder: 2,
        gapAfter: 0,
        seats: [1, 2, 3].map((position) => seat(id, name, `${id}-f2`, 'Fila 2', position)),
      },
    ],
  }
}

const plan: Plan = {
  edition: {
    id: 'e1',
    year: 2027,
    title: 'Ofrenda de Flores 2027',
    status: 'open',
    maxPerUser: 5,
    sameZoneRule: true,
  },
  isAdmin: false,
  zones: [zone('infantil', 'Infantil'), zone('familias', 'Familias')],
}

function estado(overrides: Partial<Backend> = {}): AuthState {
  const backend = {
    holdSeats: async () => ({ expiresAt: new Date(Date.now() + 600_000).toISOString() }),
    releaseHolds: async () => {},
    confirm: async () => ({ code: 'LLI-2027-0001' }),
    ...overrides,
  } as unknown as Backend
  return {
    backend,
    user: { id: 'u1', email: 'ana@falla.test', fullName: 'Ana Carga' },
    loading: false,
  }
}

function pintar(value: AuthState = estado(), customPlan: Plan = plan) {
  render(
    <AuthContext.Provider value={value}>
      <PlanPage plan={customPlan} onRefresh={async () => {}} />
    </AuthContext.Provider>,
  )
}

afterEach(cleanup)

describe('Plano', () => {
  it('no deja continuar sin ninguna plaza elegida', () => {
    pintar()
    expect(screen.getByRole('button', { name: 'Continuar' })).toHaveProperty('disabled', true)

    fireEvent.click(screen.getByRole('button', { name: 'Infantil, Fila 1, plaza 1, libre' }))
    expect(screen.getByRole('button', { name: 'Continuar' })).toHaveProperty('disabled', false)
  })

  it('muestra una zona a la vez y deja cambiar de zona', () => {
    pintar()
    expect(screen.queryByRole('button', { name: /Familias, Fila 1/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /^Familias/ }))
    expect(screen.getByRole('button', { name: 'Familias, Fila 1, plaza 1, libre' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Infantil, Fila 1/ })).toBeNull()
  })

  it('aclara junto al contador las filas que son solo de la comisión', () => {
    const conMujeres: Plan = {
      ...plan,
      zones: [
        ...plan.zones,
        { ...zone('mujeres', 'Mujeres'), adminOnlyLastRows: 2 },
      ],
    }
    pintar(estado(), conMujeres)

    const mujeres = screen.getByRole('button', { name: /^Mujeres/ })
    expect(within(mujeres).getByText('Últimas 2 filas: solo comisión')).toBeTruthy()

    const infantil = screen.getByRole('button', { name: /^Infantil6 libres/ })
    expect(within(infantil).queryByText(/solo comisión/)).toBeNull()
  })

  it('la comisión ve en gris las plazas de la comisión, pero sí puede elegirlas', () => {
    const conComision: Plan = {
      ...plan,
      isAdmin: true,
      zones: [
        {
          ...plan.zones[0],
          rows: plan.zones[0].rows.map((row, index) =>
            index === 0
              ? {
                  ...row,
                  seats: row.seats.map((seat, position) =>
                    position === 0 ? { ...seat, adminOnly: true } : seat,
                  ),
                }
              : row,
          ),
        },
        plan.zones[1],
      ],
    }
    render(
      <AuthContext.Provider value={estado()}>
        <PlanPage plan={conComision} onRefresh={async () => {}} />
      </AuthContext.Provider>,
    )

    // El fallero la ve bloqueada y no puede elegirla; la comisión la ve igual,
    // en gris, pero al tocarla la desbloquea para su inscripción.
    fireEvent.click(
      screen.getByRole('button', { name: 'Infantil, Fila 1, plaza 1, solo comisión' }),
    )
    expect(screen.getByRole('button', { name: 'Continuar' })).toHaveProperty('disabled', false)
  })

  it('el fallero no puede desbloquear una plaza de la comisión', () => {
    const conComision: Plan = {
      ...plan,
      zones: [
        {
          ...plan.zones[0],
          rows: plan.zones[0].rows.map((row, index) =>
            index === 0
              ? {
                  ...row,
                  seats: row.seats.map((seat, position) =>
                    position === 0
                      ? {
                          ...seat,
                          adminOnly: true,
                          blocked: true,
                          blockReason: 'Solo la comisión puede apuntar en estas filas',
                        }
                      : seat,
                  ),
                }
              : row,
          ),
        },
        plan.zones[1],
      ],
    }
    render(
      <AuthContext.Provider value={estado()}>
        <PlanPage plan={conComision} onRefresh={async () => {}} />
      </AuthContext.Provider>,
    )

    fireEvent.click(
      screen.getByRole('button', { name: 'Infantil, Fila 1, plaza 1, bloqueada' }),
    )
    expect(screen.getByRole('button', { name: 'Continuar' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('status').textContent).toContain('Solo la comisión puede apuntar')
  })

  it('bloquea el plano cuando ya se están rellenando los datos', async () => {
    pintar()

    fireEvent.click(screen.getByRole('button', { name: 'Infantil, Fila 1, plaza 1, libre' }))
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }))

    expect(await screen.findByText('Datos de los integrantes')).toBeTruthy()
    // La plaza 2 ya no se puede tocar: si se pudiera, la selección y los
    // nombres quedarían descuadrados y la confirmación fallaría.
    expect(screen.queryByRole('button', { name: 'Infantil, Fila 1, plaza 2, libre' })).toBeNull()
    expect(screen.getByRole('button', { name: /Anterior|Volver/ })).toBeTruthy()
  })

  it('enseña las normas con los números de la edición', () => {
    pintar()
    const normas = within(screen.getByRole('region', { name: 'Normas de la Ofrenda' }))
    expect(normas.getByText(/Hasta/).textContent).toContain('5 plazas por inscripción')
    expect(normas.getByText(/misma zona/)).toBeTruthy()
    expect(normas.getByText(/retenidas 10 minutos/)).toBeTruthy()
  })

  it('enseña antes que nada cómo se desfila, según lo aprobado en junta', () => {
    pintar()
    const normas = within(screen.getByRole('region', { name: 'Normas de la Ofrenda' }))
    const acuerdo = normas.getByText(/junta extraordinària del dia 10 de gener de 2024/)
    // Va antes que la primera regla de la edición.
    const lista = document.getElementById('normas-lista') as HTMLElement
    expect(acuerdo.compareDocumentPosition(lista) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // El acuerdo se enseña en valencià, tal como se aprobó en junta.
    expect(normas.getByText(/Sempre amb mínim un infantil/)).toBeTruthy()
    expect(normas.getByText(/Es desfilarà del braç per a identificar el format/)).toBeTruthy()
    expect(normas.getByText(/6 persones per fila, enviar files completes/)).toBeTruthy()
  })

  it('deja plegar las normas en el móvil sin dejar de verlas al entrar', () => {
    pintar()
    const lista = document.getElementById('normas-lista') as HTMLElement
    const boton = screen.getByRole('button', { name: 'Ocultar' })

    // Abiertas de entrada y con el botón conectado a la lista.
    expect(boton.getAttribute('aria-expanded')).toBe('true')
    expect(boton.getAttribute('aria-controls')).toBe('normas-lista')
    expect(lista.classList.contains('hidden')).toBe(false)

    fireEvent.click(boton)
    expect(boton.getAttribute('aria-expanded')).toBe('false')
    expect(lista.classList.contains('hidden')).toBe(true)
    // En pantalla grande se siguen viendo aunque se hayan plegado en el móvil.
    expect(lista.classList.contains('lg:grid')).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Ver normas' }))
    expect(lista.classList.contains('hidden')).toBe(false)
  })

  it('no le enseña a la comisión sus propias reglas de apunte', () => {
    render(
      <AuthContext.Provider value={estado()}>
        <PlanPage plan={{ ...plan, isAdmin: true }} onRefresh={async () => {}} />
      </AuthContext.Provider>,
    )

    const normas = within(screen.getByRole('region', { name: 'Normas de la Ofrenda' }))
    expect(normas.queryByText(/La comisión apunta/)).toBeNull()
    expect(normas.queryByText(/sin tope/)).toBeNull()
    // El resto de normas es el mismo para todos.
    expect(normas.getByText(/misma zona/)).toBeTruthy()
    expect(normas.getByText(/retenidas 10 minutos/)).toBeTruthy()
  })

  const conFilaApartada = (isAdmin: boolean): Plan => ({
    ...plan,
    isAdmin,
    zones: [
      {
        ...plan.zones[0],
        rows: plan.zones[0].rows.map((row, index) =>
          index === 0
            ? {
                ...row,
                seats: row.seats.map((seat, position) =>
                  position === 0
                    ? { ...seat, reservedFor: 'Familia de la Fallera Mayor' }
                    : seat,
                ),
              }
            : row,
        ),
      },
      plan.zones[1],
    ],
  })

  it('no deja elegir una plaza apartada para una familia de honor', () => {
    render(
      <AuthContext.Provider value={estado()}>
        <PlanPage plan={conFilaApartada(false)} onRefresh={async () => {}} />
      </AuthContext.Provider>,
    )

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Infantil, Fila 1, plaza 1, apartada para Familia de la Fallera Mayor',
      }),
    )
    expect(screen.getByRole('status').textContent).toContain('Apartada para Familia de la Fallera Mayor')
    expect(screen.getByRole('button', { name: 'Continuar' })).toHaveProperty('disabled', true)
  })

  it('la comisión sí puede coger la plaza apartada para sentar a la familia', () => {
    render(
      <AuthContext.Provider value={estado()}>
        <PlanPage plan={conFilaApartada(true)} onRefresh={async () => {}} />
      </AuthContext.Provider>,
    )

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Infantil, Fila 1, plaza 1, apartada para Familia de la Fallera Mayor',
      }),
    )
    expect(screen.getByRole('button', { name: 'Continuar' })).toHaveProperty('disabled', false)
  })

  it('deja ver quién ha reservado, con su nombre y su plaza', async () => {
    const conReserva: Plan = {
      ...plan,
      zones: [
        {
          ...plan.zones[0],
          rows: plan.zones[0].rows.map((row, index) =>
            index === 0
              ? {
                  ...row,
                  seats: row.seats.map((seat, position) =>
                    position === 0
                      ? { ...seat, participantId: 'p1', name: 'Patry Yosima' }
                      : seat,
                  ),
                }
              : row,
          ),
        },
        plan.zones[1],
      ],
    }
    render(
      <AuthContext.Provider value={estado()}>
        <PlanPage plan={conReserva} onRefresh={async () => {}} />
      </AuthContext.Provider>,
    )

    // La lista completa de reservas, sin abrir ni tocar nada.
    expect(screen.getByText('Quién está apuntado (1)')).toBeTruthy()
    expect(screen.getByText('Infantil · Fila 1 · plaza 1')).toBeTruthy()

    // Y al tocar la plaza roja, el nombre en el aviso.
    fireEvent.click(
      screen.getByRole('button', { name: 'Infantil, Fila 1, plaza 1, ocupada por Patry Yosima' }),
    )
    const aviso = await screen.findByRole('status')
    expect(aviso.textContent).toContain('Patry Yosima')
  })

  it('busca en quién está apuntado y lleva el plano a la butaca que se toca', async () => {
    const conGente: Plan = {
      ...plan,
      zones: [
        {
          ...plan.zones[0],
          rows: plan.zones[0].rows.map((row, index) =>
            index === 0
              ? {
                  ...row,
                  seats: row.seats.map((seat, position) =>
                    position === 0
                      ? { ...seat, participantId: 'p1', name: 'Patry Yosima' }
                      : seat,
                  ),
                }
              : row,
          ),
        },
        {
          ...plan.zones[1],
          rows: plan.zones[1].rows.map((row, index) =>
            index === 1
              ? {
                  ...row,
                  seats: row.seats.map((seat, position) =>
                    position === 1
                      ? { ...seat, participantId: 'p2', name: 'José Pérez' }
                      : seat,
                  ),
                }
              : row,
          ),
        },
      ],
    }
    render(
      <AuthContext.Provider value={estado()}>
        <PlanPage plan={conGente} onRefresh={async () => {}} />
      </AuthContext.Provider>,
    )

    const buscar = screen.getByLabelText('Buscar en quién está apuntado')

    // Sin acentos y sin mayúsculas: «perez» encuentra «Pérez».
    fireEvent.change(buscar, { target: { value: 'perez' } })
    expect(screen.getByText('José Pérez')).toBeTruthy()
    expect(screen.queryByText('Patry Yosima')).toBeNull()
    expect(screen.getByText('1 de 2')).toBeTruthy()

    // Y por plaza, no solo por nombre.
    fireEvent.change(buscar, { target: { value: 'Fila 1' } })
    expect(screen.getByText('Patry Yosima')).toBeTruthy()
    expect(screen.queryByText('José Pérez')).toBeNull()

    fireEvent.change(buscar, { target: { value: 'zzz' } })
    expect(screen.getByText('Nadie coincide con «zzz».')).toBeTruthy()

    fireEvent.change(buscar, { target: { value: 'José' } })
    const resultado = screen.getByRole('button', {
      name: 'Ver en el plano José Pérez, Familias Fila 2 plaza 2',
    })
    fireEvent.click(resultado)

    // La butaca queda rodeada y es la de esa persona, en su zona.
    const anillo = document.querySelector('[data-highlight]')
    expect(anillo?.parentElement?.getAttribute('aria-label')).toBe(
      'Familias, Fila 2, plaza 2, ocupada por José Pérez',
    )
    expect(document.querySelectorAll('[data-highlight]')).toHaveLength(1)
    expect(resultado.getAttribute('aria-pressed')).toBe('true')

    // Se cambia a la zona de esa plaza y el aviso dice quién es.
    expect(
      screen.getByRole('button', { name: 'Familias, Fila 2, plaza 2, ocupada por José Pérez' }),
    ).toBeTruthy()
    expect(
      screen.queryByRole('button', { name: 'Infantil, Fila 1, plaza 1, ocupada por Patry Yosima' }),
    ).toBeNull()
    const aviso = await screen.findByRole('status')
    expect(aviso.textContent).toContain('José Pérez')
  })

  it('al tocar una plaza ocupada deja un solo aviso y abre la lista desde su botón', () => {
    const conDos: Plan = {
      ...plan,
      zones: [
        {
          ...plan.zones[0],
          rows: plan.zones[0].rows.map((row, index) => ({
            ...row,
            seats: row.seats.map((seat, position) =>
              position === 0
                ? {
                    ...seat,
                    participantId: index === 0 ? 'p1' : 'p2',
                    name: index === 0 ? 'Patry Yosima' : 'José Pérez',
                  }
                : seat,
            ),
          })),
        },
        plan.zones[1],
      ],
    }
    render(
      <AuthContext.Provider value={estado()}>
        <PlanPage plan={conDos} onRefresh={async () => {}} />
      </AuthContext.Provider>,
    )

    const lista = screen.getByText('Quién está apuntado (2)').closest('details')
    expect(lista?.open).toBe(false)

    fireEvent.click(
      screen.getByRole('button', { name: 'Infantil, Fila 2, plaza 1, ocupada por José Pérez' }),
    )

    // La lista no se despliega y solo hay un aviso: sin globo duplicado sobre la butaca.
    expect(lista?.open).toBe(false)
    expect(screen.getByRole('status').textContent).toContain('José Pérez')
    expect(document.querySelector('[data-tooltip="true"]')).toBeNull()

    // El botón del aviso abre la lista, limpia el filtro y marca a la persona.
    const buscar = screen.getByLabelText('Buscar en quién está apuntado') as HTMLInputElement
    fireEvent.change(buscar, { target: { value: 'Patry' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ver en Quién está apuntado' }))
    expect(lista?.open).toBe(true)
    expect(buscar.value).toBe('')
    expect(screen.queryByRole('status')).toBeNull()
    expect(
      screen
        .getByRole('button', { name: 'Ver en el plano José Pérez, Infantil Fila 2 plaza 1' })
        .getAttribute('aria-pressed'),
    ).toBe('true')
  })

  it('marca con asterisco a quien no es fallero también en el detalle flotante', () => {
    const conNoFallero: Plan = {
      ...plan,
      zones: [
        {
          ...plan.zones[0],
          rows: plan.zones[0].rows.map((row, index) => ({
            ...row,
            seats: row.seats.map((seat, position) =>
              index === 0 && position === 0
                ? {
                    ...seat,
                    participantId: 'p1',
                    name: 'Elena Ruiz',
                    isFallero: false,
                  }
                : seat,
            ),
          })),
        },
        plan.zones[1],
      ],
    }
    render(
      <AuthContext.Provider value={estado()}>
        <PlanPage plan={conNoFallero} onRefresh={async () => {}} />
      </AuthContext.Provider>,
    )

    fireEvent.click(
      screen.getByRole('button', { name: 'Infantil, Fila 1, plaza 1, ocupada por Elena Ruiz *' }),
    )
    expect(screen.getByRole('status').textContent).toContain('Elena Ruiz *')
    expect(document.querySelector('[data-tooltip="true"]')).toBeNull()
    expect(screen.getByRole('button', { name: 'Ver en Quién está apuntado' })).toBeTruthy()
  })

  it('deja el aviso de plaza ocupada en la columna lateral y no dentro del plano', () => {
    const conOcupada: Plan = {
      ...plan,
      zones: [
        {
          ...plan.zones[0],
          rows: plan.zones[0].rows.map((row, index) =>
            index === 0
              ? {
                  ...row,
                  seats: row.seats.map((seat, position) =>
                    position === 0
                      ? { ...seat, participantId: 'p1', name: 'Patry Yosima' }
                      : seat,
                  ),
                }
              : row,
          ),
        },
        plan.zones[1],
      ],
    }
    render(
      <AuthContext.Provider value={estado()}>
        <PlanPage plan={conOcupada} onRefresh={async () => {}} />
      </AuthContext.Provider>,
    )

    fireEvent.click(
      screen.getByRole('button', { name: 'Infantil, Fila 1, plaza 1, ocupada por Patry Yosima' }),
    )
    const aviso = screen.getByRole('status')
    expect(aviso.closest('section')).toBeNull()
    expect(aviso.closest('aside')).toBeTruthy()
  })

  it('aclara la leyenda del plano en el tema oscuro de Burjassot', () => {
    pintar(estado(), {
      ...plan,
      venue: { id: 'v2', name: 'Burjassot', slug: 'burjassot', sortOrder: 2 },
    })

    const leyenda = screen.getByText('Libre').closest('ul') as HTMLElement
    expect(leyenda.className).toContain('text-stone-300')
    expect(screen.getByText('* No fallero/a').className).toContain('text-stone-400')
  })

  it('escribe la plaza igual en el resumen y en los datos', () => {
    pintar()
    fireEvent.click(screen.getByRole('button', { name: 'Infantil, Fila 1, plaza 1, libre' }))
    expect(screen.getByText(/Infantil · Fila 1 · plaza 1/)).toBeTruthy()
  })
})
