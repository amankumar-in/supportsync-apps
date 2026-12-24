// What the compliance program has to do in the coming months, month by month: duties with every repeat, policy reviews, audits and plans.
// Precedent: the compliance calendar of Compliancy Group, and the schedule view of Google Calendar.
import { useQuery } from '@tanstack/react-query';
import { Form, Segmented } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { UserInput } from '../../platform/FieldInput';
import { Nothing, Section, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { Ask } from '../programs/Ask';
import { need } from '../programs/FormPanel';

interface Entry { day: string; title: string; kind: string; owner: string | null; path: string; late: boolean; planned: boolean }
const shift = (month: string, n: number) => { const d = new Date(`${month}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
const monthName = (month: string) => new Date(`${month}-01T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function ComplianceCalendar({ adding, onAdded }: { adding: boolean; onAdded: () => void }) {
  const [months, setMonths] = useState(3); const start = agencyToday().slice(0, 7); const list = Array.from({ length: months }, (_, i) => shift(start, i));
  const to = new Date(Date.parse(`${shift(start, months)}-01T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const q = useQuery({ queryKey: ['compliance', 'calendar', start, months], queryFn: () => act<{ today: string; entries: Entry[] }>('show_compliance_calendar', { from: `${start}-01`, to }) });
  const entries = q.data?.entries ?? []; const late = entries.filter((e) => e.late);
  const lines = (rows: Entry[]) => <ul className="cp-lines">{rows.map((e) => <li key={`${e.path}${e.day}`}><div><b><Link to={e.path}>{e.title}</Link></b><small>{[e.kind, e.owner].filter(Boolean).join(', ')}</small></div><div className="cp-line-end"><span className="cp-num">{formatDate(e.day)}</span>{e.late && <Status tone="bad">Overdue</Status>}</div></li>)}</ul>;
  return (
    <>
      <div className="cp-bar"><Segmented value={months} onChange={(v) => setMonths(Number(v))} options={[{ value: 3, label: '3 months' }, { value: 12, label: '12 months' }]} /></div>
      {!q.isLoading && !entries.length && <Nothing title="Nothing is planned">Add the duties your compliance program repeats, or start from the standard list.</Nothing>}
      {late.length > 0 && <Section title="Overdue" count={late.length}>{lines(late)}</Section>}
      {list.map((m) => { const rows = entries.filter((e) => !e.late && e.day.startsWith(m)); return rows.length ? <Section key={m} title={monthName(m)} count={rows.length}>{lines(rows)}</Section> : null; })}
      {adding && <Ask title="Add standard duties" ok="Add duties" done="Duties added" onClose={onAdded} run={(v) => act('add_standard_duties', v)}>
        <p>Adds the duties most compliance programs repeat: access reviews, restore and alert tests, the contact test, a practice incident, the risk analysis, and reviews of providers and of records due for disposal. Duties you already have stay as they are. Change the dates and owners afterwards.</p>
        <Form.Item name="assignee_id" label="Assigned to" rules={need('Assigned to')}><UserInput /></Form.Item>
      </Ask>}
    </>
  );
}
