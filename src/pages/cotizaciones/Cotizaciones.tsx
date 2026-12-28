import { useEffect, useState } from 'react';
import {
  Button, Caption1, Dropdown, Field, Input, Link, MessageBar, MessageBarBody, Option, Spinner, Table, TableBody, TableCell,
  TableHeader, TableHeaderCell, TableRow, Text, makeStyles, tokens,
} from '@fluentui/react-components';
import { Add20Regular, BuildingShop20Regular, Dismiss20Regular, Search20Regular, Settings20Regular } from '@fluentui/react-icons';
import { ErrorBar, PageHeader, Section, StatusBadge } from '../../components/common';
import { DateInput } from '../../components/DateInput';
import { Pager, usePageSize } from '../../components/Pager';
import { useAuth } from '../../lib/auth';
import { useCatalogs } from '../../lib/catalogs';
import { useRouter } from '../../lib/router';
import { must, supabase } from '../../lib/supabase';
import { useAsync } from '../../lib/useAsync';
import { fmtDate, fold } from '../../lib/format';
import { QUOTE_STATUSES, marginPct, money, shownStatus } from '../../lib/quotes';
import type { Quote } from '../../lib/types';
import { QuoteSettingsDialog } from './QuoteSettingsDialog';

const useStyles = makeStyles({
  kpis: { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '16px', marginBottom: '16px', '@media (max-width: 1000px)': { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' } },
  filters: { display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: '12px' },
  row: { cursor: 'pointer' },
  num: { textAlign: 'right', justifyContent: 'flex-end', fontVariantNumeric: 'tabular-nums' },
  ellipsis: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
});

export function Cotizaciones() {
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
  const [from, setFrom] = useState(() => initial('desde'));
  const [to, setTo] = useState(() => initial('hasta'));
  const [page, setPage] = useState(() => Math.max(0, (Number(initial('pagina')) || 1) - 1));
  const [size, setSize] = usePageSize('cotizaciones', 15);
  const [settings, setSettings] = useState(false);
  const manage = can('cotizaciones.gestionar');

  const { data, error, loading } = useAsync(async () => {
    let query = supabase.from('quotes').select('*', { count: 'exact' })
      .order('issue_date', { ascending: false }).order('number', { ascending: false }).range(page * size, page * size + size - 1);
    if (clientId) query = query.eq('client_id', clientId);
    if (status) query = query.eq('status', status);
    if (from) query = query.gte('issue_date', from);
    if (to) query = query.lte('issue_date', to);
    for (const w of fold(q).replace(/[%_\\]/g, ' ').split(/\s+/).filter(Boolean)) query = query.ilike('search_text', `%${w}%`);
    const res = await query;
    return { rows: must(res) as Quote[], total: res.count ?? 0 };
  }, [q, clientId, status, from, to, page, size]);
  const stats = useAsync(async () => must(await supabase.rpc('quote_stats')) as Record<string, number>, []);

  useEffect(() => {
    if (typed === q) return;
    const t = setTimeout(() => { setQ(typed); setPage(0); }, 300);
    return () => clearTimeout(t);
  }, [typed, q]);

  // Los filtros quedan en la dirección: al volver desde una cotización se ve la misma página
  useEffect(() => {
    const p = new URLSearchParams();
    for (const [k, v] of [['q', q], ['cliente', clientId], ['estado', status], ['desde', from], ['hasta', to], ['pagina', page ? String(page + 1) : '']]) if (v) p.set(k, v);
    const url = `/cotizaciones${p.size ? `?${p}` : ''}`;
    if (window.location.hash !== `#${url}`) history.replaceState(history.state, '', `#${url}`);
  }, [q, clientId, status, from, to, page]);

  const set = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(0); };
  const filtered = !!(typed || clientId || status || from || to);
  const clear = () => { setTyped(''); setQ(''); setClientId(''); setStatus(''); setFrom(''); setTo(''); setPage(0); };
  const st = stats.data ?? {};
  const kpis = [
    { label: 'Borradores', value: st.borradores ?? '—', note: 'por terminar o enviar' },
    { label: 'Esperando respuesta', value: st.enviadas ?? '—', note: `${money(st.enviadas_monto)} · ${st.vencidas ?? 0} vencidas` },
    { label: 'Aprobadas este mes', value: st.aprobadas_mes ?? '—', note: money(st.aprobadas_mes_monto) },
    { label: 'Aprobadas sin servicio', value: st.sin_servicio ?? '—', note: 'pendientes de programar' },
  ];

  return (
    <>
      <PageHeader crumbs={[{ label: 'Inicio', to: '/' }, { label: 'Cotizaciones' }]} title="Cotizaciones"
        actions={
          <>
            <Button icon={<BuildingShop20Regular />} onClick={() => navigate('/cotizaciones/proveedores')}>Proveedores</Button>
            {manage && can('catalogos.admin') && <Button icon={<Settings20Regular />} onClick={() => setSettings(true)}>Datos del documento</Button>}
            {manage && <Button appearance="primary" icon={<Add20Regular />} onClick={() => navigate('/cotizaciones/nueva')}>Nueva cotización</Button>}
          </>
        } />
      <ErrorBar error={error ?? stats.error} />
      <div className={s.kpis}>
        {kpis.map((k) => (
          <Section key={k.label}>
            <Caption1 block style={{ color: tokens.colorNeutralForeground3 }}>{k.label}</Caption1>
            <Text block size={700} weight="semibold">{k.value}</Text>
            <Caption1 style={{ color: tokens.colorNeutralForeground3 }}>{k.note}</Caption1>
          </Section>
        ))}
      </div>
      <Section>
        <div className={s.filters}>
          <Field label="Buscar">
            <Input contentBefore={<Search20Regular />} placeholder="Número, asunto, cliente, RUC, OC…" value={typed} onChange={(_, d) => setTyped(d.value)} style={{ width: 280 }} />
          </Field>
          <Field label="Cliente">
            <Dropdown placeholder="Todos" selectedOptions={[clientId]} value={clientId ? cat.clientName(clientId) : ''} style={{ minWidth: 170 }}
              onOptionSelect={(_, d) => set(setClientId)(d.optionValue ?? '')}>
              <Option value="">Todos</Option>
              {cat.clients.map((c) => <Option key={c.id} value={c.id}>{c.name}</Option>)}
            </Dropdown>
          </Field>
          <Field label="Estado">
            <Dropdown placeholder="Todos" selectedOptions={[status]} value={status} style={{ minWidth: 140 }} onOptionSelect={(_, d) => set(setStatus)(d.optionValue ?? '')}>
              <Option value="">Todos</Option>
              {QUOTE_STATUSES.map((x) => <Option key={x}>{x}</Option>)}
            </Dropdown>
          </Field>
          <Field label="Desde"><DateInput value={from} onChange={set(setFrom)} placeholder="dd/mm/aaaa" style={{ width: 140 }} /></Field>
          <Field label="Hasta"><DateInput value={to} onChange={set(setTo)} placeholder="dd/mm/aaaa" style={{ width: 140 }} /></Field>
          {filtered && <Button appearance="subtle" icon={<Dismiss20Regular />} onClick={clear}>Limpiar</Button>}
        </div>
        <Table size="small">
          <TableHeader>
            <TableRow>
              <TableHeaderCell style={{ width: 140 }}>Número</TableHeaderCell>
              <TableHeaderCell style={{ width: 95 }}>Fecha</TableHeaderCell>
              <TableHeaderCell>Cliente / sede</TableHeaderCell>
              <TableHeaderCell>Asunto</TableHeaderCell>
              <TableHeaderCell style={{ width: 130 }}><span style={{ marginLeft: 'auto' }}>Total</span></TableHeaderCell>
              <TableHeaderCell style={{ width: 80 }}><span style={{ marginLeft: 'auto' }}>Utilidad</span></TableHeaderCell>
              <TableHeaderCell style={{ width: 95 }}>Vence</TableHeaderCell>
              <TableHeaderCell style={{ width: 105 }}>Estado</TableHeaderCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data?.rows.map((r) => (
              <TableRow key={r.id} className={s.row} onClick={() => navigate(`/cotizaciones/${r.id}`)}>
                <TableCell><Link onClick={(e) => { e.stopPropagation(); navigate(`/cotizaciones/${r.id}`); }}>{r.code}</Link>{r.revision > 1 && <Caption1> R{r.revision}</Caption1>}</TableCell>
                <TableCell>{fmtDate(r.issue_date)}</TableCell>
                <TableCell>
                  <div className={s.ellipsis}>{cat.clientName(r.client_id)}</div>
                  {r.site_id && <Caption1 block className={s.ellipsis} style={{ color: tokens.colorNeutralForeground3 }}>{cat.siteLabel(r.site_id)}</Caption1>}
                </TableCell>
                <TableCell><div className={s.ellipsis} title={r.subject}>{r.subject}</div></TableCell>
                <TableCell className={s.num}>{money(r.total, r.currency)}</TableCell>
                <TableCell className={s.num} style={r.profit < 0 ? { color: tokens.colorPaletteRedForeground1 } : undefined}>{marginPct(r.profit, r.subtotal)}</TableCell>
                <TableCell>{fmtDate(r.valid_until)}</TableCell>
                <TableCell><StatusBadge status={shownStatus(r)} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {loading && !data && <Spinner style={{ padding: 24 }} />}
        {data && !data.rows.length && (
          <MessageBar style={{ marginTop: 12 }}><MessageBarBody>{filtered ? 'No se encontraron cotizaciones con esos filtros.' : 'Aún no hay cotizaciones registradas.'}</MessageBarBody></MessageBar>
        )}
        <Pager page={page} size={size} total={data?.total ?? 0} noun="cotizaciones" onPage={setPage} onSize={(n) => { setPage(Math.floor((page * size) / n)); setSize(n); }} />
      </Section>
      {settings && <QuoteSettingsDialog onClose={() => setSettings(false)} />}
    </>
  );
}
