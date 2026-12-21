import type { AdminInscription, Plan, VenueInfo } from './types'

/** Las dos ofrendas de la edición, con Valencia primero. */
export const OFRENDAS_POR_DEFECTO: VenueInfo[] = [
  { id: 'valencia', name: 'Valencia', slug: 'valencia', sortOrder: 1 },
  { id: 'burjassot', name: 'Burjassot', slug: 'burjassot', sortOrder: 2 },
]

export function ofrendasDelPlan(plan: Pick<Plan, 'venues'>): VenueInfo[] {
  return plan.venues?.length ? plan.venues : OFRENDAS_POR_DEFECTO
}

export function slugDeOfrenda(
  inscripcion: Pick<AdminInscription, 'venueSlug' | 'venueName'>,
): string {
  return (
    inscripcion.venueSlug ??
    (inscripcion.venueName?.toLowerCase() === 'burjassot' ? 'burjassot' : 'valencia')
  )
}
