// When the office is open: reply targets count only then, and a team inbox can answer by itself outside of it. Holidays and working days come from the agency's one calendar.
import { useQuery } from '@tanstack/react-query';
import { Button, Form, InputNumber } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { agencyToday, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { Facts, Notice, Section } from '../../../ui/Page';
import { errorText, type OfficeHours } from '../data';
import { DAYS, saveSettings, type Day, type SettingsData } from './data';
import { HoursInput } from './HoursInput';

const NUMBER: Record<number, Day> = { 0: 'sun', 1: 'mon', 2: 'tue', 3: 'wed', 4: 'thu', 5: 'fri', 6: 'sat' };
export function Hours({ data, onSaved, said }: { data: SettingsData; onSaved: () => Promise<unknown>; said: (text: string) => void }) {
  const { can } = useMeta(); const s = data.settings; const [hours, setHours] = useState<OfficeHours | null>(s.officeHours); const [target, setTarget] = useState<number | null>(s.responseTargetMinutes); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const cal = useQuery({ queryKey: ['workflow', 'calendar'], queryFn: () => api<{ workweek: number[]; holidays: Array<{ date: string; name: string }> }>('/api/workflow/calendar') });
  const dirty = JSON.stringify(hours) !== JSON.stringify(s.officeHours) || target !== s.responseTargetMinutes; const today = agencyToday(); const next = (cal.data?.holidays ?? []).filter((h) => h.date >= today).slice(0, 3);
  const work = cal.data?.workweek.map((n) => NUMBER[n]!) ?? []; const odd = hours ? DAYS.filter(([d]) => Boolean(hours[d]) !== work.includes(d)) : [];
  const save = async () => { setBusy(true); setProblem(null); try { await saveSettings({ officeHours: hours, responseTargetMinutes: target }); said('Office hours saved'); await onSaved(); } catch (e) { setProblem(errorText(e, 'The hours could not be saved.')); } finally { setBusy(false); } };
  return (
    <div className="msg-setup-form">
      <Notice of={[problem && { tone: 'bad', title: problem }, cal.data && odd.length > 0 && { tone: 'info', title: `Different from your working days: ${odd.map(([, n]) => n).join(', ')}`, why: 'Deadlines in business days follow the working days.', action: can('setup.customize') && <Link to="/setup/workflows">Working days</Link> }]} />
      <Section title="Office hours" extra={!hours && data.canManage && work.length > 0 && <Button size="small" onClick={() => setHours(Object.fromEntries(work.map((d) => [d, { from: '08:00', to: '17:00' }])))}>Use working days</Button>}>
        <HoursInput value={hours} onChange={setHours} disabled={!data.canManage} />{!hours && <p className="msg-quiet">If no hours are set, the office is treated as always open.</p>}
      </Section>
      <Section title="Holidays" extra={can('agency_holiday.view') && <Link to="/o/agency_holiday">Manage holidays</Link>}>{cal.error ? <p className="msg-late">Holidays could not load.</p> : next.length ? <Facts items={next.map((h) => [h.name, formatDate(h.date)])} /> : <p className="msg-quiet">No holidays coming up. The office counts as open.</p>}</Section>
      <Section title="First reply"><Form layout="vertical" disabled={!data.canManage}><Form.Item label="Reply within" extra="For inboxes without a target of their own. Counts only while the office is open."><InputNumber min={1} max={43200} precision={0} value={target} onChange={setTarget} placeholder="No target" suffix="minutes" className="msg-form-select" /></Form.Item></Form></Section>
      {data.canManage && <div className="msg-setup-save"><Button type="primary" loading={busy} disabled={!dirty} onClick={() => void save()}>Save</Button></div>}
    </div>
  );
}
