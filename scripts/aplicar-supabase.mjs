// Aplica las migraciones y el seed contra el proyecto real de Supabase usando
// la Management API. Requiere el token de acceso en secrets/supabase.token.
//
//   node scripts/aplicar-supabase.mjs           # migraciones + seed
//   node scripts/aplicar-supabase.mjs verify    # solo comprueba el resultado
//
// El token nunca se imprime.

import { readFileSync } from 'node:fs';

const REF = 'ldwuxloszrvmqfeotcim';
const TOKEN_FILE = 'secrets/supabase.token';
const FILES = [
  'supabase/migrations/0001_schema.sql',
  'supabase/migrations/0002_functions.sql',
  'supabase/migrations/0003_allowlist.sql',
  'supabase/migrations/0004_layout_750.sql',
  'supabase/migrations/0005_filas_jcf.sql',
  'supabase/migrations/0006_acceso.sql',
  'supabase/migrations/0007_registro_abierto.sql',
  'supabase/migrations/0008_sin_lista.sql',
  'supabase/migrations/0009_admin_sin_limite.sql',
  'supabase/migrations/0010_quitar_solo_lo_mio.sql',
  'supabase/migrations/0011_inscripcion_sin_correo.sql',
  'supabase/migrations/0012_edicion_siguiente.sql',
  'supabase/migrations/0013_latido.sql',
  'supabase/migrations/0014_eliminar_cuenta.sql',
  'supabase/migrations/0015_filas_reservadas.sql',
  'supabase/migrations/0016_normas_publicas.sql',
  'supabase/migrations/0017_auditoria.sql',
  'supabase/migrations/0018_bolsa_liberadas.sql',
  'supabase/migrations/0019_auditoria_plazas.sql',
  'supabase/migrations/0020_auditoria_codigo.sql',
  'supabase/migrations/0021_purga_rastro.sql',
  'supabase/seed.sql',
];

let token;
try {
  token = readFileSync(TOKEN_FILE, 'utf8').trim();
} catch {
  console.error(`Falta ${TOKEN_FILE}. Genera un token en https://supabase.com/dashboard/account/tokens (permiso Database: write).`);
  process.exit(1);
}
if (!token.startsWith('sbp_')) {
  console.error(`${TOKEN_FILE} debe contener solo el token, que empieza por sbp_.`);
  process.exit(1);
}

const MIGRATION_HAS_DUPLICATE = /already exists|42P07|42723/i;

function isMigrationFile(path) {
  return /\/migrations\/00\d+\.sql$/.test(path);
}

function normalizeMigrationSql(sql) {
  const lines = sql.split('\n');
  const out = [];
  let buffer = '';
  let inDollar = false;
  let dollarTag = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const upper = line.trimStart();
    let processed = line;

    if (inDollar) {
      buffer += processed + '\n';
      if (upper.endsWith(dollarTag) && !upper.slice(0, -dollarTag.length).includes('$' + dollarTag)) {
        out.push(buffer);
        buffer = '';
        inDollar = false;
        dollarTag = '';
        continue;
      }
      continue;
    }

    if (upper.startsWith('$') && /^\$[a-zA-Z0-9_]+\s*\n?$/.test(upper)) {
      inDollar = true;
      dollarTag = upper.trim();
      buffer = line + '\n';
      continue;
    }

    if (/^--/.test(upper) || upper.trim() === '') {
      out.push(line);
      continue;
    }

    if (/^create\s+function\s+/i.test(upper) && !/or\s+replace/i.test(upper)) {
      processed = upper.replace(/^create\s+function\s+/i, 'create or replace function ');
    } else if (/^create\s+table\s+/i.test(upper) && !/if\s+not\s+exists/i.test(upper)) {
      processed = upper.replace(/^create\s+table\s+/i, 'create table if not exists ');
    }

    out.push(processed);
  }

  if (buffer) out.push(buffer);
  return out.join('\n');
}

async function runSql(query, file) {
  const sqlToRun = isMigrationFile(file) ? normalizeMigrationSql(query) : query;
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sqlToRun }),
  });
  const text = await res.text();
  if (!res.ok && MIGRATION_HAS_DUPLICATE.test(text)) {
    return { ok: true, status: res.status, text, skipped: true };
  }
  return { ok: res.ok, status: res.status, text };
}

const onlyVerify = process.argv[2] === 'verify';

if (!onlyVerify) {
  for (const file of FILES) {
    const sql = readFileSync(file, 'utf8');
    const r = await runSql(sql);
    if (r.skipped) {
      console.log(`IGNORADO ${file} → ya existe`);
    } else {
      console.log(`${r.ok ? 'OK  ' : 'FALLO'} ${file} → HTTP ${r.status}`);
      if (!r.ok) {
        console.error(r.text.slice(0, 800));
        process.exit(1);
      }
    }
  }
}

const checks = [
  ['edición 2027', `select count(*)::int as n from public.edition where year = 2027`],
  ['zonas', `select count(*)::int as n from public.zone`],
  ['filas', `select count(*)::int as n from public.seat_row`],
  ['plazas', `select count(*)::int as n from public.seat`],
  ['plazas por zona', `select string_agg(z.name || '=' || c.n, ' · ' order by z.sort_order) as n
                         from public.zone z
                         join (select r.zone_id, count(s.id)::int as n
                                 from public.seat_row r join public.seat s on s.row_id = r.id
                                group by r.zone_id) c on c.zone_id = z.id`],
  ['funciones', `select count(*)::int as n from pg_proc where pronamespace = 'public'::regnamespace and proname in ('hold_seats','confirm_inscription','my_data','release_my_holds')`],
  ['vista seat_map', `select count(*)::int as n from pg_class where relnamespace = 'public'::regnamespace and relname = 'seat_map' and relkind = 'v'`],
  ['restos de la lista', `select (select count(*)::int from pg_class where relnamespace = 'public'::regnamespace and relname in ('member_allowlist','access_request'))
     + (select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname in ('request_access','is_member_email_allowed','enforce_member_allowlist')) as n`],
  ['trigger de la lista', `select count(*)::int as n from pg_trigger where tgname = 'enforce_member_allowlist'`],
  ['RSS desactivado en tablas', `select count(*)::int as n from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`],
  ['purga con rastro', `select string_agg(pg_get_function_arguments(p.oid), ' · ') as n
                          from pg_proc p
                         where p.pronamespace = 'public'::regnamespace
                           and p.proname = 'admin_purge_expired_editions'`],
  ['la purga borra el rastro', `select (position('audit_log' in prosrc) > 0 and position('jsonb_path_query' in prosrc) > 0) as n
                                  from pg_proc p
                                 where p.pronamespace = 'public'::regnamespace
                                   and p.proname = 'admin_purge_expired_editions'`],
];

for (const [label, query] of checks) {
  const r = await runSql(query);
  if (!r.ok) {
    console.log(`FALLO ${label} → HTTP ${r.status}: ${r.text.slice(0, 300)}`);
    process.exitCode = 1;
    continue;
  }
  console.log(`${label}: ${r.text.trim()}`);
}
