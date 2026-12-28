import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Avatar, Button,  Caption1, Field, Input, Link, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarBody, Tab, TabList,
  Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Text, Textarea, makeStyles, tokens,
} from '@fluentui/react-components';
import {
  Add20Regular, ArrowDownload20Regular, ArrowUndo20Regular, Checkmark20Regular, Copy20Regular, Dismiss20Regular, Edit20Regular, MoreHorizontal20Regular,
  Prohibited20Regular, Receipt20Regular, Send20Regular,
} from '@fluentui/react-icons';
import { AsyncButton, ErrorBar, Loading, PageHeader, Section, StatusBadge } from '../../components/common';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useAuth } from '../../lib/auth';
import { useCatalogs } from '../../lib/catalogs';
import { useRouter } from '../../lib/router';
import { must, supabase } from '../../lib/supabase';
import { useAsync } from '../../lib/useAsync';
import { useNotify } from '../../lib/toast';
import { friendlyError } from '../../lib/errors';
import { fmtDate, fmtDateTime, siteAddress } from '../../lib/format';
import { duplicateQuote, lineTotal, loadQuote, loadSettings, loadSuppliers, marginPct, money, setQuoteStatus, shownStatus } from '../../lib/quotes';
import { loadQuoteBilling, shownInvoiceStatus } from '../../lib/invoices';
import type { Invoice, QuoteStatus, Service } from '../../lib/types';

const useStyles = makeStyles({
  grid: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 320px', gap: '16px', alignItems: 'start', '@media (max-width: 1200px)': { gridTemplateColumns: 'minmax(0, 1fr)' } },
  col: { display: 'flex', flexDirection: 'column', gap: '16px', minWidth: 0 },
  kv: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '12px 24px', '@media (max-width: 700px)': { gridTemplateColumns: '1fr' } },
  sum: { display: 'flex', justifyContent: 'space-between', gap: '12px', padding: '4px 0', fontVariantNumeric: 'tabular-nums' },
  num: { textAlign: 'right', justifyContent: 'flex-end', fontVariantNumeric: 'tabular-nums' },
  log: { display: 'flex', gap: '10px', alignItems: 'center', padding: '6px 0' },
  frame: { width: '100%', height: 'calc(100dvh - 230px)', minHeight: '600px', border: 0, borderRadius: tokens.borderRadiusLarge, boxShadow: tokens.shadow4, backgroundColor: '#e8e8e8' },
});

type LinkedService = Pick<Service, 'id' | 'code' | 'site_id' | 'execution_date' | 'status'> & { reports: { number: string; version: number }[] };

const ACTIONS: Record<QuoteStatus, { title: string; body: string; label: string; danger?: boolean; note?: string }> = {
  Enviada: { title: '¿Marcar como enviada?', body: 'La cotización queda cerrada a cambios. La app no envía el correo: descarga el PDF y envíalo al cliente.', label: 'Marcar enviada' },
  Aprobada: { title: 'Registrar aprobación', body: 'Podrás crear los servicios a partir de esta cotización.', label: 'Aprobar' },
  Rechazada: { title: 'Registrar rechazo', body: '', label: 'Rechazar', note: 'Motivo (opcional)' },
  Borrador: { title: '¿Volver a borrador?', body: 'Podrás editarla de nuevo. Si ya se había enviado, saldrá como una revisión nueva con el mismo número.', label: 'Volver a borrador' },
  Anulada: { title: '¿Anular la cotización?', body: 'Conserva su número, pero no se podrá volver a usar.', label: 'Anular', danger: true, note: 'Motivo (opcional)' },
};

