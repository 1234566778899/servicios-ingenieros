import { fetchAll, must, supabase } from './supabase';
import { today } from './format';
import type { BillableQuote, BillingSettings, Invoice, InvoiceItem, InvoicePayment, InvoiceType } from './types';

export const INVOICE_TYPES: InvoiceType[] = ['Factura', 'Boleta', 'Nota de crédito'];
export const PAYMENT_METHODS = ['Transferencia', 'Depósito', 'Detracción', 'Retención', 'Cheque', 'Efectivo', 'Otro'];
/** Situación que se muestra: combina el estado guardado con el saldo y el vencimiento */
export const INVOICE_FILTERS = ['Borrador', 'Por cobrar', 'Vencida', 'Pagada', 'Anulada'] as const;

export function shownInvoiceStatus(v: Pick<Invoice, 'status' | 'doc_type' | 'balance' | 'due_date' | 'paid'>) {
  if (v.status !== 'Emitida' || v.doc_type === 'Nota de crédito') return v.status;
  if (v.balance <= 0) return 'Pagada';
  if (v.due_date < today()) return 'Vencida';
  return v.paid > 0 ? 'Cobro parcial' : 'Por cobrar';
}

export const SUNAT_FILTERS = ['No enviada', 'Sin confirmar', 'Pendiente', 'Aceptada', 'Rechazada', 'De baja'] as const;
/** Estado en SUNAT. «Sin confirmar»: registro manual que nadie verificó todavía */
export const shownSunat = (v: Pick<Invoice, 'status' | 'sunat_status'>) => v.sunat_status ?? (v.status === 'Borrador' ? 'No enviada' : 'Sin confirmar');

export type InvoiceNumbers = Record<InvoiceType, { series: string; last: number }>;
/** Último número de la serie de cada tipo; el siguiente lo asigna la app al emitir */
export const loadInvoiceNumbers = async () => must(await supabase.rpc('invoice_numbers')) as InvoiceNumbers;

export const loadBillingSettings = async () => must(await supabase.from('billing_settings').select('*').single()) as BillingSettings;
/** Cotizaciones del cliente por facturar; `invoice` es el comprobante que se edita, que no cuenta como facturado */
export const loadBillable = async (client: string, invoice?: string) =>
  must(await supabase.rpc('billable_quotes', { p_client: client, p_invoice: invoice ?? null })) as BillableQuote[];
/** Facturado de la cotización sin IGV y cantidad por ítem */
export const loadQuoteBilling = async (quote: string) =>
  must(await supabase.rpc('quote_billing', { p_quote: quote })) as { billed: number; items: Record<string, number> };

export async function loadInvoice(id: string) {
  const [invoice, items, services] = await Promise.all([
    supabase.from('invoices').select('*').eq('id', id).single().then((r) => must(r) as Invoice),
    fetchAll<InvoiceItem>((a, b) => supabase.from('invoice_items').select('id, quote_id, quote_item_id, description, unit, quantity, unit_price').eq('invoice_id', id).order('position').order('id').range(a, b)),
    supabase.from('invoice_services').select('service_id').eq('invoice_id', id).then((r) => (must(r) as { service_id: string }[]).map((x) => x.service_id)),
  ]);
  return { invoice, items, services };
}

export const loadPayments = async (id: string) =>
  must(await supabase.from('invoice_payments').select('*').eq('invoice_id', id).order('paid_on').order('created_at')) as InvoicePayment[];

/** Emisión electrónica: la clave del proveedor solo la conoce la Edge Function */
export async function providerAction(action: 'emitir' | 'consultar' | 'anular', v: Pick<Invoice, 'id' | 'version'>, reason?: string) {
  const { data, error } = await supabase.functions.invoke('emitir-comprobante', { body: { action, id: v.id, version: v.version, reason } });
  if (error) {
    // El motivo viene en el cuerpo de la respuesta
    const body = await (error as any).context?.json?.().catch(() => null);
    throw new Error(body?.error ?? error.message);
  }
  return data as { status: string; message: string | null };
}

export async function invoiceFileUrl(path: string) {
  const { data, error } = await supabase.storage.from('invoices').createSignedUrl(path, 300);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}

/** Sube el PDF o XML oficial y, si había otro, borra el anterior */
export async function attachInvoiceFile(v: Invoice, kind: 'pdf' | 'xml', file: File) {
  const path = `${v.id}/${Date.now()}.${kind}`;
  const up = await supabase.storage.from('invoices').upload(path, file, { contentType: kind === 'pdf' ? 'application/pdf' : 'application/xml' });
  if (up.error) throw new Error(up.error.message);
  const { error } = await supabase.rpc('set_invoice_file', { p_id: v.id, p_kind: kind, p_path: path });
  if (error) { await supabase.storage.from('invoices').remove([path]); throw new Error(error.message); }
  const old = v[`${kind}_path`];
  if (old) await supabase.storage.from('invoices').remove([old]);
}
