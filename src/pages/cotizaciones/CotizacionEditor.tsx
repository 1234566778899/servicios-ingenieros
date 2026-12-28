import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button, Caption1, Combobox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, MessageBar, MessageBarBody,
  Option, Popover, PopoverSurface, Text, Textarea, Tooltip, makeStyles, mergeClasses, tokens,
} from '@fluentui/react-components';
import { Add20Regular, ArrowDown16Regular, ArrowUp16Regular, Copy16Regular, Delete16Regular, Save20Regular } from '@fluentui/react-icons';
import { AsyncButton, ErrorBar, Loading, PageHeader, Section } from '../../components/common';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DateInput } from '../../components/DateInput';
import { optionNames, useCatalogs } from '../../lib/catalogs';
import { useNavigationBlock, useRouter } from '../../lib/router';
import { must, supabase } from '../../lib/supabase';
import { useAsync } from '../../lib/useAsync';
import { useNotify } from '../../lib/toast';
import { friendlyError } from '../../lib/errors';
import { fold, isoDate, today } from '../../lib/format';
import { CURRENCIES, lineTotal, loadQuote, loadSettings, loadSuppliers, marginPct, money, quoteTotals } from '../../lib/quotes';
import type { Quote, QuoteItem, QuoteSettings, Supplier } from '../../lib/types';
import { SupplierDialog } from './SupplierDialog';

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
    display: 'grid', gridTemplateColumns: '22px minmax(180px, 1fr) 132px 56px 64px 88px 88px 78px 98px 98px 96px', gap: '6px', alignItems: 'start', minWidth: '1060px', padding: '4px 0',
    '& .fui-Input, & .fui-Combobox': { minWidth: 0, width: '100%' }, '& input': { minWidth: 0, width: '100%' },
  },
  head: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, fontWeight: tokens.fontWeightSemibold, borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, marginBottom: '4px' },
  right: { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  calc: { paddingTop: '6px' },
  tools: { display: 'flex', paddingTop: '4px' },
  desc: { width: '100%', minHeight: '32px', '& textarea': { minHeight: '30px', fieldSizing: 'content' } as any },
  suggestions: { padding: '4px', width: '460px', maxWidth: '90vw', maxHeight: '260px', overflowY: 'auto' },
  suggestion: { display: 'block', width: '100%', textAlign: 'left', border: 0, background: 'none', font: 'inherit', color: 'inherit', padding: '6px 8px', cursor: 'pointer', borderRadius: tokens.borderRadiusMedium, ':hover': { backgroundColor: tokens.colorNeutralBackground1Hover } },
  bottom: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 300px 300px', gap: '16px', alignItems: 'start', '@media (max-width: 1200px)': { gridTemplateColumns: 'minmax(0, 1fr)' } },
  sum: { display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontVariantNumeric: 'tabular-nums' },
});

type Form = Pick<Quote, 'issue_date' | 'valid_until' | 'client_id' | 'site_id' | 'client_name' | 'client_ruc' | 'client_address' | 'contact_name' | 'subject' |
  'service_type' | 'specialty' | 'currency' | 'exchange_rate' | 'igv_rate' | 'payment_terms' | 'delivery_time' | 'warranty' | 'notes' | 'internal_notes'>;
interface History { description: string; unit: string; unit_price: number; unit_cost: number; supplier_id: string | null; currency: string; uses: number }

const FORM_KEYS: (keyof Form)[] = ['issue_date', 'valid_until', 'client_id', 'site_id', 'client_name', 'client_ruc', 'client_address', 'contact_name', 'subject', 'service_type',
  'specialty', 'currency', 'exchange_rate', 'igv_rate', 'payment_terms', 'delivery_time', 'warranty', 'notes', 'internal_notes'];
