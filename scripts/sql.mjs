// Ejecuta SQL suelto contra el proyecto real.
//
//   node scripts/sql.mjs "select count(*) from public.seat"
//   node scripts/sql.mjs -f ruta/al/fichero.sql
//
// Usa el token de secrets/supabase.token y nunca lo imprime.

import { readFileSync } from 'node:fs';

const REF = 'ldwuxloszrvmqfeotcim';
const token = readFileSync('secrets/supabase.token', 'utf8').trim();
const args = process.argv.slice(2);
if (args.length === 0) {
  console.error('Uso: node scripts/sql.mjs "<consulta>" | node scripts/sql.mjs -f <fichero>');
  process.exit(1);
}
const query = args[0] === '-f' ? readFileSync(args[1], 'utf8') : args.join(' ');

const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query }),
});
const text = await res.text();
console.log(text.trim());
if (!res.ok) process.exitCode = 1;
