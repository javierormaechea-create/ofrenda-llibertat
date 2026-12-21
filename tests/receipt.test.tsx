// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Receipt } from '../src/plano/Receipt'
import type { Plan } from '../src/lib/types'

const plan = { edition: { title: 'Ofrenda de Flores 2027' }, zones: [] } as unknown as Plan

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('fecha el resguardo con el día de Valencia, no con el del navegador', () => {
  vi.useFakeTimers()
  // Las 23:30 UTC del 2 de diciembre ya son el día 3 en Valencia.
  vi.setSystemTime(new Date('2026-12-02T23:30:00Z'))

  render(
    <Receipt
      code="LLI-2027-0001"
      people={[]}
      plan={plan}
      onDone={() => {}}
      onRefresh={async () => {}}
    />,
  )

  expect(screen.getByText(/03 de diciembre de 2026/)).toBeTruthy()
})

it('junta el asterisco al no fallero, muestra la leyenda y el botón de la otra ofrenda', () => {
  const onGoOther = vi.fn()
  render(
    <Receipt
      code="LLI-2027-0001"
      people={[
        {
          seatId: 's1',
          firstName: 'Ana',
          lastName1: 'Pérez',
          lastName2: '',
          isHolder: true,
          isFallero: false,
        },
        {
          seatId: 's2',
          firstName: 'Luis',
          lastName1: 'Ferrer',
          lastName2: '',
          isHolder: false,
          isFallero: true,
        },
      ]}
      plan={plan}
      venueName="Valencia"
      otherVenueName="Burjassot"
      onGoOther={onGoOther}
      onDone={() => {}}
      onRefresh={async () => {}}
    />,
  )

  const celdas = screen.getAllByRole('cell')
  const personaNoFallera = celdas.find((celda) => celda.textContent?.includes('Ana Pérez'))
  expect(personaNoFallera).toBeTruthy()
  // Espacio no separable: el asterisco no puede caer solo en otra línea.
  expect(personaNoFallera?.textContent).toContain('Ana Pérez\u00a0*')
  expect(personaNoFallera?.textContent).not.toContain('Ana Pérez *')
  expect(within(personaNoFallera as HTMLElement).getByLabelText('no fallero/a').textContent).toBe(
    '\u00a0*',
  )

  const personaFallera = celdas.find((celda) => celda.textContent?.includes('Luis Ferrer'))
  expect(personaFallera?.textContent).toBe('Luis Ferrer')

  expect(screen.getByText('* No fallero/a')).toBeTruthy()

  const botonOtraOfrenda = screen.getByRole('button', {
    name: '¿Quieres apuntarte a Burjassot?',
  })
  fireEvent.click(botonOtraOfrenda)
  expect(onGoOther).toHaveBeenCalledTimes(1)
})
