// Referral inbox (research CM-S03; flow steps a_recv, a_import, a_manual, a_inbox in docs/ehr-flow.md). One shared
// inbox for every entry route, laid out like Front's shared inboxes: views with their counts on the left, the
// queue as a table with age, owner and backup, missing elements and duplicate warnings; claim and assign in place.
import { CopyOutlined, ExclamationCircleOutlined, PlusOutlined, ReloadOutlined, UserAddOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Avatar, Button, Dropdown, Input, Modal, Select, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { listRecords } from '../../lib/records';
import { formatDate, formatDateTime, initials } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { RecordForm } from '../../platform/RecordForm';
import { UserInput } from '../../platform/FieldInput';
import '../../styles/intake.css';

type View = 'new' | 'mine' | 'backup' | 'waiting' | 'duplicates' | 'late' | 'decided' | 'all';
export interface InboxRow {
  id: string; number: string; status: string; urgency: string | null; origin: string | null; program_id: string | null; payer_id: string | null; name: string; dob: string | null; member_id: string | null;
  received_at: string; age_hours: number; owner_id: string | null; backup_owner_id: string | null; acknowledge_by: string | null; acknowledged_at: string | null; decision_due: string | null; opened_at: string | null;
  episode_id: string | null; missing: number; duplicates: Array<{ object: string; id: string; number: string | null; name: string; why: string }>; late: boolean; not_opened: boolean; ack_late: boolean;
}
interface Inbox { view: View; counts: Record<View, number>; rows: InboxRow[]; settings: { notOpenedHours: number | null } }

const VIEWS: Array<{ key: View; label: string; hint: string }> = [
  { key: 'new', label: 'Unclaimed', hint: 'Open referrals nobody owns yet' },
  { key: 'mine', label: 'Mine', hint: 'Open referrals you own' },
  { key: 'backup', label: 'I am backup', hint: 'Open referrals where you are the backup owner' },
  { key: 'late', label: 'Late', hint: 'Past the acknowledgment date, or not opened in time' },
  { key: 'waiting', label: 'Waiting on information', hint: 'Someone asked the referrer for missing details' },
  { key: 'duplicates', label: 'Possible duplicates', hint: 'The same person appears on another referral or member' },
  { key: 'decided', label: 'Decided', hint: 'Accepted, declined or marked duplicate' },
  { key: 'all', label: 'All', hint: 'Every incoming referral you may see' },
];

export const ageText = (hours: number) => (hours < 1 ? 'Just now' : hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} d`);

export function InboxPage() {
  const { message } = App.useApp();
  const { meta, personName, option, can } = useMeta();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const view = (params.get('view') as View) || 'new';
  const [q, setQ] = useState('');
  const [programId, setProgramId] = useState<string | undefined>();
  const [selected, setSelected] = useState<string[]>([]);
  const [assigning, setAssigning] = useState<string[] | null>(null);
  const [owner, setOwner] = useState<string | null>(null);
  const [backup, setBackup] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const inbox = useQuery({
    queryKey: ['intake', 'inbox', view, q, programId],
    queryFn: () => api<Inbox>(`/api/intake/referrals?view=${view}${q ? `&q=${encodeURIComponent(q)}` : ''}${programId ? `&programId=${programId}` : ''}`),
    refetchInterval: 60_000,
  });
  const programs = useQuery({ queryKey: ['intake', 'programs'], queryFn: () => listRecords('program', { pageSize: 100 }) as unknown as Promise<{ records: Array<{ id: string; name: string }> }> });
  const refresh = () => client.invalidateQueries({ queryKey: ['intake'] });
  const editable = can('referral.edit');

  const run = async (label: string, fn: () => Promise<unknown>) => {
    try { await fn(); message.success(label); setSelected([]); await refresh(); } catch (e) { message.error((e as Error).message); }
  };
  const claim = (ids: string[]) => run(ids.length === 1 ? 'Claimed' : 'Claimed the selected referrals', async () => {
    if (ids.length === 1) await api(`/api/intake/referrals/${ids[0]}/claim`, { method: 'POST' });
    else {
      const r = await api<{ done: string[]; failed: Array<{ reason: string }> }>('/api/intake/referrals/bulk', { json: { ids, action: 'claim' } });
      if (r.failed.length) message.warning(`${r.failed.length} could not be claimed: ${r.failed[0]!.reason}`);
    }
  });
  const assign = () => run('Assigned', async () => {
    const ids = assigning ?? [];
    if (ids.length === 1) await api(`/api/intake/referrals/${ids[0]}/assign`, { json: { ownerId: owner, backupOwnerId: backup } });
    else await api('/api/intake/referrals/bulk', { json: { ids, action: 'assign', ownerId: owner, backupOwnerId: backup } });
    setAssigning(null);
  });

  const programName = useMemo(() => new Map((programs.data?.records ?? []).map((p) => [p.id, p.name])), [programs.data]);
  const counts = inbox.data?.counts;
  const person = (id: string | null, role: string) => (id
    ? <Tooltip title={`${role}: ${personName(id)}`}><span className="ri-person"><Avatar size={22} className="ss-avatar">{initials(personName(id))}</Avatar><span className="ri-person-name">{personName(id)}</span></span></Tooltip>
    : <Typography.Text type="secondary">{role === 'Owner' ? 'Nobody' : 'No backup'}</Typography.Text>);

  return (
    <div className="ss-page ri-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">Referral inbox</Typography.Title>
          <Typography.Text type="secondary">Every incoming referral, from the plan’s member file, a portal, a hospital or a call. Each has an owner and a backup.</Typography.Text>
        </div>
        <Space wrap>
          {can('referral.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>New referral</Button>}
          <Tooltip title="Refresh"><Button icon={<ReloadOutlined />} aria-label="Refresh" onClick={() => void refresh()} /></Tooltip>
        </Space>
      </header>
      <div className="ri-layout">
        <nav className="ri-views" aria-label="Referral views">
          {VIEWS.map((v) => (
            <Tooltip key={v.key} title={v.hint} placement="right">
              <button type="button" className={`ri-view${view === v.key ? ' is-on' : ''}${v.key === 'late' && counts?.late ? ' is-late' : ''}`} aria-current={view === v.key ? 'page' : undefined}
                onClick={() => { setSelected([]); setParams(v.key === 'new' ? {} : { view: v.key }); }}>
                <span>{v.label}</span><span className="ri-count">{counts?.[v.key] ?? ''}</span>
              </button>
            </Tooltip>
          ))}
        </nav>
        <section className="ri-main" aria-label={VIEWS.find((v) => v.key === view)?.label}>
          <div className="ri-toolbar">
            <Input.Search allowClear placeholder="Search by name, Medi-Cal ID or number" onSearch={setQ} className="ri-search" aria-label="Search referrals" />
            <Select allowClear placeholder="All programs" value={programId} onChange={setProgramId} className="ri-program" aria-label="Program" options={(programs.data?.records ?? []).map((p) => ({ value: p.id, label: p.name }))} />
            {selected.length > 0 && editable && (
              <Space className="ri-bulk">
                <Typography.Text>{selected.length} selected</Typography.Text>
                <Button onClick={() => void claim(selected)}>Claim</Button>
                <Button icon={<UserAddOutlined />} onClick={() => { setOwner(null); setBackup(null); setAssigning(selected); }}>Assign</Button>
              </Space>
            )}
          </div>
          {view === 'late' && inbox.data?.settings.notOpenedHours && <Alert type="info" showIcon className="ss-gap-bottom" title={`A referral nobody opens within ${inbox.data.settings.notOpenedHours} hours goes to its backup owner and the supervisors.`} />}
          {inbox.error && <Alert type="error" showIcon title="The referrals could not be loaded." action={<Button size="small" onClick={() => void inbox.refetch()}>Try again</Button>} />}
          <Table<InboxRow>
            rowKey="id" size="middle" loading={inbox.isLoading} dataSource={inbox.data?.rows ?? []} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 1560 }}
            rowSelection={editable && view !== 'decided' ? { selectedRowKeys: selected, onChange: (keys) => setSelected(keys as string[]) } : undefined}
            onRow={(r) => ({ onClick: () => navigate(`/referrals/${r.id}`), className: `ss-clickable-row${r.late ? ' ri-row-late' : ''}${!r.opened_at && r.status === 'new' ? ' ri-row-unread' : ''}` })}
            locale={{ emptyText: view === 'new' ? 'Every open referral has an owner.' : view === 'mine' ? 'You own no open referrals.' : view === 'late' ? 'Nothing is late.' : 'No referrals here.' }}
            columns={[
              { title: 'Received', dataIndex: 'received_at', width: 96, fixed: 'left', render: (v: string, r) => <Tooltip title={formatDateTime(v)}><span className={r.late ? 'ri-late' : ''}>{ageText(r.age_hours)}</span></Tooltip> },
              { title: 'Person', dataIndex: 'name', width: 240, fixed: 'left', render: (v: string, r) => <div><div className="ri-name">{r.urgency === 'expedited' && <Tag color="red" variant="filled">Expedited</Tag>}{v}</div><Typography.Text type="secondary" className="ri-small">{r.number}{r.dob ? ` · born ${formatDate(r.dob)}` : ''}</Typography.Text></div> },
              { title: 'Came from', dataIndex: 'origin', width: 150, render: (v: string | null) => option('referral_origin', v)?.label ?? <Typography.Text type="secondary">Not set</Typography.Text> },
              { title: 'Program', dataIndex: 'program_id', width: 160, ellipsis: true, render: (v: string | null) => (v ? programName.get(v) ?? '' : '') },
              { title: 'Owner', dataIndex: 'owner_id', width: 170, render: (v: string | null) => person(v, 'Owner') },
              { title: 'Backup', dataIndex: 'backup_owner_id', width: 150, render: (v: string | null) => person(v, 'Backup') },
              { title: 'Acknowledge by', dataIndex: 'acknowledge_by', width: 130, render: (v: string | null, r) => (r.acknowledged_at ? <Typography.Text type="secondary">Done</Typography.Text> : v ? <span className={r.ack_late ? 'ri-late' : ''}>{formatDate(v)}</span> : <Tooltip title="No acknowledgment time is set for this payer."><Typography.Text type="secondary">Not set</Typography.Text></Tooltip>) },
              { title: 'Checks', key: 'checks', width: 190, render: (_: unknown, r) => (
                <span className="ri-checks">
                  {r.duplicates.length > 0 && <Tooltip title={r.duplicates.map((d) => `${d.why}: ${d.number ?? ''} ${d.name}`).join('; ')}><Tag icon={<CopyOutlined />} color="orange" variant="filled">Possible duplicate</Tag></Tooltip>}
                  {r.missing > 0 && <Tag icon={<ExclamationCircleOutlined />} variant="outlined">{r.missing} missing</Tag>}
                  {r.not_opened && <Tag color="red" variant="filled">Not opened</Tag>}
                </span>
              ) },
              { title: 'Status', dataIndex: 'status', width: 150, render: (v: string) => { const o = option('referral_status', v); return <Tag color={o?.color ?? 'default'} variant="filled">{o?.label ?? v}</Tag>; } },
              { title: <span className="ss-sr-only">Actions</span>, key: 'act', width: 56, render: (_: unknown, r) => editable && ['new', 'in_review', 'waiting'].includes(r.status) ? (
                <span onClick={(e) => e.stopPropagation()}>
                  <Dropdown trigger={['click']} menu={{ items: [{ key: 'claim', label: 'Claim', disabled: Boolean(r.owner_id) }, { key: 'assign', label: 'Assign owner and backup' }, { key: 'open', label: 'Open' }], onClick: ({ key }) => { if (key === 'claim') void claim([r.id]); else if (key === 'assign') { setOwner(r.owner_id); setBackup(r.backup_owner_id); setAssigning([r.id]); } else navigate(`/referrals/${r.id}`); } }}>
                    <Button type="text" aria-label={`Actions for ${r.name}`}>⋯</Button>
                  </Dropdown>
                </span>
              ) : null },
            ]}
          />
        </section>
      </div>
      <Modal title={assigning && assigning.length > 1 ? `Assign ${assigning.length} referrals` : 'Assign the referral'} open={Boolean(assigning)} onCancel={() => setAssigning(null)} okText="Assign" onOk={() => void assign()} destroyOnHidden>
        <Space orientation="vertical" className="ss-full">
          <label className="ri-field"><span>Owner</span><UserInput value={owner ?? undefined} onChange={(v) => setOwner((v as string) ?? null)} /></label>
          <label className="ri-field"><span>Backup owner</span><UserInput value={backup ?? undefined} onChange={(v) => setBackup((v as string) ?? null)} /></label>
          <Typography.Text type="secondary">Both are told. The backup takes over when the owner is away, and is told if nobody opens the referral in time.</Typography.Text>
        </Space>
      </Modal>
      <RecordForm object="referral" open={creating} onClose={() => setCreating(false)} defaults={{ direction: 'in', status: 'new', owner_id: meta.user.id }} title="New referral" onSaved={(r) => { setCreating(false); navigate(`/referrals/${String(r.id)}`); }} />
    </div>
  );
}
