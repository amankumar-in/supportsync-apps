// What the answers of a member's forms show, in one card: needs that were found, the risk level, each measure over time with its next check, and transitions between mental health systems.
// Every row leads on: a need to a referral or a goal, a measure to its chart. A finding waits for a person; nothing here changes the record by itself.
// Precedents: Epic's social drivers findings and risk scores (the inputs stand beside the score), Valant's measures over time.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, InputNumber, Modal, Select } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { agencyToday } from '../../../lib/format';
import { memberAddress } from '../../../lib/member-places';
import { useMeta } from '../../../lib/meta';
import { listRecords, useInvalidateRecords } from '../../../lib/records';
import { DateInput } from '../../../platform/FieldInput';
import { LeftOut } from '../../../platform/LeftOut';
import { PlaceActions } from '../../../platform/Places';
import { Rows, type RowItem } from '../../../ui/Cards';
import { Choose } from '../../../ui/Choose';
import { Facts, MoreActions, Panel } from '../../../ui/Page';
import { TimeChart } from '../../../ui/TimeChart';
import { act } from '../../cards/data';
import { Term } from '../../help/PlaceHelp';
import { Ask } from '../../programs/Ask';
import { cPost, errorText, useClinical, type FormRow, type ResponseView } from '../api';
import { NewReferralDrawer } from '../referrals/NewReferral';
import { inSentence, shortDay, twoNames } from './assessment-data';
import '../../../styles/member-assessments.css';

const DOMAINS = [{ value: 'food', label: 'Food' }, { value: 'housing', label: 'Housing' }, { value: 'transportation', label: 'Transportation' }, { value: 'utilities', label: 'Utilities' }, { value: 'safety', label: 'Safety' }, { value: 'finance', label: 'Finance' }, { value: 'employment', label: 'Employment' }, { value: 'education', label: 'Education' }];
/** The service of a referral that usually answers a need. The others have none that fits by itself. */
const SERVICE: Record<string, string> = { food: 'food_assistance', housing: 'housing_navigation', transportation: 'transportation', utilities: 'benefits_enrollment', finance: 'benefits_enrollment', employment: 'employment', education: 'education' };
/** Where the codes that are offered come from, in the words of api/src/modules/clinical/needs.ts. */
const CODE_SOURCE = 'State priority codes: All Plan Letter 21-009, revised Feb 3, 2022. Which code belongs to which need: not confirmed.';
const KIND: Record<string, string> = { transition: 'Transition of care', add_services: 'Addition of services' }; const TO: Record<string, string> = { county_mhp: 'County Mental Health Plan', mcp: 'Managed Care Plan' };

type Row = Record<string, unknown> & { id: string };
interface Risk { current: { level: string; total: number; inputs: Array<{ label: string; value: number; points: number }>; formula: string } | null; history: Array<{ id: string; level: string; total: number; computed_on: string }> }
interface Trends { measures: Array<{ formKey: string; name: string; points: Array<{ id: string; on: string; score: number; band: string | null; reported: boolean }> }>; events: Array<{ on: string; label: string }> }
type Open = null | { kind: 'need' | 'dismiss' | 'code' | 'refer'; need: Row } | { kind: 'connected' | 'stop-offer'; id: string } | { kind: 'risk' | 'change' | 'measure' | 'decision' } | { kind: 'chart'; formKey: string };

function useMine(object: string, memberId: string, more: Array<{ field: string; op: 'eq'; value: unknown }> = [], pageSize = 50) {
  const { can } = useMeta(); return useQuery({ queryKey: ['records', object, 'member', memberId, more], queryFn: () => listRecords(object, { filters: [{ field: 'member_id', op: 'eq', value: memberId }, ...more], sort: [{ field: 'created_at', dir: 'desc' }], pageSize }), enabled: can(`${object}.view`) });
}
const points = (n: number) => `${n} ${n === 1 ? 'point' : 'points'}`;

