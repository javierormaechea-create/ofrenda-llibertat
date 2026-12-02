// Cambia la contraseña de una cuenta desde la comisión, sin correo de por medio.
//
//   node --env-file=.env scripts/password.mjs correo@example.com
//
// Útil mientras no haya SMTP: la persona avisa, la comisión le pone una
// contraseña nueva y se la dice. Usa la clave de servicio (vía
// `secrets/supabase.token`) y nunca la imprime.
import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';

const REF = 'ldwuxloszrvmqfeotcim';
const email = (process.argv[2] ?? '').trim().toLowerCase();

if (!email) {
  console.error('Uso: node --env-file=.env scripts/password.mjs correo@example.com');
  process.exit(1);
}

const url = (process.env.VITE_SUPABASE_URL ?? `https://${REF}.supabase.co`).replace(/\/$/, '');
const token = readFileSync('secrets/supabase.token', 'utf8').trim();

async function serviceKey() {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/api-keys?reveal=true`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`api-keys ${res.status}`);
  const keys = await res.json();
  const key = keys.find((k) => k.name === 'service_role')?.api_key;
  if (!key) throw new Error('No hay clave de servicio en el proyecto.');
  return key;
}

// Sin caracteres que se confundan al dictarla por teléfono.
const ALFABETO = 'abcdefghjkmnpqrstuvwxyz23456789';
const nueva = Array.from({ length: 12 }, () => ALFABETO[randomInt(ALFABETO.length)]).join('');

const key = await serviceKey();
const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };

const listed = await fetch(`${url}/auth/v1/admin/users?page=1&per_page=1000`, { headers });
if (!listed.ok) {
  console.error(`No se pudo listar las cuentas: ${listed.status} ${await listed.text()}`);
  process.exit(1);
}
const { users = [] } = await listed.json();
const user = users.find((u) => (u.email ?? '').toLowerCase() === email);

if (!user) {
  console.error(`No hay ninguna cuenta con el correo ${email}.`);
  process.exit(1);
}

const updated = await fetch(`${url}/auth/v1/admin/users/${user.id}`, {
  method: 'PUT',
  headers,
  body: JSON.stringify({ password: nueva }),
});
if (!updated.ok) {
  console.error(`No se pudo cambiar la contraseña: ${updated.status} ${await updated.text()}`);
  process.exit(1);
}

console.log(`Contraseña nueva para ${email}: ${nueva}`);
console.log('Dásela a la persona y que la cambie al entrar. Queda sin efecto la anterior.');
