import { supabaseConfigured } from '../lib/supabaseBackend'

/**
 * Aviso permanente de que no hay base de datos detrás.
 *
 * Se pinta en todas las pantallas (entrada, plano, resguardo, administración)
 * y queda pegado arriba al hacer scroll, porque el riesgo real es que alguien
 * mire el plano y dé por hecho que las plazas ocupadas son las de los demás.
 * En cuanto existan VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY desaparece solo.
 */
export function DemoNotice() {
  if (supabaseConfigured) return null

  return (
    <div
      role="status"
      className="no-print sticky top-0 z-50 border-b-2 border-amber-400 bg-amber-100 px-4 py-2 text-center text-xs leading-snug text-amber-950 sm:text-sm"
    >
      <strong>Modo demostración, sin base de datos.</strong> Las plazas{' '}
      <strong>no se comparten entre dispositivos</strong>: solo ves lo inscrito en este
      navegador y ninguna reserva es válida.
    </div>
  )
}
