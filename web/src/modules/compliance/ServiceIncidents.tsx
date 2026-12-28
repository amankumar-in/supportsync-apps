// SupportSync's own incidents that affected this agency: what was told and when, and a way into the agency's own register.
// Precedent: the service health page of Microsoft 365, which shows a tenant the incidents that touch it with their updates.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Drawer } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { ApiError } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Facts, Nothing, Section, Status } from '../../ui/Page';

interface Row { id: string; number: string; title: string; severity: string; component: string; state: string; state_name: string; started_at: string; resolved_at: string | null; cause: string | null; follow_up: string | null; affected: 'yes' | 'no' | 'undecided'; answered_at: string | null; notice_due: string | null; updates: Array<{ at: string; state: string; text: string }>; own: { id: string; number: string } | null }
interface Data { notice_days: number; confirmed: boolean; incidents: Row[] }
const AFFECTED = { yes: 'Yes', no: 'No', undecided: 'Being checked' } as const;

export function ServiceIncidents() {
  const [picked, setPicked] = useState<string | null>(null); const q = useQuery({ queryKey: ['compliance', 'service-incidents'], queryFn: () => act<Data>('list_service_incidents', {}) }); const open = q.data?.incidents.find((i) => i.id === picked);
  return (
    <>
      <DataTable<Row> rowKey="id" loading={q.isLoading} dataSource={q.data?.incidents ?? []} opens={{ run: (i) => setPicked(i.id) }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Status', 'Started', 'Personal information affected']} locale={{ emptyText: q.isError ? (q.error instanceof ApiError ? q.error.message : 'The list could not be loaded.') : <Nothing title="No SupportSync incidents">One that touches your agency is reported here.</Nothing> }} columns={[
        { title: 'Incident', render: (_, i) => <><strong>{i.title}</strong><br />{i.number}</> }, { title: 'Severity', dataIndex: 'severity' }, { title: 'Area', dataIndex: 'component' }, { title: 'Status', render: (_, i) => <Status tone={i.state === 'resolved' ? 'good' : 'warn'}>{i.state_name}</Status> },
        { title: 'Started', render: (_, i) => formatDateTime(i.started_at) }, { title: 'Resolved', render: (_, i) => formatDateTime(i.resolved_at) }, { title: 'Personal information affected', render: (_, i) => (i.affected === 'yes' ? <Status tone="bad">Yes</Status> : AFFECTED[i.affected]) }, { title: 'In your register', render: (_, i) => i.own?.number },
      ]} />
      {open && <Incident row={open} days={q.data!.notice_days} confirmed={q.data!.confirmed} onClose={() => setPicked(null)} />}
    </>
  );
}

function Incident({ row: i, days, confirmed, onClose }: { row: Row; days: number; confirmed: boolean; onClose: () => void }) {
  const { message } = App.useApp(); const { can } = useMeta(); const client = useQueryClient(); const [busy, setBusy] = useState(false);
  const add = async () => { setBusy(true); try { const r = await act<{ number: string }>('register_service_incident', { incident_id: i.id }); void message.success(`${r.number} added to your register`); await client.invalidateQueries({ queryKey: ['compliance'] }); } catch (e) { void message.error(e instanceof Error ? e.message : 'Not saved. Try again.'); } finally { setBusy(false); } };
  return (
    <Drawer open title={i.title} size={640} onClose={onClose} footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Close</Button>{!i.own && can('compliance.manage') && <Button type="primary" loading={busy} onClick={() => void add()}>Add to your register</Button>}</div>}>
      <Facts items={[
        ['Number', i.number], ['Status', i.state_name], ['Severity', i.severity], ['Area', i.component], ['Started', formatDateTime(i.started_at)], i.resolved_at && ['Resolved', formatDateTime(i.resolved_at)],
        ['Personal information affected', `${AFFECTED[i.affected]}${i.answered_at ? `, ${formatDate(i.answered_at)}` : ''}`], i.notice_due && ['Notice to your agency due', `${formatDate(i.notice_due)} (${days} working days${confirmed ? '' : ', not confirmed'})`], i.cause && ['Cause', i.cause], i.follow_up && ['Follow-up', i.follow_up],
        i.own && ['In your register', <Link to={`/compliance/privacy/${i.own.id}`}>{i.own.number}</Link>],
      ]} />
      <Section title="Updates">{i.updates.length ? i.updates.map((u) => <p key={u.at}><strong>{u.state}</strong>, {formatDateTime(u.at)}<br />{u.text}</p>) : <p className="cp-quiet">No updates</p>}</Section>
    </Drawer>
  );
}
