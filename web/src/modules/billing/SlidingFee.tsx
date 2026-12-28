// Sliding fees: what a member pays by income and household size, with the proof, and the agency's scales in Billing setup.
// Precedent: patient eligibility for a sliding fee schedule in athenahealth and Tebra. The server works out every figure.
import { useQuery } from '@tanstack/react-query';
import { Button, Drawer, Form, Input, InputNumber, Select, Skeleton } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput, DateSince } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Facts, Fold, Nothing, Panel, Section, Status, type Tone } from '../../ui/Page';
import { act } from '../cards/data';
import { Term } from '../help/PlaceHelp';
import { listFees, listScales, type Band, type Scale, type SlidingFee } from './memberData';
import { useDone } from './memberShared';
import { errorText, FormDialog, FormError, LoadError, money, placeError, ReasonField, required } from './shared';

const STATE: Record<SlidingFee['state'], { text: string; tone: Tone }> = { active: { text: 'Active', tone: 'good' }, ending: { text: 'Ends soon', tone: 'warn' }, future: { text: 'Starts later', tone: 'info' }, ended: { text: 'Ended', tone: 'none' } };
const PERIODS = [{ value: 'year', label: 'Year' }, { value: 'month', label: 'Month' }, { value: 'two_weeks', label: 'Two weeks' }, { value: 'week', label: 'Week' }];
export const useFees = (memberId: string, on = true) => useQuery({ queryKey: ['billing', 'sliding-fees', memberId], queryFn: () => listFees({ member_id: memberId }), enabled: on });
const useScales = (on = true) => useQuery({ queryKey: ['billing', 'sliding-scales'], queryFn: listScales, enabled: on });

/** The block on a member's account: what they pay now, until when and why, with the earlier ones folded. Not shown where the agency has no sliding fee. */
export function SlidingFeeBlock({ memberId, name, onSet, onEnd }: { memberId: string; name: string; onSet: () => void; onEnd: (fee: SlidingFee) => void }) {
  const q = useFees(memberId); const d = q.data; if (!d || (!d.fees.length && !(d.allowed && d.scales))) return null; const now = d.fees.find((f) => f.state !== 'ended'); const rest = d.fees.filter((f) => f !== now);
  const facts = (f: SlidingFee): Array<[string, ReactNode] | false> => [['Member pays', <b key="p">{f.pays}</b>], ['Dates', `${formatDate(f.starts_on)} to ${formatDate(f.expires_on)}`], ['Household', `${f.household_size}${f.annual_income === null ? '' : `, ${money(f.annual_income)} a year`}`], ['Poverty guideline', `${f.percent}%`], ['Proof', f.proof_id ? <Link key="d" to={`/o/document/${f.proof_id}`}>Document</Link> : f.no_proof_reason ?? 'None'], f.state === 'ended' && Boolean(f.end_reason) && ['Ended', f.end_reason]];
  return (
    <Panel title={<Term of="sliding" />} extra={now ? <Status tone={STATE[now.state].tone}>{STATE[now.state].text}</Status> : undefined}>
      {now ? <Facts items={facts(now)} /> : <p className="mm-line">None. {name} pays the full charge.</p>}
      {d.can_edit && d.allowed && <div className="mm-row mm-after"><Button onClick={onSet}>{now ? 'Work it out again' : 'Set a sliding fee'}</Button>{now && <Button type="text" danger onClick={() => onEnd(now)}>End it</Button>}</div>}
      {rest.length > 0 && <Fold title="Earlier" summary={`${rest.length}`}>{rest.map((f) => <Facts key={f.id} items={facts(f)} />)}</Fold>}
    </Panel>
  );
}
export function EndSlidingFee({ memberId, fee, onClose }: { memberId: string; fee: SlidingFee; onClose: () => void }) {
  const done = useDone();
  return <FormDialog<{ reason: string }> title="End sliding fee" ok="End sliding fee" about="The fee applies to services through today. From tomorrow the member pays the full charge." onClose={onClose} onSave={(v) => done(act('end_member_sliding_fee', { member_id: memberId, grant_id: fee.id, reason: v.reason.trim() }), 'Sliding fee ended')}><ReasonField /></FormDialog>;
}