const newItem = (): QuoteItem => ({ id: crypto.randomUUID(), description: '', supplier_id: null, unit: 'UND', quantity: 1, unit_price: 0, unit_cost: 0, commission: 0 });
const isBlank = (i: QuoteItem) => !i.description.trim() && !i.unit_price && !i.unit_cost && !i.commission;
const addDays = (iso: string, days: number) => { const [y, m, d] = iso.split('-').map(Number); return isoDate(new Date(y, m - 1, d + days)); };

/** Carga todo antes de montar el formulario: así los valores iniciales no cambian mientras se escribe */
export function CotizacionEditor({ id }: { id?: string }) {
  const cat = useCatalogs();
  const { navigate } = useRouter();
  const { data, error } = useAsync(async () => {
    const [loaded, settings, suppliers, history, last] = await Promise.all([
      id ? loadQuote(id) : null, loadSettings(), loadSuppliers(),
      supabase.rpc('quote_item_history').then((r) => must(r) as History[]),
      supabase.from('quotes').select('exchange_rate').not('exchange_rate', 'is', null).order('created_at', { ascending: false }).limit(1).maybeSingle().then((r) => r.data?.exchange_rate ?? null),
    ]);
    return { loaded, settings, suppliers, history, rate: last as number | null };
  }, [id]);
  if (!data || cat.loading) return error ? <ErrorBar error={error} /> : <Loading />;
  if (data.loaded && data.loaded.quote.status !== 'Borrador') {
    return (
      <MessageBar intent="warning"><MessageBarBody>
        {data.loaded.quote.code} está {data.loaded.quote.status.toLowerCase()} y no se puede editar. <Button size="small" onClick={() => navigate(`/cotizaciones/${id}`)}>Ver cotización</Button>
      </MessageBarBody></MessageBar>
    );
  }
  return <Editor {...data} />;
}

