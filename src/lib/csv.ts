/** CSV que abre bien Excel en español: punto y coma, BOM y saltos de Windows. */
export function filasACsv(filas: string[][]): string {
  return filas
    .map((fila) => fila.map((celda) => `"${celda.replace(/"/g, '""')}"`).join(';'))
    .join('\r\n')
}

/** Descarga las filas como CSV con el nombre indicado. */
export function descargarCsv(filas: string[][], nombre: string): void {
  const blob = new Blob([`\uFEFF${filasACsv(filas)}`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = nombre
  // El enlace tiene que estar en el documento y la URL no se puede revocar
  // en el mismo instante: en varios navegadores eso cancela la descarga.
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}
