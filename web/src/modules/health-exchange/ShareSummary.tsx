// Sends the member's health summary: who gets it, which parts, and every entry with the sharing check's answer beside it. What may not
// go is left out. Precedent: Epic Release of Information, with the consent check in front of it.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, Radio, Select, Skeleton, Space } from 'antd';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api, ApiError, download } from '../../lib/api';
import { formatDate, formatPhone } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { DateInput, LookupInput, PicklistInput } from '../../platform/FieldInput';
import { recordPath } from '../../platform/FieldValue';
import { Facts, Notice, Status } from '../../ui/Page';
import { useRoutesOf } from '../clinical/referrals/data';
import { KINDS, type Preview, type PreviewEntry } from './types';
import '../../styles/member-health.css';

interface Made { document: { id: string; name: string }; disclosure: { id: string; number: string | null } | null; entries: number }
interface Values { to: 'other' | 'member'; name?: string; organization_id?: string | null; out_of_state?: boolean; purpose?: string; route?: string | null; route_id?: string; kinds: string[]; from?: string | null; until?: string | null; format: 'ccda' | 'fhir' | 'pdf' }

export function ShareSummary({ memberId, onClose }: { memberId: string; onClose: () => void }) {
  const { message } = App.useApp(); const { picklist } = useMeta(); const [form] = Form.useForm<Values>(); const v = (Form.useWatch([], form) ?? {}) as Partial<Values>; const own = v.to === 'member';
  const [out, setOut] = useState<Set<string>>(new Set()); const [kindsOf, setKindsOf] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [made, setMade] = useState<Made | null>(null);
  const reach = useRoutesOf(own ? null : v.organization_id).data; const routeKinds = v.route ? reach?.kinds[v.route] : undefined; const confirmed = (reach?.routes ?? []).filter((r) => routeKinds?.includes(r.kind));
  const question = { kinds: v.kinds ?? [], from: v.from ?? null, to: v.until ?? null, recipient: { kind: v.to ?? 'other', name: own ? null : v.name?.trim() || null, organization_id: own ? null : v.organization_id ?? null, out_of_state: v.out_of_state ?? false, purpose: own ? null : v.purpose ?? null }, categories: kindsOf };
  const wanted = JSON.stringify(question); const [asked, setAsked] = useState(wanted); useEffect(() => { const t = window.setTimeout(() => setAsked(wanted), 350); return () => window.clearTimeout(t); }, [wanted]);
  const q = useQuery({ queryKey: ['health-summary', memberId, asked], queryFn: () => api<Preview>(`/api/health-exchange/members/${memberId}/preview`, { method: 'POST', body: asked, headers: { 'Content-Type': 'application/json' } }), enabled: (JSON.parse(asked) as { kinds: string[] }).kinds.length > 0, placeholderData: (old) => old }); const groups = v.kinds?.length ? q.data?.groups ?? [] : [];
  const all = groups.flatMap((g) => g.entries); const going = all.filter((e) => e.allowed && !out.has(e.key)); const refused = all.filter((e) => !e.allowed);
  const flip = (keys: string[], on: boolean) => setOut((s) => { const n = new Set(s); for (const k of keys) if (on) n.delete(k); else n.add(k); return n; });
  const send = async () => {
    const ok = await form.validateFields().catch(() => null); if (!ok) return; setBusy(true); setProblem(null);
    try { setMade(await api<Made>(`/api/health-exchange/members/${memberId}/send`, { json: { ...question, format: v.format, route: own ? null : v.route ?? null, route_id: own || !confirmed.some((r) => r.id === v.route_id) ? null : v.route_id, left_out: all.filter((e) => !e.allowed || out.has(e.key)).map((e) => e.key) } })); } catch (e) { setProblem(e instanceof ApiError ? e.message : 'The summary could not be made. Try again.'); } finally { setBusy(false); }
  };
  const save = (id: string) => void download(`/api/documents/${id}/download`).catch((e) => message.error(e instanceof ApiError ? e.message : 'The download failed. Try again.'));
  const line = (e: PreviewEntry) => (
    <li key={e.key}><Checkbox checked={e.allowed && !out.has(e.key)} disabled={!e.allowed} onChange={(x) => flip([e.key], x.target.checked)}><span className="hx-cell"><strong>{e.name}</strong>{e.restricted && <> <Status tone="none">Restricted</Status></>}<span className="hx-quiet l-block">{[e.detail, formatDate(e.date)].filter(Boolean).join(' · ')}</span>{!e.allowed && <span className="hx-diff l-block">{e.reason}</span>}</span></Checkbox>
      {q.data?.can_sort && !own && (e.category === 'unsorted' || kindsOf[e.key]) && <Select size="small" className="hx-kind" aria-label={`Kind of information: ${e.name}`} placeholder="Kind of information" value={kindsOf[e.key]} options={(picklist('disclosure_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} onChange={(x: string) => setKindsOf((k) => ({ ...k, [e.key]: x }))} />}</li>
  );
  if (made) return <Drawer open title="Health summary ready" size="large" onClose={onClose} footer={<Space className="l-end ss-full"><Button onClick={onClose}>Close</Button><Button type="primary" onClick={() => save(made.document.id)}>Download file</Button></Space>}><Notice of={[{ tone: 'info', title: made.disclosure ? 'The summary is made and the disclosure is logged. Send the file the way you chose.' : 'The summary is made and filed. Give the file to the member.' }]} /><Facts items={[['File', made.document.name], ['Entries', String(made.entries)], ['Filed in', <Link key="d" to={memberAddress(memberId, 'documents')}>Member’s documents</Link>], made.disclosure && ['Disclosure', <Link key="l" to={recordPath('disclosure', made.disclosure.id)}>{made.disclosure.number}</Link>]]} /></Drawer>;
  return (
    <Drawer open title="Share health summary" size="large" rootClassName="ss-form-drawer" onClose={onClose} destroyOnHidden footer={<Space className="l-end ss-full"><span className="hx-quiet">{going.length} of {all.length} entries</span><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} disabled={!going.length || asked !== wanted} onClick={() => void send()}>{own ? 'Create summary' : 'Make summary and log disclosure'}</Button></Space>}>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ to: 'other', kinds: KINDS.map((k) => k.value), format: 'ccda', out_of_state: false }}>
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        <Form.Item name="to" label="Recipient" required><Radio.Group options={[{ value: 'other', label: 'Another organization or person' }, { value: 'member', label: 'The member' }]} /></Form.Item>
        {!own && <div className="cp-two"><Form.Item name="name" label="Recipient name" rules={[{ required: true, whitespace: true, message: 'Recipient name is required.' }]}><Input maxLength={200} /></Form.Item><Form.Item name="organization_id" label="Organization"><LookupInput object="organization" onPick={(n) => { if (n && !form.getFieldValue('name')) form.setFieldValue('name', n); }} /></Form.Item><Form.Item name="purpose" label="Purpose" rules={[{ required: true, message: 'Purpose is required.' }]}><PicklistInput picklist="disclosure_purpose" /></Form.Item><Form.Item name="route" label="Submission method" rules={[{ required: true, message: 'Submission method is required.' }]}><PicklistInput picklist="share_route" /></Form.Item>{confirmed.length > 0 && <Form.Item name="route_id" label="Confirmed address or number" initialValue={confirmed.length === 1 ? confirmed[0]!.id : undefined} rules={[{ required: true, message: 'Confirmed address or number is required.' }]}><Select placeholder="Select" options={confirmed.map((r) => ({ value: r.id, label: `${r.kind === 'fax' ? formatPhone(r.value) : r.value}, confirmed ${formatDate(r.confirmed_on)}` }))} /></Form.Item>}<Form.Item name="out_of_state" label="Recipient location" required><Radio.Group options={[{ value: false, label: 'In California' }, { value: true, label: 'Outside California' }]} /></Form.Item></div>}
        <Form.Item name="kinds" label="Parts of the record" rules={[{ required: true, type: 'array', min: 1, message: 'Select at least one part of the record.' }]}><Checkbox.Group className="hx-kinds" options={KINDS} /></Form.Item>
        <div className="cp-two"><Form.Item name="from" label="From date"><DateInput /></Form.Item><Form.Item name="until" label="To date"><DateInput /></Form.Item></div>
        <Form.Item name="format" label="File format" required><Radio.Group options={[{ value: 'ccda', label: 'C-CDA' }, { value: 'fhir', label: 'FHIR' }, { value: 'pdf', label: 'PDF' }]} /></Form.Item>
      </Form>
      <Notice of={[!own && !q.data?.named && { tone: 'info', title: 'Enter the recipient to run the sharing check' }, refused.length > 0 && { tone: 'warn', title: `${refused.length} ${refused.length === 1 ? 'entry' : 'entries'} cannot be shared with this recipient`, why: 'They are left out. The reason stands under each.' }]} />
      {q.isLoading ? <Skeleton active /> : groups.map((g) => { const open = g.entries.filter((e) => e.allowed); const on = open.filter((e) => !out.has(e.key)).length; return <section key={g.kind} className="hx-group"><Checkbox checked={on > 0 && on === open.length} indeterminate={on > 0 && on < open.length} disabled={!open.length} onChange={(e) => flip(open.map((x) => x.key), e.target.checked)}><strong>{g.label}</strong></Checkbox><ul className="hx-entries">{g.entries.map(line)}</ul></section>; })}
      {!q.isLoading && !groups.length && <p className="mhl-none">No entries</p>}
    </Drawer>
  );
}