interface Measure { scale_id: string; household_size: number; income: number; income_period: string; starts_on: string; expires_on?: string; proof?: 'file' | 'none'; proof_id?: string; no_proof_reason?: string }
interface Worked { annual_income: number; percent: number; pays: string; expires_on: string }
export function SetSlidingFee({ memberId, onClose }: { memberId: string; onClose: () => void }) {
  const done = useDone(); const { can } = useMeta(); const scales = useScales(); const day = scales.data?.today ?? agencyToday(); const files = can('document.view');
  const live = (scales.data?.scales ?? []).filter((s) => !s.effective_to || s.effective_to >= day).map((s) => ({ value: s.id, label: s.name }));
  if (scales.isLoading) return null;
  return (
    <FormDialog<Measure> wide title="Set sliding fee" ok="Save sliding fee" initial={{ scale_id: live.length === 1 ? live[0]!.value : undefined, income_period: 'month', starts_on: day, proof: files ? 'file' : 'none' }} onClose={onClose}
      onSave={({ proof, ...v }) => done(act<Worked>('set_member_sliding_fee', { member_id: memberId, ...v, expires_on: v.expires_on || null, proof_id: proof === 'file' ? v.proof_id : null, no_proof_reason: proof === 'none' ? v.no_proof_reason?.trim() : null }), (r) => `Sliding fee saved. ${r.pays}.`)}>
      {(form) => <>
        <Form.Item name="scale_id" label="Scale" rules={[required('Scale')]}><Select options={live} showSearch={searchBox(live.length)} placeholder="Select" /></Form.Item>
        <div className="bl-form-row"><Form.Item name="household_size" label="People in the household" rules={[{ required: true, message: 'People in the household is required.' }]}><InputNumber min={1} max={30} precision={0} className="ss-full" /></Form.Item><Form.Item name="starts_on" label="First day" rules={[required('First day')]}><DateInput /></Form.Item></div>
        <div className="bl-form-row"><Form.Item name="income" label="Household income before taxes" rules={[{ required: true, message: 'Household income is required.' }]}><InputNumber min={0} precision={2} prefix="$" className="ss-full" /></Form.Item><Form.Item name="income_period" label="Individual income" rules={[required('Income period')]}><Select options={PERIODS} /></Form.Item></div>
        <Form.Item noStyle shouldUpdate>{() => { const v = form.getFieldsValue(true) as Partial<Measure>; return <WorkedOut memberId={memberId} v={v} />; }}</Form.Item>
        {files && <Form.Item name="proof" label="Proof of income" rules={[required('Proof of income')]}><Choose options={[{ value: 'file', label: 'Document on file' }, { value: 'none', label: 'No document' }]} /></Form.Item>}
        <Form.Item noStyle dependencies={['proof']}>{(f) => (f.getFieldValue('proof') === 'none' ? <ReasonField name="no_proof_reason" label="Reason for no document" /> : <Form.Item name="proof_id" label="Document" rules={[required('Document')]}><LookupInput object="document" filters={[{ field: 'member_id', op: 'eq', value: memberId }]} placeholder="Pay stub, tax return or award letter" /></Form.Item>)}</Form.Item>
        <Form.Item name="expires_on" label="Last day" extra="Leave blank to use the scale."><DateSince since="starts_on" what="Last day" /></Form.Item>
      </>}
    </FormDialog>
  );
}
/** The answer of the server while the person types: the percent of the guideline and what the member pays. */
function WorkedOut({ memberId, v }: { memberId: string; v: Partial<Measure> }) {
  const input = v.scale_id && v.household_size && v.income !== undefined && v.income !== null && v.income_period && v.starts_on ? { member_id: memberId, scale_id: v.scale_id, household_size: v.household_size, income: v.income, income_period: v.income_period, starts_on: v.starts_on } : null; const key = input ? JSON.stringify(input) : '';
  const [asked, setAsked] = useState(''); useEffect(() => { const t = setTimeout(() => setAsked(key), 400); return () => clearTimeout(t); }, [key]);
  const q = useQuery({ queryKey: ['billing', 'work-out-fee', asked], queryFn: () => act<Worked>('work_out_sliding_fee', JSON.parse(asked) as Record<string, unknown>), enabled: Boolean(asked), retry: false }); if (!asked) return null;
  return q.error ? <FormError>{errorText(q.error)}</FormError> : q.data ? <div className="bl-worked" role="status"><b>{q.data.pays}</b><span>{money(q.data.annual_income)} a year is {q.data.percent}% of the poverty guideline. Until {formatDate(q.data.expires_on)}.</span></div> : <Skeleton active title={false} paragraph={{ rows: 1 }} />;
}

