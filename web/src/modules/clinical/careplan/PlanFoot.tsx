// The closing sections of the care plan's page: the care domains, the care team, how the member took part, and the signatures. They are facts from records,
// so they are filled in and not typed. A signature is shown as what the record proves: who, how and when. No drawn handwriting stands in for one.
import { App, Button, Dropdown, Form, Input, Modal, Radio, Select } from 'antd';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate, formatDateTime, formatPhone } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import { DateInput } from '../../../platform/FieldInput';
import { Icon } from '../../../ui/Icon';
import { Notice } from '../../../ui/Page';
import { CallCareTeam } from '../CareTeamContact';
import { SignatureLines, type useMemberSignature } from '../MemberSignature';
import { usePickLabel } from '../shared';
import { act } from '../../cards/data';
import { Funds } from './PlanWork';
import { saveRow, type PlanView, type TeamRow } from './data';

type Asked = ReturnType<typeof useMemberSignature>;
type Run = (work: () => Promise<unknown>, done?: string) => Promise<boolean>;
const inWords = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
const small = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s);

function Domains({ view, run, onAddGoal }: { view: PlanView; run: Run; onAddGoal: (domain: string) => void }) {
  const { plan } = view; const of = (state: string) => view.domainCoverage.filter((d) => d.state === state); const goals = of('goal'); const none = of('no_need'); const missing = of('missing'); const later = of('later');
  const [asking, setAsking] = useState<(typeof missing)[number] | null>(null); const [form] = Form.useForm<{ reason: string }>(); const label = usePickLabel(); if (!view.domainCoverage.length) return null;
  // A goal in an area beyond the required ones (food) is named too, as on the approved copy.
  const set = [...goals.map((d) => d.label), ...new Set(view.goals.filter((g) => g.domain && !view.domainCoverage.some((d) => d.key === g.domain)).map((g) => label('care_domain', g.domain)))];
  const undo = (key: string) => { const domains = { ...(plan.domains ?? {}) }; delete domains[key]; void run(() => saveRow('care_plan', plan.id, { domains })); };
  const putOff = (key: string) => void run(() => saveRow('care_plan', plan.id, { domains: { ...(plan.domains ?? {}), [key]: 'later' } }));
  const mark = (domain: string, reason: string | null) => run(() => act('mark_area_without_need', { care_plan_id: plan.id, domain, reason }));
  // What the assessment itself ruled out takes one press. Anything else is somebody's judgment and takes a reason.
  const noNeed = (d: (typeof missing)[number]) => { if (d.ruled_out) { void mark(d.key, null); return; } form.resetFields(); setAsking(d); };
  const save = async () => { const v = await form.validateFields().catch(() => null); if (v && asking && await mark(asking.key, v.reason)) setAsking(null); };
  const shows = (d: (typeof missing)[number]) => d.findings.map((f, i) => <span key={i}>{i > 0 && ', '}{f.path ? <Link to={f.path}>{f.label}</Link> : f.label}{f.quote ? `: ${f.quote}` : ''}</span>);
  return (
    <section>
      <h2>Care domains reviewed</h2>
      {set.length > 0 && <><h3>Goals set</h3><ul className="pl-areas is-set">{set.map((name) => <li key={name}>{name}</li>)}</ul></>}
      {/* Folded, because it is the long list and the lesser news. A “no need” that an answer speaks against stays in view under it. */}
      {none.length > 0 && <details className="pl-none-found">
        <summary><h3>No need found ({none.length})</h3><Icon name="down" /></summary>
        <ul className="pl-areas">{none.map((d) => <li key={d.key}>{d.label}{d.reason && d.findings.length === 0 && <span>{d.reason.reason} ({d.reason.by_name}, {formatDate(d.reason.on)})</span>}</li>)}</ul>
        {view.can.edit && <Dropdown trigger={['click']} menu={{ items: none.map((d) => ({ key: d.key, label: `Undo: ${d.label}`, onClick: () => undo(d.key) })) }}><button type="button" className="pl-chip">Change<Icon name="down" size={12} /></button></Dropdown>}
      </details>}
      {none.some((d) => d.findings.length > 0) && <ul className="pl-missing">{none.filter((d) => d.findings.length > 0).map((d) => <li key={d.key}><Icon name="warning" /><span><b>{d.label}</b>, no need{d.reason ? `: ${d.reason.reason} (${d.reason.by_name}, ${formatDate(d.reason.on)})` : ', without a reason'}<br />Shows a need: {shows(d)}</span></li>)}</ul>}
      {later.length > 0 && (view.can.edit ? <ul className="pl-missing">{later.map((d) => <li key={d.key}><Icon name="clock" /><span><b>{d.label}</b> is left for later{d.findings.length > 0 && <><br />{shows(d)}</>}</span><span className="pl-do"><Button size="small" onClick={() => onAddGoal(d.key)}>Add goal</Button></span></li>)}</ul> : <p>Left for later: {inWords(later.map((d) => small(d.label)))}.</p>)}
      {missing.length > 0 && !view.can.edit && <p>Not covered in this version: {inWords(missing.map((d) => small(d.label)))}.</p>}
      {missing.length > 0 && view.can.edit && <ul className="pl-missing">{missing.map((d) => <li key={d.key}><Icon name="warning" /><span><b>{d.label}</b> is not covered yet{d.findings.length > 0 && <><br />Shows a need: {shows(d)}</>}</span><span className="pl-do"><Button size="small" onClick={() => onAddGoal(d.key)}>Add goal</Button>{d.findings.length > 0 && <Button size="small" type="text" aria-label={`Leave ${d.label} for later`} onClick={() => putOff(d.key)}>Not now</Button>}<Button size="small" type="text" aria-label={`No need for ${d.label}`} onClick={() => noNeed(d)}>No need identified</Button></span></li>)}</ul>}
      <Modal open={Boolean(asking)} onCancel={() => setAsking(null)} title={asking ? `No need identified: ${asking.label}` : ''} okText="Record no need" onOk={() => void save()} destroyOnHidden>
        {asking && (asking.findings.length > 0 ? <div className="ss-gap-bottom"><Notice of={[{ tone: 'warn', title: 'An answer shows a need', why: shows(asking) }]} /></div> : <p>The assessment doesn’t say whether there is a need.</p>)}
        <Form form={form} layout="vertical" requiredMark="optional"><Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 3 }} maxLength={500} /></Form.Item></Form>
      </Modal>
    </section>
  );
}

