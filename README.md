# Ofrenda de Flores · Falla Llibertat

Plataforma privada para repartir las plazas de las filas de la Ofrenda con un plano interactivo que se ve por bloques (una pestaña por bloque) y, en el móvil, con una barra fija que resume la selección y permite continuar sin volver a subir. Hay dos ofrendas, **Valencia** y **Burjassot**, con el mismo selector visible arriba y las mismas cuentas y administradores. Cada ofrenda tiene sus 7 bloques (Carros, Niñas, Niños, Familias, Parejas, Mujeres y Hombres) con 10 filas por bloque: 6 plazas por fila (8 en Familias), 440 plazas por ofrenda y 880 en total. Los falleros eligen butaca, inscriben hasta 6 plazas por inscripción (8 si incluyen Familias), indican si cada persona es fallera o no (quien no lo es lleva un asterisco) y confirman dos veces. Dentro del plazo que fija la comisión en el Resumen (o mientras la edición siga abierta si no hay plazo), cada cuenta puede cambiar a sus personas de plaza, liberar plazas o anular su inscripción desde «Mi inscripción»; cada movimiento queda en la auditoría. El cambio de plaza respeta la regla de una sola zona si la edición la exige. La administración diseña las filas, reubica y corrige nombres, atiende las solicitudes de cambio, gestiona las cuentas y exporta el listado definitivo. La comisión filtra las inscripciones y su CSV, las solicitudes y la auditoría por ofrenda, y tiene un resumen de plazas ocupadas y libres por ofrenda y bloque. La auditoría se busca por fechas, persona o plaza, ofrenda y tipo de acción, se recorre con «ver más», se comparte por la dirección de la página y se baja en CSV con todas las líneas que cumplen los filtros. Los administradores apuntan sin el tope de los falleros, mueven a cada persona eligiendo fila y plaza, y pueden quitarla de su puesto sin anular al resto. Un fallero solo puede liberar plazas de su propia inscripción; nunca las de otra cuenta. Hay un manual de uso dentro de la app, accesible desde el acceso y desde la cabecera, que se puede imprimir.

Cosas que hace ahora la web, además de inscribir:

- **Antes de entrar**, la pantalla de acceso muestra las normas de la Ofrenda con los datos de la edición abierta: tope de plazas por inscripción y regla de una sola zona. Se leen de la base (función pública `normas_publicas()`); si no se pueden leer, esas dos reglas no se enseñan en vez de inventarlas. En el móvil se pliegan para llegar antes al formulario.
- **Dos ofrendas con selector arriba**: Valencia y Burjassot comparten cuentas, administradores y normas. Se puede estar apuntado a las dos a la vez; cada una lleva su propio plano y su propia lista de nombres (un mismo nombre no se repite dentro de una ofrenda, pero sí puede existir en las dos).
- **Bloques mezclables**: una inscripción puede repartir a su gente entre varios bloques de la misma ofrenda. Las dos últimas filas de Mujeres y Hombres se ven pero solo las abre la comisión; si la administración quita filas, siguen siendo las dos últimas que queden.
- **Fallero o no fallero**: se elige por cada persona. Quien no es fallero lleva un asterisco y una leyenda en el plano, en «Quién está apuntado» y en el resguardo.
- **«Quién está apuntado»** tiene buscador por nombre, fila o plaza: al tocar un resultado, el plano salta a esa butaca y la deja marcada.
- **Tocar una plaza ocupada** en el plano muestra el nombre flotante, también en el móvil, sin llevar al final de la página; si se pulsa, abre esa lista con esa persona resaltada.
- **Imprimir plano** está en la pantalla principal del plano (también para falleros) y descarta los bloques guardados de la configuración anterior que ya no existen en la edición en curso; si no queda ninguno, imprime los de la ofrenda activa.
- **Después de confirmar**, si la cuenta no tiene inscripción en la otra ofrenda, el resguardo ofrece un botón para apuntarse a Burjassot o Valencia.
- **Filtros de la comisión**: en Inscripciones filtra la tabla y el CSV por ofrenda, bloque, estado, sin correo y con solicitud pendiente; en Solicitudes deja ver solo las de Valencia o Burjassot; en Auditoría filtra los movimientos, se guarda en la dirección y se aplica al CSV.
- **Resumen de plazas**: pestaña Resumen con ocupadas, libres y total por ofrenda y bloque. Las bloqueadas, retenidas y apartadas no cuentan como libres. Al pulsar una ofrenda, un bloque o un aviso (anuladas, sin correo o con solicitud pendiente) se abre Inscripciones ya filtrada.

