export function fmtDate(d?: string | null) {
  if (!d) return '—';
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${day}/${m}/${y}`;
}

export function fmtDateTime(d?: string | null) {
  if (!d) return '—';
  const dt = new Date(d);
  return dt.toLocaleString('es-PE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

export function fmtTime(d: Date) {
  return d.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function timeAgo(d?: string | null) {
  if (!d) return '—';
  const mins = Math.round((Date.now() - new Date(d).getTime()) / 60000);
  if (mins < 2) return 'Ahora';
  if (mins < 60) return `hace ${mins} min`;
  const h = Math.round(mins / 60);
  if (h < 24) return `hace ${h} h`;
  const days = Math.round(h / 24);
  return days === 1 ? 'Ayer' : `hace ${days} días`;
}

export function fmtSize(bytes?: number | null) {
  if (!bytes) return '—';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

/** Fecha yyyy-mm-dd en la hora del equipo (toISOString da la fecha UTC: en Perú, desde las 7 p. m. ya es «mañana») */
export const isoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const today = () => isoDate(new Date());

export function pad2(n: number) {
  return String(n).padStart(2, '0');
}

/** "Mantenimiento preventivo" → "Preventivo" para las tablas compactas */
export function shortType(t: string) {
  return t.replace(/^Mantenimiento /, '').replace(/ de equipos$/, '').replace(/ técnica$/, '').replace(/^./, (c) => c.toUpperCase());
}

/** Minúsculas y sin tildes, para buscar sin importar cómo se escribió. */
export const fold = (s?: string | null) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Dirección de la sede con distrito y provincia, sin repetirlos si ya están escritos en la dirección. */
export function siteAddress(site?: { address: string | null; district?: string | null; province?: string | null } | null) {
  if (!site) return '';
  const parts = [site.address ?? ''];
  for (const p of [site.district, site.province]) {
    if (p && !parts.some((x) => fold(x).includes(fold(p)))) parts.push(p);
  }
  return parts.filter(Boolean).join(', ');
}

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** «2026-12» → «dic 26» */
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(2, 4)}`;
