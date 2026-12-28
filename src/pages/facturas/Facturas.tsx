import { useEffect, useState } from 'react';
import {
  Button, Caption1, Dropdown, Field, Input, Link, MessageBar, MessageBarBody, Option, Spinner, Table, TableBody, TableCell,
  TableHeader, TableHeaderCell, TableRow, Text, makeStyles, tokens,
} from '@fluentui/react-components';
import { Add20Regular, Dismiss20Regular, Search20Regular, Settings20Regular } from '@fluentui/react-icons';
import { ErrorBar, PageHeader, Section, StatusBadge } from '../../components/common';
import { DateInput } from '../../components/DateInput';
import { Pager, usePageSize } from '../../components/Pager';
import { useAuth } from '../../lib/auth';
import { useCatalogs } from '../../lib/catalogs';
import { useRouter } from '../../lib/router';
import { must, supabase } from '../../lib/supabase';
import { useAsync } from '../../lib/useAsync';
import { fmtDate, fold, today } from '../../lib/format';
import { money } from '../../lib/quotes';
import { INVOICE_FILTERS, INVOICE_TYPES, SUNAT_FILTERS, shownInvoiceStatus, shownSunat } from '../../lib/invoices';
import type { Invoice } from '../../lib/types';
import { BillingSettingsDialog } from './BillingSettingsDialog';

