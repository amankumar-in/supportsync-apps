// Claim settings of the agency: who must approve, how charges are checked, how claims are built and how payer answers are posted.
// Read as facts, changed in one panel for each group. The single-person exception is asked for with a reason and approved by someone else (BILL-275).
import { App, Button, Checkbox, Form, InputNumber, Select } from 'antd';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { PicklistInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Status, Notice } from '../../ui/Page';
import { billingPost, saveSettings, useReference, useSettings } from './data';
import { FacilityDefaults } from './facilityShared';
import { useDone } from './memberShared';
import { facilityFacts } from './SetupContractTerms';
import { EditableFacts, None, PanelForm, SetupPage, yes } from './setupShared';
import { useSecondPerson } from './SecondPerson';
import { count, errorText, Loaded, money, paths, ReasonModal, usePickLabel, type ReasonRequest } from './shared';
import type { BillingSettings, SinglePersonException } from './types';

type Flat = Omit<BillingSettings, 'edi'>; type Key = keyof Flat; type Group = 'approvals' | 'checks' | 'places' | 'claims' | 'facility' | 'posting' | 'denials';
const KEYS: Record<Group, Key[]> = {
  approvals: ['separationOfDuty', 'documenterCannotApprove', 'chargeApproval', 'confirmNoteUnits'], checks: ['eligibilityWindow', 'telehealthMethods', 'outreachNoteTypes', 'billUnreachedAttempts', 'filingWarnDays', 'holdEscalationDays', 'claimTargetDays'], places: ['posByContactMethod'],
  claims: ['chargePolicy', 'maxLinesPerClaim', 'claimsPerBatch', 'noResponseDays', 'statusCheckAfterDays', 'autoSecondary'], facility: ['facility'], posting: ['underpaymentTolerance', 'overpaymentReturnDays', 'contractualCarcs', 'caseRateCarcs'], denials: ['denialCategoryMap'],
};
const TITLE: Record<Group, string> = { approvals: 'Approvals', checks: 'Charge checks', places: 'Place of service by contact method', claims: 'Claims', facility: 'Institutional claims', posting: 'Payment posting', denials: 'Denial causes' };
const WINDOW = { service_date: 'The date of service', same_day: 'The same day only', same_month: 'The whole month' }; const CONTACTS = [['phone', 'Phone call'], ['video', 'Video'], ['text', 'Text message'], ['email', 'Email'], ['street', 'Street outreach'], ['home', 'At the member’s home']] as const;

function useMeanings(on: boolean) { const all = useReference('carc', '', on); return useMemo(() => new Map((all.data?.codes ?? []).map((c) => [c.code, c.description])), [all.data]); }
function useCodeSearch() { const [search, setSearch] = useState(''); const q = useReference('carc', search); return { codes: (q.data?.codes ?? []).slice(0, 50).map((c) => ({ value: c.code, label: `${c.code}  ${c.description}` })), busy: q.isFetching, onSearch: setSearch }; }
/** Payer reason codes, each shown with its official meaning. */
function CodeList({ id, value = [], onChange }: { id?: string; value?: string[]; onChange?: (next: string[]) => void }) {
  const find = useCodeSearch(); const meaning = useMeanings(value.length > 0);
  return <><Select id={id} mode="multiple" className="ss-full" value={value} placeholder="Code or words" onChange={onChange} showSearch={{ filterOption: false, onSearch: find.onSearch }} loading={find.busy} notFoundContent={find.busy ? 'Searching…' : 'No codes match'} options={find.codes} optionLabelProp="value" />
    {value.length > 0 && <ul className="bl-code-words">{value.map((c) => <li key={c}><b className="bl-code">{c}</b> {meaning.get(c)}</li>)}</ul>}</>;
}
/** The agency's own denial cause for chosen reason codes, used before the standard grouping (BILL-200). */
function CauseMap({ id, value = {}, onChange }: { id?: string; value?: Record<string, string>; onChange?: (next: Record<string, string>) => void }) {
  const { picklist } = useMeta(); const find = useCodeSearch(); const codes = Object.keys(value).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })); const meaning = useMeanings(codes.length > 0); const causes = (picklist('denial_root_cause')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  return <div className="bl-cause">
    {codes.map((c) => <div key={c}><span><b className="bl-code">{c}</b> {meaning.get(c)}</span><Select value={value[c]} options={causes} aria-label={`Cause for ${c}`} onChange={(v) => onChange?.({ ...value, [c]: v })} /><Button type="text" icon={<Icon name="close" />} aria-label={`Remove ${c}`} onClick={() => { const { [c]: _gone, ...rest } = value; onChange?.(rest); }} /></div>)}
    <Select id={id} className="ss-full" value={null} placeholder="Add a reason code" onChange={(c: string | null) => { if (c) onChange?.({ ...value, [c]: 'other' }); }} showSearch={{ filterOption: false, onSearch: find.onSearch }} loading={find.busy} notFoundContent={find.busy ? 'Searching…' : 'No codes match'} options={find.codes.filter((c) => !(c.value in value))} />
  </div>;
}

