import { useMemo, useRef, useState } from 'react';
import {
  Button, Caption1, Combobox, Dropdown, Field, Input, MessageBar, MessageBarBody, Option, Text, Textarea, Tooltip, makeStyles, mergeClasses, tokens,
} from '@fluentui/react-components';
import { Add20Regular, Delete16Regular, Save20Regular } from '@fluentui/react-icons';
import { AsyncButton, ErrorBar, Loading, PageHeader, Section } from '../../components/common';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DateInput } from '../../components/DateInput';
import { NumInput } from '../../components/NumInput';
import { useCatalogs } from '../../lib/catalogs';
import { useNavigationBlock, useRouter } from '../../lib/router';
import { must, supabase } from '../../lib/supabase';
import { useAsync } from '../../lib/useAsync';
import { useNotify } from '../../lib/toast';
import { friendlyError } from '../../lib/errors';
import { fmtDate, fold, isoDate, today } from '../../lib/format';
import { CURRENCIES, lineTotal, money, quoteTotals } from '../../lib/quotes';
import { loadBillable, loadBillingSettings, loadInvoice } from '../../lib/invoices';
import type { BillableQuote, BillingSettings, Invoice, InvoiceItem, Service } from '../../lib/types';

const useStyles = makeStyles({
  form: {
    display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '12px 16px', alignItems: 'start',
    '@media (max-width: 1100px)': { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }, '@media (max-width: 600px)': { gridTemplateColumns: 'minmax(0, 1fr)' },
    '& .fui-Dropdown, & .fui-Input, & .fui-Combobox': { minWidth: 0 },
  },
  span2: { gridColumn: 'span 2', '@media (max-width: 600px)': { gridColumn: 'auto' } },
  col: { display: 'flex', flexDirection: 'column', gap: '16px' },
  scroll: { overflowX: 'auto' },
  row: {
    display: 'grid', gridTemplateColumns: '22px minmax(220px, 1fr) 64px 84px 110px 120px 32px', gap: '6px', alignItems: 'start', minWidth: '700px', padding: '4px 0',
    '& .fui-Input': { minWidth: 0, width: '100%' }, '& input': { minWidth: 0, width: '100%' },
  },
  head: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, marginBottom: '4px' },
  quote: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', padding: '8px 12px', marginBottom: '8px', borderRadius: tokens.borderRadiusMedium, backgroundColor: tokens.colorNeutralBackground2 },
  right: { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  calc: { paddingTop: '6px' },
  desc: { width: '100%', minHeight: '32px', '& textarea': { minHeight: '30px', fieldSizing: 'content' } as any },
  bottom: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 320px', gap: '16px', alignItems: 'start', '@media (max-width: 1000px)': { gridTemplateColumns: 'minmax(0, 1fr)' } },
  sum: { display: 'flex', justifyContent: 'space-between', gap: '12px', padding: '4px 0', fontVariantNumeric: 'tabular-nums' },
});

const FORM_KEYS = ['doc_type', 'issue_date', 'due_date', 'client_id', 'client_name', 'client_doc', 'client_address', 'client_email', 'client_order', 'currency', 'exchange_rate', 'igv_rate',
  'payment_condition', 'detraction_rate', 'detraction_code', 'note_reason', 'notes', 'internal_notes'] as const;
type Form = Pick<Invoice, (typeof FORM_KEYS)[number]>;
type Svc = Pick<Service, 'id' | 'code' | 'site_id' | 'execution_date' | 'quote_id'>;

const newItem = (): InvoiceItem => ({ id: crypto.randomUUID(), quote_id: null, quote_item_id: null, description: '', unit: 'UND', quantity: 1, unit_price: 0 });
const addDays = (iso: string, days: number) => { const [y, m, d] = iso.split('-').map(Number); return isoDate(new Date(y, m - 1, d + days)); };
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const sum = (l: InvoiceItem[]) => l.reduce((a, i) => a + Math.round(lineTotal(i.quantity, i.unit_price) * 100), 0) / 100;
const isBlank = (i: InvoiceItem) => !i.description.trim() && !i.unit_price;

