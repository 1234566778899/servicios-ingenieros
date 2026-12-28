import { useRef, useState, type ReactNode } from 'react';
import {
  Avatar, Button, Caption1, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, Link, Menu, MenuItem, MenuList, MenuPopover,
  MenuTrigger, MessageBar, MessageBarBody, Option, Tab, TabList, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Text, Textarea, makeStyles, tokens,
} from '@fluentui/react-components';
import {
  Add20Regular, ArrowClockwise20Regular, ArrowUndo20Regular, Attach20Regular, Checkmark20Regular, Delete16Regular, Delete20Regular, DocumentArrowLeft20Regular, Edit20Regular,
  MoreHorizontal20Regular, Prohibited20Regular, Send20Regular,
} from '@fluentui/react-icons';
import { AsyncButton, ErrorBar, Loading, PageHeader, Section, StatusBadge } from '../../components/common';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DateInput } from '../../components/DateInput';
import { NumInput } from '../../components/NumInput';
import { useAuth } from '../../lib/auth';
import { useCatalogs } from '../../lib/catalogs';
import { useRouter } from '../../lib/router';
import { must, supabase } from '../../lib/supabase';
import { useAsync } from '../../lib/useAsync';
import { useNotify } from '../../lib/toast';
import { fmtDate, fmtDateTime, today } from '../../lib/format';
import { lineTotal, money } from '../../lib/quotes';
import { PAYMENT_METHODS, attachInvoiceFile, invoiceFileUrl, loadBillingSettings, loadInvoice, loadPayments, providerAction, shownInvoiceStatus } from '../../lib/invoices';
import type { Invoice, InvoicePayment, Service } from '../../lib/types';

const useStyles = makeStyles({
  grid: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 320px', gap: '16px', alignItems: 'start', '@media (max-width: 1200px)': { gridTemplateColumns: 'minmax(0, 1fr)' } },
  col: { display: 'flex', flexDirection: 'column', gap: '16px', minWidth: 0 },
  kv: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '12px 24px', '@media (max-width: 700px)': { gridTemplateColumns: '1fr' } },
  sum: { display: 'flex', justifyContent: 'space-between', gap: '12px', padding: '4px 0', fontVariantNumeric: 'tabular-nums' },
  num: { textAlign: 'right', justifyContent: 'flex-end', fontVariantNumeric: 'tabular-nums' },
  log: { display: 'flex', gap: '10px', alignItems: 'center', padding: '6px 0' },
  two: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginTop: '12px' },
});

type Dlg = 'emitir' | 'enviar' | 'cobro' | 'anular' | 'corregir' | 'eliminar' | 'nota';

