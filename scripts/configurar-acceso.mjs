// Configura el correo del acceso (SMTP, confirmación, plantillas y límites) de
// una vez, sin volver a tocar el panel.
//
//   1. Crea `secrets/smtp.json` (carpeta ignorada por git) con:
//      {
//        "host": "smtp-relay.brevo.com",
//        "port": 587,
//        "user": "tu-login-de-brevo",
//        "pass": "la-clave-smtp",
//        "sender": "tu@correo.com",
//        "name": "Ofrenda Falla Llibertat"
//      }
//   2. `node scripts/configurar-acceso.mjs --aplicar`
//
// Sin `--aplicar` solo comprueba el fichero y enseña lo que cambiaría.
// La contraseña no se imprime nunca.

import { readFileSync } from 'node:fs'

const REF = 'ldwuxloszrvmqfeotcim'
const FILE = 'secrets/smtp.json'
const token = readFileSync('secrets/supabase.token', 'utf8').trim()
const apply = process.argv.includes('--aplicar')

let smtp
try {
  smtp = JSON.parse(readFileSync(FILE, 'utf8'))
} catch {
  console.log(`Falta ${FILE}. Es la única pieza que no puedo sacar yo: la clave SMTP la genera tu cuenta de Brevo.`)
  console.log('Mientras no exista, el correo de confirmación y la recuperación de contraseña no funcionan.')
  process.exit(1)
}

const required = ['host', 'port', 'user', 'pass', 'sender', 'name']
const missing = required.filter((key) => !smtp[key])
if (missing.length > 0) {
  console.error(`Faltan campos en ${FILE}: ${missing.join(', ')}`)
  process.exit(1)
}

const templates = {
  mailer_subjects_confirmation: 'Confirma tu correo · Ofrenda Falla Llibertat',
  mailer_templates_confirmation_content:
    '<h2>Confirma tu correo</h2>\n<p>Pulsa el enlace para confirmar tu correo y terminar de crear tu cuenta en la Ofrenda de Flores de la Falla Llibertat.</p>\n<p><a href="{{ .ConfirmationURL }}">Confirmar mi correo</a></p>\n<p>Si no has pedido esta cuenta, ignora este mensaje.</p>',
  mailer_subjects_recovery: 'Recupera tu contraseña · Ofrenda Falla Llibertat',
  mailer_templates_recovery_content:
    '<h2>Nueva contraseña</h2>\n<p>Pulsa el enlace para elegir una contraseña nueva de tu cuenta de la Ofrenda.</p>\n<p><a href="{{ .ConfirmationURL }}">Elegir contraseña</a></p>\n<p>Si no lo has pedido tú, ignora este mensaje: tu contraseña no cambia.</p>',
}

const payload = {
  smtp_host: smtp.host,
  smtp_port: Number(smtp.port),
  smtp_user: smtp.user,
  smtp_pass: smtp.pass,
  smtp_admin_email: smtp.sender,
  smtp_sender_name: smtp.name,
  smtp_max_frequency: Number(smtp.max_frequency ?? 60),
  // Brevo gratuito son 300 correos/día: 100/hora deja margen sin agotarlo de golpe.
  rate_limit_email_sent: Number(smtp.rate_limit ?? 100),
  // A partir de aquí, cada cuenta tiene que demostrar que el buzón es suyo.
  mailer_autoconfirm: false,
  mailer_allow_unverified_email_sign_ins: false,
  ...templates,
}

console.log(`SMTP: ${smtp.user}@${smtp.host}:${smtp.port} · remitente ${smtp.sender}`)
console.log(`Límite de correos: ${payload.rate_limit_email_sent}/hora · confirmación de correo activada`)

if (!apply) {
  console.log('\nComprobado. Para aplicarlo: node scripts/configurar-acceso.mjs --aplicar')
  process.exit(0)
}

const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/config/auth`, {
  method: 'PATCH',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify(payload),
})
if (!res.ok) {
  console.error(`FALLO HTTP ${res.status}: ${(await res.text()).slice(0, 400)}`)
  process.exit(1)
}

const config = await res.json()
console.log('\nAplicado:')
console.log(`  smtp_host            ${config.smtp_host}`)
console.log(`  smtp_admin_email     ${config.smtp_admin_email}`)
console.log(`  mailer_autoconfirm   ${config.mailer_autoconfirm}`)
console.log(`  rate_limit_email_sent ${config.rate_limit_email_sent}`)
console.log(`  plantilla confirmación ${config.mailer_subjects_confirmation}`)
console.log('\nPrueba ahora: registra una cuenta nueva y confirma desde el correo; después usa «He olvidado mi contraseña».')
