/** Lee un fichero del proyecto como texto: las migraciones y el seed. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const read = (file: string) => readFileSync(join(process.cwd(), file), 'utf8')