export function CotizacionDetalle({ id }: { id: string }) {
  const s = useStyles();
  const cat = useCatalogs();
  const { can } = useAuth();
  const { navigate } = useRouter();
  const notify = useNotify();
  const [tab, setTab] = useState('resumen');
  const [action, setAction] = useState<QuoteStatus | null>(null);
  const [note, setNote] = useState('');
  const seeInvoices = can('facturas.consultar');

  const { data, error, reload } = useAsync(async () => {
    const [q, settings, suppliers, services, log, invoices, billing] = await Promise.all([
      loadQuote(id), loadSettings(), loadSuppliers(),
      supabase.from('services').select('id, code, site_id, execution_date, status, reports(number, version)').eq('quote_id', id).order('code').then((r) => must(r) as unknown as LinkedService[]),
      supabase.from('activity_log').select('*').eq('quote_id', id).order('created_at', { ascending: false }).limit(100).then((r) => must(r) as any[]),
      seeInvoices ? supabase.from('invoices').select('*, invoice_items!inner(quantity, unit_price)').eq('invoice_items.quote_id', id).order('created_at').then((r) => must(r) as (Invoice & { invoice_items: { quantity: number; unit_price: number }[] })[]) : [],
      seeInvoices ? loadQuoteBilling(id) : null,
    ]);
    return { ...q, settings, suppliers, services, log, invoices, billing };
  }, [id, seeInvoices]);

  const siteRow = cat.allSites.find((x) => x.id === data?.quote.site_id);
  const site = siteRow ? cat.siteLabel(siteRow.id) : '';
  // La librería de PDF y las letras se descargan solo al ver o descargar el documento
  const makePdf = useCallback(async () => {
    const { renderQuotePdf, quoteFileName } = await import('../../report/quotePdf');
    const blob = await renderQuotePdf({
      quote: data!.quote, items: data!.items, settings: data!.settings, site, siteAddress: siteAddress(siteRow),
    });
    return { blob, name: quoteFileName(data!.quote) };
  }, [data, site, siteRow]);
  const [pdf, setPdf] = useState<{ url?: string; error?: string }>({});
  const ready = !!data && !cat.loading;
  useEffect(() => {
    if (tab !== 'documento' || !ready) return;
    let url = '';
    let live = true;
    setPdf({});
    makePdf().then(({ blob }) => {
      if (!live) return;
      url = URL.createObjectURL(blob);
      setPdf({ url });
    }).catch((e) => live && setPdf({ error: friendlyError(e) }));
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [tab, ready, makePdf]);
  const download = async () => {
    const { blob, name } = await makePdf();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  };

  if (!data) return error ? <ErrorBar error={error} /> : <Loading />;
  const { quote: q, items, services, invoices } = data;
  const live = invoices.some((x) => x.status !== 'Anulada');
  const toBill = data.billing ? Math.round((q.subtotal - data.billing.billed) * 100) / 100 : 0;
  const manage = can('cotizaciones.gestionar');
  const m = (n: number) => money(n, q.currency);
  const reopen = ['Enviada', 'Rechazada'].includes(q.status) || (q.status === 'Aprobada' && !services.length && !live);
  const cancel = q.status !== 'Anulada' && !services.length && !live;
  const ask = (x: QuoteStatus) => { setNote(''); setAction(x); };
  const confirm = async () => {
    const next = action!;
    await setQuoteStatus(q, next, next === 'Aprobada' ? undefined : note, next === 'Aprobada' ? note : undefined);
    setAction(null);
    notify(`${q.code}: ${next.toLowerCase()}`);
    await reload();
    if (next === 'Borrador') navigate(`/cotizaciones/${id}/editar`);
  };
  const KV = ({ label, children }: { label: string; children: ReactNode }) => (
    <div><Caption1 block style={{ color: tokens.colorNeutralForeground3 }}>{label}</Caption1><Text style={{ whiteSpace: 'pre-wrap' }}>{children || '—'}</Text></div>
  );
  const Row = ({ label, value, strong, color }: { label: string; value: string; strong?: boolean; color?: string }) => (
    <div className={s.sum}><Text weight={strong ? 'semibold' : 'regular'}>{label}</Text><Text weight={strong ? 'semibold' : 'regular'} style={{ color }}>{value}</Text></div>
  );

  return (
    <>
      <PageHeader crumbs={[{ label: 'Inicio', to: '/' }, { label: 'Cotizaciones', to: '/cotizaciones' }, { label: q.code }]} title={`${q.code} · ${q.subject}`}
        badges={<><StatusBadge status={shownStatus(q)} />{q.revision > 1 && <Caption1>Revisión {q.revision}</Caption1>}</>}
        actions={
          <>
<AsyncButton icon={<ArrowDownload20Regular />} disabled={!items.length || !ready} onClick={download}>Descargar PDF</AsyncButton>
            {manage && q.status === 'Borrador' && <Button icon={<Edit20Regular />} onClick={() => navigate(`/cotizaciones/${id}/editar`)}>Editar</Button>}
            {manage && q.status === 'Borrador' && <Button appearance="primary" icon={<Send20Regular />} onClick={() => ask('Enviada')}>Marcar enviada</Button>}
            {manage && q.status === 'Enviada' && <Button icon={<Dismiss20Regular />} onClick={() => ask('Rechazada')}>Rechazada</Button>}
            {manage && q.status === 'Enviada' && <Button appearance="primary" icon={<Checkmark20Regular />} onClick={() => ask('Aprobada')}>Aprobada</Button>}
            {q.status === 'Aprobada' && can('facturas.gestionar') && toBill > 0 && <Button icon={<Receipt20Regular />} onClick={() => navigate(`/facturas/nueva?cotizacion=${id}`)}>Facturar</Button>}
            {manage && q.status === 'Aprobada' && can('servicios.crear') && (
              <Button appearance="primary" icon={<Add20Regular />} onClick={() => navigate(`/servicios/nuevo?cotizacion=${id}`)}>{services.length ? 'Crear otro servicio' : 'Crear servicio'}</Button>
            )}
            {manage && (
              <Menu>
                <MenuTrigger disableButtonEnhancement><Button icon={<MoreHorizontal20Regular />} aria-label="Más acciones" /></MenuTrigger>
                <MenuPopover><MenuList>
                  <MenuItem icon={<Copy20Regular />} onClick={async () => {
                    try { const c = await duplicateQuote(id); notify(`${c.code} creada`); navigate(`/cotizaciones/${c.id}/editar`); } catch (e: any) { notify('No se pudo duplicar', 'error', e.message); }
                  }}>Duplicar</MenuItem>
                  {q.status === 'Borrador' && <MenuItem icon={<Checkmark20Regular />} onClick={() => ask('Aprobada')}>Registrar aprobación</MenuItem>}
                  {reopen && <MenuItem icon={<ArrowUndo20Regular />} onClick={() => ask('Borrador')}>Volver a borrador</MenuItem>}
                  {cancel && <MenuItem icon={<Prohibited20Regular />} onClick={() => ask('Anulada')}>Anular</MenuItem>}
                </MenuList></MenuPopover>
              </Menu>
            )}
          </>
        } />
      <ErrorBar error={error} />
      {q.status_note && <MessageBar intent={q.status === 'Rechazada' ? 'warning' : 'info'} style={{ marginBottom: 12 }}><MessageBarBody>{q.status}: {q.status_note}</MessageBarBody></MessageBar>}
      <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as string)} style={{ marginBottom: 16 }}>
        <Tab value="resumen">Resumen</Tab><Tab value="documento">Documento para el cliente</Tab><Tab value="historial">Historial</Tab>
      </TabList>

      {tab === 'resumen' && (
        <div className={s.grid}>
          <div className={s.col}>
            <Section title="Datos">
              <div className={s.kv}>
                <KV label="Cliente">{q.client_name}</KV><KV label="RUC">{q.client_ruc}</KV><KV label="Sede">{site}</KV>
                <KV label="Fecha">{fmtDate(q.issue_date)}</KV><KV label="Válida hasta">{fmtDate(q.valid_until)}</KV><KV label="Atención">{q.contact_name}</KV>
                <KV label="Especialidad">{q.specialty}</KV><KV label="Tipo de servicio">{q.service_type}</KV><KV label="Orden del cliente">{q.client_order}</KV>
                <KV label="Forma de pago">{q.payment_terms}</KV><KV label="Plazo de ejecución">{q.delivery_time}</KV><KV label="Garantía">{q.warranty}</KV>
              </div>
              {q.notes && <div style={{ marginTop: 12 }}><KV label="Observaciones">{q.notes}</KV></div>}
              {q.internal_notes && <div style={{ marginTop: 12 }}><KV label="Notas internas">{q.internal_notes}</KV></div>}
            </Section>
            <Section title="Ítems" subtitle={String(items.length)}>
              <Table size="small">
                <TableHeader><TableRow>
                  <TableHeaderCell style={{ width: 32 }}>N.º</TableHeaderCell><TableHeaderCell>Descripción / proveedor</TableHeaderCell>
                  {['Cant.', 'P. unit.', 'C. unit.', 'Comisión', 'Importe', 'Utilidad'].map((h) => <TableHeaderCell key={h} style={{ width: h === 'Cant.' ? 72 : 92 }}><span style={{ marginLeft: 'auto' }}>{h}</span></TableHeaderCell>)}
                </TableRow></TableHeader>
                <TableBody>
                  {items.map((i, n) => {
                    const total = lineTotal(i.quantity, i.unit_price);
                    const profit = total - lineTotal(i.quantity, i.unit_cost) - i.commission;
                    return (
                      <TableRow key={i.id}>
                        <TableCell>{n + 1}</TableCell>
                        <TableCell style={{ paddingTop: 6, paddingBottom: 6 }}>
                          <Text block style={{ whiteSpace: 'pre-wrap' }}>{i.description}</Text>
                          {i.supplier_id && <Caption1 block style={{ color: tokens.colorNeutralForeground3 }}>{data.suppliers.find((x) => x.id === i.supplier_id)?.name}</Caption1>}
                        </TableCell>
                        <TableCell className={s.num}>{i.quantity} {i.unit}</TableCell><TableCell className={s.num}>{m(i.unit_price)}</TableCell><TableCell className={s.num}>{m(i.unit_cost)}</TableCell>
                        <TableCell className={s.num}>{m(i.commission)}</TableCell><TableCell className={s.num}>{m(total)}</TableCell>
                        <TableCell className={s.num} style={profit < 0 ? { color: tokens.colorPaletteRedForeground1 } : undefined}>{m(profit)}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              {!items.length && <Caption1>Sin ítems.</Caption1>}
            </Section>
            <Section title="Servicios e informes" subtitle={String(services.length)}>
              {services.length > 0 && (
                <Table size="small">
                  <TableHeader><TableRow><TableHeaderCell>Servicio</TableHeaderCell><TableHeaderCell>Sede</TableHeaderCell><TableHeaderCell>Fecha</TableHeaderCell><TableHeaderCell>Informe</TableHeaderCell><TableHeaderCell>Estado</TableHeaderCell></TableRow></TableHeader>
                  <TableBody>
                    {services.map((x) => {
                      const r = [...x.reports].sort((a, b) => b.version - a.version)[0];
                      return (
                        <TableRow key={x.id}>
                          <TableCell><Link onClick={() => navigate(`/servicios/${x.id}`)}>{x.code}</Link></TableCell><TableCell>{cat.siteLabel(x.site_id)}</TableCell>
                          <TableCell>{fmtDate(x.execution_date)}</TableCell><TableCell>{r ? `${r.number} · v${r.version}` : '—'}</TableCell><TableCell><StatusBadge status={x.status} /></TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
              {!services.length && <Caption1>{q.status === 'Aprobada' ? 'Aún no se creó ningún servicio desde esta cotización.' : 'Los servicios se crean cuando la cotización está aprobada.'}</Caption1>}
            </Section>
            {seeInvoices && (
              <Section title="Facturas" subtitle={q.status === 'Aprobada' ? `${m(toBill)} por facturar, sin IGV` : undefined}>
                {invoices.length > 0 && (
                  <Table size="small">
                    <TableHeader><TableRow><TableHeaderCell>Comprobante</TableHeaderCell><TableHeaderCell>Emisión</TableHeaderCell><TableHeaderCell><span style={{ marginLeft: 'auto' }}>De esta cotización</span></TableHeaderCell><TableHeaderCell><span style={{ marginLeft: 'auto' }}>Total</span></TableHeaderCell><TableHeaderCell><span style={{ marginLeft: 'auto' }}>Saldo</span></TableHeaderCell><TableHeaderCell>Estado</TableHeaderCell></TableRow></TableHeader>
                    <TableBody>
                      {invoices.map((x) => (
                        <TableRow key={x.id}>
                          <TableCell><Link onClick={() => navigate(`/facturas/${x.id}`)}>{x.doc_type} {x.code ?? '(borrador)'}</Link></TableCell><TableCell>{fmtDate(x.issue_date)}</TableCell>
                          <TableCell className={s.num}>{m(x.invoice_items.reduce((a, i) => a + lineTotal(i.quantity, i.unit_price), 0))}</TableCell><TableCell className={s.num}>{m(x.total)}</TableCell><TableCell className={s.num}>{x.status === 'Emitida' && x.doc_type !== 'Nota de crédito' ? m(x.balance) : '—'}</TableCell><TableCell><StatusBadge status={shownInvoiceStatus(x)} /></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
                {!invoices.length && <Caption1>{q.status === 'Aprobada' ? 'Aún no se registró ninguna factura.' : 'Las facturas se registran cuando la cotización está aprobada.'}</Caption1>}
              </Section>
            )}
          </div>
          <div className={s.col}>
            <Section title="Total para el cliente">
              <Row label="Subtotal" value={m(q.subtotal)} /><Row label={`IGV (${q.igv_rate} %)`} value={m(q.igv)} /><Row label="Total" value={m(q.total)} strong />
              {q.currency === 'USD' && q.exchange_rate && <Row label={`En soles (T. C. ${q.exchange_rate})`} value={money(q.total * q.exchange_rate)} />}
            </Section>
            <Section title="Utilidad" subtitle="Solo uso interno, sin IGV">
              <Row label="Costo" value={m(q.cost_total)} /><Row label="Comisión" value={m(q.commission_total)} />
              <Row label="Ganancia" value={m(q.profit)} strong color={q.profit < 0 ? tokens.colorPaletteRedForeground1 : tokens.colorPaletteGreenForeground1} />
              <Row label="% de utilidad" value={marginPct(q.profit, q.subtotal)} strong />
            </Section>
          </div>
        </div>
      )}
      {tab === 'documento' && <ErrorBar error={pdf.error} />}
      {tab === 'documento' && !pdf.error && (pdf.url
        ? <iframe className={s.frame} title="Documento para el cliente" src={`${pdf.url}#view=FitH`} />
        : <Loading label="Generando el documento…" />)}
      {tab === 'historial' && (
        <Section>
          {data.log.map((a) => (
            <div key={a.id} className={s.log}>
              <Avatar size={24} name={cat.userName(a.user_id)} /><Text size={200} style={{ flex: 1 }}><b>{cat.userName(a.user_id)}</b> · {a.action}</Text><Caption1>{fmtDateTime(a.created_at)}</Caption1>
            </div>
          ))}
        </Section>
      )}

      <ConfirmDialog open={!!action} title={action ? ACTIONS[action].title : ''} body={action ? ACTIONS[action].body : ''} confirmLabel={action ? ACTIONS[action].label : ''}
        danger={!!action && ACTIONS[action].danger} onConfirm={confirm} onCancel={() => setAction(null)}>
        {action === 'Aprobada' && <Field label="Orden de compra o de servicio del cliente (opcional)" style={{ marginTop: 12 }}><Input value={note} onChange={(_, d) => setNote(d.value)} /></Field>}
        {action && ACTIONS[action].note && <Field label={ACTIONS[action].note} style={{ marginTop: 12 }}><Textarea value={note} onChange={(_, d) => setNote(d.value)} /></Field>}
      </ConfirmDialog>
    </>
  );
}
