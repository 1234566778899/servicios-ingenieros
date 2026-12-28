import { fmtDate } from '../lib/format';
import { CURRENCIES, lineTotal, money } from '../lib/quotes';
import type { Quote, QuoteItem, QuoteSettings } from '../lib/types';
import logo from '../assets/logo.png?inline';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const lines = (s: string) => esc(s).replace(/\n/g, '<br/>');

const CSS = `
  @page { size: A4; margin: 14mm 15mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; font-size: 9.5pt; color: #1b1b1b; background: #e8e8e8; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sheet { width: 210mm; min-height: 297mm; padding: 14mm 15mm; margin: 0 auto; background: #fff; }
  @media print { body { background: #fff; } .sheet { width: auto; min-height: 0; padding: 0; } }
  .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 10mm; }
  .top img { width: 52mm; display: block; margin-bottom: 2mm; }
  .muted { color: #555; font-size: 8.5pt; line-height: 1.45; }
  .code { border: 1.5px solid #1f4e79; border-radius: 4px; text-align: center; min-width: 62mm; }
  .code b { display: block; background: #1f4e79; color: #fff; padding: 5px 8px; font-size: 11pt; letter-spacing: .06em; }
  .code span { display: block; padding: 6px 8px; font-size: 12pt; font-weight: bold; }
  h1 { font-size: 12pt; margin: 6mm 0 3mm; color: #1f4e79; }
  table { width: 100%; border-collapse: collapse; }
  .kv td { padding: 3px 6px; border: 1px solid #c9d3de; vertical-align: top; }
  .kv td:nth-child(odd) { background: #f1f5f9; font-weight: bold; width: 26mm; font-size: 8.5pt; }
  .items { margin-top: 5mm; }
  .items th { background: #1f4e79; color: #fff; font-size: 8.5pt; padding: 5px 6px; text-align: left; }
  .items td { padding: 5px 6px; border-bottom: 1px solid #d5dce4; vertical-align: top; line-height: 1.4; }
  .items tr { page-break-inside: avoid; }
  .items .n { text-align: right; white-space: nowrap; }
  .totals { width: 76mm; margin: 4mm 0 0 auto; page-break-inside: avoid; }
  .totals td { padding: 4px 6px; } .totals td:last-child { text-align: right; white-space: nowrap; }
  .totals .t td { background: #1f4e79; color: #fff; font-weight: bold; font-size: 11pt; }
  .box { margin-top: 6mm; page-break-inside: avoid; }
  .box h2 { font-size: 9.5pt; margin: 0 0 2mm; padding-bottom: 1mm; border-bottom: 1.5px solid #1f4e79; color: #1f4e79; }
  .box p { margin: 0 0 1.5mm; line-height: 1.45; }
`;

/** Documento para el cliente. Nunca lleva costos, proveedores, comisiones ni notas internas. */
export function quoteHtml(q: Quote, items: QuoteItem[], st: QuoteSettings, site: string, author: string) {
  const kv: [string, string][] = [
    ['Cliente', q.client_name], ['RUC', q.client_ruc ?? ''], ['Dirección', q.client_address ?? ''], ['Atención', q.contact_name ?? ''],
    ['Sede', site], ['Moneda', CURRENCIES.find((c) => c.id === q.currency)!.label],
    ['Fecha', fmtDate(q.issue_date)], ['Válida hasta', q.valid_until ? fmtDate(q.valid_until) : ''],
  ];
  const shown = kv.filter(([, v]) => v);
  const rows: string[] = [];
  for (let i = 0; i < shown.length; i += 2) {
    const cells = shown.slice(i, i + 2).map(([k, v]) => `<td>${k}</td><td>${esc(v)}</td>`).join('');
    rows.push(`<tr>${cells}${i + 1 < shown.length ? '' : '<td></td><td></td>'}</tr>`);
  }
  const terms = ([['Forma de pago', q.payment_terms], ['Plazo de ejecución', q.delivery_time], ['Garantía', q.warranty]] as const).filter(([, v]) => v);
  const company = [st.company_ruc && `RUC ${st.company_ruc}`, st.company_address, [st.company_phone, st.company_email].filter(Boolean).join(' · ')].filter(Boolean) as string[];
  const m = (n: number) => money(n, q.currency);
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"/><title>${esc(`${q.code} ${q.client_name}`)}</title><style>${CSS}</style></head><body><div class="sheet">
  <div class="top">
    <div><img src="${logo}" alt="${esc(st.company_name)}"/><div class="muted">${company.map(esc).join('<br/>')}</div></div>
    <div class="code"><b>COTIZACIÓN</b><span>${esc(q.code)}${q.revision > 1 ? ` · Rev. ${q.revision}` : ''}</span></div>
  </div>
  <h1>${esc(q.subject)}</h1>
  <table class="kv">${rows.join('')}</table>
  <table class="items">
    <thead><tr><th style="width:9mm">N.º</th><th>Descripción</th><th style="width:14mm">Und.</th><th class="n" style="width:17mm">Cant.</th><th class="n" style="width:27mm">P. unitario</th><th class="n" style="width:29mm">Importe</th></tr></thead>
    <tbody>${items.map((it, i) => `<tr><td>${i + 1}</td><td>${lines(it.description)}</td><td>${esc(it.unit)}</td><td class="n">${it.quantity}</td><td class="n">${m(it.unit_price)}</td><td class="n">${m(lineTotal(it.quantity, it.unit_price))}</td></tr>`).join('')}</tbody>
  </table>
  <table class="totals">
    <tr><td>Subtotal</td><td>${m(q.subtotal)}</td></tr>
    <tr><td>IGV (${q.igv_rate} %)</td><td>${m(q.igv)}</td></tr>
    <tr class="t"><td>TOTAL</td><td>${m(q.total)}</td></tr>
  </table>
  ${terms.length ? `<div class="box"><h2>Condiciones comerciales</h2>${terms.map(([k, v]) => `<p><b>${k}:</b> ${lines(v!)}</p>`).join('')}</div>` : ''}
  ${q.notes ? `<div class="box"><h2>Observaciones</h2><p>${lines(q.notes)}</p></div>` : ''}
  ${st.bank_accounts ? `<div class="box"><h2>Cuentas bancarias</h2><p>${lines(st.bank_accounts)}</p></div>` : ''}
  <div class="box"><p>Atentamente,</p><p><b>${esc(author)}</b><br/>${esc(st.company_name)}</p></div>
  </div></body></html>`;
}
