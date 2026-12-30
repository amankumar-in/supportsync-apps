// The route register: for each payer and kind of transaction, how it travels, who owns it and (for an electronic route) the onboarding proof. A real claim cannot
// go out without an approved route. Above it stands what each payer and program still needs before billing. No password is asked for anywhere on these pages.
import { App, Button, Checkbox, Form, Input, Skeleton, Steps } from 'antd';
import { PartTabs } from '../../platform/Views';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput, PicklistInput, UserInput } from '../../platform/FieldInput';
import { useSize } from '../../ui/size';
import { Choose } from '../../ui/Choose';
import { Count, Facts, Head, MoreActions, Nothing, Notice, Page, Section, Status, type Tone } from '../../ui/Page';
import { RecordFiles } from '../documents/files/RecordFiles';
import { billingPatch, billingPost, useBilling } from './data';
import { InvoiceTemplateDialog, type InvoiceTemplate } from './InvoiceTemplate';
import { useDone } from './memberShared';
import { useSecondPerson } from './SecondPerson';
import { count, errorText, FormDialog, LoadError, paths, ReasonModal, required, usePickLabel, type ReasonRequest } from './shared';
import { EditableFacts, None, PanelForm, SetupPage } from './setupShared';
import { PayerFilter, usePayers } from './payerFilter';

interface Step { key: string; label: string; help: string; required: boolean; one_of?: boolean }
interface Route {
  id: string; number: string; payer_id: string; transaction: string; route_type: string; status: string; owner_user_id: string | null; backup_user_id: string | null; clearinghouse_name: string | null;
  portal_users: string[] | null; enrollment_evidence: string | null; agreement_reference: string | null; test_evidence: string | null; starts_on?: string | null; ends_on?: string | null; payer_identifiers: string | null; destination: string | null; medicare?: boolean; steps?: Step[]; enrollment_state: string | null; registered_npis: string | null; agreement_renews_on: string | null; data_use_accepted: boolean | null; confirmation_reference: string | null; confirmed_on: string | null; notes: string | null; acceptance_evidence: string | null; invoice_template: InvoiceTemplate | null; printed_form: string | null; signature_wording: string | null;
  onboarding: Record<string, { done: boolean; on?: string | null; reference?: string | null }> | null; prepared_by: string | null; approved_at: string | null; last_used_at: string | null; status_reason: string | null; gaps: string[]; electronic: boolean; stage: string; stages: string[]; ways?: string[]; waiting_ways?: string[]; stage_log: Array<{ stage: string; at: string }> | null;
}
interface Register { payers: Array<{ id: string; name: string; category?: string | null }>; routes: Route[]; onboarding: Step[]; allowed: Record<string, string[]>; can_edit: boolean; can_approve: boolean; two_people: boolean }
interface Readiness { contracts: Array<{ contract_id: string; name: string; payer: string; program: string | null; ready: boolean; missing: Array<{ item: string; why: string; where: string }> }> }
/** The state approves real-time checks and batch files separately. */
const WAY: Record<string, string> = { real_time: 'real-time checks', batch: 'batch files' };
const TONE: Record<string, Tone> = { approved: 'good', draft: 'warn', suspended: 'bad', retired: 'none' }; const useRegister = () => useBilling<Register>(['routes'], '/routes');

/** Where a missing item is filled in: the contract itself, or the page the server names. */
const place = (where: string, contract: string) => (where === 'Routes' ? paths.setupAt('routes') : where === 'Service codes' ? paths.setupAt('codes') : where === 'Billing providers' ? paths.setupAt('providers') : `${paths.setupAt('contracts', contract)}?tab=terms`);

