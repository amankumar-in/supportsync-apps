// The answer to one eligibility check, written so that anyone can read it: a big plain headline,
// then the details, what changed, who asked, and the raw messages behind an expander.
import { CheckSquareOutlined, CopyOutlined, ExperimentOutlined, PrinterOutlined, ReloadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Collapse, Descriptions, Empty, Tag, Typography } from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import { formatDate, formatDateTime, formatMoney, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { recordPath } from '../../platform/FieldValue';
import { copyText, isManual, methodLabel, prettyX12, reasonLabel, statusMeta } from './shared';
import type { Change, Check, CostShare, Summary } from './types';
import { DataTable } from '../../platform/DataTable';

export interface ResultData { check: Check | null; summary: Summary | null; changes?: Change[] | null; taskId?: string | null; previous?: Check | null }

interface Fact { key: string; label: string; value: string; wide?: boolean }
interface BenefitRow { key: string; service: string; status: string; copay: string[]; coinsurance: string[]; deductible: string[]; deductibleLeft: string[]; outOfPocket: string[]; outOfPocketLeft: string[]; other: string[]; authorization: boolean }

const has = (value: unknown) => value !== null && value !== undefined && value !== '';
const dateRange = (from: string | null | undefined, to: string | null | undefined) =>
  from || to ? `${from ? formatDate(from) : '—'} – ${to ? formatDate(to) : 'No end date'}` : '';

/** Every detail the payer gave, as label and value. Empty ones are left out. */
function buildFacts(check: Check | null, summary: Summary | null): Fact[] {
  const facts: Fact[] = [];
  const add = (key: string, label: string, value: string | null | undefined, wide?: boolean) => { if (has(value)) facts.push({ key, label, value: String(value), wide }); };
  add('plan', 'Plan', summary?.planName || check?.plan_name);
  add('insuranceType', 'Plan type', summary?.insuranceType);
  add('dates', 'Coverage dates', dateRange(summary?.coverageStart ?? check?.coverage_start, summary?.coverageEnd ?? check?.coverage_end));
  add('memberId', 'Member ID on file', summary?.memberId);
  add('group', 'Group number', summary?.groupNumber);
  add('aid', 'Medi-Cal aid code', summary?.aidCode || check?.aid_code);
  add('county', 'County code', summary?.countyCode || check?.county_code);
  const soc = summary ? summary.shareOfCost : check?.share_of_cost === null || check?.share_of_cost === undefined ? null : Number(check.share_of_cost);
  if (soc !== null && soc !== undefined) {
    const left = summary?.shareOfCostRemaining;
    add('soc', 'Share of cost', soc === 0 ? 'None' : `${formatMoney(soc)} per month${has(left) ? ` · ${formatMoney(left)} remaining` : ''}`);
  }
  add('mcp', 'Managed care plan', summary?.managedCarePlan || check?.managed_care_plan);
  const pcp = summary?.primaryCareProvider || check?.pcp;
  add('pcp', 'Primary care provider', pcp ? `${pcp}${summary?.primaryCareProviderPhone ? `, ${formatPhone(summary.primaryCareProviderPhone)}` : ''}` : '');
  if (summary?.medicare && (summary.medicare.partA || summary.medicare.partB || summary.medicare.advantagePlan)) {
    const parts = [
      summary.medicare.partA ? `Part A${summary.medicare.partAStart ? ` since ${formatDate(summary.medicare.partAStart)}` : ''}` : '',
      summary.medicare.partB ? `Part B${summary.medicare.partBStart ? ` since ${formatDate(summary.medicare.partBStart)}` : ''}` : '',
      summary.medicare.advantagePlan ? `Medicare Advantage plan: ${summary.medicare.advantagePlan}` : '',
    ].filter(Boolean);
    add('medicare', 'Medicare', parts.join(' · '));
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
      else target.other.push(`${share.kind === 'share_of_cost' ? 'Share of cost' : share.label}: ${text}`);
      for (const note of share.notes) if (!target.other.includes(note)) target.other.push(note);
      if (share.authorizationRequired === 'Y') target.authorization = true;
    }
  }
  return [...rows.values()];
}
/** A row is worth a line in the table when it says more than "covered". */
const hasDetail = (b: BenefitRow) => b.status !== 'Covered' || b.authorization || [b.copay, b.coinsurance, b.deductible, b.deductibleLeft, b.outOfPocket, b.outOfPocketLeft, b.other].some((list) => list.length);