function Editor({ loaded, settings, suppliers: initialSuppliers, history, rate }: {
  loaded: { quote: Quote; items: QuoteItem[] } | null; settings: QuoteSettings; suppliers: Supplier[]; history: History[]; rate: number | null;
}) {
  const s = useStyles();
  const cat = useCatalogs();
  const notify = useNotify();
  const { navigate, blocker } = useRouter();
  const [form, setForm] = useState<Form>(() => loaded
    ? Object.fromEntries(FORM_KEYS.map((k) => [k, loaded.quote[k]])) as Form
    : {
        issue_date: today(), valid_until: addDays(today(), settings.valid_days), client_id: '', site_id: null, client_name: '', client_ruc: null, client_address: null,
        contact_name: null, subject: '', service_type: null, specialty: null, currency: 'PEN', exchange_rate: rate, igv_rate: 18,
        payment_terms: settings.payment_terms, delivery_time: settings.delivery_time, warranty: settings.warranty, notes: settings.notes, internal_notes: null,
      });
  const [items, setItems] = useState<QuoteItem[]>(() => (loaded?.items.length ? loaded.items : [newItem()]));
  const [suppliers, setSuppliers] = useState(initialSuppliers);
  const [supplierFor, setSupplierFor] = useState<{ item: string; name: string } | null>(null);
  const [currencyTo, setCurrencyTo] = useState<Quote['currency'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [leave, setLeave] = useState<(() => void) | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);

  const snapshot = JSON.stringify([form, items]);
  const initial = useRef(snapshot);
  const dirty = snapshot !== initial.current;
  const block = useMemo(() => (dirty ? (go: () => void) => { setLeave(() => go); return true; } : null), [dirty]);
  useNavigationBlock(block);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const patch = (id: string, p: Partial<QuoteItem>) => setItems((l) => l.map((i) => (i.id === id ? { ...i, ...p } : i)));
  const add = () => { const i = newItem(); setItems((l) => [...l, i]); setFocusId(i.id); };
  const move = (n: number, d: number) => setItems((l) => { const c = [...l]; [c[n], c[n + d]] = [c[n + d], c[n]]; return c; });

  const pickClient = (id: string) => {
    const c = cat.allClients.find((x) => x.id === id);
    if (!c || id === form.client_id) return;
    setForm((f) => ({ ...f, client_id: id, site_id: null, client_name: c.business_name || c.name, client_ruc: c.ruc, client_address: c.address, contact_name: null }));
  };
  const t = quoteTotals(items, form.igv_rate);
  const m = (n: number) => money(n, form.currency);

  const changeCurrency = (convert: boolean) => {
    const to = currencyTo!;
    const f = to === 'PEN' ? form.exchange_rate! : 1 / form.exchange_rate!;
    const conv = (n: number) => Math.round(n * f * 100) / 100;
    if (convert) setItems((l) => l.map((i) => ({ ...i, unit_price: conv(i.unit_price), unit_cost: conv(i.unit_cost), commission: conv(i.commission) })));
    set('currency', to);
    setCurrencyTo(null);
  };

  const save = async () => {
    const rows = items.filter((i) => !isBlank(i));
    const missing = [!form.client_id && 'Cliente', !form.subject.trim() && 'Asunto', !form.issue_date && 'Fecha'].filter(Boolean);
    if (missing.length) return setError(`Completa los campos obligatorios: ${missing.join(', ')}.`);
    const noText = rows.findIndex((i) => !i.description.trim());
    if (noText >= 0) return setError('Hay un ítem con importe pero sin descripción.');
    if (rows.some((i) => !(i.quantity > 0))) return setError('La cantidad de cada ítem debe ser mayor que cero.');
    if (form.currency === 'USD' && !form.exchange_rate) return setError('Indica el tipo de cambio para cotizar en dólares.');
    setError(null);
    try {
      const q = must(await supabase.rpc('save_quote', { p_id: loaded?.quote.id ?? null, p_version: loaded?.quote.version ?? null, p_data: form, p_items: rows })) as Quote;
      notify(`${q.code} guardada`);
      blocker.current = null;
      navigate(`/cotizaciones/${q.id}`);
    } catch (e: any) {
      setError(friendlyError(e));
    }
  };

  const text = (k: 'client_name' | 'client_ruc' | 'client_address' | 'contact_name' | 'payment_terms' | 'delivery_time' | 'warranty', label: string, cls?: string) => (
    <Field label={label} className={cls}><Input value={form[k] ?? ''} onChange={(_, d) => set(k, d.value)} /></Field>
  );
  const area = (k: 'notes' | 'internal_notes', label: string, hint: string) => (
    <Field label={label} hint={hint} className={s.span2}><Textarea resize="vertical" rows={3} value={form[k] ?? ''} onChange={(_, d) => set(k, d.value)} /></Field>
  );

  return (
    <>
      <PageHeader crumbs={[{ label: 'Inicio', to: '/' }, { label: 'Cotizaciones', to: '/cotizaciones' }, ...(loaded ? [{ label: loaded.quote.code, to: `/cotizaciones/${loaded.quote.id}` }, { label: 'Editar' }] : [{ label: 'Nueva' }])]}
        title={loaded ? `Editar ${loaded.quote.code}` : 'Nueva cotización'}
        actions={<><Button onClick={() => navigate(loaded ? `/cotizaciones/${loaded.quote.id}` : '/cotizaciones')}>Cancelar</Button>
          <AsyncButton appearance="primary" icon={<Save20Regular />} onClick={save}>Guardar</AsyncButton></>} />
      <ErrorBar error={error} />
      <div className={s.col}>
        <Section title="Cliente y servicio">
          <div className={s.form}>
            <Field label="Cliente" required>
              <Dropdown placeholder="Elige un cliente" selectedOptions={[form.client_id]} value={form.client_id ? cat.clientName(form.client_id) : ''} onOptionSelect={(_, d) => pickClient(d.optionValue!)}>
                {cat.clients.map((c) => <Option key={c.id} value={c.id}>{c.name}</Option>)}
              </Dropdown>
            </Field>
            <Field label="Sede"><SitePicker clientId={form.client_id} value={form.site_id} onChange={(id) => {
              const st = cat.allSites.find((x) => x.id === id);
              setForm((f) => ({ ...f, site_id: id, contact_name: f.contact_name || st?.contact_name || null }));
            }} /></Field>
            {text('client_name', 'Razón social')}{text('client_ruc', 'RUC')}
            {text('client_address', 'Dirección fiscal', s.span2)}{text('contact_name', 'Atención')}
            <Field label="Fecha" required><DateInput value={form.issue_date} onChange={(v) => setForm((f) => ({ ...f, issue_date: v, valid_until: v ? addDays(v, settings.valid_days) : f.valid_until }))} /></Field>
            <Field label="Asunto" required className={s.span2}><Input value={form.subject} placeholder="Ej.: Mantenimiento preventivo de aire acondicionado" onChange={(_, d) => set('subject', d.value)} /></Field>
            <Field label="Especialidad">
              <Dropdown placeholder="Sin definir" selectedOptions={[form.specialty ?? '']} value={form.specialty ?? ''} onOptionSelect={(_, d) => set('specialty', d.optionValue || null)}>
                {optionNames(cat.specialties, form.specialty).map((x) => <Option key={x}>{x}</Option>)}
              </Dropdown>
            </Field>
            <Field label="Tipo de servicio">
              <Dropdown placeholder="Sin definir" selectedOptions={[form.service_type ?? '']} value={form.service_type ?? ''} onOptionSelect={(_, d) => set('service_type', d.optionValue || null)}>
                {optionNames(cat.serviceTypes, form.service_type).map((x) => <Option key={x}>{x}</Option>)}
              </Dropdown>
            </Field>
            <Field label="Moneda">
              <Dropdown selectedOptions={[form.currency]} value={CURRENCIES.find((c) => c.id === form.currency)!.label} onOptionSelect={(_, d) => {
                const to = d.optionValue as Quote['currency'];
                if (to === form.currency) return;
                if (items.some((i) => i.unit_price || i.unit_cost || i.commission)) setCurrencyTo(to); else set('currency', to);
              }}>
                {CURRENCIES.map((c) => <Option key={c.id} value={c.id}>{c.label}</Option>)}
              </Dropdown>
            </Field>
            <Field label="Tipo de cambio" hint="Soles por dólar"><NumInput value={form.exchange_rate} decimals={4} empty onChange={(v) => set('exchange_rate', v || null)} /></Field>
            <Field label="Válida hasta"><DateInput value={form.valid_until} onChange={(v) => set('valid_until', v || null)} /></Field>
          </div>
        </Section>

        <Section title="Ítems" subtitle="Precios y costos sin IGV" actions={<Button icon={<Add20Regular />} onClick={add}>Agregar ítem</Button>}>
          <div className={s.scroll}>
            <div className={mergeClasses(s.row, s.head)}>
              <span>N.º</span><span>Descripción</span><span>Proveedor</span><span>Und.</span>
              {['Cantidad', 'P. unitario', 'C. unitario', 'Comisión', 'Importe', 'Utilidad'].map((h) => <span key={h} className={s.right}>{h}</span>)}<span />
            </div>
            {items.map((i, n) => {
              const total = lineTotal(i.quantity, i.unit_price);
              const profit = total - lineTotal(i.quantity, i.unit_cost) - i.commission;
              const enter = (e: React.KeyboardEvent) => { if (e.key === 'Enter' && n === items.length - 1) { e.preventDefault(); add(); } };
              return (
                <div key={i.id} className={s.row}>
                  <span className={s.calc}>{n + 1}</span>
                  <DescriptionInput value={i.description} history={history} focus={focusId === i.id} currency={form.currency} onChange={(v) => patch(i.id, { description: v })}
                    onPick={(h) => patch(i.id, {
                      description: h.description, unit: h.unit,
                      supplier_id: i.supplier_id ?? h.supplier_id,
                      // El último precio solo sirve si es de la misma moneda, y no pisa lo ya escrito
                      ...(h.currency === form.currency ? { unit_price: i.unit_price || h.unit_price, unit_cost: i.unit_cost || h.unit_cost } : {}),
                    })} />
                  <SupplierPicker suppliers={suppliers} value={i.supplier_id} onChange={(v) => patch(i.id, { supplier_id: v })} onCreate={(name) => setSupplierFor({ item: i.id, name })} />
                  <Input aria-label="Unidad" value={i.unit} onChange={(_, d) => patch(i.id, { unit: d.value.toUpperCase() })} />
                  <NumInput label="Cantidad" value={i.quantity} decimals={3} onChange={(v) => patch(i.id, { quantity: v })} onKeyDown={enter} />
                  <NumInput label="Precio unitario" value={i.unit_price} onChange={(v) => patch(i.id, { unit_price: v })} onKeyDown={enter} />
                  <NumInput label="Costo unitario" value={i.unit_cost} onChange={(v) => patch(i.id, { unit_cost: v })} onKeyDown={enter} />
                  <NumInput label="Comisión" value={i.commission} onChange={(v) => patch(i.id, { commission: v })} onKeyDown={enter} />
                  <Text className={mergeClasses(s.right, s.calc)}>{m(total)}</Text>
                  <Text className={mergeClasses(s.right, s.calc)} style={profit < 0 ? { color: tokens.colorPaletteRedForeground1 } : undefined}>{m(profit)}</Text>
                  <div className={s.tools}>
                    <Button size="small" appearance="subtle" icon={<ArrowUp16Regular />} aria-label="Subir" disabled={n === 0} onClick={() => move(n, -1)} />
                    <Button size="small" appearance="subtle" icon={<ArrowDown16Regular />} aria-label="Bajar" disabled={n === items.length - 1} onClick={() => move(n, 1)} />
                    <Tooltip content="Duplicar" relationship="label"><Button size="small" appearance="subtle" icon={<Copy16Regular />} onClick={() => setItems((l) => [...l.slice(0, n + 1), { ...i, id: crypto.randomUUID() }, ...l.slice(n + 1)])} /></Tooltip>
                    <Tooltip content="Quitar" relationship="label"><Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => setItems((l) => (l.length > 1 ? l.filter((x) => x.id !== i.id) : [newItem()]))} /></Tooltip>
                  </div>
                </div>
              );
            })}
          </div>
        </Section>

        <div className={s.bottom}>
          <Section title="Condiciones">
            <div className={s.form} style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
              {text('payment_terms', 'Forma de pago')}{text('delivery_time', 'Plazo de ejecución')}{text('warranty', 'Garantía')}
              <Field label="IGV (%)"><NumInput value={form.igv_rate} onChange={(v) => set('igv_rate', Math.min(100, v))} /></Field>
              {area('notes', 'Observaciones', 'Salen en el documento.')}{area('internal_notes', 'Notas internas', 'El cliente no las ve.')}
            </div>
          </Section>
          <Section title="Total para el cliente">
            <div className={s.sum}><Text>Subtotal</Text><Text>{m(t.subtotal)}</Text></div>
            <div className={s.sum}><Text>IGV ({form.igv_rate} %)</Text><Text>{m(t.igv)}</Text></div>
            <div className={s.sum}><Text weight="semibold" size={400}>Total</Text><Text weight="semibold" size={400}>{m(t.total)}</Text></div>
          </Section>
          <Section title="Utilidad" subtitle="Uso interno, sin IGV">
            <div className={s.sum}><Text>Costo</Text><Text>{m(t.cost)}</Text></div>
            <div className={s.sum}><Text>Comisión</Text><Text>{m(t.commission)}</Text></div>
            <div className={s.sum}><Text weight="semibold">Ganancia</Text><Text weight="semibold" style={{ color: t.profit < 0 ? tokens.colorPaletteRedForeground1 : tokens.colorPaletteGreenForeground1 }}>{m(t.profit)}</Text></div>
            <div className={s.sum}><Text weight="semibold">% de utilidad</Text><Text weight="semibold">{marginPct(t.profit, t.subtotal)}</Text></div>
          </Section>
        </div>
      </div>

      {supplierFor && <SupplierDialog initial={{ name: supplierFor.name }} onClose={() => setSupplierFor(null)} onSaved={(x) => {
        setSuppliers((l) => [...l, x].sort((a, b) => a.name.localeCompare(b.name)));
        patch(supplierFor.item, { supplier_id: x.id });
        setSupplierFor(null);
      }} />}
      <ConfirmDialog open={!!leave} title="¿Salir sin guardar?" body="Se perderán los cambios de esta cotización." confirmLabel="Salir sin guardar" danger
        onCancel={() => setLeave(null)} onConfirm={() => { const go = leave!; setLeave(null); blocker.current = null; go(); }} />
      <Dialog open={!!currencyTo} onOpenChange={(_, d) => !d.open && setCurrencyTo(null)}>
        <DialogSurface style={{ maxWidth: 480 }}><DialogBody>
          <DialogTitle>Cambiar a {CURRENCIES.find((c) => c.id === currencyTo)?.label}</DialogTitle>
          <DialogContent>{form.exchange_rate ? `¿Convertir los importes con el tipo de cambio ${form.exchange_rate}?` : 'Para convertir los importes, indica antes el tipo de cambio.'}</DialogContent>
          <DialogActions>
            <Button onClick={() => changeCurrency(false)}>Mantener los números</Button>
            <Button appearance="primary" disabled={!form.exchange_rate} onClick={() => changeCurrency(true)}>Convertir importes</Button>
          </DialogActions>
        </DialogBody></DialogSurface>
      </Dialog>
    </>
  );
}

