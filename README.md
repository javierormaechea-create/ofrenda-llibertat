# Ofrenda de Flores · Falla Llibertat

Plataforma privada para repartir las plazas de las filas de la Ofrenda con un plano interactivo que se ve por zonas (una pestaña por zona) y, en el móvil, con una barra fija que resume la selección y permite continuar sin volver a subir. Los falleros eligen butaca, inscriben hasta cinco personas de su familia y confirman dos veces. La administración diseña las filas, reubica y corrige nombres, atiende las solicitudes de cambio, gestiona las cuentas y exporta el listado definitivo. Los administradores apuntan sin el tope de 5 (crean tantas inscripciones como grupos necesiten), mueven a cada persona eligiendo fila y plaza, y pueden quitarla de su puesto sin anular al resto. Un fallero solo puede liberar plazas de su propia inscripción; nunca las de otra cuenta. Hay un manual de uso dentro de la app, accesible desde el acceso y desde la cabecera, que se puede imprimir.

**Stack:** React + TypeScript + Vite + Tailwind en el navegador, **Supabase** (Postgres, Auth, RLS, Realtime) como única base de datos y **GitHub Pages** para publicar. Sin servidores propios y sin servicios de pago.

## Cómo se ejecuta

```bash
npm install
cp .env.example .env     # pega la URL y la anon key de tu proyecto Supabase
npm run dev
```

Sin credenciales la app arranca en **modo demo**: los datos viven en el navegador y no hace falta ningún servicio. Entra con cualquier email y contraseña; `admin@falla.test` abre el panel de administración. En ese modo un aviso fijo en la parte superior de todas las pantallas (también en el plano) recuerda que las plazas no se comparten entre dispositivos; desaparece solo cuando las variables de Supabase están definidas.

```bash
npm test        # 60 pruebas: núcleo contra Postgres real (PGlite) y pantallas clave
npm run build   # typecheck + build de producción
```

Las pruebas **no necesitan Docker**: PGlite es Postgres compilado a WebAssembly. El stack local completo (`supabase start`, con Auth y Realtime) sí exige un motor de contenedores compatible con la API de Docker, así que aquí no se usa: el esquema se carga en el SQL Editor. Tampoco se usa `pg_cron`: es un módulo aún en Beta que hay que activar por proyecto, y no hace falta porque las retenciones caducadas se limpian en cada reserva.

## Poner la base de datos en marcha

