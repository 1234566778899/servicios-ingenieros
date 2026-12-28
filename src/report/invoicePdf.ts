import { fmtDate } from '../lib/format';
import { money } from '../lib/quotes';
import type { Invoice, InvoiceItem, QuoteSettings } from '../lib/types';
import { pdfFileName, renderPdf } from './documentPdf';

/** Copia interna con los datos registrados: el comprobante válido es el que se emitió en SUNAT, y así lo dice el documento. Nunca incluye las notas internas. */
export const renderInvoicePdf = ({ invoice: v, items, settings, quotes, original }: {
  invoice: Invoice; items: InvoiceItem[]; settings: QuoteSettings; quotes: string[]; original: string | null;
}) => {
  const isNote = v.doc_type === 'Nota de crédito';
  return renderPdf({
    type: v.doc_type, code: v.code!, footCode: v.code!, subject: v.client_name, company: settings, client: v.client_name,
    left: [['Fecha de emisión', fmtDate(v.issue_date)], ['Señor(es)', v.client_name], [v.client_doc?.length === 8 ? 'DNI' : 'RUC', v.client_doc], ['Dirección', v.client_address], ['Corrige a', original]],
    right: [['Vencimiento', isNote ? '' : fmtDate(v.due_date)], ['Tipo de moneda', v.currency === 'USD' ? 'DÓLARES AMERICANOS' : 'SOLES'],
      ['Forma de pago', isNote ? '' : v.payment_condition], ['Orden de compra', v.client_order]],
    wide: ['Motivo', isNote ? v.note_reason : ''],
    items, currency: v.currency, totals: [['Subtotal', v.subtotal], [`IGV (${v.igv_rate} %)`, v.igv], ['Total', v.total]],
    terms: [[quotes.length > 1 ? 'Cotizaciones' : 'Cotización', quotes.join(', ')],
      ['Detracción', v.detraction_rate > 0 && !isNote ? `${v.detraction_rate} % - ${money(Math.round(v.total * v.detraction_rate) / 100, v.currency)}` : ''],
      ['Observaciones', v.notes], ['Cuentas bancarias', isNote ? '' : settings.bank_accounts]],
    stamp: v.status === 'Anulada' ? 'ANULADA' : undefined,
    copy: { label: 'COPIA INTERNA', legend: 'Copia para control interno. No reemplaza al comprobante electrónico emitido en SUNAT.' },
  });
};

export const invoiceFileName = (v: Invoice) => pdfFileName(v.code!, v.client_name);