/** Número con coma o punto decimal. Mientras se escribe conserva el texto; al salir lo muestra con formato. */
function NumInput({ value, onChange, decimals = 2, empty, label, onKeyDown }: {
  value: number | null; onChange: (v: number) => void; decimals?: number; empty?: boolean; label?: string; onKeyDown?: (e: React.KeyboardEvent) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = value == null || (empty && !value) ? '' : decimals === 2 ? value.toFixed(2) : String(value);
  return (
    <Input aria-label={label} inputMode="decimal" value={draft ?? shown} input={{ style: { textAlign: 'right' } }} onKeyDown={onKeyDown}
      onFocus={(e) => e.target.select()} onBlur={() => setDraft(null)}
      onChange={(_, d) => {
        // «1,234.50» pegado de Excel: la coma es de miles; «12,5»: es decimal
        const raw = d.value.includes('.') ? d.value.replace(/,/g, '') : d.value.replace(',', '.');
        if (!/^\d*(\.\d*)?$/.test(raw.trim())) return;
        setDraft(d.value);
        const f = 10 ** decimals;
        onChange(Math.round((Number(raw) || 0) * f) / f);
      }} />
  );
}

/** Descripción de varias líneas que sugiere ítems ya cotizados con su último precio */
function DescriptionInput({ value, history, focus, currency, onChange, onPick }: {
  value: string; history: History[]; focus: boolean; currency: string; onChange: (v: string) => void; onPick: (h: History) => void;
}) {
  const s = useStyles();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (focus) ref.current?.focus(); }, [focus]);
  const words = fold(value).split(/\s+/).filter(Boolean);
  const options = open && fold(value).trim().length >= 2
    ? history.filter((h) => h.description !== value && words.every((w) => fold(h.description).includes(w))).sort((a, b) => b.uses - a.uses).slice(0, 8) : [];
  return (
    <div ref={setTarget}>
      <Textarea className={s.desc} textarea={{ ref, 'aria-label': 'Descripción' }} rows={1} resize="none" value={value} placeholder="Describe el trabajo o material"
        onChange={(_, d) => { onChange(d.value); setOpen(true); }} onBlur={() => setOpen(false)} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)} />
      <Popover open={options.length > 0} positioning={{ target, position: 'below', align: 'start' }} unstable_disableAutoFocus>
        <PopoverSurface className={s.suggestions}>
          {options.map((h) => (
            // mousedown: el clic llegaría después de que el campo pierda el foco y cierre la lista
            <button key={h.description} type="button" className={s.suggestion} onMouseDown={(e) => { e.preventDefault(); onPick(h); setOpen(false); }}>
              <Text block>{h.description}</Text>
              <Caption1 style={{ color: tokens.colorNeutralForeground3 }}>Último precio {money(h.unit_price, h.currency)} · costo {money(h.unit_cost, h.currency)}{h.currency !== currency ? ' (otra moneda)' : ''}</Caption1>
            </button>
          ))}
        </PopoverSurface>
      </Popover>
    </div>
  );
}

