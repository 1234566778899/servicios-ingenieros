import { supabase, must, fetchAll } from './supabase';
import { today } from './format';
import type { Quote, QuoteItem, QuoteSettings, QuoteStatus, Supplier } from './types';

export const QUOTE_STATUSES: QuoteStatus[] = ['Borrador', 'Enviada', 'Aprobada', 'Rechazada', 'Anulada'];
export const CURRENCIES = [{ id: 'PEN', label: 'Soles (S/)', symbol: 'S/' }, { id: 'USD', label: 'Dólares (US$)', symbol: 'US$' }] as const;

export function money(n: number | null | undefined, currency: string = 'PEN') {
  const symbol = CURRENCIES.find((c) => c.id === currency)?.symbol ?? currency;
  const v = Number(n ?? 0);
  return `${v < 0 ? '−' : ''}${symbol}\u00a0${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** cantidad × precio redondeado a céntimos, con enteros (cantidad: 3 decimales; precio: 2) para dar lo mismo que la base */
export const lineTotal = (quantity: number, unit: number) => Math.round((Math.round(quantity * 1000) * Math.round(unit * 100)) / 1000) / 100;

export function quoteTotals(items: Pick<QuoteItem, 'quantity' | 'unit_price' | 'unit_cost' | 'commission'>[], igvRate: number) {
  const cents = (f: (i: (typeof items)[number]) => number) => items.reduce((a, i) => a + Math.round(f(i) * 100), 0);
  const subtotal = cents((i) => lineTotal(i.quantity, i.unit_price));
  const cost = cents((i) => lineTotal(i.quantity, i.unit_cost));
  const commission = cents((i) => i.commission);
  const igv = Math.round((subtotal * Math.round(igvRate * 100)) / 10000);
  return {
    subtotal: subtotal / 100, igv: igv / 100, total: (subtotal + igv) / 100, cost: cost / 100, commission: commission / 100,
    profit: (subtotal - cost - commission) / 100,
  };
}

/** Utilidad sobre el precio de venta sin IGV */
export const marginPct = (profit: number, subtotal: number) => (subtotal > 0 ? `${((profit / subtotal) * 100).toFixed(1)} %` : '—');

/** Una enviada cuya vigencia ya pasó se muestra como «Vencida» (el estado guardado no cambia) */
export const shownStatus = (q: Pick<Quote, 'status' | 'valid_until'>) =>
  q.status === 'Enviada' && q.valid_until && q.valid_until < today() ? 'Vencida' : q.status;

export async function loadQuote(id: string) {
  const [quote, items] = await Promise.all([
    supabase.from('quotes').select('*').eq('id', id).single().then((r) => must(r) as Quote),
    fetchAll<QuoteItem>((a, b) => supabase.from('quote_items').select('*').eq('quote_id', id).order('position').order('id').range(a, b)),
  ]);
  return { quote, items };
}

export const loadSettings = async () => must(await supabase.from('quote_settings').select('*').single()) as QuoteSettings;
export const loadSuppliers = () => fetchAll<Supplier>((a, b) => supabase.from('suppliers').select('*').order('name').order('id').range(a, b));

export async function setQuoteStatus(q: Quote, status: QuoteStatus, note?: string, clientOrder?: string) {
  return must(await supabase.rpc('set_quote_status', {
    p_id: q.id, p_version: q.version, p_status: status, p_note: note || null, p_client_order: clientOrder || null,
  })) as Quote;
}

export const duplicateQuote = async (id: string) => must(await supabase.rpc('duplicate_quote', { p_id: id })) as Quote;
