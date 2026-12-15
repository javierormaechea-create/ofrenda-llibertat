/** Descarga las filas como CSV que abre bien Excel en español: punto y coma, BOM y saltos de Windows. */
export function descargarCsv(filas: string[][], nombre: string): void {
  const csv = filas
    .map((fila) => fila.map((celda) => `"${celda.replace(/"/g, '""')}"`).join(';'))
    .join('\r\n')
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' })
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
