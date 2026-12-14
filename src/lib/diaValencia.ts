/**
 * El día de Valencia (Europe/Madrid) de una fecha, como AAAA-MM-DD.
 * Es el día que usan la auditoría y la purga: no el de UTC.
 */
export function diaDeValencia(fecha: Date | string = new Date()) {
  const partes = new Intl.DateTimeFormat('es-ES', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(fecha))
  const valor = (tipo: string) => partes.find((parte) => parte.type === tipo)?.value ?? ''
  return `${valor('year')}-${valor('month')}-${valor('day')}`
}
