// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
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