const NEW = '__nuevo__';
const NONE = '__ninguno__';

function SupplierPicker({ suppliers, value, onChange, onCreate }: { suppliers: Supplier[]; value: string | null; onChange: (id: string | null) => void; onCreate: (name: string) => void }) {
  const [q, setQ] = useState<string | null>(null);
  const name = suppliers.find((x) => x.id === value)?.name ?? '';
  const list = suppliers.filter((x) => x.active && fold(`${x.name} ${x.ruc ?? ''}`).includes(fold(q ?? '').trim())).slice(0, 50);
  return (
    <Combobox aria-label="Proveedor" placeholder="Propio" value={q ?? name} title={name} selectedOptions={value ? [value] : []} onChange={(e) => setQ(e.target.value)} listbox={{ style: { minWidth: 280 } }}
      onOpenChange={(_, d) => { if (!d.open) setQ(null); }} onBlur={() => setQ(null)}
      onOptionSelect={(_, d) => {
        if (d.optionValue === NEW) onCreate((q ?? '').trim());
        else onChange(!d.optionValue || d.optionValue === NONE ? null : d.optionValue);
        setQ(null);
      }}>
      {value && <Option value={NONE} text="">Sin proveedor</Option>}
      {list.map((x) => <Option key={x.id} value={x.id} text={x.name}>{x.name}</Option>)}
      <Option value={NEW} text={q ?? ''}>{q?.trim() ? `＋ Agregar «${q.trim()}»` : '＋ Agregar proveedor'}</Option>
    </Combobox>
  );
}

