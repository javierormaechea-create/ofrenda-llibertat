import { describe, expect, it } from 'vitest'
import {
  diaDeValencia,
  fechaDeValencia,
  fechaLargaDeValencia,
  horaDeValencia,
} from '../src/lib/diaValencia'

describe('el día de Valencia', () => {
  it('cambia de día a medianoche en Valencia, no en UTC', () => {
    // Las 23:30 UTC del 31 de diciembre ya son el 1 de enero en Valencia.
    expect(diaDeValencia(new Date(Date.UTC(2026, 11, 31, 23, 30)))).toBe('2027-01-01')
  })

  it('la hora sale en Valencia, así que cuadra con el filtro del día', () => {
    // Las 23:30 UTC del 2 de diciembre son las 00:30 del día 3 en Valencia.
    const texto = horaDeValencia('2026-12-02T23:30:00Z')

    expect(texto).toContain('03/12/2026')
    expect(texto).toContain('00:30')
  })

  it('la fecha suelta también es de Valencia', () => {
    expect(fechaDeValencia('2026-12-02T23:30:00Z')).toBe('03/12/2026')
    expect(fechaLargaDeValencia('2026-12-02T23:30:00Z')).toBe('03 de diciembre de 2026')
  })

  it('en verano cambia de día a las 22:00 UTC', () => {
    expect(diaDeValencia(new Date(Date.UTC(2026, 5, 30, 22, 30)))).toBe('2026-07-01')
  })
})
