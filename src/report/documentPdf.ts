import { jsPDF } from 'jspdf';
import { amountWords } from '../lib/amountWords';
import { CURRENCIES, lineTotal } from '../lib/quotes';
import type { Quote, QuoteItem, QuoteSettings } from '../lib/types';
import logo from '../assets/logo.png?inline';
import regular from '../assets/fonts/Arimo_400Regular.ttf?url';
import bold from '../assets/fonts/Arimo_700Bold.ttf?url';

type Pair = readonly [label: string, value: string | null | undefined];
type Line = Pick<QuoteItem, 'description' | 'unit' | 'quantity' | 'unit_price'>;
/** Documento A4 con el estilo de la factura electrónica de SUNAT. Lo usan las cotizaciones y las copias de comprobantes; los datos vacíos no se muestran. */
export interface PdfSpec {
  type: string; code: string; footCode: string; subject: string; company: QuoteSettings; client: string;
  left: Pair[]; right: Pair[]; wide?: Pair; items: Line[]; currency: Quote['currency'];
  /** El último es el importe que va en letras */
  totals: [label: string, value: number][];
  terms: Pair[];
  /** Marca de agua */
  stamp?: string;
  /** Aclaración bajo el número (primera hoja) y al pie de todas */
  copy?: { label: string; legend: string };
}

type Weight = 'normal' | 'bold';
// A4 en mm: marco de la hoja, recuadros interiores y texto
const W = 210;
const H = 297;
const FRAME = 12;
const BOX = 14;
const M = 16.5;
const R = W - M;
const FRAME_END = 282;
const LIMIT = 280; // el contenido termina aquí
const num = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

let fonts: Promise<string[]> | null = null;
/** La letra en base64 (se descarga una sola vez, al generar el primer documento) */
function loadFonts() {
  fonts ??= Promise.all([regular, bold].map(async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error('No se pudo cargar la letra del documento. Inténtalo de nuevo.');
    const bytes = new Uint8Array(await res.arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(s);
  }));
  fonts.catch(() => { fonts = null; });
  return fonts;
}

