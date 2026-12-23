// Places in a program, at each site and with each care manager. Precedent: the program enrollment view of Salesforce Health Cloud (capacity, enrolled, waiting) and Epic's caseload report.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, InputNumber, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { useSaveRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { Facts, Nothing, Notice, Section, Status } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { act } from '../cards/data';

interface Places { active: number; pending: number; reserved: number; capacity: number | null; open: number | null }
interface SiteRow { id: string | null; name: string | null; active: number; pending: number; whole: Places }
interface Person { user_id: string; name: string; title: string | null; active: boolean; here: number; all: number; limit: number | null; own_limit: boolean; open: number | null }
interface View { can_edit: boolean; can_edit_site: boolean; places: Places; caseload_target: number | null; unassigned: string[]; people: Person[]; sites: SiteRow[] }
type Ask = { what: 'program' } | { what: 'site'; site: SiteRow };

const Open = ({ n }: { n: number | null }) => (n === null ? <span className="pr-quiet">No limit set</span> : n < 0 ? <Status tone="bad">{`${-n} over`}</Status> : n === 0 ? <Status tone="warn">Full</Status> : <>{n}</>);
const cases = (n: number) => `${n} ${n === 1 ? 'case' : 'cases'}`;

export function Capacity({ record }: { record: RecordRow }) {
  const [ask, setAsk] = useState<Ask | null>(null); const phone = useSize() === 'phone'; const q = useQuery({ queryKey: ['program', record.id, 'capacity'], queryFn: () => act<View>('show_program_capacity', { program_id: record.id }) }); const d = q.data;
  if (q.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (q.error || !d) return <Nothing title="Capacity could not be loaded." action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  const p = d.places;
  return (
    <>
      <Notice of={[p.open !== null && p.open < 1 && { tone: 'warn', title: p.open < 0 ? `The program is ${-p.open} over its capacity.` : 'The program is full.', why: 'Staff see a warning when they enroll another member.' }, d.unassigned.length > 0 && { tone: 'warn', title: `${cases(d.unassigned.length)} without a care manager.`, action: <Link to="/o/episode" state={{ list: { name: 'Cases without a care manager', ids: d.unassigned } }}>Show cases</Link> }]} />
      <Section title="Program" extra={d.can_edit && <Button size="small" onClick={() => setAsk({ what: 'program' })}>Set capacity</Button>}>
        <Facts items={[['Active', p.active], ['In referral or outreach', p.pending], ['Reserved', p.reserved], ['Capacity', p.capacity ?? 'Not set'], ['Open places', <Open key="o" n={p.open} />]]} />
      </Section>
      <Section title="Sites">
        <DataTable<SiteRow> rowKey={(r) => r.id ?? 'none'} dataSource={d.sites} pagination={false} opens={d.can_edit_site ? { run: (site) => setAsk({ what: 'site', site }), when: (r) => r.id !== null } : null} cards={['active', 'open']} locale={{ emptyText: <Nothing title="No sites" /> }} columns={[
          { title: 'Site', key: 'name', render: (_, r) => <b>{r.name ?? 'No site on the case'}</b> },
          { title: 'Active here', key: 'active', align: 'right', render: (_, r) => r.active }, ...(phone ? [] : [{ title: 'In referral or outreach', key: 'pending', align: 'right' as const, render: (_: unknown, r: SiteRow) => r.pending }]),
          { title: 'Active, all programs', key: 'all', align: 'right', render: (_, r) => (r.id ? `${r.whole.active}${r.whole.capacity === null ? '' : ` of ${r.whole.capacity}`}` : '') },
          { title: 'Open places', key: 'open', align: 'right', render: (_, r) => (r.id ? <Open n={r.whole.open} /> : '') },
        ]} />
      </Section>
      <Section title="Staff" count={d.people.length}>
        <DataTable<Person> rowKey="user_id" dataSource={d.people} pagination={d.people.length > 25 ? { pageSize: 25, showSizeChanger: false } : false} opens={{ to: (r) => `/workforce/staff/${r.user_id}` }} cards={['all', 'open']} locale={{ emptyText: <Nothing title="No staff in this program" /> }} columns={[
          { title: 'Name', key: 'name', render: (_, r) => <><b>{r.name}</b><small className="pr-sub">{r.active ? r.title : 'No longer active'}</small></> },
          ...(phone ? [] : [{ title: 'Cases here', key: 'here', align: 'right' as const, render: (_: unknown, r: Person) => r.here }]),
          { title: 'All open cases', key: 'all', align: 'right', render: (_, r) => `${r.all}${r.limit === null ? '' : ` of ${r.limit}`}` },
          { title: 'Room for', key: 'open', align: 'right', render: (_, r) => <Open n={r.open} /> },
        ]} />
      </Section>
      {ask && <SetCapacity ask={ask} program={record} places={p} target={d.caseload_target} onClose={() => setAsk(null)} />}
    </>
  );
}

function SetCapacity({ ask, program, places, target, onClose }: { ask: Ask; program: RecordRow; places: Places; target: number | null; onClose: () => void }) {
  const site = ask.what === 'site' ? ask.site : null; const [form] = Form.useForm(); const save = useSaveRecord(site ? 'site' : 'program'); const client = useQueryClient(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const run = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setProblem(null);
    const values = site ? { member_capacity: v.capacity ?? null } : { capacity: v.capacity ?? null, reserved_slots: v.reserved ?? null, caseload_target: v.target ?? null };
    try { await save.mutateAsync({ id: site ? site.id! : program.id, values }); await client.invalidateQueries(); void message.success('Capacity saved'); onClose(); } catch (e) { setProblem(e instanceof Error ? e.message : 'Capacity could not be saved. Try again.'); setBusy(false); }
  };
  const number = <InputNumber min={0} max={100000} precision={0} className="ss-full" />;
  return (
    <Modal open title={site ? `Set capacity of ${site.name}` : 'Set capacity'} width={480} destroyOnHidden onCancel={onClose} okText="Save capacity" okButtonProps={{ loading: busy }} onOk={() => void run()}>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ capacity: site ? site.whole.capacity : places.capacity, reserved: places.reserved || null, target }}>
        <Form.Item name="capacity" label="Member capacity" validateStatus={problem ? 'error' : undefined} help={problem ?? undefined} extra={site ? 'Members with an active case at this site, in all programs.' : 'Leave empty for no limit.'}>{number}</Form.Item>
        {!site && <><Form.Item name="reserved" label="Reserved places" extra="Kept free, for example for a hospital partner. They count as taken.">{number}</Form.Item><Form.Item name="target" label="Cases for each care manager" extra="For staff without a limit of their own.">{number}</Form.Item></>}
      </Form>
    </Modal>
  );
}
