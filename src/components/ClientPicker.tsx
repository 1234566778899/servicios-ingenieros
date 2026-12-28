import { useState } from 'react';
import { Caption1, Combobox, Option, Text, tokens } from '@fluentui/react-components';
import { useCatalogs } from '../lib/catalogs';
import { fold } from '../lib/format';

const ALL = '__todos__';

/** Cliente con búsqueda por nombre, razón social o RUC. `all`: es un filtro y permite volver a «Todos» (id vacío) */
export function ClientPicker({ value, onChange, disabled, all }: { value: string; onChange: (id: string) => void; disabled?: boolean; all?: boolean }) {
  const cat = useCatalogs();
  const [q, setQ] = useState<string | null>(null);
  const words = fold(q ?? '').split(/\s+/).filter(Boolean);
  const list = cat.clients.filter((c) => words.every((w) => fold(`${c.name} ${c.business_name ?? ''} ${c.ruc ?? ''}`).includes(w))).slice(0, 50);
  return (
    <Combobox disabled={disabled} placeholder={all ? 'Todos' : 'Busca por nombre o RUC'} style={all ? { minWidth: 0, width: 200 } : undefined} input={{ style: { minWidth: 0, width: '100%' } }} value={q ?? (value ? cat.clientName(value) : '')} selectedOptions={value ? [value] : []} listbox={{ style: { minWidth: 320 } }}
      onChange={(e) => setQ(e.target.value)} onOpenChange={(_, d) => { if (!d.open) setQ(null); }} onBlur={() => setQ(null)}
      onKeyDown={(e) => { if (e.key === 'Enter' && q?.trim() && list.length === 1) { e.preventDefault(); onChange(list[0].id); setQ(null); } }}
      onOptionSelect={(_, d) => { if (d.optionValue === ALL) onChange(''); else if (d.optionValue) onChange(d.optionValue); setQ(null); }}>
      {all && value && <Option value={ALL} text="">Todos</Option>}
      {list.map((c) => (
        <Option key={c.id} value={c.id} text={c.name}>
          <div><Text block>{c.name}</Text>{(c.business_name || c.ruc) && <Caption1 style={{ color: tokens.colorNeutralForeground3 }}>{[c.business_name, c.ruc && `RUC ${c.ruc}`].filter(Boolean).join(' · ')}</Caption1>}</div>
        </Option>
      ))}
      {!list.length && <Option disabled value="" text="">Sin resultados</Option>}
    </Combobox>
  );
}
