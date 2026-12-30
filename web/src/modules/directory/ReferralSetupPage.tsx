// Setup of outgoing referrals: the needs they and the directory are sorted by, and the agency's rules for partners. Precedent: Salesforce Setup (an ordered list, a panel per item).
import { App, Button, Drawer, Form, Input, InputNumber, Select, Skeleton } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { count } from '../../lib/format';
import { listRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { useMeta } from '../../lib/meta';
import { PicklistInput } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { PartTabs } from '../../platform/Views';
import { Head, Page, Section, Status } from '../../ui/Page';
import { FormError, placeError, required } from '../billing/shared';
import { act } from '../cards/data';
import { LoadError } from '../clinical/shared';
import { SortRows } from '../crm/SortRows';
import '../../styles/crm.css';
import './data';

interface Answer { form_id: string; question: string; values: string[] }
interface Setup { fields: Array<{ key: string; label: string }>; forms: Array<{ id: string; name: string; questions: Array<{ key: string; label: string; options: Array<{ value: string; label: string }> }> }> }
interface NeedForm { name: string; name_es?: string; services: string[]; required_fields: string[]; answers: Answer[]; status: 'active' | 'inactive' }
export function ReferralSetupPage() {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const [edit, setEdit] = useState<RecordRow | 'new' | null>(null); const manage = can('resources.manage'); const tab = params.get('tab') === 'settings' || !manage ? 'settings' : 'needs';
  return (
    <Page cards parts className="is-setup">
      <Head title="Referral setup" back={{ to: '/setup', label: 'Admin' }} actions={tab === 'needs' && manage && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setEdit('new')}>New need</Button>} />
      <PartTabs activeKey={tab} onChange={(k) => setParams(k === 'needs' ? {} : { tab: k }, { replace: true })} items={[...(manage ? [{ key: 'needs', label: 'Needs' }] : []), { key: 'settings', label: 'Partners and directory' }]} />
      {tab === 'needs' ? <section className="pg-sheet"><Needs onOpen={setEdit} /></section> : <Settings />}
      {edit && <NeedPanel key={edit === 'new' ? 'new' : edit.id} need={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </Page>
  );
}
function Needs({ onOpen }: { onOpen: (n: RecordRow) => void }) {
  const { message } = App.useApp(); const q = useQuery({ queryKey: ['records', 'need_category', 'all'], queryFn: () => listRecords('need_category', { sort: [{ field: 'position', dir: 'asc' }], pageSize: 200 }) }); if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} />; if (!q.data) return <Skeleton active />;
  const size = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  return <SortRows rows={q.data.records.map((n) => ({ key: n.id, name: String(n.name), title: <>{String(n.name)}{n.status !== 'active' && <> <Status tone="none">Inactive</Status></>}</>, facts: [count(size(n.services), 'service'), size(n.answers) > 0 && count(size(n.answers), 'screening question'), size(n.required_fields) > 0 && count(size(n.required_fields), 'required field')], onOpen: () => onOpen(n) }))} onOrder={(ids) => { act('order_needs', { need_ids: ids }).then(() => q.refetch(), (e: Error) => message.error(e.message)); }} />;
}
function NeedPanel({ need, onClose }: { need: RecordRow | null; onClose: () => void }) {
  const { message, modal } = App.useApp(); const [form] = Form.useForm<NeedForm>(); const setup = useQuery({ queryKey: ['directory', 'need-setup'], queryFn: () => act<Setup>('get_need_setup', {}) }).data; const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const close = () => { if (form.isFieldsTouched()) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const save = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setError(null); try { await act('save_need', { need_id: need?.id ?? null, name: v.name, name_es: v.name_es?.trim() || null, services: v.services ?? [], required_fields: v.required_fields ?? [], answers: v.answers ?? [], status: v.status }); message.success('Need saved'); onClose(); } catch (e) { setError(placeError(form as never, e)); } finally { setBusy(false); } };
  return (
    <Drawer open size={640} onClose={close} rootClassName="bl-phone-drawer" destroyOnHidden title={need ? 'Edit need' : 'New need'} footer={<div className="bl-dialog-foot"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>Save need</Button></div>}>
      <Form<NeedForm> form={form} layout="vertical" initialValues={need ? { name: String(need.name), name_es: (need.name_es as string | null) ?? undefined, services: (need.services as string[] | null) ?? [], required_fields: (need.required_fields as string[] | null) ?? [], answers: (need.answers as Answer[] | null) ?? [], status: need.status as 'active' } : { status: 'active', services: [], required_fields: [], answers: [] }}>
        <div className="bl-form-row"><Form.Item name="name" label="Name" rules={[required('Name')]}><Input maxLength={80} /></Form.Item><Form.Item name="name_es" label="Name in Spanish"><Input maxLength={80} /></Form.Item></div>
        <Form.Item name="services" label="Referral services"><PicklistInput picklist="referral_out_service" multiple /></Form.Item>
        <Form.Item name="required_fields" label="Required on a referral"><Select mode="multiple" placeholder="Select" loading={!setup} showSearch={searchBox(setup?.fields.length ?? 0)} options={setup?.fields.map((f) => ({ value: f.key, label: f.label }))} /></Form.Item>
        <Form.Item name="status" label="Status" rules={[required('Status')]}><Choose options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} /></Form.Item>
        <Section title="Screening answers"><Form.List name="answers">{(rows, { add, remove }) => <>
          {rows.map((row) => <Form.Item key={row.key} noStyle shouldUpdate>{() => { const at = form.getFieldValue(['answers', row.name]) as Partial<Answer> | undefined; const questions = setup?.forms.find((f) => f.id === at?.form_id)?.questions ?? []; const options = questions.find((x) => x.key === at?.question)?.options ?? []; return (
            <div className="rd-answer"><Form.Item name={[row.name, 'form_id']} label="Form" rules={[required('Form')]}><Select placeholder="Select" showSearch={searchBox(setup?.forms.length ?? 0)} options={setup?.forms.map((f) => ({ value: f.id, label: f.name }))} onChange={() => { form.setFieldValue(['answers', row.name, 'question'], undefined); form.setFieldValue(['answers', row.name, 'values'], []); }} /></Form.Item>
              <Form.Item name={[row.name, 'question']} label="Question" rules={[required('Question')]}><Select placeholder="Select" disabled={!at?.form_id} showSearch={searchBox(questions.length)} options={questions.map((x) => ({ value: x.key, label: x.label }))} onChange={() => form.setFieldValue(['answers', row.name, 'values'], [])} /></Form.Item>
              <Form.Item name={[row.name, 'values']} label="Matching answers" rules={[required('Answers')]}><Select mode="multiple" placeholder="Select" disabled={!at?.question} showSearch={searchBox(options.length)} options={options} /></Form.Item><Button icon={<Icon name="close" />} type="text" aria-label="Remove question" onClick={() => remove(row.name)} /></div>); }}</Form.Item>)}
          <Button icon={<Icon name="plus" />} onClick={() => add({ values: [] })}>Add question</Button></>}</Form.List></Section>
      </Form>
      <FormError>{error}</FormError>
    </Drawer>
  );
}

