/**
 * El día de Valencia (Europe/Madrid) de una fecha, como AAAA-MM-DD.
 * El sueco escribe la fecha así, de modo que el formateador ya da la forma
 * que gastan la auditoría y la purga, sin unir partes a mano.
 */
export function diaDeValencia(fecha: Date | string = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date(fecha))
}

/**
 * El día y la hora en Valencia, para leerlos con los filtros, que van por días
 * de allí. Con la zona del navegador, un movimiento de las 00:30 podía salir
 * como del día anterior.
 */
export function horaDeValencia(fecha: Date | string) {
  return new Intl.DateTimeFormat('es-ES', {
    timeZone: 'Europe/Madrid',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(fecha))
}
