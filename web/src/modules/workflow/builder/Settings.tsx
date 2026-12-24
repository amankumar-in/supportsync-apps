// What holds for every workflow of the agency: the working days, who may skip or reopen a step, and when people are reminded. Holidays are kept once, in the agency's holiday list.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, InputNumber, Select, Skeleton } from 'antd';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { searchBox } from '../../../ui/Choose';
import { Nothing, Section } from '../../../ui/Page';
import { useBuilderOptions } from '../shared/options';
import { DaysInput } from './fields';
import { errorText, type CalendarSettings } from './model';

const DAYS = [1, 2, 3, 4, 5, 6, 0].map((value) => ({ value, label: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][value]! }));

export function WorkflowSettings() {
  const { message, modal } = App.useApp(); const client = useQueryClient(); const roles = (useBuilderOptions().data?.roles ?? []).map((r) => ({ value: r.key, label: r.name }));
  const query = useQuery({ queryKey: ['workflow', 'calendar'], queryFn: () => api<CalendarSettings>('/api/workflow/calendar') }); const data = query.data;
  const [week, setWeek] = useState<number[]>([]); const [s, setS] = useState<CalendarSettings['settings']>({}); const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(false);
  useEffect(() => { if (data && !dirty) { setWeek(data.workweek); setS(data.settings ?? {}); } }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  if (query.isLoading) return <Skeleton active />;
  if (query.error || !data) return <Nothing title="The settings could not be loaded" action={<Button onClick={() => void query.refetch()}>Try again</Button>}>{errorText(query.error)}</Nothing>;
  const put = async (json: Record<string, unknown>, done: string) => { setBusy(true); try { await api('/api/workflow/calendar', { method: 'PUT', json }); setDirty(false); message.success(done); await client.invalidateQueries({ queryKey: ['workflow'] }); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  const save = () => (week.length ? void put({ workweek: [...week].sort(), settings: { overrideRoles: s.overrideRoles ?? [], defaultReminderDays: s.defaultReminderDays ?? [], escalateAfterDays: s.escalateAfterDays ?? 1, webhookHosts: s.webhookHosts ?? [] } }, 'Settings saved') : void message.error('Working days is required.'));
  const change = (patch: CalendarSettings['settings']) => { setS({ ...s, ...patch }); setDirty(true); }; const own = data.ownHolidays ?? [];
  const drop = (date: string, name: string) => modal.confirm({ title: `Remove “${name}”?`, content: `Workflows then count ${formatDate(date)} as a working day.`, okText: 'Remove', okButtonProps: { danger: true }, onOk: () => put({ holidays: own.filter((h) => h.date !== date) }, 'Day removed') });
  return (
    <>
      <Form layout="vertical" component="div" className="wfb-settings">
        <Form.Item label="Working days" required validateStatus={week.length ? undefined : 'error'} help={week.length ? undefined : 'Working days is required.'}><Checkbox.Group value={week} onChange={(v) => { setWeek(v as number[]); setDirty(true); }} options={DAYS} /></Form.Item>
        {data.sharedList && <p className="wfb-say">{data.holidayListSetUp ? 'The days in ' : 'No holidays are entered, so only weekends are skipped. Add them in '}<Link to="/o/agency_holiday">Holidays</Link>{data.holidayListSetUp ? ' are skipped too.' : '.'}</p>}
        <Form.Item label="Roles that may skip or reopen a step"><Select mode="multiple" placeholder="Roles" value={s.overrideRoles ?? []} onChange={(overrideRoles: string[]) => change({ overrideRoles })} options={roles} showSearch={searchBox(roles.length)} /></Form.Item>
        <Form.Item label="Remind this many days before a deadline"><DaysInput label="Remind this many days before a deadline" value={s.defaultReminderDays} onChange={(defaultReminderDays) => change({ defaultReminderDays })} /></Form.Item>
        <Form.Item label="Tell the supervisor this many days after a missed deadline" required extra="Does not apply to deadlines marked Not confirmed."><InputNumber min={0} max={365} precision={0} value={s.escalateAfterDays ?? 1} onChange={(n) => change({ escalateAfterDays: n ?? 1 })} /></Form.Item>
        <Form.Item label="Web addresses that rules can send to" extra="Rules send only record numbers, never names or health details."><Select mode="tags" aria-label="Web addresses that rules can send to" placeholder="Add a web address" tokenSeparators={[',', ' ']} value={s.webhookHosts ?? []} onChange={(webhookHosts: string[]) => change({ webhookHosts })} open={false} /></Form.Item>
        <Button type="primary" disabled={!dirty} loading={busy} onClick={save}>Save settings</Button>
      </Form>
      {own.length > 0 && <Section title="Days only workflows skip" count={own.length} className="wfb-gap"><DataTable opens={null} rowKey="date" dataSource={own} pagination={false} columns={[
        { title: 'Day', key: 'name', render: (_, h) => <b>{h.name}</b> }, { title: 'Date', key: 'date', render: (_, h) => formatDate(h.date) }, { key: 'actions', title: <span className="ss-sr-only">Actions</span>, width: 110, render: (_, h) => <Button type="text" onClick={() => drop(h.date, h.name)}>Remove</Button> },
      ]} /></Section>}
    </>
  );
}
