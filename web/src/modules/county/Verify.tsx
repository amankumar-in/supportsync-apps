// Verifying a county referral: the county's document on the left, the four things it authorizes on the right, each confirmed by a person (PROG-208). Precedent: document
// verification screens (ABBYY, Hyperscience), where the source stands beside the value and a wrong value is corrected in place.
import { useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Form } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { LookupInput } from '../../platform/FieldInput';
import { Notice, Section } from '../../ui/Page';
import { act } from '../cards/data';
import { DocumentField, DocumentView } from './DocumentField';
import { AuthorizedFields } from './ReferralFields';
import type { Detail } from './types';

const PARTS = [{ key: 'service', label: 'The service matches', fields: ['service'] }, { key: 'people', label: 'The people match', fields: ['people'] }, { key: 'dates', label: 'The dates match', fields: ['start_date', 'end_date'] }, { key: 'units', label: 'The units match', fields: ['units'] }] as const;
export function Verify({ d, member, services }: { d: Detail; member: string | null; services: Array<{ value: string; label: string }> }) {
  const r = d.record; const [form] = Form.useForm(); const { message } = App.useApp(); const client = useQueryClient(); const [ok, setOk] = useState<string[]>([]); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const initial: Record<string, unknown> = { service: r.service, people: r.people, start_date: String(r.start_date).slice(0, 10), end_date: String(r.end_date).slice(0, 10), units: Number(r.units), member_id: r.member_id ?? undefined };
  const attach = async (id: string | null) => { try { await api(`/api/o/county_authorization/${r.id}`, { method: 'PATCH', json: { document_id: id } }); await client.invalidateQueries({ queryKey: ['county'] }); } catch (e) { setProblem(e instanceof Error ? e.message : 'The document could not be attached.'); } };
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; const left = PARTS.filter((p) => !ok.includes(p.key)); if (left.length) { setProblem(`Compare with the document and confirm: ${left.map((p) => p.key).join(', ')}.`); return; } setBusy(true); setProblem(null);
    try {
      const changed = Object.fromEntries(Object.entries(v).filter(([k, x]) => (x ?? null) !== (initial[k] ?? null))); if (Object.keys(changed).length) await api(`/api/o/county_authorization/${r.id}`, { method: 'PATCH', json: changed });
      await act('accept_county_referral', { id: r.id, confirmed: ok }); void message.success('Referral verified'); await client.invalidateQueries({ queryKey: ['county'] });
    } catch (e) { setProblem(e instanceof Error ? e.message : 'The referral could not be verified. Try again.'); } finally { setBusy(false); }
  };
  return (
    <div className="cy-verify pg-main">
      <Section title="County’s document">{r.document_id ? <DocumentView id={String(r.document_id)} /> : <DocumentField lead="Add it to start comparing." onChange={(id) => void attach(id)} />}</Section>
      <Section title="Compare">
        <Form form={form} layout="vertical" requiredMark={false} disabled={!d.can_edit} initialValues={initial} onValuesChange={(c) => { const p = PARTS.find((x) => x.fields.some((f) => f in c)); if (p) setOk(ok.filter((k) => k !== p.key)); }}>
          {!r.member_id && <Notice of={[{ tone: 'warn', title: 'No member yet', why: 'Select the member named by the county. If they aren’t on file, add them under Members first.' }]} />}
          <Form.Item name="member_id" label="Member" rules={[{ required: true, message: 'Member is required.' }]}><LookupInput purpose="intake" object="member" initialLabel={member ?? undefined} placeholder="Search members" /></Form.Item>
          {PARTS.map((p) => <div key={p.key} className="cy-part"><AuthorizedFields services={services} part={p.key} /><Checkbox checked={ok.includes(p.key)} disabled={!r.document_id || !d.can_edit} onChange={(e) => setOk(e.target.checked ? [...ok, p.key] : ok.filter((k) => k !== p.key))}>{p.label}</Checkbox></div>)}
        </Form>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        {d.can_edit && <Button type="primary" block loading={busy} disabled={!r.document_id} onClick={() => void save()}>Verify referral</Button>}
      </Section>
    </div>
  );
}
