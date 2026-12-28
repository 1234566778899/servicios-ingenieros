import type { SheetData } from 'write-excel-file/universal-single-thread';

export interface Column { key: string; label: string; money?: boolean; date?: boolean; width?: number; /** Texto calculado a partir de la fila */ calc?: (row: any) => string }
export interface Sheet { name: string; columns: Column[]; rows: Record<string, any>[] }

/** Descarga un .xlsx con una hoja por tabla. Se usa la versión de un solo hilo: la otra crea workers, que la CSP del sitio bloquea. */
export async function downloadExcel(fileName: string, sheets: Sheet[]) {
  const { default: write } = await import('write-excel-file/universal-single-thread');
  const blob = await write(sheets.map((s) => ({
    sheet: s.name, stickyRowsCount: 1, columns: s.columns.map((c) => ({ width: c.width ?? (c.money ? 16 : 14) })),
    data: [
      s.columns.map((c) => ({ value: c.label, fontWeight: 'bold' as const })),
      ...s.rows.map((r) => s.columns.map((c) => {
        const v = c.calc ? c.calc(r) : r[c.key];
        if (v == null || v === '') return null;
        if (c.date) return { value: new Date(`${v}T00:00:00Z`), type: Date, format: 'dd/mm/yyyy' };
        return typeof v === 'number' ? { value: c.money ? Math.round(v * 100) / 100 : v, type: Number, ...(c.money ? { format: '#,##0.00' } : {}) } : { value: String(v), type: String };
      })),
    ] as SheetData,
  }))).toBlob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
