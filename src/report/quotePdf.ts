import { fmtDate } from '../lib/format';
import type { Quote, QuoteItem, QuoteSettings } from '../lib/types';
import { pdfFileName, renderPdf } from './documentPdf';

/**
 * Lo que muestra el documento. Nunca incluye costos, proveedores, comisiones ni notas internas.
 * Los importes van sin IGV (pedido del cliente): el total es el subtotal.
 */
export interface QuoteDoc {
  quote: Quote; items: QuoteItem[]; settings: QuoteSettings; site: string; siteAddress: string;
}

export const renderQuotePdf = ({ quote: q, items, settings, site, siteAddress }: QuoteDoc) => renderPdf({
  type: 'Cotización', code: `${q.code}${q.revision > 1 ? ` - Rev. ${q.revision}` : ''}`, footCode: q.code, subject: q.subject, company: settings, client: q.client_name,
  left: [['Fecha de emisión', fmtDate(q.issue_date)], ['Señor(es)', q.client_name], ['RUC', q.client_ruc], ['Dirección', q.client_address],
    ['Atención', q.contact_name], ['Lugar del servicio', [site, siteAddress].filter(Boolean).join('\n')]],
  right: [['Válida hasta', q.valid_until && fmtDate(q.valid_until)], ['Tipo de moneda', q.currency === 'USD' ? 'DÓLARES AMERICANOS' : 'SOLES'], ['Forma de pago', q.payment_terms]],
  wide: ['Asunto', q.subject],
  items, currency: q.currency, totals: [[q.igv_rate > 0 ? 'Total (sin IGV)' : 'Total', q.subtotal]],
  terms: [['Plazo de ejecución', q.delivery_time], ['Garantía', q.warranty], ['Observaciones', q.notes], ['Cuentas bancarias', settings.bank_accounts]],
  stamp: q.status === 'Anulada' ? 'ANULADA' : undefined,
});

export const quoteFileName = (q: Quote) => pdfFileName(`${q.code}${q.revision > 1 ? ` Rev${q.revision}` : ''}`, q.client_name);
