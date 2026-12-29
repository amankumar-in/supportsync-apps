// A new broadcast in three steps: who, the message, and a check that says how many get it and why others do not. Precedent: the broadcast composer of a business messaging platform (audience, content, review).
import { useQuery } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, InputNumber, Select, Steps } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { listRecords } from '../../lib/records';
import { agencyDay, formatNumber } from '../../lib/format';
import { SYSTEM_FIELDS, useMeta } from '../../lib/meta';
import type { Filter, RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { FilterBuilder, filterIsComplete } from '../../platform/FilterBuilder';
import { Choose, searchBox } from '../../ui/Choose';
import { Facts, Notice, Section, Status } from '../../ui/Page';
import { AUDIENCE, people, words, type Audience, type Picked, type Report } from './broadcasts';
import { errorText, useBootstrap } from './data';
import { Letter, ShownWords } from './Words';

export function BroadcastForm({ picked, group, campaign, onClose, onStarted }: { /** People or organizations ticked in a list: they are the audience, as they are. */ picked?: Picked | null; /** A group to start with. */ group?: string | null; /** A campaign to start with: its people, and the broadcast counts for it. */ campaign?: string | null; onClose: () => void; onStarted: (id: string) => void }) {
  const { message, modal } = App.useApp(); const { can, object: objectOf } = useMeta(); const { data: boot } = useBootstrap(); const asked = useQuery({ queryKey: ['record', 'member_group', group], enabled: Boolean(group), queryFn: () => api<RecordRow>(`/api/o/member_group/${group}`) });
  const allowed = boot?.settings.broadcastTo ?? []; const audiences = (['contact', 'organization', 'member', 'lead'] as const).filter((a) => can(`${a}.view`) && (a === 'contact' || a === 'organization' || allowed.includes(a)));
  /** The people of the campaign, for a list that can be filtered by it. */
  const ofCampaign = (a: Audience): Filter[] => { if (!campaign || !['contact', 'lead'].includes(a)) return []; if (SYSTEM_FIELDS.campaign_member) return [{ field: 'campaign_member', op: 'in', value: [campaign] }]; return objectOf(a)?.fields.some((f) => f.key === 'campaign_id') ? [{ field: 'campaign_id', op: 'in', value: [campaign] }] : []; };
  const groupOf = group ? (String(asked.data?.of_object ?? 'member') as Audience) : null; const [chosen, setChosen] = useState<Audience | null>(null); const audience: Audience = picked?.object ?? chosen ?? groupOf ?? audiences[0] ?? 'contact'; const [own, setOwn] = useState<Filter[] | null>(null);
  const filters = picked ? [{ field: 'id', op: 'in' as const, value: picked.ids }] : own ?? (group && audience === groupOf ? [{ field: 'member_group', op: 'in' as const, value: [group] }] : ofCampaign(audience)); const [match, setMatch] = useState<'and' | 'or'>('and'); const byHand = Boolean(picked && (audience === 'member' || audience === 'lead')); const closed = byHand || !audiences.includes(audience);
  const [step, setStep] = useState(0); const [channel, setChannel] = useState<'sms' | 'email'>('email'); const [templateId, setTemplateId] = useState<string>(); const [name, setName] = useState(''); const [rate, setRate] = useState(30); const [when, setWhen] = useState<string | null>(null); const [campaignId, setCampaignId] = useState<string | null>(campaign ?? null);
  const [report, setReport] = useState<Report | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [tried, setTried] = useState(false);
  const templates = (boot?.templates ?? []).filter((t) => !t.variant_of_id && t.purpose === 'operational' && t.approved && t.scope !== 'personal' && !t.used_for && (t.channel === 'any' || t.channel === channel)); const template = templates.find((t) => t.id === templateId);
  const link = boot?.connections.find((c) => c.channel === channel); const payload = () => ({ name: name.trim() || undefined, audience, channel, templateId, filters: filters.filter(filterIsComplete), match, throttlePerMinute: rate, scheduledAt: when, campaignId });
  const check = async () => { setTried(true); if (!template) return; setBusy(true); setProblem(null); try { setReport(await api<Report>('/api/messaging/broadcasts/preview', { json: payload() })); setStep(2); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  const go = async () => { setBusy(true); setProblem(null); try { const r = await api<{ id: string }>('/api/messaging/broadcasts', { json: payload() }); void message.success(when ? 'Broadcast scheduled' : 'Broadcast started'); onStarted(r.id); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  const reach = report ? report.send + report.hold : 0;
  // How many the filters find, told while they are chosen. A filter without its value is never left out: it would reach more people than meant.
  const unfinished = !picked && !filters.every(filterIsComplete); const ready = filters.filter(filterIsComplete);
  const found = useQuery({ queryKey: ['broadcast-find', audience, ready, match], enabled: step === 0 && !closed && !picked && !unfinished, queryFn: () => listRecords(audience, { filters: ready, match, pageSize: 1 }) });
  const next = () => { if (unfinished) setTried(true); else { setTried(false); setStep(1); } };
  const send = () => modal.confirm({ title: `${when ? 'Schedule for' : 'Send to'} ${people(reach)}?`, content: report!.simulated ? 'Not connected: nothing is sent.' : 'Sent messages can’t be recalled.', okText: when ? 'Schedule' : 'Send', onOk: go });
  const close = () => { if (step > 0 || own) modal.confirm({ title: 'Discard this broadcast?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  return (
    <Drawer open size={step === 2 ? 960 : 720} className="ss-form-drawer" title="New broadcast" onClose={close} footer={<div className="ss-drawer-footer">
      <Button onClick={close}>Cancel</Button>{step > 0 && <Button onClick={() => { setProblem(null); setStep(step - 1); }}>Back</Button>}
      {step === 0 && <Button type="primary" disabled={closed} onClick={next}>Next: Message</Button>}{step === 1 && <Button type="primary" loading={busy} onClick={() => void check()}>Next: Review</Button>}{step === 2 && <Button type="primary" loading={busy} disabled={!reach} onClick={send}>{when ? 'Schedule' : `Send to ${people(reach)}`}</Button>}
    </div>}>
      <Steps size="small" responsive={false} current={step} className="ss-gap-bottom" items={[{ title: 'Recipients' }, { title: 'Message' }, { title: 'Review' }]} />
      <Notice of={[problem && { tone: 'bad', title: problem }, step === 0 && byHand && { tone: 'warn', title: `Select ${AUDIENCE[audience]!.toLowerCase()} using broadcast filters`, why: 'People picked in a list may have been found by health or coverage details.' }, step === 0 && closed && !byHand && { tone: 'warn', title: `Broadcasts to ${AUDIENCE[audience]!.toLowerCase()} are off for your agency`, action: can('setup.integrations') && <Link to="/setup/messaging?tab=rules">Sending rules</Link> },
        step > 0 && link && !link.connected && { tone: link.mode === 'simulator' ? 'info' : 'warn', title: link.mode === 'simulator' ? 'Not connected: nothing is sent' : `${channel === 'sms' ? 'Texting' : 'Email'} is not connected` }]} />
      {step === 0 && picked && !byHand && <Facts items={[['Audience', `${formatNumber(picked.ids.length)} ${AUDIENCE[audience]!.toLowerCase()} from your list`]]} />}
      {step === 0 && !picked && <Form layout="vertical" requiredMark="optional">
        <Form.Item label="Audience" required><Choose view value={audience} onChange={(a) => { setChosen(a); setOwn(null); }} options={(audiences.includes(audience) ? audiences : [...audiences, audience]).map((a) => ({ value: a, label: AUDIENCE[a]!, disabled: !audiences.includes(a) }))} /></Form.Item>
        <Form.Item label="Filters" required extra={audience === 'organization' ? 'The primary contact of each organization.' : undefined}><FilterBuilder mustFill={tried} object={audience} only={boot?.broadcastFields[audience]} filters={filters} match={match} onChange={(f, m) => { setOwn(f); setMatch(m); }} />{!closed && <p className="msg-quiet" role="status">{unfinished ? 'Finish each filter to see how many it finds.' : found.data ? <><b className="msg-found">{`${formatNumber(found.data.total)} ${found.data.total === 1 ? AUDIENCE[audience]!.toLowerCase().replace(/s$/, '') : AUDIENCE[audience]!.toLowerCase()}`}</b>{filters.length ? ` match${found.data.total === 1 ? 'es' : ''}` : ', everyone you have access to'}</> : found.isError ? errorText(found.error) : 'Counting…'}</p>}</Form.Item>
      </Form>}
      {step === 1 && <Form layout="vertical" requiredMark="optional">
        <Form.Item label="Send as" required><Choose view value={channel} onChange={(c) => { setChannel(c); setTemplateId(undefined); }} options={[{ value: 'email', label: 'Email' }, { value: 'sms', label: 'Text message' }]} /></Form.Item>
        <Form.Item label="Template" required validateStatus={tried && !template ? 'error' : undefined} help={tried && !template ? 'Template is required.' : undefined} extra={<Link to="/messages/templates" target="_blank">Message templates</Link>}><Select showSearch={searchBox(templates.length)} value={templateId} onChange={setTemplateId} placeholder="Select" options={templates.map((t) => ({ value: t.id, label: t.name }))} notFoundContent="No approved template for an operational notice" /></Form.Item>
        {template && <Form.Item><Letter channel={channel} subject={template.subject && channel === 'email' && <ShownWords text={template.subject} fields={boot!.mergeFields} />}><ShownWords text={template.body} fields={boot!.mergeFields} /></Letter></Form.Item>}
        <Form.Item label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Holiday office hours" /></Form.Item>
        {can('campaign.view') && <Form.Item label="Campaign"><LookupInput object="campaign" value={campaignId ?? undefined} onChange={(v) => setCampaignId((v as string | null) ?? null)} /></Form.Item>}
        <div className="msg-pair"><Form.Item label="Send at" extra="Leave blank to send now. Quiet hours still apply."><DateInput showTime value={when ?? undefined} onChange={setWhen} disabledDate={(d) => d.isBefore(agencyDay(), 'day')} /></Form.Item><Form.Item label="Messages per minute" required><InputNumber min={1} max={600} precision={0} value={rate} onChange={(v) => setRate(v ?? 30)} className="ss-full" /></Form.Item></div>
      </Form>}
      {step === 2 && report && <>
        <Facts items={[[when ? 'Will receive' : 'Receive now', people(report.send)], report.hold > 0 && ['Delayed by quiet hours', people(report.hold)], report.skip > 0 && ['Skipped', people(report.skip)], report.noContact > 0 && ['No primary contact', `${report.noContact} ${report.noContact === 1 ? 'organization' : 'organizations'}`], report.languageFallback > 0 && ['No version in their language', people(report.languageFallback)]]} />
        {report.reasons.length > 0 && <Section title="Reason skipped or delayed"><ul className="msg-reason-counts l-list l-grid l-g6">{report.reasons.map((r) => <li key={r.reason}><strong>{r.count}</strong><span>{r.reason}</span></li>)}</ul></Section>}
        <Section title={report.total > report.sample.length ? `First ${report.sample.length} of ${report.total}` : 'Recipients'}>
          <DataTable opens={null} rowKey="personId" pagination={{ pageSize: 10, hideOnSinglePage: true }} dataSource={report.sample} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No recipients match these filters' }} columns={[
            { title: 'Recipient', dataIndex: 'name', render: (v: string, r) => <><strong>{v}</strong><div className="msg-quiet">{r.address ?? 'Nothing on file'}</div></> }, { title: 'Result', dataIndex: 'outcome', render: (v: string) => <Status tone={v === 'send' ? 'good' : v === 'hold' ? 'info' : 'warn'}>{v === 'send' ? 'Will receive' : v === 'hold' ? 'Later' : 'Skipped'}</Status> },
            { title: 'Message or reason', render: (_, r) => <div className="msg-cell-body-wide">{r.outcome === 'skip' ? r.reasons[0] : <>{r.subject && <b>{r.subject}. </b>}{words(r.body)}</>}</div> },
          ]} />
        </Section>
      </>}
    </Drawer>
  );
}