export async function renderPdf({ type, code, footCode, subject, company: st, client, left, right, wide, items, currency, totals, terms: conditions, stamp, copy }: PdfSpec): Promise<Blob> {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  (await loadFonts()).forEach((data, i) => {
    const style = (['normal', 'bold'] as const)[i];
    doc.addFileToVFS(`Arimo-${style}.ttf`, data);
    doc.addFont(`Arimo-${style}.ttf`, 'Arimo', style);
  });
  doc.setProperties({ title: `${type} ${footCode}`, author: st.company_name, subject });
  doc.setDrawColor(0);

  /* ── Utilidades ── */
  const SIZE = 8.5;
  const STEP = 3.9;
  const font = (size = SIZE, weight: Weight = 'normal') => {
    doc.setFont('Arimo', weight);
    doc.setFontSize(size);
    doc.setTextColor(0);
  };
  const clean = (t: string) => t.replace(/\r/g, '').replace(/[\t\u00a0]/g, ' ');
  const wrap = (t: string, w: number, size = SIZE, weight: Weight = 'normal'): string[] => {
    font(size, weight);
    return doc.splitTextToSize(clean(t).trim(), w);
  };
  const lines = (ls: string[], x: number, y: number, step = STEP) => ls.forEach((l, i) => doc.text(l, x, y + i * step));
  const rule = (x1: number, x2: number, y: number) => { doc.setLineWidth(0.25); doc.line(x1, y, x2, y); };
  const box = (x: number, y: number, w: number, h: number, width = 0.25) => { doc.setLineWidth(width); doc.rect(x, y, w, h); };
  /** Número alineado a la derecha; si no cabe en `max`, se reduce la letra */
  const figure = (t: string, x: number, y: number, max: number, weight: Weight = 'normal') => {
    font(SIZE, weight);
    const w = doc.getTextWidth(t);
    if (w > max) doc.setFontSize((SIZE * max) / w);
    doc.text(t, x, y, { align: 'right' });
  };
  const symbol = CURRENCIES.find((c) => c.id === currency)!.symbol;
  const heading = type.toUpperCase();

  /* ── Cabeceras ── */
  /** «Etiqueta : valor»; devuelve la posición de la fila siguiente */
  function field(k: string, v: string, x: number, colon: number, max: number, y: number) {
    const ls = wrap(v, max - colon - 2.5, SIZE, 'bold');
    font();
    doc.text(k, x, y);
    doc.text(':', colon, y);
    font(SIZE, 'bold');
    lines(ls, colon + 2.5, y);
    return y + ls.length * STEP + 1.2;
  }
  function firstHeader() {
    doc.addImage(logo, 'PNG', M, 15.5, 54, (54 * 113) / 400);
    const contact = [st.company_phone, st.company_email].filter(Boolean).join('  -  ');
    const company = [...(st.company_address ? wrap(st.company_address, 100) : []), ...(contact ? wrap(contact, 100) : [])];
    font();
    lines(company, M, 35.5);

    // Recuadro con el tipo de documento, el RUC y el número
    const title = [heading, st.company_ruc && `RUC: ${st.company_ruc}`, code, copy?.label].filter((t): t is string => !!t);
    const bx = 130;
    const bw = W - BOX - bx;
    box(bx, 15, bw, title.length * 5.2 + 3.6, 0.6);
    font(11, 'bold');
    title.forEach((t, i) => doc.text(t, bx + bw / 2, 20.6 + i * 5.2, { align: 'center' }));

    let y = Math.max(35.5 + company.length * STEP, 15 + title.length * 5.2 + 3.6) - 0.5;
    rule(FRAME, W - FRAME, y);
    y += 5;

    const split = 128; // desde aquí, la columna de la derecha
    let ly = y;
    let ry = y;
    for (const [k, v] of left) if (v) ly = field(k, v, M, 47, split - 4, ly);
    for (const [k, v] of right) if (v) ry = field(k, v, split, 153, R, ry);
    const end = Math.max(ly, ry);
    return (wide?.[1] ? field(wide[0], wide[1], M, 47, R, end) : end) - 1.5;
  }
  function nextHeader() {
    doc.addImage(logo, 'PNG', M, 14.5, 34, (34 * 113) / 400);
    font(9.5, 'bold');
    doc.text(`${heading} ${code}`, R, 18.6, { align: 'right' });
    doc.text(wrap(client, 110)[0] ?? '', R, 22.8, { align: 'right' });
    rule(FRAME, W - FRAME, 26);
    return 28;
  }

  /* ── Tabla: recuadro exterior y títulos subrayados, sin líneas entre filas ni columnas ── */
  const DESC = 63;
  const HEAD = 6.4;
  const GAP = 1.8; // entre ítems
  function tableHead(y: number) {
    const b = y + 4;
    font(SIZE, 'bold');
    doc.text('Ítem', 20.5, b, { align: 'center' });
    doc.text('Cantidad', 34.5, b, { align: 'center' });
    doc.text('Unidad', 52, b, { align: 'center' });
    doc.text('Descripción', DESC, b);
    doc.text('Precio unitario', 168, b, { align: 'right' });
    doc.text('Importe', R, b, { align: 'right' });
    for (const [x1, x2] of [[BOX + 0.8, 26], [26.8, 42], [42.8, 61.5], [62.3, 143], [143.8, 169], [169.8, W - BOX - 0.8]]) rule(x1, x2, y + 5.2);
    return y + HEAD;
  }
  interface Row { n: number; item: Line; text: string[]; first: boolean }
  const rowH = (r: Row) => r.text.length * STEP + GAP;
  const rows: Row[] = items.map((item, i) => ({ n: i + 1, item, first: true, text: wrap(item.description, 80) }));
  function drawRow(r: Row, y: number) {
    const b = y + 3;
    font();
    lines(r.text, DESC, b);
    if (!r.first) return;
    doc.text(String(r.n), 20.5, b, { align: 'center' });
    const unit = wrap(r.item.unit, 18)[0] ?? '';
    doc.text(unit, 52, b, { align: 'center' });
    figure(String(r.item.quantity), 41, b, 14);
    figure(num(r.item.unit_price), 168, b, 24);
    figure(num(lineTotal(r.item.quantity, r.item.unit_price)), R, b, 23.5);
  }

  /* ── Reparto en hojas ── */
  let y = firstHeader();
  let top = y;
  y = tableHead(y);
  /** El recuadro de ítems llega hasta `end` aunque haya pocos: la hoja queda siempre completa */
  const closeTable = (end: number) => box(BOX, top, W - BOX * 2, end - top);
  const continues = () => {
    font(7.5);
    doc.text('Continúa en la página siguiente', R, FRAME_END - 1.6, { align: 'right' });
  };
  const newTable = () => {
    closeTable(END);
    continues();
    doc.addPage();
    top = nextHeader();
    y = tableHead(top);
  };
  const END = LIMIT - 2.5; // deja sitio a «Continúa en la página siguiente»
  const words = wrap(`SON: ${amountWords(totals[totals.length - 1][1], currency)}`, 98, SIZE, 'bold');
  const totalsH = totals.length * 6.2 + 1.2;
  const TOTAL = Math.max(totalsH + 1.5, words.length * STEP + 3.5);
  // Condiciones al pie, bajo el total; si son muy largas van en hojas aparte
  const colon = 47;
  const terms = conditions.filter(([, v]) => v)
    .flatMap(([k, v]) => wrap(v!, R - colon - 2.5).map((t, i) => ({ k: i ? '' : k, t })));
  const termsH = terms.length ? terms.length * STEP + terms.filter((t) => t.k).length * 1.2 + 3.2 : 0;
  const longTerms = termsH > 120;
  const CLOSE = TOTAL + (longTerms ? 2.5 : termsH);
  const FULL = END - 28 - HEAD; // alto para ítems en una hoja de continuación
  const queue = [...rows];
  while (queue.length) {
    const r = queue.shift()!;
    const h = rowH(r);
    // El último ítem acompaña al total y a las condiciones
    const need = !queue.length && h + CLOSE <= FULL ? h + CLOSE : h;
    if (y + need > END && y > top + HEAD && h <= FULL) { newTable(); queue.unshift(r); continue; }
    if (y + h > END) {
      // Ítem más largo que lo que queda de hoja: se parte por líneas
      const fit = Math.floor((END - y - GAP) / STEP);
      if (fit < 1) { newTable(); queue.unshift(r); continue; }
      const part = { ...r, text: r.text.slice(0, fit) };
      drawRow(part, y);
      y += rowH(part);
      queue.unshift({ ...r, text: r.text.slice(fit), first: false });
      newTable();
      continue;
    }
    drawRow(r, y);
    y += h;
  }
  if (y + CLOSE > LIMIT) newTable();
  y = LIMIT - CLOSE;
  closeTable(y);

  /* ── Totales ── */
  y += 1.5;
  const tx = 122;
  box(tx, y, W - BOX - tx, totalsH);
  totals.forEach(([label, value], i) => {
    const ty = y + i * 6.2;
    box(160, ty + 1.2, W - BOX - 1.2 - 160, 5);
    font();
    doc.text(`${label} :`, 158.5, ty + 4.8, { align: 'right' });
    figure(`${symbol} ${num(value)}`, R, ty + 4.8, 31);
  });
  font(SIZE, 'bold');
  lines(words, M, y + 4.8);
  y += TOTAL;

  /* ── Condiciones: «etiqueta : valor» en un recuadro ── */
  const nextPage = () => { continues(); doc.addPage(); y = nextHeader(); };
  if (terms.length) {
    if (longTerms) nextPage();
    else y = LIMIT - termsH + 1.5;
    let start = y;
    y += 4.6;
    terms.forEach((t, i) => {
      if (t.k && i) y += 1.2;
      if (longTerms && y + 3.5 > LIMIT) {
        box(BOX, start, W - BOX * 2, y - STEP + 2.2 - start);
        nextPage();
        start = y;
        y += 4.6;
      }
      if (t.k) {
        font(SIZE, 'bold');
        doc.text(t.k, M, y);
        font();
        doc.text(':', colon, y);
      }
      font();
      doc.text(t.t, colon + 2.5, y);
      y += STEP;
    });
    y += -STEP + 2.2;
    box(BOX, start, W - BOX * 2, y - start);
  }

  /* ── Marco y pie de todas las hojas ── */
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setDrawColor(0);
    box(FRAME, FRAME, W - FRAME * 2, FRAME_END - FRAME);
    font(7.5);
    doc.text(st.company_name, FRAME, 286.5);
    doc.text(`${footCode} - Página ${i} de ${pages}`, W - FRAME, 286.5, { align: 'right' });
    if (copy) doc.text(copy.legend, W / 2, 290.5, { align: 'center' });
    if (stamp) {
      font(92, 'bold');
      doc.setTextColor(225);
      doc.setGState(doc.GState({ opacity: 0.45 }));
      doc.text(stamp, W / 2 + 12, H / 2 + 60, { align: 'center', angle: 45 });
      doc.setGState(doc.GState({ opacity: 1 }));
    }
  }
  return doc.output('blob');
}

export const pdfFileName = (code: string, client: string) =>
  `${code} - ${client.replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 60).replace(/[. ]+$/, '')}.pdf`;
