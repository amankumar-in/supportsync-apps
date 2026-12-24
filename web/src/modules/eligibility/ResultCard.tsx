// The answer to one eligibility check: one sentence, what to do about it, then the coverage. Who asked, trace numbers and the raw messages are folded.
// Precedent: Availity's eligibility result (status first, then plan, then benefits by service type).
import { App, Button } from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CodeWords } from './CodeWords';
import { Link } from 'react-router';
import { formatDate, formatDateTime, formatMoney, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { recordPath } from '../../platform/FieldValue';
import type { IconName } from '../../ui/Icon';
import { Facts, Fold, Folds, Lead, MoreActions, Notice, Section, Status } from '../../ui/Page';
import { saveBytes } from '../documents/api';
import { ProofLink } from '../planforms/ProofFields';
import { copyText, isManual, methodLabel, prettyX12, reasonLabel, statusMeta } from './shared';
import type { Change, Check, CostShare, Summary } from './types';
import { DataTable } from '../../platform/DataTable';

export interface ResultData { check: Check | null; summary: Summary | null; changes?: Change[] | null; taskId?: string | null; previous?: Check | null }

interface Fact { key: string; label: string; value: ReactNode; wide?: boolean }
interface BenefitRow { key: string; service: string; status: string; copay: string[]; coinsurance: string[]; deductible: string[]; deductibleLeft: string[]; outOfPocket: string[]; outOfPocketLeft: string[]; other: string[]; authorization: boolean }

const has = (value: unknown) => value !== null && value !== undefined && value !== '';
const dateRange = (from: string | null | undefined, to: string | null | undefined) =>
  from || to ? `${from ? formatDate(from) : 'No start date'} to ${to ? formatDate(to) : 'no end date'}` : '';

/** Every detail the payer gave, as label and value. Empty ones are left out. */
function buildFacts(check: Check | null, summary: Summary | null): Fact[] {
  const facts: Fact[] = [];
  const add = (key: string, label: string, value: string | null | undefined, wide?: boolean) => { if (has(value)) facts.push({ key, label, value: String(value), wide }); };
  add('plan', 'Plan', summary?.planName || check?.plan_name);
  add('insuranceType', 'Plan type', summary?.insuranceType);
  add('dates', 'Coverage dates', dateRange(summary?.coverageStart ?? check?.coverage_start, summary?.coverageEnd ?? check?.coverage_end));
  add('memberId', 'Member ID on file', summary?.memberId);
  add('group', 'Group number', summary?.groupNumber);
  const aid = summary?.aidCode || check?.aid_code; if (aid) facts.push({ key: 'aid', label: 'Medi-Cal aid code', value: <CodeWords set="medi_cal_aid" code={aid} /> });
  add('county', 'County code', summary?.countyCode || check?.county_code);
  const soc = summary ? summary.shareOfCost : check?.share_of_cost === null || check?.share_of_cost === undefined ? null : Number(check.share_of_cost);
  if (soc !== null && soc !== undefined) {
    const left = summary?.shareOfCostRemaining;
    add('soc', 'Share of cost', soc === 0 ? 'None' : `${formatMoney(soc)} per month${has(left) ? ` · ${formatMoney(left)} remaining` : ''}`);
  }
  const named = (role: string, name: string | null | undefined) => { const c = summary?.contacts?.find((x) => x.name === name) ?? summary?.contacts?.find((x) => x.role === role); return [name, c?.id && `ID ${c.id}`, c?.phone && formatPhone(c.phone)].filter(Boolean).join(', '); };
  const mcp = summary?.managedCarePlan || check?.managed_care_plan; const pcp = summary?.primaryCareProvider || check?.pcp; if (mcp) add('mcp', 'Managed care plan', named('Managed care organization', mcp)); if (pcp) add('pcp', 'Primary care provider', named('Primary care provider', pcp));
  for (const c of summary?.contacts ?? []) if (c.name !== mcp && c.name !== pcp) add(`c-${c.role}-${c.name}`, c.role, [c.name, c.id && `ID ${c.id}`, c.phone && formatPhone(c.phone)].filter(Boolean).join(', '));
  for (const x of summary?.identifiers ?? []) if (x.value !== summary?.memberId) add(`i-${x.label}-${x.value}`, x.label, x.value);
  if (summary?.medicare && (summary.medicare.partA || summary.medicare.partB || summary.medicare.advantagePlan)) {
    const parts = [
      summary.medicare.partA ? `Part A${summary.medicare.partAStart ? ` ${summary.medicare.partAEnd ? dateRange(summary.medicare.partAStart, summary.medicare.partAEnd) : `since ${formatDate(summary.medicare.partAStart)}`}` : ''}` : '',
      summary.medicare.partB ? `Part B${summary.medicare.partBStart ? ` ${summary.medicare.partBEnd ? dateRange(summary.medicare.partBStart, summary.medicare.partBEnd) : `since ${formatDate(summary.medicare.partBStart)}`}` : ''}` : '',
      summary.medicare.advantagePlan ? `Medicare Advantage plan: ${summary.medicare.advantagePlan}${summary.medicare.advantageContract ? ` (${summary.medicare.advantageContract})` : ''}${summary.medicare.advantageStart ? `, ${summary.medicare.advantageEnd ? dateRange(summary.medicare.advantageStart, summary.medicare.advantageEnd) : `since ${formatDate(summary.medicare.advantageStart)}`}` : ''}` : '', summary.medicare.partDPlan ? `Part D: ${summary.medicare.partDPlan}` : '',
      summary.medicare.primaryToMedicare ? 'Another payer comes before Medicare' : '',
    ].filter(Boolean);
    add('medicare', 'Medicare', parts.join(' · '));
    if (has(summary.medicare.deductibleRemaining)) add('medicare-deductible', 'Part B deductible remaining', formatMoney(summary.medicare.deductibleRemaining));
    if (summary.qmb) add('qmb', 'Qualified Medicare Beneficiary', dateRange(summary.qmb.from, summary.qmb.to) || 'Yes');
  } else if (!summary && check?.medicare) add('medicare', 'Medicare', 'Yes');
  if (!summary?.otherPayers.length) add('other', 'Other health coverage', check?.other_coverage);
  return facts;
}

const amountText = (share: CostShare, sayRemaining: boolean) => {
  const base = share.percent !== null ? `${Math.round(share.percent * 1000) / 10}%` : share.amount !== null ? formatMoney(share.amount) : 'Applies';
  const remaining = /remaining/i.test(share.period);
  const extras = [
    remaining ? (sayRemaining ? 'remaining' : '') : share.period ? `per ${share.period.toLowerCase()}` : '',
    share.coverageLevel && share.coverageLevel !== 'Individual' ? share.coverageLevel.toLowerCase() : '', share.inNetwork === 'Y' ? 'in network' : share.inNetwork === 'N' ? 'out of network' : '',
  ].filter(Boolean);
  return extras.length ? `${base} (${extras.join(', ')})` : base;
};

/** One row per kind of service: is it covered, and what the member pays. */
function buildBenefits(summary: Summary | null): BenefitRow[] {
  if (!summary) return [];
  const rows = new Map<string, BenefitRow>();
  const row = (service: string) => {
    let found = rows.get(service);
    if (!found) { found = { key: service, service, status: '', copay: [], coinsurance: [], deductible: [], deductibleLeft: [], outOfPocket: [], outOfPocketLeft: [], other: [], authorization: false }; rows.set(service, found); }
    return found;
  };
  const statusWords: Record<string, string> = { active: 'Covered', inactive: 'Inactive', not_covered: 'Not covered', unknown: 'Not stated' };
  for (const type of summary.serviceTypes) row(type.label || type.code).status = statusWords[type.status] ?? type.status;
  for (const share of summary.costShares) {
    const services = share.serviceTypes.length ? share.serviceTypes : ['All services'];
    for (const service of services) {
      const target = row(service);
      const remaining = /remaining/i.test(share.period);
      const text = amountText(share, share.kind !== 'deductible' && share.kind !== 'out_of_pocket');
      if (share.kind === 'copay') target.copay.push(text);
      else if (share.kind === 'coinsurance') target.coinsurance.push(text);
      else if (share.kind === 'deductible') (remaining ? target.deductibleLeft : target.deductible).push(text);
      else if (share.kind === 'out_of_pocket') (remaining ? target.outOfPocketLeft : target.outOfPocket).push(text);
      else if (share.kind !== 'limitation' || share.amount !== null || share.percent !== null) target.other.push(`${share.kind === 'share_of_cost' ? 'Share of cost' : share.label}: ${text}`);
      for (const limit of share.limits ?? []) if (!target.other.includes(limit)) target.other.push(limit);
      for (const note of share.notes) if (!target.other.includes(note)) target.other.push(note);
      if (share.authorizationRequired === 'Y') target.authorization = true;
    }
  }
  return [...rows.values()];
}
/** A row is worth a line in the table when it says more than "covered". */
const hasDetail = (b: BenefitRow) => b.status !== 'Covered' || b.authorization || [b.copay, b.coinsurance, b.deductible, b.deductibleLeft, b.outOfPocket, b.outOfPocketLeft, b.other].some((list) => list.length);

const lines = (values: string[]): ReactNode => (values.length ? values.map((v, i) => <div key={i}>{v}</div>) : <span className="ss-empty">—</span>);

function RawMessage({ title, text, name }: { title: string; text: string; name: string }) {
  const { message } = App.useApp();
  return (
    <div className="elig-raw">
      <div className="elig-raw-head">
        <strong>{title}</strong><span>
        <Button size="small" type="text" onClick={() => saveBytes(new TextEncoder().encode(text).buffer as ArrayBuffer, 'text/plain', name)}>Download</Button>
        <Button size="small" type="text" onClick={() => void copyText(text).then((ok) => (ok ? message.success('Copied') : message.error('Could not copy')))}>Copy</Button></span>
      </div>
      <pre className="elig-raw-text" tabIndex={0} aria-label={title}>{prettyX12(text)}</pre>
    </div>
  );
}

/** Who asked: a person, or a schedule with the people who approved it and its connection (ELIG-089). */
const ranBy = (check: Pick<Check, 'run_by' | 'scheduled_by' | 'route_approved_by'>, personName: (id: string) => string): string => (check.run_by ? personName(check.run_by) : check.scheduled_by !== null && check.scheduled_by !== undefined ? ['scheduled check', check.scheduled_by && `schedule set by ${check.scheduled_by}`, check.route_approved_by && `connection approved by ${personName(check.route_approved_by)}`].filter(Boolean).join(', ') : 'SupportSync (automatic)');

/** A plain black-on-white copy for paper, shown only while printing. */
function PrintSheet({ data, facts, benefits, alsoCovered, onDone }: { data: ResultData; facts: Fact[]; benefits: BenefitRow[]; alsoCovered: string[]; onDone: () => void }) {
  const { meta, personName } = useMeta();
  const { check, summary } = data;
  const status = statusMeta(check?.status ?? summary?.status);
  // Print once, when the sheet first appears; close it when the print dialog is dismissed.
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  useEffect(() => {
    const finish = () => done.current();
    window.addEventListener('afterprint', finish);
    const timer = window.setTimeout(() => window.print(), 50);
    return () => { window.removeEventListener('afterprint', finish); window.clearTimeout(timer); };
  }, []);
  const cell = (values: string[]) => values.join('; ');
  return createPortal(
    <div className="elig-print-root">
      <p className="elig-print-agency">{meta.agency.name} · Eligibility check {check?.number ?? ''}</p>
      {(check?.method === 'simulator') && <p className="elig-print-notice">SIMULATED RESULT. Not a real eligibility response.</p>}
      <h1>{status.label}</h1>
      <p>{summary?.headline || check?.headline || status.explain}</p>
      <table>
        <tbody>
          <tr><th scope="row">Member</th><td>{check?._labels?.member_id ?? summary?.memberName ?? ''}</td></tr>
          <tr><th scope="row">Payer</th><td>{check?._labels?.payer_id ?? check?.payer_name ?? summary?.payerName ?? ''}</td></tr>
          {check?.service_date && <tr><th scope="row">Date of service</th><td>{formatDate(check.service_date)}</td></tr>}
          {facts.map((fact) => <tr key={fact.key}><th scope="row">{fact.label}</th><td>{fact.value}</td></tr>)}
          {summary?.otherPayers.map((payer, i) => <tr key={`o${i}`}><th scope="row">Other coverage</th><td>{[payer.name || payer.insuranceType, payer.rank, payer.policyNumber && `Policy ${payer.policyNumber}`, dateRange(payer.from, payer.to)].filter(Boolean).join(' · ')}</td></tr>)}
          {check?.reject_reason && <tr><th scope="row">Reason</th><td>{check.reject_reason}</td></tr>}
          {check?.reject_fix && <tr><th scope="row">Action</th><td>{check.reject_fix}</td></tr>}
          {check?.evidence_note && <tr><th scope="row">Evidence</th><td>{check.evidence_note}</td></tr>}
        </tbody>
      </table>
      {benefits.length > 0 && (
        <>
          <h2>Benefits by service type</h2>
          <table>
            <thead><tr><th>Service</th><th>Covered</th><th>Copay</th><th>Coinsurance</th><th>Deductible</th><th>Deductible remaining</th><th>Out-of-pocket maximum</th><th>Out-of-pocket remaining</th><th>Notes</th></tr></thead>
            <tbody>{benefits.map((b) => <tr key={b.key}><td>{b.service}</td><td>{b.status}</td><td>{cell(b.copay)}</td><td>{cell(b.coinsurance)}</td><td>{cell(b.deductible)}</td><td>{cell(b.deductibleLeft)}</td><td>{cell(b.outOfPocket)}</td><td>{cell(b.outOfPocketLeft)}</td><td>{cell([...(b.authorization ? ['Authorization required'] : []), ...b.other])}</td></tr>)}</tbody>
          </table>
        </>
      )}
      {alsoCovered.length > 0 && <p>Covered (no amounts): {alsoCovered.join(', ')}</p>}
      {(data.changes?.length ?? 0) > 0 && (<><h2>{data.check?.previous_check_id ? 'Changes since last check' : 'Review'}</h2><ul>{data.changes!.map((c, i) => <li key={i}>{c.message}</li>)}</ul></>)}
      {(summary?.unanswered?.length ?? 0) > 0 && (<><h2>No answer for these services</h2><ul>{summary!.unanswered!.map((u) => <li key={u.code}>{u.label || u.code}: {u.why}</li>)}</ul></>)}
      {(summary?.messages.length ?? 0) > 0 && (<><h2>Payer messages</h2><ul>{summary!.messages.map((m, i) => <li key={i}>{m}</li>)}</ul></>)}
      {check && (
        <p className="elig-print-foot">
          Checked {formatDateTime(check.run_at)} by {ranBy(check, personName)} · {methodLabel(check.method)}
          {check.trace_number ? ` · Trace number ${check.trace_number}` : ''}{summary?.payerTraceNumber ? ` · Payer confirmation number ${summary.payerTraceNumber}` : ''} · Printed {formatDateTime(new Date().toISOString())} by {meta.user.name}
        </p>
      )}
    </div>,
    document.body,
  );
}

interface Props {
  data: ResultData;
  /** Runs the same question again. Leave out to hide the button. */
  onRecheck?: () => void;
  rechecking?: boolean;
  /** Opens another check (the one this was compared with). */
  onOpenCheck?: (id: string) => void;
  /** Starts a correction of a check recorded by hand. */
  onCorrect?: () => void;
  /** Names the member and the payer, where the page around the answer does not. */
  named?: boolean;
  /** The same question was asked a moment ago: this is that answer, and the payer was not asked twice. */
  justAsked?: boolean;
}

/** The answer in one sentence, what to do about it, and which button does it. A payer that could not find the member said nothing about coverage. */
function verdict(check: Check | null, summary: Summary | null, from: string | null, to: string | null): { title: string; why: string; tone?: 'good' | 'bad' | 'warn'; icon: IconName; next: 'correct' | 'again' | 'task' | null } {
  const status = check?.status ?? summary?.status ?? 'unknown'; const day = check?.service_date ? check.service_date.slice(0, 10) : null; const on = day ? ` on ${formatDate(day)}` : ''; const reason = check?.reject_reason || summary?.rejections[0]?.meaning || ''; const fix = check?.reject_fix || summary?.rejections[0]?.fix || '';
  if (status === 'active') { const outside = day && ((from && from > day) || (to && to < day)); return outside ? { title: `Active, but the payer’s dates leave out ${formatDate(day)}`, why: `The payer shows ${dateRange(from, to)}. Ask the payer before billing this day.`, tone: 'warn', icon: 'warning', next: null } : { title: `Active${on}`, why: from || to ? `The payer’s dates include this day: ${dateRange(from, to)}.` : '', tone: 'good', icon: 'ok', next: null }; }
  if (status === 'inactive') return { title: `Inactive${on}`, why: from && to ? `The payer’s dates are ${dateRange(from, to)}.` : to ? `Coverage ended ${formatDate(to)}.` : 'Ask the member about other coverage.', tone: 'bad', icon: 'error', next: 'task' };
  if (status === 'not_found') return { title: 'The payer could not find this member', why: fix || 'Compare the member ID, name and date of birth with the insurance card.', tone: 'warn', icon: 'warning', next: 'correct' };
  if (status === 'pending') return { title: 'Waiting for the payer’s answer', why: 'The result will appear here automatically.', icon: 'clock', next: null };
  if (status === 'rejected') return { title: reason || 'The payer did not accept the request', why: `${fix ? `${fix} ` : ''}Coverage is not known yet.`, tone: 'warn', icon: 'warning', next: 'correct' };
  if (status === 'payer_unavailable') return { title: 'The payer did not answer', why: 'Coverage is not known yet. Try again later, or look it up on the payer’s website.', tone: 'warn', icon: 'warning', next: 'again' };
  return { title: check?.headline || summary?.headline || 'The check did not finish', why: 'Coverage is not known yet.', tone: 'warn', icon: 'warning', next: 'again' };
}

export function ResultCard({ data, onRecheck, rechecking, onOpenCheck, onCorrect, named, justAsked }: Props) {
  const { can, personName } = useMeta(); const [printing, setPrinting] = useState(false); const { check } = data; const given = data.summary; const summary = given && Array.isArray(given.serviceTypes) ? given : null; const status = check?.status ?? summary?.status ?? 'unknown';
  const from = summary?.coverageStart ?? check?.coverage_start ?? null; const to = summary?.coverageEnd ?? check?.coverage_end ?? null; const v = verdict(check, summary, from?.slice(0, 10) ?? null, to?.slice(0, 10) ?? null);
  // A fact stands once: what the answer says in words is not listed again under it.
  const facts = buildFacts(check, summary).filter((f) => !(f.key === 'dates' && v.why.includes(String(f.value))) && !(f.key === 'memberId' && !named)); const allBenefits = buildBenefits(summary).filter((b) => !(status === 'inactive' && b.status === 'Not active' && !hasDetail({ ...b, status: 'Covered' }))); const benefits = allBenefits.filter(hasDetail); const alsoCovered = allBenefits.filter((b) => !hasDetail(b)).map((b) => b.service); const showNotes = benefits.some((b) => b.other.length || b.authorization); const periods = summary?.periods ?? [];
  const changes = (data.changes ?? check?.changes ?? []).filter((c) => !['not_active', 'not_found'].includes(c.type) && !(c.type === 'coverage_end_date' && status === 'inactive')); const taskId = data.taskId ?? check?.task_id ?? null; const again = onRecheck && can('eligibility.run') && !isManual(check?.method) && status !== 'pending'; const simulated = check?.method === 'simulator';
  const memberName = check?._labels?.member_id ?? summary?.memberName ?? ''; const payerName = check?._labels?.payer_id ?? check?.payer_name ?? summary?.payerName ?? ''; const who = check ? ranBy(check, personName).replace(/^s/, 'S') : '';
  const recheckButton = (solid: boolean) => <Button type={solid ? 'primary' : 'default'} loading={rechecking} onClick={onRecheck}>Check again</Button>;
  const main = v.next === 'correct' && check?.member_id && can('coverage.edit') ? <>{again && recheckButton(false)}<Link to={`/o/member/${check.member_id}?tab=eligibility`}><Button type="primary">Correct coverage</Button></Link></> : v.next === 'task' && taskId && can('task.view') ? <Link to={recordPath('task', taskId)}><Button type="primary">Open follow-up task</Button></Link> : (v.next && again) ? recheckButton(true) : !named && again ? recheckButton(false) : null;
  const more = [...(taskId && v.next !== 'task' && can('task.view') ? [{ key: 'task', label: <Link to={recordPath('task', taskId)}>Open follow-up task</Link> }] : []), ...(can('feature.print') ? [{ key: 'print', label: 'Print', onClick: () => setPrinting(true) }] : []), ...(again && !main ? [{ key: 'again', label: 'Check again', onClick: () => onRecheck!() }] : []), ...(onCorrect && isManual(check?.method) && !check?.replaced_by_id && can('eligibility.run') ? [{ key: 'fix', label: 'Correct this check', onClick: onCorrect }] : []), ...(check?.previous_check_id && onOpenCheck ? [{ key: 'prev', label: 'Open the check before this one', onClick: () => onOpenCheck(check.previous_check_id!) }] : [])];
  return (
    <section aria-label="Eligibility answer">
      <Lead icon={v.icon} tone={v.tone} title={v.title} actions={<><MoreActions items={more} />{main}</>}>
        {v.why && <div>{v.why}</div>}
        {(named || simulated || justAsked) && <div className="elig-of">{[named && (check?.member_id && can('member.view') ? <Link key="m" to={recordPath('member', check.member_id)}>{memberName}</Link> : memberName), named && payerName, justAsked && 'Recent result shown. The payer wasn’t contacted again.', simulated && 'Simulated, nothing was sent to the payer'].filter(Boolean).map((x, i) => <span key={i}>{x}</span>)}</div>}
      </Lead>
      <Notice of={[check?.replaced_by_id && { tone: 'warn', title: 'This check was corrected', why: 'It no longer counts as evidence of coverage.', action: onOpenCheck ? <Button size="small" onClick={() => onOpenCheck(check.replaced_by_id!)}>Open the correction</Button> : undefined }]} />
      {changes.length > 0 && (
        <Section title={check?.previous_check_id ? 'Changed since the last check' : 'To review'} >
          <ul className="elig-list">{changes.map((c, i) => <li key={i}>{c.importance === 'important' && <Status tone="bad">Important</Status>} {c.message}{has(c.from) && has(c.to) && <span className="elig-was"> Before: {c.from}. Now: {c.to}.</span>}</li>)}</ul>
        </Section>
      )}
      {facts.length > 0 && <Section title="Coverage"><Facts items={facts.map((f) => [f.label, f.value])} /></Section>}
      {periods.length > 1 && (
        <Section title="Plans and periods">
          <DataTable opens={null} cards={['Dates', 'Status']} size="middle" pagination={false} rowKey="key" dataSource={periods.map((x, i) => ({ ...x, key: String(i) }))} columns={[
            { title: 'Plan', render: (_, x) => <strong>{x.plan || x.insuranceType || 'Not named'}</strong> }, { title: 'Type', render: (_, x) => (x.plan ? x.insuranceType : '') }, { title: 'Dates', render: (_, x) => dateRange(x.from, x.to) || 'No dates' }, { title: 'Status', render: (_, x) => <Status tone={x.status === 'active' ? 'good' : 'bad'}>{x.status === 'active' ? 'Active' : 'Not active'}</Status> },
          ]} />
        </Section>
      )}
      {(summary?.otherPayers.length ?? 0) > 0 && (
        <Section title="Other health coverage">
          <DataTable opens={null} cards={['Order', 'Coverage dates']} size="middle" pagination={false} rowKey="key" dataSource={summary!.otherPayers.map((p, i) => ({ ...p, key: String(i) }))} columns={[
            { title: 'Payer', render: (_, p) => <strong>{p.name || p.insuranceType || 'Not named'}</strong> }, { title: 'Order', render: (_, p) => (p.rank ? `${p.rank[0]!.toUpperCase()}${p.rank.slice(1)}` : 'Not stated') }, { title: 'Type', dataIndex: 'insuranceType' }, { title: 'Policy number', dataIndex: 'policyNumber' }, { title: 'Coverage dates', render: (_, p) => dateRange(p.from, p.to) }, { title: 'Notes', render: (_, p) => p.notes.join(' ') },
          ]} />
        </Section>
      )}
      {allBenefits.length > 0 && (
        <Section title="Benefits">
          {benefits.length > 0 && <DataTable<BenefitRow> opens={null} cards={['Covered', 'Copay']} size="middle" pagination={false} rowKey="key" dataSource={benefits} columns={[
            { title: 'Service', dataIndex: 'service', render: (x: string, b) => <><strong>{x}</strong>{b.authorization && <div><Status tone="warn">Authorization required</Status></div>}</> },
            { title: 'Covered', dataIndex: 'status', render: (x: string) => (x ? <Status tone={x === 'Covered' ? 'good' : x === 'Not stated' ? 'none' : 'bad'}>{x}</Status> : null) },
            ...([['Copay', 'copay'], ['Coinsurance', 'coinsurance'], ['Deductible', 'deductible'], ['Deductible remaining', 'deductibleLeft'], ['Out-of-pocket maximum', 'outOfPocket'], ['Out-of-pocket remaining', 'outOfPocketLeft']] as const).filter(([, key]) => benefits.some((b) => b[key].length)).map(([title, key]) => ({ title, render: (_: unknown, b: BenefitRow) => lines(b[key]) })),
            ...(showNotes ? [{ title: 'Limits and notes', render: (_: unknown, b: BenefitRow) => lines(b.other) }] : []),
          ]} />}
          {alsoCovered.length > 0 && <p className="elig-also">{benefits.length ? 'Other covered services' : 'Covered'}, no amounts given: {alsoCovered.join(', ')}</p>}
        </Section>
      )}
      {(summary?.unanswered?.length ?? 0) > 0 && <Section title="No answer for these services"><Facts items={summary!.unanswered!.map((u): [string, string] => [u.label || u.code, u.why])} /></Section>}
      {(summary?.messages.length ?? 0) > 0 && <Section title="Messages from the payer"><ul className="elig-list">{summary!.messages.map((m, i) => <li key={i}>{m}</li>)}</ul></Section>}
      {check?.evidence_note && <Section title="Evidence"><p className="ss-longtext">{check.evidence_note}</p>{check.evidence_reference && (/^https?:\/\//.test(check.evidence_reference) ? <a href={check.evidence_reference} target="_blank" rel="noreferrer noopener">{check.evidence_reference}</a> : check.evidence_reference)}{Boolean(check.evidence_document_id) && <ProofLink id={String(check.evidence_document_id)} label="Screenshot or file" />}</Section>}
      {check && (
        <Folds><Fold title="Check details" summary={[formatDateTime(check.run_at), who, methodLabel(check.method)].filter(Boolean).join(' · ')}>
          <Facts items={[['Number', check.number], ['Checked by', who], !!check.correction_reason && ['Corrects an earlier check', check.correction_reason], !!check.run_reason && ['Reason', reasonLabel(check.run_reason)], !!check.reject_code && ['Payer’s code', check.reject_code], ...(summary?.rejections.slice(1).map((r): [string, string] => ['Additional', `${r.meaning} ${r.fix}`]) ?? []), !!check.trace_number && ['Trace number', check.trace_number], !!summary?.payerTraceNumber && ['Payer confirmation number', summary.payerTraceNumber], (check.attempts ?? 0) > 1 && ['Attempts', String(check.attempts)], !!check.duration_ms && ['Time taken', `${(check.duration_ms! / 1000).toFixed(1)} seconds`]]} />
          {check.request_x12 && <RawMessage title="Request (270)" text={check.request_x12} name={`${check.number}-270.txt`} />}{check.response_x12 && <RawMessage title="Answer (271)" text={check.response_x12} name={`${check.number}-271.txt`} />}
        </Fold></Folds>
      )}
      {printing && <PrintSheet data={{ ...data, summary, changes }} facts={facts} benefits={benefits} alsoCovered={alsoCovered} onDone={() => setPrinting(false)} />}
    </section>
  );
}