export function Shown({ member, always }: { member: { id: string; name: string; called: string; episodeId: string | null }; /** In a panel of its own: it stands also with nothing to show. */ always?: boolean }) {
  const { can, meta, option } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const invalidate = useInvalidateRecords(); const memberId = member.id; const [open, setOpen] = useState<Open>(null); const [old, setOld] = useState(false); const close = () => setOpen(null);
  const needsQ = useMine('identified_need', memberId); const assignedQ = useMine('measure_assignment', memberId, [{ field: 'active', op: 'eq', value: true }]); const decisionsQ = useMine('transition_decision', memberId, [], 20); const offersQ = useMine('reassessment_offer', memberId, [{ field: 'status', op: 'eq', value: 'offered' }], 20);
  const trends = useClinical<Trends>(['measures', memberId], `/members/${memberId}/measures`).data; const risk = useClinical<Risk>(['risk', memberId], can('risk_level.view') ? `/members/${memberId}/risk` : null).data;
  const list = (q: { data?: { records: unknown[] } }) => (q.data?.records ?? []) as Row[]; const needs = list(needsQ); const assigned = list(assignedQ); const decisions = list(decisionsQ); const offers = list(offersQ); const edits = can('form_response.edit'); const starts = can('form_response.create');
  const run = async (name: string, input: Record<string, unknown>) => { const r = await act(name, input); invalidate(); return r; }; const press = (name: string, input: Record<string, unknown>, done: string) => void run(name, input).then(() => message.success(done), (e: unknown) => message.error(errorText(e)));
  const domain = (n: Row) => DOMAINS.find((d) => d.value === n.domain)?.label ?? 'Need'; const tool = async () => { try { const v = await cPost<ResponseView>('/responses', { formKey: 'dhcs_8765_b', memberId }); navigate(`/forms/responses/${v.response.id}`); } catch (e) { void message.error(errorText(e)); } };

  const firstFresh = needs.find((n) => n.status === 'identified');
  const needRow = (n: Row): RowItem => {
    const fresh = n.status === 'identified'; const gone = n.status === 'dismissed'; const said = String(n.detail ?? '').replace(/^Need identified: \w+\.*$/i, '').replace(/\.+$/, ''); const say = [said, n.found_by && `Found by ${twoNames(String(n.found_by).replace(/ FR-\d+$/, ''))[0]}`, n.code && `Code ${String(n.code)}`].filter(Boolean).join('. ');
    return { key: n.id, icon: 'heart', tone: gone ? 'none' : fresh ? 'warn' : 'coral', next: n === firstFresh && !offers.length, past: gone, title: `${domain(n)} need`, note: say, end: gone ? 'Dismissed' : undefined, actions: gone ? undefined : <>
      {fresh && edits ? <Button onClick={() => press('accept_identified_need', { need_id: n.id }, 'Need accepted')}>Accept</Button> : can('referral_out.create') && <Button onClick={() => setOpen({ kind: 'refer', need: n })}>Refer</Button>}
      <MoreActions label={`More for the ${domain(n).toLowerCase()} need`} items={[...(fresh && can('referral_out.create') ? [{ key: 'refer', label: 'Refer to a service', onClick: () => setOpen({ kind: 'refer', need: n }) }] : []), ...(can('care_plan.view') ? [{ key: 'goal', label: 'Make it a goal of the care plan', onClick: () => navigate(memberAddress(memberId, 'care-plan')) }] : []),
        ...(can('diagnosis.create') && !n.diagnosis_id && n.domain !== 'safety' ? [{ key: 'code', label: 'Add a Z code to the problem list', onClick: () => setOpen({ kind: 'code', need: n }) }] : []), ...(edits ? [{ key: 'edit', label: 'Edit need', onClick: () => setOpen({ kind: 'need', need: n }) }] : []), ...(edits && fresh ? [{ key: 'dismiss', label: 'Dismiss need', onClick: () => setOpen({ kind: 'dismiss', need: n }) }] : [])]} />
    </> };
  };
  const named = (a: Row) => (a._labels as Record<string, string> | undefined)?.form_id ?? 'Measure';
  const checks = (a: Row | undefined) => a && [a.every_days ? `Every ${String(a.every_days)} days` : 'Asked once', a.next_on && `next ${shortDay(String(a.next_on))}`, a.sent_on && `sent ${shortDay(String(a.sent_on))}`].filter(Boolean).join(', ');
  const measureRow = (m: Trends['measures'][number]): RowItem => {
    const last = m.points.at(-1)!; const before = m.points.at(-2); const change = before && before.on !== last.on ? last.score - before.score : null; const a = assigned.find((x) => named(x) === m.name);
    return { key: m.formKey, icon: change === null ? 'reports' : change > 0 ? 'rise' : change < 0 ? 'fall' : 'reports', tone: 'info', title: `${twoNames(m.name)[0]}: ${last.score}${last.band ? `, ${inSentence(last.band)}` : ''}`, onClick: () => setOpen({ kind: 'chart', formKey: m.formKey }),
      note: [change === null ? shortDay(last.on) : change === 0 ? `${shortDay(last.on)}, the same as ${shortDay(before!.on)}` : `${shortDay(last.on)}, ${points(Math.abs(change))} ${change > 0 ? 'higher' : 'lower'} than ${shortDay(before!.on)}`, last.reported && 'answered by the member', checks(a)].filter(Boolean).join('. ') };
  };
  const live = needs.filter((n) => n.status !== 'dismissed').sort((a, b) => Number(b.status === 'identified') - Number(a.status === 'identified')); const dropped = needs.filter((n) => n.status === 'dismissed'); const measures = trends?.measures ?? []; const current = risk?.current ?? null; const earlier = risk?.history.find((h, i) => i > 0 && h.level !== current?.level);
  const rows: RowItem[] = [
    ...offers.map((o, i): RowItem => ({ key: o.id, icon: 'repeat', tone: 'warn', next: i === 0, title: 'A new assessment may be needed', note: o.trigger === 'transition' ? `After ${String(o.detail ?? 'a transition').replace(/^T/, 't')}` : ['Needs changed', o.detail].filter(Boolean).join('. '), actions: starts && <><Button onClick={() => press('answer_reassessment_offer', { offer_id: o.id, answer: 'accept' }, 'Task added')}>Make it a task</Button><MoreActions label="More for this offer" items={[{ key: 'no', label: 'Not needed', onClick: () => setOpen({ kind: 'stop-offer', id: o.id }) }]} /></> })),
    ...live.map(needRow),
    ...(current ? [{ key: 'risk', icon: 'shield', tone: 'info', title: <><Term of="tier">Risk level</Term>: {current.level}</>, note: [points(current.total), earlier && `was ${earlier.level} on ${shortDay(earlier.computed_on)}`].filter(Boolean).join(', '), actions: <Button onClick={() => setOpen({ kind: 'risk' })}>Why</Button> } satisfies RowItem] : []),
    ...measures.map(measureRow),
    ...assigned.filter((a) => !measures.some((m) => m.name === named(a))).map((a): RowItem => ({ key: a.id, icon: 'clock', tone: 'none', title: twoNames(named(a))[0], note: `${checks(a)}. No answer yet`, actions: starts && <Button onClick={() => press('stop_measure', { assignment_id: a.id }, 'Measure stopped')}>Stop</Button> })),
    ...decisions.map((d): RowItem => ({ key: d.id, icon: 'swap', tone: d.connected_on ? 'good' : 'warn', title: `${KIND[String(d.kind)] ?? 'Transition'} to the ${TO[String(d.destination)] ?? 'other plan'}`, note: [`Decided ${shortDay(String(d.decided_on ?? ''))}${d.clinician_name ? ` by ${String(d.clinician_name)}` : ''}`, d.connected_on ? `connected ${shortDay(String(d.connected_on))}` : 'not connected yet'].join(', '),
      actions: <>{d.response_id ? <Link to={`/forms/responses/${String(d.response_id)}`}><Button>Open the tool</Button></Link> : starts && <Button onClick={() => void tool()}>Start the tool</Button>}{!d.connected_on && edits && <MoreActions label="More for this transition" items={[{ key: 'on', label: 'Record connected', onClick: () => setOpen({ kind: 'connected', id: d.id }) }]} />}</> })),
    ...(old ? dropped.map(needRow) : []),
  ];
  const add = [
    ...(starts ? [{ key: 'measure', label: 'Repeat a measure on a schedule', onClick: () => setOpen({ kind: 'measure' }) }] : []), ...(can('reassessment_offer.view') && starts ? [{ key: 'change', label: 'Record a change in needs', onClick: () => setOpen({ kind: 'change' }) }] : []),
    // One decision waits for its tool at a time.
    ...(can('notes.sign') && can('transition_decision.view') && !decisions.some((d) => !d.response_id) ? [{ key: 'decision', label: 'Record a transition decision', onClick: () => setOpen({ kind: 'decision' }) }] : []),
  ];
  const chart = open?.kind === 'chart' ? measures.find((m) => m.formKey === open.formKey) : undefined; const of = chart && assigned.find((a) => named(a) === chart.name); const need = open && 'need' in open ? open.need : null;
  // With nothing to show there is no section: what can be done stands in the menu beside the title.
  const there = always || rows.length > 0 || dropped.length > 0; if (can('form_definition.view') && meta.permissions.includes('forms.build')) add.push({ key: 'forms', label: 'All forms of the agency', onClick: () => navigate('/setup/forms') });
  return (
    <>
    {!there && add.length > 0 && <PlaceActions><MoreActions items={add} label="More actions" /></PlaceActions>}
    {there && <Panel title="What they show" extra={add.length > 0 && <MoreActions items={add} label="Measures and changes" />}>
      {measures.length > 0 && <LeftOut />}
      {rows.length > 0 ? <Rows label="What the forms show" items={rows} /> : <p className="l-quiet">Nothing to show yet.</p>}
      {dropped.length > 0 && <Button type="link" className="ma-all" onClick={() => setOld(!old)}>{old ? 'Hide dismissed needs' : `Dismissed needs (${dropped.length})`}</Button>}
    </Panel>}

      <Modal open={open?.kind === 'risk'} title={current ? `Risk level: ${current.level}` : ''} footer={<Button onClick={close}>Close</Button>} onCancel={close} destroyOnHidden>{current && <><Facts items={[...current.inputs.map((i): [ReactNode, ReactNode] => [`${i.label}: ${i.value}`, points(i.points)]), ['Together', points(current.total)]]} /><p className="l-quiet">{current.formula}</p>{(risk?.history.length ?? 0) > 1 && <><h3 className="ma-sub">Before</h3><Facts items={risk!.history.slice(0, 8).map((h) => [shortDay(h.computed_on), `${h.level}, ${points(h.total)}`])} /></>}</>}</Modal>
      <Modal open={Boolean(chart)} title={chart ? `${twoNames(chart.name)[0]} over time` : ''} width={640} footer={<>{of && starts && <Button onClick={() => { press('stop_measure', { assignment_id: of.id }, 'Measure stopped'); close(); }}>Stop repeating</Button>}<Button onClick={close}>Close</Button></>} onCancel={close} destroyOnHidden>{chart && <>
        {new Set(chart.points.map((p) => p.on)).size > 1 && <TimeChart label={`${chart.name} over time`} whole lines={[{ name: chart.name, points: chart.points.map((p) => ({ on: p.on, value: p.score, means: p.band })) }]} events={trends?.events.map((e) => ({ on: e.on, label: e.label })) ?? []} />}
        {of && <p className="l-quiet">{checks(of)}</p>}<Rows items={[...chart.points].reverse().map((p) => ({ key: p.id, day: p.on, past: true, title: `${p.score}${p.band ? `, ${inSentence(p.band)}` : ''}`, note: p.reported ? 'Answered by the member' : undefined, to: `/forms/responses/${p.id}` }))} /></>}</Modal>

      {open?.kind === 'need' && <Ask title="Edit need" ok="Save need" done="Need saved" onClose={close} initial={{ domain: need!.domain, detail: need!.detail }} run={(v) => run('edit_identified_need', { need_id: need!.id, ...v })}>
        <Form.Item name="domain" label="Need domain" rules={[{ required: true, message: 'Need domain is required.' }]}><Select options={DOMAINS} /></Form.Item><Form.Item name="detail" label="Details" rules={[{ required: true, whitespace: true, message: 'Details is required.' }]}><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item></Ask>}
      {open?.kind === 'dismiss' && <Ask title="Dismiss need" ok="Dismiss need" done="Need dismissed" onClose={close} run={(v) => run('dismiss_identified_need', { need_id: need!.id, reason: v.reason })}><Reason /></Ask>}
      {open?.kind === 'code' && <Ask title="Add a Z code" ok="Add to problem list" done="Added to the problem list" onClose={close} run={(v) => run('confirm_need_code', { need_id: need!.id, code: v.code })}><Code domain={String(need!.domain)} /></Ask>}
      {open?.kind === 'refer' && <NewReferralDrawer open member={{ id: memberId, name: member.name }} from={{ episodeId: (need!.episode_id as string | null) ?? member.episodeId, reason: String(need!.detail ?? ''), service: option('referral_out_service', SERVICE[String(need!.domain)]) ? SERVICE[String(need!.domain)] : undefined }} onClose={close} onCreated={() => { if (need!.status === 'identified' && edits) press('accept_identified_need', { need_id: need!.id }, 'Need accepted'); }} />}
      {open?.kind === 'stop-offer' && <Ask title="No new assessment needed" ok="Dismiss" done="Dismissed" onClose={close} run={(v) => run('answer_reassessment_offer', { offer_id: open.id, answer: 'dismiss', reason: v.reason })}><Reason /></Ask>}
      {open?.kind === 'change' && <Ask title="Record a change in needs" ok="Record change" done="Recorded" onClose={close} run={(v) => run('record_needs_change', { member_id: memberId, detail: v.detail })}><Form.Item name="detail" label="What changed" extra="A new assessment is then offered here." rules={[{ required: true, whitespace: true, message: 'What changed is required.' }]}><Input.TextArea maxLength={1000} autoSize={{ minRows: 3, maxRows: 6 }} /></Form.Item></Ask>}
      {open?.kind === 'measure' && <Ask title="Repeat a measure on a schedule" ok="Repeat measure" done="Measure assigned" onClose={close} initial={{ channel: 'none' }} run={(v) => run('assign_measure', { member_id: memberId, ...v })}><Measure called={member.called} /></Ask>}
      {open?.kind === 'decision' && <Ask title="Record a transition decision" ok="Record decision" done="Decision recorded" onClose={close} run={(v) => run('record_transition_decision', { member_id: memberId, ...v })}>
        <Form.Item name="kind" label="Decision" rules={[{ required: true, message: 'Decision is required.' }]}><Choose options={Object.entries(KIND).map(([value, label]) => ({ value, label }))} /></Form.Item><Form.Item name="destination" label="Destination" extra="It is recorded as your decision, with today’s date." rules={[{ required: true, message: 'Destination is required.' }]}><Choose options={Object.entries(TO).map(([value, label]) => ({ value, label }))} /></Form.Item></Ask>}
      {open?.kind === 'connected' && <Ask title="Record connected" ok="Record connected" done="Connection recorded" onClose={close} initial={{ connected_on: agencyToday() }} run={(v) => run('record_transition_connection', { decision_id: open.id, ...v })}>
        <Form.Item name="connected_on" label="Connected date" rules={[{ required: true, message: 'Connected date is required.' }]}><DateInput what="Connected date" max="today" /></Form.Item><Form.Item name="provider" label="New provider" rules={[{ required: true, whitespace: true, message: 'New provider is required.' }]}><Input maxLength={200} /></Form.Item><Form.Item name="note" label="Comments"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item></Ask>}
    </>
  );
}

