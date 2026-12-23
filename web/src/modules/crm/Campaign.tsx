// A campaign: the people in it with their status, and what came of it. People are added here or from the lists of contacts and leads.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Drawer, Dropdown, Form, Input, Modal, Select, Skeleton } from 'antd';
import { useDeferredValue, useRef, useState } from 'react';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { ApiError } from '../../lib/api';
import { formatDate, formatDollars } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { listRecords } from '../../lib/records';
import type { Filter, RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { LookupInput } from '../../platform/FieldInput';
import { FilterBuilder, filterIsComplete } from '../../platform/FilterBuilder';
import { recordPath } from '../../platform/FieldValue';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Facts, Nothing, Notice, Section, Side, Status } from '../../ui/Page';

type PersonObject = 'contact' | 'lead';
interface Person { id: string; object: PersonObject; record_id: string; name: string; organization: string | null; status: string; responded_on: string | null; added_at: string }
interface People { people: Person[]; found: number; total: number; counts: Record<string, number> }
const words = (e: unknown, other: string) => (e instanceof ApiError && e.fields[0]?.message) || (e instanceof Error ? e.message : other);
const tone = (status: string) => (status === 'responded' || status === 'attended' ? 'good' : status === 'invited' ? 'info' : 'none') as 'good' | 'info' | 'none';
const useRefresh = () => { const client = useQueryClient(); return () => { void client.invalidateQueries({ queryKey: ['campaign-people'] }); void client.invalidateQueries({ queryKey: ['campaign-results'] }); void client.invalidateQueries({ queryKey: ['campaigns-of'] }); }; };
interface Added { added: number; already: number; do_not_contact: number }
const said = (r: Added) => [`${r.added} added`, r.already > 0 && `${r.already} already in the campaign`, r.do_not_contact > 0 && `${r.do_not_contact} marked Do not contact`].filter(Boolean).join(', ');
const useStatuses = () => (useMeta().picklist('campaign_response')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));

function AddPeople({ campaign, onClose }: { campaign: RecordRow; onClose: () => void }) {
  const { can, object: known } = useMeta(); const { message } = App.useApp(); const refresh = useRefresh(); const statuses = useStatuses(); const kinds = (['contact', 'lead'] as const).filter((o) => can(`${o}.view`));
  const [object, setObject] = useState<PersonObject>(kinds[0] ?? 'contact'); const [by, setBy] = useState<'name' | 'filter'>('name'); const [status, setStatus] = useState('added'); const [picked, setPicked] = useState<Array<{ id: string; name: string }>>([]);
  const [filters, setFilters] = useState<Filter[]>([]); const [match, setMatch] = useState<'and' | 'or'>('and'); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const ready = useDeferredValue(filters).filter(filterIsComplete);
  const found = useQuery({ queryKey: ['campaign-find', object, ready, match], enabled: by === 'filter' && ready.length > 0, queryFn: () => listRecords(object, { filters: ready, match, pageSize: 1 }) }); const n = found.data?.total;
  const plural = (known(object)?.plural ?? '').toLowerCase(); const named = useRef(''); const empty = by === 'name' ? !picked.length : !ready.length || !n;
  const save = async () => {
    setBusy(true); setProblem(null);
    try { const r = await act<Added>('add_campaign_people', { campaign_id: campaign.id, object, status, ...(by === 'name' ? { ids: picked.map((p) => p.id) } : { filters: ready, match }) }); message.success(said(r)); refresh(); onClose(); }
    catch (e) { setProblem(words(e, 'Could not add these people.')); setBusy(false); }
  };
  return (
    <Drawer open size={640} title="Add people" onClose={onClose} destroyOnHidden footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} disabled={empty} onClick={() => void save()}>{by === 'filter' && n ? `Add ${n.toLocaleString('en-US')} ${n === 1 ? (known(object)?.label ?? '').toLowerCase() : plural}` : 'Add'}</Button></div>}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form layout="vertical">
        {kinds.length > 1 && <Form.Item required label="Add"><Choose label="Add" value={object} onChange={(o) => { setObject(o); setPicked([]); setFilters([]); }} options={kinds.map((o) => ({ value: o, label: known(o)?.plural ?? o }))} /></Form.Item>}
        <Form.Item required label="Find by"><Choose label="Find by" value={by} onChange={setBy} options={[{ value: 'name', label: 'Name' }, { value: 'filter', label: 'Filters' }]} /></Form.Item>
        {by === 'name' ? (
          <Form.Item required label={known(object)?.plural}>
            <LookupInput key={`${object}-${picked.length}`} object={object} onPick={(name) => { named.current = name ?? ''; }} onChange={(id) => id && setPicked((all) => (all.some((x) => x.id === id) ? all : [...all, { id, name: named.current }]))} placeholder={`Search ${plural}`} />
            {picked.length > 0 && <ul className="crm-q crm-gap">{picked.map((p) => <li key={p.id}><span className="crm-q-open"><b>{p.name}</b></span><Button type="text" icon={<Icon name="close" />} aria-label={`Remove ${p.name}`} onClick={() => setPicked((all) => all.filter((x) => x.id !== p.id))} /></li>)}</ul>}
          </Form.Item>
        ) : (
          <Form.Item required label="Filters" extra={ready.length > 0 && n === 0 ? `No ${plural} found` : undefined}><div className="ss-filters-inline"><FilterBuilder object={object} filters={filters} match={match} onChange={(f, m) => { setFilters(f); setMatch(m); }} /></div></Form.Item>
        )}
        <Form.Item required label="Status"><Select aria-label="Status" className="ss-full" value={status} onChange={setStatus} options={statuses} /></Form.Item>
      </Form>
    </Drawer>
  );
}

