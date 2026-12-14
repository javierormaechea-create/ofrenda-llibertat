import { describe, expect, it } from 'vitest'
import { diaDeValencia } from '../src/lib/diaValencia'

describe('el día de Valencia', () => {
  it('cambia de día a medianoche en Valencia, no en UTC', () => {
    // Las 23:30 UTC del 31 de diciembre ya son el 1 de enero en Valencia.
    expect(diaDeValencia(new Date(Date.UTC(2026, 11, 31, 23, 30)))).toBe('2027-01-01')
  })

  it('en verano cambia de día a las 22:00 UTC', () => {
    expect(diaDeValencia(new Date(Date.UTC(2026, 5, 30, 22, 30)))).toBe('2026-07-01')
  })

  it('acepta la fecha como texto ISO, como viene del rastro', () => {
    expect(diaDeValencia('2026-01-01T00:30:00.000Z')).toBe('2026-01-01')
  })
})