const useStyles = makeStyles({
  kpis: { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '16px', marginBottom: '16px', '@media (max-width: 1000px)': { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' } },
  filters: { display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: '12px' },
  row: { cursor: 'pointer' },
  num: { textAlign: 'right', justifyContent: 'flex-end', fontVariantNumeric: 'tabular-nums' },
  ellipsis: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  table: { minWidth: '980px' },
});

export function Facturas() {
  const s = useStyles();
  const { path, navigate } = useRouter();
  const { can } = useAuth();
  const cat = useCatalogs();
  const params = new URLSearchParams(path.split('?')[1] ?? '');
  const initial = (k: string) => params.get(k) ?? '';
  const [typed, setTyped] = useState(initial('q'));
  const [q, setQ] = useState(initial('q'));
  const [clientId, setClientId] = useState(() => initial('cliente'));
  const [status, setStatus] = useState(() => initial('estado'));
  const [sunat, setSunat] = useState(() => initial('sunat'));
  const [type, setType] = useState(() => initial('tipo'));
  const [from, setFrom] = useState(() => initial('desde'));
  const [to, setTo] = useState(() => initial('hasta'));
  const [page, setPage] = useState(() => Math.max(0, (Number(initial('pagina')) || 1) - 1));
  const [size, setSize] = usePageSize('facturas', 15);
  const [settings, setSettings] = useState(false);
  const manage = can('facturas.gestionar');

  const { data, error, loading } = useAsync(async () => {
    let query = supabase.from('invoices').select('*', { count: 'exact' })
      .order('issue_date', { ascending: false }).order('created_at', { ascending: false }).order('id').range(page * size, page * size + size - 1);
    if (clientId) query = query.eq('client_id', clientId);
    if (type) query = query.eq('doc_type', type);
    if (status === 'Borrador' || status === 'Anulada') query = query.eq('status', status);
    else if (status) {
      query = query.eq('status', 'Emitida').neq('doc_type', 'Nota de crédito');
      if (status === 'Pagada') query = query.lte('balance', 0);
      else query = query.gt('balance', 0);
      if (status === 'Vencida') query = query.lt('due_date', today());
    }
    if (sunat === 'No enviada') query = query.is('sunat_status', null).eq('status', 'Borrador');
    else if (sunat === 'Sin confirmar') query = query.is('sunat_status', null).neq('status', 'Borrador');
    else if (sunat) query = query.eq('sunat_status', sunat);
    if (from) query = query.gte('issue_date', from);
    if (to) query = query.lte('issue_date', to);
    for (const w of fold(q).replace(/[%_\\]/g, ' ').split(/\s+/).filter(Boolean)) query = query.ilike('search_text', `%${w}%`);
    const res = await query;
    return { rows: must(res) as Invoice[], total: res.count ?? 0 };
  }, [q, clientId, status, sunat, type, from, to, page, size]);
  const stats = useAsync(async () => must(await supabase.rpc('invoice_stats')) as Record<string, number>, []);

  useEffect(() => {
    if (typed === q) return;
    const t = setTimeout(() => { setQ(typed); setPage(0); }, 300);
    return () => clearTimeout(t);
  }, [typed, q]);

  // Los filtros quedan en la dirección: al volver desde una factura se ve la misma página
  useEffect(() => {
    const p = new URLSearchParams();
    for (const [k, v] of [['q', q], ['cliente', clientId], ['estado', status], ['sunat', sunat], ['tipo', type], ['desde', from], ['hasta', to], ['pagina', page ? String(page + 1) : '']]) if (v) p.set(k, v);
    const url = `/facturas${p.size ? `?${p}` : ''}`;
    if (window.location.hash !== `#${url}`) history.replaceState(history.state, '', `#${url}`);
  }, [q, clientId, status, sunat, type, from, to, page]);

  const set = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(0); };
  const filtered = !!(typed || clientId || status || sunat || type || from || to);
  const clear = () => { setTyped(''); setQ(''); setClientId(''); setStatus(''); setSunat(''); setType(''); setFrom(''); setTo(''); setPage(0); };
  const st = stats.data;
  const kpis = [
    { label: 'Por cobrar', value: st && money(st.por_cobrar), note: `${st?.por_cobrar_n ?? 0} comprobantes` },
    { label: 'Vencido', value: st && money(st.vencido), note: `${st?.vencido_n ?? 0} comprobantes` },
    { label: 'Facturado este mes', value: st && money(st.facturado_mes), note: 'con IGV, menos notas de crédito' },
    { label: 'Cobrado este mes', value: st && money(st.cobrado_mes), note: `${st?.borradores ?? 0} borradores por emitir` },
  ];

  return (
    <>
      <PageHeader crumbs={[{ label: 'Inicio', to: '/' }, { label: 'Facturas' }]} title="Facturas"
        actions={
          <>
            {manage && can('catalogos.admin') && <Button icon={<Settings20Regular />} onClick={() => setSettings(true)}>Configuración</Button>}
            {manage && <Button appearance="primary" icon={<Add20Regular />} onClick={() => navigate('/facturas/nueva')}>Nueva factura</Button>}
          </>
        } />
      <ErrorBar error={error ?? stats.error} />
      <div className={s.kpis}>
        {kpis.map((k) => (
          <Section key={k.label}>
            <Caption1 block style={{ color: tokens.colorNeutralForeground3 }}>{k.label}</Caption1>
            <Text block size={600} weight="semibold">{k.value ?? '—'}</Text>
            <Caption1 style={{ color: tokens.colorNeutralForeground3 }}>{k.note}</Caption1>
          </Section>
        ))}
      </div>
      <Section>
        <div className={s.filters}>
          <Field label="Buscar">
            <Input contentBefore={<Search20Regular />} placeholder="Número, cliente, RUC, OC, cotización…" value={typed} onChange={(_, d) => setTyped(d.value)} style={{ width: 280 }} />
          </Field>
          <Field label="Cliente">
            <Dropdown placeholder="Todos" selectedOptions={[clientId]} value={clientId ? cat.clientName(clientId) : ''} style={{ minWidth: 170 }} onOptionSelect={(_, d) => set(setClientId)(d.optionValue ?? '')}>
              <Option value="">Todos</Option>
              {cat.clients.map((c) => <Option key={c.id} value={c.id}>{c.name}</Option>)}
            </Dropdown>
          </Field>
          <Field label="Tipo">
            <Dropdown placeholder="Todos" selectedOptions={[type]} value={type} style={{ minWidth: 140 }} onOptionSelect={(_, d) => set(setType)(d.optionValue ?? '')}>
              <Option value="">Todos</Option>
              {INVOICE_TYPES.map((x) => <Option key={x}>{x}</Option>)}
            </Dropdown>
          </Field>
          <Field label="Estado">
            <Dropdown placeholder="Todos" selectedOptions={[status]} value={status} style={{ minWidth: 130 }} onOptionSelect={(_, d) => set(setStatus)(d.optionValue ?? '')}>
              <Option value="">Todos</Option>
              {INVOICE_FILTERS.map((x) => <Option key={x}>{x}</Option>)}
            </Dropdown>
          </Field>
          <Field label="SUNAT">
            <Dropdown placeholder="Todos" selectedOptions={[sunat]} value={sunat} style={{ minWidth: 140 }} onOptionSelect={(_, d) => set(setSunat)(d.optionValue ?? '')}>
              <Option value="">Todos</Option>
              {SUNAT_FILTERS.map((x) => <Option key={x}>{x}</Option>)}
            </Dropdown>
          </Field>
          <Field label="Desde"><DateInput value={from} onChange={set(setFrom)} placeholder="dd/mm/aaaa" style={{ width: 140 }} /></Field>
          <Field label="Hasta"><DateInput value={to} onChange={set(setTo)} placeholder="dd/mm/aaaa" style={{ width: 140 }} /></Field>
          {filtered && <Button appearance="subtle" icon={<Dismiss20Regular />} onClick={clear}>Limpiar</Button>}
        </div>
        <Table size="small" className={s.table}>
          <TableHeader>
            <TableRow>
              <TableHeaderCell style={{ width: 150 }}>Comprobante</TableHeaderCell>
              <TableHeaderCell style={{ width: 95 }}>Emisión</TableHeaderCell>
              <TableHeaderCell>Cliente</TableHeaderCell>
              <TableHeaderCell style={{ width: 130 }}><span style={{ marginLeft: 'auto' }}>Total</span></TableHeaderCell>
              <TableHeaderCell style={{ width: 130 }}><span style={{ marginLeft: 'auto' }}>Saldo</span></TableHeaderCell>
              <TableHeaderCell style={{ width: 95 }}>Vence</TableHeaderCell>
              <TableHeaderCell style={{ width: 120 }}>Estado</TableHeaderCell>
              <TableHeaderCell style={{ width: 120 }}>SUNAT</TableHeaderCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data?.rows.map((r) => (
              <TableRow key={r.id} className={s.row} onClick={() => navigate(`/facturas/${r.id}`)}>
                <TableCell>
                  <div className={s.ellipsis}>
                    <Link onClick={(e) => { e.stopPropagation(); navigate(`/facturas/${r.id}`); }}>{r.code ?? 'Sin número'}</Link>
                    {r.doc_type !== 'Factura' && <Caption1 block style={{ color: tokens.colorNeutralForeground3 }}>{r.doc_type}</Caption1>}
                  </div>
                </TableCell>
                <TableCell>{fmtDate(r.issue_date)}</TableCell>
                <TableCell><div className={s.ellipsis} title={r.client_name}>{r.client_name}</div></TableCell>
                <TableCell className={s.num}>{r.doc_type === 'Nota de crédito' ? '−' : ''}{money(r.total, r.currency)}</TableCell>
                <TableCell className={s.num}>{r.status === 'Emitida' && r.doc_type !== 'Nota de crédito' ? money(r.balance, r.currency) : '—'}</TableCell>
                <TableCell>{r.doc_type === 'Nota de crédito' ? '—' : fmtDate(r.due_date)}</TableCell>
                <TableCell><StatusBadge status={shownInvoiceStatus(r)} /></TableCell>
                <TableCell><StatusBadge status={shownSunat(r)} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {loading && !data && <Spinner style={{ padding: 24 }} />}
        {data && !data.rows.length && (
          <MessageBar style={{ marginTop: 12 }}><MessageBarBody>{filtered ? 'No se encontraron comprobantes con esos filtros.' : 'Aún no hay facturas registradas.'}</MessageBarBody></MessageBar>
        )}
        <Pager page={page} size={size} total={data?.total ?? 0} noun="comprobantes" onPage={setPage} onSize={(n) => { setPage(Math.floor((page * size) / n)); setSize(n); }} />
      </Section>
      {settings && <BillingSettingsDialog onClose={() => setSettings(false)} />}
    </>
  );
}
