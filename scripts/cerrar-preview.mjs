// Cierra los servidores Vite de vista previa de este proyecto —los que se
// levantan en 5174 y siguientes— para que no se acumulen entre tandas, que es
// lo que acaba cargando la máquina y dejando a PGlite sin arrancar a tiempo.
//
// Solo cierra procesos que escuchan en un puerto de vista previa (5174-5199,
// los que abre Vite al no caber en 5173) Y llevan esta carpeta en su línea de
// comandos: los Vite de otras carpetas y el servidor de 5173 se quedan igual.
// El rango tiene tope porque, sin él, cualquier servicio del sistema en un
// puerto alto entraría en la lista.
//
// Uso:
//   npm run preview:cerrar             cierra los que haya
//   npm run preview:cerrar -- --seco   solo enseña cuáles cerraría

import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const RAIZ = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const PUERTO_MINIMO = 5174
const PUERTO_MAXIMO = 5199
const seco = process.argv.includes('--seco')
const normal = (texto) => texto.toLowerCase().replaceAll('\\', '/')
const raiz = normal(RAIZ)

function escuchandoWindows() {
  const salida = execFileSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8' })
  const oyentes = []
  for (const linea of salida.split(/\r?\n/)) {
    const campos = linea.trim().split(/\s+/)
    if (campos.length < 5 || campos[3].toUpperCase() !== 'LISTENING') continue
    const puerto = Number(campos[1].split(':').pop())
    const pid = Number(campos[4])
    if (puerto >= PUERTO_MINIMO && puerto <= PUERTO_MAXIMO && pid > 0) oyentes.push({ puerto, pid })
  }
  return oyentes
}

function escuchandoPosix() {
  const salida = execFileSync('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN'], { encoding: 'utf8' })
  const oyentes = []
  for (const linea of salida.split(/\r?\n/).slice(1)) {
    const campos = linea.trim().split(/\s+/)
    const puerto = Number(campos[8]?.split(':').pop())
    const pid = Number(campos[1])
    if (puerto >= PUERTO_MINIMO && puerto <= PUERTO_MAXIMO && pid > 0) oyentes.push({ puerto, pid })
  }
  return oyentes
}

// Una sola consulta a la lista de procesos: preguntar por cada PID desde bash
// entre comillas es justo lo que se lía en Windows.
function lineasWindows() {
  const script =
    'Get-CimInstance Win32_Process -Filter "Name=\'node.exe\'" | ' +
    'Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress'
  const salida = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], {
    encoding: 'utf8',
  })
  const datos = salida.trim() ? JSON.parse(salida) : []
  const lista = Array.isArray(datos) ? datos : [datos]
  return new Map(
    lista
      .filter((proceso) => proceso?.ProcessId)
      .map((proceso) => [Number(proceso.ProcessId), String(proceso.CommandLine ?? '')]),
  )
}

function lineaDe(pid) {
  return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' })
}

function cerrar(pid) {
  if (process.platform === 'win32') {
    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
    return
  }
  // Los hijos (esbuild, el propio servidor) antes que el padre.
  try {
    execFileSync('pkill', ['-TERM', '-P', String(pid)], { stdio: 'ignore' })
  } catch {
    // Sin hijos: nada que hacer.
  }
  process.kill(pid, 'SIGTERM')
}

const escuchando = process.platform === 'win32' ? escuchandoWindows : escuchandoPosix
const oyentes = escuchando()
if (oyentes.length === 0) {
  console.log(
    `No hay ningún servidor Vite de vista previa (${PUERTO_MINIMO}-${PUERTO_MAXIMO}) escuchando.`,
  )
  process.exit(0)
}

const lineas = process.platform === 'win32' ? lineasWindows() : null
const propios = []
const ajenos = []
for (const oyente of oyentes) {
  const linea = normal(lineas ? (lineas.get(oyente.pid) ?? '') : lineaDe(oyente.pid))
  if (linea.includes(raiz)) propios.push({ ...oyente, linea })
  else ajenos.push({ ...oyente, linea })
}

if (propios.length === 0) {
  console.log(
    `Hay ${oyentes.length} servidor(es) en ${PUERTO_MINIMO}-${PUERTO_MAXIMO}, pero ninguno es de ${RAIZ}: no se toca nada.`,
  )
  process.exit(0)
}

const cerrados = new Set()
for (const { puerto, pid } of propios) {
  if (seco) {
    console.log(`cerraría el ${puerto} (pid ${pid})`)
    continue
  }
  if (cerrados.has(pid)) {
    console.log(`el ${puerto} comparte proceso con otro puerto (pid ${pid}): ya cerrado`)
    continue
  }
  try {
    cerrar(pid)
    cerrados.add(pid)
    console.log(`cerrado el ${puerto} (pid ${pid})`)
  } catch (err) {
    console.log(`no se pudo cerrar el ${puerto} (pid ${pid}): ${String(err?.message ?? err).split('\n')[0]}`)
  }
}

if (ajenos.length > 0) {
  console.log(
    `Dejados abiertos ${ajenos.length} servidor(es) de otras carpetas: ${ajenos
      .map(({ puerto }) => puerto)
      .join(', ')}.`,
  )
}

if (!seco) {
  const quedan = escuchando().filter((oyente) =>
    propios.some((propio) => propio.puerto === oyente.puerto && propio.pid === oyente.pid),
  )
  if (quedan.length > 0) {
    console.log(`Siguen escuchando: ${quedan.map(({ puerto }) => puerto).join(', ')}.`)
    process.exit(1)
  }
  console.log('Los puertos de vista previa quedan libres.')
}
