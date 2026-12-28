import { GroupedVerticalBarChart } from '@fluentui/react-charts';
import { monthLabel } from '../../lib/format';
import { useTheme } from '../../lib/theme';

export interface Series { key: string; label: string }
const COLORS = { light: ['#257de0', '#f47230'], dark: ['#338ced', '#e76624'] };
const short = (n: number) => (Math.abs(n) >= 1e6 ? `${+(n / 1e6).toFixed(1)} M` : Math.abs(n) >= 1000 ? `${+(n / 1000).toFixed(1)} k` : String(Math.round(n * 100) / 100));

/** Dos medidas por mes, en el mismo eje. Los valores exactos están al pasar el cursor y en la tabla. */
export default function MonthChart({ rows, series, format }: { rows: ({ mes: string } & Record<string, any>)[]; series: Series[]; format: (n: number) => string }) {
  const colors = COLORS[useTheme().dark ? 'dark' : 'light'];
  const top = Math.max(1, ...rows.flatMap((r) => series.map((s) => Number(r[s.key]))));
  const min = Math.min(0, ...rows.flatMap((r) => series.map((s) => Number(r[s.key]))));
  // Marcas redondas: 1, 2, 2,5 o 5 × 10ⁿ
  const raw = (top - min) / 4, p = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, p * [1, 2, 2.5, 5, 10].find((k) => k * p >= raw)!);
  const low = Math.floor(min / step) * step, high = Math.ceil(top / step) * step;
  const ticks = Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => low + i * step);
  return (
    <div style={{ width: '100%', overflowX: 'auto' }}>
      <div style={{ minWidth: rows.length * 46 + 70, maxWidth: rows.length * 90 + 90 }}>
      <GroupedVerticalBarChart height={280} hideLabels barWidth="auto" maxBarWidth={24} roundCorners
        yMaxValue={high} yMinValue={low} yAxisTickValues={ticks} yAxisTickFormat={short}
        data={rows.map((r) => ({
          name: monthLabel(r.mes),
          series: series.map((s, i) => ({ key: s.key, data: Number(r[s.key]), legend: s.label, color: colors[i], xAxisCalloutData: monthLabel(r.mes), yAxisCalloutData: format(Number(r[s.key])) })),
        }))} />
      </div>
    </div>
  );
}
