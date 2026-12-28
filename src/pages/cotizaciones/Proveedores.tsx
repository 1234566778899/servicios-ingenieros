import { useState } from 'react';
import { Button, Caption1, Input, Link, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Text } from '@fluentui/react-components';
import { Add20Regular, Search20Regular } from '@fluentui/react-icons';
import { ErrorBar, Loading, PageHeader, Section, StatusBadge } from '../../components/common';
import { useAuth } from '../../lib/auth';
import { must, supabase } from '../../lib/supabase';
import { useAsync } from '../../lib/useAsync';
import { useNotify } from '../../lib/toast';
import { fold } from '../../lib/format';
import { loadSuppliers } from '../../lib/quotes';
import type { Supplier } from '../../lib/types';
import { SupplierDialog } from './SupplierDialog';

export function Proveedores() {
  const { can } = useAuth();
  const notify = useNotify();
  const { data, error, reload } = useAsync(loadSuppliers, []);
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<Partial<Supplier> | null>(null);
  const manage = can('cotizaciones.gestionar');
  const rows = (data ?? []).filter((x) => fold(`${x.name} ${x.ruc ?? ''} ${x.contact_name ?? ''}`).includes(fold(q.trim())));
  const toggle = async (x: Supplier) => {
    try {
      must(await supabase.from('suppliers').update({ active: !x.active }).eq('id', x.id));
      void reload();
    } catch (e: any) { notify('No se pudo guardar', 'error', e.message); }
  };
  return (
    <>
      <PageHeader crumbs={[{ label: 'Inicio', to: '/' }, { label: 'Cotizaciones', to: '/cotizaciones' }, { label: 'Proveedores' }]} title="Proveedores"
        actions={manage && <Button appearance="primary" icon={<Add20Regular />} onClick={() => setEdit({})}>Nuevo proveedor</Button>} />
      <ErrorBar error={error} />
      <Section>
        <Input contentBefore={<Search20Regular />} placeholder="Nombre, RUC o contacto…" value={q} onChange={(_, d) => setQ(d.value)} style={{ width: 300, maxWidth: '100%', marginBottom: 12 }} />
        <Table size="small">
          <TableHeader><TableRow>
            <TableHeaderCell>Proveedor</TableHeaderCell><TableHeaderCell style={{ width: 130 }}>RUC</TableHeaderCell><TableHeaderCell>Contacto</TableHeaderCell>
            <TableHeaderCell>Teléfono / correo</TableHeaderCell><TableHeaderCell style={{ width: 90 }}>Estado</TableHeaderCell>{manage && <TableHeaderCell style={{ width: 150 }} />}
          </TableRow></TableHeader>
          <TableBody>
            {rows.map((x) => (
              <TableRow key={x.id}>
                <TableCell><Text weight="semibold">{x.name}</Text></TableCell><TableCell>{x.ruc ?? '—'}</TableCell><TableCell>{x.contact_name ?? '—'}</TableCell>
                <TableCell>{[x.phone, x.email].filter(Boolean).join(' · ') || '—'}</TableCell><TableCell><StatusBadge status={x.active ? 'Activo' : 'Inactivo'} /></TableCell>
                {manage && <TableCell><Link onClick={() => setEdit(x)}>Editar</Link>&nbsp;·&nbsp;<Link onClick={() => toggle(x)}>{x.active ? 'Desactivar' : 'Activar'}</Link></TableCell>}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {!data && !error && <Loading />}
        {data && !rows.length && <Caption1 block style={{ padding: 12 }}>No hay proveedores que mostrar.</Caption1>}
      </Section>
      {edit && <SupplierDialog initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); notify('Proveedor guardado'); void reload(); }} />}
    </>
  );
}