/** Líneas con lo que falta facturar de una cotización */
function pending(q: BillableQuote): InvoiceItem[] {
  const rest = q.items.filter((i) => i.quantity > 0).map((i) => ({ id: crypto.randomUUID(), quote_id: q.id, quote_item_id: i.id, description: i.description, unit: i.unit, quantity: r3(i.quantity), unit_price: i.unit_price }));
  // Con un adelanto ya facturado, los ítems suman más de lo que queda: se propone el saldo en una línea
  return !rest.length || sum(rest) > q.left + 0.001 ? [{ ...newItem(), quote_id: q.id, unit: 'GLB', description: `Saldo de ${q.code} ${q.subject}`, unit_price: q.left }] : rest;
}

export function FacturaEditor({ id }: { id?: string }) {
  const cat = useCatalogs();
  const { path, navigate } = useRouter();
  const params = new URLSearchParams(path.split('?')[1] ?? '');
  const quoteParam = params.get('cotizacion');
  const serviceParam = params.get('servicio');
  const { data, error } = useAsync(async () => {
    const [settings, loaded] = await Promise.all([loadBillingSettings(), id ? loadInvoice(id) : null]);
    let start = quoteParam;
    let clientId = loaded?.invoice.client_id ?? '';
    let services = loaded?.services ?? [];
    if (!loaded && serviceParam) {
      const svc = must(await supabase.from('services').select('id, client_id, quote_id').eq('id', serviceParam).single()) as { id: string; client_id: string; quote_id: string | null };
      clientId = svc.client_id; services = [svc.id]; start = svc.quote_id;
    } else if (!loaded && quoteParam) {
      clientId = (must(await supabase.from('quotes').select('client_id').eq('id', quoteParam).single()) as { client_id: string }).client_id;
    }
    const ref = loaded?.invoice.ref_invoice_id ? must(await supabase.from('invoices').select('*').eq('id', loaded.invoice.ref_invoice_id).single()) as Invoice : null;
    const client = clientId ? await loadClient(clientId, id) : null;
    // Una nota de crédito solo puede devolver saldo a las cotizaciones del comprobante que corrige
    let noteQuotes: { id: string; code: string }[] = [];
    if (ref) {
      const ids = [...new Set((must(await supabase.from('invoice_items').select('quote_id').eq('invoice_id', ref.id).not('quote_id', 'is', null)) as { quote_id: string }[]).map((x) => x.quote_id))];
      if (ids.length) noteQuotes = (await supabase.from('quotes').select('id, code').in('id', ids).order('number')).data ?? [];
    }
    return { settings, loaded, services, clientId, ref, client, noteQuotes, start };
  }, [id, quoteParam, serviceParam]);
  if (!data || cat.loading) return error ? <ErrorBar error={error} /> : <Loading />;
  const inv = data.loaded?.invoice;
  if (inv && (inv.status !== 'Borrador' || inv.sunat_status === 'Enviando')) {
    return (
      <MessageBar intent="warning"><MessageBarBody>
        {inv.code} ya no se puede editar. <Button size="small" onClick={() => navigate(`/facturas/${id}`)}>Ver comprobante</Button>
      </MessageBarBody></MessageBar>
    );
  }
  const first = data.client?.quotes.find((x) => x.id === data.start);
  if (quoteParam && !inv && !first) {
    return (
      <MessageBar intent="warning"><MessageBarBody>
        La cotización no está aprobada o ya se facturó por completo. <Button size="small" onClick={() => navigate(`/cotizaciones/${quoteParam}`)}>Ver cotización</Button>
      </MessageBarBody></MessageBar>
    );
  }
  return <Editor {...data} first={first} />;
}