function Team({ view, run, onEdit, onAdd }: { view: PlanView; run: Run; onEdit: (p: TeamRow) => void; onAdd: () => void }) {
  const { can } = useMeta(); const { modal } = App.useApp(); const label = usePickLabel(); const edit = can('care_team_member.edit'); const [calling, setCalling] = useState<TeamRow | null>(null);
  // Why information may be shared is said once when it is the same for several people; a person’s own line stays only where it differs.
  const shared = (t: TeamRow) => `${label('sharing_basis', t.sharing_basis) || 'No sharing basis'}${t.consent_status ? `, consent ${label('consent_status', t.consent_status).toLowerCase()}${t.consent_expires_on ? ` until ${formatDate(t.consent_expires_on)}` : ''}` : ''}`;
  const all = view.team.map(shared); const common = all.find((x, i) => all.indexOf(x) !== i);
  const remove = (t: TeamRow) => modal.confirm({ title: `Remove ${t.name} from care team?`, content: 'The history is kept.', okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run(() => saveRow('care_team_member', t.id, { active: false, end_date: agencyToday() }), 'Removed from care team') });
  return (
    <section>
      <h2>Care team</h2>
      {!view.team.length && <p className="pl-none">No care team members</p>}
      {common && <p className="l-quiet l-small">Sharing basis: {common}{all.some((x) => x !== common) && ', unless a person’s line says otherwise'}</p>}
      <ul className="pl-team">{[...view.team].sort((a, b) => Number(b.kind === 'internal') - Number(a.kind === 'internal')).map((t) => (
        <li key={t.id}>
          <div><b>{t.name}</b><span>{[label('care_team_role', t.role), t.is_primary && 'primary', t.kind === 'internal' ? null : t.organization_name || t._labels?.organization_id].filter(Boolean).join(', ')}</span></div>
          <div>{t.phone && <a href={`tel:${t.phone}`}>{formatPhone(t.phone)}</a>}{t.fax && <span>Fax {formatPhone(t.fax)}</span>}{t.email && <a href={`mailto:${t.email}`}>{t.email}</a>}</div>
          {(shared(t) !== common || t.sharing_note) && <div className="pl-share">{shared(t) !== common && <span>{shared(t)}</span>}{t.sharing_note && <span>{t.sharing_note}</span>}</div>}
          {(edit || t.kind === 'outside') && <Dropdown trigger={['click']} placement="bottomRight" menu={{ items: [...(t.kind === 'outside' ? [{ key: 'c', label: 'Log call', onClick: () => setCalling(t) }] : []), ...(edit ? [{ key: 'e', label: 'Edit', onClick: () => onEdit(t) }, { key: 'x', label: 'Remove from care team', danger: true, onClick: () => remove(t) }] : [])] }}><Button type="text" size="small" className="pl-more" icon={<Icon name="more" />} aria-label={`More actions for ${t.name}`} /></Dropdown>}
        </li>
      ))}</ul>
      {can('care_team_member.create') && <div className="pl-add"><Button type="text" size="small" icon={<Icon name="plus" />} onClick={onAdd}>Care team member</Button></div>}
      {calling && <CallCareTeam person={calling} memberId={view.plan.member_id} onClose={() => setCalling(null)} />}
    </section>
  );
}

