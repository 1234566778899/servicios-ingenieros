import type { ReactElement } from 'react';
import { Caption1, CompoundButton, Link, Spinner, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, makeStyles } from '@fluentui/react-components';
import { DataBarVertical24Regular, DocumentAdd24Regular, History24Regular, ReceiptAdd24Regular, Wrench24Regular, WrenchScrewdriver24Regular } from '@fluentui/react-icons';
import { PageHeader, Section, StatusBadge, ErrorBar } from '../components/common';
import { useAuth } from '../lib/auth';
import { useCatalogs } from '../lib/catalogs';
import { useRouter } from '../lib/router';
import { supabase, must } from '../lib/supabase';
import { useAsync } from '../lib/useAsync';
import { fmtDate, shortType } from '../lib/format';
import type { Service } from '../lib/types';

const useStyles = makeStyles({
  quick: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '16px', marginBottom: '16px', '& .fui-Button': { maxWidth: 'none', justifyContent: 'flex-start' } },
  narrowHide: { '@media (max-width: 600px)': { display: 'none' } },
  narrowOnly: { display: 'none', '@media (max-width: 600px)': { display: 'block', marginTop: '4px' } },
  // En celular la tabla cabe en la tarjeta: sin Tipo ni Fecha, el estado bajo el código, y cliente y sede bajan de línea
  // (index.css deja las tablas en una línea con desplazamiento horizontal)
  fitTable: { '@media (max-width: 600px)': { width: '100% !important', '& .fui-TableCell:nth-child(2)': { whiteSpace: 'normal' } } },
});

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
}

type Row = Pick<Service, 'id' | 'code' | 'client_id' | 'site_id' | 'service_type' | 'execution_date' | 'status'>;

/** Accesos rápidos y servicios por terminar. Las estadísticas están en Reportes: aquí solo se hace una consulta. */
export function Inicio() {
  const s = useStyles();
  const { profile, can } = useAuth();
  const { navigate } = useRouter();
  const cat = useCatalogs();
  // Administradores y coordinadores (editan servicios de otros) ven los pendientes de todos; los técnicos, solo los suyos
  const team = can('servicios.editar_otros');

  const { data, error, loading } = useAsync(async () => {
    const services = supabase.from('services').select('id, code, client_id, site_id, service_type, execution_date, status');
    return must(await (team
      ? services.neq('status', 'Informe generado')
      : services.or(`lead_tech_id.eq.${profile!.id},created_by.eq.${profile!.id}`))
      .order('execution_date', { ascending: false })
      .limit(8)) as Row[];
  }, [profile?.id, team]);

  const quick: { show: boolean; label: string; note: string; icon: ReactElement; to: string }[] = [
    { show: can('servicios.crear'), label: 'Nuevo servicio', note: 'Registrar el trabajo y su informe', icon: <WrenchScrewdriver24Regular />, to: '/servicios/nuevo' },
    { show: can('cotizaciones.gestionar'), label: 'Nueva cotización', note: 'Preparar una propuesta', icon: <DocumentAdd24Regular />, to: '/cotizaciones/nueva' },
    { show: can('facturas.gestionar'), label: 'Nueva factura', note: 'Facturar cotizaciones aprobadas', icon: <ReceiptAdd24Regular />, to: '/facturas/nueva' },
    { show: can('reportes.consultar'), label: 'Reportes', note: 'Ventas, cobranza y servicios', icon: <DataBarVertical24Regular />, to: '/reportes' },
    { show: !team, label: 'Mis servicios', note: 'Continuar o revisar un servicio', icon: <Wrench24Regular />, to: '/servicios' },
    { show: !team, label: 'Historial de informes', note: 'Buscar y descargar informes', icon: <History24Regular />, to: '/historial' },
  ];

  return (
    <>
      <PageHeader crumbs={[{ label: 'Inicio' }]} title={`${greeting()}, ${profile?.full_name.split(' ')[0]}`} />
      <ErrorBar error={error} />
      <nav className={s.quick} aria-label="Accesos rápidos">
        {quick.filter((x) => x.show).map((x) => (
          <CompoundButton key={x.to} icon={x.icon} secondaryContent={x.note} onClick={() => navigate(x.to)}>{x.label}</CompoundButton>
        ))}
      </nav>
      <Section
        title={team ? 'Servicios pendientes' : 'Mis servicios recientes'}
        subtitle={team ? 'de todo el equipo, sin informe' : undefined}
        actions={<Link onClick={() => navigate('/servicios')}>Ver todos</Link>}
      >
        <Table size="small" className={s.fitTable}>
          <TableHeader>
            <TableRow>
              <TableHeaderCell>Código</TableHeaderCell>
              <TableHeaderCell>Cliente · Sede</TableHeaderCell>
              <TableHeaderCell className={s.narrowHide}>Tipo</TableHeaderCell>
              <TableHeaderCell className={s.narrowHide}>Fecha</TableHeaderCell>
              <TableHeaderCell className={s.narrowHide}>Estado</TableHeaderCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data?.map((r) => (
              <TableRow key={r.id} onClick={() => navigate(`/servicios/${r.id}`)} style={{ cursor: 'pointer' }}>
                <TableCell>
                  <Link>{r.code}</Link>
                  <span className={s.narrowOnly}><StatusBadge status={r.status} /></span>
                </TableCell>
                <TableCell>{cat.clientName(r.client_id)} · {cat.siteName(r.site_id)}</TableCell>
                <TableCell className={s.narrowHide}>{shortType(r.service_type)}</TableCell>
                <TableCell className={s.narrowHide}>{fmtDate(r.execution_date)}</TableCell>
                <TableCell className={s.narrowHide}><StatusBadge status={r.status} /></TableCell>
              </TableRow>
            ))}
            {data && data.length === 0 && (
              <TableRow><TableCell colSpan={5}><Caption1>
                {team ? 'No hay servicios pendientes: todos tienen su informe.' : 'Aún no tienes servicios registrados.'}
              </Caption1></TableCell></TableRow>
            )}
          </TableBody>
        </Table>
        {loading && !data && <Spinner size="small" style={{ padding: 24 }} />}
      </Section>
    </>
  );
}
