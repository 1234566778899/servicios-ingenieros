import { jsPDF } from 'jspdf';
import { amountWords } from '../lib/amountWords';
import { fmtDate } from '../lib/format';
import { CURRENCIES, lineTotal } from '../lib/quotes';
import type { Quote, QuoteItem, QuoteSettings } from '../lib/types';
import logo from '../assets/logo.png?inline';
import regular from '../assets/fonts/Inter_400Regular.ttf?url';
import semibold from '../assets/fonts/Inter_600SemiBold.ttf?url';
import bold from '../assets/fonts/Inter_700Bold.ttf?url';

/** Lo que muestra el documento. Nunca incluye costos, proveedores, comisiones ni notas internas. */
export interface QuoteDoc {
  quote: Quote; items: QuoteItem[]; settings: QuoteSettings; site: string; siteAddress: string;
  author: { name: string; cargo: string | null };
}

type Weight = 'normal' | 'semibold' | 'bold';
// A4 en mm
const W = 210;
const H = 297;
const M = 16;
const R = W - M;
const CW = W - M * 2;
const BOTTOM = 281; // la hoja útil termina aquí; debajo va el pie
const BLACK = 17;
const GREY = 105;
const LINE = 205;
const num = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

let fonts: Promise<string[]> | null = null;
/** Las tres variantes de la letra en base64 (se descargan una sola vez, al generar el primer documento) */
function loadFonts() {
  fonts ??= Promise.all([regular, semibold, bold].map(async (url) => {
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

export async function renderQuotePdf({ quote: q, items, settings: st, site, siteAddress, author }: QuoteDoc): Promise<Blob> {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  (await loadFonts()).forEach((data, i) => {
    const style = (['normal', 'semibold', 'bold'] as const)[i];
    doc.addFileToVFS(`Inter-${style}.ttf`, data);
    doc.addFont(`Inter-${style}.ttf`, 'Inter', style);
  });
  doc.setProperties({ title: `Cotización ${q.code}`, author: st.company_name, subject: q.subject });

  /* ── Utilidades ── */
  const font = (size: number, weight: Weight = 'normal', gray = BLACK) => {
    doc.setFont('Inter', weight);
    doc.setFontSize(size);
    doc.setTextColor(gray);
  };
  const clean = (t: string) => t.replace(/\r/g, '').replace(/[\t\u00a0]/g, ' ');
  const wrap = (t: string, w: number, size: number, weight: Weight = 'normal'): string[] => {
    font(size, weight);
    return doc.splitTextToSize(clean(t), w);
  };
  const lines = (ls: string[], x: number, y: number, step: number) => ls.forEach((l, i) => doc.text(l, x, y + i * step));
  const rule = (x1: number, y1: number, x2: number, y2: number, width = 0.15, gray = LINE) => {
    doc.setDrawColor(gray);
    doc.setLineWidth(width);
    doc.line(x1, y1, x2, y2);
  };
  /** Número alineado a la derecha; si no cabe en `max`, se reduce la letra */
  const figure = (t: string, x: number, y: number, max: number, size: number, weight: Weight = 'normal', gray = BLACK) => {
    font(size, weight, gray);
    const w = doc.getTextWidth(t);
    if (w > max) doc.setFontSize((size * max) / w);
    doc.text(t, x, y, { align: 'right' });
  };
  const label = (t: string, x: number, y: number, gray = GREY, align: 'left' | 'right' = 'left') => {
    font(6.3, 'semibold', gray);
    const s = t.toUpperCase();
    // jsPDF no cuenta el espacio entre letras al alinear a la derecha
    const w = doc.getTextWidth(s) + 0.18 * s.length;
    doc.text(s, align === 'right' ? x - w + 0.18 : x, y, { charSpace: 0.18 });
  };
  const symbol = CURRENCIES.find((c) => c.id === q.currency)!.symbol;
  const codeText = `${q.code}${q.revision > 1 ? `  ·  Rev. ${q.revision}` : ''}`;

  /* ── Cabeceras ── */
  function firstHeader() {
    doc.addImage(logo, 'PNG', M, 14, 58, (58 * 113) / 400);
    font(27, 'bold');
    doc.text('COTIZACIÓN', R, 21.6, { align: 'right' });
    font(11, 'semibold');
    doc.text(codeText, R, 28.6, { align: 'right' });
    let y = 36.5;
    const company = [st.company_ruc && `RUC ${st.company_ruc}`, st.company_address].filter(Boolean).join('   ·   ');
    if (company) {
      const ls = wrap(company, CW, 7.6);
      font(7.6, 'normal', GREY);
      lines(ls, M, y, 3.6);
      y += ls.length * 3.6;
    }
    rule(M, y, R, y, 0.9, BLACK);

    // Franja de datos
    const meta = [['Fecha de emisión', fmtDate(q.issue_date)], ['Válida hasta', q.valid_until ? fmtDate(q.valid_until) : '—'],
      ['Moneda', q.currency === 'USD' ? 'Dólares americanos' : 'Soles'], ['Forma de pago', q.payment_terms ?? '']].filter(([, v]) => v);
    const cw = CW / meta.length;
    const metaLines = meta.map(([, v]) => wrap(v, cw - 6, 9.5, 'semibold').slice(0, 2));
    const mh = 11 + Math.max(...metaLines.map((l) => l.length)) * 4.2 - 1;
    meta.forEach(([k], i) => {
      const x = M + cw * i + (i ? 4 : 0);
      if (i) rule(M + cw * i, y + 3.5, M + cw * i, y + mh - 2.5);
      label(k, x, y + 5.6);
      font(9.5, 'semibold');
      lines(metaLines[i], x, y + 10.4, 4.2);
    });
    y += mh;
    rule(M, y, R, y);

    // Cliente a la izquierda; lugar y contacto a la derecha
    const top = y + 7;
    const rx = M + 108;
    label('Cliente', M, top);
    const name = wrap(q.client_name, 100, 13, 'bold');
    lines(name, M, top + 6.2, 5.6);
    let ly = top + 6.2 + name.length * 5.6;
    if (q.client_ruc) { font(8.8, 'semibold'); doc.text(`RUC ${q.client_ruc}`, M, ly); ly += 4.5; }
    if (q.client_address) {
      const a = wrap(q.client_address, 100, 8.8);
      font(8.8, 'normal', GREY);
      lines(a, M, ly, 4.2);
      ly += a.length * 4.2;
    }
    let ry = top;
    const side = (k: string, main: string, extra = '') => {
      label(k, rx, ry);
      const a = wrap(main, R - rx, 9.5, 'semibold');
      lines(a, rx, ry + 5.2, 4.4);
      ry += 5.2 + a.length * 4.4;
      if (extra) {
        const b = wrap(extra, R - rx, 8.4);
        font(8.4, 'normal', GREY);
        lines(b, rx, ry - 0.2, 4);
        ry += b.length * 4;
      }
      ry += 3.2;
    };
    if (site) side('Lugar del servicio', site, siteAddress);
    if (q.contact_name) side('Atención', q.contact_name);

    y = Math.max(ly, ry - 3.2) + 1.2;
    rule(M, y, R, y);
    label([q.service_type, q.specialty].filter(Boolean).join('  /  ') || 'Asunto', M, y + 6.5);
    const subject = wrap(q.subject, CW, 13.5, 'bold');
    lines(subject, M, y + 12.8, 5.9);
    return y + 12.8 + subject.length * 5.9 - 1.2;
  }
  function nextHeader() {
    doc.addImage(logo, 'PNG', M, 12, 36, (36 * 113) / 400);
    font(9.5, 'semibold');
    doc.text(codeText, R, 17, { align: 'right' });
    const client = wrap(q.client_name, 100, 7.6)[0];
    font(7.6, 'normal', GREY);
    doc.text(client, R, 21.4, { align: 'right' });
    rule(M, 26, R, 26, 0.9, BLACK);
    return 32;
  }

  /* ── Tabla ── */
  const cols = { n: M, desc: M + 11, unit: M + 99, qty: M + 113, price: M + 128, total: M + 152 };
  const HEAD = 8.4;
  const STEP = 4.25;
  function tableHead(y: number) {
    doc.setFillColor(BLACK, BLACK, BLACK);
    doc.rect(M, y, CW, HEAD, 'F');
    const b = y + 5.3;
    label('N.º', cols.n + 2.4, b, 255);
    label('Descripción', cols.desc + 2.4, b, 255);
    label('Und.', cols.unit + 2.4, b, 255);
    label('Cant.', cols.price - 2.4, b, 255, 'right');
    label(`P. unit. ${symbol}`, cols.total - 2.4, b, 255, 'right');
    label(`Importe ${symbol}`, R - 2.4, b, 255, 'right');
    return y + HEAD;
  }
  interface Row { n: number; item: QuoteItem; text: { t: string; main: boolean }[]; first: boolean }
  const rowH = (r: Row) => r.text.length * STEP + 4.6;
  // La primera línea escrita es el título del ítem; las siguientes, su detalle
  const rows: Row[] = items.map((item, i) => {
    const [title, ...rest] = clean(item.description).split('\n');
    const detail = rest.join('\n').trim();
    const width = cols.unit - cols.desc - 5;
    return {
      n: i + 1, item, first: true,
      text: [
        ...wrap(title, width, 8.9, 'semibold').map((t) => ({ t, main: true })),
        ...(detail ? wrap(detail, width, 8.4).map((t) => ({ t, main: false })) : []),
      ],
    };
  });
  function drawRow(r: Row, y: number) {
    const b = y + 5.4;
    r.text.forEach((l, i) => {
      font(l.main ? 8.9 : 8.4, l.main ? 'semibold' : 'normal', l.main ? BLACK : 80);
      doc.text(l.t, cols.desc + 2.4, b + i * STEP);
    });
    if (r.first) {
      font(8.4, 'normal', GREY);
      doc.text(String(r.n).padStart(2, '0'), cols.n + 2.4, b);
      const unit = wrap(r.item.unit, 11.5, 8.4)[0] ?? '';
      font(8.4, 'normal', GREY);
      doc.text(unit, cols.unit + 2.4, b);
      figure(String(r.item.quantity), cols.price - 2.4, b, 11.5, 8.9);
      figure(num(r.item.unit_price), cols.total - 2.4, b, 20.5, 8.9);
      figure(num(lineTotal(r.item.quantity, r.item.unit_price)), R - 2.4, b, 22.5, 8.9, 'semibold');
    }
    rule(M, y + rowH(r), R, y + rowH(r));
  }
  /** Las columnas siguen hasta `end`: la tabla ocupa toda la hoja aunque haya pocos ítems */
  function tableFrame(top: number, end: number) {
    for (const x of [cols.desc, cols.unit, cols.qty, cols.price, cols.total]) rule(x, top, x, end, 0.15, 222);
    rule(M, end, R, end, 0.5, BLACK);
  }

  /* ── Cierre: total, condiciones y firmas ── */
  interface Block { label: string; text: string[]; x: number; w: number }
  const words = wrap(amountWords(q.total, q.currency), 92, 8.6, 'semibold');
  const short = ([['Plazo de ejecución', q.delivery_time], ['Garantía', q.warranty]] as const).filter(([, v]) => v);
  const shortW = CW / Math.max(1, short.length);
  const shortBlocks: Block[] = short.map(([k, v], i) => ({ label: k, text: wrap(v!, shortW - 6, 8.4), x: M + shortW * i, w: shortW }));
  const long = ([['Observaciones', q.notes], ['Cuentas bancarias', st.bank_accounts]] as const).filter(([, v]) => v);
  // Dos textos largos van lado a lado; uno solo ocupa todo el ancho
  const longW = CW / Math.max(1, long.length);
  const longBlocks: Block[] = long.map(([k, v], i) => ({ label: k, text: wrap(v!, longW - (long.length > 1 ? 6 : 0), 8.4), x: M + longW * i, w: longW }));
  const LSTEP = 4.1;
  const blockH = (bs: Block[]) => (bs.length ? 10.5 + Math.max(...bs.map((b) => b.text.length)) * LSTEP : 0);
  const TOTALS = 30;
  const SIGN = 30;
  const termsH = blockH(shortBlocks) + blockH(longBlocks);
  // Condiciones muy largas: van en hojas propias después del total, con las firmas al final
  const longTerms = termsH > 120;
  const closeH = TOTALS + (longTerms ? 0 : termsH + SIGN);

  function drawTotals(y: number) {
    const x = M + 104;
    label('Importe en letras', M, y + 7);
    font(8.6, 'semibold');
    lines(words, M, y + 12, 4.3);
    const row = (k: string, v: string, yy: number) => {
      font(8.9, 'normal', GREY);
      doc.text(k, x, yy);
      font(8.9, 'semibold');
      doc.text(`${symbol} ${v}`, R - 3.5, yy, { align: 'right' });
    };
    row('Subtotal', num(q.subtotal), y + 6.2);
    row(`IGV (${q.igv_rate} %)`, num(q.igv), y + 11.6);
    doc.setFillColor(BLACK, BLACK, BLACK);
    doc.rect(x - 4, y + 15, R - x + 4, 12.5, 'F');
    font(9, 'bold', 255);
    doc.text('TOTAL', x, y + 22.6);
    figure(`${symbol} ${num(q.total)}`, R - 3.5, y + 23.3, 54, 16, 'bold', 255);
    return y + TOTALS;
  }
  function drawBlocks(bs: Block[], y: number) {
    if (!bs.length) return y;
    rule(M, y, R, y);
    for (const b of bs) {
      label(b.label, b.x, y + 5.6);
      font(8.4, 'normal', 50);
      lines(b.text, b.x, y + 10.2, LSTEP);
    }
    return y + blockH(bs);
  }
  function drawSign(y: number) {
    const half = CW / 2 - 6;
    const x2 = R - half;
    const ly = y + 19;
    rule(M, ly, M + half, ly, 0.35, BLACK);
    rule(x2, ly, R, ly, 0.35, BLACK);
    font(8.9, 'semibold');
    doc.text(author.name, M, ly + 4.6);
    font(7.8, 'normal', GREY);
    doc.text([author.cargo, st.company_name].filter(Boolean).join('  ·  '), M, ly + 8.6);
    font(8.9, 'semibold');
    doc.text('Aceptación del cliente', x2, ly + 4.6);
    font(7.8, 'normal', GREY);
    doc.text('Nombre, firma, sello y fecha', x2, ly + 8.6);
  }

  /* ── Reparto en hojas ── */
  let y = tableHead(firstHeader());
  let top = y;
  const newPage = () => { doc.addPage(); y = tableHead(nextHeader()); top = y; };
  const endPage = () => {
    tableFrame(top, BOTTOM - 5);
    font(7.4, 'normal', GREY);
    doc.text('Continúa en la página siguiente', R, BOTTOM - 1, { align: 'right' });
  };
  const LIMIT = BOTTOM - 5;
  const FULL = LIMIT - 32 - HEAD; // alto para ítems en una hoja de continuación
  const queue = [...rows];
  while (queue.length) {
    const r = queue.shift()!;
    const h = rowH(r);
    // El último ítem acompaña al total: nunca queda una hoja solo con el cierre
    const need = !queue.length && h + closeH <= FULL ? h + closeH - 5 : h;
    if (y + need > LIMIT && y > top) {
      if (h <= FULL) { endPage(); newPage(); queue.unshift(r); continue; }
    }
    if (y + h > LIMIT) {
      // Ítem más largo que lo que queda de hoja: se parte por líneas
      const fit = Math.floor((LIMIT - y - 4.6) / STEP);
      if (fit < 1) { endPage(); newPage(); queue.unshift(r); continue; }
      drawRow({ ...r, text: r.text.slice(0, fit) }, y);
      queue.unshift({ ...r, text: r.text.slice(fit), first: false });
      endPage();
      newPage();
      continue;
    }
    drawRow(r, y);
    y += h;
  }
  if (y + closeH > BOTTOM) { endPage(); newPage(); }
  const close = BOTTOM - closeH;
  tableFrame(top, close);
  y = drawTotals(close);
  if (!longTerms) {
    y = drawBlocks(longBlocks, drawBlocks(shortBlocks, y));
    drawSign(y);
  } else {
    doc.addPage();
    y = nextHeader();
    for (const [k, v] of [...short, ...long]) {
      const text = wrap(v!, CW, 8.4);
      if (y + 16 > BOTTOM) { doc.addPage(); y = nextHeader(); }
      label(k, M, y + 3);
      y += 8;
      for (const l of text) {
        if (y > BOTTOM) { doc.addPage(); y = nextHeader() + 3; }
        font(8.4, 'normal', 50);
        doc.text(l, M, y);
        y += LSTEP;
      }
      y += 5;
    }
    if (y + SIGN > BOTTOM) { doc.addPage(); nextHeader(); }
    drawSign(BOTTOM - SIGN);
  }

  /* ── Pie de todas las hojas ── */
  const pages = doc.getNumberOfPages();
  const foot = [st.company_name, st.company_phone, st.company_email].filter(Boolean).join('   ·   ');
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    rule(M, 285.5, R, 285.5);
    font(7.2, 'normal', GREY);
    doc.text(foot, M, 290);
    doc.text(`${q.code}   ·   Página ${i} de ${pages}`, R, 290, { align: 'right' });
    if (q.status === 'Anulada') {
      font(92, 'bold', 225);
      doc.setGState(doc.GState({ opacity: 0.45 }));
      doc.text('ANULADA', W / 2 + 12, H / 2 + 60, { align: 'center', angle: 45 });
      doc.setGState(doc.GState({ opacity: 1 }));
    }
  }
  return doc.output('blob');
}

export function quoteFileName(q: Quote) {
  const client = q.client_name.replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 60).replace(/[. ]+$/, '');
  return `${q.code}${q.revision > 1 ? ` Rev${q.revision}` : ''} - ${client}.pdf`;
}
