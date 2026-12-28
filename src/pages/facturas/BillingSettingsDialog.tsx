import { useState } from 'react';
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, MessageBar, MessageBarBody } from '@fluentui/react-components';
import { AsyncButton, ErrorBar, Loading } from '../../components/common';
import { must, supabase } from '../../lib/supabase';
import { useAsync } from '../../lib/useAsync';
import { useNotify } from '../../lib/toast';
import { loadBillingSettings } from '../../lib/invoices';
import type { BillingSettings } from '../../lib/types';

export function BillingSettingsDialog({ onClose }: { onClose: () => void }) {
  const notify = useNotify();
  const { data, error } = useAsync(loadBillingSettings, []);
  const [edit, setEdit] = useState<Partial<BillingSettings>>({});
  const v = { ...data, ...edit } as BillingSettings;
  const series = (k: 'invoice_series' | 'receipt_series' | 'credit_series', label: string) => (
    <Field label={label}><Input maxLength={4} value={v[k]} onChange={(_, d) => setEdit((e) => ({ ...e, [k]: d.value.toUpperCase().replace(/[^A-Z0-9]/g, '') }))} /></Field>
  );
  const save = async () => {
    const saved = must(await supabase.from('billing_settings').update(edit).eq('id', true).select('id')) as unknown[];
    if (!saved.length) throw new Error('No tienes permiso para cambiar estos datos.');
    notify('Datos guardados');
    onClose();
  };
  const ok = [v.invoice_series, v.receipt_series, v.credit_series].every((x) => x?.length === 4) && v.credit_days >= 0 && v.credit_days <= 365;
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface style={{ maxWidth: 520 }}><DialogBody>
        <DialogTitle>Configuración de facturas</DialogTitle>
        <DialogContent>
          <ErrorBar error={error} />
          {!data ? !error && <Loading /> : (
            <>
              <MessageBar style={{ marginBottom: 12 }}><MessageBarBody>
                {data.provider === 'manual'
                  ? 'Registro manual: el comprobante se emite en SUNAT u otro sistema y aquí se anota su número.'
                  : 'Emisión electrónica activa: los comprobantes se envían a SUNAT desde la app.'}
              </MessageBarBody></MessageBar>
              <div className="r-stack-sm" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                {series('invoice_series', 'Serie de facturas')}{series('receipt_series', 'Serie de boletas')}{series('credit_series', 'Serie de notas de crédito')}
                <Field label="Días de crédito por defecto"><Input type="number" min={0} max={365} value={String(v.credit_days)} onChange={(_, d) => setEdit((e) => ({ ...e, credit_days: Math.round(Number(d.value)) }))} /></Field>
              </div>
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Cancelar</Button>
          <AsyncButton appearance="primary" disabled={!data || !Object.keys(edit).length || !ok} onClick={save}>Guardar</AsyncButton>
        </DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>
  );
}