const Tick = ({ name, children, extra }: { name: Key; children: ReactNode; extra?: string }) => <Form.Item name={name} valuePropName="checked" extra={extra}><Checkbox>{children}</Checkbox></Form.Item>;
const Num = ({ name, label, unit, min = 0, max, extra, optional }: { name: Key; label: string; unit: string; min?: number; max: number; extra?: string; optional?: boolean }) => <Form.Item name={name} label={label} extra={extra} rules={optional ? [] : [{ required: true, message: `${label} is required.` }]}><InputNumber min={min} max={max} precision={0} suffix={unit} className="ss-full" /></Form.Item>;

function GroupPanel({ group, saved, onClose }: { group: Group; saved: BillingSettings; onClose: () => void }) {
  const done = useDone(); const { picklist } = useMeta(); const { modal } = App.useApp(); const list = (key: string) => (picklist(key)?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  const body: Record<Group, ReactNode> = {
    approvals: <><Tick name="separationOfDuty" extra="Whoever prepared a claim cannot approve it.">Two people for each claim</Tick><Tick name="documenterCannotApprove">The author of a note cannot approve its claim</Tick><Tick name="chargeApproval" extra="A charge goes on a claim only after someone who may submit claims approves it.">A person approves each charge</Tick><Tick name="confirmNoteUnits" extra="A charge waits until someone confirms its units under Notes, To code.">Billing confirms the units of each note</Tick></>,
    checks: <><Form.Item name="eligibilityWindow" label="An eligibility answer counts for"><Choose options={Object.entries(WINDOW).map(([value, label]) => ({ value, label }))} /></Form.Item><Form.Item name="telehealthMethods" label="Contact methods that are telehealth" extra="Their services get modifier GQ."><Select mode="multiple" options={list('outreach_method')} showSearch={{ optionFilterProp: 'label' }} /></Form.Item><Form.Item name="outreachNoteTypes" label="Notes that are outreach" extra="Their services get modifier U8."><Select mode="multiple" options={list('note_type')} showSearch={{ optionFilterProp: 'label' }} /></Form.Item><Tick name="billUnreachedAttempts" extra="Only when the payer confirmed it.">Bill attempts in which nobody was reached</Tick>
      <Num name="filingWarnDays" label="Warn before the last day to file" unit="days" max={365} /><Num name="holdEscalationDays" label="Tell supervisors about a hold after" unit="days" max={90} extra="0 turns this off." /><Num name="claimTargetDays" label="A ready charge is on a claim within" unit="days" max={90} extra="Later ones are listed under Missing on the Charges page." /></>,
    places: <>{CONTACTS.map(([key, label]) => <Form.Item key={key} name={['posByContactMethod', key]} label={label}><PicklistInput picklist="place_of_service" placeholder="None, the charge waits" /></Form.Item>)}</>,
    claims: <><Form.Item name="chargePolicy" label="The amount charged comes from"><Choose options={[{ value: 'contract', label: 'The payer contract' }, { value: 'fee_schedule', label: 'The agency’s fee schedule' }]} /></Form.Item><Num name="maxLinesPerClaim" label="Most lines on a claim" unit="lines" min={1} max={50} extra="A professional claim holds 50. A contract can set fewer." /><Num name="claimsPerBatch" label="Most claims in a batch" unit="claims" min={1} max={500} /><Num name="noResponseDays" label="No answer from the payer after" unit="days" min={1} max={365} /><Num name="statusCheckAfterDays" label="Ask the payer for the claim status after" unit="days" min={1} max={365} optional extra="Then again every 7 days. Left empty, never." /><Tick name="autoSecondary">Make the claim for the second payer when the first has paid</Tick></>,
    facility: <Form.Item name="facility" noStyle><FacilityDefaults /></Form.Item>,
    posting: <><Form.Item name="underpaymentTolerance" label="A difference up to this is not an underpayment" rules={[{ required: true, message: 'An amount is required.' }]}><InputNumber min={0} max={100} precision={2} prefix="$" className="ss-full" /></Form.Item><Num name="overpaymentReturnDays" label="Overpayments are returned within" unit="days" min={1} max={365} extra="A contract can set its own rule." /><Form.Item name="contractualCarcs" label="Reason codes taken off under the contract"><CodeList /></Form.Item>{saved.caseRateCarcs.length > 0 && <Form.Item name="caseRateCarcs" label="Reason codes paid under a case rate" extra="From before posting rules. A code can be taken off here. A new one is a posting rule."><CodeList /></Form.Item>}</>,
    denials: <Form.Item name="denialCategoryMap" label="The agency’s cause for a reason code"><CauseMap /></Form.Item>,
  };
  return (
    <PanelForm<Flat> title={TITLE[group]} ok="Save" initial={Object.fromEntries(KEYS[group].map((k) => [k, saved[k]])) as Partial<Flat>} onClose={onClose}
      onSave={async (_, form) => {
        const v = form.getFieldsValue(true) as Flat; const out = Object.fromEntries(KEYS[group].filter((k) => k in v).map((k) => [k, k === 'posByContactMethod' ? Object.fromEntries(Object.entries(v.posByContactMethod ?? {}).filter(([, x]) => x)) : v[k] ?? (k === 'facility' || k === 'denialCategoryMap' ? {} : null)])) as Partial<Flat>;
        if (saved.separationOfDuty && out.separationOfDuty === false && !(await new Promise<boolean>((ok) => { modal.confirm({ title: 'Allow one person to prepare and approve claims?', content: 'One person could then prepare, approve and submit a claim without a second look.', okText: 'Allow', okButtonProps: { danger: true }, onOk: () => ok(true), onCancel: () => ok(false) }); }))) return 'stay';
        return done(saveSettings(out), 'Settings saved');
      }}>{body[group]}</PanelForm>
  );
}

function SinglePerson({ exception, canEdit }: { exception: SinglePersonException; canEdit: boolean }) {
  const { meta, can } = useMeta(); const { message } = App.useApp(); const done = useDone(); const [asking, setAsking] = useState<ReasonRequest | null>(null); const [busy, setBusy] = useState(false); const e = exception ?? { status: 'off' }; const nobody = useSecondPerson('exception', canEdit && (e.status === 'off' || (e.status === 'requested' && e.requestedBy === meta.user.id)));
  const run = async (path: string, said: string) => { setBusy(true); try { await done(billingPost(path, {}), said); } catch (x) { message.error(errorText(x)); } finally { setBusy(false); } }; const by = (who?: string | null) => who ?? 'someone';
  return (
    <span className="bl-needs">
      <span className="bl-row">
        {e.status === 'off' ? 'Off' : e.status === 'requested' ? <Status tone="warn">Waits for approval</Status> : <Status tone="warn">On</Status>}
        {canEdit && e.status === 'off' && <Button size="small" onClick={() => setAsking({ title: 'Ask for the single-person exception', about: 'It is used after a second person with setup rights approves it.', okText: 'Ask for approval', onSubmit: (reason) => done(billingPost('/single-person-exception/request', { reason }), 'Sent for approval') })}>Ask for it</Button>}
        {canEdit && e.status === 'requested' && (e.requestedBy === meta.user.id ? <Button size="small" loading={busy} onClick={() => void run('/single-person-exception/off', 'Request taken back')}>Take back</Button> : <>{can('billing.approve_setup') && <Button size="small" loading={busy} onClick={() => void run('/single-person-exception/approve', 'Exception turned on')}>Approve</Button>}<Button size="small" type="text" loading={busy} onClick={() => void run('/single-person-exception/off', 'Request refused')}>Refuse</Button></>)}
        {canEdit && e.status === 'on' && <Button size="small" loading={busy} onClick={() => void run('/single-person-exception/off', 'Exception turned off')}>Turn off</Button>}
      </span>
      <span className="bl-under">{e.status === 'off' ? 'Write-offs, refunds, returned overpayments, setup changes and reopening a month need two people.' : `Asked by ${by(e.requestedByName)}, ${e.status === 'on' ? `approved by ${by(e.approvedByName)}, ${formatDateTime(e.approvedAt)}` : formatDateTime(e.requestedAt)}. ${e.reason ?? ''}`}</span>
      {canEdit && <Notice of={[nobody]} />}<ReasonModal request={asking} onClose={() => setAsking(null)} />
    </span>
  );
}

function Settings({ s }: { s: BillingSettings }) {
  const { can } = useMeta(); const pick = usePickLabel(); const [open, setOpen] = useState<Group | null>(null); const edit = (g: Group) => can('setup.agency') && (() => setOpen(g)); const days = (n: number | null | undefined) => count(Number(n ?? 0), 'day'); const names = (list: string, v: string[]) => v.map((x) => pick(list, x)).join(', ') || <None />;
  const facility = facilityFacts(s.facility ?? {}).filter(Boolean); const causes = Object.entries(s.denialCategoryMap ?? {});
  return <>
    <EditableFacts title={TITLE.approvals} onEdit={edit('approvals')} items={[['Two people for each claim', yes(s.separationOfDuty)], ['Note author cannot approve', yes(s.documenterCannotApprove)], ['A person approves each charge', yes(s.chargeApproval)], ['Billing confirms the units of notes', yes(s.confirmNoteUnits)], ['Single-person exception', <SinglePerson key="s" exception={s.singlePersonException} canEdit={can('setup.agency')} />]]} />
    <EditableFacts title={TITLE.checks} onEdit={edit('checks')} items={[['An eligibility answer counts for', WINDOW[s.eligibilityWindow]], ['Telehealth contacts', names('outreach_method', s.telehealthMethods)], ['Outreach notes', names('note_type', s.outreachNoteTypes)], ['Attempts without contact', s.billUnreachedAttempts ? 'Billed' : 'Not billed'], ['Warning before the last day to file', days(s.filingWarnDays)], ['Supervisors hear about a hold after', s.holdEscalationDays ? days(s.holdEscalationDays) : <None>Never</None>], ['A ready charge is on a claim within', days(s.claimTargetDays)]]} />
    <EditableFacts title={TITLE.places} onEdit={edit('places')} items={CONTACTS.map(([key, label]) => [label, s.posByContactMethod?.[key] ? pick('place_of_service', s.posByContactMethod[key]) : <None>None, the charge waits</None>])} />
    <EditableFacts title={TITLE.claims} onEdit={edit('claims')} items={[['The amount charged comes from', (s.chargePolicy ?? 'contract') === 'contract' ? 'The payer contract' : <Link to={paths.setupAt('fees')}>The agency’s fee schedule</Link>], ['Lines on a claim', `Up to ${s.maxLinesPerClaim}`], ['Claims in a batch', `Up to ${s.claimsPerBatch}`], ['No answer from the payer after', days(s.noResponseDays)], ['Claim status is asked after', s.statusCheckAfterDays ? days(s.statusCheckAfterDays) : <None>Never</None>], ['Claims for the second payer', s.autoSecondary ? 'Made when the first has paid' : 'Made by hand']]} />
    <EditableFacts title={TITLE.facility} onEdit={edit('facility')} items={facility.length ? facility : [['Standing values', <None key="n" />]]} />
    <EditableFacts title={TITLE.posting} onEdit={edit('posting')} items={[['Automatic posting and reason codes', <Link key="p" to={paths.postingRules}>Posting rules</Link>], ['Difference that is no underpayment', `Up to ${money(s.underpaymentTolerance)}`], ['Overpayments are returned within', days(s.overpaymentReturnDays)], ['Reason codes taken off under the contract', s.contractualCarcs.join(', ') || <None />], s.caseRateCarcs.length > 0 && ['Reason codes paid under a case rate', s.caseRateCarcs.join(', ')]]} />
    <EditableFacts title={TITLE.denials} onEdit={edit('denials')} items={causes.length ? causes.map(([c, cause]) => [<span key={c}>Reason code {c}</span>, pick('denial_root_cause', cause)]) : [['The agency’s own', <None key="n">None, the standard grouping is used</None>]]} />
    {open && <GroupPanel group={open} saved={s} onClose={() => setOpen(null)} />}
  </>;
}

export function SetupClaimSettings() {
  const query = useSettings();
  return <SetupPage title="Claim settings"><Loaded query={query} rows={10} title="Could not load claim settings">{(d) => <Settings s={d.settings} />}</Loaded></SetupPage>;
}
