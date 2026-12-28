import { useState } from 'react';
import { Input } from '@fluentui/react-components';

/** Número con coma o punto decimal. Mientras se escribe conserva el texto; al salir lo muestra con formato. */
export function NumInput({ value, onChange, decimals = 2, empty, label, onKeyDown }: {
  value: number | null; onChange: (v: number) => void; decimals?: number; empty?: boolean; label?: string; onKeyDown?: (e: React.KeyboardEvent) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = value == null || (empty && !value) ? '' : decimals === 2 ? value.toFixed(2) : String(value);
  return (
    <Input aria-label={label} inputMode="decimal" value={draft ?? shown} style={{ minWidth: 0, width: '100%' }} input={{ style: { textAlign: 'right', minWidth: 0, width: '100%' } }} onKeyDown={onKeyDown}
      onFocus={(e) => e.target.select()} onBlur={() => setDraft(null)}
      onChange={(_, d) => {
        // «1,234.50» pegado de Excel: la coma es de miles; «12,5»: es decimal
        const raw = d.value.includes('.') ? d.value.replace(/,/g, '') : d.value.replace(',', '.');
        if (!/^\d*(\.\d*)?$/.test(raw.trim())) return;
        setDraft(d.value);
        const f = 10 ** decimals;
        onChange(Math.round((Number(raw) || 0) * f) / f);
      }} />
  );
}
