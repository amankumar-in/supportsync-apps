// Broadcasts: pick who, pick a template, read the report of who will be skipped and why, then send.
import { PlusOutlined, StopOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, DatePicker, Drawer, Empty, Form, Input, InputNumber, Popconfirm, Progress, Radio, Result, Segmented, Select, Space, Statistic, Steps, Table, Tag, Typography } from 'antd';
import type { Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDateTime, agencyDay } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { Filter } from '../../lib/types';
import { FilterBuilder, filterIsComplete } from '../../platform/FilterBuilder';
import { ChannelTag } from './Bits';
import { errorText, useBootstrap } from './data';
import '../../styles/messaging.css';

interface Broadcast { id: string; name: string; status: string; audience: string; channel: string; template_name: string | null; throttle_per_minute: number | null; scheduled_at: string | null; started_at: string | null; finished_at: string | null; total_count: number | null; sent_count: number | null; skipped_count: number | null; failed_count: number | null; created_at: string; created_by_name: string | null }
interface Report {
  total: number; send: number; hold: number; skip: number; languageFallback: number; connected: boolean; simulated: boolean; reasons: Array<{ reason: string; count: number }>;
  sample: Array<{ personId: string; name: string; address: string | null; language: string | null; outcome: 'send' | 'hold' | 'skip'; reasons: string[]; body: string; subject: string | null; fallback: boolean }>;
}
interface Recipient { id: string; name: string | null; address: string | null; language: string | null; status: string; reasons: string[]; body: string | null; send_at: string | null; sent_at: string | null }
const STATUS: Record<string, { label: string; color: string }> = { draft: { label: 'Draft', color: 'default' }, scheduled: { label: 'Scheduled', color: 'gold' }, sending: { label: 'Sending', color: 'processing' }, sent: { label: 'Finished', color: 'success' }, cancelled: { label: 'Stopped', color: 'default' } };
const RECIPIENT: Record<string, { label: string; color: string }> = { pending: { label: 'Waiting its turn', color: 'default' }, queued: { label: 'On its way', color: 'processing' }, sent: { label: 'Sent', color: 'success' }, skipped: { label: 'Skipped', color: 'warning' }, failed: { label: 'Not delivered', color: 'error' } };
const AUDIENCE: Record<string, string> = { member: 'Members', contact: 'Contacts', lead: 'Leads' };