export function FacturaDetalle({ id }: { id: string }) {
  const s = useStyles();
  const cat = useCatalogs();
  const { can } = useAuth();
  const { navigate } = useRouter();
  const notify = useNotify();
  const [tab, setTab] = useState('resumen');
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [note, setNote] = useState('');
  const [removing, setRemoving] = useState<InvoicePayment | null>(null);
  const files = { pdf: useRef<HTMLInputElement>(null), xml: useRef<HTMLInputElement>(null) };

  const { data, error, reload } = useAsync(async () => {
    const [v, payments, settings, notes, log] = await Promise.all([
      loadInvoice(id), loadPayments(id), loadBillingSettings(),
      supabase.from('invoices').select('*').eq('ref_invoice_id', id).order('created_at').then((r) => must(r) as Invoice[]),
      supabase.from('activity_log').select('*').eq('invoice_id', id).order('created_at', { ascending: false }).limit(100).then((r) => must(r) as any[]),
    ]);
    const [quote, original, services] = await Promise.all([
      v.invoice.quote_id ? supabase.from('quotes').select('id, code').eq('id', v.invoice.quote_id).maybeSingle().then((r) => r.data as { id: string; code: string } | null) : null,
      v.invoice.ref_invoice_id ? supabase.from('invoices').select('id, code').eq('id', v.invoice.ref_invoice_id).maybeSingle().then((r) => r.data as { id: string; code: string } | null) : null,
      v.services.length ? supabase.from('services').select('id, code, site_id, execution_date, status').in('id', v.services).order('code').then((r) => must(r) as Pick<Service, 'id' | 'code' | 'site_id' | 'execution_date' | 'status'>[]) : [],
    ]);
    return { ...v, payments, settings, notes, log, quote, original, linked: services };
  }, [id]);

  if (!data) return error ? <ErrorBar error={error} /> : <Loading />;
  const { invoice: v, items, payments } = data;
  const manage = can('facturas.gestionar');
  const m = (n: number) => money(n, v.currency);
  const isNote = v.doc_type === 'Nota de crédito';
  const electronic = data.settings.provider !== 'manual';
  const sending = v.sunat_status === 'Enviando';
  const draft = v.status === 'Borrador';
  const issued = v.status === 'Emitida';
  const name = `${v.doc_type} ${v.code ?? '(borrador)'}`;
  const detraction = Math.round(v.total * v.detraction_rate) / 100;
  const open = (d: Dlg) => { setNote(''); setDlg(d); };
  const done = async (msg: string) => { setDlg(null); notify(msg); await reload(); };

  const send = async (action: 'emitir' | 'consultar' | 'anular') => {
    try {
      const r = await providerAction(action, v, note);
      await done(action === 'anular' ? 'Comprobante anulado' : `SUNAT: ${r.status.toLowerCase()}`);
    } catch (e) { setDlg(null); await reload(); throw e; }
  };
  const setStatus = async (status: 'Anulada' | 'Borrador') => {
    if (status === 'Anulada' && v.provider !== 'manual') return send('anular');
    must(await supabase.rpc('set_invoice_status', { p_id: v.id, p_version: v.version, p_status: status, p_note: note || null }));
    await done(status === 'Anulada' ? `${v.code} anulada` : 'Vuelve a estar en borrador');
  };
  const openFile = async (kind: 'pdf' | 'xml') => {
    const w = window.open('', '_blank'); // antes de esperar: si no, el navegador bloquea la pestaña
    try {
      const path = v[`${kind}_path`];
      const url = path ? await invoiceFileUrl(path) : v[`${kind}_url`]!;
      if (w) { w.opener = null; w.location.href = url; } else window.location.href = url;
    } catch (e) { w?.close(); throw e; }
  };
  const attach = async (kind: 'pdf' | 'xml', file?: File) => {
    if (!file) return;
    try { await attachInvoiceFile(v, kind, file); await done(`${kind.toUpperCase()} adjuntado`); } catch (e: any) { notify('No se pudo adjuntar', 'error', e.message); }
  };

  const KV = ({ label, children }: { label: string; children: ReactNode }) => (
    <div><Caption1 block style={{ color: tokens.colorNeutralForeground3 }}>{label}</Caption1><Text style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{children || '—'}</Text></div>
  );
  const Row = ({ label, value, strong }: { label: string; value: string; strong?: boolean }) => (
    <div className={s.sum}><Text weight={strong ? 'semibold' : 'regular'}>{label}</Text><Text weight={strong ? 'semibold' : 'regular'}>{value}</Text></div>
  );
  const fileRow = (kind: 'pdf' | 'xml') => {
    const has = v[`${kind}_path`] || v[`${kind}_url`];
    return (
      <div className={s.sum} style={{ alignItems: 'center' }}>
        <Text>{kind.toUpperCase()}</Text>
        <div style={{ display: 'flex', gap: 6 }}>
          {has && <AsyncButton size="small" onClick={() => openFile(kind)}>Abrir</AsyncButton>}
          {manage && v.provider === 'manual' && <Button size="small" icon={<Attach20Regular />} onClick={() => files[kind].current?.click()}>{has ? 'Cambiar' : 'Adjuntar'}</Button>}
          {!has && (!manage || v.provider !== 'manual') && <Caption1>Sin archivo</Caption1>}
        </div>
        <input ref={files[kind]} type="file" hidden accept={kind === 'pdf' ? 'application/pdf' : '.xml'} onChange={(e) => { void attach(kind, e.target.files?.[0]); e.target.value = ''; }} />
      </div>
    );
  };

  return (
    <>
      <PageHeader crumbs={[{ label: 'Inicio', to: '/' }, { label: 'Facturas', to: '/facturas' }, { label: v.code ?? 'Borrador' }]} title={name}
        badges={<><StatusBadge status={shownInvoiceStatus(v)} />{v.sunat_status && <Caption1>SUNAT: {v.sunat_status.toLowerCase()}</Caption1>}</>}
        actions={manage && (
          <>
            {(sending || (issued && v.sunat_status === 'Pendiente')) && <AsyncButton icon={<ArrowClockwise20Regular />} onClick={() => send('consultar')}>Consultar estado</AsyncButton>}
            {draft && !sending && <Button icon={<Edit20Regular />} onClick={() => navigate(`/facturas/${id}/editar`)}>Editar</Button>}
            {draft && !sending && (electronic
              ? <Button appearance="primary" icon={<Send20Regular />} onClick={() => open('enviar')}>Emitir</Button>
              : <Button appearance="primary" icon={<Checkmark20Regular />} onClick={() => open('emitir')}>Registrar emisión</Button>)}
            {issued && !isNote && v.balance > 0 && <Button appearance="primary" icon={<Add20Regular />} onClick={() => open('cobro')}>Registrar cobro</Button>}
            {((draft && !v.sunat_status) || issued) && (
              <Menu>
                <MenuTrigger disableButtonEnhancement><Button icon={<MoreHorizontal20Regular />} aria-label="Más acciones" /></MenuTrigger>
                <MenuPopover><MenuList>
                  {issued && !isNote && v.credited < v.total && <MenuItem icon={<DocumentArrowLeft20Regular />} onClick={() => open('nota')}>Crear nota de crédito</MenuItem>}
                  {issued && v.provider === 'manual' && <MenuItem icon={<ArrowUndo20Regular />} onClick={() => open('corregir')}>Corregir registro</MenuItem>}
                  {issued && <MenuItem icon={<Prohibited20Regular />} onClick={() => open('anular')}>Anular</MenuItem>}
                  {draft && <MenuItem icon={<Delete20Regular />} onClick={() => open('eliminar')}>Eliminar borrador</MenuItem>}
                </MenuList></MenuPopover>
              </Menu>
            )}
          </>
        )} />
      <ErrorBar error={error} />
      {v.status_note && <MessageBar style={{ marginBottom: 12 }}><MessageBarBody>{v.status}: {v.status_note}</MessageBarBody></MessageBar>}
      {v.sunat_message && v.sunat_status !== 'Aceptada' && <MessageBar intent={v.sunat_status === 'Rechazada' ? 'error' : 'info'} style={{ marginBottom: 12 }}><MessageBarBody>{v.sunat_message}</MessageBarBody></MessageBar>}
      <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as string)} style={{ marginBottom: 16 }}><Tab value="resumen">Resumen</Tab><Tab value="historial">Historial</Tab></TabList>

      {tab === 'resumen' && (
        <div className={s.grid}>
          <div className={s.col}>
            <Section title="Datos">
              <div className={s.kv}>
                <KV label="Cliente">{v.client_name}</KV><KV label="RUC o DNI">{v.client_doc}</KV><KV label="Dirección fiscal">{v.client_address}</KV>
                <KV label="Emisión">{fmtDate(v.issue_date)}</KV>
                {isNote
                  ? <><KV label="Corrige a">{data.original && <Link onClick={() => navigate(`/facturas/${data.original!.id}`)}>{data.original.code}</Link>}</KV><KV label="Motivo">{v.note_reason}</KV></>
                  : <><KV label="Vencimiento">{fmtDate(v.due_date)}</KV><KV label="Forma de pago">{v.payment_condition}</KV></>}
                <KV label="Orden del cliente">{v.client_order}</KV>
                <KV label="Cotización">{data.quote && <Link onClick={() => navigate(`/cotizaciones/${data.quote!.id}`)}>{data.quote.code}</Link>}</KV>
                <KV label="Correo">{v.client_email}</KV>
              </div>
              {v.notes && <div style={{ marginTop: 12 }}><KV label="Observaciones">{v.notes}</KV></div>}
              {v.internal_notes && <div style={{ marginTop: 12 }}><KV label="Notas internas">{v.internal_notes}</KV></div>}
            </Section>
            <Section title="Ítems" subtitle={String(items.length)}>
              <Table size="small">
                <TableHeader><TableRow>
                  <TableHeaderCell style={{ width: 32 }}>N.º</TableHeaderCell><TableHeaderCell>Descripción</TableHeaderCell>
                  {['Cantidad', 'P. unitario', 'Importe'].map((h) => <TableHeaderCell key={h} style={{ width: 110 }}><span style={{ marginLeft: 'auto' }}>{h}</span></TableHeaderCell>)}
                </TableRow></TableHeader>
                <TableBody>
                  {items.map((i, n) => (
                    <TableRow key={i.id}>
                      <TableCell>{n + 1}</TableCell><TableCell style={{ paddingTop: 6, paddingBottom: 6 }}><Text block style={{ whiteSpace: 'pre-wrap' }}>{i.description}</Text></TableCell>
                      <TableCell className={s.num}>{i.quantity} {i.unit}</TableCell><TableCell className={s.num}>{m(i.unit_price)}</TableCell><TableCell className={s.num}>{m(lineTotal(i.quantity, i.unit_price))}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Section>
            {!isNote && !draft && (
              <Section title="Cobros" subtitle={payments.length ? `${m(v.paid)} cobrados` : undefined}>
                {payments.length > 0 && (
                  <Table size="small">
                    <TableHeader><TableRow><TableHeaderCell>Fecha</TableHeaderCell><TableHeaderCell>Medio</TableHeaderCell><TableHeaderCell>Referencia</TableHeaderCell><TableHeaderCell><span style={{ marginLeft: 'auto' }}>Importe</span></TableHeaderCell><TableHeaderCell style={{ width: 40 }} /></TableRow></TableHeader>
                    <TableBody>
                      {payments.map((p) => (
                        <TableRow key={p.id}>
                          <TableCell>{fmtDate(p.paid_on)}</TableCell><TableCell>{p.method}</TableCell><TableCell>{p.reference || '—'}</TableCell><TableCell className={s.num}>{m(p.amount)}</TableCell>
                          <TableCell>{manage && <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label="Quitar cobro" onClick={() => setRemoving(p)} />}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
                {!payments.length && <Caption1>Aún no hay cobros registrados.</Caption1>}
              </Section>
            )}
            {data.notes.length > 0 && (
              <Section title="Notas de crédito">
                {data.notes.map((n) => (
                  <div key={n.id} className={s.sum}><Link onClick={() => navigate(`/facturas/${n.id}`)}>{n.code ?? 'Borrador'} · {n.note_reason}</Link><span>{m(n.total)} <StatusBadge status={n.status} /></span></div>
                ))}
              </Section>
            )}
            {data.linked.length > 0 && (
              <Section title="Servicios">
                {data.linked.map((x) => (
                  <div key={x.id} className={s.sum}><Text><Link onClick={() => navigate(`/servicios/${x.id}`)}>{x.code}</Link> · {cat.siteLabel(x.site_id)} · {fmtDate(x.execution_date)}</Text><StatusBadge status={x.status} /></div>
                ))}
              </Section>
            )}
          </div>
          <div className={s.col}>
            <Section title="Total">
              <Row label="Subtotal" value={m(v.subtotal)} /><Row label={`IGV (${v.igv_rate} %)`} value={m(v.igv)} /><Row label="Total" value={m(v.total)} strong />
              {v.currency === 'USD' && v.exchange_rate && <Row label={`En soles (T. C. ${v.exchange_rate})`} value={money(v.total * v.exchange_rate)} />}
              {v.detraction_rate > 0 && <><Row label={`Detracción (${v.detraction_rate} %)`} value={m(detraction)} /><Row label="Neto a recibir" value={m(v.total - detraction)} /></>}
            </Section>
            {!isNote && issued && (
              <Section title="Saldo">
                <Row label="Cobrado" value={m(v.paid)} />{v.credited > 0 && <Row label="Notas de crédito" value={m(v.credited)} />}
                <Row label={v.balance < 0 ? 'A favor del cliente' : 'Pendiente'} value={m(Math.abs(v.balance))} strong />
              </Section>
            )}
            {(issued || v.pdf_path || v.xml_path) && <Section title="Archivos del comprobante">{fileRow('pdf')}{fileRow('xml')}</Section>}
          </div>
        </div>
      )}
      {tab === 'historial' && (
        <Section>
          {data.log.map((a) => (
            <div key={a.id} className={s.log}>
              <Avatar size={24} name={cat.userName(a.user_id)} /><Text size={200} style={{ flex: 1 }}><b>{a.user_id ? cat.userName(a.user_id) : 'Sistema'}</b> · {a.action}</Text><Caption1>{fmtDateTime(a.created_at)}</Caption1>
            </div>
          ))}
        </Section>
      )}

      {dlg === 'emitir' && <IssueDialog v={v} series={isNote ? data.settings.credit_series : v.doc_type === 'Boleta' ? data.settings.receipt_series : data.settings.invoice_series} onClose={() => setDlg(null)} onDone={(c) => done(`${c} registrada`)} />}
      {dlg === 'cobro' && <PaymentDialog v={v} detraction={detraction} payments={payments} onClose={() => setDlg(null)} onDone={() => done('Cobro registrado')} />}
      <ConfirmDialog open={dlg === 'enviar'} title={`¿Emitir ${v.doc_type.toLowerCase()} a SUNAT?`} body={`${v.client_name}, por ${m(v.total)}. Un comprobante emitido ya no se puede editar.`} confirmLabel="Emitir" onCancel={() => setDlg(null)} onConfirm={() => send('emitir')} />
      <ConfirmDialog open={dlg === 'corregir'} title="¿Corregir el registro?" body="Vuelve a borrador para cambiar el número o los datos. Úsalo solo si se anotó mal: no cambia nada en SUNAT." confirmLabel="Volver a borrador"
        onCancel={() => setDlg(null)} onConfirm={() => setStatus('Borrador')} />
      <ConfirmDialog open={dlg === 'anular'} danger title={`¿Anular ${v.code}?`} confirmLabel="Anular" onCancel={() => setDlg(null)} onConfirm={() => setStatus('Anulada')}
        body={v.provider === 'manual' ? 'Se anula solo en la app: también debes anularla en SUNAT o en el sistema donde la emitiste.' : 'Se comunicará la anulación a SUNAT.'}>
        <Field label="Motivo" required style={{ marginTop: 12 }}><Textarea value={note} onChange={(_, d) => setNote(d.value)} /></Field>
      </ConfirmDialog>
      <ConfirmDialog open={dlg === 'nota'} title={`Nota de crédito de ${v.code}`} body="Se crea un borrador con los mismos ítems: ajusta cantidades o precios si es parcial." confirmLabel="Crear borrador" onCancel={() => setDlg(null)}
        onConfirm={async () => { const n = must(await supabase.rpc('create_credit_note', { p_invoice: v.id, p_reason: note })) as Invoice; navigate(`/facturas/${n.id}/editar`); }}>
        <Field label="Motivo" required style={{ marginTop: 12 }}><Input value={note} placeholder="Ej.: Descuento acordado, error en el importe" onChange={(_, d) => setNote(d.value)} /></Field>
      </ConfirmDialog>
      <ConfirmDialog open={dlg === 'eliminar'} danger title="¿Eliminar el borrador?" body="No se puede deshacer." confirmLabel="Eliminar" onCancel={() => setDlg(null)}
        onConfirm={async () => { must(await supabase.rpc('delete_invoice', { p_id: v.id, p_version: v.version })); notify('Borrador eliminado'); navigate('/facturas'); }} />
      <ConfirmDialog open={!!removing} danger title="¿Quitar el cobro?" body={removing ? `${m(removing.amount)} del ${fmtDate(removing.paid_on)}. El saldo volverá a estar pendiente.` : ''} confirmLabel="Quitar" onCancel={() => setRemoving(null)}
        onConfirm={async () => { must(await supabase.rpc('delete_invoice_payment', { p_id: removing!.id })); setRemoving(null); await done('Cobro quitado'); }} />
    </>
  );
}

function IssueDialog({ v, series, onClose, onDone }: { v: Invoice; series: string; onClose: () => void; onDone: (code: string) => void }) {
  const [form, setForm] = useState({ series: v.series ?? series, number: v.number ? String(v.number) : '', date: v.issue_date });
  const save = async () => {
    const r = must(await supabase.rpc('issue_invoice', { p_id: v.id, p_version: v.version, p_series: form.series, p_number: Number(form.number), p_issue_date: form.date })) as Invoice;
    onDone(r.code!);
  };
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface style={{ maxWidth: 480 }}><DialogBody>
        <DialogTitle>Registrar emisión</DialogTitle>
        <DialogContent>
          Emite primero el comprobante en SUNAT o en tu sistema actual y anota aquí su número.
          <div style={{ display: 'grid', gridTemplateColumns: '90px 1fr 1fr', gap: 12, marginTop: 12 }}>
            <Field label="Serie" required><Input maxLength={4} value={form.series} onChange={(_, d) => setForm((f) => ({ ...f, series: d.value.toUpperCase() }))} input={{ style: { minWidth: 0 } }} style={{ minWidth: 0 }} /></Field>
            <Field label="Número" required><Input inputMode="numeric" maxLength={8} value={form.number} onChange={(_, d) => setForm((f) => ({ ...f, number: d.value.replace(/\D/g, '') }))} style={{ minWidth: 0 }} /></Field>
            <Field label="Fecha de emisión" required><DateInput value={form.date} onChange={(date) => setForm((f) => ({ ...f, date }))} style={{ minWidth: 0 }} /></Field>
          </div>
        </DialogContent>
        <DialogActions><Button onClick={onClose}>Cancelar</Button><AsyncButton appearance="primary" disabled={form.series.length !== 4 || !Number(form.number) || !form.date} onClick={save}>Registrar</AsyncButton></DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>
  );
}

function PaymentDialog({ v, detraction, payments, onClose, onDone }: { v: Invoice; detraction: number; payments: InvoicePayment[]; onClose: () => void; onDone: () => void }) {
  const s = useStyles();
  // Con detracción se propone el neto; al elegir «Detracción», su importe
  const pendingDet = payments.some((p) => p.method === 'Detracción') ? 0 : Math.min(detraction, v.balance);
  const net = Math.round((v.balance - pendingDet) * 100) / 100 || v.balance;
  const [form, setForm] = useState({ date: today(), amount: net, method: net === pendingDet ? 'Detracción' : 'Transferencia', reference: '' });
  const save = async () => {
    must(await supabase.rpc('add_invoice_payment', { p_invoice: v.id, p_date: form.date, p_amount: form.amount, p_method: form.method, p_reference: form.reference || null }));
    onDone();
  };
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface style={{ maxWidth: 480 }}><DialogBody>
        <DialogTitle>Registrar cobro</DialogTitle>
        <DialogContent>
          Saldo pendiente: <b>{money(v.balance, v.currency)}</b>
          <div className={s.two}>
            <Field label="Medio" required>
              <Dropdown selectedOptions={[form.method]} value={form.method} style={{ minWidth: 0 }} onOptionSelect={(_, d) => setForm((f) => ({ ...f, method: d.optionValue!, amount: d.optionValue === 'Detracción' && pendingDet ? pendingDet : f.method === 'Detracción' ? net : f.amount }))}>
                {PAYMENT_METHODS.map((x) => <Option key={x}>{x}</Option>)}
              </Dropdown>
            </Field>
            <Field label={`Importe (${v.currency === 'USD' ? 'US$' : 'S/'})`} required validationMessage={form.amount > v.balance ? 'Supera el saldo pendiente.' : undefined}><NumInput label="Importe" value={form.amount} onChange={(amount) => setForm((f) => ({ ...f, amount }))} /></Field>
            <Field label="Fecha" required><DateInput value={form.date} onChange={(date) => setForm((f) => ({ ...f, date }))} style={{ minWidth: 0 }} /></Field>
            <Field label="N.º de operación"><Input value={form.reference} onChange={(_, d) => setForm((f) => ({ ...f, reference: d.value }))} style={{ minWidth: 0 }} /></Field>
          </div>
        </DialogContent>
        <DialogActions><Button onClick={onClose}>Cancelar</Button><AsyncButton appearance="primary" disabled={!(form.amount > 0) || form.amount > v.balance || !form.date} onClick={save}>Registrar</AsyncButton></DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>
  );
}
