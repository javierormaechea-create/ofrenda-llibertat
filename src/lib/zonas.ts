/** El bloque actual de una persona, sacado de su etiqueta de plaza. */
export function zonaDePersona(
  person: { seatLabel: string },
  reserva = '',
): string {
  const partes = person.seatLabel.split(' · ')
  const zona = partes.length >= 3 ? partes[0].trim() : ''
  return zona || reserva
}

/** Bloques distintos que ocupan ahora las personas de una inscripción. */
export function zonasDePersonas(
  people: Array<{ seatLabel: string }>,
  reserva = '',
): string[] {
  const zonas = [...new Set(people.map((person) => zonaDePersona(person)).filter(Boolean))]
  if (zonas.length > 0) return zonas
  return reserva ? [reserva] : []
}
