// Broadcasts: pick who, pick a template, read the report of who will be skipped and why, then send.
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { PlusOutlined, StopOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Drawer, Empty, Form, Input, InputNumber, Popconfirm, Progress, Radio, Result, Segmented, Select, Space, Statistic, Steps, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDateTime, agencyDay } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { Filter } from '../../lib/types';
import { FilterBuilder, filterIsComplete } from '../../platform/FilterBuilder';
import { ChannelTag } from './Bits';
import { errorText, useBootstrap } from './data';
import { DataTable } from '../../platform/DataTable';
import '../../styles/messaging.css';

interface Broadcast { id: string; name: string; status: string; audience: string; channel: string; template_name: string | null; throttle_per_minute: number | null; scheduled_at: string | null; started_at: string | null; finished_at: string | null; total_count: number | null; sent_count: number | null; skipped_count: number | null; failed_count: number | null; created_at: string; created_by_name: string | null; campaign_id?: string | null; campaign_name?: string | null }
interface Report {
  total: number; send: number; hold: number; skip: number; languageFallback: number; connected: boolean; simulated: boolean; reasons: Array<{ reason: string; count: number }>;
  sample: Array<{ personId: string; name: string; address: string | null; language: string | null; outcome: 'send' | 'hold' | 'skip'; reasons: string[]; body: string; subject: string | null; fallback: boolean }>;
}
interface Recipient { id: string; name: string | null; address: string | null; language: string | null; status: string; reasons: string[]; body: string | null; send_at: string | null; sent_at: string | null }
const STATUS: Record<string, { label: string; color: string }> = { draft: { label: 'Draft', color: 'default' }, scheduled: { label: 'Scheduled', color: 'gold' }, sending: { label: 'Sending', color: 'processing' }, sent: { label: 'Finished', color: 'success' }, cancelled: { label: 'Stopped', color: 'default' } };
const RECIPIENT: Record<string, { label: string; color: string }> = { pending: { label: 'Pending', color: 'default' }, queued: { label: 'Queued', color: 'processing' }, sent: { label: 'Sent', color: 'success' }, skipped: { label: 'Skipped', color: 'warning' }, failed: { label: 'Not delivered', color: 'error' } };
const AUDIENCE: Record<string, string> = { member: 'Members', contact: 'Contacts', lead: 'Leads' };