function Wizard({ open, onClose, onStarted }: { open: boolean; onClose: () => void; onStarted: (id: string) => void }) {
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
  const [when, setWhen] = useState<Dayjs | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setStep(0); setFilters([]); setQ(''); setTemplateId(undefined); setName(''); setReport(null); setWhen(null); setThrottle(30); } }, [open]);
  const templates = (boot?.templates ?? []).filter((t) => !t.variant_of_id && t.purpose === 'operational' && (t.channel === 'any' || t.channel === channel));
  const payload = () => ({ name: name || undefined, audience, channel, templateId, filters: filters.filter(filterIsComplete), match, q: q || undefined, throttlePerMinute: throttle, scheduledAt: when ? when.toISOString() : null });
  const check = async () => {
    if (!templateId) { message.warning('Choose a template.'); return; }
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
        {step === 0 && <Button type="primary" onClick={() => setStep(1)}>Next: message</Button>}
        {step === 1 && <Button type="primary" loading={busy} onClick={() => void check()}>Next: check everyone</Button>}
        {step === 2 && report && <Popconfirm title={`Send to ${report.send + report.hold} ${report.send + report.hold === 1 ? 'person' : 'people'}?`} description={report.simulated ? 'Not connected yet: this will be simulated and will not reach anyone.' : report.skip ? `${report.skip} will be skipped.` : undefined} okText={when ? 'Schedule' : 'Send'} onConfirm={() => void start()} disabled={report.send + report.hold === 0}>
          <Button type="primary" loading={busy} disabled={report.send + report.hold === 0}>{when ? 'Schedule' : `Send to ${report.send + report.hold}`}</Button></Popconfirm>}
      </div>}>
      <Steps size="small" current={step} className="ss-gap-bottom" items={[{ title: 'Who' }, { title: 'Message' }, { title: 'Check and send' }]} />
      {step === 0 && (
        <Space orientation="vertical" size="middle" className="ss-full">
          <Form layout="vertical">
            <Form.Item label="Send to"><Segmented value={audience} onChange={(v) => { setAudience(v as typeof audience); setFilters([]); }} options={audiences.map((a) => ({ value: a, label: AUDIENCE[a] }))} /></Form.Item>
            <Form.Item label="By"><Radio.Group value={channel} onChange={(e) => { setChannel(e.target.value); setTemplateId(undefined); }} options={[{ value: 'sms', label: 'Text message' }, { value: 'email', label: 'Email' }]} /></Form.Item>
            <Form.Item label="Audience filter" extra="Leave empty to include everyone you can see. People who have not agreed to this channel are skipped for you.">
              <FilterBuilder object={audience} filters={filters} match={match} onChange={(f, m) => { setFilters(f); setMatch(m); }} />
            </Form.Item>
            <Form.Item label="Search words (optional)"><Input value={q} onChange={(e) => setQ(e.target.value)} allowClear placeholder="For example a city or a last name" /></Form.Item>
          </Form>
          {boot?.connections.filter((c) => c.channel === channel && !c.connected).map((c) => <Alert key={c.channel} type="warning" showIcon title={c.message} />)}
        </Space>
      )}
      {step === 1 && (
        <Form layout="vertical">
          <Form.Item label="Template" required extra={<span>Broadcasts use operational notices only: no health details, nothing about one person. <Link to="/messages/templates">Manage templates</Link></span>}>
            <Select showSearch={{ optionFilterProp: 'label' }} value={templateId} onChange={setTemplateId} placeholder="Choose a template" options={templates.map((t) => ({ value: t.id, label: `${t.name}${t.approved ? '' : ' (not approved)'}` }))} notFoundContent="No operational templates for this channel yet" />
          </Form.Item>
          {templateId && <div className="msg-outside-preview">{templates.find((t) => t.id === templateId)?.body}</div>}
          <Form.Item label="Name of this broadcast" className="ss-gap-top"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="For example: Holiday office hours" /></Form.Item>
          <Space size="middle" wrap className="msg-form-row">
            <Form.Item label="Messages per minute" extra="Sending slowly avoids carrier filtering."><InputNumber min={1} max={600} value={throttle} onChange={(v) => setThrottle(v ?? 30)} /></Form.Item>
            <Form.Item label="When" extra="Leave empty to start now. Quiet hours still apply to each person."><DatePicker showTime={{ format: 'h:mm A', minuteStep: 15 }} format="MMM D, YYYY h:mm A" value={when} onChange={setWhen} disabledDate={(d) => d.isBefore(agencyDay(), 'day')} /></Form.Item>
          </Space>
        </Form>
      )}
      {step === 2 && report && (
        <Space orientation="vertical" size="middle" className="ss-full">
          {report.simulated && <Alert type="warning" showIcon title={`${channel === 'sms' ? 'Texting' : 'Email'} is not connected yet. Sending will be simulated and will not reach anyone.`} />}
          <div className="msg-stats">
            <Statistic title="People on the list" value={report.total} /><Statistic title="Will be sent now" value={report.send} /><Statistic title="Held until quiet hours end" value={report.hold} /><Statistic title="Will be skipped" value={report.skip} />
          </div>
          {report.languageFallback > 0 && <Alert type="info" showIcon title={`${report.languageFallback} ${report.languageFallback === 1 ? 'person gets' : 'people get'} the default language because the template has no version in theirs.`} />}
          {report.reasons.length > 0 && (
            <Card size="small" title="Why people are skipped or held">
              <ul className="msg-reason-counts">{report.reasons.map((r) => <li key={r.reason}><strong>{r.count}</strong><span>{r.reason}</span></li>)}</ul>
            </Card>
          )}
          <Card size="small" title="What people will read (first few)">
            <Table size="small" rowKey="personId" pagination={{ pageSize: 8, hideOnSinglePage: true }} dataSource={report.sample} scroll={{ x: 'max-content' }} columns={[
              { title: 'Person', dataIndex: 'name', render: (v: string, row) => <Space orientation="vertical" size={0}><span>{v}</span><span className="msg-quiet">{row.address ?? 'No address'}</span></Space> },
              { title: 'Result', dataIndex: 'outcome', render: (v: string) => <Tag color={v === 'send' ? 'success' : v === 'hold' ? 'gold' : 'warning'} variant="filled">{v === 'send' ? 'Will send' : v === 'hold' ? 'Held' : 'Skipped'}</Tag> },
              { title: 'Message or reason', render: (_, row) => (row.outcome === 'skip' ? <ul className="msg-reasons msg-reasons-cell">{row.reasons.map((r) => <li key={r}>{r}</li>)}</ul> : <span className="msg-cell-body msg-cell-body-wide">{row.subject ? <strong>{row.subject}: </strong> : null}{row.body}</span>) },
            ]} />
          </Card>
          <Typography.Text type="secondary">Every person is checked again at the moment their message leaves, so a change of mind or a STOP reply in the meantime is respected.</Typography.Text>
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
          <Space wrap><Tag color={STATUS[b.status]?.color}>{STATUS[b.status]?.label ?? b.status}</Tag><ChannelTag channel={b.channel} /><span className="msg-quiet">{AUDIENCE[b.audience]} · template “{b.template_name}” · {b.created_by_name ?? ''} · {formatDateTime(b.created_at)}</span></Space>
          {b.status === 'scheduled' && b.scheduled_at && <Alert type="info" showIcon title={`Starts ${formatDateTime(b.scheduled_at)}`} />}
          <Progress percent={total ? Math.round((done / total) * 100) : 0} status={b.status === 'sending' ? 'active' : undefined} />
          <div className="msg-stats"><Statistic title="People" value={total} /><Statistic title="Sent" value={Number(b.sent_count ?? 0)} /><Statistic title="Skipped" value={Number(b.skipped_count ?? 0)} /><Statistic title="Not delivered" value={Number(b.failed_count ?? 0)} /></div>
          {(data?.reasons.length ?? 0) > 0 && <Card size="small" title="Why people were skipped"><ul className="msg-reason-counts">{data!.reasons.map((r) => <li key={r.reason}><strong>{r.count}</strong><span>{r.reason}</span></li>)}</ul></Card>}
          <Segmented value={status} onChange={(v) => setStatus(String(v))} options={[{ value: 'all', label: 'Everyone' }, { value: 'sent', label: 'Sent' }, { value: 'skipped', label: 'Skipped' }, { value: 'failed', label: 'Not delivered' }, { value: 'pending', label: 'Waiting' }]} />
          <Table<Recipient> size="small" rowKey="id" loading={isLoading} dataSource={data?.recipients ?? []} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nobody in this group" /> }} columns={[
            { title: 'Person', dataIndex: 'name', render: (v: string | null, row) => <Space orientation="vertical" size={0}><span>{v ?? 'No name'}</span><span className="msg-quiet">{row.address ?? ''}</span></Space> },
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
  const [creating, setCreating] = useState(false);
  const openId = params.get('b');
  const list = useQuery({ queryKey: ['messaging', 'broadcasts'], queryFn: () => api<{ broadcasts: Broadcast[] }>('/api/messaging/broadcasts'), refetchInterval: 10_000, enabled: can('broadcast.view') });
  if (!can('broadcast.view')) return <Result status="403" title="Your role cannot open broadcasts" extra={<Link to="/"><Button type="primary">Go home</Button></Link>} />;
  const open = (id: string | null) => { const p = new URLSearchParams(params); if (id) p.set('b', id); else p.delete('b'); setParams(p); };
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div><Typography.Title level={3} className="ss-page-title">Broadcasts</Typography.Title><Typography.Text type="secondary">Send one operational notice to a list of members, contacts or leads. Everyone is checked against the sending rules first.</Typography.Text></div>
        {can('broadcast.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>New broadcast</Button>}
      </header>
      <Card>
        <Table<Broadcast> rowKey="id" loading={list.isLoading} dataSource={list.data?.broadcasts ?? []} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
          locale={{ emptyText: list.error ? <Result status="warning" title="Broadcasts could not be loaded" subTitle={errorText(list.error)} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No broadcasts yet">{can('broadcast.create') && <Button type="primary" onClick={() => setCreating(true)}>Create the first broadcast</Button>}</Empty> }}
          columns={[
            { title: 'Broadcast', dataIndex: 'name', render: (v: string, row) => <Button type="link" className="msg-cell-link" onClick={() => open(row.id)}>{v}</Button> },
            { title: 'Status', dataIndex: 'status', render: (v: string) => <Tag color={STATUS[v]?.color}>{STATUS[v]?.label ?? v}</Tag> },
            { title: 'To', dataIndex: 'audience', render: (v: string) => AUDIENCE[v] ?? v },
            { title: 'By', dataIndex: 'channel', render: (v: string) => <ChannelTag channel={v} /> },
            { title: 'People', dataIndex: 'total_count', align: 'right' }, { title: 'Sent', dataIndex: 'sent_count', align: 'right' }, { title: 'Skipped', dataIndex: 'skipped_count', align: 'right' }, { title: 'Not delivered', dataIndex: 'failed_count', align: 'right' },
            { title: 'Started by', dataIndex: 'created_by_name' }, { title: 'Created', dataIndex: 'created_at', render: (v: string) => formatDateTime(v) },
          ]} />
      </Card>
      <Wizard open={creating} onClose={() => setCreating(false)} onStarted={(id) => { void list.refetch(); open(id); }} />
      <Results id={openId} onClose={() => open(null)} />
    </div>
  );
}
