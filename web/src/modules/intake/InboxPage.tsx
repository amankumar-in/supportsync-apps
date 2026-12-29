// Referral inbox (research CM-S03; flow steps a_recv, a_import, a_manual, a_inbox in docs/ehr-flow.md). One shared
// inbox for every entry route, laid out like Front's shared inboxes: views with their counts on the left, the
// queue as a table with age, owner and backup, missing elements and duplicate warnings; claim and assign in place.
import { CopyOutlined, ExclamationCircleOutlined, UserAddOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Avatar, Button, Dropdown, Input, Modal, Space, Tag, Tooltip, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { listRecords } from '../../lib/records';
import { formatDate, formatDateTime, initials } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { RecordForm } from '../../platform/RecordForm';
import { UserInput } from '../../platform/FieldInput';
import { DataTable } from '../../platform/DataTable';
import { filterRows, InboxFilters, useInboxFilters } from './InboxFilters';
import { StatusWork } from './StatusWork';
import { act } from '../../lib/act';
import { EmailInbox, SAVED_RESTRICTED } from './EmailInbox';
import { MoreActions, Page } from '../../ui/Page';
import { NewButton, ViewHead } from '../../ui/ListBar';
import { useSize } from '../../ui/size';
import { Icon } from '../../ui/Icon';
import { Timing, type TimingValues } from './Timing';
import '../../styles/intake.css';

type View = 'open' | 'new' | 'mine' | 'backup' | 'waiting' | 'waitlist' | 'duplicates' | 'late' | 'decided' | 'all' | 'status' | 'email' | 'restricted';
/** The one thing to know about a referral in a phone row: what it lacks, else who sent it. */
const needs = (r: { ack_late: boolean; not_opened: boolean; status: string; duplicates: unknown[]; missing: number; owner_id: string | null; source_name: string | null; number: string }) =>
  [r.ack_late && 'Acknowledgment late', r.not_opened && r.status === 'new' && 'Not opened', r.duplicates.length > 0 && 'Possible duplicate', r.missing > 0 && `${r.missing} missing`, !r.owner_id && 'No owner'].filter(Boolean).join(' · ') || r.source_name || r.number;
export interface InboxRow {
  id: string; number: string; status: string; urgency: string | null; origin: string | null; source_name: string | null; program_id: string | null; payer_id: string | null; name: string; dob: string | null; member_id: string | null;
  received_at: string; age_hours: number; owner_id: string | null; backup_owner_id: string | null; acknowledge_by: string | null; acknowledged_at: string | null; decision_due: string | null; opened_at: string | null;
  episode_id: string | null; place: number | null; missing: number; duplicates: Array<{ object: string; id: string; number: string | null; name: string; why: string }>; late: boolean; not_opened: boolean; ack_late: boolean;
}
interface RestrictedRow { id: string; number: string; status: string; received_at: string; acknowledge_by: string | null; acknowledged_at: string | null; decision_due: string | null; owner_id: string | null; late: boolean }
interface Inbox { view: View; counts: Record<View, number>; rows: InboxRow[]; settings: TimingValues; /** Only for people approved for their tags. */ restricted: RestrictedRow[] }

const VIEWS: Array<{ key: View; label: string; title?: string; hint: string }> = [
  { key: 'open', title: 'Open referrals', label: 'Open', hint: 'Every referral waiting for a decision' },
  { key: 'new', label: 'Unassigned', hint: 'Open referrals without an owner' },
  { key: 'mine', title: 'My referrals', label: 'Mine', hint: 'Open referrals you own' },
  { key: 'backup', label: 'My backup', hint: 'Open referrals where you are the backup owner' },
  { key: 'late', title: 'Late referrals', label: 'Late', hint: 'Past the acknowledgment date or not opened in time' },
  { key: 'waiting', label: 'Pending information', hint: 'Missing details requested from the referrer' },
  { key: 'waitlist', label: 'Waitlist', hint: 'Waiting for a place, highest priority first' },
  { key: 'duplicates', label: 'Possible duplicates', hint: 'Matches another referral or member' },
  { key: 'decided', label: 'Decided', hint: 'Accepted, declined, or marked duplicate' },
  { key: 'all', title: 'All referrals', label: 'All', hint: 'All incoming referrals' },
  { key: 'restricted', label: 'Restricted', hint: 'Open them one by one, with a reason' },
  { key: 'email', label: 'Email', hint: 'The shared intake mailbox' },
  { key: 'status', label: 'Status for the plan', hint: 'Statuses to record before the monthly return file' },
];

export const ageText = (hours: number) => (hours < 1 ? 'Just now' : hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} d`);

export function InboxPage() {
  const { message } = App.useApp();
  const { personName, option, can } = useMeta(); const phone = useSize() === 'phone';
  const navigate = useNavigate();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const view = (params.get('view') as View) || 'open';
  const [q, setQ] = useState('');
  const { filters, set: setFilters } = useInboxFilters();
  const [selected, setSelected] = useState<string[]>([]);
  const [assigning, setAssigning] = useState<string[] | null>(null);
  const [owner, setOwner] = useState<string | null>(null);
  const [backup, setBackup] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [timing, setTiming] = useState(false);
  const inbox = useQuery({
    queryKey: ['intake', 'inbox', view, q],
    queryFn: () => api<Inbox>(`/api/intake/referrals?view=${['status', 'email', 'restricted'].includes(view) ? 'open' : view}${q ? `&q=${encodeURIComponent(q)}` : ''}`),
    refetchInterval: 60_000,
  });
  const programs = useQuery({ queryKey: ['intake', 'programs'], enabled: can('program.view'), queryFn: () => listRecords('program', { pageSize: 100 }) as unknown as Promise<{ records: Array<{ id: string; name: string }> }> });
  const refresh = () => client.invalidateQueries({ queryKey: ['intake'] });
  const editable = can('referral.edit');

  const run = async (label: string, fn: () => Promise<unknown>) => {
    try { await fn(); message.success(label); setSelected([]); await refresh(); } catch (e) { message.error((e as Error).message); }
  };
  const claim = (ids: string[]) => run(ids.length === 1 ? 'Claimed' : 'Claimed selected referrals', async () => {
    if (ids.length === 1) await api(`/api/intake/referrals/${ids[0]}/claim`, { method: 'POST' });
    else {
      const r = await api<{ done: string[]; failed: Array<{ reason: string }> }>('/api/intake/referrals/bulk', { json: { ids, action: 'claim' } });
      if (r.failed.length) message.warning(`${r.failed.length} couldn't be claimed: ${r.failed[0]!.reason}`);
    }
  });
  const assign = () => run('Assigned', async () => {
    const ids = assigning ?? [];
    if (ids.length === 1) await api(`/api/intake/referrals/${ids[0]}/assign`, { json: { ownerId: owner, backupOwnerId: backup } });
    else await api('/api/intake/referrals/bulk', { json: { ids, action: 'assign', ownerId: owner, backupOwnerId: backup } });
    setAssigning(null);
  });

  const programName = useMemo(() => new Map((programs.data?.records ?? []).map((p) => [p.id, p.name])), [programs.data]);
  const closed = inbox.data?.restricted ?? []; const counts = inbox.data && { ...inbox.data.counts, restricted: closed.length };
  // The mailbox is for intake: nobody knows yet which program a message is for. A backup owner sees it while messages wait for them.
  const emails = useQuery({ queryKey: ['intake', 'emails'], queryFn: () => act<{ emails: unknown[] }>('list_intake_emails'), enabled: !can('intake.mailbox') && can('referral.edit') });
  const views = VIEWS.filter((v) => (v.key === 'restricted' ? closed.length > 0 || view === 'restricted' : v.key === 'email' ? can('intake.mailbox') || Boolean(emails.data?.emails.length) : true));
  const person = (id: string | null, role: string) => (id
    ? <Tooltip title={`${role}: ${personName(id)}`}><span className="ri-person"><Avatar size={22} className="ss-avatar">{initials(personName(id))}</Avatar><span className="l-cut">{personName(id)}</span></span></Tooltip>
    : <Typography.Text type="secondary">{role === 'Owner' ? 'Unassigned' : 'No backup'}</Typography.Text>);

  const show = (key: string) => { setSelected([]); setParams(key === 'open' ? {} : { view: key }); };
  return (
    <Page cards className={phone ? 'ri-page ss-list ls-led' : 'ri-page'}>
      <ViewHead title="Referral inbox" tabs={false} value={view} onChange={show} views={views.map((v) => ({ key: v.key, name: v.label, title: v.title, count: counts?.[v.key], late: v.key === 'late' }))}
        actions={<>{can('setup.agency') && inbox.data && <MoreActions items={[{ key: 'timing', label: 'Referral timing', onClick: () => setTiming(true) }]} />}{can('referral.create') && <NewButton words="New referral" onClick={() => setCreating(true)} />}</>} />
      <div className="ri-layout">
        {!phone && <nav className="ri-views" aria-label="Referral views">
            {views.map((v) => (
              <Tooltip key={v.key} title={v.hint} placement="right">
                <button type="button" className={`ri-view${view === v.key ? ' is-on' : ''}${v.key === 'late' && counts?.late ? ' is-late' : ''}`} aria-current={view === v.key ? 'page' : undefined}
                  onClick={() => show(v.key)}>
                  <span>{v.label}</span><span className="ri-count">{counts?.[v.key] ?? ''}</span>
                </button>
              </Tooltip>
            ))}
          </nav>}
        <section className="ri-main" aria-label={VIEWS.find((v) => v.key === view)?.label}>
          {view === 'email' ? <EmailInbox /> : view === 'restricted' ? <DataTable<RestrictedRow> opens={{ to: (r) => `/referrals/${r.id}` }} rowKey="id" loading={inbox.isLoading} dataSource={closed} cards={['number', 'received_at', 'owner_id']} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No restricted referrals' }} columns={[
            { title: 'Referral', dataIndex: 'number', render: (v: string, r) => <span><strong>{v}</strong> {r.late && <Tag color="red" variant="filled">Late</Tag>}</span> },
            { title: 'Received', dataIndex: 'received_at', render: (v: string) => formatDateTime(v) },
            { title: 'Owner', dataIndex: 'owner_id', render: (v: string | null) => person(v, 'Owner') },
            { title: 'Acknowledge by', dataIndex: 'acknowledge_by', render: (v: string | null, r) => (r.acknowledged_at ? 'Done' : v ? formatDate(v) : 'Not set') },
            { title: 'Decision due', dataIndex: 'decision_due', render: (v: string | null) => (v ? formatDate(v) : 'Not set') },
            { title: 'Status', dataIndex: 'status', render: (v: string) => { const o = option('referral_status', v); return <Tag color={o?.color ?? 'default'} variant="filled">{o?.label ?? v}</Tag>; } },
          ]} /> : view === 'status' ? <StatusWork /> : <>
          {view === 'late' && inbox.data?.settings.notOpenedHours && <Alert type="info" showIcon className="ss-gap-bottom" title={`${inbox.data.settings.notOpenedHours === 1 ? 'Referrals not opened within 1 hour escalate' : `Referrals not opened within ${inbox.data.settings.notOpenedHours} hours escalate`} to the backup owner and supervisors.`} />}
          <InboxFilters rows={inbox.data?.rows ?? []} programs={programs.data?.records ?? []} filters={filters} set={setFilters}
            bar={<Input.Search allowClear placeholder={phone ? "Search referrals" : "Search by name, Medi-Cal ID, or number"} onSearch={setQ} className="ri-search" aria-label="Search referrals" />}
            end={<>{selected.length > 0 && editable && (
              <Space className="l-push">
                <Typography.Text>{selected.length} selected</Typography.Text>
                <Button onClick={() => void claim(selected)}>Claim</Button>
                <Button icon={<UserAddOutlined />} onClick={() => { setOwner(null); setBackup(null); setAssigning(selected); }}>Assign</Button>
              </Space>
            )}<span className="ls-sort-slot" /></>} />
          {timing && inbox.data && <Timing now={inbox.data.settings} onClose={(changed) => { setTiming(false); if (changed) void refresh(); }} />}
          {inbox.error && <Alert type="error" showIcon title="Referrals could not be loaded" action={<Button size="small" onClick={() => void inbox.refetch()}>Retry</Button>} />}
          <DataTable<InboxRow> opens={{ to: (r) => `/referrals/${r.id}` }}
            rowKey="id" size="middle" cards={['Received']} loading={inbox.isLoading} dataSource={filterRows(inbox.data?.rows ?? [], filters)} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 1560 }}
            rowSelection={editable && view !== 'decided' ? { selectedRowKeys: selected, onChange: (keys) => setSelected(keys as string[]) } : undefined}
            rowClassName={(r) => `${r.late ? 'ri-row-late' : ''}${!r.opened_at && r.status === 'new' ? ' ri-row-unread' : ''}`.trim()}
            locale={{ emptyText: view === 'open' ? 'No open referrals' : view === 'new' ? 'No unassigned referrals' : view === 'mine' ? 'No referrals assigned to you' : view === 'late' ? 'No late referrals' : 'No referrals' }}
            columns={[
              { title: 'Name', dataIndex: 'name', width: 240, fixed: 'left', sorter: (a, b) => a.name.localeCompare(b.name), render: (v: string, r) => <div className="ri-namecell"><div className="ri-name">{r.urgency === 'expedited' && <Tag color="red" variant="filled">Expedited</Tag>}<Link className="ss-row-link" to={`/referrals/${r.id}`}>{v}</Link></div><Typography.Text type="secondary" className="ri-small">{r.number}{r.dob ? ` · DOB ${formatDate(r.dob)}` : ''}</Typography.Text><span className={r.ack_late ? 'ri-need is-late' : 'ri-need'}>{needs(r)}</span></div> },
              ...(view === 'waitlist' ? [{ title: 'Place', key: 'place', width: 90, sorter: (a: InboxRow, b: InboxRow) => (a.place ?? 0) - (b.place ?? 0), defaultSortOrder: 'ascend' as const, render: (_: unknown, r: InboxRow) => r.place ?? '' }] : []),
              { title: 'Status', dataIndex: 'status', width: 150, render: (v: string, r) => { const o = option('referral_status', v); return <><Tag color={o?.color ?? 'default'} variant="filled">{o?.label ?? v}</Tag><span className={r.late ? 'ri-age ri-late' : 'ri-age'}>{ageText(r.age_hours)}</span></>; } },
              { title: 'Needs attention', key: 'checks', width: 190, render: (_: unknown, r) => (
                <span className="l-iflex l-wrap l-g4">
                  {r.duplicates.length > 0 && <Tooltip title={r.duplicates.map((d) => `${d.why}: ${d.number ?? ''} ${d.name}`).join('; ')}><Tag icon={<CopyOutlined />} color="orange" variant="filled">Possible duplicate</Tag></Tooltip>}
                  {r.missing > 0 && <Tag icon={<ExclamationCircleOutlined />} variant="outlined">{r.missing} missing</Tag>}
                  {r.not_opened && <Tag color="red" variant="filled">Not opened</Tag>}
                </span>
              ) },
              { title: 'Received', dataIndex: 'received_at', width: 96, fixed: 'left', sorter: (a, b) => a.age_hours - b.age_hours, render: (v: string, r) => <Tooltip title={formatDateTime(v)}><span className={r.late ? 'ri-late' : ''}>{ageText(r.age_hours)}</span></Tooltip> },
              { title: 'Acknowledge by', dataIndex: 'acknowledge_by', width: 130, render: (v: string | null, r) => (r.acknowledged_at ? <Typography.Text type="secondary">Done</Typography.Text> : v ? <span className={r.ack_late ? 'ri-late' : ''}>{formatDate(v)}</span> : <Tooltip title="No acknowledgment deadline set for this payer"><Typography.Text type="secondary">Not set</Typography.Text></Tooltip>) },
              { title: 'Owner', dataIndex: 'owner_id', width: 170, render: (v: string | null) => person(v, 'Owner') },
              { title: 'Referring organization', dataIndex: 'source_name', width: 180, sorter: (a, b) => (a.source_name ?? '').localeCompare(b.source_name ?? ''), render: (v: string | null) => v ?? <Typography.Text type="secondary">Not set</Typography.Text> },
              ...(!can('program.view') ? [] : [{ title: 'Program', dataIndex: 'program_id', width: 160, ellipsis: true, render: (v: string | null) => (v ? programName.get(v) ?? '' : '') }]),
              { title: 'Origin', dataIndex: 'origin', width: 150, render: (v: string | null) => option('referral_origin', v)?.label ?? <Typography.Text type="secondary">Not set</Typography.Text> },
              { title: 'Backup', dataIndex: 'backup_owner_id', width: 150, render: (v: string | null) => person(v, 'Backup') },
              { title: <span className="ss-sr-only">Actions</span>, key: 'act', width: 56, render: (_: unknown, r) => editable && ['new', 'in_review', 'waiting', 'waitlisted'].includes(r.status) ? (
                <span>
                  <Dropdown trigger={['click']} menu={{ items: [{ key: 'claim', label: 'Claim', disabled: Boolean(r.owner_id) }, { key: 'assign', label: 'Assign' }, { key: 'open', label: 'Open' }], onClick: ({ key }) => { if (key === 'claim') void claim([r.id]); else if (key === 'assign') { setOwner(r.owner_id); setBackup(r.backup_owner_id); setAssigning([r.id]); } else navigate(`/referrals/${r.id}`); } }}>
                    <Button type="text" icon={<Icon name="more" />} aria-label={`Actions for ${r.name}`} />
                  </Dropdown>
                </span>
              ) : null },
            ]}
          />
          </>}
        </section>
      </div>
      <Modal title={assigning && assigning.length > 1 ? `Assign ${assigning.length} referrals` : 'Assign referral'} open={Boolean(assigning)} onCancel={() => setAssigning(null)} okText="Assign" onOk={() => void assign()} destroyOnHidden>
        <Space orientation="vertical" className="ss-full">
          <label className="l-grid l-g4"><span>Owner</span><UserInput members value={owner ?? undefined} onChange={(v) => setOwner((v as string) ?? null)} /></label>
          <label className="l-grid l-g4"><span>Backup owner</span><UserInput members value={backup ?? undefined} onChange={(v) => setBackup((v as string) ?? null)} /></label>
        </Space>
      </Modal>
      <RecordForm object="referral" open={creating} onClose={() => setCreating(false)} defaults={{ direction: 'in', status: 'new', ...(programs.data?.records.length === 1 ? { program_id: programs.data.records[0]!.id } : {}) }} title="New referral" onSaved={(r) => { setCreating(false); if (r.sensitive_tags) { void message.success(SAVED_RESTRICTED); void refresh(); } else navigate(`/referrals/${String(r.id)}`); }} />
    </Page>
  );
}
