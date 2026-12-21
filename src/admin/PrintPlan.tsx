import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { fechaLargaDeValencia } from '../lib/diaValencia'
import type { Plan, PlanZone } from '../lib/types'

// Lo que se puede cambiar antes de imprimir. Se recuerda entre visitas: la
// comisión no tiene que reconfigurarlo cada vez que imprime el plano.
export type PrintOptions = {
  /** Zonas marcadas; vacío = todas. */
  zones: string[]
  names: boolean
  landscape: boolean
  /** Filas por hoja: menos filas, nombres más grandes. */
  rowsPerPage: number
  /** Saltarse las filas donde no hay nadie (lista de nombres). */
  skipEmptyRows: boolean
}

const STORAGE = 'ofrenda-impresion-v1'

const DEFAULTS: PrintOptions = {
  zones: [],
  names: true,
  landscape: false,
  rowsPerPage: 24,
  skipEmptyRows: false,
}

export function readPrintOptions(): PrintOptions {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE) ?? 'null') as Partial<PrintOptions> | null
    if (!raw) return { ...DEFAULTS }
    return {
      ...DEFAULTS,
      ...raw,
      zones: Array.isArray(raw.zones) ? raw.zones : DEFAULTS.zones,
      rowsPerPage: Math.min(40, Math.max(4, Number(raw.rowsPerPage) || DEFAULTS.rowsPerPage)),
    }
  } catch {
    return { ...DEFAULTS }
  }
}

function savePrintOptions(options: PrintOptions) {
  try {
    localStorage.setItem(STORAGE, JSON.stringify(options))
  } catch {
    // Sin almacenamiento (modo privado): se imprime igual, solo no se recuerda.
  }
}

type Sheet = { zone: PlanZone; rows: PlanZone['rows']; page: number; pages: number }

// Las zonas se guardan por id y al preparar la edición del año que viene los ids
// cambian: una selección de la edición anterior no debe dejar la impresión vacía.
export function zonasVigentes(plan: Plan, seleccion: string[]): string[] {
  const ids = new Set(plan.zones.map((zone) => zone.id))
  return seleccion.filter((id) => ids.has(id))
}

function sheetsFor(plan: Plan, options: PrintOptions): Sheet[] {
  const zonas = plan.zones.filter(
    (zone) => options.zones.length === 0 || options.zones.includes(zone.id),
  )
  const perPage = Math.min(40, Math.max(4, options.rowsPerPage))
  const sheets: Sheet[] = []
  for (const zone of zonas) {
    const rows = options.skipEmptyRows
      ? zone.rows.filter((row) => row.seats.some((seat) => seat.participantId))
      : zone.rows
    if (rows.length === 0) continue
    const pages = Math.ceil(rows.length / perPage)
    for (let page = 0; page < pages; page += 1) {
      sheets.push({
        zone,
        rows: rows.slice(page * perPage, (page + 1) * perPage),
        page: page + 1,
        pages,
      })
    }
  }
  return sheets
}