1. Crea un proyecto en [supabase.com](https://supabase.com) (plan gratuito).
2. Aplica el esquema, en este orden, desde el SQL Editor (o con `npx supabase db push` si tienes la CLI):
   - `supabase/migrations/0001_schema.sql` — tablas, vista del plano y RLS
   - `supabase/migrations/0002_functions.sql` — retención, confirmación y administración
   - `supabase/migrations/0003_allowlist.sql` y `0006_acceso.sql` — histórico: lista y solicitudes (los elimina `0008`)
   - `supabase/migrations/0004_layout_750.sql` — reparto real: 750 plazas en 150 filas de 5 (Infantil 150, Familias 200, Mujeres 200, Hombres 200)
   - `supabase/migrations/0005_filas_jcf.sql` — norma de la ofrenda: filas de 5 y, solo al final, una de 3 o 4
   - `supabase/migrations/0007_registro_abierto.sql` — quita el trigger que exigía estar en la lista
   - `supabase/migrations/0008_sin_lista.sql` — borra la lista y las solicitudes: el acceso es libre
   - `supabase/migrations/0012_edicion_siguiente.sql` — `admin_prepare_next_edition(year)`: copia el plano de la edición en curso en la del año pedido (750 plazas libres), la abre y cierra la anterior; solo admite una abierta a la vez
   - `supabase/seed.sql` — edición 2027 con las cuatro zonas y sus 750 plazas

   El reparto se puede cambiar después desde la pestaña *Plano* del panel (añadir filas, cambiar plazas por fila) sin volver a ejecutar migraciones. La base rechaza filas de menos de 3 o más de 5 plazas, y las de 3 o 4 solo se admiten como última fila de la zona.

   Para el año siguiente no hay que montar el plano otra vez: en la cabecera del panel, **Preparar edición N+1** llama a `admin_prepare_next_edition(N+1)`, que copia zonas, filas y las 750 plazas ya desbloqueadas, deja la nueva abierta y cierra la del año en curso. Las inscripciones antiguas se conservan en la base, pero «Mi inscripción» solo muestra la edición abierta.
3. Copia **Project URL** y **anon public key** en `.env` (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).
4. Regístrate en la app con tu correo —el registro está abierto, no hay que autorizar a nadie— y hazte administrador una sola vez:

   ```sql
   update public.profile set role = 'admin' where email = 'tu@email.com';
   ```

5. Para la recuperación de contraseña, conecta un SMTP propio en *Authentication → SMTP* (Brevo gratuito, 300 correos/día). El servidor de serie de Supabase solo envía al equipo del proyecto y dos correos por hora.
6. Google es opcional: credenciales en Google Cloud con redirect `https://<tu-proyecto>.supabase.co/auth/v1/callback` y activar el proveedor en Supabase. Cualquier cuenta de Google puede entrar.

## Cómo está protegido

- **Cuota de retenciones.** Cada cuenta puede retener como mucho `hold_limit_per_hour` veces por hora (5 por defecto, configurable en `edition`). Con retenciones de 10 minutos, renovar sin soltar las plazas exige 6 llamadas/hora: la sexta se rechaza con `LL429`, así que una butaca retenida acaba caducando.
- **El acceso es libre.** Cualquiera puede crear su cuenta con correo y contraseña o con Google: no hay lista de invitados ni solicitudes (`0008` borró la tabla y el trigger). El control está en la inscripción (una por cuenta, plazas verificadas, auditoría), no en el alta.
- **RLS en todas las tablas**: solo hay políticas de lectura. Ninguna tabla concede `INSERT/UPDATE/DELETE` a `anon` ni a `authenticated`.
- Toda escritura pasa por funciones `SECURITY DEFINER` (`hold_seats`, `confirm_inscription`, `admin_*`) que comprueban `auth.uid()` y el rol.
- La reserva es una transacción: `UNIQUE (participant.seat_id)` impide que dos personas ocupen la misma plaza, aunque lleguen en el mismo milisegundo.
- El rol nunca se lee de los metadatos del registro: nace `fallero` y solo lo cambia `admin_set_role`.
- La `anon key` es pública por diseño. La `service_role` no se usa en el navegador ni se guarda en el repositorio.

## Privacidad: lo que la política promete, hecho

- **Descargar mis datos.** `my_data()` devuelve la cuenta, la inscripción con sus personas, las solicitudes y la versión de consentimiento, y «Mi inscripción» lo baja como JSON. Es el derecho de acceso y portabilidad cubierto sin escribir a nadie.
- **Purga al año.** Una edición caduca el 31 de diciembre de su año más un año. Desde el panel (pestaña *Cuentas*) se comprueba cuánto se llevaría la purga y se aplica: borra integrantes y solicitudes de esas ediciones, deja el resguardo como estadística y anota la operación en la auditoría. No depende de `cron`.

## Estructura

```
supabase/migrations/   esquema, RLS y funciones transaccionales
supabase/seed.sql      edición 2027 con 750 plazas en cuatro zonas
src/lib/               tipos, cliente Supabase, backend y modo demo
src/plano/             plano SVG, flujo de inscripción y resguardo
src/mi/                consulta de la inscripción y solicitudes de cambio
src/admin/             panel de administración y exportación
scripts/password.mjs   pone una contraseña nueva sin correo (la comisión)
tests/sql.test.ts      pruebas del núcleo contra Postgres real
```

## Despliegue

La web publicada es <https://javierormaechea-create.github.io/ofrenda-llibertat/> y trabaja contra el proyecto Supabase `ldwuxloszrvmqfeotcim`. Cada push a `main` ejecuta las pruebas, compila y publica en GitHub Pages. Las dos variables ya están definidas en *Settings → Variables* del repositorio:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

Ambas son públicas. Si se borran, el sitio publicado vuelve a modo demo.

El esquema ya está aplicado. Para volver a aplicarlo o comprobarlo hace falta un token con permiso `database:write` en `secrets/supabase.token` (carpeta ignorada por git):

```bash
node scripts/aplicar-supabase.mjs         # migraciones + seed + comprobación
node scripts/sql.mjs "select count(*) from public.seat"
```

## Contraseña sin correo

En la pantalla de acceso ya no aparece «He olvidado mi contraseña»: sin correo configurado, ese enlace no llega a ninguna parte. La comisión hace esto:

```bash
node --env-file=.env scripts/password.mjs correo@ejemplo.com
```

Pone una contraseña nueva de 12 caracteres (sin letras que se confundan al dictarlas por teléfono), la imprime **una sola vez** y la anterior deja de valer. Comprobado de punta a punta con una cuenta temporal, ya borrada: alta, contraseña vieja válida (200), guion, contraseña nueva válida (200) y contraseña vieja rechazada (400).

El panel de Supabase (**Authentication → Users**) sirve para ver y borrar cuentas, y la documentación de *User Management* solo menciona eso; sus acciones de correo (recuperación, enlace mágico) necesitan SMTP. **No hay** ningún botón documentado para fijar una contraseña a mano, así que no se documenta: para eso está el guion, que usa la clave de servicio y nunca la imprime.

## Auditoría de extremo a extremo

`npm run auditoria` recorre contra el proyecto real lo que hace un fallero (alta, elegir plazas, retener, confirmar, «Mi inscripción», descargar sus datos, pedir un cambio, volver a entrar) y lo que hace la administración (listar, corregir, mover, bloquear, resolver, purgar, anular, inscribir a seis personas de una vez, apuntar a alguien sin correo, mover una de ellas y quitarla de su puesto), usando la clave anónima y las mismas llamadas que la web. Crea dos cuentas de prueba `auditoria.*@example.com`, comprueba 63 cosas y lo borra todo al terminar, incluida la inscripción del grupo grande. Entre ellas: que un fallero **no** puede quitar la plaza de otra cuenta y que sí puede liberar la suya, y —después de limpiar— que la base queda como al empezar: las comprobaciones finales comparan con el recuento tomado al inicio (delta cero), así que la auditoría sirve aunque ya haya falleros inscritos, y falla si la limpieza deja algo nuevo.

Para comprobar que esa detección funciona, `AUDITORIA_DEJAR_RETENCION=1 npm run auditoria` deja a propósito una retención de la cuenta admin: la pasada termina con un fallo en «sin retenciones nuevas (delta 0)» y retira la retención antes de salir. No se usa en una pasada normal. Necesita `.env` y `secrets/supabase.token`; no se ejecuta en CI para no ensuciar la base real.

`npm run auditoria:lectura` no crea nada: comprueba el estado y la configuración de Auth (SMTP, confirmación, captcha, límites) y avisa de lo que falte. Es la que se pasa en producción antes de abrir.

`npm run acceso:config` aplica de una vez el SMTP, el límite de correos, la confirmación de correo y las plantillas en español. Solo necesita `secrets/smtp.json` (host, puerto, usuario, clave, remitente y nombre); sin ese fichero avisa y no toca nada. Cuando el correo ya funcione, añade la variable del repositorio `VITE_RECUPERACION_CORREO=si` para que reaparezca «He olvidado mi contraseña»; sin ella el acceso avisa de que la contraseña la restablece la comisión, porque el mensaje no llegaría.

## Prueba de carga

`CARGA_PRODUCCION=1 node scripts/carga.mjs` (opcional `CARGA_FILAS` y `CARGA_CORREDORES`) crea cuentas de prueba, las mete todas a la vez, llena filas completas y lanza una carrera por la misma butaca. Al terminar borra cuentas, inscripciones, integrantes, retenciones y rastro de auditoría, y comprueba que quedan las 750 plazas libres y una sola cuenta. Nunca toca la cuenta de administración.

`CARGA_PRODUCCION=1 node --env-file=.env scripts/carga-realtime.mjs` añade la parte de Realtime: 30 confirmaciones simultáneas con oyentes autenticados al canal del plano y conexiones hasta el límite del plan (`CARGA_CONEXIONES`, por defecto 215). También limpia todo al terminar.

### Flujo completo contra el Supabase real

`FLUJO_PRODUCCION=1 node --env-file=.env scripts/prueba-flujo-real.mjs` recorre el flujo tal y como lo usa la app: alta pública, sesión y perfil, plano con RLS, retención de 10 minutos, intento de coger las mismas plazas desde otra cuenta, confirmación, reintento con la misma clave, «Mi inscripción» y etiquetas de plaza. Son 22 comprobaciones; al terminar borra cuentas, inscripciones, integrantes, retenciones y auditoría, y deja la secuencia de códigos como estaba, comparando la base con la foto inicial.

Medido el 1 de diciembre de 2026: Supabase Auth corta a **30 altas y 30 entradas cada 5 minutos por IP**; el resto recibe 429. Con 30 sesiones a la vez la base confirmó 150 plazas sin duplicados ni retenciones huérfanas (p95 de 5 s durante la tormenta de accesos, 0,3 s sin ella), y la carrera por una butaca dejó 1 ganador y 8 `seat_taken`. El primer límite no es Postgres: es el cortafuegos de Auth por IP.

## Vigilancia

`.github/workflows/vigilancia.yml` comprueba cada 10 minutos, sin tocar la app:

- que la web publicada responde y sirve el bundle,
- que el **alta** de un fallero funciona de verdad (crea una cuenta de sondeo y la borra siempre),
- que el **plano** carga con 750 plazas, 150 filas, 4 zonas y filas de 3 a 5 plazas (solo la última corta),
- la ocupación: inscritos, libres y retenciones caducadas.

No abre issues ni manda correos: el resultado queda en el **resumen del run** (Actions → Vigilancia). El workflow termina en verde aunque una comprobación falle, para no generar el correo de «run failed» cada diez minutos; si el script ni siquiera puede escribir el informe, el resumen lo dice. Usa el secreto `SUPABASE_SERVICE_ROLE_KEY` únicamente para borrar la cuenta de sondeo; la URL y la clave pública salen de las variables del repositorio.

En local: `node --env-file=.env scripts/vigilancia.mjs` (o `npm run vigilancia` con las variables cargadas); sale con código 1 si algo falla, para usarlo a mano. El cron de GitHub puede retrasarse unos minutos, y GitHub desactiva los workflows programados tras 60 días sin actividad en repos públicos: si dejan de verse ejecuciones, reactívalo en Actions.

## Copias de seguridad

`.github/workflows/latido.yml` hace cada madrugada una consulta de solo lectura a la base con la clave pública (las variables `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`, sin secretos nuevos): llama a `public.latido()`, que devuelve la hora del servidor y no expone ningún dato (la clave pública no tiene permiso para leer tablas, a propósito). No comprueba nada de la app: su único fin es que el plan gratuito de Supabase no pause el proyecto tras siete días sin actividad.

`.github/workflows/backup.yml` está preparado para hacer cada noche un `pg_dump` cifrado con `age` y un latido contra la base (el plan gratuito de Supabase pausa los proyectos tras siete días de inactividad). Mientras no estén los dos secretos, `SUPABASE_DB_URL` y `BACKUP_AGE_PUBLIC_KEY`, **no se ejecuta**: hoy no hay copias automáticas.

```bash
age-keygen -o clave.txt          # guarda la clave privada fuera del repositorio
grep 'public key' clave.txt      # ese valor va en BACKUP_AGE_PUBLIC_KEY
```
