import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    return statSync(path).isDirectory() ? sourceFiles(path) : [path]
  })
}

function envVarsUsedBySource(): string[] {
  const found = new Set<string>()
  const pattern = /import\.meta\.env\.(VITE_[A-Z0-9_]+)/g
  for (const file of sourceFiles(join(process.cwd(), 'src'))) {
    if (!/\.(ts|tsx)$/.test(file)) continue
    const content = readFileSync(file, 'utf8')
    for (const match of content.matchAll(pattern)) found.add(match[1])
  }
  return [...found].sort()
}

function buildStepEnv(): Record<string, string> {
  const lines = readFileSync(join(process.cwd(), '.github/workflows/deploy.yml'), 'utf8')
    .replace(/\r\n/g, '\n')
    .split('\n')
  const start = lines.findIndex((line) => /^\s*-\s+run:\s+npm run build\s*$/.test(line))
  if (start === -1) throw new Error('No se encontró el paso npm run build en deploy.yml')

  let index = start + 1
  while (index < lines.length && lines[index].trim() === '') index += 1
  if (lines[index]?.trim() !== 'env:') {
    throw new Error('El paso npm run build no tiene env en deploy.yml')
  }

  const envIndent = lines[index].search(/\S/)
  const env: Record<string, string> = {}
  index += 1
  while (index < lines.length) {
    const line = lines[index]
    if (line.trim() === '' || line.search(/\S/) <= envIndent) break
    const match = /^\s*([A-Z0-9_]+):\s*(.+?)\s*$/.exec(line)
    if (match) env[match[1]] = match[2]
    index += 1
  }
  return env
}

describe('workflow de despliegue', () => {
  it('pasa al build todas las variables VITE_* que usa el código', () => {
    const env = buildStepEnv()
    const used = envVarsUsedBySource()

    expect(used).toContain('VITE_TURNSTILE_SITE_KEY')
    for (const name of used) {
      expect(env[name], `${name} falta en el entorno de npm run build`).toBe(
        '${{ vars.' + name + ' }}',
      )
    }
  })
})