**Stack:** React + TypeScript + Vite + Tailwind en el navegador, **Supabase** (Postgres, Auth, RLS, Realtime) como única base de datos y **GitHub Pages** para publicar. Sin servidores propios y sin servicios de pago.

## Cómo se ejecuta

```bash
npm install
cp .env.example .env     # pega la URL y la anon key de tu proyecto Supabase
npm run dev
```

Sin credenciales la app arranca en **modo demo**: los datos viven en el navegador y no hace falta ningún servicio. Entra con cualquier email y contraseña; `admin@falla.test` abre el panel de administración. En ese modo un aviso fijo en la parte superior de todas las pantallas (también en el plano) recuerda que las plazas no se comparten entre dispositivos; desaparece solo cuando las variables de Supabase están definidas.

```bash
npm test        # 181 pruebas: núcleo contra Postgres real (PGlite), pantallas clave y manual
npm run build   # typecheck + build de producción
```

Las pruebas **no necesitan Docker**: PGlite es Postgres compilado a WebAssembly. El stack local completo (`supabase start`, con Auth y Realtime) sí exige un motor de contenedores compatible con la API de Docker, así que aquí no se usa: el esquema se carga en el SQL Editor. Tampoco se usa `pg_cron`: es un módulo aún en Beta que hay que activar por proyecto, y no hace falta porque las retenciones caducadas se limpian en cada reserva.

## Poner la base de datos en marcha

