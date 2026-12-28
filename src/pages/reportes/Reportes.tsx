import { Suspense, lazy, useState, type ReactNode } from 'react';
import {
  Button, Caption1, Dropdown, Field, Link, MessageBar, MessageBarBody, Option, ProgressBar, Tab, TabList, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Text,
  makeStyles, tokens,
} from '@fluentui/react-components';
import { ArrowDownload20Regular } from '@fluentui/react-icons';
import { AsyncButton, ErrorBar, Loading, PageHeader, Section } from '../../components/common';
import { DateInput } from '../../components/DateInput';
import { useAuth } from '../../lib/auth';
import { useCatalogs } from '../../lib/catalogs';
import { useRouter } from '../../lib/router';
import { must, supabase } from '../../lib/supabase';
import { useAsync } from '../../lib/useAsync';
import { fmtDate, isoDate, monthLabel, today } from '../../lib/format';
import { marginPct, money } from '../../lib/quotes';
import type { Column, Sheet } from '../../lib/excel';

const MonthChart = lazy(() => import('./MonthChart'));

const useStyles = makeStyles({
  filters: { display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' },
  col: { display: 'flex', flexDirection: 'column', gap: '16px' },
  kpis: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '16px' },
  two: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '16px', alignItems: 'start', '@media (max-width: 1100px)': { gridTemplateColumns: 'minmax(0, 1fr)' } },
  num: { textAlign: 'right', justifyContent: 'flex-end', fontVariantNumeric: 'tabular-nums' },
  scroll: { overflowX: 'auto' },
  cell: { overflowWrap: 'anywhere', paddingTop: '6px', paddingBottom: '6px' },
});

type Rep = 'sales' | 'billing' | 'services';
const TABS: { id: Rep; label: string; perm?: string }[] = [{ id: 'sales', label: 'Ventas y utilidad' }, { id: 'billing', label: 'Facturación y cobranza' }, { id: 'services', label: 'Servicios' }];

const addMonths = (n: number) => { const d = new Date(); return isoDate(new Date(d.getFullYear(), d.getMonth() + n, 1)); };
const endOf = (n: number) => { const d = new Date(); return isoDate(new Date(d.getFullYear(), d.getMonth() + n + 1, 0)); };
const PERIODS: Record<string, () => [string, string]> = {
  'Este mes': () => [addMonths(0), today()],
  'Mes pasado': () => [addMonths(-1), endOf(-1)],
  'Últimos 6 meses': () => [addMonths(-5), today()],
  'Este año': () => [`${today().slice(0, 4)}-01-01`, today()],
  'Año pasado': () => { const y = Number(today().slice(0, 4)) - 1; return [`${y}-01-01`, `${y}-12-31`]; },
};
const CUSTOM = 'Personalizado';

interface Col extends Column { right?: boolean; to?: (r: any) => string | undefined }
const soles = (key: string, label: string): Col => ({ key, label, money: true });
const int = (key: string, label: string): Col => ({ key, label, width: 12 });