/** Whether the member took part in making the plan: how it reads, and the window that records it. */
export function useParticipation(view: PlanView, run: Run) {
  const { plan } = view; const label = usePickLabel(); const [open, setOpen] = useState(false); const [form] = Form.useForm(); const took = Form.useWatch('member_participated', form); const known = plan.member_participated !== null && plan.member_participated !== undefined;
  // Not recorded yet: the method and the day of the last signed visit or call on the case are filled in, since that is where the plan was discussed. The person changes them when it was another day.
  const { can } = useMeta(); const visits = useRecords('note', { filters: [{ field: 'episode_id', op: 'eq', value: plan.episode_id }, { field: 'status', op: 'eq', value: 'signed' }, { field: 'contact_method', op: 'in', value: ['in_person', 'phone', 'video'] }], sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 1 }, open && !known && Boolean(plan.episode_id) && can('note.view'));
  const visit = known ? undefined : visits.data?.records[0]; const visitId = visit ? String(visit.id) : null;
  useEffect(() => { if (visit && open && !form.isFieldTouched('participation_method') && !form.isFieldTouched('participation_date')) form.setFieldsValue({ participation_method: String(visit.contact_method), participation_date: String(visit.service_date).slice(0, 10) }); }, [visitId, open]); // eslint-disable-line react-hooks/exhaustive-deps
  const edit = () => { form.resetFields(); form.setFieldsValue({ member_participated: plan.member_participated, participation_method: plan.participation_method, participation_date: plan.participation_date, participants: plan.participants }); setOpen(true); };
  const save = async () => { const v = await form.validateFields(); if (await run(() => saveRow('care_plan', plan.id, { ...v, ...(v.member_participated === false ? { participation_method: 'not_present' } : {}) }), 'Saved')) setOpen(false); };
  const words = !known ? null : plan.member_participated ? `The member took part${plan.participation_method && plan.participation_method !== 'not_present' ? ` (${label('participation_method', plan.participation_method).toLowerCase()})` : ''}${plan.participation_date ? ` on ${formatDate(plan.participation_date)}` : ''}` : 'The member did not take part';
  const dialog = (
    <Modal open={open} onCancel={() => setOpen(false)} title="Member participation" okText="Save" onOk={() => void save()} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark="optional">
        <Form.Item name="member_participated" label="Member participated" rules={[{ required: true, message: 'Member participated is required.' }]}><Radio.Group options={[{ value: true, label: 'Yes' }, { value: false, label: 'No' }]} /></Form.Item>
        {took !== false && <Form.Item name="participation_method" label="Method"><Select allowClear options={[{ value: 'in_person', label: 'In person' }, { value: 'phone', label: 'Phone' }, { value: 'video', label: 'Video' }]} /></Form.Item>}
        <Form.Item name="participation_date" label="Date" extra={visit ? `From note ${String(visit.number ?? '')} of ${formatDate(String(visit.service_date).slice(0, 10))}.` : undefined}><DateInput what="Date" max="today" /></Form.Item>
        <Form.Item name="participants" label="Others present"><Input autoComplete="off" /></Form.Item>
      </Form>
    </Modal>
  );
  return { known, words: words && `${words}${plan.participants ? `, with ${plan.participants}` : ''}`, record: edit, dialog };
}
function Participation({ view, run, listed }: { view: PlanView; run: Run; /** “Before you submit” already says that it is not recorded and records it. */ listed?: boolean }) {
  const { known, words, record, dialog } = useParticipation(view, run);
  if (listed && !known) return null;
  return (
    <section className="is-participation">
      <h2>Participation</h2>
      <p>{words ? `${words}.` : <span className={view.can.edit ? 'pl-open' : 'pl-none'}>{view.can.edit && <Icon name="warning" />}Not recorded</span>}{view.can.edit && <> <Button size="small" type={known ? 'text' : 'default'} onClick={record}>{known ? 'Change' : 'Record participation'}</Button></>}</p>
      {dialog}
    </section>
  );
}