export function SetupRoutes() {
  const phone = useSize() === 'phone'; const { personName } = useMeta(); const pick = usePickLabel(); const [params, setParams] = useSearchParams(); const q = useRegister(); const ready = useBilling<Readiness>(['readiness'], '/readiness'); const d = q.data; const payer = params.get('payer'); const tab = params.get('show') === 'ready' ? 'ready' : 'routes';
  const name = (id: string) => d?.payers.find((p) => p.id === id)?.name ?? ''; const wanted = usePayers().ids(payer); const rows = (d?.routes ?? []).filter((r) => !wanted || wanted.includes(r.payer_id)); const contracts = ready.data?.contracts ?? []; const open = contracts.filter((c) => !c.ready).length;
  const put = (key: string, v: string | null) => setParams((now) => { const next = new URLSearchParams(now); if (v) next.set(key, v); else next.delete(key); return next; }, { replace: true });
  return (
    <SetupPage title="Routes">
      <PartTabs activeKey={tab} onChange={(k) => put('show', k === 'ready' ? k : null)} items={[{ key: 'routes', label: 'Routes' }, { key: 'ready', label: <>Ready to bill{open ? <Count n={open} /> : null}</> }]} />
      {tab === 'ready' ? (ready.error ? <LoadError error={ready.error} onRetry={() => void ready.refetch()} title="Could not load what is missing" /> : (
        <DataTable<Readiness['contracts'][number]> opens={{ to: (c) => paths.setupAt('contracts', c.contract_id) }} rowKey="contract_id" loading={ready.isLoading} dataSource={contracts} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Payer', 'Program', 'Still missing']} locale={{ emptyText: <Nothing title="No active payer contracts" /> }}
          columns={[
            { title: 'Contract', key: 'n', render: (_, c) => <span className="bl-needs"><b>{c.name}</b></span> }, { title: 'Payer', key: 'p', render: (_, c) => c.payer }, { title: 'Program', key: 'g', render: (_, c) => c.program ?? 'All programs' },
            { title: 'Still missing', key: 'm', render: (_, c) => (c.ready ? <Status tone="good">Ready for a test claim</Status> : <ul className="bl-missing">{c.missing.map((m) => <li key={m.item}><Link to={place(m.where, c.contract_id)}>{m.item}</Link><span className="bl-under">{m.why}</span></li>)}</ul>) },
          ]} />
      )) : q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load routes" /> : <section className="pg-sheet">
        <div className="ss-list-toolbar"><PayerFilter value={payer} className="bl-filter-wide" only={d?.payers.map((p) => p.id)} onChange={(v) => put('payer', v ?? null)} /></div>
        {!rows.length ? (q.isLoading ? <Skeleton active /> : <Nothing title="No routes" />) : [...new Set(rows.map((r) => r.payer_id))].map((id) => { const own = rows.filter((r) => r.payer_id === id).sort((a, b) => Number(b.status === 'approved') - Number(a.status === 'approved')); const good = own.filter((r) => r.status === 'approved').length; return <Section key={id} title={<span className="bl-payer-name">{name(id)}<small>{good ? `${good} of ${own.length} approved` : 'None approved yet'}</small></span>}>
        <DataTable<Route> once className="bl-routes" opens={{ to: (r) => paths.setupAt('routes', r.id) }} rowKey="id" dataSource={own} pagination={false} scroll={{ x: 'max-content' }} cards={['Standing', 'Submission method', 'Owner']}
          columns={[
            { title: 'What is sent', key: 't', render: (_, r) => <b>{pick('route_transaction', r.transaction)}</b> }, { title: 'Submission method', key: 'w', render: (_, r) => pick('route_type', r.route_type) },
            { title: phone ? 'Standing' : 'Status', key: 's', render: (_, r) => <span className="bl-row"><Status tone={r.status === 'draft' ? 'info' : TONE[r.status] ?? 'none'}>{r.status === 'draft' ? pick('route_stage', r.stage) : pick('route_status', r.status)}</Status>{r.status === 'draft' && <span className="bl-under">{r.gaps.length ? `${count(r.gaps.length, 'item')} missing` : 'Ready to approve'}</span>}</span> },
            { title: 'Owner', key: 'o', render: (_, r) => (r.owner_user_id ? personName(r.owner_user_id) : <None>No one</None>) }, { title: 'Last used', key: 'l', render: (_, r) => (r.last_used_at ? formatDateTime(r.last_used_at) : <None>Never</None>) },
          ]} /></Section>; })}
      </section>}
    </SetupPage>
  );
}

