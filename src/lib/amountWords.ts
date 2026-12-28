const UNITS = ['', 'UNO', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE', 'DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE',
  'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE', 'VEINTE', 'VEINTIUNO', 'VEINTIDÓS', 'VEINTITRÉS', 'VEINTICUATRO', 'VEINTICINCO', 'VEINTISÉIS',
  'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE'];
const TENS = ['', '', '', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
const HUNDREDS = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];

function below1000(n: number): string {
  if (n === 100) return 'CIEN';
  const r = n % 100;
  const tens = r < 30 ? UNITS[r] : TENS[Math.floor(r / 10)] + (r % 10 ? ` Y ${UNITS[r % 10]}` : '');
  return [HUNDREDS[Math.floor(n / 100)], tens].filter(Boolean).join(' ');
}
/** Delante de MIL o MILLONES: «VEINTIÚN MIL», «TREINTA Y UN MIL» */
const short = (s: string) => s.replace(/VEINTIUNO$/, 'VEINTIÚN').replace(/UNO$/, 'UN');

function below1e6(n: number): string {
  const k = Math.floor(n / 1000);
  return [k === 1 ? 'MIL' : k ? `${short(below1000(k))} MIL` : '', below1000(n % 1000)].filter(Boolean).join(' ');
}

/** 3688.98 → «TRES MIL SEISCIENTOS OCHENTA Y OCHO CON 98/100 SOLES» */
export function amountWords(amount: number, currency: string) {
  const cents = Math.round(amount * 100);
  const int = Math.floor(cents / 100);
  const m = Math.floor(int / 1e6);
  const words = [m === 1 ? 'UN MILLÓN' : m ? `${short(below1e6(m))} MILLONES` : '', below1e6(int % 1e6)].filter(Boolean).join(' ') || 'CERO';
  return `${words} CON ${String(cents % 100).padStart(2, '0')}/100 ${currency === 'USD' ? 'DÓLARES AMERICANOS' : 'SOLES'}`;
}
