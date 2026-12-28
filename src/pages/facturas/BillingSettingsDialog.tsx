import { useState } from 'react';
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, MessageBar, MessageBarBody } from '@fluentui/react-components';
import { AsyncButton, ErrorBar, Loading } from '../../components/common';
import { must, supabase } from '../../lib/supabase';
import { useAsync } from '../../lib/useAsync';
import { useNotify } from '../../lib/toast';
import { loadBillingSettings, loadInvoiceNumbers } from '../../lib/invoices';
import type { BillingSettings, InvoiceType } from '../../lib/types';

export function BillingSettingsDialog({ onClose }: { onClose: () => void }) {
  const notify = useNotify();
  const { data, error } = useAsync(async () => { const [s, numbers] = await Promise.all([loadBillingSettings(), loadInvoiceNumbers()]); return { ...s, numbers }; }, []);
  const [last, setLast] = useState<Partial<Record<InvoiceType, string>>>({});
  const [edit, setEdit] = useState<Partial<BillingSettings>>({});
  const v = { ...data, ...edit } as BillingSettings;
  const series = (k: 'invoice_series' | 'receipt_series' | 'credit_series', type: InvoiceType, label: string) => {
    // Al cambiar de serie, el último número guardado es de la anterior
    const n = last[type] ?? (v[k] === data!.numbers[type].series ? String(data!.numbers[type].last) : '0');
    return (
      <>
        <Field label={`Serie de ${label}`}><Input maxLength={4} value={v[k]} onChange={(_, d) => setEdit((e) => ({ ...e, [k]: d.value.toUpperCase().replace(/[^A-Z0-9]/g, '') }))} /></Field>
        <Field label="Último número emitido" hint={`Siguiente: ${v[k]}-${Number(n) + 1}`}><Input inputMode="numeric" maxLength={8} value={n} onChange={(_, d) => setLast((l) => ({ ...l, [type]: d.value.replace(/\D/g, '') }))} /></Field>
      </>
    );
  };
  const save = async () => {
    if (Object.keys(edit).length) {
      const saved = must(await supabase.from('billing_settings').update(edit).eq('id', true).select('id')) as unknown[];
      if (!saved.length) throw new Error('No tienes permiso para cambiar estos datos.');
    }
    // Después de la serie: el número se guarda para la serie vigente
    for (const [type, n] of Object.entries(last)) must(await supabase.rpc('set_last_invoice_number', { p_type: type, p_last: Number(n) }));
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
                  ? 'La app asigna el número, pero aún no envía a SUNAT: el comprobante se emite allí o en tu sistema actual, con el mismo número.'
                  : 'Emisión electrónica activa: los comprobantes se envían a SUNAT desde la app.'}
              </MessageBarBody></MessageBar>
              <div className="r-stack-sm" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', alignItems: 'start', gap: 12 }}>
                {series('invoice_series', 'Factura', 'facturas')}{series('receipt_series', 'Boleta', 'boletas')}{series('credit_series', 'Nota de crédito', 'notas de crédito')}
                <Field label="Días de crédito por defecto"><Input type="number" min={0} max={365} value={String(v.credit_days)} onChange={(_, d) => setEdit((e) => ({ ...e, credit_days: Math.round(Number(d.value)) }))} /></Field>
              </div>
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Cancelar</Button>
          <AsyncButton appearance="primary" disabled={!data || !(Object.keys(edit).length || Object.keys(last).length) || !ok} onClick={save}>Guardar</AsyncButton>
        </DialogActions>
      </DialogBody></DialogSurface>
    </Dialog>
  );
}