function SitePicker({ clientId, value, onChange }: { clientId: string; value: string | null; onChange: (id: string | null) => void }) {
  const cat = useCatalogs();
  const [q, setQ] = useState<string | null>(null);
  const words = fold(q ?? '').split(/\s+/).filter(Boolean);
  const list = cat.sites.filter((x) => x.client_id === clientId && words.every((w) => fold(`${cat.siteLabel(x.id)} ${(x.code ?? '').replace(/\s/g, '')} ${x.district ?? ''} ${x.address ?? ''}`).includes(w))).slice(0, 50);
  return (
    <Combobox placeholder={clientId ? 'Varias o sin definir' : 'Elige primero el cliente'} disabled={!clientId} value={q ?? (value ? cat.siteLabel(value) : '')} selectedOptions={value ? [value] : []}
      onChange={(e) => setQ(e.target.value)} onOpenChange={(_, d) => { if (!d.open) setQ(null); }} onBlur={() => setQ(null)}
      onOptionSelect={(_, d) => { onChange(!d.optionValue || d.optionValue === NONE ? null : d.optionValue); setQ(null); }}>
      {value && <Option value={NONE} text="">Varias o sin definir</Option>}
      {list.map((x) => <Option key={x.id} value={x.id} text={cat.siteLabel(x.id)}>{cat.siteLabel(x.id)}</Option>)}
    </Combobox>
  );
}