async function loadClient(id: string, invoice?: string) {
  const [quotes, services] = await Promise.all([
    loadBillable(id, invoice),
    supabase.from('services').select('id, code, site_id, execution_date, quote_id').eq('client_id', id).order('execution_date', { ascending: false }).order('code', { ascending: false }).limit(300).then((r) => must(r) as Svc[]),
  ]);
  return { quotes, services };
}

function Editor({ settings, loaded, services: initialServices, clientId, ref: original, client: initialClient, noteQuotes, first }: {
  settings: BillingSettings; loaded: Awaited<ReturnType<typeof loadInvoice>> | null; services: string[]; clientId: string; ref: Invoice | null;
  client: Awaited<ReturnType<typeof loadClient>> | null; noteQuotes: { id: string; code: string }[]; first?: BillableQuote;
}) {
  const s = useStyles();
  const cat = useCatalogs();
  const notify = useNotify();
  const { navigate, blocker } = useRouter();
  const clientData = (id: string) => {
    const c = cat.allClients.find((x) => x.id === id);
    return { client_id: id, client_name: c?.business_name || c?.name || '', client_doc: c?.ruc ?? null, client_address: c?.address ?? null };
  };
  const [form, setForm] = useState<Form>(() => loaded
    ? Object.fromEntries(FORM_KEYS.map((k) => [k, loaded.invoice[k]])) as Form
    : {
        doc_type: 'Factura', issue_date: today(), due_date: addDays(today(), settings.credit_days), payment_condition: 'Crédito',
        ...clientData(clientId), ...(first ? { client_name: first.client_name, client_doc: first.client_doc, client_address: first.client_address } : {}),
        client_email: null, client_order: first?.client_order ?? null, currency: first?.currency ?? 'PEN', exchange_rate: first?.exchange_rate ?? null, igv_rate: first?.igv_rate ?? 18,
        detraction_rate: 0, detraction_code: null, note_reason: null, notes: null, internal_notes: null,
      });
  const [items, setItems] = useState<InvoiceItem[]>(() => (loaded?.items.length ? loaded.items : first ? pending(first) : [newItem()]));
  const [services, setServices] = useState(() => (first && !initialServices.length ? initialClient!.services.filter((x) => x.quote_id === first.id).map((x) => x.id) : initialServices));
  const [percent, setPercent] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [leave, setLeave] = useState<(() => void) | null>(null);

  const isNote = !!original;
  const snapshot = JSON.stringify([form, items, services]);
  const initial = useRef(snapshot);
  const dirty = snapshot !== initial.current;
  const block = useMemo(() => (dirty ? (go: () => void) => { setLeave(() => go); return true; } : null), [dirty]);
  useNavigationBlock(block);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const patch = (id: string, p: Partial<InvoiceItem>) => setItems((l) => l.map((i) => (i.id === id ? { ...i, ...p } : i)));
  const client = useAsync(async () => (form.client_id === clientId ? initialClient : form.client_id ? loadClient(form.client_id, loaded?.invoice.id) : null), [form.client_id]);
  // Las cotizaciones elegidas son las de las líneas: quitar todas sus líneas la quita
  const billable = client.data?.quotes ?? [];
  const selected = isNote ? [] : [...new Set(items.flatMap((i) => i.quote_id ?? []))];
  const codes: { id: string; code: string }[] = isNote ? noteQuotes : billable.filter((x) => selected.includes(x.id));
  const toggle = (ids: string[]) => {
    const added = billable.filter((x) => ids.includes(x.id) && !selected.includes(x.id));
    const removed = selected.filter((x) => !ids.includes(x));
    const rows = [...items.filter((i) => !isBlank(i) && !(i.quote_id && removed.includes(i.quote_id))), ...added.flatMap(pending)];
    setItems(rows.length ? rows : [newItem()]);
    const linked = (l: string[]) => (client.data?.services ?? []).filter((x) => x.quote_id && l.includes(x.quote_id)).map((x) => x.id);
    const gone = linked(removed);
    setServices((l) => [...new Set([...l.filter((x) => !gone.includes(x)), ...linked(added.map((x) => x.id))])]);
    if (added.length) {
      const orders = [form.client_order, ...added.map((x) => x.client_order)].flatMap((x) => (x ? x.split(',').map((o) => o.trim()) : [])).filter(Boolean);
      const a = added[0];
      setForm((f) => ({ ...f, client_order: [...new Set(orders)].join(', ') || null, ...(selected.length ? {} : { currency: a.currency, exchange_rate: a.exchange_rate ?? f.exchange_rate, igv_rate: a.igv_rate }) }));
    }
  };

  const t = quoteTotals(items.map((i) => ({ ...i, unit_cost: 0, commission: 0 })), form.igv_rate);
  const m = (n: number) => money(n, form.currency);
  const limit = original ? Math.round((original.total - original.credited) * 100) / 100 : null;
  const over = limit != null && t.total > limit;
  const detraction = Math.round(t.total * form.detraction_rate) / 100;

  // Adelanto: una sola línea por el % de la cotización, en el lugar de las suyas
  const advance = (q: BillableQuote) => {
    const pct = percent[q.id] ?? 50;
    const at = items.findIndex((i) => i.quote_id === q.id);
    const line = { ...newItem(), quote_id: q.id, unit: 'GLB', description: `Adelanto del ${pct} % · ${q.code} ${q.subject}`, unit_price: Math.round(q.subtotal * pct) / 100 };
    setItems([...items.slice(0, at), line, ...items.slice(at).filter((i) => i.quote_id !== q.id)]);
  };

  const save = async () => {
    const rows = items.filter((i) => !isBlank(i));
    const missing = [!form.client_id && 'Cliente', !form.issue_date && 'Fecha de emisión', !form.due_date && 'Vencimiento', isNote && !form.note_reason?.trim() && 'Motivo'].filter(Boolean);
    if (missing.length) return setError(`Completa los campos obligatorios: ${missing.join(', ')}.`);
    if (!rows.length) return setError('Agrega al menos un ítem.');
    if (rows.some((i) => !i.description.trim())) return setError('Hay un ítem con importe pero sin descripción.');
    if (rows.some((i) => !(i.quantity > 0))) return setError('La cantidad de cada ítem debe ser mayor que cero.');
    if (form.currency === 'USD' && !form.exchange_rate) return setError('Indica el tipo de cambio para facturar en dólares.');
    setError(null);
    try {
      const v = must(await supabase.rpc('save_invoice', {
        p_id: loaded?.invoice.id ?? null, p_version: loaded?.invoice.version ?? null, p_data: form, p_items: rows, p_services: services,
      })) as Invoice;
      notify('Borrador guardado');
      blocker.current = null;
      navigate(`/facturas/${v.id}`);
    } catch (e: any) {
      setError(friendlyError(e));
    }
  };

  const text = (k: 'client_name' | 'client_address' | 'client_email' | 'client_order' | 'note_reason', label: string, cls?: string, required?: boolean) => (
    <Field label={label} className={cls} required={required}><Input value={form[k] ?? ''} onChange={(_, d) => set(k, d.value)} /></Field>
  );
  const back = loaded ? `/facturas/${loaded.invoice.id}` : first ? `/cotizaciones/${first.id}` : '/facturas';

  return (
    <>
      <PageHeader crumbs={[{ label: 'Inicio', to: '/' }, { label: 'Facturas', to: '/facturas' }, { label: loaded ? 'Editar' : 'Nueva' }]}
        title={isNote ? `Nota de crédito de ${original.code}` : loaded ? `Editar ${form.doc_type.toLowerCase()}` : 'Nueva factura'}
        actions={<><Button onClick={() => navigate(back)}>Cancelar</Button><AsyncButton appearance="primary" icon={<Save20Regular />} onClick={save}>Guardar borrador</AsyncButton></>} />
      <ErrorBar error={error} />
      <div className={s.col}>
        <Section title="Cliente y condiciones">
          <div className={s.form}>
            {isNote ? text('note_reason', 'Motivo', s.span2, true) : (
              <Field label="Tipo">
                <Dropdown selectedOptions={[form.doc_type]} value={form.doc_type} onOptionSelect={(_, d) => set('doc_type', d.optionValue as Form['doc_type'])}><Option>Factura</Option><Option>Boleta</Option></Dropdown>
              </Field>
            )}
            <Field label="Cliente" required>
              <Dropdown disabled={isNote || selected.length > 0} placeholder="Elige un cliente" selectedOptions={[form.client_id]} value={form.client_id ? cat.clientName(form.client_id) : ''}
                onOptionSelect={(_, d) => { if (d.optionValue !== form.client_id) { setForm((f) => ({ ...f, ...clientData(d.optionValue!) })); setServices([]); } }}>
                {cat.clients.map((c) => <Option key={c.id} value={c.id}>{c.name}</Option>)}
              </Dropdown>
            </Field>
            {!isNote && (
              <Field label="Cotizaciones" className={s.span2} hint={form.client_id && client.data && !billable.length ? 'Este cliente no tiene cotizaciones aprobadas por facturar.' : 'Puedes elegir varias, o ninguna.'}>
                <QuotesPicker list={billable} value={selected} disabled={!billable.length} onChange={toggle} />
              </Field>
            )}
            {text('client_name', 'Razón social')}
            <Field label={form.doc_type === 'Boleta' ? 'DNI o RUC' : 'RUC'}><Input maxLength={11} value={form.client_doc ?? ''} onChange={(_, d) => set('client_doc', d.value.replace(/\D/g, ''))} /></Field>
            {text('client_address', 'Dirección fiscal', s.span2)}{text('client_order', 'Orden de compra o servicio')}{text('client_email', 'Correo para el comprobante')}
            <Field label="Fecha de emisión" required><DateInput value={form.issue_date} onChange={(v) => setForm((f) => ({ ...f, issue_date: v, due_date: v && f.payment_condition === 'Crédito' ? addDays(v, settings.credit_days) : v }))} /></Field>
            {!isNote && (
              <>
                <Field label="Forma de pago">
                  <Dropdown selectedOptions={[form.payment_condition]} value={form.payment_condition} onOptionSelect={(_, d) => {
                    const c = d.optionValue as Form['payment_condition'];
                    setForm((f) => ({ ...f, payment_condition: c, due_date: c === 'Contado' ? f.issue_date : addDays(f.issue_date, settings.credit_days) }));
                  }}><Option>Crédito</Option><Option>Contado</Option></Dropdown>
                </Field>
                <Field label="Vencimiento" required><DateInput disabled={form.payment_condition === 'Contado'} value={form.due_date} onChange={(v) => set('due_date', v)} /></Field>
                <Field label="Moneda">
                  <Dropdown disabled={selected.length > 0} selectedOptions={[form.currency]} value={CURRENCIES.find((c) => c.id === form.currency)!.label} onOptionSelect={(_, d) => set('currency', d.optionValue as Form['currency'])}>
                    {CURRENCIES.map((c) => <Option key={c.id} value={c.id}>{c.label}</Option>)}
                  </Dropdown>
                </Field>
                {form.currency === 'USD' && <Field label="Tipo de cambio" hint="Soles por dólar"><NumInput value={form.exchange_rate} decimals={4} empty onChange={(v) => set('exchange_rate', v || null)} /></Field>}
                <Field label="Detracción (%)" hint="0 si no aplica"><NumInput value={form.detraction_rate} onChange={(v) => set('detraction_rate', Math.min(100, v))} /></Field>
              </>
            )}
            {!isNote && <Field label="Servicios que cubre" className={s.span2}><ServicesPicker list={client.data?.services ?? []} value={services} disabled={!form.client_id} onChange={setServices} /></Field>}
          </div>
        </Section>

        <Section title="Ítems" subtitle="Precios sin IGV" actions={<Button icon={<Add20Regular />} onClick={() => setItems((l) => [...l, newItem()])}>Agregar ítem</Button>}>
          {!isNote && billable.filter((x) => selected.includes(x.id)).map((x) => {
            const here = sum(items.filter((i) => i.quote_id === x.id));
            return (
              <div key={x.id} className={s.quote}>
                <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                  <Text block weight="semibold">{x.code} · {x.subject}</Text>
                  <Caption1 style={{ color: here > x.left ? tokens.colorPaletteRedForeground1 : tokens.colorNeutralForeground3 }}>{here > x.left ? 'Supera lo que falta facturar: ' : ''}{m(here)} de {m(x.left)} por facturar</Caption1>
                </div>
                <div style={{ width: 64 }}><NumInput label={`Porcentaje de adelanto de ${x.code}`} value={percent[x.id] ?? 50} decimals={0} onChange={(v) => setPercent((p) => ({ ...p, [x.id]: Math.min(100, v) }))} /></div>
                <Caption1>%</Caption1><Button size="small" disabled={(percent[x.id] ?? 50) <= 0} onClick={() => advance(x)}>Usar adelanto</Button>
              </div>
            );
          })}
          <div className={s.scroll}>
            <div className={mergeClasses(s.row, s.head)}><span>N.º</span><span>Descripción</span><span>Und.</span>{['Cantidad', 'P. unitario', 'Importe'].map((h) => <span key={h} className={s.right}>{h}</span>)}<span /></div>
            {items.map((i, n) => (
              <div key={i.id} className={s.row}>
                <span className={s.calc}>{n + 1}</span>
                <div>
                  <Textarea className={s.desc} textarea={{ 'aria-label': 'Descripción' }} rows={1} resize="none" value={i.description} onChange={(_, d) => patch(i.id, { description: d.value })} />
                  {(codes.length > 1 || (codes.length === 1 && i.quote_id !== codes[0].id)) && (
                    <Dropdown size="small" appearance="underline" aria-label="Cotización de la línea" selectedOptions={[i.quote_id ?? '']} value={codes.find((c) => c.id === i.quote_id)?.code ?? 'Sin cotización'}
                      onOptionSelect={(_, d) => patch(i.id, { quote_id: d.optionValue || null, quote_item_id: d.optionValue === i.quote_id ? i.quote_item_id : null })}>
                      {codes.map((c) => <Option key={c.id} value={c.id}>{c.code}</Option>)}
                      <Option value="">Sin cotización</Option>
                    </Dropdown>
                  )}
                </div>
                <Input aria-label="Unidad" value={i.unit} onChange={(_, d) => patch(i.id, { unit: d.value.toUpperCase() })} />
                <NumInput label="Cantidad" value={i.quantity} decimals={3} onChange={(v) => patch(i.id, { quantity: v })} />
                <NumInput label="Precio unitario" value={i.unit_price} onChange={(v) => patch(i.id, { unit_price: v })} />
                <Text className={mergeClasses(s.right, s.calc)}>{m(lineTotal(i.quantity, i.unit_price))}</Text>
                <Tooltip content="Quitar" relationship="label"><Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => setItems((l) => (l.length > 1 ? l.filter((x) => x.id !== i.id) : [newItem()]))} /></Tooltip>
              </div>
            ))}
          </div>
        </Section>

        <div className={s.bottom}>
          <Section title="Notas">
            <div className={s.form} style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
              <Field label="Observaciones" hint="Van en el comprobante."><Textarea resize="vertical" rows={3} value={form.notes ?? ''} onChange={(_, d) => set('notes', d.value)} /></Field>
              <Field label="Notas internas" hint="El cliente no las ve."><Textarea resize="vertical" rows={3} value={form.internal_notes ?? ''} onChange={(_, d) => set('internal_notes', d.value)} /></Field>
            </div>
          </Section>
          <Section title="Total">
            <div className={s.sum}><Text>Subtotal</Text><Text>{m(t.subtotal)}</Text></div>
            <div className={s.sum}><Text>IGV ({form.igv_rate} %)</Text><Text>{m(t.igv)}</Text></div>
            <div className={s.sum}><Text weight="semibold" size={400}>Total</Text><Text weight="semibold" size={400}>{m(t.total)}</Text></div>
            {form.detraction_rate > 0 && <><div className={s.sum}><Text>Detracción</Text><Text>{m(detraction)}</Text></div><div className={s.sum}><Text>Neto a recibir</Text><Text>{m(t.total - detraction)}</Text></div></>}
            {over && <MessageBar intent="warning" style={{ marginTop: 8 }}><MessageBarBody>Supera lo que queda por acreditar ({m(limit!)}).</MessageBarBody></MessageBar>}
          </Section>
        </div>
      </div>
      <ConfirmDialog open={!!leave} title="¿Salir sin guardar?" body="Se perderán los cambios de este comprobante." confirmLabel="Salir sin guardar" danger
        onCancel={() => setLeave(null)} onConfirm={() => { const go = leave!; setLeave(null); blocker.current = null; go(); }} />
    </>
  );
}