export function CampaignPeople({ campaign }: { campaign: RecordRow }) {
  const { can, option } = useMeta(); const { message, modal } = App.useApp(); const refresh = useRefresh(); const statuses = useStatuses(); const edit = can('campaign.edit');
  const [q, setQ] = useState(''); const [status, setStatus] = useState<string>(); const [page, setPage] = useState(1); const [picked, setPicked] = useState<string[]>([]); const [adding, setAdding] = useState(false); const asked = useDeferredValue(q.trim());
  const list = useQuery({ queryKey: ['campaign-people', campaign.id, asked, status, page], queryFn: () => act<People>('list_campaign_people', { campaign_id: campaign.id, q: asked || undefined, status, page }), placeholderData: (old) => old }); const d = list.data;
  const change = async (next: string) => { try { await act('set_campaign_status', { campaign_id: campaign.id, ids: picked, status: next }); message.success('Status changed'); setPicked([]); refresh(); } catch (e) { message.error(words(e, 'Could not change the status.')); } };
  const remove = () => modal.confirm({
    title: `Remove ${picked.length} ${picked.length === 1 ? 'person' : 'people'}?`, okText: 'Remove', okButtonProps: { danger: true },
    onOk: async () => { try { await act('remove_campaign_people', { campaign_id: campaign.id, ids: picked }); message.success(`${picked.length} removed`); setPicked([]); refresh(); } catch (e) { message.error(words(e, 'Could not remove these people.')); } },
  });
  const add = edit && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add people</Button>;
  return (
    <Section title="People" count={d?.total} className="crm-tab" extra={d && d.total > 0 ? <span className="pg-actions">{can('broadcast.create') && <Link to={`/messages/broadcasts?new=1&campaign=${campaign.id}`}><Button>New broadcast</Button></Link>}{add}</span> : undefined}>
      {list.isLoading ? <Skeleton active /> : !d ? <Nothing title="People could not load" action={<Button onClick={() => void list.refetch()}>Try again</Button>} /> : d.total === 0 ? <Nothing title="No people" action={add || undefined} /> : (
        <>
          <div className="ss-list-toolbar">
            <Input.Search className="crm-find" allowClear placeholder="Search" aria-label="Search people" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
            <Select className="crm-pick" allowClear placeholder="All statuses" aria-label="Status" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={statuses.filter((s) => d.counts[s.value]).map((s) => ({ value: s.value, label: `${s.label} (${d.counts[s.value]})` }))} />
          </div>
          {picked.length > 0 && (
            <div className="ss-bulk-bar" role="region" aria-label="Actions for selected people">
              <b>{picked.length} selected</b>
              <Dropdown trigger={['click']} menu={{ items: statuses.map((s) => ({ key: s.value, label: s.label, onClick: () => void change(s.value) })) }}><Button size="small">Change status <Icon name="down" /></Button></Dropdown>
              <Button size="small" danger onClick={remove}>Remove</Button><span className="ss-toolbar-spacer" /><Button size="small" type="text" onClick={() => setPicked([])}>Clear</Button>
            </div>
          )}
          <DataTable<Person> rowKey="id" size="small" dataSource={d.people} opens={{ to: (p) => recordPath(p.object, p.record_id) }} pagination={{ current: page, pageSize: 50, total: d.found, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false }} locale={{ emptyText: <Nothing title="No people found" /> }}
            rowSelection={edit ? { selectedRowKeys: picked, onChange: (keys) => setPicked(keys as string[]), preserveSelectedRowKeys: true, getCheckboxProps: (p) => ({ 'aria-label': `Select ${p.name}` }) as object } : undefined}
            columns={[
              { title: 'Name', key: 'name', render: (_, p) => <span className="crm-next"><b>{p.name}</b>{p.organization && <small>{p.organization}</small>}</span> }, { title: 'Type', key: 'object', render: (_, p) => (p.object === 'lead' ? 'Lead' : 'Contact') },
              { title: 'Status', key: 'status', render: (_, p) => <Status tone={tone(p.status)}>{option('campaign_response', p.status)?.label ?? p.status}</Status> }, { title: 'Responded', key: 'responded_on', render: (_, p) => (p.responded_on ? formatDate(p.responded_on) : '—') }, { title: 'Added', key: 'added_at', render: (_, p) => formatDate(p.added_at) },
            ]} />
        </>
      )}
      {adding && <AddPeople campaign={campaign} onClose={() => setAdding(false)} />}
    </Section>
  );
}

