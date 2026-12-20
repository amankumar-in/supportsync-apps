// One follow-up item: what the payer said, what to do next, and everything a person can do about it.
import { CheckCircleOutlined, FileTextOutlined, RollbackOutlined, StopOutlined, ToolOutlined, UndoOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, DatePicker, Drawer, Form, Input, InputNumber, Modal, Select, Skeleton, Tag, Timeline, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { DateInput, PicklistInput, UserInput } from '../../platform/FieldInput';
import { billingPost, useBillingRefresh, useClaim, useReference } from './data';
import { ACTIONS, isOpen, logAction, OUTCOMES, parseLog, parseReasonCodes, patchItem, type CodeRef, type LetterKind } from './followUpData';
import { LetterModal } from './FollowUpLetter';
import { AdjustmentLine, AgeTag, codeText, DeadlineTag, errorText, label, LoadError, Money, money, paths, PickTag, ReasonModal, type ReasonRequest } from './shared';
import type { Claim, ClaimDetail, WorkItem } from './types';
import { WriteOffModal, type WriteOffTarget } from './WriteOff';

const TYPE_ABOUT: Record<string, string> = {
  rejection: 'The claim was turned back before the payer processed it. Nothing was decided about payment. Fix what is named and send the same claim again.',
  denial: 'The payer processed the claim and decided not to pay this amount. It stays owed until it is corrected, appealed, billed to another payer or written off with approval.',
  underpayment: 'The payer paid less than the rate on your contract. Dispute the difference, or correct the rate if the contract changed.',
  overpayment: 'The payer paid more than the rate on your contract. Money that is not yours must go back by the return-by date.',
  no_response: 'The payer has not answered this claim in the expected time. Check its status with the payer and write down what you learn.',
  appeal: 'An appeal is waiting for the payer’s decision.', dispute: 'A payment dispute is waiting for the payer’s decision.',
};

function CodeMeaning({ code }: { code: CodeRef }) {
  const lookup = useReference(code.list, code.code);
  const found = lookup.data?.codes.find((c) => c.code.toUpperCase() === code.code.toUpperCase());
  return (
    <div className="bl-fu-code">
      <Tag className="bl-code">{code.shown}</Tag>
      <span>
        <Typography.Text type="secondary">{code.kind}: </Typography.Text>
        {lookup.isLoading ? 'Looking up…' : found?.description ?? 'This code is not in the loaded national list.'}
      </span>
    </div>
  );
}

/** What a correction looks like for this claim. A claim the payer has on file is never sent again as a new claim. */
function correctionFor(claim: Claim | undefined, related: ClaimDetail['related']): { kind: 'open' | 'return' | 'replace' | 'none'; label: string; about: string; to?: string } {
  if (!claim) return { kind: 'none', label: '', about: '' };
  if (claim.status === 'draft') return { kind: 'open', label: 'Open the draft claim', about: 'The claim is back in draft. Fix it, approve it and put it in a new batch.', to: paths.claim(claim.id) };
  if (claim.status === 'approved') return { kind: 'open', label: 'Open the claim', about: 'The claim is approved and waiting to be sent.', to: paths.claim(claim.id) };
  if (claim.status === 'rejected') return { kind: 'return', label: 'Return the claim to draft and fix it', about: 'A rejected claim never reached the payer’s system, so the same claim is corrected and sent again. Its first submission stays on the history.' };
  if (claim.status === 'superseded') {
    const next = related.find((c) => c.relation === 'replacement' && c.status !== 'voided');
    return next ? { kind: 'open', label: `Open the corrected claim ${next.number}`, about: 'This claim was already replaced by a corrected claim.', to: paths.claim(next.id) } : { kind: 'none', label: '', about: 'This claim was already replaced.' };
  }
  if (claim.status === 'voided') return { kind: 'none', label: '', about: 'This claim was voided, so it cannot be corrected.' };
  return {
    kind: 'replace', label: 'Start a corrected claim',
    about: claim.payer_claim_number
      ? `The payer has this claim on file as ${claim.payer_claim_number}. The correction goes out as a replacement that names that number. It is never sent as a new claim.`
      : 'The correction goes out as a replacement of this claim. The original stays on file as sent.',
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
  const [letter, setLetter] = useState(false);
  const [appeal, setAppeal] = useState<LetterKind | null>(null);
  const [decision, setDecision] = useState(false);
  const [resolving, setResolving] = useState(false);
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
        title: `Return ${claim.number} to draft`, about: correction.about, okText: 'Return to draft and open', label: 'What needs fixing? (kept in the history)',
        onSubmit: async (why) => {
          await billingPost(`/claims/${claim.id}/return-to-draft`, { reason: why });
          await addLog('corrected_claim', `Returned ${claim.number} to draft to fix it: ${why}`);
          navigate(paths.claim(claim.id));
        },
      });
    } else if (correction.kind === 'replace') {
      setReason({
        title: `Start a corrected claim for ${claim.number}`, about: correction.about, okText: 'Create the corrected claim', label: 'What is being corrected? (kept in the history)',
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
    ...(claim?.payer_claim_number ? [['Payer’s claim number', <span key="p" className="bl-mono">{claim.payer_claim_number}</span>] as [string, ReactNode]] : []),
    ['Member', item.member_id ? <Link to={paths.record('member', item.member_id)}>{label(item, 'member_id')}</Link> : '—'],
    ['Payer', item.payer_id ? <Link to={paths.record('payer', item.payer_id)}>{label(item, 'payer_id')}</Link> : '—'],
    ...(item.service_line_id ? [['Charge', <Link key="c" to={`${paths.charges}?charge=${item.service_line_id}`}>{label(item, 'service_line_id', 'Open charge')}{charge ? `, ${formatDate(charge.service_date)}, ${codeText(charge)}` : ''}</Link>] as [string, ReactNode]] : []),
    ...(remitLine ? [['Remittance', <Link key="r" to={paths.remittance(remitLine.remittance_id)}>Open the remittance</Link>] as [string, ReactNode]] : []),
    ['Received', item.received_on ? <span className="bl-row">{formatDate(item.received_on)} <AgeTag since={item.received_on} /></span> : '—'],
  ];

  return (
    <div className="bl-stack">
      <div className="bl-fu-summary">
        <div><span className="bl-hint">Amount at stake</span><div className="bl-fu-amount"><Money value={item.amount} strong /></div></div>
        <div><span className="bl-hint">Act by</span><div><DeadlineTag date={item.deadline} warnDays={14} /></div></div>
        <div><span className="bl-hint">Assigned to</span><div>{item.assignee_id ? label(item, 'assignee_id') : <Tag variant="filled">Nobody yet</Tag>}</div></div>
        <div><span className="bl-hint">Check again on</span><div>{item.follow_up_on ? formatDate(item.follow_up_on) : '—'}</div></div>
      </div>
      {!item.deadline && open && <Alert type="warning" showIcon title="No deadline is entered" description="The contract for this payer has no correction or dispute window recorded, so SupportSync cannot work out a date. Enter the window on the payer contract in Billing setup, or set a date below." />}
      <Typography.Paragraph type="secondary" className="bl-fu-about">{TYPE_ABOUT[item.type] ?? ''}</Typography.Paragraph>

      <Section title="What the payer said">
        <div className="bl-stack-tight">
          <Typography.Paragraph className="bl-fu-reason">{item.payer_reason_text || 'The payer gave no wording.'}</Typography.Paragraph>
          {codes.length > 0 && <div className="bl-stack-tight">{codes.map((code) => <CodeMeaning key={`${code.list}-${code.code}`} code={code} />)}</div>}
          {!codes.length && item.payer_reason_codes && <span className="bl-mono">{item.payer_reason_codes}</span>}
          {remitLine && (
            <dl className="bl-kv">
              <dt>Billed</dt><dd><Money value={remitLine.billed} /></dd>
              <dt>Allowed</dt><dd><Money value={remitLine.allowed} /></dd>
              <dt>Paid</dt><dd><Money value={remitLine.paid} /></dd>
              {remitLine.expected != null && <><dt>Contract rate gives</dt><dd><Money value={remitLine.expected} /></dd></>}
              {(remitLine.adjustments ?? []).length > 0 && <><dt>Adjustments</dt><dd>{(remitLine.adjustments ?? []).map((a, i) => <AdjustmentLine key={i} adjustment={a} />)}</dd></>}
            </dl>
          )}
        </div>
      </Section>

      <Section title="Suggested next step">
        <div className="bl-stack-tight">
          <div className="bl-row"><Typography.Text type="secondary">Likely root cause:</Typography.Text> <PickTag list="denial_root_cause" value={item.root_cause} fallback="Not set" /></div>
          <Typography.Paragraph className="bl-fu-reason">{item.suggestion || 'No suggestion is on file for this reason code.'}</Typography.Paragraph>
          <span className="bl-hint">This comes from the playbook of fixed rules for each reason code. It is not written by AI, and it never changes a claim by itself.</span>
        </div>
      </Section>

      <Section title="Claim and service">
        <dl className="bl-kv">{facts.map(([name, value]) => <div key={name} className="bl-fu-merge-row"><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
        {claimQuery.isLoading && <Skeleton active paragraph={{ rows: 1 }} title={false} />}
        {claimQuery.error ? <LoadError error={claimQuery.error} onRetry={() => void claimQuery.refetch()} title="Could not load the claim" /> : null}
      </Section>

      {open && (
        <Section title="What do you want to do?">
          <div className="bl-stack-tight">
            {correction.about && ['rejection', 'denial', 'underpayment', 'no_response'].includes(item.type) && <Typography.Text type="secondary">{correction.about}</Typography.Text>}
            <div className="bl-row">
              {correction.kind === 'open' && correction.to && <Link to={correction.to}><Button type="primary" icon={<ToolOutlined />}>{correction.label}</Button></Link>}
              {(correction.kind === 'return' || correction.kind === 'replace') && item.type !== 'overpayment' && (
                can('billing.submit')
                  ? <Button type="primary" icon={<ToolOutlined />} onClick={startCorrection}>{correction.label}</Button>
                  : <Button disabled icon={<ToolOutlined />} title="Your role cannot correct and resend claims.">{correction.label}</Button>
              )}
              {item.type !== 'rejection' && <Button icon={<FileTextOutlined />} onClick={() => setLetter(true)}>{item.type === 'underpayment' ? 'Write a dispute letter' : 'Write an appeal or dispute letter'}</Button>}
              {canEdit && item.type !== 'rejection' && item.status !== 'appealed' && <Button onClick={() => setAppeal(item.type === 'underpayment' ? 'dispute' : 'appeal')}>Record an appeal or dispute</Button>}
              {canEdit && item.status === 'appealed' && <Button onClick={() => setDecision(true)}>Record the payer’s decision</Button>}
              {can('billing.post') && ['denial', 'underpayment', 'rejection', 'no_response'].includes(item.type) && (
                <Button icon={<StopOutlined />} onClick={() => setWriteOff(item.service_line_id ? { serviceLineId: item.service_line_id, label: `the balance on ${label(item, 'service_line_id', 'this charge')}`, balance: charge?.balance ?? item.amount } : { claimId: item.claim_id, label: `the balance on ${label(item, 'claim_id', 'this claim')}`, balance: claim?.balance ?? item.amount })}>Ask to write off</Button>
              )}
              {canEdit && <Button icon={<CheckCircleOutlined />} onClick={() => setResolving(true)}>Resolve</Button>}
            </div>
          </div>
        </Section>
      )}
      {!open && (
        <Alert
          type="success" showIcon title={`Resolved${item.resolved_at ? ` on ${formatDate(item.resolved_at)}` : ''}${item.outcome ? `: ${item.outcome}` : ''}`}
          description={item.recovered ? `Recovered ${money(item.recovered)}.` : undefined}
          action={canEdit ? <Button size="small" icon={<UndoOutlined />} loading={busy === 'status'} onClick={() => setReason({ title: `Reopen ${item.number}`, okText: 'Reopen', onSubmit: async (why) => { await addLog('note', `Reopened: ${why}`, { status: 'working' }); } })}>Reopen</Button> : undefined}
        />
      )}

      <Section title="Owner and dates">
        <Form layout="vertical" className="bl-fu-fields" disabled={!canEdit}>
          <Form.Item label="Assigned to"><UserInput value={item.assignee_id ?? undefined} onChange={(value) => void save({ assignee_id: value ?? null }, value ? 'Assigned' : 'Assignment removed')} /></Form.Item>
          <Form.Item label="Status">
            <Select
              value={item.status} disabled={!canEdit || !open} onChange={(value) => void save({ status: value }, 'Status changed')}
              options={(picklist('work_item_status')?.options ?? []).filter((o) => !['resolved', 'written_off'].includes(o.value) || o.value === item.status).map((o) => ({ value: o.value, label: o.label }))}
            />
          </Form.Item>
          <Form.Item label="Priority"><PicklistInput picklist="priority" value={item.priority ?? undefined} onChange={(value) => void save({ priority: value ?? 'normal' }, 'Priority changed')} /></Form.Item>
          <Form.Item label="Check again on"><DateInput value={item.follow_up_on ?? undefined} onChange={(value) => void save({ follow_up_on: value }, value ? 'Follow-up date set' : 'Follow-up date removed')} /></Form.Item>
          <Form.Item label="Act by (deadline)" extra={item.deadline ? undefined : 'Not worked out from the contract. Enter the payer’s date by hand if you know it.'}><DateInput value={item.deadline ?? undefined} onChange={(value) => void save({ deadline: value }, 'Deadline changed')} /></Form.Item>
          <Form.Item label="Root cause"><PicklistInput picklist="denial_root_cause" value={item.root_cause ?? undefined} onChange={(value) => void save({ root_cause: value }, 'Root cause changed')} /></Form.Item>
        </Form>
        {(item.appeal_reference || item.recovered) && (
          <dl className="bl-kv">
            {item.appeal_reference && <><dt>Appeal or dispute reference</dt><dd className="bl-mono">{item.appeal_reference}</dd></>}
            {item.recovered ? <><dt>Recovered so far</dt><dd><Money value={item.recovered} /></dd></> : null}
          </dl>
        )}
      </Section>

      <Section title="Work log">
        {canEdit && (
          <Form
            form={logForm} layout="vertical" className="bl-fu-log-form" initialValues={{ action: 'note' }} requiredMark={false}
            onFinish={async (values) => {
              setBusy('log');
              try { await addLog(values.action, values.text); logForm.resetFields(); message.success('Added to the log'); }
              catch (e) { message.error(errorText(e)); }
              finally { setBusy(null); }
            }}
          >
            <Form.Item name="action" label="What did you do?"><Select options={ACTIONS.map((a) => ({ value: a.value, label: a.label }))} /></Form.Item>
            <Form.Item name="text" label="Details" rules={[{ required: true, whitespace: true, message: 'Write what happened.' }]}><Input.TextArea rows={2} maxLength={1000} placeholder="Who you spoke to, what they said, any reference number" /></Form.Item>
            <Button htmlType="submit" type="primary" loading={busy === 'log'}>Add to the log</Button>
          </Form>
        )}
        {log.length === 0
          ? <Typography.Text type="secondary">Nothing has been logged yet.</Typography.Text>
          : <Timeline className="bl-fu-log" items={log.map((entry, index) => ({ key: index, content: <div><Typography.Text strong>{entry.what}</Typography.Text>{entry.who && <Typography.Text type="secondary"> · {entry.who} · {entry.when}</Typography.Text>}<div className="ss-longtext">{entry.text}</div></div> }))} />}
      </Section>

      <ReasonModal request={reason} onClose={() => setReason(null)} />
      <WriteOffModal target={writeOff} onClose={() => setWriteOff(null)} />
      <LetterModal item={item} detail={detail} open={letter} onClose={() => setLetter(false)} onSent={(kind) => { setLetter(false); setAppeal(kind); }} />
      <AppealModal kind={appeal} item={item} onClose={() => setAppeal(null)} onSave={addLog} />
      <DecisionModal open={decision} item={item} onClose={() => setDecision(false)} onSave={addLog} />
      <ResolveModal open={resolving} item={item} onClose={() => setResolving(false)} onSave={addLog} />
    </div>
  );
}

type SaveLog = (action: string, text: string, extra?: Record<string, unknown>) => Promise<void>;
const LEVELS = ['First level', 'Second level', 'Independent or state review'];

function useSubmit(onClose: () => void) {
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<void>, done: string) => {
    setBusy(true);
    try { await work(); message.success(done); onClose(); }
    catch (e) { message.error(errorText(e)); }
    finally { setBusy(false); }
  };
  return { busy, run };
}

function AppealModal({ kind, item, onClose, onSave }: { kind: LetterKind | null; item: WorkItem; onClose: () => void; onSave: SaveLog }) {
  const [form] = Form.useForm<{ kind: string; level: string; sent: dayjs.Dayjs; reference?: string; how?: string; due?: dayjs.Dayjs | null }>();
  const { busy, run } = useSubmit(onClose);
  return (
    <Modal
      open={Boolean(kind)} title="Record an appeal or dispute" okText="Save" okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden
      onOk={async () => {
        const v = await form.validateFields().catch(() => null);
        if (!v) return;
        const what = v.kind === 'dispute' ? 'Payment dispute' : v.kind === 'reconsideration' ? 'Request to reprocess' : 'Appeal';
        const text = `${what} sent, ${v.level.toLowerCase()}, on ${v.sent.format('MMM D, YYYY')}${v.how ? ` by ${v.how}` : ''}${v.reference ? `. Reference ${v.reference}` : ''}${v.due ? `. Decision expected by ${v.due.format('MMM D, YYYY')}` : ''}.`;
        await run(() => onSave('sent_letter', text, { status: 'appealed', ...(v.reference ? { appeal_reference: v.reference } : {}), ...(v.due ? { follow_up_on: v.due.format('YYYY-MM-DD') } : {}) }), 'Recorded. The item is now waiting for the payer’s decision.');
      }}
    >
      <Typography.Paragraph type="secondary">Record this after a person has signed and sent the letter or the payer’s form. SupportSync does not send it.</Typography.Paragraph>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ kind: kind ?? 'appeal', level: LEVELS[0], sent: dayjs(), reference: item.appeal_reference ?? undefined }}>
        <Form.Item name="kind" label="What was sent" rules={[{ required: true }]}><Select options={[{ value: 'appeal', label: 'Appeal' }, { value: 'dispute', label: 'Payment dispute' }, { value: 'reconsideration', label: 'Request to reprocess' }]} /></Form.Item>
        <Form.Item name="level" label="Level" rules={[{ required: true }]}><Select options={LEVELS.map((l) => ({ value: l, label: l }))} /></Form.Item>
        <Form.Item name="sent" label="Date sent" rules={[{ required: true, message: 'Enter the date it was sent.' }]}><DatePicker className="ss-full" format="MM/DD/YYYY" disabledDate={(d) => d.isAfter(dayjs(), 'day')} /></Form.Item>
        <Form.Item name="how" label="How it was sent"><Input maxLength={80} placeholder="Payer portal, certified mail, fax" /></Form.Item>
        <Form.Item name="reference" label="Payer’s reference number"><Input maxLength={80} /></Form.Item>
        <Form.Item name="due" label="Decision expected by" extra="From the payer’s own rules. This becomes the “check again on” date."><DatePicker className="ss-full" format="MM/DD/YYYY" /></Form.Item>
      </Form>
    </Modal>
  );
}

