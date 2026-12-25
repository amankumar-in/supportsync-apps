// Business hours, business days, the fiscal year and holidays on the agency profile. Each is kept where it is used: reply targets, deadlines and reports read the same values.
import { useQuery } from '@tanstack/react-query';
import { Button, Checkbox, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { count } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { Notice, Section } from '../../ui/Page';
import type { OfficeHours } from '../messaging/data';
import { HoursInput } from '../messaging/setup/HoursInput';
import { useSaved } from './home/saved';

interface Hours { office_hours: OfficeHours | null; workweek: number[]; fiscal_start: number; holidays: number }
const DAYS = [['Monday', 1], ['Tuesday', 2], ['Wednesday', 3], ['Thursday', 4], ['Friday', 5], ['Saturday', 6], ['Sunday', 0]] as const;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function HoursSection() {
  const q = useQuery({ queryKey: ['agency-hours'], queryFn: () => act<Hours>('get_agency_hours') });
  return <div id="hours"><Section title="Business hours">{q.error ? <Notice of={[{ tone: 'bad', title: q.error.message, action: <Button onClick={() => void q.refetch()}>Try again</Button> }]} /> : q.data ? <Fields key={JSON.stringify(q.data)} data={q.data} reload={() => q.refetch()} /> : <Skeleton active />}</Section></div>;
}
function Fields({ data, reload }: { data: Hours; reload: () => Promise<unknown> }) {
  const { can } = useMeta(); const saved = useSaved(); const [v, setV] = useState(data); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const dirty = JSON.stringify(v) !== JSON.stringify(data);
  const save = async () => { setBusy(true); setProblem(null); try { await act('save_agency_hours', { office_hours: v.office_hours, workweek: v.workweek, fiscal_start: v.fiscal_start }); saved('Business hours saved'); await reload(); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); } };
  return <div className="st-hours">
    <Notice of={[problem && { tone: 'bad', title: problem }]} />
    <HoursInput value={v.office_hours} onChange={(office_hours) => setV({ ...v, office_hours })} />
    {!v.office_hours && <p className="st-quiet">No business hours set. No after-hours reply is sent.</p>}
    <fieldset><legend>Business days</legend><Checkbox.Group options={DAYS.map(([label, value]) => ({ label, value }))} value={v.workweek} onChange={(days) => setV({ ...v, workweek: [...(days as number[])].sort((a, b) => a - b) })} /><small>Deadlines in business days count these and skip holidays.</small></fieldset>
    <div className="st-field"><label htmlFor="fiscal-start">Fiscal year starts in</label><Select id="fiscal-start" className="fs-show" value={v.fiscal_start} options={MONTHS.map((label, i) => ({ value: i + 1, label }))} onChange={(fiscal_start) => setV({ ...v, fiscal_start })} /></div>
    {can('agency_holiday.view') && <p><Link to="/o/agency_holiday">{data.holidays ? count(data.holidays, 'holiday') : 'Add holidays'}</Link></p>}
    <Button data-saves loading={busy} disabled={!dirty || !v.workweek.length} onClick={() => void save()}>Save business hours</Button>
  </div>;
}