function Signatures({ view, onSign, asked, onAsk }: { view: PlanView; onSign: () => void; asked: Asked; onAsk: () => void }) {
  const { plan, head } = view; const { can, personName } = useMeta(); const label = usePickLabel(); const maySign = !['superseded', 'closed'].includes(plan.status) && can('care_plan.edit') && !plan.member_signed_at;
  // Who and how it stands share a line; whatever else there is, and the button, stand under the name.
  const box = (name: string | null, role: string, how: string | null, open: string, extra?: React.ReactNode) => <div className={how ? 'pl-box is-signed' : 'pl-box'}><div><b>{name}</b><span>{role}</span></div><div><span>{how ?? open}</span></div>{extra && <div>{extra}</div>}</div>;
  // One button; where the member can be asked, the paper or spoken way stands under “…”.
  const sign = maySign && (asked.mayAsk
    ? <span className="l-flex l-mid l-g4"><Button size="small" onClick={onAsk}>Ask for signature</Button><Dropdown trigger={['click']} placement="bottomRight" menu={{ items: [{ key: 'paper', label: 'Record paper or spoken signature', onClick: onSign }] }}><Button type="text" size="small" className="pl-more" icon={<Icon name="more" />} aria-label="Other ways to sign" /></Dropdown></span>
    : <Button size="small" onClick={onSign}>Record signature</Button>);
  return (
    <section className="pl-signatures">
      <h2>Signatures</h2>
      <div>
        {plan.member_signed_at ? box(plan.member_signer_name, plan.member_signer_relationship ? `For the member (${label('relationship', plan.member_signer_relationship).toLowerCase()})` : 'Member', `Signed ${plan.member_signed_on ? formatDate(plan.member_signed_on) : formatDateTime(plan.member_signed_at)}, ${plan.member_signature_method === 'written' ? 'on paper' : plan.member_signature_method === 'verbal' ? 'spoken' : label('consent_method', plan.member_signature_method).toLowerCase()}`, '', <>{plan.member_signed_on && <span>Recorded {formatDateTime(plan.member_signed_at)}</span>}{plan.member_signature_file_id && <Link to={`/o/document/${plan.member_signature_file_id}`}>Signed paper</Link>}{plan.member_signature_method === 'written' && !plan.member_signature_file_id && <span>No scan on file</span>}{plan.member_signature_note && <span>{plan.member_signature_note}</span>}</>)
          : box(head.member, 'Member', plan.member_declined_signature ? label('signature_decline_reason', plan.member_decline_reason) || 'Declined to sign' : null, 'Not signed', (sign || (plan.member_declined_signature && plan.member_signature_note)) ? <>{plan.member_declined_signature && plan.member_signature_note && <span>{plan.member_signature_note}</span>}{sign}</> : undefined)}
        {!plan.member_signed_at && asked.waiting && <SignatureLines lines={[asked.waiting]} may={maySign} />}
        {box(personName(plan.submitted_by ?? plan.author_id), 'Prepared by', plan.submitted_at ? `Signed and submitted ${formatDateTime(plan.submitted_at)}` : null, 'Not submitted')}
        {plan.approved_at ? box(`${plan.approver_name ?? personName(plan.approved_by)}${plan.approver_credentials ? `, ${plan.approver_credentials}` : ''}`, 'Approved by', `Signed and approved ${formatDateTime(plan.approved_at)}`, '') : box(plan.reviewer_id ? personName(plan.reviewer_id) : 'Supervisor', 'Approver', null, 'Not approved')}
      </div>
    </section>
  );
}

export function PlanFoot(p: { /** One half of it, for the steps of a draft. */ only?: 'team' | 'finish'; listed?: boolean; view: PlanView; run: Run; onAddGoal: (domain: string) => void; onSign: () => void; asked: Asked; onAsk: () => void; onTeam: (person?: TeamRow) => void }) {
  return (
    <div className="pl-foot">
      {p.only !== 'finish' && <><Domains view={p.view} run={p.run} onAddGoal={p.onAddGoal} /><Team view={p.view} run={p.run} onAdd={() => p.onTeam()} onEdit={p.onTeam} /></>}
      {p.only !== 'team' && <Participation view={p.view} run={p.run} listed={p.listed} />}
      {p.only !== 'finish' && <Funds view={p.view} run={p.run} />}
      {p.only !== 'team' && <Signatures view={p.view} onSign={p.onSign} asked={p.asked} onAsk={p.onAsk} />}
    </div>
  );
}
