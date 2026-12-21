// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Manual } from '../src/manual/Manual'

afterEach(cleanup)

/**
 * El manual «dice la verdad» también en lo que no toca la base: si una
 * pantalla cambia, el texto tiene que contarlo. No se comparan frases enteras
 * (cambiarían con cualquier retoque), solo que siga explicando cada cosa.
 */
describe('Manual de uso', () => {
  it('cuenta lo que hace la app: normas antes de entrar, buscador y plano, plaza ocupada e impresión', () => {
    render(<Manual onClose={() => undefined} />)
    const texto = (document.body.textContent ?? '').replace(/\s+/g, ' ')

    expect(screen.getByRole('heading', { name: 'Antes de entrar: las normas' })).toBeTruthy()
    expect(texto).toMatch(/normas de la Ofrenda antes de tener cuenta/i)
    expect(texto).toMatch(/leen de la base/i)

    expect(texto).toMatch(/Quién está apuntado/)
    expect(texto).toMatch(/busca por nombre, fila o plaza/i)
    expect(texto).toMatch(/el plano salta a esa butaca/i)

    expect(texto).toMatch(/tocas una plaza ocupada/i)
    expect(texto).toMatch(/su nombre sale flotando encima/i)
    expect(texto).toMatch(/sin llevarte al final de la página/i)

    expect(texto).toMatch(/zonas guardadas que ya no existen/i)
    expect(texto).toMatch(/se descartan/i)

    expect(texto).toMatch(/pestaña Resumen/i)
    expect(texto).toMatch(/ocupadas, libres y el total por ofrenda y bloque/i)
    expect(texto).toMatch(/Filtro por ofrenda/i)
    expect(texto).toMatch(/se aplica al exportar el CSV/i)
  })
})