export function Reportes() {
  const s = useStyles();
  const cat = useCatalogs();
  const [tab, setTab] = useState<Rep>('sales');
  const [period, setPeriod] = useState('Últimos 6 meses');
  const [range, setRange] = useState<[string, string]>(PERIODS['Últimos 6 meses']);
  const [client, setClient] = useState('');
  const [from, to] = range;
  const valid = !!from && !!to && from <= to;
  const { data, error, loading } = useAsync(async () => (valid
    ? { tab, r: must(await supabase.rpc(`report_${tab}`, { p_from: from, p_to: to, p_client: client || null })) as any } : undefined), [tab, from, to, client, valid]);
  const custom = (r: [string, string]) => { setPeriod(CUSTOM); setRange(r); };
  // Al cambiar de pestaña no se muestra el informe anterior con el formato del nuevo
  const r = data?.tab === tab ? data.r : null;
  const sheets = r ? SHEETS[tab](r) : [];
  const excel = async () => {
    const { downloadExcel } = await import('../../lib/excel');
    const label = TABS.find((t) => t.id === tab)!.label;
    const info: Sheet = {
      name: 'Resumen', columns: [{ key: 'a', label, width: 34 }, { key: 'b', label: '', width: 24, money: true }],
      rows: [{ a: 'Desde', b: fmtDate(from) }, { a: 'Hasta', b: fmtDate(to) }, { a: 'Cliente', b: client ? cat.clientName(client) : 'Todos' }, ...KPIS[tab](r).map((k) => ({ a: k.label, b: k.raw }))],
    };
    await downloadExcel(`${label} ${from} a ${to}.xlsx`, [info, ...sheets.filter((x) => x.rows.length)]);
  };

  return (
    <>
      <PageHeader crumbs={[{ label: 'Inicio', to: '/' }, { label: 'Reportes' }]} title="Reportes" actions={<AsyncButton icon={<ArrowDownload20Regular />} disabled={!r || loading} onClick={excel}>Descargar Excel</AsyncButton>} />
      <div className={s.col}>
        <Section>
          <div className={s.filters}>
            <Field label="Periodo">
              <Dropdown selectedOptions={[period]} value={period} style={{ minWidth: 170 }} onOptionSelect={(_, d) => { setPeriod(d.optionValue!); const f = PERIODS[d.optionValue!]; if (f) setRange(f()); }}>
                {[...Object.keys(PERIODS), CUSTOM].map((x) => <Option key={x}>{x}</Option>)}
              </Dropdown>
            </Field>
            <Field label="Desde"><DateInput value={from} onChange={(v) => custom([v, to])} style={{ width: 140 }} /></Field>
            <Field label="Hasta" validationMessage={from && to && from > to ? 'Es anterior a «Desde».' : undefined}><DateInput value={to} onChange={(v) => custom([from, v])} style={{ width: 140 }} /></Field>
            <Field label="Cliente">
              <Dropdown selectedOptions={[client]} value={client ? cat.clientName(client) : 'Todos'} style={{ minWidth: 190 }} onOptionSelect={(_, d) => setClient(d.optionValue ?? '')}>
                <Option value="">Todos</Option>
                {cat.allClients.map((c) => <Option key={c.id} value={c.id}>{c.name}</Option>)}
              </Dropdown>
            </Field>
          </div>
        </Section>
        <TabList selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as Rep)}>{TABS.map((t) => <Tab key={t.id} value={t.id}>{t.label}</Tab>)}</TabList>
        <ErrorBar error={error} />
        {!r && !error && (valid ? <Loading /> : <Caption1>Elige las fechas del periodo.</Caption1>)}
        {r && (
          <div className={s.col} style={{ opacity: loading ? 0.6 : 1 }}>
            <div className={s.kpis}>
              {KPIS[tab](r).map((k) => (
                <Section key={k.label}>
                  <Caption1 block style={{ color: tokens.colorNeutralForeground3 }}>{k.label}</Caption1>
                  <Text block size={600} weight="semibold">{k.value}</Text>
                  <Caption1 style={{ color: tokens.colorNeutralForeground3 }}>{k.note}</Caption1>
                </Section>
              ))}
            </div>
            {tab === 'sales' && <Sales r={r} sheets={sheets} />}
            {tab === 'billing' && <Billing r={r} sheets={sheets} />}
            {tab === 'services' && <Services r={r} sheets={sheets} />}
          </div>
        )}
      </div>
    </>
  );
}

