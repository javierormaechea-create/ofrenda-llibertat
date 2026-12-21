// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { demoBackend } from '../src/lib/demoBackend'

const STORAGE = 'ofrenda-demo-v2'
const ADMIN = { id: 'u1', email: 'admin@falla.test', fullName: 'Comisión', password: 'secreta' }
const FALLERA = { id: 'u2', email: 'ana@example.com', fullName: 'Ana Pérez', password: 'secreta' }

const inscripcion = {
  id: 'i1',
  code: 'LLI-2027-0001',
  createdAt: '2026-12-01T10:00:00.000Z',
  status: 'confirmed' as const,
  reviewFlag: false,
  assisted: false,
  userEmail: FALLERA.email,
  userName: FALLERA.fullName,
  zoneName: 'Carros',
  people: [
    {
      id: 'p1',
      seatId: 'plaza-valencia-carros-1-1',
      firstName: 'Ana',
      lastName1: 'Pérez',
      lastName2: '',
      name: 'Ana Pérez',
      seatLabel: 'Fila 1 · plaza 1',
    },
  ],
}

function sembrar(extra: Record<string, unknown> = {}) {
  localStorage.setItem(
    STORAGE,
    JSON.stringify({
      users: [ADMIN, FALLERA],
      currentUserId: ADMIN.id,
      roles: { [ADMIN.id]: 'admin' },
      taken: {
        'plaza-valencia-carros-1-1': {
          name: FALLERA.fullName,
          email: FALLERA.email,
          participantId: 'p1',
        },
      },
      inscriptions: [inscripcion],
      requests: [
        {
          id: 'r1',
          inscriptionCode: 'LLI-2027-0001',
          userName: FALLERA.fullName,
          userEmail: FALLERA.email,
          message: 'Quiero cambiar un apellido',
          status: 'open',
          createdAt: '2026-12-01T10:00:00.000Z',
          resolvedAt: null,
        },
      ],
      ...extra,
    }),
  )
}

const libres = async () => {
  const plan = await demoBackend.loadPlan()
  return plan.zones
    .flatMap((zone) => zone.rows.flatMap((row) => row.seats))
    .filter((seat) => !seat.participantId && !seat.blocked).length
}

beforeEach(() => sembrar())

describe('Eliminar una cuenta desde el panel', () => {
  it('la borra con su inscripción y deja la plaza libre', async () => {
    expect(await libres()).toBe(439)

    await demoBackend.adminDeleteUser(FALLERA.id)

    const cuentas = await demoBackend.adminListUsers()
    expect(cuentas.map((c) => c.email)).toEqual([ADMIN.email])
    expect(await demoBackend.adminListRequests()).toHaveLength(0)
    expect(await libres()).toBe(440)
  })

  it('no deja eliminar la propia cuenta', async () => {
    await expect(demoBackend.adminDeleteUser(ADMIN.id)).rejects.toThrow(/propia cuenta/)
    expect(await demoBackend.adminListUsers()).toHaveLength(2)
  })

  it('no deja quedarse sin ninguna administradora', async () => {
    // La única administradora es la cuenta que se quiere borrar (el modo demo
    // guarda los roles por correo).
    sembrar({ roles: { [ADMIN.email]: 'fallero', [FALLERA.email]: 'admin' } })

    await expect(demoBackend.adminDeleteUser(FALLERA.id)).rejects.toThrow(/administrador/)
    expect(await demoBackend.adminListUsers()).toHaveLength(2)
  })

  it('avisa si la cuenta ya no existe', async () => {
    await expect(demoBackend.adminDeleteUser('no-existe')).rejects.toThrow(/no existe/)
  })
})