interface Results { people: number; reached: number; responses: number; response_rate: number | null; leads: number | null; converted: number | null; partners: number; referrals: { band: string; count?: number }; opportunities: { started: number; influenced: number; open: number; won: number; won_amount: number } | null; cost: number | null; budget: number | null; cost_per_response: number | null; cost_per_lead: number | null }
/** The broadcasts sent for the campaign. */
function Broadcasts({ campaign }: { campaign: string }) {
  const { option } = useMeta(); const q = useQuery({ queryKey: ['campaign-broadcasts', campaign], queryFn: () => listRecords('broadcast', { filters: [{ field: 'campaign_id', op: 'eq', value: campaign }], pageSize: 100 }) }); const rows = q.data?.records ?? []; if (!rows.length) return null;
  return (
    <Section title="Broadcasts" count={q.data?.total}>
      <DataTable<RecordRow> rowKey="id" size="small" dataSource={rows} opens={{ to: (b) => `/messages/broadcasts?b=${b.id}` }} pagination={{ pageSize: 10, hideOnSinglePage: true }} columns={[
        { title: 'Name', key: 'name', render: (_, b) => <b>{String(b.name)}</b> }, { title: 'Channel', key: 'channel', render: (_, b) => option('message_channel', b.channel)?.label }, { title: 'Status', key: 'status', render: (_, b) => option('broadcast_status', b.status)?.label },
        { title: 'Sent', key: 'sent', align: 'right', render: (_, b) => `${Number(b.sent_count ?? 0).toLocaleString('en-US')} of ${Number(b.total_count ?? 0).toLocaleString('en-US')}` }, { title: 'Date', key: 'date', render: (_, b) => formatDate(b.started_at ?? b.scheduled_at ?? b.created_at) },
      ]} />
    </Section>
  );
}