function RoutePanel({ route: r, allowed, onClose }: { route: Route; allowed: string[]; onClose: () => void }) {
  const done = useDone(); const pick = usePickLabel(); type Values = Partial<Omit<Route, 'portal_users'>> & { portal_users?: string };
  return (
    <PanelForm<Values> title="Change route" ok="Save route" onClose={onClose} initial={{ ...r, portal_users: (r.portal_users ?? []).join('\n'), printed_form: r.printed_form ?? 'not_confirmed' }}
      onSave={(v) => done(billingPatch(`/routes/${r.id}`, { ...v, ...(v.portal_users === undefined ? {} : { portal_users: v.portal_users.split('\n').map((s) => s.trim()).filter(Boolean) }) }), 'Route saved')}>
      {(form) => <Form.Item noStyle shouldUpdate>{() => { const t = form.getFieldValue('route_type') as string; const line = (name: string, label: string, placeholder?: string, extra?: string, maxLength = 500) => <Form.Item name={name} label={label} extra={extra}><Input maxLength={maxLength} placeholder={placeholder} /></Form.Item>; return <>
        <Form.Item name="route_type" label="Submission method" rules={[required('Submission method')]}><Choose options={allowed.map((value) => ({ value, label: pick('route_type', value) }))} /></Form.Item>
        <div className="bl-form-row"><Form.Item name="owner_user_id" label="Owner"><UserInput /></Form.Item><Form.Item name="backup_user_id" label="Backup"><UserInput /></Form.Item></div>
        {t === 'portal' && <Form.Item name="portal_users" label="Portal account holders" extra="One name on each line. No passwords."><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>}
        {t === 'paper' && r.transaction === 'claims_out' && <><Form.Item name="printed_form" label="Claim forms printed by software"><PicklistInput picklist="printed_form" /></Form.Item>{form.getFieldValue('printed_form') === 'accepted' && line('signature_wording', 'Signature box text', 'SIGNATURE ON FILE', 'Printed in boxes 12, 13 and 31. Left empty, a person signs.', 60)}</>}
        {t === 'invoice' && line('acceptance_evidence', 'The plan’s written confirmation', undefined, 'Location of the plan’s written acceptance of invoices from this agency for this program')}
        {(t === 'direct_edi' || t === 'clearinghouse') && <>{t === 'clearinghouse' && line('clearinghouse_name', 'Clearinghouse', undefined, undefined, 120)}{line('enrollment_evidence', 'Proof of enrollment')}{line('agreement_reference', 'Trading partner agreement', 'Agreement and date')}{line('test_evidence', 'Proof of the test', 'Accepted test file and date')}{line('payer_identifiers', 'Identifiers from the payer', undefined, 'Submitter or trading partner IDs. No passwords.')}</>}
        {r.transaction === 'plan_forms' && <>{t !== 'portal' && line('destination', t === 'fax' ? 'Fax number' : 'Address', undefined, undefined, 300)}<div className="bl-form-row">{line('confirmation_reference', 'Plan confirmation method', 'Letter, email or call, and with whom', undefined, 300)}<Form.Item name="confirmed_on" label="Confirmed on"><DateInput /></Form.Item></div></>}
        {r.medicare && r.transaction === 'eligibility' && (t === 'direct_edi' || t === 'clearinghouse') && <>
          <Form.Item name="enrollment_state" label="Medicare enrollment"><PicklistInput picklist="enrollment_state" /></Form.Item>
          {line('registered_npis', 'NPIs registered for Medicare', undefined, 'Ten digits each, separated by commas. A Medicare check for any other NPI is not sent.')}
          <Form.Item name="agreement_renews_on" label="Agreement renews on"><DateInput /></Form.Item>
          <Form.Item name="data_use_accepted" valuePropName="checked" extra="Medicare eligibility data is used only to furnish or bill care. Rule text to be read and confirmed."><Checkbox>The agency accepts the Medicare data-use rule</Checkbox></Form.Item>
        </>}
        {r.transaction !== 'plan_forms' && <div className="bl-form-row">{line('confirmation_reference', 'Written approval', 'Letter or email, and from whom', undefined, 300)}<Form.Item name="confirmed_on" label="Approval date"><DateInput /></Form.Item></div>}
        <div className="bl-form-row"><Form.Item name="starts_on" label="In effect from"><DateInput /></Form.Item><Form.Item name="ends_on" label="In effect until"><DateInput /></Form.Item></div>
        <Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={2000} /></Form.Item>
      </>; }}</Form.Item>}
    </PanelForm>
  );
}

