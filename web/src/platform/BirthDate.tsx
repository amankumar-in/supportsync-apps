// A date of birth typed as month, day and year, in the reader's language. A calendar picker makes a person page back through
// decades. Precedent: the USWDS memorable date pattern. The value is YYYY-MM-DD, or null until all three parts make a real date.
import { useFieldProblem } from '../ui/field-problem';
import { Input, Select } from 'antd';
import { useState } from 'react';
import '../styles/birth-date.css';

const WORDS = { en: { month: 'Month', day: 'Day', year: 'Year' }, es: { month: 'Mes', day: 'Día', year: 'Año' } };
const digits = (value: string, max: number) => value.replace(/\D/g, '').slice(0, max);
const real = (y: string, m: string, d: string): string | null => {
  if (y.length !== 4 || !m || !d) return null;
  const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`; const date = new Date(`${iso}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso && date.getTime() <= new Date().getTime() ? iso : null;
};

export function BirthDate({ id, value, onChange, lang = 'en', size = 'large', shared }: { id?: string; value?: string | null; onChange?: (value: string | null) => void; lang?: 'en' | 'es'; size?: 'large' | 'middle'; /** On a device many people use: the browser offers nobody's saved date. */ shared?: boolean }) {
  const t = WORDS[lang]; const [y0 = '', m0 = '', d0 = ''] = (value ?? '').split('-');
  const [year, setYear] = useState(y0); const [month, setMonth] = useState(m0 && String(Number(m0))); const [day, setDay] = useState(d0 && String(Number(d0)));
  // Part of a date is no date: the form around it does not save without what was typed.
  useFieldProblem((year || month || day) && !real(year, month, day) ? (lang === 'es' ? 'Escriba el mes, el día y el año completo.' : 'Enter the month, day and full year.') : null);
  const set = (y: string, m: string, d: string) => { setYear(y); setMonth(m); setDay(d); onChange?.(real(y, m, d)); };
  const months = Array.from({ length: 12 }, (_, i) => { const name = new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2020, i, 1))); return { value: String(i + 1), label: name.charAt(0).toUpperCase() + name.slice(1) }; });
  return (
    <div className="bd" id={id} role="group">
      <label className="bd-month">{t.month}<Select size={size} value={month || undefined} onChange={(m) => set(year, m, day)} options={months} showSearch={{ optionFilterProp: 'label' }} aria-label={t.month} /></label>
      <label className="bd-day">{t.day}<Input size={size} inputMode="numeric" autoComplete={shared ? 'off' : 'bday-day'} value={day} onChange={(e) => set(year, month, digits(e.target.value, 2))} /></label>
      <label className="bd-year">{t.year}<Input size={size} inputMode="numeric" autoComplete={shared ? 'off' : 'bday-year'} value={year} onChange={(e) => set(digits(e.target.value, 4), month, day)} /></label>
    </div>
  );
}