export function CampaignResults({ campaign }: { campaign: RecordRow }) {
  const { option, can } = useMeta(); const q = useQuery({ queryKey: ['campaign-results', campaign.id, campaign.updated_at], queryFn: () => act<Results>('get_campaign_results', { campaign_id: campaign.id }) }); const r = q.data; const n = (v: number) => v.toLocaleString('en-US'); const o = r?.opportunities;
  if (q.isLoading) return <Skeleton active />; if (!r) return <Nothing title="Results could not load" action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  return (
    <>
      <Section title="Outreach" className="crm-tab"><Facts items={[['People', n(r.people)], ['Reached', r.people ? `${n(r.reached)} (${Math.round((r.reached / r.people) * 100)}%)` : '0'], ['Responses', r.response_rate === null ? n(r.responses) : `${n(r.responses)} (${r.response_rate}%)`], r.leads !== null && ['Leads', n(r.leads)], r.converted !== null && ['Converted leads', n(r.converted)]]} /></Section>
      <Section title="Partners and referrals"><Facts items={[['New partners', n(r.partners)], ['Referrals', r.referrals.count === undefined ? option('referral_volume', r.referrals.band)?.label ?? r.referrals.band : n(r.referrals.count)]]} /></Section>
      {o && <Section title="Opportunities"><Facts items={[['From this campaign', n(o.started)], ['Influenced', n(o.influenced)], ['Open', n(o.open)], ['Closed won', n(o.won)], ['Closed won amount', formatDollars(o.won_amount)]]} /></Section>}
      {can('broadcast.view') && <Broadcasts campaign={campaign.id} />}
      <Section title="Cost"><Facts items={[['Budget', r.budget === null ? '—' : formatDollars(r.budget)], ['Actual cost', r.cost === null ? '—' : formatDollars(r.cost)], r.cost_per_response !== null && ['Cost per response', formatDollars(r.cost_per_response)], r.cost_per_lead !== null && ['Cost per lead', formatDollars(r.cost_per_lead)]]} /></Section>
    </>
  );
}

/** The campaigns of a contact or lead. Nothing stands there for someone who is in none. */
export function CampaignsOf({ object, id }: { object: PersonObject; id: string }) {
  const { can, option } = useMeta(); const q = useQuery({ queryKey: ['campaigns-of', object, id], enabled: can('campaign.view'), queryFn: () => act<{ campaigns: Array<{ campaign_id: string; name: string; status: string }> }>('list_campaigns_of_person', { object, id }) });
  if (!q.data?.campaigns.length) return null;
  return <Side title="Campaigns"><Facts items={q.data.campaigns.map((c) => [<Link key="n" to={recordPath('campaign', c.campaign_id)}>{c.name}</Link>, option('campaign_response', c.status)?.label ?? c.status])} /></Side>;
}

/** For the people chosen in a list. */
export function AddToCampaign({ object, ids, onDone }: { object: PersonObject; ids: string[]; onDone: () => void }) {
  const { can } = useMeta(); const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [form] = Form.useForm<{ campaign_id: string; status: string }>(); const { message } = App.useApp(); const refresh = useRefresh(); const statuses = useStatuses(); if (!can('campaign.edit')) return null;
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true);
    try { message.success(said(await act<Added>('add_campaign_people', { campaign_id: v.campaign_id, object, ids, status: v.status }))); refresh(); setOpen(false); onDone(); }
    catch (e) { form.setFields([{ name: 'campaign_id', errors: [words(e, 'Could not add these people.')] }]); } finally { setBusy(false); }
  };
  return (
    <>
      <Button size="small" onClick={() => setOpen(true)}>Add to campaign</Button>
      <Modal open={open} width={480} title={`Add ${ids.length} to campaign`} onCancel={() => setOpen(false)} okText="Add" okButtonProps={{ loading: busy }} onOk={() => void save()} destroyOnHidden>
        <Form form={form} layout="vertical" preserve={false} initialValues={{ status: 'added' }}>
          <Form.Item name="campaign_id" label="Campaign" rules={[{ required: true, message: 'Campaign is required.' }]}><LookupInput object="campaign" /></Form.Item>
          <Form.Item name="status" label="Status" rules={[{ required: true, message: 'Status is required.' }]}><Select options={statuses} /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}