const Reason = () => <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>;
/** A code is only suggested: a person picks it and confirms it. */
function Code({ domain }: { domain: string }) {
  const q = useClinical<Record<string, Array<{ code: string; description: string; priority?: boolean }>>>(['need-codes'], '/need-codes');
  return <Form.Item name="code" label="Suggested code" extra={CODE_SOURCE} rules={[{ required: true, message: 'Suggested code is required.' }]}><Select loading={q.isLoading} placeholder="Select code" popupMatchSelectWidth={false} classNames={{ popup: { root: 'rs-codes' } }} options={(q.data?.[domain] ?? []).map((c) => ({ value: c.code, label: `${c.code} ${c.description}${c.priority ? ', state priority' : ''}` }))} /></Form.Item>;
}
function Measure({ called }: { called: string }) {
  const q = useClinical<{ forms: FormRow[] }>(['forms', 'startable'], '/forms?status=published');
  return (
    <>
      <Form.Item name="form_id" label="Measure" rules={[{ required: true, message: 'Measure is required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} loading={q.isLoading} placeholder="Select measure" options={(q.data?.forms ?? []).filter((f) => f.status === 'published' && f.category !== 'note_template' && (f.who_may_fill ?? []).includes('member') && !(f.license_confirm_needed && !f.license_confirmed_at)).map((f) => ({ value: f.id, label: f.name }))} /></Form.Item>
      <div className="cl-pair"><Form.Item name="every_days" label="Every (days)" extra="Empty: once"><InputNumber className="cl-days" min={1} max={365} precision={0} /></Form.Item><Form.Item name="remind_days" label="Remind after (days)" extra="Empty: no reminder"><InputNumber className="cl-days" min={1} max={60} precision={0} /></Form.Item></div>
      <Form.Item name="channel" label={`How ${called} hears about it`}><Choose options={[{ value: 'none', label: 'Member website only' }, { value: 'email', label: 'Email' }, { value: 'sms', label: 'Text message' }]} /></Form.Item>
    </>
  );
}
