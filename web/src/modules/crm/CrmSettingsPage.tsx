// Admin › CRM settings: how fast leads are answered, when partner agreements are renewed, how long closed leads are kept, and who gets the leads.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useUnsavedView } from '../../platform/Views';
import { CrmFrame } from './Frame';
import { Checkbox, App, Button, Form, Input, InputNumber, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { isCompany, useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Nothing, Notice, Page, Section } from '../../ui/Page';
import { MailLoggingRules } from '../messaging/MailLogging';
import { AskAdmin } from '../../platform/denied';
import '../../styles/crm.css';

/** Kept by SupportSync in the server; no setting reaches them (SCRM-187). */
const LOCKED_RULES: Array<[rule: string, source: string]> = [
  ['Reports hide counts of 1 to 10 people.', 'DHCS Data De-Identification Guidelines, version 2.2, December 2022'],
  ['A member’s records leave the agency only with a consent or another legal basis, and each send is logged.', '45 CFR 164.528 and 42 CFR 2.32'],
  ['Texts to people who have not agreed in writing: at most 1 a day and 3 a week.', '47 CFR 64.1200(a)(9)(iv)'],
  ['Campaigns and outreach groups can include leads and contacts, but not members.', 'SupportSync rule'],
];

interface Rule { source?: string | null; priority?: string | null; hours: number | null }
interface Settings { lead_response_hours: number; response_rules: Rule[]; agreement_reminder_days: number; closed_lead_months: number | null; renewal_days?: number | null; referrer_updates?: boolean; intake_email: string | null }
interface Share { user_id: string; name: string; given: number; open: number }

export function CrmSettingsPage() {
  const { can } = useMeta(); const { data, isLoading, refetch } = useQuery({ queryKey: ['crm-settings'], queryFn: () => api<Settings>('/api/actions/get_crm_settings', { json: {} }) });
  if (!can('setup.customize')) return <Page><Nothing title="You cannot open CRM settings"><AskAdmin /></Nothing></Page>;
  if (isLoading) return <Page><Skeleton active /></Page>;
  if (!data) return <Page><Nothing title="CRM settings could not load" action={<Button onClick={() => void refetch()}>Try again</Button>} /></Page>;
  return <SettingsForm start={data} />;
}

function SettingsForm({ start }: { start: Settings }) {
  const { picklist, meta } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const [s, setS] = useState(start); const [changed, setChanged] = useState(false); useUnsavedView(changed); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const shares = useQuery({ queryKey: ['crm-shares'], queryFn: () => api<{ people: Share[] }>('/api/actions/get_lead_distribution', { json: {} }) });
  const set = (patch: Partial<Settings>) => { setS({ ...s, ...patch }); setChanged(true); }; const options = (key: string) => (picklist(key)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const rule = (i: number, patch: Partial<Rule>) => set({ response_rules: s.response_rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const incomplete = s.response_rules.some((r) => (!r.source && !r.priority) || r.hours === null);
  const save = async () => {
    setBusy(true); setProblem(null);
    try { const saved = await api<Settings>('/api/actions/save_crm_settings', { json: s }); setS(saved); setChanged(false); client.setQueryData(['crm-settings'], saved); message.success('CRM settings saved'); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save the settings.'); } finally { setBusy(false); }
  };
  const sources = options('lead_source'); const priorities = options('priority');
  return (
    <CrmFrame actions={changed && <Button type="primary" loading={busy} disabled={incomplete} onClick={() => void save()}>Save settings</Button>}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form layout="vertical">
        <Section title="Response time">
          <Form.Item label="First response to a new lead" htmlFor="hours"><InputNumber id="hours" min={0} max={720} value={s.lead_response_hours} suffix="hours" onChange={(v) => set({ lead_response_hours: v ?? 0 })} /></Form.Item>
          <Form.Item label="Other response times">
            <div className="l-grid l-g8">
              {s.response_rules.map((r, i) => (
                <div key={i} className="crm-rule">
                  <Select aria-label="Source" allowClear placeholder="Any source" value={r.source ?? undefined} options={sources} showSearch={searchBox(sources.length)} onChange={(v) => rule(i, { source: v ?? null })} />
                  <Select aria-label="Priority" allowClear placeholder="Any priority" value={r.priority ?? undefined} options={priorities} showSearch={searchBox(priorities.length)} onChange={(v) => rule(i, { priority: v ?? null })} />
                  <InputNumber aria-label="Hours" min={0} max={720} value={r.hours} suffix="hours" onChange={(v) => rule(i, { hours: v })} />
                  <Button type="text" icon={<Icon name="close" />} aria-label="Remove time" onClick={() => set({ response_rules: s.response_rules.filter((_, j) => j !== i) })} />
                </div>
              ))}
              <div><Button onClick={() => set({ response_rules: [...s.response_rules, { source: null, priority: null, hours: 4 }] })}>Add time</Button></div>
            </div>
          </Form.Item>
        </Section>
        {isCompany(meta) && (
          <Section title="Renewals">
            <Form.Item label="Open the renewal this long before a term ends" htmlFor="renewal"><InputNumber id="renewal" min={1} max={365} value={s.renewal_days ?? null} suffix="days" placeholder="At start" onChange={(v) => set({ renewal_days: v })} /></Form.Item>
          </Section>
        )}
        <Section title="Rules that cannot be turned off">
          <dl className="crm-locked l-m0">
            {LOCKED_RULES.map(([rule, source]) => <div key={rule}><dt>{rule}</dt><dd>{source}</dd></div>)}
          </dl>
        </Section>
        <Section title="Leads by email">
          <Form.Item label="Intake email address" htmlFor="intake"><Input id="intake" className="crm-short" type="email" maxLength={120} placeholder="None" value={s.intake_email ?? ''} onChange={(e) => set({ intake_email: e.target.value.trim() || null })} /></Form.Item>
        </Section>
        <MailLoggingRules />
        <Section title="Partner agreements">
          <Form.Item label="Create a renewal task this long before a BAA or MOU ends" htmlFor="days"><InputNumber id="days" min={1} max={365} value={s.agreement_reminder_days} suffix="days" onChange={(v) => set({ agreement_reminder_days: v ?? 60 })} /></Form.Item>
        </Section>
        <Section title="Closed leads">
          <Form.Item><Checkbox checked={Boolean(s.referrer_updates)} onChange={(e) => set({ referrer_updates: e.target.checked })}>Staff can send referrers the status of their referral</Checkbox></Form.Item>
          <Form.Item label="Personal details of people who did not become members"><Choose label="Personal details" value={s.closed_lead_months === null ? 'keep' : 'remove'} onChange={(v) => set({ closed_lead_months: v === 'keep' ? null : 24 })} options={[{ value: 'keep', label: 'Keep' }, { value: 'remove', label: 'Remove after a time' }]} /></Form.Item>
          {s.closed_lead_months !== null && <Form.Item label="Remove after" htmlFor="months"><InputNumber id="months" min={1} max={240} value={s.closed_lead_months} suffix="months" onChange={(v) => set({ closed_lead_months: v ?? 24 })} /></Form.Item>}
        </Section>
      </Form>
      <Section title="Leads by owner" extra={<Link to="/setup/automation">Assignment rules</Link>}>
        {shares.error ? <Nothing title="Leads by owner could not load" action={<Button onClick={() => void shares.refetch()}>Try again</Button>} /> : (
          <DataTable<Share> opens={{ to: (r) => `/o/lead?f=owner_id:${r.user_id}` }} rowKey="user_id" loading={shares.isLoading} dataSource={shares.data?.people ?? []} pagination={false} cards={['Last 30 days', 'Open']} locale={{ emptyText: <Nothing title="No leads with an owner" /> }}
            columns={[{ title: 'Owner', dataIndex: 'name', render: (v: string) => <b>{v}</b> }, { title: 'Last 30 days', dataIndex: 'given', align: 'right' }, { title: 'Open', dataIndex: 'open', align: 'right' }]} />
        )}
      </Section>
    </CrmFrame>
  );
}
