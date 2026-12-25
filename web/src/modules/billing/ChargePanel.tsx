// One charge, in a panel beside the list: what stands in its way with the place to fix it, then the service, who pays, the money, the member's
// other services that day, and its history. Follows the charge detail of the leading practice systems. Opened from any list with ?charge=<id>.
import { useRecordOffers } from '../../platform/RecordOffers';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Skeleton, type MenuProps } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate, formatDateTime, formatMoney, formatTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { ActivityTimeline } from '../../platform/ActivityTimeline';
import { RecordHistory } from '../../platform/RecordPage';
import { ResultTag } from './remitShared';
import { DataTable } from '../../platform/DataTable';
import { useRecord } from '../../lib/records';
import { Choose } from '../../ui/Choose';
import { Facts, Fold, Folds, MoreActions, Notice, Section } from '../../ui/Page';
import { useFundingFlag } from '../workforce/funding/flagNotice';
import { act } from '../cards/data';
import { CodeWords } from './facilityShared';
import { Service } from './Service';
import type { Coded } from './shared';
import { ChargeCostCode, ChargeFunding } from './ChargeFunding';
import { useCorrection } from './ChargeForm';
import { BillMemberDialog, BillPayerDialog, blocking, ChargeStepDialog, CopayDialog, diagnosesOf, DisclosureDialog, DrugDialog, findingSituation, isOpen, takesDrug, useChargeStep, warningsOf, type ChargeStep } from './chargeShared';
import { fixFor } from './fixes';
import { billingPost, useBillingRefresh, useSettings } from './data';
import { ChargeLedger } from './Ledger';
import { RecordsCard } from './RecordsCard';
import { codeText, count, DeadlineTag, errorText, FormDialog, label, LoadError, Money, paths, PickTag, ReasonField, usePickLabel } from './shared';
import type { Charge, Finding } from './types';

type Ask = ChargeStep | 'member' | 'payer' | 'copay' | 'drug' | 'disclosure' | 'overlap';
const modifiersOf = (c: Coded): string[] => [c.modifier_1, c.modifier_2, c.modifier_3, c.modifier_4, ...(Array.isArray(c.modifiers) ? c.modifiers : [])].filter((m): m is string => typeof m === 'string' && m !== '');
export interface ChargeDrawerProps { chargeId: string | null; onClose: () => void; /** Makes a claim of the charge; left out where that is not offered. */ onBuild?: (ids: string[]) => void }