interface Kpi { label: string; value: string; raw: number | string; note: string }
const cash = (label: string, n: number, note: string): Kpi => ({ label, value: money(n), raw: n, note });
const count = (label: string, n: number, note: string): Kpi => ({ label, value: String(n), raw: n, note });
const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(1)} %` : '—');
const state = (r: any, e: string) => r.estados.find((x: any) => x.estado === e) ?? { n: 0, monto: 0 };

const KPIS: Record<Rep, (r: any) => Kpi[]> = {
  sales: (r) => {
    const won = state(r, 'Aprobada').n, lost = state(r, 'Rechazada').n;
    return [
      cash('Ventas aprobadas', r.venta, `${won} cotizaciones, sin IGV`), cash('Costo y comisión', r.costo + r.comision, `comisión ${money(r.comision)}`),
      cash('Utilidad', r.utilidad, `${marginPct(r.utilidad, r.venta)} de margen`),
      { label: 'Aprobación', value: pct(won, won + lost), raw: pct(won, won + lost), note: `${won} aprobadas y ${lost} rechazadas` },
    ];
  },
  billing: (r) => [
    cash('Facturado', r.facturado, `${r.comprobantes} comprobantes, con IGV`), cash('Cobrado', r.cobrado, 'cobros del periodo'),
    cash('Por cobrar hoy', r.por_cobrar, `${money(r.vencido)} vencido`), cash('Por facturar hoy', r.por_facturar, 'cotizaciones aprobadas, sin IGV'),
  ],
  services: (r) => [
    count('Servicios', r.total, `en ${r.sedes} sedes`), count('Con informe', r.con_informe, `${pct(r.con_informe, r.total)} del total`),
    count('Sin informe', r.total - r.con_informe, 'pendientes de generar'), count('Facturados', r.facturados, 'enlazados a un comprobante emitido'),
  ],
};

const SHEETS: Record<Rep, (r: any) => (Sheet & { columns: Col[] })[]> = {
  sales: (r) => [
    { name: 'Por mes', rows: r.meses, columns: [MONTH, int('n', 'Cotiz.'), soles('venta', 'Venta'), soles('utilidad', 'Utilidad'), MARGIN] },
    { name: 'Por cliente', rows: r.clientes, columns: [{ key: 'cliente', label: 'Cliente', width: 32 }, int('n', 'Cotiz.'), soles('venta', 'Venta'), soles('costo', 'Costo'), soles('comision', 'Comisión'), soles('utilidad', 'Utilidad'), MARGIN] },
    { name: 'Por especialidad', rows: r.especialidades, columns: [{ key: 'especialidad', label: 'Especialidad', width: 28 }, int('n', 'Cotiz.'), soles('venta', 'Venta'), soles('utilidad', 'Utilidad')] },
    { name: 'Por estado', rows: r.estados, columns: [{ key: 'estado', label: 'Estado', width: 18 }, int('n', 'Cotiz.'), soles('monto', 'Monto')] },
  ],
  billing: (r) => [
    { name: 'Por mes', rows: r.meses, columns: [MONTH, soles('facturado', 'Facturado'), soles('cobrado', 'Cobrado')] },
    { name: 'Antigüedad', rows: r.antiguedad, columns: [{ key: 'tramo', label: 'Vencimiento', width: 18 }, int('n', 'Comprob.'), soles('monto', 'Saldo')] },
    { name: 'Deuda por cliente', rows: r.deudores, columns: [{ key: 'cliente', label: 'Cliente', width: 32 }, int('n', 'Comprob.'), soles('saldo', 'Saldo'), soles('vencido', 'Vencido'), int('dias', 'Atraso')] },
    { name: 'Comprobantes por cobrar', rows: r.pendientes, columns: [{ key: 'comprobante', label: 'Comprobante', width: 16, to: (x) => `/facturas/${x.id}` }, { key: 'cliente', label: 'Cliente', width: 32 }, { key: 'emision', label: 'Emisión', date: true }, { key: 'vence', label: 'Vence', date: true }, int('dias', 'Atraso'), { key: 'moneda', label: 'Moneda', width: 10 }, soles('total', 'Total'), soles('saldo', 'Saldo')] },
    { name: 'Por facturar', rows: r.por_facturar_lista, columns: [{ key: 'codigo', label: 'Cotización', width: 18, to: (x) => `/cotizaciones/${x.id}` }, { key: 'cliente', label: 'Cliente', width: 32 }, { key: 'asunto', label: 'Asunto', width: 40 }, { key: 'moneda', label: 'Moneda', width: 10 }, soles('subtotal', 'Cotizado'), soles('facturado', 'Facturado'), soles('pendiente', 'Pendiente')] },
  ],
  services: (r) => {
    const cols = (label: string): Col[] => [{ key: 'nombre', label, width: 32 }, int('n', 'Servicios'), int('con_informe', 'Con informe')];
    return [
      { name: 'Por mes', rows: r.meses, columns: [MONTH, int('con_informe', 'Con informe'), int('sin_informe', 'Sin informe')] },
      { name: 'Por cliente', rows: r.clientes, columns: [...cols('Cliente'), int('facturados', 'Facturados')] },
      { name: 'Por técnico', rows: r.tecnicos, columns: cols('Técnico responsable') },
      { name: 'Por especialidad', rows: r.especialidades, columns: cols('Especialidad') },
      { name: 'Por tipo de servicio', rows: r.tipos, columns: cols('Tipo de servicio') },
    ];
  },
};
const MARGIN: Col = { key: 'margen', label: 'Margen', right: true, calc: (r) => marginPct(r.utilidad, r.venta) };

const MONTH: Col = { key: 'mes', label: 'Mes', calc: (r) => monthLabel(r.mes) };

type Sheets = (Sheet & { columns: Col[] })[];
const sheet = (l: Sheets, name: string) => l.find((x) => x.name === name)!;

function Sales({ r, sheets }: { r: any; sheets: Sheets }) {
  const s = useStyles();
  return (
    <>
      {r.sin_tc > 0 && <MessageBar intent="warning"><MessageBarBody>{r.sin_tc} cotizaciones en dólares no tienen tipo de cambio y no se suman.</MessageBarBody></MessageBar>}
      <ByMonth title="Ventas y utilidad por mes" subtitle="Cotizaciones aprobadas según su fecha de emisión, sin IGV" sheet={sheet(sheets, 'Por mes')} series={[{ key: 'venta', label: 'Venta' }, { key: 'utilidad', label: 'Utilidad' }]} format={money} />
      <DataTable sheet={sheet(sheets, 'Por cliente')} bar="venta" />
      <div className={s.two}><DataTable sheet={sheet(sheets, 'Por especialidad')} bar="venta" /><DataTable sheet={sheet(sheets, 'Por estado')} title="Todas las cotizaciones por estado" bar="monto" /></div>
    </>
  );
}

function Billing({ sheets }: { r: any; sheets: Sheets }) {
  const s = useStyles();
  return (
    <>
      <ByMonth title="Facturado y cobrado por mes" subtitle="Con IGV, menos notas de crédito" sheet={sheet(sheets, 'Por mes')} series={[{ key: 'facturado', label: 'Facturado' }, { key: 'cobrado', label: 'Cobrado' }]} format={money} />
      <div className={s.two}><DataTable sheet={sheet(sheets, 'Antigüedad')} title="Antigüedad de la deuda, a hoy" bar="monto" /><DataTable sheet={sheet(sheets, 'Deuda por cliente')} bar="saldo" /></div>
      <DataTable sheet={sheet(sheets, 'Comprobantes por cobrar')} />
      <DataTable sheet={sheet(sheets, 'Por facturar')} title="Cotizaciones aprobadas por facturar, sin IGV" />
    </>
  );
}

function Services({ sheets }: { r: any; sheets: Sheets }) {
  const s = useStyles();
  return (
    <>
      <ByMonth title="Servicios por mes" sheet={sheet(sheets, 'Por mes')} series={[{ key: 'con_informe', label: 'Con informe' }, { key: 'sin_informe', label: 'Sin informe' }]} format={String} />
      <div className={s.two}>
        <DataTable sheet={sheet(sheets, 'Por cliente')} bar="n" /><DataTable sheet={sheet(sheets, 'Por técnico')} bar="n" />
        <DataTable sheet={sheet(sheets, 'Por especialidad')} bar="n" /><DataTable sheet={sheet(sheets, 'Por tipo de servicio')} bar="n" />
      </div>
    </>
  );
}

function ByMonth({ title, subtitle, sheet: sh, series, format }: { title: string; subtitle?: string; sheet: Sheets[number]; series: { key: string; label: string }[]; format: (n: number) => string }) {
  const [table, setTable] = useState(false);
  return (
    <Section title={title} subtitle={subtitle} actions={<Button size="small" onClick={() => setTable(!table)}>{table ? 'Ver gráfico' : 'Ver tabla'}</Button>}>
      {table ? <Rows sheet={sh} /> : <Suspense fallback={<Loading />}><MonthChart rows={sh.rows as any} series={series} format={format} /></Suspense>}
    </Section>
  );
}

function DataTable({ sheet: sh, title, bar }: { sheet: Sheets[number]; title?: string; bar?: string }) {
  return <Section title={title ?? sh.name}>{sh.rows.length ? <Rows sheet={sh} bar={bar} /> : <Caption1>Sin datos.</Caption1>}</Section>;
}

/** Tabla con una barra bajo el nombre, proporcional al mayor valor de `bar` */
function Rows({ sheet: sh, bar }: { sheet: Sheets[number]; bar?: string }) {
  const s = useStyles();
  const { can } = useAuth();
  const { navigate } = useRouter();
  const [all, setAll] = useState(false);
  const max = bar ? Math.max(...sh.rows.map((r) => Number(r[bar])), 0) : 0;
  const isNum = (c: Col) => c.money || c.right || typeof sh.rows[0]?.[c.key] === 'number';
  const show = (c: Col, r: any): ReactNode => {
    if (c.calc) return c.calc(r);
    const v = r[c.key];
    const text = c.money ? money(v, r.moneda) : c.date ? fmtDate(v) : String(v ?? '—');
    const to = c.to?.(r);
    return to && can(to.startsWith('/facturas') ? 'facturas.consultar' : 'cotizaciones.consultar') ? <Link onClick={() => navigate(to)}>{text}</Link> : text;
  };
  return (
    <div className={s.scroll}>
      <Table size="small" style={{ minWidth: sh.columns.reduce((a, c) => a + (c.width && c.width > 20 ? 150 : c.money ? 112 : 78), 0) }}>
        <TableHeader><TableRow>{sh.columns.map((c) => <TableHeaderCell key={c.key} style={c.width && c.width > 20 ? undefined : { width: c.money ? 112 : c.width && c.width > 14 ? 135 : c.key === 'n' || c.key === 'dias' ? 78 : 90 }}><span style={isNum(c) ? { marginLeft: 'auto' } : undefined}>{c.label}</span></TableHeaderCell>)}</TableRow></TableHeader>
        <TableBody>
          {(all ? sh.rows : sh.rows.slice(0, 12)).map((r, i) => (
            <TableRow key={i}>
              {sh.columns.map((c, j) => (
                <TableCell key={c.key} className={isNum(c) ? s.num : s.cell}>
                  {show(c, r)}{j === 0 && bar && <ProgressBar aria-hidden thickness="large" value={max > 0 ? Math.max(0, Number(r[bar])) / max : 0} style={{ marginTop: 4 }} />}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {sh.rows.length > 12 && <Button size="small" appearance="subtle" style={{ marginTop: 8 }} onClick={() => setAll(!all)}>{all ? 'Ver menos' : `Ver los ${sh.rows.length}`}</Button>}
    </div>
  );
}