const lines = (values: string[]): ReactNode => (values.length ? values.map((v, i) => <div key={i}>{v}</div>) : <span className="ss-empty">—</span>);

function RawMessage({ title, text }: { title: string; text: string }) {
  const { message } = App.useApp();
  return (
    <div className="elig-raw">
      <div className="elig-raw-head">
        <Typography.Text strong>{title}</Typography.Text>
        <Button size="small" icon={<CopyOutlined />} onClick={() => void copyText(text).then((ok) => (ok ? message.success('Copied') : message.error('Could not copy')))}>Copy</Button>
      </div>
      <pre className="elig-raw-text" tabIndex={0} aria-label={title}>{prettyX12(text)}</pre>
    </div>
  );
}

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
      {(summary?.messages.length ?? 0) > 0 && (<><h2>Payer messages</h2><ul>{summary!.messages.map((m, i) => <li key={i}>{m}</li>)}</ul></>)}
      {check && (
        <p className="elig-print-foot">
          Checked {formatDateTime(check.run_at)} by {check.run_by ? personName(check.run_by) : 'SupportSync (automatic)'} · {methodLabel(check.method)}
          {check.trace_number ? ` · Trace number ${check.trace_number}` : ''} · Printed {formatDateTime(new Date().toISOString())} by {meta.user.name}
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
  /** Extra buttons beside Print. */
  actions?: ReactNode;
}

export function ResultCard({ data, onRecheck, rechecking, onOpenCheck, actions }: Props) {
  const { can, personName } = useMeta();
  const [printing, setPrinting] = useState(false);
  const { check, summary } = data;
  const status = check?.status ?? summary?.status ?? 'unknown';
  const meta = statusMeta(status);
  const facts = buildFacts(check, summary);
  const allBenefits = buildBenefits(summary);
  const benefits = allBenefits.filter(hasDetail);
  const alsoCovered = allBenefits.filter((b) => !hasDetail(b)).map((b) => b.service);
  const changes = data.changes ?? check?.changes ?? [];
  const taskId = data.taskId ?? check?.task_id ?? null;
  const unanswered = meta.tone === 'unknown' || status === 'not_found';
  const rejections = summary?.rejections ?? [];
  const memberName = check?._labels?.member_id ?? summary?.memberName ?? '';
  const payerName = check?._labels?.payer_id ?? check?.payer_name ?? summary?.payerName ?? '';
  const headline = summary?.headline || check?.headline || meta.explain;
  const showBenefitNotes = benefits.some((b) => b.other.length || b.authorization);

  return (
    <section className={`elig-result elig-result-${meta.tone}`} aria-label="Eligibility answer">
      {check?.method === 'simulator' && (
        <Alert
          type="warning" showIcon icon={<ExperimentOutlined />} className="elig-block" title="Simulated answer"
          description="Nothing was sent to the payer."
        />
      )}
      <div className="elig-hero" role="status">
        <span className="elig-hero-icon" aria-hidden>{meta.icon}</span>
        <div className="elig-hero-text">
          <Typography.Title level={2} className="elig-hero-title">{meta.label}</Typography.Title>
          <Typography.Paragraph className="elig-hero-sub">{headline}</Typography.Paragraph>
          <div className="elig-hero-meta">
            {memberName && <span>{check?.member_id && can('member.view') ? <Link to={recordPath('member', check.member_id)}>{memberName}</Link> : memberName}</span>}
            {payerName && <span>{payerName}</span>}
            {check?.service_date && <span>For {formatDate(check.service_date)}</span>}
            {check?.number && <span>{check.number}</span>}
          </div>
        </div>
        <div className="elig-hero-actions">
          {actions}
          {onRecheck && can('eligibility.run') && !isManual(check?.method) && <Button icon={<ReloadOutlined />} loading={rechecking} disabled={status === 'pending'} onClick={onRecheck}>{unanswered ? 'Retry' : 'Recheck'}</Button>}
          <Button icon={<PrinterOutlined />} onClick={() => setPrinting(true)}>Print</Button>
        </div>
      </div>

      {status === 'pending' && <Alert type="info" showIcon className="elig-block" title="Awaiting payer response" description="The response appears here and in History." />}

      {unanswered && (
        <Alert
          type={status === 'not_found' ? 'warning' : 'info'} showIcon className="elig-block"
          title={check?.reject_reason || rejections[0]?.meaning || meta.explain}
          description={
            <div className="elig-stack">
              {(check?.reject_fix || rejections[0]?.fix) && <span><strong>Action:</strong> {check?.reject_fix || rejections[0]?.fix}</span>}
              {rejections.length > 1 && <ul className="elig-list">{rejections.slice(1).map((r, i) => <li key={i}>{r.meaning} {r.fix}</li>)}</ul>}
              {status !== 'not_found' && <span>Coverage is unknown until the payer responds.</span>}
            </div>
          }
        />
      )}

      {changes.length > 0 && (
        <div className="elig-changes elig-block">
          <Typography.Title level={5} className="elig-section-title">{check?.previous_check_id ? 'Changes since last check' : 'Review (first check)'}</Typography.Title>
          <ul className="elig-change-list">
            {changes.map((change, i) => (
              <li key={i} className={change.importance === 'important' ? 'elig-change elig-change-important' : 'elig-change'}>
                <Tag color={change.importance === 'important' ? 'red' : 'blue'} variant="filled">{change.importance === 'important' ? 'Important' : 'Info'}</Tag>
                <span>{change.message}</span>
                {has(change.from) && has(change.to) && <Typography.Text type="secondary" className="elig-change-diff"><s>{change.from}</s> → <strong>{change.to}</strong></Typography.Text>}
              </li>
            ))}
          </ul>
          <div className="elig-change-foot">
            {taskId && (can('task.view') ? <Link to={recordPath('task', taskId)}><CheckSquareOutlined /> Open follow-up task</Link> : <Typography.Text type="secondary">Follow-up task created for the care manager</Typography.Text>)}
            {check?.previous_check_id && onOpenCheck && <Button type="link" size="small" onClick={() => onOpenCheck(check.previous_check_id!)}>View previous check{data.previous?.run_at ? ` (${formatDate(data.previous.run_at)})` : ''}</Button>}
          </div>
        </div>
      )}

      {facts.length > 0 && (
        <Descriptions
          className="elig-block" size="small" layout="vertical" colon={false} column={{ xs: 1, sm: 2, lg: 3 }}
          items={facts.map((fact) => ({ key: fact.key, label: fact.label, children: fact.value }))}
        />
      )}

      {(summary?.otherPayers.length ?? 0) > 0 && (
        <div className="elig-block">
          <Typography.Title level={5} className="elig-section-title">Other health coverage</Typography.Title>
          <DataTable opens={null}
            size="small" pagination={false} rowKey="key" dataSource={summary!.otherPayers.map((p, i) => ({ ...p, key: String(i) }))} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Payer', render: (_, p) => p.name || p.insuranceType || '—' },
              { title: 'Order', render: (_, p) => (p.rank ? `${p.rank[0]!.toUpperCase()}${p.rank.slice(1)}` : 'Not stated') },
              { title: 'Type', dataIndex: 'insuranceType' },
              { title: 'Policy number', dataIndex: 'policyNumber' },
              { title: 'Coverage dates', render: (_, p) => dateRange(p.from, p.to) },
              { title: 'Notes', render: (_, p) => p.notes.join(' ') },
            ]}
          />
        </div>
      )}

      {allBenefits.length > 0 && (
        <div className="elig-block">
          <Typography.Title level={5} className="elig-section-title">Benefits by service type</Typography.Title>
          {benefits.length > 0 && <DataTable<BenefitRow> opens={null}
            size="small" pagination={false} rowKey="key" dataSource={benefits} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Service', dataIndex: 'service', fixed: 'left', render: (v: string, b) => <span className="elig-service">{v}{b.authorization && <Tag color="orange" variant="filled">Authorization required</Tag>}</span> },
              { title: 'Covered', dataIndex: 'status', render: (v: string) => (v ? <Tag color={v === 'Covered' ? 'green' : v === 'Not stated' ? undefined : 'red'} variant="filled">{v}</Tag> : <span className="ss-empty">—</span>) },
              { title: 'Copay', render: (_, b) => lines(b.copay) },
              { title: 'Coinsurance', render: (_, b) => lines(b.coinsurance) },
              { title: 'Deductible', render: (_, b) => lines(b.deductible) },
              { title: 'Deductible remaining', render: (_, b) => lines(b.deductibleLeft) },
              { title: 'Out-of-pocket maximum', render: (_, b) => lines(b.outOfPocket) },
              { title: 'Out-of-pocket remaining', render: (_, b) => lines(b.outOfPocketLeft) },
              ...(showBenefitNotes ? [{ title: 'Notes', render: (_: unknown, b: BenefitRow) => lines(b.other) }] : []),
            ]}
          />}
          {alsoCovered.length > 0 && (
            <div className="elig-covered">
              <Typography.Text type="secondary">{benefits.length ? 'Also covered (no amounts):' : 'Covered (no amounts):'}</Typography.Text>
              {alsoCovered.map((service) => <Tag key={service} color="green" variant="filled">{service}</Tag>)}
            </div>
          )}
        </div>
      )}
      {summary && status === 'active' && !allBenefits.length && <Empty className="elig-block" image={Empty.PRESENTED_IMAGE_SIMPLE} description="No benefit details returned" />}

      {(summary?.messages.length ?? 0) > 0 && (
        <div className="elig-block">
          <Typography.Title level={5} className="elig-section-title">Payer messages</Typography.Title>
          <ul className="elig-list">{summary!.messages.map((m, i) => <li key={i}>{m}</li>)}</ul>
        </div>
      )}

      {check?.evidence_note && (
        <div className="elig-block">
          <Typography.Title level={5} className="elig-section-title">Evidence</Typography.Title>
          <Typography.Paragraph className="ss-longtext">{check.evidence_note}</Typography.Paragraph>
          {check.evidence_reference && <Typography.Text type="secondary">Evidence reference: {/^https?:\/\//.test(check.evidence_reference) ? <a href={check.evidence_reference} target="_blank" rel="noreferrer noopener">{check.evidence_reference}</a> : check.evidence_reference}</Typography.Text>}
        </div>
      )}

      {check && (
        <Descriptions
          className="elig-block elig-audit" size="small" colon={false} column={{ xs: 1, sm: 2, lg: 3 }}
          items={[
            { key: 'by', label: 'Checked by', children: check.run_by ? personName(check.run_by) : 'SupportSync (automatic)' },
            { key: 'at', label: 'Date and time', children: formatDateTime(check.run_at) || 'Not recorded' },
            { key: 'how', label: 'Method', children: methodLabel(check.method) },
            ...(check.run_reason ? [{ key: 'why', label: 'Reason', children: reasonLabel(check.run_reason) }] : []),
            ...(check.trace_number ? [{ key: 'trace', label: 'Trace number', children: <Typography.Text copyable>{check.trace_number}</Typography.Text> }] : []),
            ...(summary?.payerTraceNumber ? [{ key: 'ptrace', label: 'Payer trace number', children: <Typography.Text copyable>{summary.payerTraceNumber}</Typography.Text> }] : []),
            ...(check.attempts && check.attempts > 1 ? [{ key: 'tries', label: 'Attempts', children: String(check.attempts) }] : []),
            ...(check.duration_ms ? [{ key: 'time', label: 'Duration', children: `${(check.duration_ms / 1000).toFixed(1)} seconds` }] : []),
          ]}
        />
      )}

      {(check?.request_x12 || check?.response_x12) && (
        <Collapse
          className="elig-block" size="small"
          items={[{
            key: 'raw', label: '270/271 messages',
            children: (
              <div className="elig-stack">
                <Typography.Text type="secondary">Messages contain the member ID and date of birth.</Typography.Text>
                {check.request_x12 && <RawMessage title="270 request" text={check.request_x12} />}
                {check.response_x12 && <RawMessage title="271 response" text={check.response_x12} />}
              </div>
            ),
          }]}
        />
      )}
      {printing && <PrintSheet data={{ ...data, changes }} facts={facts} benefits={benefits} alsoCovered={alsoCovered} onDone={() => setPrinting(false)} />}
    </section>
  );
}