export function ChargeDrawer({ chargeId, onClose, onBuild }: ChargeDrawerProps) {
  const query = useRecord('service_line', chargeId ?? undefined); const charge = chargeId && query.data?.id === chargeId ? (query.data as Charge) : undefined;
  if (chargeId && charge) return <OneCharge key={charge.id} charge={charge} onClose={onClose} onBuild={onBuild} />;
  return <Drawer open={Boolean(chargeId)} onClose={onClose} size={640} rootClassName="bl-phone-drawer" title="Charge">{query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load this charge" /> : <Skeleton active paragraph={{ rows: 10 }} />}</Drawer>;
}

function OneCharge({ charge, onClose, onBuild }: { charge: Charge; onClose: () => void; onBuild?: (ids: string[]) => void }) {
  // The correction takes the place of the charge in the same panel: never a panel on a panel.
  const [correcting, setCorrecting] = useState<{ field: string | null } | null>(null);
  return correcting ? <Correcting charge={charge} field={correcting.field} onBack={() => setCorrecting(null)} /> : <Shown charge={charge} onClose={onClose} onBuild={onBuild} onCorrect={(field) => setCorrecting({ field })} />;
}
function Correcting({ charge, field, onBack }: { charge: Charge; field: string | null; onBack: () => void }) {
  const c = useCorrection(charge, field, onBack);
  return <Drawer open onClose={c.cancel} size={640} rootClassName="bl-phone-drawer" title={`Correct charge ${charge.number}`} footer={c.footer}>{c.body}</Drawer>;
}

function Shown({ charge, onClose, onBuild, onCorrect }: { charge: Charge; onClose: () => void; onBuild?: (ids: string[]) => void; onCorrect: (field: string | null) => void }) {
  const offers = useRecordOffers('service_line', charge.id);
  const { can, meta, picklist } = useMeta(); const { message } = App.useApp(); const refresh = useBillingRefresh(); const step = useChargeStep(); const pick = usePickLabel(); const settings = useSettings(); const twice = useFundingFlag({ service: charge.id });
  const [ask, setAsk] = useState<Ask | null>(null); const [finding, setFinding] = useState<Finding | null>(null); const [busy, setBusy] = useState(false);
  const memberBilling = Boolean((meta.agency.settings as { billing?: { memberBilling?: { on?: boolean } } } | null)?.billing?.memberBilling?.on);
  const open = isOpen(charge); const canEdit = can('service_line.edit'); const canCorrect = canEdit && (open || (charge.status === 'on_claim' && Boolean(charge.claim_id))); const mayDecide = can('billing.submit'); const toApprove = open && charge.status !== 'held' && Boolean(settings.data?.settings.chargeApproval) && !charge.approved_at;
  const canClaim = open && charge.status !== 'held' && !charge.self_pay && !toApprove && can('claim.create') && onBuild;
  const run = async (work: () => Promise<unknown>, done?: string) => { setBusy(true); try { await work(); if (done) message.success(done); refresh(); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  const shown = [...blocking(charge), ...(open ? warningsOf(charge) : [])];
  const situations = shown.map((f) => findingSituation(charge, f, {
    canCorrect, onCorrect, tells: (reason) => picklist('hold_reason')?.options.find((x) => x.value === reason)?.tells, onAccept: (open || (canCorrect && f.code === 'units_changed')) && canEdit && mayDecide && f.code !== 'possible_overlap' && (f.code !== 'no_authorization' || can('billing.release_held')) ? (x) => { setFinding(x); setAsk('accept'); } : undefined,
    other: f.code === 'possible_overlap' && open && (mayDecide || can('notes.cosign')) ? <Button size="small" onClick={() => setAsk('overlap')}>Decide</Button> : f.code === 'sensitive_disclosure' && can('phi.sensitive') ? <Button data-saves size="small" onClick={() => setAsk('disclosure')}>Record basis</Button>
      : f.code === 'manual_hold' && open && canEdit ? <Button size="small" onClick={() => setAsk('release')}>Release</Button> : f.code === 'ndc_missing' && open && canEdit ? <Button size="small" onClick={() => setAsk('drug')}>Add drug</Button> : undefined,
  }));
  // The notice opens the form at the field it names. A second button for the same form would be a choice between two equal things.
  const inNotice = canCorrect && shown.some((f) => fixFor(f, charge, { canCorrect })?.field);
  const items = ([
    inNotice && { key: 'correct', label: 'Correct another field', onClick: () => onCorrect(null) },
    open && canEdit && { key: 'recheck', label: 'Check again', onClick: () => void run(() => billingPost(`/charges/${charge.id}/recheck`), 'Charge checked') },
    open && canEdit && !charge.manual_hold && { key: 'hold', label: 'Put on hold', onClick: () => setAsk('hold') },
    open && canEdit && takesDrug(charge) && { key: 'drug', label: charge.ndc ? 'Edit drug' : 'Add drug', onClick: () => setAsk('drug') },
    open && mayDecide && charge.approved_at && { key: 'unapprove', label: 'Unapprove', onClick: () => void step('withdraw_charge_approval', { charge_ids: [charge.id] }, 'back to review').catch((e: Error) => message.error(e.message)) },
    memberBilling && open && canEdit && !charge.self_pay && { key: 'member', label: 'Bill member', onClick: () => setAsk('member') },
    memberBilling && canEdit && !charge.self_pay && charge.status !== 'non_billable' && { key: 'copay', label: Number(charge.copay_due) > 0 ? 'Edit copay' : 'Add copay', onClick: () => setAsk('copay') },
    charge.self_pay && canEdit && !Number(charge.paid) && { key: 'payer', label: 'Bill payer', onClick: () => setAsk('payer') },
    open && canEdit && { type: 'divider' as const }, open && canEdit && { key: 'drop', label: 'Mark not billable', onClick: () => setAsk('not_billable') },
  ] as Array<NonNullable<MenuProps['items']>[number] | false>).filter((x) => x !== false && x !== null && x !== undefined && Boolean(x)) as NonNullable<MenuProps['items']>;
  const main = charge.status === 'non_billable' && !charge.voided_at && canEdit ? <Button type="primary" loading={busy} onClick={() => void step('restore_charges', { charge_ids: [charge.id] }, 'returned to billing').catch((e: Error) => message.error(e.message))}>Put back in billing</Button>
    : toApprove && mayDecide ? <Button type="primary" loading={busy} onClick={() => void step('approve_charges', { charge_ids: [charge.id] }, 'approved').catch((e: Error) => message.error(e.message))}>Approve</Button>
      : canClaim ? <Button type="primary" onClick={() => { onBuild([charge.id]); onClose(); }}>Create claim</Button> : null;
  const link = (object: string, field: keyof Charge) => { const id = charge[field] as string | null; return id ? <Link to={paths.record(object, id)}>{label(charge, String(field), 'Open')}</Link> : null; };
  const steps = charge.check_results?.filing?.steps ?? [];
  const dx = diagnosesOf(charge); const accepted = (charge.overrides ?? []) as Array<{ code: string; by_name?: string; at?: string; reason?: string; message?: string }>; const said = (code: string) => (charge.check_results?.findings ?? []).find((f) => f.code === code)?.message;
  const money = ([['Expected', charge.expected], ['Allowed', charge.allowed], ['Paid', charge.paid], ['Adjusted', charge.adjusted], ['Member owes', charge.patient_responsibility], ['Written off', charge.written_off], ['Copay', charge.copay_due]] as const).filter(([k, v]) => k === 'Expected' || Number(v)).map(([k, v]) => [k, <Money key={k} value={v} />] as [string, React.ReactNode]);
  return (
    <Drawer open onClose={onClose} size={640} rootClassName="bl-phone-drawer" title={<span className="bl-row">Charge {charge.number}<PickTag list="line_status" value={charge.status} /></span>} extra={<MoreActions items={items} folded={offers.menu} />}
      footer={main || (canCorrect && !inNotice) ? <div className="ss-drawer-footer">{canCorrect && !inNotice && <Button onClick={() => onCorrect(null)}>Correct</Button>}{main}</div> : null}>
      {offers.banner}
      <div className="bl-charge-head">
        <div><h2>{codeText(charge) || !charge.charge_label ? <Service row={charge} inline /> : charge.charge_label}</h2>
          <p><Link to={paths.record('member', charge.member_id)}>{label(charge, 'member_id', 'Member')}</Link>, {formatDate(charge.service_date)}{charge.service_to && charge.service_to.slice(0, 10) !== charge.service_date.slice(0, 10) ? ` to ${formatDate(charge.service_to)}` : ''}{charge.start_time ? `, ${formatTime(charge.start_time)}${charge.end_time ? ` to ${formatTime(charge.end_time)}` : ''}` : ''}</p></div>
        <Money value={charge.charge} strong />
      </div>
      <Notice of={[...(charge.status === 'member_bill' || (charge.self_pay && charge.status === 'paid') ? [] : situations), twice,
        charge.status === 'non_billable' && { tone: 'info' as const, title: charge.non_billable_reason ?? charge.void_reason ?? 'No reason recorded', why: [label(charge, 'non_billable_by', ''), charge.non_billable_at ? formatDateTime(charge.non_billable_at) : ''].filter(Boolean).join(', ') || undefined },
        charge.self_pay && { tone: 'info' as const, title: 'The member is billed for this charge', action: <Link className="ant-btn ant-btn-default ant-btn-sm" to={`/billing/member-accounts/${charge.member_id}`}>Member account</Link> }]} />
      <Section title="Service">
        <Facts items={[
          ['Units', <>{charge.units}{charge.minutes ? `, from ${count(Number(charge.minutes), 'minute')}` : ''}</>], ['Diagnoses', dx.length ? <span className="bl-code">{dx.map((d, i) => `${String.fromCharCode(65 + i)} ${d}`).join('  ')}</span> : 'None'],
          modifiersOf(charge).length > 0 && ['Modifiers', <ul key="m" className="bl-plain-list">{modifiersOf(charge).map((m) => <li key={m}><CodeWords set="modifier" code={m} /></li>)}</ul>],
          ['Place of service', <PickTagText key="p" list="place_of_service" value={charge.place_of_service} />], ['Rendering provider', [label(charge, 'rendering_user_id', ''), pick('staff_classification', charge.staff_classification)].filter(Boolean).join(', ')],
          charge.supervising_user_id && ['Supervising provider', label(charge, 'supervising_user_id')], charge.referring_provider_id && ['Referring provider', label(charge, 'referring_provider_id')], charge.ndc && ['Drug', `${charge.ndc}, ${charge.ndc_quantity} ${pick('drug_unit', charge.ndc_unit)?.toLowerCase() ?? ''}`],
          [charge.note_id ? 'Note' : charge.outreach_attempt_id ? 'Outreach attempt' : 'Source', charge.note_id ? <Link key="n" to={`/notes/${charge.note_id}`}>{label(charge, 'note_id', 'Open')}</Link> : charge.outreach_attempt_id ? link('outreach_attempt', 'outreach_attempt_id') : 'Entered manually'], charge.line_note && ['Line note', charge.line_note],
          (charge.telehealth || charge.is_outreach || charge.encounter_only) && ['Kind', [charge.telehealth && 'Telehealth', charge.is_outreach && 'Outreach', charge.case_rate_line_id ? 'Paid under case rate' : charge.encounter_only && 'Reported only'].filter(Boolean).join(', ')],
          Boolean(charge.check_results?.set_by?.length) && ['Filled in by a rule', charge.check_results!.set_by!.map((s) => `${s.name} (version ${s.version})`).join(', ')],
          Boolean(charge.case_rate_line_id) && ['Month paid on', <Link key="m" to={`${paths.charges}?tab=all&charge=${String(charge.case_rate_line_id)}`}>{label(charge, 'case_rate_line_id', 'Open')}</Link>],
        ]} />
      </Section>
      <Section title="Payer">
        <Facts items={[
          ['Payer', link('payer', 'payer_id') ?? 'None'], charge.coverage_id && ['Coverage', link('coverage', 'coverage_id')], ['Authorization', link('authorization', 'authorization_id') ?? 'None'], ['Paid by', charge.self_pay ? 'The member' : <ChargeFunding key="f" charge={charge} canEdit={canEdit} />], (picklist('wf_cost_code')?.options.some((o) => o.active !== false) || charge.cost_code) && ['Cost code', <ChargeCostCode key="cc" charge={charge} canEdit={canEdit} />], charge.program_id && ['Program', link('program', 'program_id')], charge.episode_id && ['Case', link('episode', 'episode_id')],
          charge.contract_id && ['Contract', <Link key="c" to={paths.setupAt('contracts', String(charge.contract_id))}>{label(charge, 'contract_id', 'Open')}</Link>], charge.claim_id && ['Claim', <Link key="cl" to={paths.claim(charge.claim_id)}>{label(charge, 'claim_id', 'Open')}</Link>], ...(charge.claim_id || !charge.filing_deadline ? [] : steps.length > 1 ? steps.map((s): [string, React.ReactNode] => [s.reduce_percent ? `Paid ${s.reduce_percent}% less if submitted after` : 'Paid in full if sent by', <DeadlineTag key={s.until} date={s.until} />]) : [['Filing deadline', <DeadlineTag key="d" date={charge.filing_deadline} />] as [string, React.ReactNode]]),
        ]} />
      </Section>
      <Section title="Amounts"><Facts items={[...money, Number(charge.balance) !== Number(charge.charge) && ['Balance', <Money key="b" value={charge.balance} strong />], charge.charge_source && ['Price from', pick('charge_source', charge.charge_source)], charge.result && ['Result', <ResultTag key="r" value={charge.result} />]]} /></Section>
      <SameDay charge={charge} />
      {accepted.length > 0 && <Section title="Accepted checks" count={accepted.length}><ul className="bl-plain-list">{accepted.map((o) => <li key={`${o.code}-${o.at}`}><b>{said(o.code) ?? 'Check accepted'}</b><br /><span className="ss-quiet">{[o.reason, o.by_name, o.at && formatDateTime(o.at)].filter(Boolean).join(', ')}</span></li>)}</ul></Section>}
      <Folds>
        {(charge.claim_id || Number(charge.paid) > 0) && <Fold title="Payments and follow-up" summary={Number(charge.paid) > 0 ? `${formatMoney(charge.paid)} paid` : 'None paid'}>
          <RecordsCard object="remittance_line" title="Payments and adjustments" addText="" empty="No payments" readOnly filters={[{ field: 'service_line_id', op: 'eq', value: charge.id }]} columns={['remittance_id', 'paid', 'allowed', 'patient_responsibility', 'adjustment_summary', 'posted']} />
          <RecordsCard object="work_item" title="Denials and follow-up" addText="" empty="No follow-up" readOnly filters={[{ field: 'service_line_id', op: 'eq', value: charge.id }]} columns={['number', 'type', 'status', 'amount', 'payer_reason_codes', 'follow_up_on']} />
          <ChargeLedger chargeId={charge.id} />
        </Fold>}
        <Fold title="History" summary={charge.check_results?.checked_at ? `Last checked ${formatDateTime(charge.check_results.checked_at)}` : undefined}><ActivityTimeline object="service_line" id={charge.id} canAdd={canEdit} /></Fold>
        <Fold title="Change history"><RecordHistory object="service_line" id={charge.id} /></Fold>
      </Folds>
      {ask === 'member' ? <BillMemberDialog charge={charge} onClose={() => setAsk(null)} /> : ask === 'payer' ? <BillPayerDialog charge={charge} onClose={() => setAsk(null)} /> : ask === 'copay' ? <CopayDialog charge={charge} onClose={() => setAsk(null)} /> : ask === 'drug' ? <DrugDialog charge={charge} onClose={() => setAsk(null)} />
        : ask === 'disclosure' ? <DisclosureDialog charge={charge} onClose={() => setAsk(null)} /> : ask === 'overlap' ? <OverlapDialog charge={charge} onClose={() => setAsk(null)} /> : ask ? <ChargeStepDialog step={ask} charges={[charge]} finding={finding} onClose={() => { setAsk(null); setFinding(null); }} /> : null}
    </Drawer>
  );
}
/** A picklist value as plain words, without a colored tag. */
function PickTagText({ list, value }: { list: string; value: string | null }) { const pick = usePickLabel(); return <>{pick(list, value) || 'None'}</>; }

interface DayService { id: string; number: string; start_time: string | null; end_time: string | null; service_code: string | null; modifiers: string[]; units: number; status: string; staff: string | null; program: string | null; claim: string | null }
const useSameDay = (id: string) => useQuery({ queryKey: ['billing', 'same-day', id], queryFn: () => act<{ services: DayService[] }>('get_same_day_services', { charge_id: id }) });
const times = (s: DayService) => (s.start_time ? `${formatTime(s.start_time)}${s.end_time ? ` to ${formatTime(s.end_time)}` : ''}` : 'No time');
/** The member's services of that day beside each other, to judge a repeat or shared time. */
function SameDay({ charge }: { charge: Charge }) {
  const q = useSameDay(charge.id); const list = q.data?.services ?? []; if (list.length < 2) return null;
  return (
    <Section title="Services this day" count={list.length}>
      <DataTable<DayService> scroll={{ x: 'max-content' }} size="small" rowKey="id" dataSource={list} pagination={false} cards={['Time', 'Staff', 'Status']} opens={{ to: (s) => `${paths.charges}?tab=all&charge=${s.id}`, when: (s) => s.id !== charge.id }} columns={[
        { title: 'Charge', render: (_, s) => <b>{s.id === charge.id ? 'This charge' : s.number}</b> }, { title: 'Time', render: (_, s) => times(s) }, { title: 'Code', render: (_, s) => <Service row={s} short /> }, { title: 'Units', align: 'right', dataIndex: 'units' }, { title: 'Staff', dataIndex: 'staff' }, { title: 'Status', render: (_, s) => <PickTag list="line_status" value={s.status} /> },
      ]} />
    </Section>
  );
}
/** Services that share time: a supervisor or biller says what the review found. */
function OverlapDialog({ charge, onClose }: { charge: Charge; onClose: () => void }) {
  const q = useSameDay(charge.id); const { message } = App.useApp(); const refresh = useBillingRefresh(); const shares = (s: DayService) => s.id === charge.id || (s.status !== 'non_billable' && Boolean(s.start_time && s.end_time && charge.start_time && charge.end_time) && s.start_time! < charge.end_time! && s.end_time! > charge.start_time!); const list = (q.data?.services ?? []).filter(shares);
  return (
    <FormDialog<{ outcome: 'all_valid' | 'not_billable' | 'correct_time'; other_id?: string; reason: string }> wide title="Review overlapping time" ok="Save decision" initial={{ other_id: charge.id }} onClose={onClose}
      onSave={async (v) => { await act('resolve_overlap', { charge_id: charge.id, outcome: v.outcome, other_id: v.outcome === 'all_valid' ? null : v.other_id, reason: v.reason.trim() }); message.success('Decision saved'); refresh(); }}>
      {(form) => (
        <>
          <ul className="bl-plain-list bl-form-lines">{list.map((s) => <li key={s.id}><b>{s.id === charge.id ? 'This charge' : s.number}</b> {times(s)}, <Service row={s} short inline />, {s.staff ?? 'no staff'}</li>)}</ul>
          <Form.Item name="outcome" label="Review result" rules={[{ required: true, message: 'Review result is required.' }]}><Choose options={[{ value: 'all_valid', label: 'All services are valid', note: 'Each one can be billed.' }, { value: 'not_billable', label: 'One is not billable', note: 'Removed from billing and kept on record.' }, { value: 'correct_time', label: 'A time is wrong', note: 'The note author gets a task to correct it.' }]} /></Form.Item>
          <Form.Item noStyle dependencies={['outcome']}>{() => (['not_billable', 'correct_time'].includes(String(form.getFieldValue('outcome'))) ? <Form.Item name="other_id" label="Which one" rules={[{ required: true, message: 'Choose the service.' }]}><Choose options={list.map((s) => ({ value: s.id, label: s.id === charge.id ? `This charge, ${times(s)}` : `${s.number}, ${times(s)}` }))} /></Form.Item> : null)}</Form.Item>
          <ReasonField />
        </>
      )}
    </FormDialog>
  );
}
