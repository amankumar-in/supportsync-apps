// One follow-up item: what the payer said, what to do next, and everything a person can do about it.
import { TextDraft } from '../ai/Drafts';
import { CheckCircleOutlined, FileTextOutlined, StopOutlined, ToolOutlined, UndoOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Drawer, Form, Input, Select, Skeleton, Tag, Timeline, Typography } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { RecordFiles } from '../documents/files/RecordFiles';
import { DateInput, PicklistInput, UserInput } from '../../platform/FieldInput';
import { Service } from './Service';
import { billingPost, useBillingRefresh, useClaim, useReference } from './data';
import { ACTIONS, isOpen, logAction, parseLog, parseReasonCodes, patchItem, type CodeRef, type LetterKind } from './followUpData';
import { LetterModal } from './FollowUpLetter';
import { AckModal, AmendmentModal, CloseModal, DecisionModal, StepModal, StepsSent, useFollowUpWork, WaysForward, type Step } from './FollowUpWork';
import { AdjustmentLine, AgeTag, DeadlineTag, errorText, label, LoadError, Money, money, paths, PickTag, ReasonModal, type ReasonRequest } from './shared';
import type { Claim, ClaimDetail, WorkItem } from './types';
import { WriteOffModal, type WriteOffTarget } from './WriteOff';

function CodeMeaning({ code }: { code: CodeRef }) {
  const lookup = useReference(code.list, code.code);
  const found = lookup.data?.codes.find((c) => c.code.toUpperCase() === code.code.toUpperCase());
  return (
    <div className="bl-fu-code">
      <Tag className="bl-code">{code.shown}</Tag>
      <span>
        <Typography.Text type="secondary">{code.kind}: </Typography.Text>
        {lookup.isLoading ? 'Looking up…' : found?.description ?? 'Code not in national list'}
      </span>
    </div>
  );
}

/** What a correction looks like for this claim. A claim the payer has on file is never sent again as a new claim. */
function correctionFor(claim: Claim | undefined, related: ClaimDetail['related']): { kind: 'open' | 'return' | 'replace' | 'none'; label: string; about: string; to?: string } {
  if (!claim) return { kind: 'none', label: '', about: '' };
  if (claim.status === 'draft') return { kind: 'open', label: 'Open draft claim', about: 'Claim returned to draft', to: paths.claim(claim.id) };
  if (claim.status === 'approved') return { kind: 'open', label: 'Open claim', about: 'Claim approved, awaiting submission', to: paths.claim(claim.id) };
  if (claim.status === 'rejected') return { kind: 'return', label: 'Return claim to draft', about: '' };
  if (claim.status === 'superseded') {
    const next = related.find((c) => c.relation === 'replacement' && c.status !== 'voided');
    return next ? { kind: 'open', label: `Open corrected claim ${next.number}`, about: 'Claim already replaced', to: paths.claim(next.id) } : { kind: 'none', label: '', about: 'Claim already replaced' };
  }
  if (claim.status === 'voided') return { kind: 'none', label: '', about: 'Claim voided' };
  return {
    kind: 'replace', label: 'Create corrected claim',
    about: claim.payer_claim_number ? `Replacement of payer claim ${claim.payer_claim_number}` : '',
  };
}

interface Props { itemId: string | null; onClose: () => void }