1. Crea un proyecto en [supabase.com](https://supabase.com) (plan gratuito).
2. Aplica el esquema, en este orden, desde el SQL Editor (o con `npx supabase db push` si tienes la CLI):
   - Las migraciones de `supabase/migrations/` se aplican por orden de nombre, de la `0001` a
     la última. El script (`node scripts/aplicar-supabase.mjs`) y las pruebas leen esa carpeta,
     así que no hay una lista aparte que mantener al día.
   - `supabase/seed.sql` — edición 2027 con las ofrendas Valencia y Burjassot: 7 bloques y 10 filas por bloque en cada una (6 plazas por fila y 8 en Familias), 880 plazas en total

   El reparto se puede cambiar después desde la pestaña *Plano* del panel (añadir filas, ampliar filas) sin volver a ejecutar migraciones. La base admite filas de 6 plazas (8 en Familias). Las dos últimas filas de Mujeres y Hombres de cada ofrenda quedan reservadas a la comisión.

   Para el año siguiente no hay que montar el plano otra vez: en la cabecera del panel, **Preparar edición N+1** llama a `admin_prepare_next_edition(N+1)`, que copia ofrendas, bloques, filas y las 880 plazas ya desbloqueadas, deja la nueva abierta y cierra la del año en curso. Las inscripciones antiguas se conservan en la base, pero «Mis inscripciones» solo muestra las ediciones abiertas.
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
- **Purga al año.** Una edición caduca el 31 de diciembre de su año más un año. Desde el panel (pestaña *Cuentas*) se comprueba cuánto se llevaría la purga y se aplica: borra integrantes, solicitudes y el rastro de movimientos de esas ediciones (los nombres que guardaba la auditoría incluidos), deja el resguardo como estadística y solo anota en la auditoría que se purgó. No depende de `cron`.

## Estructura

```
supabase/migrations/   esquema, RLS y funciones transaccionales
supabase/seed.sql      edición 2027 con 880 plazas en dos ofrendas y 7 bloques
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

El esquema incluye las migraciones `0026_dos_ofrendas.sql` (dos ofrendas y 880 plazas), `0027_resumen_y_auditoria_por_ofrenda.sql` (resumen y auditoría por ofrenda), `0028_auditoria_ofrenda_inscripcion.sql` (cambio de nombre después de quitar a la persona) y `0029_autoservicio_plazos.sql` (plazo, autoservicio de cambios y anulación con auditoría). Para aplicarlo o comprobarlo hace falta un token con permiso `database:write` en `secrets/supabase.token` (carpeta ignorada por git):

```bash
node scripts/aplicar-supabase.mjs         # migraciones + seed + comprobación
node scripts/sql.mjs "select count(*) from public.seat"
```

## El día de la apertura

Guion para el día en que se abre la inscripción. Todo lo que dice «comprobado» se probó contra este proyecto el 1 de diciembre de 2026; lo que se apoya en la documentación de Supabase se señala como tal, y no hay ningún paso inventado.

### 1. La web no carga y el proyecto aparece pausado

El plan gratuito pausa el proyecto cuando pasa una semana con poca actividad **de base de datos**. Supabase avisa por correo una semana antes y otra vez al pausarlo. Un proyecto pausado responde **HTTP 540** (documentado: «the project cannot process requests until it is un-paused by the owner»); en el navegador eso se ve como «Failed to fetch», no como un 540, y la web sigue cargando porque está en GitHub Pages.

1. Panel de Supabase → organización → proyecto `ofrenda-llibertat` (marcado como *Paused*).
2. Botón **Resume project** y confirmar. Vuelve con los mismos datos y la misma configuración, con el mismo `ref`, así que no hay que tocar claves ni `.env`. Hay **un año** desde la pausa para hacerlo.
3. Tarda unos minutos. Mientras tanto la app sigue dando error: no se toca el plano.
4. Saber que ya está: pedir el latido y esperar **200**.

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' -X POST \
     "https://ldwuxloszrvmqfeotcim.supabase.co/rest/v1/rpc/latido" \
     -H "apikey: $VITE_SUPABASE_ANON_KEY" -H "Authorization: Bearer $VITE_SUPABASE_ANON_KEY" \
     -H "Content-Type: application/json" -d '{}'
   ```

   `540` sigue pausado; `200` está despierto (comprobado hoy con el proyecto activo y la clave pública del `.env`). En una terminal, exporta antes la variable o pega la clave entre comillas.

Trampas conocidas, todas documentadas por Supabase: el plan gratuito admite **2 proyectos activos** (los pausados no cuentan), así que si al reactivar dice que no hay hueco hay que pausar o borrar otro proyecto de la cuenta; y los proyectos de pago no se pausan nunca. Existe `POST /v1/projects/{ref}/restore` en la Management API, pero el camino normal es el botón.

Que no vuelva a pasar: `.github/workflows/latido.yml` hace una consulta diaria a `public.latido()` y `.github/workflows/vigilancia.yml` golpea la base cada diez minutos. La documentación cuenta como actividad las peticiones que llegan a la base (y abrir el panel también), no las visitas a la web.

### 2. Alguien ha olvidado la contraseña y no hay SMTP

En la pantalla de acceso ya no aparece «He olvidado mi contraseña»: sin correo configurado, ese enlace no llega a ninguna parte. La comisión hace esto:

```bash
node --env-file=.env scripts/password.mjs correo@ejemplo.com
```

Pone una contraseña nueva de 12 caracteres (sin letras que se confundan al dictarlas por teléfono), la imprime **una sola vez** y la anterior deja de valer. Comprobado de punta a punta con una cuenta temporal, ya borrada: alta, contraseña vieja válida (200), guion, contraseña nueva válida (200) y contraseña vieja rechazada (400).

El panel de Supabase (**Authentication → Users**) sirve para ver y borrar cuentas, y la documentación de *User Management* solo menciona eso; sus acciones de correo (recuperación, enlace mágico) necesitan SMTP. **No hay** ningún botón documentado para fijar una contraseña a mano, así que no se documenta: para eso está el guion, que usa la clave de servicio y nunca la imprime.

### 3. Dar de alta el correo (Brevo, gratis)

Lo único que no puedo hacer yo: crear la cuenta y verificar el buzón son pasos interactivos en Brevo, con tu correo. El resto lo hago yo.

1. Cuenta gratuita en <https://www.brevo.com> (300 correos al día, sin caducidad).
2. Verificar el remitente: **Settings → Senders, Domains & Dedicated IPs → Senders → Add a sender**, y confirmar el código que llega a ese buzón. Basta una dirección verificada; no hace falta dominio propio (Brevo lo dice así: «verifying an email address you already use enables you to send»).
3. Sacar las credenciales: **Settings → SMTP & API**, pestaña **SMTP**. El usuario es el *SMTP login* que muestra esa página (a veces con la forma `algo@smtp-brevo.com`, no el correo de la cuenta) y la contraseña se crea con **Generate a new SMTP key**. Tiene que ser una **clave SMTP**, no una API key: el relay no acepta la segunda.
4. Copiar `secrets/smtp.ejemplo.json` a `secrets/smtp.json` y rellenar `smtp-relay.brevo.com`, puerto `587`, usuario, clave, remitente y nombre. Esa carpeta está en `.gitignore` y no se sube.

Aviso de entrega: enviar desde una dirección `@gmail.com` verificada funciona, pero sin DKIM acaba más veces en spam. Si algún día hay dominio, autenticarlo en Brevo mejora la entrega.

Con el fichero en su sitio: `node scripts/configurar-acceso.mjs` enseña lo que cambiaría y `node scripts/configurar-acceso.mjs --aplicar` lo aplica (SMTP, límite de 100 correos/hora, confirmación de correo y plantillas en español). Después hay que añadir la variable del repositorio `VITE_RECUPERACION_CORREO=si` y volver a pasar la prueba del flujo real: con la confirmación activa, el alta ya no devuelve sesión.

### 4. En qué orden cerrar los cuatro pendientes

1. **Correo de contacto de la privacidad.** Está en `CORREO_CONTACTO`, al principio de `src/legal/Privacidad.tsx` (`j.ormaechea@gmail.com`). Si la comisión usa otro buzón, se cambia esa línea y se despliega.
2. **SMTP y confirmación de correo** (los pasos concretos están en el apartado 3). Antes de abrir, porque cambia el alta (deja de devolver sesión al momento) y hay que volver a pasar el flujo real: `secrets/smtp.json`, `npm run acceso:config` y la variable `VITE_RECUPERACION_CORREO=si` para que reaparezca el enlace de recuperación.
3. **Captcha (Turnstile).** El widget ya está en el acceso, apagado mientras no exista la variable del repositorio `VITE_TURNSTILE_SITE_KEY`; `.github/workflows/deploy.yml` ya la pasa al `npm run build`. El orden importa: 1) crear el widget en Cloudflare (clave pública y clave secreta), 2) añadir `VITE_TURNSTILE_SITE_KEY` con la clave pública y **desplegar**, 3) activar Turnstile en Supabase (Authentication → Attack Protection) con la clave secreta. Al revés, todas las entradas y altas fallan, incluida la propia.
4. **Copias de seguridad.** Configuradas: el workflow `backup.yml` se ejecuta cada noche y guarda el dump cifrado 90 días. Usa el usuario de solo lectura `backup_lectura` en `SUPABASE_DB_URL` y la clave pública en `BACKUP_AGE_PUBLIC_KEY`; la clave privada está en `secrets/backup-age-key.txt` (ignorado por git), así que guárdala fuera del repositorio y no la pierdas: sin ella no se pueden abrir las copias.

