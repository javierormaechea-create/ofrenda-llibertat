import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  // Base relativa: la app funciona igual en / y en /ofrenda/ (GitHub Pages de proyecto)
  base: './',
  plugins: [react(), tailwindcss()],
  server: { host: '127.0.0.1', port: 5173 },
  test: {
    // PGlite compila Postgres a WASM: en un equipo cargado el arranque del hook
    // pasa de los 10 s por defecto y la suite fallaba sin que hubiera un fallo
    // real. 30 s deja margen sin esconder pruebas colgadas.
    hookTimeout: 30_000,
  },
})