export function FollowUpDrawer({ itemId, onClose }: Props) {
  const query = useRecord('work_item', itemId ?? undefined);
  const item = query.data as WorkItem | undefined;
  return (
    <Drawer open={Boolean(itemId)} onClose={onClose} size="large" destroyOnHidden rootClassName="bl-fu-drawer" title={item ? <span className="bl-row">{item.number} <PickTag list="work_item_type" value={item.type} /> <PickTag list="work_item_status" value={item.status} /></span> : 'Follow-up item'}>
      {query.isLoading && <Skeleton active paragraph={{ rows: 10 }} />}
      {!query.isLoading && (query.error || !item) && <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load this follow-up item" />}
      {item && <Detail key={item.id} item={item} />}
    </Drawer>
  );
}

function Section({ title, children, extra }: { title: string; children: ReactNode; extra?: ReactNode }) {
  return <Card size="small" title={title} extra={extra} className="bl-fu-section">{children}</Card>;
}

function Detail({ item }: { item: WorkItem }) {
  const { can, meta, picklist } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const refresh = useBillingRefresh();
  const claimQuery = useClaim(can('claim.view') ? item.claim_id : null);
  const detail = claimQuery.data;
  const claim = detail?.claim;
  const remitLine = detail?.remittanceLines.find((l) => l.id === item.remittance_line_id);
  const charge = detail?.lines.find((l) => l.id === item.service_line_id);
  const canEdit = can('work_item.edit');
  const open = isOpen(item);
  const [reason, setReason] = useState<ReasonRequest | null>(null);
  const [writeOff, setWriteOff] = useState<WriteOffTarget | null>(null);
  const [letter, setLetter] = useState(false); const [letterText, setLetterText] = useState<string | null>(null);
  const [appeal, setAppeal] = useState<LetterKind | null>(null);
  const [ack, setAck] = useState<Step | null>(null);
  const [decision, setDecision] = useState<Step | null>(null);
  const [resolving, setResolving] = useState(false);
  const [amending, setAmending] = useState(false);
  const workQuery = useFollowUpWork(item.id);
  const work = workQuery.data;
  const today = agencyToday();
  const [busy, setBusy] = useState<string | null>(null);
  const [logForm] = Form.useForm<{ action: string; text: string }>();
  const codes = parseReasonCodes(item.payer_reason_codes);
  const correction = correctionFor(claim, detail?.related ?? []);
  const log = parseLog(item.action_taken);

  const save = async (values: Record<string, unknown>, done: string) => {
    setBusy(Object.keys(values)[0] ?? 'save');
    try { await patchItem(item.id, values); message.success(done); refresh(); }
    catch (e) { message.error(errorText(e)); }
    finally { setBusy(null); }
  };
  const addLog = async (action: string, text: string, extra: Record<string, unknown> = {}) => { await logAction(item, meta.user.name, action, text, extra); refresh(); };

  const startCorrection = () => {
    if (!claim) return;
    if (correction.kind === 'return') {
      setReason({
        title: `Return ${claim.number} to draft`, about: correction.about, okText: 'Return to draft', label: 'Reason',
        onSubmit: async (why) => {
          await billingPost(`/claims/${claim.id}/return-to-draft`, { reason: why });
          await addLog('corrected_claim', `Returned ${claim.number} to draft to fix it: ${why}`);
          navigate(paths.claim(claim.id));
        },
      });
    } else if (correction.kind === 'replace') {
      setReason({
        title: `Create corrected claim for ${claim.number}`, about: correction.about, okText: 'Create corrected claim', label: 'Reason',
        onSubmit: async (why) => {
          const result = await billingPost<{ claim: Claim }>(`/claims/${claim.id}/replace`, { reason: why });
          await addLog('corrected_claim', `Started corrected claim ${result.claim.number} to replace ${claim.number}: ${why}`);
          navigate(paths.claim(result.claim.id));
        },
      });
    }
  };

  const facts: Array<[string, ReactNode]> = [
    ['Claim', can('claim.view') ? <Link to={paths.claim(item.claim_id)}>{label(item, 'claim_id', 'Open claim')}</Link> : label(item, 'claim_id')],
    ...(claim ? [['Claim status', <PickTag key="s" list="claim_status" value={claim.status} />] as [string, ReactNode]] : []),
    ...(claim?.payer_claim_number ? [['Payer claim number', <span key="p" className="bl-mono">{claim.payer_claim_number}</span>] as [string, ReactNode]] : []),
    ['Member', item.member_id ? <Link to={paths.record('member', item.member_id)}>{label(item, 'member_id')}</Link> : '—'],
    ['Payer', item.payer_id ? <Link to={paths.record('payer', item.payer_id)}>{label(item, 'payer_id')}</Link> : '—'],
    ...(item.service_line_id ? [['Charge', <><Link key="c" to={`${paths.charges}?charge=${item.service_line_id}`}>{label(item, 'service_line_id', 'Open charge')}{charge ? ` · ${formatDate(charge.service_date)}` : ''}</Link>{charge && <>, <Service row={charge} short inline /></>}</>] as [string, ReactNode]] : []),
    ...(remitLine ? [['Remittance', <Link key="r" to={paths.remittance(remitLine.remittance_id)}>Open remittance</Link>] as [string, ReactNode]] : []),
    ['Received', item.received_on ? <span className="bl-row">{formatDate(item.received_on)} <AgeTag since={item.received_on} /></span> : '—'],
  ];

  return (
    <div className="bl-stack">
      <div className="bl-fu-summary">
        <div><span className="bl-hint">Amount</span><div className="bl-fu-amount"><Money value={item.amount} strong /></div></div>
        <div><span className="bl-hint">Deadline</span><div><DeadlineTag date={item.deadline} warnDays={14} /></div></div>
        <div><span className="bl-hint">Assigned to</span><div>{item.assignee_id ? label(item, 'assignee_id') : <Tag variant="filled">Unassigned</Tag>}</div></div>
        <div><span className="bl-hint">Next follow-up</span><div>{item.follow_up_on ? formatDate(item.follow_up_on) : '—'}</div></div>
      </div>
      {item.deadline_basis && open && <Typography.Paragraph className="bl-fu-about">{String(item.deadline_basis)}</Typography.Paragraph>}

      <Section title="Payer response">
        <div className="bl-stack-tight">
          <Typography.Paragraph className="bl-fu-reason">{item.payer_reason_text || 'No payer reason given'}</Typography.Paragraph>
          {codes.length > 0 && <div className="bl-stack-tight">{codes.map((code) => <CodeMeaning key={`${code.list}-${code.code}`} code={code} />)}</div>}
          {!codes.length && item.payer_reason_codes && <span className="bl-mono">{item.payer_reason_codes}</span>}
          {remitLine && (
            <dl className="bl-kv">
              <dt>Billed</dt><dd><Money value={remitLine.billed} /></dd>
              <dt>Allowed</dt><dd><Money value={remitLine.allowed} /></dd>
              <dt>Paid</dt><dd><Money value={remitLine.paid} /></dd>
              {remitLine.expected != null && <><dt>Contract rate</dt><dd><Money value={remitLine.expected} /></dd></>}
              {(remitLine.adjustments ?? []).length > 0 && <><dt>Adjustments</dt><dd>{(remitLine.adjustments ?? []).map((a, i) => <AdjustmentLine key={i} adjustment={a} />)}</dd></>}
            </dl>
          )}
        </div>
      </Section>

      <Section title="Suggested action">
        <div className="bl-stack-tight">
          <div className="bl-row"><Typography.Text type="secondary">Root cause:</Typography.Text> <PickTag list="denial_root_cause" value={item.root_cause} fallback="None" /></div>
          <Typography.Paragraph className="bl-fu-reason">{item.suggestion || 'No suggestion'}</Typography.Paragraph>
          <span className="bl-hint">{work?.playbook.length ? `Agency playbook${work.playbook.some((e) => e.payerSpecific) ? ' (payer-specific)' : ''}` : 'Standard guidance'} · Not AI-generated {can('denial_playbook.view') && <Link to="/o/denial_playbook">Open playbook</Link>}</span>
        </div>
      </Section>

      {['denial', 'underpayment', 'dispute', 'appeal'].includes(item.type) && (
        <Section title="Options and deadlines">
          {workQuery.isLoading && <Skeleton active paragraph={{ rows: 2 }} title={false} />}
          {workQuery.error ? <LoadError error={workQuery.error} onRetry={() => void workQuery.refetch()} title="Could not load deadlines" /> : null}
          {work && <WaysForward work={work} canSetup={can('payer_contract.view')} />}
        </Section>
      )}
      {work && (work.steps.length > 0 || item.status === 'appealed') && (
        <Section title="Appeals and disputes">
          <StepsSent work={work} canEdit={canEdit} today={today} onAck={setAck} onDecision={setDecision} />
          {(item.overturned ?? 0) > 0 && <div className="bl-hint">Overturned {money(Number(item.overturned))} · Posted {money(work.paid)}</div>}
        </Section>
      )}

      {canEdit && open && <TextDraft kind="denial" record={{ type: 'work_item', id: item.id }} useLabel="Start the letter" onUse={(t) => { setLetterText(t); setLetter(true); }} />}

      <Section title="Claim and service">
        <dl className="bl-kv">{facts.map(([name, value]) => <div key={name} className="bl-fu-merge-row"><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
        {claimQuery.isLoading && <Skeleton active paragraph={{ rows: 1 }} title={false} />}
        {claimQuery.error ? <LoadError error={claimQuery.error} onRetry={() => void claimQuery.refetch()} title="Could not load claim" /> : null}
      </Section>

      {open && (
        <Section title="Actions">
          <div className="bl-stack-tight">
            {correction.about && ['rejection', 'denial', 'underpayment', 'no_response'].includes(item.type) && <Typography.Text type="secondary">{correction.about}</Typography.Text>}
            <div className="bl-row">
              {correction.kind === 'open' && correction.to && <Link to={correction.to}><Button type="primary" icon={<ToolOutlined />}>{correction.label}</Button></Link>}
              {(correction.kind === 'return' || correction.kind === 'replace') && item.type !== 'overpayment' && (
                can('billing.submit')
                  ? <Button type="primary" icon={<ToolOutlined />} onClick={startCorrection}>{correction.label}</Button>
                  : <Button disabled icon={<ToolOutlined />} title="Your role can’t correct claims.">{correction.label}</Button>
              )}
              {item.type !== 'rejection' && <Button icon={<FileTextOutlined />} onClick={() => setLetter(true)}>{item.type === 'underpayment' ? 'Write dispute letter' : 'Write appeal letter'}</Button>}
              {item.type !== 'rejection' && <Link to={`/billing/follow-up/${item.id}/packet`}><Button icon={<FileTextOutlined />}>Create appeal packet</Button></Link>}
              {canEdit && item.type !== 'rejection' && !work?.open && <Button onClick={() => setAppeal(item.type === 'underpayment' ? 'dispute' : 'appeal')}>Record appeal or dispute</Button>}
              {canEdit && work?.open && <Button onClick={() => setDecision(work.open)}>Record decision</Button>}
              {canEdit && work?.noteId && <Button onClick={() => setAmending(true)}>Request note amendment</Button>}
              {can('billing.post') && ['denial', 'underpayment', 'rejection', 'no_response'].includes(item.type) && (
                <Button icon={<StopOutlined />} onClick={() => setWriteOff(item.service_line_id ? { serviceLineId: item.service_line_id, label: `the balance on ${label(item, 'service_line_id', 'this charge')}`, balance: charge?.balance ?? item.amount } : { claimId: item.claim_id, label: `the balance on ${label(item, 'claim_id', 'this claim')}`, balance: claim?.balance ?? item.amount })}>Request write-off</Button>
              )}
              {canEdit && <Button icon={<CheckCircleOutlined />} onClick={() => setResolving(true)}>Close with outcome</Button>}
            </div>
          </div>
        </Section>
      )}
      {!open && (
        <Alert
          type="success" showIcon title={`Closed${item.resolved_at ? ` · ${formatDate(item.resolved_at)}` : ''}${item.outcome ? ` · ${item.outcome}` : ''}`}
          description={<>{item.close_cause ? <>Root cause: <PickTag list="denial_close_cause" value={String(item.close_cause)} /> </> : null}{item.recovered ? `Recovered ${money(item.recovered)}` : null}</>}
          action={canEdit ? <Button size="small" icon={<UndoOutlined />} loading={busy === 'status'} onClick={() => setReason({ title: `Reopen ${item.number}`, okText: 'Reopen', onSubmit: async (why) => { await billingPost(`/follow-up/${item.id}/reopen`, { reason: why }); refresh(); } })}>Reopen</Button> : undefined}
        />
      )}

      <Section title="Assignment and dates">
        <Form layout="vertical" className="bl-fu-fields" disabled={!canEdit}>
          <Form.Item label="Assigned to"><UserInput value={item.assignee_id ?? undefined} onChange={(value) => void save({ assignee_id: value ?? null }, value ? 'Assigned' : 'Unassigned')} /></Form.Item>
          <Form.Item label="Status">
            <Select
              value={item.status} disabled={!canEdit || !open} onChange={(value) => void save({ status: value }, 'Status changed')}
              options={(picklist('work_item_status')?.options ?? []).filter((o) => !['resolved', 'written_off', 'appealed'].includes(o.value) || o.value === item.status).map((o) => ({ value: o.value, label: o.label }))}
            />
          </Form.Item>
          <Form.Item label="Priority"><PicklistInput picklist="priority" value={item.priority ?? undefined} onChange={(value) => void save({ priority: value ?? 'normal' }, 'Priority changed')} /></Form.Item>
          <Form.Item label="Next follow-up"><DateInput value={item.follow_up_on ?? undefined} onChange={(value) => void save({ follow_up_on: value }, value ? 'Next follow-up set' : 'Next follow-up cleared')} /></Form.Item>
          <Form.Item label="Deadline" extra={item.deadline ? undefined : 'No deadline rule on the contract'}><DateInput value={item.deadline ?? undefined} onChange={(value) => void save({ deadline: value }, 'Deadline changed')} /></Form.Item>
          <Form.Item label="Root cause"><PicklistInput picklist="denial_root_cause" value={item.root_cause ?? undefined} onChange={(value) => void save({ root_cause: value }, 'Root cause changed')} /></Form.Item>
        </Form>
        {(item.appeal_reference || item.recovered) && (
          <dl className="bl-kv">
            {item.appeal_reference && <><dt>Appeal reference</dt><dd className="bl-mono">{item.appeal_reference}</dd></>}
            {item.recovered ? <><dt>Recovered</dt><dd><Money value={item.recovered} /></dd></> : null}
          </dl>
        )}
      </Section>

      <Section title="Documents">
        <RecordFiles object="work_item" id={item.id} label={item.number} emptyText="No documents" />
      </Section>

      <Section title="Work log">
        {canEdit && (
          <Form
            form={logForm} layout="vertical" className="bl-fu-log-form" initialValues={{ action: 'note' }} requiredMark={false}
            onFinish={async (values) => {
              setBusy('log');
              try { await addLog(values.action, values.text); logForm.resetFields(); message.success('Added to log'); }
              catch (e) { message.error(errorText(e)); }
              finally { setBusy(null); }
            }}
          >
            <Form.Item name="action" label="Action"><Select options={ACTIONS.map((a) => ({ value: a.value, label: a.label }))} /></Form.Item>
            <Form.Item name="text" label="Comments" rules={[{ required: true, whitespace: true, message: 'Comments are required.' }]}><Input.TextArea rows={2} maxLength={1000} placeholder="Contact, response, reference number" /></Form.Item>
            <Button htmlType="submit" type="primary" loading={busy === 'log'}>Add to log</Button>
          </Form>
        )}
        {log.length === 0
          ? <Typography.Text type="secondary">No log entries</Typography.Text>
          : <Timeline className="bl-fu-log" items={log.map((entry, index) => ({ key: index, content: <div><Typography.Text strong>{entry.what}</Typography.Text>{entry.who && <Typography.Text type="secondary"> · {entry.who} · {entry.when}</Typography.Text>}<div className="ss-longtext">{entry.text}</div></div> }))} />}
      </Section>

      <ReasonModal request={reason} onClose={() => setReason(null)} />
      <WriteOffModal target={writeOff} onClose={() => setWriteOff(null)} />
      <LetterModal key={letterText ?? 'own'} body={letterText} item={item} detail={detail} open={letter} onClose={() => setLetter(false)} onSent={(kind) => { setLetter(false); setAppeal(kind); }} />
      <StepModal open={Boolean(appeal)} preset={appeal} item={item} work={work} onClose={() => setAppeal(null)} />
      <AckModal step={ack} onClose={() => setAck(null)} />
      <DecisionModal step={decision} item={item} onClose={() => setDecision(null)} />
      <CloseModal open={resolving} item={item} work={work} onClose={() => setResolving(false)} onWriteOff={() => setWriteOff(item.service_line_id ? { serviceLineId: item.service_line_id, label: `the balance on ${label(item, 'service_line_id', 'this charge')}`, balance: charge?.balance ?? item.amount } : { claimId: item.claim_id, label: `the balance on ${label(item, 'claim_id', 'this claim')}`, balance: claim?.balance ?? item.amount })} />
      <AmendmentModal open={amending} item={item} onClose={() => setAmending(false)} />
    </div>
  );
}