Antes de dar el paso, repetir `npm run auditoria:lectura` y la prueba del flujo real, y comprobar que el latido diario se ha ejecutado solo (`gh run list --event=schedule`).

## Auditoría de extremo a extremo

`npm run auditoria` recorre contra el proyecto real lo que hace un fallero (alta, elegir plazas, retener, confirmar, «Mi inscripción», descargar sus datos, pedir un cambio, volver a entrar) y lo que hace la administración (listar, corregir, mover, bloquear, resolver, purgar, anular, inscribir a seis personas de una vez, apuntar a alguien sin correo, mover una de ellas y quitarla de su puesto), usando la clave anónima y las mismas llamadas que la web. Crea dos cuentas de prueba `auditoria.*@example.com`, comprueba 63 cosas y lo borra todo al terminar, incluida la inscripción del grupo grande. Entre ellas: que un fallero **no** puede quitar la plaza de otra cuenta y que sí puede liberar la suya, y —después de limpiar— que la base queda como al empezar: las comprobaciones finales comparan con el recuento tomado al inicio (delta cero), así que la auditoría sirve aunque ya haya falleros inscritos, y falla si la limpieza deja algo nuevo.

Para comprobar que esa detección funciona, `AUDITORIA_DEJAR_RETENCION=1 npm run auditoria` deja a propósito una retención de la cuenta admin: la pasada termina con un fallo en «sin retenciones nuevas (delta 0)» y retira la retención antes de salir. No se usa en una pasada normal. Necesita `.env` y `secrets/supabase.token`; no se ejecuta en CI para no ensuciar la base real.

`npm run auditoria:lectura` no crea nada: comprueba el estado y la configuración de Auth (SMTP, confirmación, captcha, límites) y avisa de lo que falte. Es la que se pasa en producción antes de abrir.

`npm run acceso:config` aplica de una vez el SMTP, el límite de correos, la confirmación de correo y las plantillas en español. Solo necesita `secrets/smtp.json` (host, puerto, usuario, clave, remitente y nombre); sin ese fichero avisa y no toca nada. Cuando el correo ya funcione, añade la variable del repositorio `VITE_RECUPERACION_CORREO=si` para que reaparezca «He olvidado mi contraseña»; sin ella el acceso avisa de que la contraseña la restablece la comisión, porque el mensaje no llegaría.

## Prueba de carga

