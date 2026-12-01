# Ofrenda de Flores · Falla Llibertat

Plataforma privada para repartir las plazas de las filas de la Ofrenda con un plano interactivo: los falleros eligen butaca, inscriben hasta cinco personas de su familia y confirman dos veces. La administración diseña las filas, reubica y corrige nombres, atiende las solicitudes de cambio, gestiona las cuentas y exporta el listado definitivo.

**Stack:** React + TypeScript + Vite + Tailwind en el navegador, **Supabase** (Postgres, Auth, RLS, Realtime) como única base de datos y **GitHub Pages** para publicar. Sin servidores propios y sin servicios de pago.

## Cómo se ejecuta

```bash
npm install
cp .env.example .env     # pega la URL y la anon key de tu proyecto Supabase
npm run dev
```

Sin credenciales la app arranca en **modo demo**: los datos viven en el navegador y no hace falta ningún servicio. Entra con cualquier email y contraseña; `admin@falla.test` abre el panel de administración. En ese modo un aviso fijo en la parte superior de todas las pantallas (también en el plano) recuerda que las plazas no se comparten entre dispositivos; desaparece solo cuando las variables de Supabase están definidas.

```bash
npm test        # 42 pruebas del núcleo contra Postgres real (PGlite)
npm run build   # typecheck + build de producción
```

Las pruebas **no necesitan Docker**: PGlite es Postgres compilado a WebAssembly. El stack local completo (`supabase start`, con Auth y Realtime) sí exige un motor de contenedores compatible con la API de Docker, así que aquí no se usa: el esquema se carga en el SQL Editor. Tampoco se usa `pg_cron`: es un módulo aún en Beta que hay que activar por proyecto, y no hace falta porque las retenciones caducadas se limpian en cada reserva.

## Poner la base de datos en marcha

1. Crea un proyecto en [supabase.com](https://supabase.com) (plan gratuito).
2. Aplica el esquema, en este orden, desde el SQL Editor (o con `npx supabase db push` si tienes la CLI):
   - `supabase/migrations/0001_schema.sql` — tablas, vista del plano y RLS
   - `supabase/migrations/0002_functions.sql` — retención, confirmación y administración
   - `supabase/migrations/0003_allowlist.sql` — registro cerrado a la lista de falleros
   - `supabase/migrations/0004_layout_750.sql` — reparto real: 750 plazas en 150 filas de 5 (Infantil 150, Familias 200, Mujeres 200, Hombres 200)
   - `supabase/migrations/0005_filas_jcf.sql` — norma de la ofrenda: filas de 5 y, solo al final, una de 3 o 4
   - `supabase/seed.sql` — edición 2027 con las cuatro zonas y sus 750 plazas

   El reparto se puede cambiar después desde la pestaña *Plano* del panel (añadir filas, cambiar plazas por fila) sin volver a ejecutar migraciones. La base rechaza filas de menos de 3 o más de 5 plazas, y las de 3 o 4 solo se admiten como última fila de la zona.
3. Copia **Project URL** y **anon public key** en `.env` (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).
4. Da de alta tu correo en la lista de autorizados **antes** de registrarte. Sin este paso el alta se rechaza:

   ```sql
   insert into public.member_allowlist (email, full_name)
   values ('tu@email.com', 'Tu Nombre')
   on conflict (email) do update set active = true;
   ```

   Para cargar la lista de la comisión de golpe:

   ```sql
   insert into public.member_allowlist (email)
   select lower(btrim(e))
     from unnest(array['ana@correo.com', 'bruno@correo.com']) as e
   on conflict (email) do nothing;
   ```

5. Regístrate en la app y hazte administrador una sola vez:

   ```sql
   update public.profile set role = 'admin' where email = 'tu@email.com';
   ```

6. Para que el registro por email y la recuperación de contraseña funcionen, conecta un SMTP propio en *Authentication → SMTP* (Brevo gratuito, 300 correos/día). El servidor de serie de Supabase solo envía al equipo del proyecto y dos correos por hora.
7. Google es opcional: credenciales en Google Cloud con redirect `https://<tu-proyecto>.supabase.co/auth/v1/callback` y activar el proveedor en Supabase. El correo de la cuenta de Google tiene que estar en la lista, igual que el resto.

## Cómo está protegido

- **Cuota de retenciones.** Cada cuenta puede retener como mucho `hold_limit_per_hour` veces por hora (5 por defecto, configurable en `edition`). Con retenciones de 10 minutos, renovar sin soltar las plazas exige 6 llamadas/hora: la sexta se rechaza con `LL429`, así que una butaca retenida acaba caducando.
- **El registro está cerrado.** Solo pueden crearse cuentas los correos de `member_allowlist`: un trigger `BEFORE INSERT` sobre `auth.users` rechaza cualquier otro, también si se llama a la API de Supabase directamente sin pasar por la web. Desactivar una entrada (`active = false`) bloquea altas nuevas sin borrar la cuenta existente.
- **Dar de alta a los falleros.** El panel tiene la pestaña *Acceso*: se pega la lista del censo (un correo por línea, separado por comas o con el formato `Nombre Apellidos <correo@x.es>`) y se autoriza de una vez, sin tocar SQL. Ahí mismo se ve quién ya tiene cuenta y se puede revocar o quitar un correo.
- **Solicitudes de alta.** Quien no está en la lista puede pedirla desde la pantalla de acceso sin escribir a nadie: la petición aparece en *Acceso* y, al pulsarla, «Autorizar» mete el correo en la lista al instante. Una sola solicitud abierta por correo; aprobar y rechazar queda en la auditoría (`access.approve` / `access.reject`).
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

## Copias de seguridad

`.github/workflows/backup.yml` hace cada noche un `pg_dump` cifrado con `age` y un latido contra la base (el plan gratuito de Supabase pausa los proyectos tras siete días de inactividad). Necesita dos secretos: `SUPABASE_DB_URL` y `BACKUP_AGE_PUBLIC_KEY`.

```bash
age-keygen -o clave.txt          # guarda la clave privada fuera del repositorio
grep 'public key' clave.txt      # ese valor va en BACKUP_AGE_PUBLIC_KEY
```