/** People chosen in a list. */
interface People { object: 'member' | 'contact' | 'lead'; ids: string[] }
function Wizard({ open, group, campaign, people, onClose, onStarted }: { open: boolean; people?: People | null; /** A member group to start with. */ group?: string | null; /** A campaign to start with: its leads or contacts, and the broadcast counts for it. */ campaign?: string | null; onClose: () => void; onStarted: (id: string) => void }) {
  const { message } = App.useApp();
  const { can } = useMeta();
  const { data: boot } = useBootstrap();
  const [step, setStep] = useState(0);
  const [audience, setAudience] = useState<'member' | 'contact' | 'lead'>('member');
  const [channel, setChannel] = useState<'sms' | 'email'>('sms');
  const [filters, setFilters] = useState<Filter[]>([]);
  const [match, setMatch] = useState<'and' | 'or'>('and');
  const [q, setQ] = useState('');
  const [templateId, setTemplateId] = useState<string | undefined>();
  const [name, setName] = useState('');
  const [throttle, setThrottle] = useState(30);
  const [when, setWhen] = useState<string | null>(null);
  const [campaignId, setCampaignId] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setStep(0); setAudience('member'); setFilters(group ? [{ field: 'member_group', op: 'in', value: [group] }] : []); setQ(''); setTemplateId(undefined); setName(''); setReport(null); setWhen(null); setThrottle(30); setCampaignId(campaign ?? null); if (campaign && !group) { setAudience(can('lead.view') ? 'lead' : 'contact'); setFilters(ofCampaign(can('lead.view') ? 'lead' : 'contact', campaign)); } if (people) { setAudience(people.object); setChannel('email'); } } }, [open, group, campaign, people]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The people of the campaign. Members are in none. */
  function ofCampaign(list: string, id: string | null | undefined): Filter[] { return id && list !== 'member' ? [{ field: 'campaign_member', op: 'in', value: [id] }] : []; }
  const templates = (boot?.templates ?? []).filter((t) => !t.variant_of_id && t.purpose === 'operational' && (t.channel === 'any' || t.channel === channel));
  const payload = () => ({ name: name || undefined, audience, channel, templateId, filters: people ? [{ field: 'id', op: 'in', value: people.ids }] : filters.filter(filterIsComplete), match, q: q || undefined, throttlePerMinute: throttle, scheduledAt: when, campaignId });
  const check = async () => {
    if (!templateId) { message.warning('Select a template.'); return; }
    setBusy(true);
    try { setReport(await api<Report>('/api/messaging/broadcasts/preview', { json: payload() })); setStep(2); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  const start = async () => {
    setBusy(true);
    try { const r = await api<{ id: string }>('/api/messaging/broadcasts', { json: payload() }); message.success(when ? 'Broadcast scheduled' : 'Broadcast started'); onStarted(r.id); onClose(); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  const audiences = (['member', 'contact', 'lead'] as const).filter((a) => can(`${a}.view`));
  return (
    <Drawer title="New broadcast" open={open} onClose={onClose} size="large" destroyOnHidden className="msg-wizard"
      footer={<div className="ss-drawer-footer">
        {step > 0 && <Button onClick={() => setStep(step - 1)}>Back</Button>}
        {step === 0 && <Button type="primary" onClick={() => setStep(1)}>Next</Button>}
        {step === 1 && <Button type="primary" loading={busy} onClick={() => void check()}>Next</Button>}
        {step === 2 && report && <Popconfirm title={`Send to ${report.send + report.hold} ${report.send + report.hold === 1 ? 'person' : 'people'}?`} description={report.simulated ? 'Not connected yet: this will be simulated and will not reach anyone.' : report.skip ? `${report.skip} will be skipped.` : undefined} okText={when ? 'Schedule' : 'Send'} onConfirm={() => void start()} disabled={report.send + report.hold === 0}>
          <Button type="primary" loading={busy} disabled={report.send + report.hold === 0}>{when ? 'Schedule' : `Send to ${report.send + report.hold}`}</Button></Popconfirm>}
      </div>}>
      <Steps size="small" current={step} className="ss-gap-bottom" items={[{ title: 'Who' }, { title: 'Message' }, { title: 'Check and send' }]} />
      {step === 0 && (
        <Space orientation="vertical" size="middle" className="ss-full">
          <Form layout="vertical">
            {people ? <Form.Item label="Audience" required>{people.ids.length.toLocaleString('en-US')} selected {people.ids.length === 1 ? people.object : AUDIENCE[people.object]?.toLowerCase()}</Form.Item> : <Form.Item label="Audience"><Segmented value={audience} onChange={(v) => { setAudience(v as typeof audience); setFilters(ofCampaign(String(v), campaign)); }} options={audiences.map((a) => ({ value: a, label: AUDIENCE[a] }))} /></Form.Item>}
            <Form.Item label="Channel"><Radio.Group value={channel} onChange={(e) => { setChannel(e.target.value); setTemplateId(undefined); }} options={[{ value: 'sms', label: 'Text message' }, { value: 'email', label: 'Email' }]} /></Form.Item>
            {!people && <><Form.Item label="Filter" extra="People who haven’t agreed to this channel are skipped.">
              <FilterBuilder object={audience} filters={filters} match={match} onChange={(f, m) => { setFilters(f); setMatch(m); }} />
            </Form.Item>
            <Form.Item label="Search"><Input value={q} onChange={(e) => setQ(e.target.value)} allowClear placeholder="City or last name" /></Form.Item></>}
          </Form>
          {boot?.connections.filter((c) => c.channel === channel && !c.connected).map((c) => <Alert key={c.channel} type="warning" showIcon title={c.message} />)}
        </Space>
      )}
      {step === 1 && (
        <Form layout="vertical">
          <Form.Item label="Template" required extra={<span>Operational notices only. No health details. <Link to="/messages/templates">Manage templates</Link></span>}>
            <Select showSearch={{ optionFilterProp: 'label' }} value={templateId} onChange={setTemplateId} placeholder="Select template" options={templates.map((t) => ({ value: t.id, label: `${t.name}${t.approved ? '' : ' (not approved)'}` }))} notFoundContent="No templates" />
          </Form.Item>
          {templateId && <div className="msg-outside-preview">{templates.find((t) => t.id === templateId)?.body}</div>}
          <Form.Item label="Name" className="ss-gap-top"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Holiday office hours" /></Form.Item>
          {can('campaign.view') && <Form.Item label="Campaign (optional)"><LookupInput object="campaign" value={campaignId ?? undefined} onChange={(v) => setCampaignId((v as string | null) ?? null)} /></Form.Item>}
          <Space size="middle" wrap className="msg-form-row">
            <Form.Item label="Send rate (per minute)"><InputNumber min={1} max={600} value={throttle} onChange={(v) => setThrottle(v ?? 30)} /></Form.Item>
            <Form.Item label="Send time" extra="Leave empty to send now. Quiet hours still apply."><DateInput showTime value={when ?? undefined} onChange={setWhen} disabledDate={(d) => d.isBefore(agencyDay(), 'day')} /></Form.Item>
          </Space>
        </Form>
      )}
      {step === 2 && report && (
        <Space orientation="vertical" size="middle" className="ss-full">
          {report.simulated && <Alert type="warning" showIcon title={`${channel === 'sms' ? 'Texting' : 'Email'} is not connected. Messages are simulated and reach no one.`} />}
          <div className="msg-stats">
            <Statistic title="Recipients" value={report.total} /><Statistic title="Sending now" value={report.send} /><Statistic title="Held (quiet hours)" value={report.hold} /><Statistic title="Skipped" value={report.skip} />
          </div>
          {report.languageFallback > 0 && <Alert type="info" showIcon title={`${report.languageFallback} ${report.languageFallback === 1 ? 'recipient gets' : 'recipients get'} the default language (no template version in theirs)`} />}
          {report.reasons.length > 0 && (
            <Card size="small" title="Skipped and held">
              <ul className="msg-reason-counts">{report.reasons.map((r) => <li key={r.reason}><strong>{r.count}</strong><span>{r.reason}</span></li>)}</ul>
            </Card>
          )}
          <Card size="small" title="Message preview">
            <DataTable opens={null} size="small" rowKey="personId" pagination={{ pageSize: 8, hideOnSinglePage: true }} dataSource={report.sample} scroll={{ x: 'max-content' }} columns={[
              { title: 'Recipient', dataIndex: 'name', render: (v: string, row) => <Space orientation="vertical" size={0}><span>{v}</span><span className="msg-quiet">{row.address ?? 'No address'}</span></Space> },
              { title: 'Result', dataIndex: 'outcome', render: (v: string) => <Tag color={v === 'send' ? 'success' : v === 'hold' ? 'gold' : 'warning'} variant="filled">{v === 'send' ? 'Will send' : v === 'hold' ? 'Held' : 'Skipped'}</Tag> },
              { title: 'Message or reason', render: (_, row) => (row.outcome === 'skip' ? <ul className="msg-reasons msg-reasons-cell">{row.reasons.map((r) => <li key={r}>{r}</li>)}</ul> : <span className="msg-cell-body msg-cell-body-wide">{row.subject ? <strong>{row.subject}: </strong> : null}{row.body}</span>) },
            ]} />
          </Card>
        </Space>
      )}
    </Drawer>
  );
}

function Results({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { message } = App.useApp();
  const { can } = useMeta();
  const [status, setStatus] = useState<string>('all');
  const { data, refetch, isLoading } = useQuery({ queryKey: ['messaging', 'broadcast', id, status], enabled: Boolean(id), refetchInterval: 5000, queryFn: () => api<{ broadcast: Broadcast; recipients: Recipient[]; reasons: Array<{ reason: string; count: number }> }>(`/api/messaging/broadcasts/${id}${status === 'all' ? '' : `?status=${status}`}`) });
  const b = data?.broadcast;
  const total = Number(b?.total_count ?? 0); const done = Number(b?.sent_count ?? 0) + Number(b?.skipped_count ?? 0) + Number(b?.failed_count ?? 0);
  const stop = async () => { try { await api(`/api/messaging/broadcasts/${id}/cancel`, { json: {} }); message.success('Broadcast stopped'); await refetch(); } catch (e) { message.error(errorText(e)); } };
  return (
    <Drawer title={b?.name ?? 'Broadcast'} open={Boolean(id)} onClose={onClose} size="large" destroyOnHidden
      extra={b && (b.status === 'sending' || b.status === 'scheduled') && can('broadcast.edit') ? <Popconfirm title="Stop this broadcast?" description="Messages that have not gone yet will not be sent." okText="Stop" onConfirm={() => void stop()}><Button danger icon={<StopOutlined />}>Stop</Button></Popconfirm> : null}>
      {b && (
        <Space orientation="vertical" size="middle" className="ss-full">
          <Space wrap><Tag color={STATUS[b.status]?.color}>{STATUS[b.status]?.label ?? b.status}</Tag><ChannelTag channel={b.channel} /><span className="msg-quiet">{AUDIENCE[b.audience]} · template “{b.template_name}” · {b.created_by_name ?? ''} · {formatDateTime(b.created_at)}</span>{b.campaign_name && b.campaign_id && <Link to={`/o/campaign/${b.campaign_id}`}>{b.campaign_name}</Link>}</Space>
          {b.status === 'scheduled' && b.scheduled_at && <Alert type="info" showIcon title={`Starts ${formatDateTime(b.scheduled_at)}`} />}
          <Progress percent={total ? Math.round((done / total) * 100) : 0} status={b.status === 'sending' ? 'active' : undefined} />
          <div className="msg-stats"><Statistic title="Recipients" value={total} /><Statistic title="Sent" value={Number(b.sent_count ?? 0)} /><Statistic title="Skipped" value={Number(b.skipped_count ?? 0)} /><Statistic title="Not delivered" value={Number(b.failed_count ?? 0)} /></div>
          {(data?.reasons.length ?? 0) > 0 && <Card size="small" title="Skipped"><ul className="msg-reason-counts">{data!.reasons.map((r) => <li key={r.reason}><strong>{r.count}</strong><span>{r.reason}</span></li>)}</ul></Card>}
          <Segmented value={status} onChange={(v) => setStatus(String(v))} options={[{ value: 'all', label: 'All' }, { value: 'sent', label: 'Sent' }, { value: 'skipped', label: 'Skipped' }, { value: 'failed', label: 'Not delivered' }, { value: 'pending', label: 'Pending' }]} />
          <DataTable<Recipient> opens={null} size="small" rowKey="id" loading={isLoading} dataSource={data?.recipients ?? []} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No recipients" /> }} columns={[
            { title: 'Recipient', dataIndex: 'name', render: (v: string | null, row) => <Space orientation="vertical" size={0}><span>{v ?? 'No name'}</span><span className="msg-quiet">{row.address ?? ''}</span></Space> },
            { title: 'Result', dataIndex: 'status', render: (v: string, row) => <Space orientation="vertical" size={0}><Tag color={RECIPIENT[v]?.color} variant="filled">{RECIPIENT[v]?.label ?? v}</Tag>{row.sent_at ? <span className="msg-quiet">{formatDateTime(row.sent_at)}</span> : row.send_at ? <span className="msg-quiet">Held until {formatDateTime(row.send_at)}</span> : null}</Space> },
            { title: 'Message or reason', render: (_, row) => (row.status === 'skipped' || row.status === 'failed' ? <ul className="msg-reasons msg-reasons-cell">{row.reasons.map((r) => <li key={r}>{r}</li>)}</ul> : <span className="msg-cell-body msg-cell-body-wide">{row.body}</span>) },
          ]} />
        </Space>
      )}
    </Drawer>
  );
}

export function BroadcastsPage() {
  const { can } = useMeta();
  const [params, setParams] = useSearchParams();
  const [people, setPeople] = useState<People | null>((useLocation().state as { people?: People } | null)?.people ?? null);
  const [creating, setCreating] = useState(Boolean(params.get('group')) || params.get('new') === '1');
  const openId = params.get('b');
  const list = useQuery({ queryKey: ['messaging', 'broadcasts'], queryFn: () => api<{ broadcasts: Broadcast[] }>('/api/messaging/broadcasts'), refetchInterval: 10_000, enabled: can('broadcast.view') });
  if (!can('broadcast.view')) return <Result status="403" title="You don’t have access to broadcasts" extra={<Link to="/"><Button type="primary">Home</Button></Link>} />;
  const open = (id: string | null) => { const p = new URLSearchParams(params); if (id) p.set('b', id); else p.delete('b'); setParams(p); };
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div><Typography.Title level={3} className="ss-page-title">Broadcasts</Typography.Title></div>
        {can('broadcast.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>New broadcast</Button>}
      </header>
      <Card>
        <DataTable<Broadcast> opens={{ run: (row) => open(row.id), to: (row) => `/messages/broadcasts?b=${row.id}` }} rowKey="id" loading={list.isLoading} dataSource={list.data?.broadcasts ?? []} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
          locale={{ emptyText: list.error ? <Result status="warning" title="Could not load broadcasts" subTitle={errorText(list.error)} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No broadcasts yet">{can('broadcast.create') && <Button type="primary" onClick={() => setCreating(true)}>New broadcast</Button>}</Empty> }}
          columns={[
            { title: 'Broadcast', dataIndex: 'name', render: (v: string, row) => <Button type="link" className="msg-cell-link" onClick={() => open(row.id)}>{v}</Button> },
            { title: 'Status', dataIndex: 'status', render: (v: string) => <Tag color={STATUS[v]?.color}>{STATUS[v]?.label ?? v}</Tag> },
            { title: 'Audience', dataIndex: 'audience', render: (v: string) => AUDIENCE[v] ?? v },
            { title: 'Channel', dataIndex: 'channel', render: (v: string) => <ChannelTag channel={v} /> },
            { title: 'Recipients', dataIndex: 'total_count', align: 'right' }, { title: 'Sent', dataIndex: 'sent_count', align: 'right' }, { title: 'Skipped', dataIndex: 'skipped_count', align: 'right' }, { title: 'Not delivered', dataIndex: 'failed_count', align: 'right' },
            { title: 'Created by', dataIndex: 'created_by_name' }, { title: 'Created', dataIndex: 'created_at', render: (v: string) => formatDateTime(v) },
          ]} />
      </Card>
      <Wizard open={creating} people={people} group={params.get('group')} campaign={params.get('campaign')} onClose={() => { setCreating(false); const p = new URLSearchParams(params); for (const k of ['new', 'group', 'campaign']) p.delete(k); setParams(p, { replace: true }); setPeople(null); }} onStarted={(id) => { void list.refetch(); open(id); }} />
      <Results id={openId} onClose={() => open(null)} />
    </div>
  );
}
