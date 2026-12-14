/**
 * Manual de uso dentro de la propia aplicación: lo que necesita un fallero para
 * inscribirse y lo que necesita la comisión para llevar el plano. Se puede
 * imprimir y repartir en la falla.
 */
export function Manual({ onClose }: { onClose: () => void }) {
  return (
    <div className="min-h-screen bg-stone-50">
      <header className="border-b border-stone-200 bg-white no-print">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <div>
            <p className="text-sm font-semibold text-stone-900">Manual de uso</p>
            <p className="text-xs text-stone-500">Ofrenda de Flores · Falla Llibertat</p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm font-medium text-stone-700"
            >
              Imprimir
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-[#8a1c2b] px-3 py-1.5 text-sm font-semibold text-white"
            >
              Volver
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-8 px-4 py-8 text-sm leading-relaxed text-stone-700">
        <section>
          <h1 className="text-2xl font-bold text-stone-900">Cómo inscribirse en la Ofrenda</h1>
          <p className="mt-2">
            La inscripción se hace desde el móvil o el ordenador, en unos cinco minutos. No hace
            falta invitación: cualquier persona de la falla puede crear su cuenta y apuntarse.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-bold text-stone-900">Antes de entrar: las normas</h2>
          <p className="mt-2">
            La pantalla de acceso enseña las normas de la Ofrenda <strong>antes de tener
            cuenta</strong>, con los datos de la edición que está abierta: cuántas plazas puede
            coger cada inscripción y si todas tienen que ser de la misma zona. Esos dos valores se
            leen de la base; si no se pueden leer, se ven el resto de normas y no se inventan. En
            el móvil se pueden plegar con <strong>Ocultar</strong> para llegar antes al formulario.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-bold text-stone-900">1. Crear la cuenta</h2>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5">
            <li>
              Pulsa <strong>Crear cuenta</strong> y escribe tu nombre y apellidos, tu email y una
              contraseña de al menos 6 caracteres.
            </li>
            <li>
              También puedes entrar con <strong>Continuar con Google</strong>: si es la primera
              vez, la cuenta se crea sola con tu correo de Google.
            </li>
            <li>Si ya tienes cuenta, entra con tu email y contraseña.</li>
            <li>
              ¿Has olvidado la contraseña? Escribe tu email y pulsa{' '}
              <strong>He olvidado mi contraseña</strong>: si el correo de la falla está
              configurado, te llega un enlace para poner otra; si no te llega, avisa a la
              comisión.
            </li>
          </ol>
        </section>

        <section>
          <h2 className="text-lg font-bold text-stone-900">2. Elegir las plazas</h2>
          <ul className="mt-2 list-disc space-y-1.5 pl-5">
            <li>
              El plano se ve por zonas: Infantil, Familias, Mujeres y Hombres. Elige la zona en
              las pestañas de arriba y toca una plaza libre para seleccionarla; vuelve a tocarla
              para quitarla.
            </li>
            <li>
              Todas las plazas de una misma inscripción tienen que ser de la <strong>misma
              zona</strong>. Puedes elegir butacas sueltas; si quieres que la familia desfile
              junta, elige plazas consecutivas de la misma fila.
            </li>
            <li>
              Abre <strong>«Quién está apuntado»</strong> y busca por nombre, fila o plaza: al
              tocar un resultado, el plano salta a esa butaca y la deja marcada.
            </li>
            <li>
              Si tocas una <strong>plaza ocupada</strong>, se abre esa lista con la fila de esa
              persona a la vista y resaltada (si un filtro la ocultaba, se quita el filtro).
            </li>
            <li>
              El tope lo fija la edición, habitualmente <strong>5 plazas por inscripción</strong>.
              Si sois más, habla con la comisión: puede apuntar al resto en una inscripción
              aparte. No se añaden personas a tu inscripción una vez confirmada.
            </li>
            <li>
              Si no tienes correo electrónico, pide a la comisión que te apunte: te entregará un
              resguardo con tu código. Esa inscripción no tendrá cuenta, así que no aparecerá en
              «Mi inscripción»: los cambios se piden a la comisión con el código.
            </li>
            <li>
              En el móvil, cuando tengas plazas elegidas, una barra fija abajo te recuerda
              cuántas llevas y te deja seguir sin volver a subir.
            </li>
            <li>
              Las plazas elegidas quedan <strong>retenidas 10 minutos</strong>. Si se agota el
              tiempo, se liberan solas: vuelve a elegir las mismas plazas y los nombres que ya
              habías escrito se recuperan mientras no cierres la página.
            </li>
            <li>
              Si alguien ocupa una plaza justo antes que tú, el plano se actualiza y te avisa para
              que elijas otra.
            </li>
          </ul>
        </section>

        <section>
          <h2 className="text-lg font-bold text-stone-900">3. Datos de los integrantes</h2>
          <p className="mt-2">
            Pulsa <strong>Continuar</strong> y rellena el nombre y los apellidos de cada persona,
            una por plaza. El primer nombre es el de la persona que presenta la inscripción. Los
            nombres se ven en el plano (cualquiera con cuenta puede consultar a quién pertenece
            una plaza ocupada), en tu resguardo y en los listados de la comisión, así que
            revísalos bien.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-bold text-stone-900">4. Revisar y confirmar</h2>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5">
            <li>Comprueba zona, fila, plaza y nombres en la pantalla de revisión.</li>
            <li>Marca la casilla de que los has revisado y pulsa <strong>Confirmar inscripción</strong>.</li>
            <li>
              Verás un resguardo con un código del tipo <strong>LLI-2027-0001</strong>. Guárdalo o
              haz una captura: es tu justificante.
            </li>
            <li>La confirmación se puede hacer una sola vez; si algo no cuadra, pide un cambio.</li>
          </ol>
        </section>

        <section>
          <h2 className="text-lg font-bold text-stone-900">5. Mi inscripción</h2>
          <ul className="mt-2 list-disc space-y-1.5 pl-5">
            <li>En la pestaña <strong>Mi inscripción</strong> ves tu resguardo y las plazas.</li>
            <li>
              Desde ahí puedes <strong>descargar tus datos</strong> (derecho de acceso) y{' '}
              <strong>pedir un cambio</strong> a la comisión: un nombre mal escrito, una plaza que
              hay que mover, una baja.
            </li>
            <li>
              La comisión la revisa y la marca <strong>resuelta o rechazada</strong>; tú ves el
              estado en «Tus solicitudes», en esta misma pestaña.
            </li>
            <li>
              Puedes <strong>quitar a una persona de tu propia inscripción</strong>: su plaza
              queda libre. Nunca puedes tocar plazas de otra cuenta; solo la comisión puede
              hacerlo.
            </li>
          </ul>
        </section>

        <section className="rounded-xl border border-stone-200 bg-white p-4">
          <h2 className="text-lg font-bold text-stone-900">Para la comisión</h2>
          <p className="mt-1 text-xs text-stone-500">
            Esta parte está escrita para la comisión, pero el manual es público: cualquiera puede
            leerla. Lo que solo ve un administrador son las pantallas de administración.
          </p>

          <h3 className="mt-4 font-semibold text-stone-900">Plano</h3>
          <ul className="mt-1 list-disc space-y-1.5 pl-5">
            <li>
              <strong>Añadir fila</strong>: elige zona y plazas (5; solo la última fila puede
              tener 3 o 4, según la norma de la ofrenda).
            </li>
            <li>
              <strong>− / +</strong> quita o añade una plaza a una fila. Solo se puede quitar la
              última y si está libre; si está ocupada, mueve antes a esa persona.
            </li>
            <li>
              <strong>✕</strong> elimina una fila entera, solo si está vacía.
            </li>
            <li>
              <strong>Modo bloquear plazas</strong>: toca una plaza para reservarla (Fallera Mayor,
              organización…) y escribe el motivo. Vuelve a tocarla para desbloquearla.
            </li>
            <li>El plano se actualiza solo cuando alguien reserva, bloquea una plaza o confirma.</li>
          </ul>

          <h3 className="mt-4 font-semibold text-stone-900">Apuntar a alguien sin correo</h3>
          <p className="mt-1">
            En la pestaña <strong>Plano</strong>, marca <strong>«Apuntar sin correo»</strong> antes
            de elegir las plazas. Esa inscripción no crea cuenta ni pide email: solo los nombres
            de los integrantes, como cualquier otra. Al confirmar se genera su <strong>resguardo
            con código</strong>, que se imprime o se guarda y se entrega al titular.
          </p>
          <p className="mt-1">
            En <strong>Inscripciones</strong> aparece como «Sin correo · apuntada por la comisión» y
            se gestiona igual que las demás: mover, corregir nombres, quitar a alguien o anularla.
            La persona no puede entrar en «Mi inscripción»; cualquier cambio lo hace la comisión.
          </p>

          <h3 className="mt-4 font-semibold text-stone-900">Mover a una persona</h3>
          <p className="mt-1">
            En <strong>Inscripciones</strong>, junto a cada nombre, pulsa <strong>Mover</strong>.
            Aparece la pregunta <em>«¿Dónde lo quieres asignar?»</em>: eliges fila, ves las plazas
            libres numeradas, tocas la nueva y se muestra el destino antes de confirmar. El cambio
            queda registrado y la plaza anterior queda libre.
          </p>

          <h3 className="mt-4 font-semibold text-stone-900">Quitar a una persona de su plaza</h3>
          <p className="mt-1">
            Este botón <strong>solo existe en el panel de administración</strong>: un fallero no
            lo ve y no puede quitar plazas de otras cuentas (las suyas sí, desde «Mi
            inscripción»). Pulsa <strong>Quitar</strong> junto al nombre y la plaza queda libre
            sin tocar al resto de la inscripción. Si era la última persona, la inscripción pasa
            a anulada. Para deshacer una inscripción entera, usa <strong>Anular</strong>.
          </p>

          <h3 className="mt-4 font-semibold text-stone-900">La Ofrenda del año que viene</h3>
          <p className="mt-1">
            Arriba en el panel, <strong>Preparar edición 2028</strong> cierra la de este año y
            crea la siguiente con el mismo plano: las cuatro zonas, las 150 filas y las 750
            plazas, todas libres y abiertas. Las inscripciones de este año no se borran, pero
            dejan de verse en «Mi inscripción», porque esa pantalla muestra siempre la edición
            en curso. Después puedes añadir o quitar filas como cualquier otro año, y cerrar o
            reabrir las inscripciones cuando quieras.
          </p>

          <h3 className="mt-4 font-semibold text-stone-900">Solicitudes, cuentas y datos</h3>
          <ul className="mt-1 list-disc space-y-1.5 pl-5">
            <li>
              <strong>Solicitudes</strong>: lo que piden los falleros; se marca resuelta o
              rechazada y ellos lo ven al momento.
            </li>
            <li>
              <strong>Cuentas</strong>: se puede hacer administrador a otro miembro, desactivar
              una cuenta (no puede reservar ni confirmar, pero conserva su inscripción) y ver el
              rol de cada uno.
            </li>
            <li>
              <strong>Eliminar una cuenta</strong>: para una petición de supresión. Borra la
              cuenta, su perfil, sus peticiones y sus inscripciones (las plazas quedan libres);
              en la auditoría solo queda la fecha y cuántas inscripciones tenía, sin nombres ni
              correos. No se puede eliminar la propia cuenta ni dejar la comisión sin ninguna
              administradora activa, y no se puede deshacer.
            </li>
            <li>
              <strong>Filas apartadas</strong>: en la pestaña «Plano», cada fila tiene un
              desplegable para apartarla para la familia de la Fallera Mayor, la Fallera
              Infantil, el Presidente Infantil o los Presidentes (o escribir otra). Los falleros
              no pueden coger esas plazas y ven para quién son; la comisión sí puede sentar en
              ellas. Se quita eligiendo «Sin reserva».
            </li>
            <li>
              <strong>Imprimir plano</strong>: abre un cuadernillo A4 dividido por zonas, con el
              nombre de quien ocupa cada plaza. Antes de imprimir se elige qué zonas entran, si
              salen los nombres, A4 vertical u horizontal y cuántas filas por hoja (menos filas,
              letra más grande); se recuerda para la próxima vez. Las zonas guardadas que ya no
              existen en la edición en curso se descartan: si no queda ninguna, se imprimen
              todas.
            </li>
            <li>
              <strong>Exportar CSV</strong>: listado por plazas para imprimir o para la Junta.
            </li>
            <li>
              <strong>Purga</strong>: «Comprobar» no borra nada; «Purgar» elimina nombres,
              solicitudes y el rastro de esas ediciones con más de un año, como dice la política de
              privacidad. La lanza la comisión a mano desde el panel, con el botón «Purgar ahora»:
              no es automática.
            </li>
            <li>Todas las acciones de la comisión quedan en la auditoría interna.</li>
          </ul>
        </section>

        <section>
          <h2 className="text-lg font-bold text-stone-900">Privacidad</h2>
          <p className="mt-2">
            Solo se guardan nombre, apellidos y email para organizar la Ofrenda. Los nombres se
            conservan hasta un año después de la Ofrenda y después la comisión lanza la purga a
            mano desde el panel; hasta que lo haga, siguen guardados. Puedes
            descargar tus datos desde «Mi inscripción». El detalle está en la política de
            privacidad.
          </p>
        </section>
      </main>
    </div>
  )
}
