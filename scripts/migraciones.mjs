// Las migraciones son los .sql de supabase/migrations, en orden de nombre.
// Es el único sitio con la lista: ni el script ni las pruebas la repiten.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

const CARPETA = 'supabase/migrations'

export function migraciones() {
  return readdirSync(CARPETA)
    .filter((name) => /^\d{4}_.+\.sql$/.test(name))
    .sort()
    .map((name) => join(CARPETA, name))
}
