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

async function runSql(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

const onlyVerify = process.argv[2] === 'verify';

if (!onlyVerify) {
  for (const file of FILES) {
    const sql = readFileSync(file, 'utf8');
    const r = await runSql(sql);
    console.log(`${r.ok ? 'OK  ' : 'FALLO'} ${file} → HTTP ${r.status}`);
    if (!r.ok) {
      console.error(r.text.slice(0, 800));
      process.exit(1);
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
  ['trigger allowlist', `select count(*)::int as n from pg_trigger where tgname = 'enforce_member_allowlist'`],
  ['funciones de acceso', `select count(*)::int as n from pg_proc where pronamespace = 'public'::regnamespace and proname in ('request_access','admin_save_allowlist','admin_list_allowlist','admin_set_allowlist_active','admin_delete_allowlist','admin_list_access_requests','admin_resolve_access_request')`],
  ['correos autorizados', `select count(*)::int as n from public.member_allowlist where active`],
  ['solicitudes de alta pendientes', `select count(*)::int as n from public.access_request where status = 'open'`],
  ['RSS desactivado en tablas', `select count(*)::int as n from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`],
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