// ----- Billing setup: the scales -----
export function SlidingScales({ readOnly }: { readOnly: boolean }) {
  const q = useScales(); const [open, setOpen] = useState<Scale | 'new' | null>(null); const edit = Boolean(q.data?.can_edit) && !readOnly;
  return (
    <Section title="Sliding fee scales" extra={edit ? <Button size="small" onClick={() => setOpen('new')}>Add scale</Button> : undefined}>
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load the scales" /> : (
        <DataTable<Scale> opens={{ run: setOpen }} rowKey="id" loading={q.isLoading} dataSource={q.data?.scales ?? []} pagination={false} scroll={{ x: 'max-content' }} cards={['First day', 'One person', 'Bands']} locale={{ emptyText: <Nothing title="No sliding fee scales" /> }} columns={[
          { title: 'Scale', key: 'n', render: (_, s) => <b>{s.name}</b> }, { title: 'First day', key: 'f', render: (_, s) => <span className="ss-keep">{formatDate(s.effective_from)}</span> }, { title: 'Last day', key: 't', render: (_, s) => (s.effective_to ? formatDate(s.effective_to) : 'None') },
          { title: 'One person', key: 'o', align: 'right', render: (_, s) => money(s.income_one) }, { title: 'Each further person', key: 'm', align: 'right', render: (_, s) => money(s.income_more) }, { title: 'Bands', key: 'b', align: 'right', render: (_, s) => s.bands.length }, { title: 'Members', key: 'u', align: 'right', render: (_, s) => s.used },
        ]} />
      )}
      {open && <ScalePanel key={open === 'new' ? 'new' : open.id} scale={open === 'new' ? null : open} edit={edit} onClose={() => setOpen(null)} onCopy={(s) => setOpen({ ...s, id: '', used: 0 })} />}
    </Section>
  );
}
/** The federal figures of 2026 for the 48 states and D.C., with their source. Offered to a new scale; the agency can type others. */
const GUIDELINE = { income_one: 15_960, income_more: 5680, source: 'Federal poverty guidelines 2026, Federal Register, January 15, 2026, document 2026-00755' };
type ScaleForm = Omit<Scale, 'id' | 'used'>;
function ScalePanel({ scale, edit, onClose, onCopy }: { scale: Scale | null; edit: boolean; onClose: () => void; onCopy: (s: Scale) => void }) {
  const [form] = Form.useForm<ScaleForm>(); const done = useDone(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const used = (scale?.used ?? 0) > 0; const isNew = !scale?.id;
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setError(null); const all = used ? { ...scale!, ...v, bands: scale!.bands } : v;
    const body = { id: scale?.id || null, name: all.name, effective_from: all.effective_from, effective_to: all.effective_to || null, income_one: all.income_one, income_more: all.income_more, source: all.source, valid_months: all.valid_months, bands: all.bands.map((b: Band, i: number) => ({ up_to: i === all.bands.length - 1 ? null : b.up_to, pays: b.pays, value: b.value })) };
    try { await done(act('save_sliding_fee_scale', body), 'Scale saved'); onClose(); } catch (e) { setError(placeError(form as never, e)); setBusy(false); }
  };
  if (scale && !isNew && (!edit || used)) return (
    <Drawer open size={640} title={scale.name} onClose={onClose} extra={edit && <Button onClick={() => onCopy(scale)}>Copy as new scale</Button>} footer={edit ? <div className="bl-dialog-foot"><span /><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>Save scale</Button></div> : undefined}>
      <Facts items={[['First day', formatDate(scale.effective_from)], ['Guideline for one person', money(scale.income_one)], ['Each further person', money(scale.income_more)], ['Source', scale.source], ['Duration', `${scale.valid_months} months`], ['Members assessed with it', scale.used]]} />
      <Section title="Bands"><Facts items={scale.bands.map((b, i) => [b.up_to === null ? `Above ${scale.bands[i - 1]?.up_to ?? 0}%` : `Up to ${b.up_to}%`, b.words])} /></Section>
      {edit && <Form form={form} layout="vertical" initialValues={{ name: scale.name, effective_to: scale.effective_to }}><Form.Item name="name" label="Name" rules={[required('Name')]}><Input maxLength={80} /></Form.Item><Form.Item name="effective_to" label="Last day" extra="This scale has been used for members, so its figures can’t be changed."><DateSince since="effective_from" what="Last day" /></Form.Item></Form>}
      <FormError>{error}</FormError>
    </Drawer>
  );
  return (
    <Drawer open size={640} title={isNew ? 'Add scale' : 'Change scale'} onClose={onClose} footer={<div className="bl-dialog-foot"><span /><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>Save scale</Button></div>}>
      <Form form={form} layout="vertical" initialValues={scale ? { ...scale, ...(isNew ? { name: '', effective_from: undefined, effective_to: undefined } : {}) } : { ...GUIDELINE, valid_months: 12, effective_from: agencyToday(), bands: [{ up_to: 100, pays: 'flat' }, { up_to: 200, pays: 'percent' }, { up_to: null, pays: 'percent', value: 100 }] }}>
        <Form.Item name="name" label="Name" rules={[required('Name')]}><Input maxLength={80} /></Form.Item>
        <div className="bl-form-row"><Form.Item name="effective_from" label="First day" rules={[required('First day')]}><DateInput /></Form.Item><Form.Item name="effective_to" label="Last day"><DateSince since="effective_from" what="Last day" /></Form.Item></div>
        <div className="bl-form-row"><Form.Item name="income_one" label="Guideline for one person, a year" rules={[{ required: true, message: 'Guideline for one person is required.' }]}><InputNumber min={0.01} precision={2} prefix="$" className="ss-full" /></Form.Item><Form.Item name="income_more" label="Each further person, a year" rules={[{ required: true, message: 'Each further person is required.' }]}><InputNumber min={0.01} precision={2} prefix="$" className="ss-full" /></Form.Item></div>
        <Form.Item name="source" label="Source of the figures" rules={[required('Source of the figures')]}><Input maxLength={200} /></Form.Item>
        <Form.Item name="valid_months" label="Months until income is checked again" rules={[{ required: true, message: 'Months is required.' }]}><InputNumber min={1} max={24} precision={0} className="bl-filter" /></Form.Item>
        <Section title="Bands">
          <Form.List name="bands">{(fields, { add, remove }) => (
            <div className="bl-bands">
              {fields.map((f, i) => { const last = i === fields.length - 1; return (
                <div key={f.key} className="bl-band">
                  <Form.Item name={[f.name, 'up_to']} label={last ? 'Everything above' : 'Up to'} required rules={last ? undefined : [{ required: true, message: 'Upper limit is required.' }]}>{last ? <Input disabled placeholder="No limit" /> : <InputNumber min={1} max={2000} precision={0} suffix="%" className="ss-full" />}</Form.Item>
                  <Form.Item name={[f.name, 'pays']} label="Member pays" rules={[required('Member pays')]}><Select options={[{ value: 'percent', label: 'Percent of the charge' }, { value: 'flat', label: 'Flat fee' }]} /></Form.Item>
                  <Form.Item noStyle shouldUpdate>{() => { const flat = form.getFieldValue(['bands', f.name, 'pays']) === 'flat'; return <Form.Item name={[f.name, 'value']} label={flat ? 'Fee' : 'Percent'} rules={[{ required: true, message: flat ? 'Fee is required.' : 'Percent is required.' }]}><InputNumber min={0} max={flat ? undefined : 100} precision={flat ? 2 : 0} prefix={flat ? '$' : undefined} suffix={flat ? undefined : '%'} className="ss-full" /></Form.Item>; }}</Form.Item>
                  {fields.length > 2 && !last ? <Button type="text" className="bl-band-off" icon={<Icon name="close" />} aria-label={`Remove band ${i + 1}`} onClick={() => remove(f.name)} /> : <span />}
                </div>); })}
              {fields.length < 12 && <Button size="small" onClick={() => add({ pays: 'percent' }, fields.length - 1)}>Add band</Button>}
            </div>
          )}</Form.List>
        </Section>
      </Form>
      <FormError>{error}</FormError>
    </Drawer>
  );
}