interface Rules { link_days: number; verify_days: number | null; without_agreement: { answer: 'not_confirmed' | 'allowed' | 'not_allowed'; source: string | null; by: string | null; on: string | null }; networks: Record<string, string>; programs: string[] }
const STATES = [{ value: 'not_offered', label: 'Not offered' }, { value: 'planned', label: 'Planned' }, { value: 'pending', label: 'Pending' }, { value: 'verified', label: 'Verified' }];
function ProgramsInput({ value, onChange, id, disabled }: { value?: string[]; onChange?: (v: string[]) => void; id?: string; disabled?: boolean }) {
  const q = useQuery({ queryKey: ['records', 'program', 'choices'], queryFn: () => listRecords('program', { sort: [{ field: 'name', dir: 'asc' }], pageSize: 200 }) }); const rows = (q.data?.records ?? []).filter((p) => p.status !== 'closed');
  return <Select id={id} mode="multiple" placeholder="None" disabled={disabled} loading={q.isPending} value={value} onChange={onChange} showSearch={searchBox(rows.length)} options={rows.map((p) => ({ value: p.id, label: String(p.name) }))} />;
}
function Settings() {
  const { can, picklist } = useMeta(); const { message } = App.useApp(); const q = useQuery({ queryKey: ['directory', 'referral-settings'], queryFn: () => act<Rules>('get_referral_settings', {}) }); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const edit = can('partners.manage'); const networks = (picklist('referral_network')?.options ?? []).filter((o) => o.active !== false);
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} />; if (!q.data) return <Skeleton active />; const r = q.data;
  const save = async () => { const v = await form.validateFields().catch(() => null) as { link_days: number; verify_days?: number | null; answer: Rules['without_agreement']['answer']; source?: string; networks?: Record<string, string>; programs?: string[] } | null; if (!v) return; setBusy(true); setError(null); try { await act('save_referral_settings', { link_days: v.link_days, verify_days: v.verify_days ?? null, without_agreement: { answer: v.answer, source: v.source ?? null }, networks: v.networks ?? {}, programs: v.programs ?? [] }); message.success('Settings saved'); } catch (e) { setError(placeError(form, e)); } finally { setBusy(false); } };
  return (
    <Form form={form} layout="vertical" disabled={!edit} className="pg-asks" initialValues={{ link_days: r.link_days, verify_days: r.verify_days, answer: r.without_agreement.answer, source: r.without_agreement.source, programs: r.programs, networks: Object.fromEntries(networks.map((n) => [n.value, r.networks[n.value] ?? 'not_offered'])) }}>
      <Section title="Directory and partner page"><Form.Item name="verify_days" label="Verify listings again after" extra="Leave blank to never ask."><InputNumber min={1} max={1095} precision={0} suffix="days" /></Form.Item>
        <Form.Item name="programs" label="Programs partners can refer to"><ProgramsInput disabled={!edit} /></Form.Item></Section>
      <Section title="Secure links"><Form.Item name="link_days" label="A link stays open for" rules={[required('Number of days')]}><InputNumber min={1} max={90} precision={0} suffix="days" /></Form.Item>
        <Form.Item name="answer" label="Send links to a partner without an agreement" extra={r.without_agreement.by ? `Answered by ${r.without_agreement.by}. The member’s consent is always needed.` : 'The member’s consent is always needed.'} rules={[required('Answer')]}><Choose options={[{ value: 'not_confirmed', label: 'Not decided yet' }, { value: 'allowed', label: 'Allowed' }, { value: 'not_allowed', label: 'Not allowed' }]} /></Form.Item>
        <Form.Item noStyle dependencies={['answer']}>{() => form.getFieldValue('answer') !== 'not_confirmed' && <Form.Item name="source" label="Confirmed by and source" rules={[required('Source')]}><Input maxLength={300} /></Form.Item>}</Form.Item></Section>
      <Section title="Referral networks">{networks.map((n) => <Form.Item key={n.value} name={['networks', n.value]} label={n.label} required><Choose options={STATES} /></Form.Item>)}</Section>
      <FormError>{error}</FormError>{edit && <div className="pg-asks-end"><Button type="primary" loading={busy} onClick={() => void save()}>Save settings</Button></div>}
    </Form>
  );
}
