# Ofrenda de Flores · Falla Llibertat

Plataforma privada para repartir las plazas de las filas de la Ofrenda con un plano interactivo: los falleros eligen butaca, inscriben hasta cinco personas de su familia y confirman dos veces. La administración diseña las filas, resuelve incidencias y exporta el listado definitivo.

**Stack:** React + TypeScript + Vite + Tailwind en el navegador, **Supabase** (Postgres, Auth, RLS, Realtime) como única base de datos y **GitHub Pages** para publicar. Sin servidores propios y sin servicios de pago.

## Cómo se ejecuta

```bash
npm install
cp .env.example .env     # pega la URL y la anon key de tu proyecto Supabase
npm run dev
```

Sin credenciales la app arranca en **modo demo**: los datos viven en el navegador y no hace falta ningún servicio. Entra con cualquier email y contraseña; `admin@falla.test` abre el panel de administración.

```bash
npm test        # 14 pruebas del núcleo contra Postgres real (PGlite)
npm run build   # typecheck + build de producción
```

Las pruebas **no necesitan Docker**: PGlite es Postgres compilado a WebAssembly. El stack local completo (`supabase start`, con Auth y Realtime) sí exige un motor de contenedores compatible con la API de Docker, así que aquí no se usa: el esquema se carga en el SQL Editor. Tampoco se usa `pg_cron`: es un módulo aún en Beta que hay que activar por proyecto, y no hace falta porque las retenciones caducadas se limpian en cada reserva.

## Poner la base de datos en marcha

1. Crea un proyecto en [supabase.com](https://supabase.com) (plan gratuito).
2. Aplica el esquema, en este orden, desde el SQL Editor (o con `npx supabase db push` si tienes la CLI):
   - `supabase/migrations/0001_schema.sql` — tablas, vista del plano y RLS
   - `supabase/migrations/0002_functions.sql` — retención, confirmación y administración
   - `supabase/seed.sql` — edición 2027 con las cuatro zonas
3. Copia **Project URL** y **anon public key** en `.env` (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).
4. Hazte administrador una sola vez:

   ```sql
   update public.profile set role = 'admin' where email = 'tu@email.com';
   ```

5. Para que el registro por email y la recuperación de contraseña funcionen, conecta un SMTP propio en *Authentication → SMTP* (Brevo gratuito, 300 correos/día). El servidor de serie de Supabase solo envía al equipo del proyecto y dos correos por hora.
6. Google es opcional: credenciales en Google Cloud con redirect `https://<tu-proyecto>.supabase.co/auth/v1/callback` y activar el proveedor en Supabase.

## Cómo está protegido

- **RLS en todas las tablas**: solo hay políticas de lectura. Ninguna tabla concede `INSERT/UPDATE/DELETE` a `anon` ni a `authenticated`.
- Toda escritura pasa por funciones `SECURITY DEFINER` (`hold_seats`, `confirm_inscription`, `admin_*`) que comprueban `auth.uid()` y el rol.
- La reserva es una transacción: `UNIQUE (participant.seat_id)` impide que dos personas ocupen la misma plaza, aunque lleguen en el mismo milisegundo.
- El rol nunca se lee de los metadatos del registro: nace `fallero` y solo lo cambia `admin_set_role`.
- La `anon key` es pública por diseño. La `service_role` no se usa en el navegador ni se guarda en el repositorio.

## Estructura

```
supabase/migrations/   esquema, RLS y funciones transaccionales
supabase/seed.sql      edición 2027 con cuatro zonas de ejemplo
src/lib/               tipos, cliente Supabase, backend y modo demo
src/plano/             plano SVG, flujo de inscripción y resguardo
src/mi/                consulta de la inscripción y solicitudes de cambio
src/admin/             panel de administración y exportación
tests/sql.test.ts      pruebas del núcleo contra Postgres real
```

## Despliegue

Cada push a `main` ejecuta las pruebas, compila y publica en GitHub Pages. Define en *Settings → Variables* del repositorio:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

Ambas son públicas. Si no están definidas, el sitio publicado funciona en modo demo.

## Copias de seguridad

`.github/workflows/backup.yml` hace cada noche un `pg_dump` cifrado con `age` y un latido contra la base (el plan gratuito de Supabase pausa los proyectos tras siete días de inactividad). Necesita dos secretos: `SUPABASE_DB_URL` y `BACKUP_AGE_PUBLIC_KEY`.

```bash
age-keygen -o clave.txt          # guarda la clave privada fuera del repositorio
grep 'public key' clave.txt      # ese valor va en BACKUP_AGE_PUBLIC_KEY
```