export function RoutePage({ id }: { id: string }) {
  const { can, meta, personName } = useMeta(); const { message } = App.useApp(); const pick = usePickLabel(); const done = useDone(); const q = useRegister(); const d = q.data; const r = d?.routes.find((x) => x.id === id); const back = { to: paths.setupAt('routes'), label: 'Routes' };
  const [editing, setEditing] = useState(false); const [layout, setLayout] = useState(false); const [step, setStep] = useState<Step | null>(null); const [ask, setAsk] = useState<ReasonRequest | null>(null); const [busy, setBusy] = useState(false);
  const waiting = r?.waiting_ways ?? []; const own = (r?.status === 'draft' || waiting.length > 0) && !!r && !r.gaps.length && r.electronic && Boolean(d?.two_people) && r.prepared_by === meta.user.id; const nobody = useSecondPerson('route', own);
  if (!r || !d) return <Page><Head title="Route" back={back} />{q.isLoading ? null : q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load this route" /> : <Nothing title="This route no longer exists" />}</Page>;
  const run = async (work: Promise<unknown>, said: string) => { setBusy(true); try { await done(work, said); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  const live = r.status !== 'retired'; const edit = d.can_edit && live; const payer = d.payers.find((p) => p.id === r.payer_id)?.name ?? ''; const set = (v: unknown) => (v ? String(v) : <None>Not recorded</None>); const t = r.route_type; const edi = t === 'direct_edi' || t === 'clearinghouse'; const who = (u: string | null) => (u ? personName(u) : <None>No one</None>);
  const mark = (s: Step, on: boolean) => { if (on) setStep(s); else void run(billingPost(`/routes/${r.id}/onboarding`, { key: s.key, done: false }), 'Step reopened'); };
  return (
    <SetupPage title={`${payer}, ${pick('route_transaction', r.transaction).toLowerCase()}`} tab="Route" back={back} status={<Status tone={TONE[r.status] ?? 'none'}>{pick('route_status', r.status)}</Status>} about={`${r.number}. ${r.approved_at && r.status === 'approved' ? `Approved ${formatDate(r.approved_at)}. ` : ''}${r.last_used_at ? `Last used ${formatDateTime(r.last_used_at)}.` : 'Never used.'}`}
      actions={<><MoreActions label="More for this route" items={edit && ['approved', 'draft'].includes(r.status) ? [{ key: 'stop', label: 'Suspend', onClick: () => setAsk({ title: 'Suspend this route', okText: 'Suspend', about: 'Nothing is sent on it until it’s approved again.', onSubmit: (reason) => done(billingPost(`/routes/${r.id}/status`, { status: 'suspended', reason }), 'Route suspended') }) }] : []} />
        {edit && r.status === 'suspended' && <Button loading={busy} onClick={() => void run(billingPost(`/routes/${r.id}/status`, { status: 'draft', reason: '' }), 'Route reopened')}>Reopen</Button>}{d.can_approve && (r.status === 'draft' || waiting.length > 0) && !own && <Button type="primary" disabled={r.gaps.length > 0} loading={busy} onClick={() => void run(billingPost(`/routes/${r.id}/approve`, {}), waiting.length ? 'Approved' : 'Route approved')}>{waiting.length ? `Approve ${waiting.map((w) => WAY[w]).join(' and ')}` : 'Approve route'}</Button>}</>}>
      <Notice of={[nobody, waiting.length > 0 && !nobody && { tone: 'info', title: `Testing passed for ${waiting.map((w) => WAY[w]).join(' and ')}. Approve before use.` }, r.status === 'suspended' && { tone: 'bad', title: 'This route is suspended', why: r.status_reason ?? undefined }, r.status === 'draft' && r.gaps.length > 0 && { tone: 'warn', title: `${count(r.gaps.length, 'item')} missing before approval`, why: r.gaps.length > 4 ? 'Items marked not recorded or open below.' : r.gaps.join(' ') }, r.status === 'draft' && !r.gaps.length && d.two_people && r.electronic && !nobody && { tone: 'info', title: 'Someone other than the person who entered the proof approves this route' }]} />
      {r.status !== 'retired' && <Steps className="ss-gap-bottom" size="small" responsive current={r.stages.indexOf(r.stage)} status={r.status === 'suspended' ? 'error' : r.stage === 'active' ? 'finish' : 'process'} items={r.stages.map((s) => { const on = [...(r.stage_log ?? [])].reverse().find((l) => l.stage === s); return { title: pick('route_stage', s), content: on && r.stages.indexOf(s) <= r.stages.indexOf(r.stage) ? formatDate(on.at) : undefined }; })} />}
      <EditableFacts title="Route" onEdit={edit && (() => setEditing(true))} items={[
        ['Submission method', pick('route_type', t)], !!r.ways && ['Approved for', r.ways.length ? r.ways.map((w) => WAY[w]).join(' and ') : <None>Nothing yet</None>], ['Owner', who(r.owner_user_id)], ['Backup', who(r.backup_user_id)], t === 'payer_api' && ['Sending', 'Not connected. Whether ECM requests can go through a payer’s API is not confirmed.'], t === 'portal' && ['Portal account holders', (r.portal_users ?? []).join(', ') || <None>Not recorded</None>],
        t === 'paper' && r.transaction === 'claims_out' && ['Claim forms printed by software', pick('printed_form', r.printed_form ?? 'not_confirmed')], t === 'paper' && r.signature_wording && ['Signature box text', r.signature_wording], t === 'invoice' && ['The plan’s written confirmation', set(r.acceptance_evidence)],
        t === 'invoice' && ['Invoice layout', <span key="i" className="bl-row">{r.invoice_template ? `${r.invoice_template.name}, confirmed ${formatDate(r.invoice_template.confirmed_on)}` : 'DHCS layout'}{edit && <Button size="small" onClick={() => setLayout(true)}>{r.invoice_template ? 'Change template' : 'Add the plan’s template'}</Button>}</span>],
        t === 'clearinghouse' && ['Clearinghouse', set(r.clearinghouse_name)], edi && ['Proof of enrollment', set(r.enrollment_evidence)], edi && ['Trading partner agreement', set(r.agreement_reference)], edi && ['Proof of the test', set(r.test_evidence)], edi && ['Identifiers from the payer', set(r.payer_identifiers)],
        r.medicare && edi && r.transaction === 'eligibility' && ['Medicare enrollment', pick('enrollment_state', r.enrollment_state) || <None>Not recorded</None>], r.medicare && edi && r.transaction === 'eligibility' && ['NPIs registered for Medicare', set(r.registered_npis)],
        r.medicare && edi && r.transaction === 'eligibility' && ['Data-use rule', r.data_use_accepted ? 'Accepted' : <None>Not accepted</None>], r.medicare && edi && r.transaction === 'eligibility' && ['Agreement renews on', formatDate(r.agreement_renews_on) || <None>Not recorded</None>],
        r.transaction === 'plan_forms' && t !== 'portal' && [t === 'fax' ? 'Fax number' : 'Address', set(r.destination)], r.transaction === 'plan_forms' && ['Confirmed by the plan', r.confirmation_reference ? `${r.confirmation_reference}${r.confirmed_on ? `, ${formatDate(r.confirmed_on)}` : ''}` : <None>Not recorded</None>], r.transaction !== 'plan_forms' && ['Written approval', r.confirmation_reference ? `${r.confirmation_reference}${r.confirmed_on ? `, ${formatDate(r.confirmed_on)}` : ''}` : <None>Not recorded</None>], (r.starts_on || r.ends_on) && ['In effect', `${formatDate(r.starts_on) || 'Now'} to ${formatDate(r.ends_on) || 'no end date'}`], r.notes && ['Notes', r.notes],
      ]} />
      {r.electronic && <Section title="Onboarding with the payer"><Facts items={(r.steps ?? d.onboarding).map((s) => { const state = r.onboarding?.[s.key]; return [<Checkbox key={s.key} checked={Boolean(state?.done)} disabled={!edit || busy} onChange={(e) => mark(s, e.target.checked)}>{s.label}{s.required ? '' : s.one_of ? ' (at least one)' : ' (optional)'}</Checkbox>, state?.done ? [state.on ? formatDate(state.on) : '', state.reference].filter(Boolean).join(', ') || 'Done' : <None>Open</None>]; })} /></Section>}
      {can('document.view') && <Section title="Documents"><RecordFiles object="billing_route" id={r.id} label={String(r.number ?? 'Route')} emptyText="No documents" /></Section>}
      {editing && <RoutePanel route={r} allowed={d.allowed[r.transaction] ?? []} onClose={() => setEditing(false)} />}
      {layout && <InvoiceTemplateDialog template={r.invoice_template} onClose={() => setLayout(false)} onSave={(x) => done(billingPatch(`/routes/${r.id}`, { invoice_template: x }), 'Invoice layout saved')} />}
      {step && <FormDialog<{ on?: string; reference: string }> title={step.label} ok="Mark as done" about={step.help} initial={{ on: agencyToday() }} onClose={() => setStep(null)} onSave={(v) => done(billingPost(`/routes/${r.id}/onboarding`, { key: step.key, done: true, on: v.on ?? null, reference: v.reference.trim() }), 'Step done')}><Form.Item name="on" label="Date" rules={[required('Date')]}><DateInput /></Form.Item><Form.Item name="reference" label="Proof" rules={[required('Proof')]}><Input maxLength={300} placeholder="Document or reference number" /></Form.Item></FormDialog>}
      <ReasonModal request={ask} onClose={() => setAsk(null)} />
    </SetupPage>
  );
}
