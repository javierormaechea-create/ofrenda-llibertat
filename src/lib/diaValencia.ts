/**
 * El día de Valencia (Europe/Madrid) de una fecha, como AAAA-MM-DD.
 * El sueco escribe la fecha así, de modo que el formateador ya da la forma
 * que gastan la auditoría y la purga, sin unir partes a mano.
 */
export function diaDeValencia(fecha: Date | string = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date(fecha))
}