function ServicesPicker({ list, value, onChange, disabled }: { list: Svc[]; value: string[]; onChange: (v: string[]) => void; disabled: boolean }) {
  const cat = useCatalogs();
  const [q, setQ] = useState<string | null>(null);
  const label = (x: Svc) => `${x.code} · ${cat.siteLabel(x.site_id)} · ${fmtDate(x.execution_date)}`;
  const words = fold(q ?? '').split(/\s+/).filter(Boolean);
  const shown = list.filter((x) => words.every((w) => fold(label(x)).includes(w))).slice(0, 60);
  return (
    <Combobox multiselect disabled={disabled} placeholder="Ninguno" selectedOptions={value} value={q ?? value.map((v) => list.find((x) => x.id === v)?.code ?? '…').join(', ')}
      onChange={(e) => setQ(e.target.value)} onOpenChange={(_, d) => setQ(d.open ? '' : null)} onBlur={() => setQ(null)} onOptionSelect={(_, d) => onChange(d.selectedOptions)}>
      {shown.map((x) => <Option key={x.id} value={x.id} text={x.code}>{label(x)}</Option>)}
      {!shown.length && <Option disabled value="" text="">Sin servicios</Option>}
    </Combobox>
  );
}

function QuotesPicker({ list, value, onChange, disabled }: { list: BillableQuote[]; value: string[]; onChange: (v: string[]) => void; disabled: boolean }) {
  const [q, setQ] = useState<string | null>(null);
  const label = (x: BillableQuote) => `${x.code} · ${x.subject} · ${money(x.left, x.currency)}`;
  const words = fold(q ?? '').split(/\s+/).filter(Boolean);
  // Todas las líneas de un comprobante van en la misma moneda
  const currency = list.find((x) => value.includes(x.id))?.currency;
  const shown = list.filter((x) => words.every((w) => fold(label(x)).includes(w))).slice(0, 60);
  return (
    <Combobox multiselect disabled={disabled} placeholder="Sin cotización" selectedOptions={value} value={q ?? list.filter((x) => value.includes(x.id)).map((x) => x.code).join(', ')}
      onChange={(e) => setQ(e.target.value)} onOpenChange={(_, d) => setQ(d.open ? '' : null)} onBlur={() => setQ(null)} onOptionSelect={(_, d) => onChange(d.selectedOptions)}>
      {shown.map((x) => <Option key={x.id} value={x.id} text={x.code} disabled={!!currency && x.currency !== currency}>{label(x)}</Option>)}
      {!shown.length && <Option disabled value="" text="">Sin resultados</Option>}
    </Combobox>
  );
}
