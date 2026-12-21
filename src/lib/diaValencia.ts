/**
 * Las fechas de la Ofrenda van por días de Valencia (Europe/Madrid). El
 * formateador se crea una vez: la auditoría pinta cientos de líneas.
 */

/** El sueco escribe la fecha como AAAA-MM-DD, que es como se compara. */
const SOLO_DIA = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' })

/** La fecha sin hora: dd/mm/aaaa. */
const FECHA = new Intl.DateTimeFormat('es-ES', {
  timeZone: 'Europe/Madrid',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
})

/** La fecha con el mes escrito: 03 de diciembre de 2026. */
const FECHA_LARGA = new Intl.DateTimeFormat('es-ES', {
  timeZone: 'Europe/Madrid',
  day: '2-digit',
  month: 'long',
  year: 'numeric',
})

/** Se lee con los filtros: un movimiento de las 00:30 es del día siguiente. */
const CON_HORA = new Intl.DateTimeFormat('es-ES', {
  timeZone: 'Europe/Madrid',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

/** El día de Valencia de una fecha, como AAAA-MM-DD. */
export const diaDeValencia = (fecha: Date | string = new Date()) =>
  SOLO_DIA.format(new Date(fecha))

/** La fecha en Valencia, como dd/mm/aaaa. */
export const fechaDeValencia = (fecha: Date | string) => FECHA.format(new Date(fecha))

/** La fecha en Valencia con el mes escrito. */
export const fechaLargaDeValencia = (fecha: Date | string) =>
  FECHA_LARGA.format(new Date(fecha))

/** El día y la hora en Valencia, como dd/mm/aaaa, hh:mm:ss. */
export const horaDeValencia = (fecha: Date | string) => CON_HORA.format(new Date(fecha))

/** La hora en Valencia, como hh:mm. */
const HORA_CORTA = new Intl.DateTimeFormat('es-ES', {
  timeZone: 'Europe/Madrid',
  hour: '2-digit',
  minute: '2-digit',
})

export const horaCortaDeValencia = (fecha: Date | string) => HORA_CORTA.format(new Date(fecha))

/** El valor para un input datetime-local, en la hora de Valencia. */
const LOCAL_VALENCIA = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Madrid',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export const valorLocalDeValencia = (fecha: Date | string) =>
  LOCAL_VALENCIA.format(new Date(fecha)).replace(' ', 'T')

function marcaLocal(valor: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(valor)
  if (!m) return null
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0))
}

/**
 * El instante UTC de un valor datetime-local leído en la hora de Valencia.
 * El navegador puede estar en otra zona: no se usa `new Date(valor)` a secas.
 */
export const instanteDeValencia = (valorLocal: string): Date | null => {
  const objetivo = marcaLocal(valorLocal)
  if (objetivo === null) return null
  let ts = objetivo
  // En el cambio de hora el desfase puede variar; dos pasadas lo estabilizan.
  for (let i = 0; i < 2; i += 1) {
    const visto = marcaLocal(valorLocalDeValencia(new Date(ts)))
    if (visto === null) return null
    ts += objetivo - visto
  }
  return new Date(ts)
}