function DecisionModal({ open, item, onClose, onSave }: { open: boolean; item: WorkItem; onClose: () => void; onSave: SaveLog }) {
  const [form] = Form.useForm<{ decision: string; date: dayjs.Dayjs; amount?: number | null; note?: string }>();
  const { busy, run } = useSubmit(onClose);
  return (
    <Modal
      open={open} title="Record the payer’s decision" okText="Save" okButtonProps={{ loading: busy }} onCancel={onClose} destroyOnHidden
      onOk={async () => {
        const v = await form.validateFields().catch(() => null);
        if (!v) return;
        const text = `Payer’s decision on ${v.date.format('MMM D, YYYY')}: ${v.decision}${v.amount ? `. Amount overturned ${money(v.amount)}` : ''}${v.note ? `. ${v.note}` : ''}`;
        await run(() => onSave('payer_answer', text, { status: 'working', ...(v.amount ? { recovered: Number(item.recovered ?? 0) + v.amount } : {}) }), 'Decision recorded');
      }}
    >
      <Typography.Paragraph type="secondary">The item stays open until the money is posted or the balance is written off with approval. Resolve it then.</Typography.Paragraph>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ date: dayjs() }}>
        <Form.Item name="decision" label="Decision" rules={[{ required: true, message: 'Choose the decision.' }]}><Select options={['Overturned in full', 'Overturned in part', 'Upheld (the payer did not change its decision)', 'Sent back for more information'].map((d) => ({ value: d, label: d }))} /></Form.Item>
        <Form.Item name="date" label="Date of the decision" rules={[{ required: true }]}><DatePicker className="ss-full" format="MM/DD/YYYY" /></Form.Item>
        <Form.Item name="amount" label="Amount overturned" extra="What the payer agreed to pay after the appeal or dispute."><InputNumber className="ss-full" min={0} precision={2} prefix="$" /></Form.Item>
        <Form.Item name="note" label="Note"><Input.TextArea rows={2} maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  );
}