export function PrintPlan({ plan, onClose }: { plan: Plan; onClose: () => void }) {
  const [options, setOptions] = useState<PrintOptions>(() => {
    const guardadas = readPrintOptions()
    return { ...guardadas, zones: zonasVigentes(plan, guardadas.zones) }
  })

  // Mientras esta vista está abierta, al imprimir se oculta la aplicación y
  // sale solo el cuadernillo.
  useEffect(() => {
    document.documentElement.classList.add('imprimiendo')
    return () => document.documentElement.classList.remove('imprimiendo')
  }, [])

  useEffect(() => {
    savePrintOptions(options)
  }, [options])

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [onClose])

  const sheets = useMemo(() => sheetsFor(plan, options), [plan, options])
  const ocupadas = useMemo(
    () =>
      plan.zones
        .flatMap((zone) =>
          zone.rows.flatMap((row) => row.seats.filter((seat) => seat.participantId)),
        )
        .length,
    [plan],
  )

  const set = (patch: Partial<PrintOptions>) => setOptions((current) => ({ ...current, ...patch }))

  const toggleZone = (id: string) => {
    setOptions((current) => {
      const todas = plan.zones.map((zone) => zone.id)
      const marcadas = current.zones.length === 0 ? todas : zonasVigentes(plan, current.zones)
      const next = marcadas.includes(id)
        ? marcadas.filter((zoneId) => zoneId !== id)
        : [...marcadas, id]
      // Si están todas marcadas se guarda "todas" (lista vacía) y si no queda
      // ninguna se vuelve a todas: nunca se queda sin nada que imprimir.
      return { ...current, zones: next.length === 0 || next.length === todas.length ? [] : next }
    })
  }

  const marcada = (id: string) => options.zones.length === 0 || options.zones.includes(id)

  return createPortal(
    <div className="print-panel fixed inset-0 z-50 overflow-auto bg-stone-200 print:static print:overflow-visible print:bg-white">
      <style>{`@page { size: A4 ${options.landscape ? 'landscape' : 'portrait'}; margin: 10mm; }`}</style>

      <div className="no-print sticky top-0 z-10 border-b border-stone-300 bg-white px-4 py-3 shadow-sm">
        <div className="mx-auto max-w-5xl space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-stone-900">
              Imprimir el plano · {plan.edition.title}
              {plan.venue ? ` · Ofrenda de ${plan.venue.name}` : ''}
            </h2>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="rounded-lg bg-[#8a1c2b] px-4 py-2 text-sm font-semibold text-white hover:bg-[#6b1421]"
              >
                Imprimir
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700"
              >
                Cerrar
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-x-5 gap-y-3 text-sm">
            <fieldset className="min-w-0">
              <legend className="mb-1 text-xs font-semibold tracking-wide text-stone-500 uppercase">
                Zonas
              </legend>
              <div className="flex flex-wrap gap-3">
                {plan.zones.map((zone) => (
                  <label key={zone.id} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={marcada(zone.id)}
                      onChange={() => toggleZone(zone.id)}
                      className="h-4 w-4"
                    />
                    <span className="text-stone-700">{zone.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={options.names}
                onChange={(event) => set({ names: event.target.checked })}
                className="h-4 w-4"
              />
              <span className="text-stone-700">Nombres</span>
            </label>

            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={options.skipEmptyRows}
                onChange={(event) => set({ skipEmptyRows: event.target.checked })}
                className="h-4 w-4"
              />
              <span className="text-stone-700">Saltar filas sin nadie</span>
            </label>

            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={options.landscape}
                onChange={(event) => set({ landscape: event.target.checked })}
                className="h-4 w-4"
              />
              <span className="text-stone-700">A4 horizontal</span>
            </label>

            <label className="flex items-center gap-1.5">
              <span className="text-stone-700">Filas por hoja</span>
              <input
                type="number"
                min={4}
                max={40}
                value={options.rowsPerPage}
                onChange={(event) =>
                  set({
                    rowsPerPage: Math.min(40, Math.max(4, Number(event.target.value) || 4)),
                  })
                }
                className="w-16 rounded-lg border border-stone-300 px-2 py-1 text-sm"
              />
            </label>

            <p className="text-xs text-stone-500">
              {sheets.length} {sheets.length === 1 ? 'hoja' : 'hojas'} · {ocupadas} plazas ocupadas
            </p>
          </div>
        </div>
      </div>

      <div className="print-sheet mx-auto max-w-5xl space-y-6 overflow-x-auto p-4 print:max-w-none print:space-y-0 print:overflow-visible print:p-0">
        {sheets.length === 0 && (
          <p className="no-print rounded-xl bg-white p-6 text-center text-sm text-stone-600">
            No hay nada que imprimir con estas opciones.
          </p>
        )}

        {sheets.map((sheet) => {
          const maxSeats = Math.max(1, ...sheet.rows.map((row) => row.seats.length))
          return (
            <article
              key={`${sheet.zone.id}-${sheet.page}`}
              style={{
                width: options.landscape ? '297mm' : '210mm',
                minHeight: options.landscape ? '210mm' : '297mm',
              }}
              className="print-page mx-auto rounded-lg bg-white p-5 shadow print:mx-0 print:w-auto print:min-h-0 print:rounded-none print:p-0 print:shadow-none"
            >
              <header className="mb-2 flex items-baseline justify-between gap-3 border-b border-stone-300 pb-1">
                <div>
                  <p className="text-[8pt] font-semibold tracking-wide text-stone-500 uppercase">
                    Ofrenda de Flores · {plan.edition.year}
                    {plan.venue ? ` · ${plan.venue.name}` : ''}
                  </p>
                  <h3 className="text-[14pt] leading-tight font-bold text-stone-900">
                    {sheet.zone.name}
                  </h3>
                </div>
                <p className="text-right text-[8pt] text-stone-600">
                  <span className="block">{fechaLargaDeValencia(new Date())}</span>
                  <span className="block">
                    hoja {sheet.page} de {sheet.pages}
                  </span>
                </p>
              </header>

              <table className="w-full table-fixed border-collapse">
                <tbody>
                  {sheet.rows.map((row) => (
                    <tr key={row.id} className="h-[10mm]">
                      <th
                        scope="row"
                        className="w-[16mm] border border-stone-300 px-1 py-1 text-left align-middle text-[7.5pt] font-semibold text-stone-700"
                      >
                        {row.label}
                      </th>
                      {Array.from({ length: maxSeats }, (_, index) => {
                        const seat = row.seats[index]
                        if (!seat) {
                          return (
                            <td
                              key={`hueco-${index}`}
                              className="border border-stone-200 bg-stone-50"
                            />
                          )
                        }
                        const ocupada = Boolean(seat.participantId)
                        return (
                          <td
                            key={seat.seatId}
                            className={`border px-1 py-1 align-top ${
                              ocupada
                                ? 'border-stone-400 bg-white'
                                : seat.blocked
                                  ? 'border-stone-200 bg-stone-200'
                                  : 'border-stone-200 bg-stone-50'
                            }`}
                          >
                            <span className="block text-[6.5pt] leading-none text-stone-500">
                              {seat.position}
                            </span>
                            {options.names && ocupada && (
                              <span className="mt-0.5 block text-[7.5pt] leading-tight font-semibold text-stone-900">
                                {seat.name ?? '—'}
                                {seat.isFallero === false && ' *'}
                              </span>
                            )}
                            {!ocupada && seat.blocked && (
                              <span className="mt-0.5 block text-[6.5pt] leading-tight text-stone-600">
                                bloqueada
                              </span>
                            )}
                            {!ocupada && seat.reservedFor && (
                              <span className="mt-0.5 block text-[6.5pt] leading-tight font-semibold text-amber-800">
                                {seat.reservedFor}
                              </span>
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>

              <footer className="mt-2 flex justify-between gap-3 text-[7pt] text-stone-500">
                <span>
                  {sheet.zone.rows.reduce((sum, row) => sum + row.seats.length, 0)} plazas ·{' '}
                  {sheet.zone.rows
                    .flatMap((row) => row.seats)
                    .filter((seat) => !seat.participantId && !seat.blocked).length}{' '}
                  libres en la zona
                </span>
                <span>Plaza numerada · con nombre: ocupada · gris: bloqueada</span>
              </footer>
            </article>
          )
        })}
      </div>
    </div>,
    document.body,
  )
}
