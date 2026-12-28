import { useState } from 'react';
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Textarea } from '@fluentui/react-components';
import { AsyncButton, ErrorBar, Loading } from '../../components/common';
import { must, supabase } from '../../lib/supabase';
import { useAsync } from '../../lib/useAsync';
import { useNotify } from '../../lib/toast';
import { loadSettings } from '../../lib/quotes';
import type { QuoteSettings } from '../../lib/types';

/** Datos de la empresa que salen en el documento y condiciones que se proponen en cada cotización nueva */
export function QuoteSettingsDialog({ onClose }: { onClose: () => void }) {
  const notify = useNotify();
  const { data, error } = useAsync(loadSettings, []);
  const [edit, setEdit] = useState<Partial<QuoteSettings>>({});
  const v = { ...data, ...edit } as QuoteSettings;
  const text = (k: Exclude<keyof QuoteSettings, 'valid_days'>, label: string, area = false, hint?: string) => (
    <Field label={label} hint={hint} style={area ? { gridColumn: '1 / -1' } : undefined}>
      {area
        ? <Textarea rows={2} resize="vertical" value={v[k] ?? ''} onChange={(_, d) => setEdit((e) => ({ ...e, [k]: d.value }))} />
        : <Input value={v[k] ?? ''} onChange={(_, d) => setEdit((e) => ({ ...e, [k]: d.value }))} />}
    </Field>
  );
  const save = async () => {
    const row = Object.fromEntries(Object.entries(edit).map(([k, x]) => [k, typeof x === 'string' ? x.trim() || null : x]));
    const saved = must(await supabase.from('quote_settings').update(row).eq('id', true).select('id')) as unknown[];
    if (!saved.length) throw new Error('No tienes permiso para cambiar estos datos.');
    notify('Datos guardados');
    onClose();
  };
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface style={{ maxWidth: 680 }}>
        <DialogBody>
          <DialogTitle>Datos del documento</DialogTitle>
          <DialogContent>
            <ErrorBar error={error} />
            {!data ? !error && <Loading /> : (
              <div className="r-stack-sm" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                {text('company_name', 'Empresa')}{text('company_ruc', 'RUC')}
                {text('company_phone', 'Teléfono')}{text('company_email', 'Correo')}
                {text('company_address', 'Dirección', true)}
                {text('bank_accounts', 'Cuentas bancarias', true, 'Lo que quede vacío no aparece en la cotización.')}
                {text('payment_terms', 'Forma de pago por defecto')}{text('delivery_time', 'Plazo de ejecución por defecto')}
                {text('warranty', 'Garantía por defecto')}
                <Field label="Días de validez">
                  <Input type="number" min={1} max={365} value={String(v.valid_days)} onChange={(_, d) => setEdit((e) => ({ ...e, valid_days: Number(d.value) }))} />
                </Field>
                {text('notes', 'Observaciones por defecto', true)}
              </div>
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>Cancelar</Button>
            <AsyncButton appearance="primary" disabled={!Object.keys(edit).length || !v.company_name?.trim() || !(v.valid_days >= 1 && v.valid_days <= 365)} onClick={save}>Guardar</AsyncButton>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