`CARGA_PRODUCCION=1 node scripts/carga.mjs` (opcional `CARGA_FILAS` y `CARGA_CORREDORES`) crea cuentas de prueba, las mete todas a la vez, llena filas completas y lanza una carrera por la misma butaca. Al terminar borra cuentas, inscripciones, integrantes, retenciones y rastro de auditoría, y comprueba que quedan las 880 plazas libres y una sola cuenta. Nunca toca la cuenta de administración.

`CARGA_PRODUCCION=1 node --env-file=.env scripts/carga-realtime.mjs` añade la parte de Realtime: 30 confirmaciones simultáneas con oyentes autenticados al canal del plano y conexiones hasta el límite del plan (`CARGA_CONEXIONES`, por defecto 215). También limpia todo al terminar.

### Flujo completo contra el Supabase real

`FLUJO_PRODUCCION=1 node --env-file=.env scripts/prueba-flujo-real.mjs` recorre el flujo tal y como lo usa la app: alta pública, sesión y perfil, plano con RLS, retención de 10 minutos, intento de coger las mismas plazas desde otra cuenta, confirmación, reintento con la misma clave, «Mi inscripción» y etiquetas de plaza. Son 22 comprobaciones; al terminar borra cuentas, inscripciones, integrantes, retenciones y auditoría, y deja la secuencia de códigos como estaba, comparando la base con la foto inicial.

Medido el 1 de diciembre de 2026: Supabase Auth corta a **30 altas y 30 entradas cada 5 minutos por IP**; el resto recibe 429. Con 30 sesiones a la vez la base confirmó 150 plazas sin duplicados ni retenciones huérfanas (p95 de 5 s durante la tormenta de accesos, 0,3 s sin ella), y la carrera por una butaca dejó 1 ganador y 8 `seat_taken`. El primer límite no es Postgres: es el cortafuegos de Auth por IP.

## Vigilancia

`.github/workflows/vigilancia.yml` comprueba cada 10 minutos, sin tocar la app:

- que la web publicada responde y sirve el bundle,
- que el **alta** de un fallero funciona de verdad (crea una cuenta de sondeo y la borra siempre),
- que el **plano** carga con 880 plazas, 140 filas, 2 ofrendas y 14 bloques, con filas de 6 plazas (8 en Familias),
- la ocupación: inscritos, libres y retenciones caducadas.

No abre issues ni manda correos: el resultado queda en el **resumen del run** (Actions → Vigilancia). El workflow termina en verde aunque una comprobación falle, para no generar el correo de «run failed» cada diez minutos; si el script ni siquiera puede escribir el informe, el resumen lo dice. Usa el secreto `SUPABASE_SERVICE_ROLE_KEY` únicamente para borrar la cuenta de sondeo; la URL y la clave pública salen de las variables del repositorio.

En local: `node --env-file=.env scripts/vigilancia.mjs` (o `npm run vigilancia` con las variables cargadas); sale con código 1 si algo falla, para usarlo a mano. El cron de GitHub puede retrasarse unos minutos, y GitHub desactiva los workflows programados tras 60 días sin actividad en repos públicos: si dejan de verse ejecuciones, reactívalo en Actions.

## Copias de seguridad

`.github/workflows/latido.yml` hace cada madrugada una consulta de solo lectura a la base con la clave pública (las variables `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`, sin secretos nuevos): llama a `public.latido()`, que devuelve la hora del servidor y no expone ningún dato (la clave pública no tiene permiso para leer tablas, a propósito). No comprueba nada de la app: su único fin es que el plan gratuito de Supabase no pause el proyecto tras siete días sin actividad.

`.github/workflows/backup.yml` se ejecuta cada noche a las 03:17 UTC (y también se puede lanzar a mano) para hacer un `pg_dump` cifrado con `age` y un latido contra la base (el plan gratuito de Supabase pausa los proyectos tras siete días de inactividad). Mientras falte `SUPABASE_DB_URL`, el workflow termina en verde pero **se salta la copia** y deja un aviso; si existe la URL y falta `BACKUP_AGE_PUBLIC_KEY`, falla. La conexión usa el usuario de solo lectura `backup_lectura` por el pooler de sesión; `pg_dump` necesita `bypassrls` para leer todas las tablas.

```bash
age-keygen -pq=false -o clave.txt   # X25519: compatible con el age de Ubuntu que instala el workflow
grep 'public key' clave.txt         # ese valor va en BACKUP_AGE_PUBLIC_KEY
```

Para abrir una copia descargada de GitHub (artifact `copia-ofrenda`):

```bash
age -d -i secrets/backup-age-key.txt ofrenda-AAAA-MM-DD.sql.age > copia.sql
```