function ResolveModal({ open, item, onClose, onSave }: { open: boolean; item: WorkItem; onClose: () => void; onSave: SaveLog }) {
  const [form] = Form.useForm<{ outcome: string; root_cause: string; recovered?: number | null; note: string }>();
  const { busy, run } = useSubmit(onClose);
  return (
    <Modal
      open={open} title={`Resolve ${item.number}`} okText="Resolve" okButtonProps={{ loading: busy, icon: <RollbackOutlined /> }} onCancel={onClose} destroyOnHidden
      onOk={async () => {
        const v = await form.validateFields().catch(() => null);
        if (!v) return;
        const writtenOff = v.outcome.startsWith('Denial upheld');
        await run(() => onSave('note', `Resolved: ${v.outcome}. ${v.note}`, { status: writtenOff ? 'written_off' : 'resolved', outcome: v.outcome, root_cause: v.root_cause, ...(v.recovered !== undefined && v.recovered !== null ? { recovered: v.recovered } : {}) }), 'Resolved');
      }}
    >
      <Typography.Paragraph type="secondary">An item closes only with an outcome and a root cause, so reports can show why money was at risk and what came back.</Typography.Paragraph>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ root_cause: item.root_cause ?? undefined, recovered: item.recovered ?? undefined }}>
        <Form.Item name="outcome" label="Outcome" rules={[{ required: true, message: 'Choose the outcome.' }]}><Select options={OUTCOMES.map((o) => ({ value: o, label: o }))} /></Form.Item>
        <Form.Item name="root_cause" label="Root cause" rules={[{ required: true, message: 'Choose the root cause.' }]}><PicklistInput picklist="denial_root_cause" /></Form.Item>
        <Form.Item name="recovered" label="Amount recovered"><InputNumber className="ss-full" min={0} precision={2} prefix="$" /></Form.Item>
        <Form.Item name="note" label="Closing note" rules={[{ required: true, whitespace: true, min: 3, message: 'Say how it ended, in a few words.' }]}><Input.TextArea rows={3} maxLength={500} showCount /></Form.Item>
      </Form>
    </Modal>
  );
}
