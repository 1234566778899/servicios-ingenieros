import { useState } from 'react';
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input } from '@fluentui/react-components';
import { AsyncButton } from '../../components/common';
import { must, supabase } from '../../lib/supabase';
import type { Supplier } from '../../lib/types';

export function SupplierDialog({ initial, onSaved, onClose }: { initial: Partial<Supplier>; onSaved: (s: Supplier) => void; onClose: () => void }) {
  const [v, setV] = useState(initial);
  const field = (k: 'name' | 'ruc' | 'contact_name' | 'phone' | 'email', label: string, wide = false) => (
    <Field label={label} required={k === 'name'} style={wide ? { gridColumn: '1 / -1' } : undefined}>
      <Input value={v[k] ?? ''} maxLength={k === 'ruc' ? 11 : undefined} onChange={(_, d) => setV((x) => ({ ...x, [k]: k === 'ruc' ? d.value.replace(/\D/g, '') : d.value }))} />
    </Field>
  );
  const save = async () => {
    const t = (x?: string | null) => x?.trim() || null;
    const row = { name: v.name!.trim(), ruc: t(v.ruc), contact_name: t(v.contact_name), phone: t(v.phone), email: t(v.email) };
    const res = v.id ? supabase.from('suppliers').update(row).eq('id', v.id) : supabase.from('suppliers').insert(row);
    onSaved(must(await res.select('*').single()) as Supplier);
  };
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface style={{ maxWidth: 480 }}>
        <DialogBody>
          <DialogTitle>{v.id ? 'Editar proveedor' : 'Nuevo proveedor'}</DialogTitle>
          <DialogContent>
            <div className="r-stack-sm" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              {field('name', 'Nombre o razón social', true)}{field('ruc', 'RUC')}{field('phone', 'Teléfono')}{field('contact_name', 'Contacto')}{field('email', 'Correo')}
            </div>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>Cancelar</Button>
            <AsyncButton appearance="primary" disabled={!v.name?.trim()} onClick={save}>Guardar</AsyncButton>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
