// The answer to one eligibility check, written so that anyone can read it: a big plain headline,
// then the details, what changed, who asked, and the raw messages behind an expander.
import { CheckSquareOutlined, CopyOutlined, ExperimentOutlined, PrinterOutlined, ReloadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Collapse, Descriptions, Empty, Table, Tag, Typography } from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import { formatDate, formatDateTime, formatMoney, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { recordPath } from '../../platform/FieldValue';
import { copyText, isManual, methodLabel, prettyX12, reasonLabel, statusMeta } from './shared';
import type { Change, Check, CostShare, Summary } from './types';

export interface ResultData { check: Check | null; summary: Summary | null; changes?: Change[] | null; taskId?: string | null; previous?: Check | null }

interface Fact { key: string; label: string; value: string; wide?: boolean }
interface BenefitRow { key: string; service: string; status: string; copay: string[]; coinsurance: string[]; deductible: string[]; deductibleLeft: string[]; outOfPocket: string[]; outOfPocketLeft: string[]; other: string[]; authorization: boolean }

const has = (value: unknown) => value !== null && value !== undefined && value !== '';
const dateRange = (from: string | null | undefined, to: string | null | undefined) =>
  from || to ? `${from ? formatDate(from) : 'Start not given'} to ${to ? formatDate(to) : 'no end date given'}` : '';

/** Every detail the payer gave, as label and value. Empty ones are left out. */
function buildFacts(check: Check | null, summary: Summary | null): Fact[] {
  const facts: Fact[] = [];
  const add = (key: string, label: string, value: string | null | undefined, wide?: boolean) => { if (has(value)) facts.push({ key, label, value: String(value), wide }); };
  add('plan', 'Plan', summary?.planName || check?.plan_name);
  add('insuranceType', 'Kind of plan', summary?.insuranceType);
  add('dates', 'Coverage dates', dateRange(summary?.coverageStart ?? check?.coverage_start, summary?.coverageEnd ?? check?.coverage_end));
  add('memberId', 'Member ID the payer has', summary?.memberId);
  add('group', 'Group number', summary?.groupNumber);
  add('aid', 'Medi-Cal aid code', summary?.aidCode || check?.aid_code);
  add('county', 'County code', summary?.countyCode || check?.county_code);
  const soc = summary ? summary.shareOfCost : check?.share_of_cost === null || check?.share_of_cost === undefined ? null : Number(check.share_of_cost);
  if (soc !== null && soc !== undefined) {
    const left = summary?.shareOfCostRemaining;
    add('soc', 'Share of cost', soc === 0 ? 'None' : `${formatMoney(soc)} each month${has(left) ? `, ${formatMoney(left)} still to be met` : ''}`);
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
    add('medicare', 'Medicare', parts.join('; '));
  } else if (!summary && check?.medicare) add('medicare', 'Medicare', 'Yes');
  if (!summary?.otherPayers.length) add('other', 'Other health coverage', check?.other_coverage);
  return facts;
}

const amountText = (share: CostShare, sayRemaining: boolean) => {
  const base = share.percent !== null ? `${Math.round(share.percent * 1000) / 10}%` : share.amount !== null ? formatMoney(share.amount) : 'Applies';
  const remaining = /remaining/i.test(share.period);
  const extras = [
    remaining ? (sayRemaining ? 'still to be met' : '') : share.period ? `each ${share.period.toLowerCase()}` : '',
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
  const statusWords: Record<string, string> = { active: 'Covered', inactive: 'Not active', not_covered: 'Not covered', unknown: 'Not stated' };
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
        <Button size="small" icon={<CopyOutlined />} onClick={() => void copyText(text).then((ok) => (ok ? message.success('Copied') : message.error('Could not copy. Select the text and copy it yourself.')))}>Copy</Button>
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
      {(check?.method === 'simulator') && <p className="elig-print-notice">SIMULATED ANSWER. This is a fictional result made by the built-in simulator. It is not a real eligibility result.</p>}
      <h1>{status.label}</h1>
      <p>{summary?.headline || check?.headline || status.explain}</p>
      <table>
        <tbody>
          <tr><th scope="row">Member</th><td>{check?._labels?.member_id ?? summary?.memberName ?? ''}</td></tr>
          <tr><th scope="row">Payer</th><td>{check?._labels?.payer_id ?? check?.payer_name ?? summary?.payerName ?? ''}</td></tr>
          {check?.service_date && <tr><th scope="row">Date of service asked about</th><td>{formatDate(check.service_date)}</td></tr>}
          {facts.map((fact) => <tr key={fact.key}><th scope="row">{fact.label}</th><td>{fact.value}</td></tr>)}
          {summary?.otherPayers.map((payer, i) => <tr key={`o${i}`}><th scope="row">Other coverage</th><td>{[payer.name || payer.insuranceType, payer.rank, payer.policyNumber && `policy ${payer.policyNumber}`, dateRange(payer.from, payer.to)].filter(Boolean).join(', ')}</td></tr>)}
          {check?.reject_reason && <tr><th scope="row">Why it could not be confirmed</th><td>{check.reject_reason}</td></tr>}
          {check?.reject_fix && <tr><th scope="row">What to do</th><td>{check.reject_fix}</td></tr>}
          {check?.evidence_note && <tr><th scope="row">What was looked at</th><td>{check.evidence_note}</td></tr>}
        </tbody>
      </table>
      {benefits.length > 0 && (
        <>
          <h2>Benefits by kind of service</h2>
          <table>
            <thead><tr><th>Service</th><th>Covered</th><th>Copay</th><th>Coinsurance</th><th>Deductible</th><th>Deductible left</th><th>Out-of-pocket limit</th><th>Out-of-pocket left</th><th>Notes</th></tr></thead>
            <tbody>{benefits.map((b) => <tr key={b.key}><td>{b.service}</td><td>{b.status}</td><td>{cell(b.copay)}</td><td>{cell(b.coinsurance)}</td><td>{cell(b.deductible)}</td><td>{cell(b.deductibleLeft)}</td><td>{cell(b.outOfPocket)}</td><td>{cell(b.outOfPocketLeft)}</td><td>{cell([...(b.authorization ? ['Needs authorization'] : []), ...b.other])}</td></tr>)}</tbody>
          </table>
        </>
      )}
      {alsoCovered.length > 0 && <p>Covered, with no amounts given: {alsoCovered.join(', ')}.</p>}
      {(data.changes?.length ?? 0) > 0 && (<><h2>{data.check?.previous_check_id ? 'Changed since the last check' : 'Worth a look'}</h2><ul>{data.changes!.map((c, i) => <li key={i}>{c.message}</li>)}</ul></>)}
      {(summary?.messages.length ?? 0) > 0 && (<><h2>Notes from the payer</h2><ul>{summary!.messages.map((m, i) => <li key={i}>{m}</li>)}</ul></>)}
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
          description="This is a fictional result made by the built-in simulator. Nothing was sent to the payer and it is not a real eligibility result."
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
          {onRecheck && can('eligibility.run') && !isManual(check?.method) && <Button icon={<ReloadOutlined />} loading={rechecking} disabled={status === 'pending'} onClick={onRecheck}>{unanswered ? 'Try again' : 'Check again'}</Button>}
          <Button icon={<PrinterOutlined />} onClick={() => setPrinting(true)}>Print</Button>
        </div>
      </div>

      {status === 'pending' && <Alert type="info" showIcon className="elig-block" title="Waiting for the payer to answer" description="This can take up to two or three minutes. The answer will appear here; you can leave this page and find it later in History." />}

      {unanswered && (
        <Alert
          type={status === 'not_found' ? 'warning' : 'info'} showIcon className="elig-block"
          title={check?.reject_reason || rejections[0]?.meaning || meta.explain}
          description={
            <div className="elig-stack">
              {(check?.reject_fix || rejections[0]?.fix) && <span><strong>What to do:</strong> {check?.reject_fix || rejections[0]?.fix}</span>}
              {rejections.length > 1 && <ul className="elig-list">{rejections.slice(1).map((r, i) => <li key={i}>{r.meaning} {r.fix}</li>)}</ul>}
              {status !== 'not_found' && <span>This does not mean the member has lost coverage. Nothing is known until the payer answers.</span>}
            </div>
          }
        />
      )}

      {changes.length > 0 && (
        <div className="elig-changes elig-block">
          <Typography.Title level={5} className="elig-section-title">{check?.previous_check_id ? 'Changed since the last check' : 'Worth a look (this is the first check)'}</Typography.Title>
          <ul className="elig-change-list">
            {changes.map((change, i) => (
              <li key={i} className={change.importance === 'important' ? 'elig-change elig-change-important' : 'elig-change'}>
                <Tag color={change.importance === 'important' ? 'red' : 'blue'} variant="filled">{change.importance === 'important' ? 'Needs attention' : 'Worth knowing'}</Tag>
                <span>{change.message}</span>
                {has(change.from) && has(change.to) && <Typography.Text type="secondary" className="elig-change-diff"><s>{change.from}</s> → <strong>{change.to}</strong></Typography.Text>}
              </li>
            ))}
          </ul>
          <div className="elig-change-foot">
            {taskId && (can('task.view') ? <Link to={recordPath('task', taskId)}><CheckSquareOutlined /> Open the follow-up task</Link> : <Typography.Text type="secondary">A follow-up task was created for the care manager.</Typography.Text>)}
            {check?.previous_check_id && onOpenCheck && <Button type="link" size="small" onClick={() => onOpenCheck(check.previous_check_id!)}>See the earlier check{data.previous?.run_at ? ` (${formatDate(data.previous.run_at)})` : ''}</Button>}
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
          <Table
            size="small" pagination={false} rowKey="key" dataSource={summary!.otherPayers.map((p, i) => ({ ...p, key: String(i) }))} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Payer', render: (_, p) => p.name || p.insuranceType || 'Name not given' },
              { title: 'Pays', render: (_, p) => (p.rank ? `${p.rank[0]!.toUpperCase()}${p.rank.slice(1)}` : 'Not stated') },
              { title: 'Kind', dataIndex: 'insuranceType' },
              { title: 'Policy number', dataIndex: 'policyNumber' },
              { title: 'Dates', render: (_, p) => dateRange(p.from, p.to) },
              { title: 'Notes', render: (_, p) => p.notes.join(' ') },
            ]}
          />
        </div>
      )}

      {allBenefits.length > 0 && (
        <div className="elig-block">
          <Typography.Title level={5} className="elig-section-title">Benefits by kind of service</Typography.Title>
          {benefits.length > 0 && <Table<BenefitRow>
            size="small" pagination={false} rowKey="key" dataSource={benefits} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Service', dataIndex: 'service', fixed: 'left', render: (v: string, b) => <span className="elig-service">{v}{b.authorization && <Tag color="orange" variant="filled">Needs authorization</Tag>}</span> },
              { title: 'Covered', dataIndex: 'status', render: (v: string) => (v ? <Tag color={v === 'Covered' ? 'green' : v === 'Not stated' ? undefined : 'red'} variant="filled">{v}</Tag> : <span className="ss-empty">—</span>) },
              { title: 'Copay', render: (_, b) => lines(b.copay) },
              { title: 'Coinsurance', render: (_, b) => lines(b.coinsurance) },
              { title: 'Deductible', render: (_, b) => lines(b.deductible) },
              { title: 'Deductible left', render: (_, b) => lines(b.deductibleLeft) },
              { title: 'Out-of-pocket limit', render: (_, b) => lines(b.outOfPocket) },
              { title: 'Out-of-pocket left', render: (_, b) => lines(b.outOfPocketLeft) },
              ...(showBenefitNotes ? [{ title: 'Notes', render: (_: unknown, b: BenefitRow) => lines(b.other) }] : []),
            ]}
          />}
          {alsoCovered.length > 0 && (
            <div className="elig-covered">
              <Typography.Text type="secondary">{benefits.length ? 'Also covered, with no amounts given:' : 'Covered, with no amounts given:'}</Typography.Text>
              {alsoCovered.map((service) => <Tag key={service} color="green" variant="filled">{service}</Tag>)}
            </div>
          )}
        </div>
      )}
      {summary && status === 'active' && !allBenefits.length && <Empty className="elig-block" image={Empty.PRESENTED_IMAGE_SIMPLE} description="The payer did not send benefit details for this question." />}

      {(summary?.messages.length ?? 0) > 0 && (
        <div className="elig-block">
          <Typography.Title level={5} className="elig-section-title">Notes from the payer</Typography.Title>
          <ul className="elig-list">{summary!.messages.map((m, i) => <li key={i}>{m}</li>)}</ul>
        </div>
      )}

      {check?.evidence_note && (
        <div className="elig-block">
          <Typography.Title level={5} className="elig-section-title">What was looked at</Typography.Title>
          <Typography.Paragraph className="ss-longtext">{check.evidence_note}</Typography.Paragraph>
          {check.evidence_reference && <Typography.Text type="secondary">Saved evidence: {/^https?:\/\//.test(check.evidence_reference) ? <a href={check.evidence_reference} target="_blank" rel="noreferrer noopener">{check.evidence_reference}</a> : check.evidence_reference}</Typography.Text>}
        </div>
      )}

      {check && (
        <Descriptions
          className="elig-block elig-audit" size="small" colon={false} column={{ xs: 1, sm: 2, lg: 3 }}
          items={[
            { key: 'by', label: 'Checked by', children: check.run_by ? personName(check.run_by) : 'SupportSync (automatic)' },
            { key: 'at', label: 'When', children: formatDateTime(check.run_at) || 'Not recorded' },
            { key: 'how', label: 'How', children: methodLabel(check.method) },
            ...(check.run_reason ? [{ key: 'why', label: 'Why', children: reasonLabel(check.run_reason) }] : []),
            ...(check.trace_number ? [{ key: 'trace', label: 'Trace number', children: <Typography.Text copyable>{check.trace_number}</Typography.Text> }] : []),
            ...(summary?.payerTraceNumber ? [{ key: 'ptrace', label: 'Payer’s trace number', children: <Typography.Text copyable>{summary.payerTraceNumber}</Typography.Text> }] : []),
            ...(check.attempts && check.attempts > 1 ? [{ key: 'tries', label: 'Tries', children: String(check.attempts) }] : []),
            ...(check.duration_ms ? [{ key: 'time', label: 'Time taken', children: `${(check.duration_ms / 1000).toFixed(1)} seconds` }] : []),
          ]}
        />
      )}

      {(check?.request_x12 || check?.response_x12) && (
        <Collapse
          className="elig-block" size="small"
          items={[{
            key: 'raw', label: 'Messages exchanged with the payer',
            children: (
              <div className="elig-stack">
                <Typography.Text type="secondary">These are the exact electronic messages. They contain the member’s ID and date of birth, so share them only with people who may see them.</Typography.Text>
                {check.request_x12 && <RawMessage title="Question sent (270)" text={check.request_x12} />}
                {check.response_x12 && <RawMessage title="Answer received (271)" text={check.response_x12} />}
              </div>
            ),
          }]}
        />
      )}
      {printing && <PrintSheet data={{ ...data, changes }} facts={facts} benefits={benefits} alsoCovered={alsoCovered} onDone={() => setPrinting(false)} />}
    </section>
  );
}
