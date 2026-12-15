/**
 * Correo de contacto de la comisión para la política de privacidad.
 * PENDIENTE DE RELLENAR: escribe aquí una dirección que controle la comisión.
 * Mientras esté vacío, la política muestra «pendiente de completar por la comisión».
 */
export const CORREO_CONTACTO = ''

/**
 * Política de privacidad. Texto mínimo y honesto: quién trata los datos, para
 * qué, con qué base legal, cuánto se conservan y cómo ejercer los derechos.
 */
export function Privacidad({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-stone-900/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="privacidad-titulo"
        className="my-8 w-full max-w-2xl rounded-2xl bg-white p-6 shadow-xl"
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id="privacidad-titulo" className="text-lg font-bold text-stone-900">
            Política de privacidad
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-2 py-1 text-stone-400 hover:text-stone-700"
            aria-label="Cerrar"
          >
            ✕
          </button>
        </div>

        <div className="mt-4 space-y-4 text-sm leading-relaxed text-stone-700">
          <p className="text-xs text-stone-500">Versión 1 · 1 de diciembre de 2026</p>

          <section>
            <h3 className="font-semibold text-stone-900">Quién trata tus datos</h3>
            <p>
              La comisión de la Falla Llibertat, como responsable del tratamiento, para
              organizar el reparto de plazas de la Ofrenda de Flores. Correo de contacto:{' '}
              {CORREO_CONTACTO ? (
                <a
                  href={`mailto:${CORREO_CONTACTO}`}
                  className="underline underline-offset-2 hover:text-stone-600"
                >
                  {CORREO_CONTACTO}
                </a>
              ) : (
                <em className="text-stone-500">pendiente de completar por la comisión</em>
              )}.
            </p>
          </section>

          <section>
            <h3 className="font-semibold text-stone-900">Qué datos y para qué</h3>
            <p>
              Nombre, apellidos y correo electrónico. Se usan únicamente para asignar plazas e
              identificar a cada persona en el desfile. No se recoge DNI, fecha de nacimiento,
              sexo ni teléfono. No hay publicidad, analítica de terceros ni cesión de datos a
              nadie.
            </p>
          </section>

          <section>
            <h3 className="font-semibold text-stone-900">Base legal y consentimiento</h3>
            <p>
              La base es tu consentimiento, que das al crear la cuenta y que queda registrado
              con la fecha y la versión de este documento. Si inscribes a menores, declaras
              ser su padre, madre o tutor legal y asumes su representación.
            </p>
          </section>

          <section>
            <h3 className="font-semibold text-stone-900">Quién puede verlo</h3>
            <p>
              Los datos son visibles solo para las personas con cuenta en la aplicación
              (nombre y apellidos, para identificar las plazas ocupadas) y para la
              administración de la comisión. Cada fallero solo puede modificar su propia
              inscripción. La web no se indexa en buscadores y no hay acceso sin sesión.
            </p>
          </section>

          <section>
            <h3 className="font-semibold text-stone-900">Dónde se guardan</h3>
            <p>
              En Supabase (base de datos y autenticación), alojado en la Unión Europea, que actúa
              como encargado del tratamiento. GitHub solo aloja el código y la web: no contiene
              datos personales.
            </p>
          </section>

          <section>
            <h3 className="font-semibold text-stone-900">Cuánto tiempo</h3>
            <p>
              Mientras dure la edición de la Ofrenda y hasta un año después, para atender
              reclamaciones y preparar la edición siguiente. Cumplido ese plazo, la comisión lanza
              la purga a mano desde el panel de administración: no es automática. Esa purga borra
              los nombres, las solicitudes y el rastro de movimientos de esa edición, y solo deja
              la anotación de que se hizo, sin ningún dato personal.
            </p>
          </section>

          <section>
            <h3 className="font-semibold text-stone-900">Tus derechos</h3>
            <p>
              Puedes consultar tus datos en «Mi inscripción» y solicitar su rectificación o
              supresión escribiendo a la comisión. También puedes reclamar ante la Agencia
              Española de Protección de Datos.
            </p>
          </section>

          <p className="rounded-lg bg-stone-50 px-3 py-2 text-xs text-stone-600">
            Desde tu cuenta puedes liberar plazas de tu propia inscripción. Cambiar una plaza por
            otra o corregir un nombre lo hace la organización, que deja constancia de cada
            cambio. Es una medida para que nadie pierda su plaza por error.
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-5 w-full rounded-lg bg-[#8a1c2b] px-4 py-2.5 font-semibold text-white hover:bg-[#6b1421]"
        >
          Entendido
        </button>
      </div>
    </div>
  )
}
