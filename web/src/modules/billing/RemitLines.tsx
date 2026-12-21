// The lines of one remittance, grouped by claim: what the payer decided, in plain words, and posting them.
import { CheckOutlined, LinkOutlined, UndoOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, DatePicker, Form, Modal, Select, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { formatDate, agencyDay } from '../../lib/format';
import { LookupInput } from '../../platform/FieldInput';
import { billingPost, useAll, useBillingRefresh, useClaim } from './data';
import { DecisionTag, LineStateTag, MatchTag, isMatched, lineState, sum } from './remitShared';
import { AdjustmentLine, Money, NothingHere, ReasonModal, codeText, count, errorText, money, paths, usePhone, type ReasonRequest } from './shared';
import type { Charge, RemitLine, Remittance } from './types';

interface PostResult { posted: number; unmatched: number; denials: number; underpayments: number }

function PayerDid({ line }: { line: RemitLine }) {
  const adjustments = line.adjustments ?? [];
  // A line the payer refused is not a contract write-down, whatever group code it carries.
  const denied = Boolean(line.is_denial) || (Number(line.paid ?? 0) === 0 && Number(line.billed ?? 0) > 0);
  return (
    <div className="bl-rem-did">
      {!adjustments.length && !line.remarks?.length && <span className="bl-muted">No adjustments</span>}
      {adjustments.map((a, i) => (denied && a.group !== 'PR' && !['45', '253'].includes(a.reason) ? (
        <div className="bl-adjustment" key={`${a.group}-${a.reason}-${i}`}>
          <span>Not paid: <Money value={a.amount} strong /></span>
          <Tooltip title={a.groupMeaning ?? undefined}><Tag className="bl-code">{a.group}-{a.reason}</Tag></Tooltip>
          {a.meaning && <span className="bl-adjustment-meaning">{a.meaning}</span>}
        </div>
      ) : <AdjustmentLine key={`${a.group}-${a.reason}-${i}`} adjustment={a} />))}
      {(line.remarks ?? []).map((r) => (
        <div className="bl-adjustment" key={r.code}>
          <span>Remark</span><Tag className="bl-code">{r.code}</Tag>
          <span className="bl-adjustment-meaning">{r.meaning ?? 'This remark code is not in the national list on file.'}</span>
        </div>
      ))}
    </div>
  );
}

const serviceText = (line: RemitLine) => [line.service_code, line.modifiers].filter(Boolean).join(' ') || 'No code given';

/** Match a line the system could not place to a claim and one of its charges. */
function MatchModal({ line, payerId, onClose }: { line: RemitLine | null; payerId: string; onClose: () => void }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [claimId, setClaimId] = useState<string | null>(null);
  const [chargeId, setChargeId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = claimId ?? line?.claim_id ?? null;
  const claim = useClaim(line ? chosen : null);
  const close = () => { setClaimId(null); setChargeId(null); setError(null); onClose(); };
  const submit = async () => {
    if (!line || !chosen || !chargeId) { setError('Choose the claim and the charge this line pays.'); return; }
    setBusy(true); setError(null);
    try { await billingPost(`/remittance-lines/${line.id}/match`, { claimId: chosen, serviceLineId: chargeId }); message.success('Matched. The line is now waiting to be posted.'); refresh(); close(); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open={Boolean(line)} title="Match this line to a charge" okText="Match" okButtonProps={{ loading: busy, disabled: !chosen || !chargeId }} onOk={() => void submit()} onCancel={close} destroyOnHidden>
      {line && (
        <>
          <dl className="bl-kv ss-gap-bottom">
            <dt>Name on the remittance</dt><dd>{line.patient_name ?? 'Not given'}</dd>
            <dt>Claim number sent back</dt><dd className="bl-code">{line.claim_number_on_file ?? '—'}{line.payer_claim_number ? ` (payer’s number ${line.payer_claim_number})` : ''}</dd>
            <dt>Service</dt><dd>{formatDate(line.service_date)} · {serviceText(line)}</dd>
            <dt>Billed and paid</dt><dd>{money(line.billed)} billed, {money(line.paid)} paid</dd>
          </dl>
          {line.match_note && <Alert type="info" showIcon className="ss-gap-bottom" title={line.match_note} />}
          {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
          <Form layout="vertical">
            <Form.Item label="Claim" required>
              <LookupInput object="claim" value={chosen ?? undefined} initialLabel={line.claim_number_on_file ?? undefined} filters={[{ field: 'payer_id', op: 'eq', value: payerId }]} placeholder="Search by claim number or member" onChange={(v) => { setClaimId(v); setChargeId(null); }} />
            </Form.Item>
            <Form.Item label="Charge on that claim" required validateStatus={claim.error ? 'error' : undefined} help={claim.error ? errorText(claim.error) : undefined}>
              <Select
                value={chargeId} onChange={setChargeId} disabled={!chosen} loading={claim.isLoading} placeholder={chosen ? 'Choose the charge' : 'Choose the claim first'}
                options={(claim.data?.lines ?? []).map((c) => ({ value: c.id, label: `${c.number} · ${formatDate(c.service_date)} · ${codeText(c)} · billed ${money(c.charge)} · balance ${money(c.balance)}` }))}
              />
            </Form.Item>
          </Form>
          <Typography.Text type="secondary">Nothing is posted by matching. Post the line afterwards.</Typography.Text>
        </>
      )}
    </Modal>
  );
}

export function RemitLines({ remittance, lines, unmatched, canPost, only }: { remittance: Remittance; lines: RemitLine[]; unmatched: RemitLine[]; canPost: boolean; only: 'matched' | 'unmatched' }) {
  const { message, notification } = App.useApp();
  const phone = usePhone();
  const refresh = useBillingRefresh();
  const [selected, setSelected] = useState<string[]>([]);
  const [postingDate, setPostingDate] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reason, setReason] = useState<ReasonRequest | null>(null);
  const [matching, setMatching] = useState<RemitLine | null>(null);

  const waiting = useMemo(() => lines.filter((l) => lineState(l).key === 'waiting'), [lines]);
  const groups = useMemo(() => {
    const map = new Map<string, RemitLine[]>();
    for (const line of lines) { const key = line.claim_id ?? 'none'; map.set(key, [...(map.get(key) ?? []), line]); }
    return [...map.entries()];
  }, [lines]);
  // Our own charge numbers, for lines where the payer did not send the number back.
  const claimIds = useMemo(() => [...new Set(lines.map((l) => l.claim_id).filter((id): id is string => Boolean(id)))], [lines]);
  const charges = useAll<Charge>('service_line', { filters: [{ field: 'claim_id', op: 'in', value: claimIds }] }, claimIds.length > 0);
  const chargeNumber = (line: RemitLine) => line.line_control ?? charges.data?.find((c) => c.id === line.service_line_id)?.number ?? 'Charge';
  const selectedWaiting = selected.filter((id) => waiting.some((l) => l.id === id));

  const post = async (lineIds: string[] | null, key: string) => {
    setBusy(key);
    try {
      const result = await billingPost<PostResult>(`/remittances/${remittance.id}/post`, { ...(lineIds ? { lineIds } : {}), ...(postingDate ? { postingDate } : {}) });
      const follow = result.denials + result.underpayments;
      notification.success({
        title: result.posted ? `${count(result.posted, 'line')} posted` : 'Nothing was posted',
        description: (
          <span>
            {result.denials ? `${count(result.denials, 'denial')} and ` : ''}{result.underpayments ? `${count(result.underpayments, 'underpayment')} ` : ''}{follow ? <>went to <Link to={paths.followUp}>Denials and follow-up</Link>. </> : ''}
            {result.unmatched ? `${count(result.unmatched, 'line')} still waiting for a match.` : ''}
            {!follow && !result.unmatched ? 'The balances of the claims are up to date.' : ''}
          </span>
        ),
      });
      setSelected([]); refresh();
    } catch (e) { message.error(errorText(e, 'The lines could not be posted.')); }
    finally { setBusy(null); }
  };
  const undo = (line: RemitLine) => setReason({
    title: `Undo the posting of ${chargeNumber(line)}?`, okText: 'Undo the posting', danger: true,
    about: 'Opposite entries are written to the ledger and the charge’s balance goes back to what it was. The original entries stay in the history.',
    placeholder: 'For example: posted to the wrong charge',
    onSubmit: async (why) => { await billingPost(`/remittance-lines/${line.id}/reverse`, { reason: why }); message.success('The posting was undone.'); refresh(); },
  });

  if (only === 'unmatched') {
    if (!unmatched.length) return <NothingHere text="Every line on this remittance found its claim and charge." />;
    return (
      <div className="bl-stack-tight">
        <Typography.Paragraph type="secondary">These lines could not be placed with certainty, so nothing was posted for them. Match each one to its claim and charge, then post it.</Typography.Paragraph>
        {unmatched.map((line) => (
          <div className="bl-card-item" key={line.id}>
            <div className="bl-card-item-head">
              <Typography.Text strong>{line.patient_name ?? 'Name not given'} · {formatDate(line.service_date)} · {serviceText(line)}</Typography.Text>
              <span>Billed <Money value={line.billed} /> · Paid <Money value={line.paid} strong /></span>
            </div>
            <span className="bl-hint">Claim number sent back: <span className="bl-code">{line.claim_number_on_file ?? 'none'}</span>{line.payer_claim_number ? <> · payer’s number <span className="bl-code">{line.payer_claim_number}</span></> : null}</span>
            <MatchTag line={line} />
            <PayerDid line={line} />
            {canPost && <div><Button icon={<LinkOutlined />} onClick={() => setMatching(line)}>Match to a charge</Button></div>}
          </div>
        ))}
        <MatchModal line={matching} payerId={remittance.payer_id} onClose={() => setMatching(null)} />
      </div>
    );
  }

  if (!lines.length) return <NothingHere text={unmatched.length ? 'No line on this remittance has been matched yet. See “Waiting for a match”.' : 'This remittance has no claim lines.'} />;

  const columns: ColumnsType<RemitLine> = [
    { title: 'Charge', render: (_, l) => <span className="bl-nowrap"><Typography.Text strong>{chargeNumber(l)}</Typography.Text><br /><span className="bl-hint">{formatDate(l.service_date)} · <span className="bl-code">{serviceText(l)}</span></span></span> },
    { title: 'Billed', align: 'right', render: (_, l) => <Money value={l.billed} /> },
    { title: 'Allowed', align: 'right', render: (_, l) => <Money value={l.allowed} muted={l.allowed === null} /> },
    { title: 'Paid', align: 'right', render: (_, l) => <Money value={l.paid} strong /> },
    { title: 'What the payer did', width: 300, render: (_, l) => <PayerDid line={l} /> },
    { title: 'Match', width: 190, render: (_, l) => <MatchTag line={l} /> },
    { title: 'Decision and posting', render: (_, l) => <span className="bl-rem-state"><DecisionTag line={l} /><LineStateTag line={l} />{l.posted_at && !l.reversed && <span className="bl-hint">{formatDate(l.posted_at)}</span>}</span> },
    ...(canPost ? [{ title: '', render: (_: unknown, l: RemitLine) => (lineState(l).key === 'posted' ? <Tooltip title="Undo this posting with opposite ledger entries"><Button size="small" icon={<UndoOutlined />} onClick={() => undo(l)}>Undo</Button></Tooltip> : null) }] : []),
  ];

  return (
    <div className="bl-rem-lines">
      {canPost && waiting.length > 0 && (
        <div className="ss-bulk-bar bl-no-print" role="region" aria-label="Posting">
          <span className="bl-grow">{count(waiting.length, 'line')} waiting to be posted{phone ? '' : `. ${selectedWaiting.length ? `${selectedWaiting.length} ticked.` : 'Tick the lines you accept; lines left unticked stay waiting.'}`}</span>
          <span className="bl-hint">Posting date</span>
          <DatePicker
            className="bl-rem-postdate" aria-label="Posting date" placeholder="Today" format="MM/DD/YYYY" value={postingDate ? dayjs(postingDate) : null} maxDate={agencyDay()}
            onChange={(d) => setPostingDate(d ? d.format('YYYY-MM-DD') : null)}
          />
          {!phone && <Button icon={<CheckOutlined />} disabled={!selectedWaiting.length} loading={busy === 'selected'} onClick={() => void post(selectedWaiting, 'selected')}>Post ticked ({selectedWaiting.length})</Button>}
          <Button type="primary" loading={busy === 'all'} onClick={() => void post(null, 'all')}>Post all waiting</Button>
        </div>
      )}
      {phone && canPost && waiting.length > 0 && <Alert type="info" showIcon title="Posting on a phone" description="You can post one claim at a time or everything here. Ticking single lines needs a larger screen." />}
      {groups.map(([claimId, claimLines]) => {
        const first = claimLines[0]!;
        const claimWaiting = claimLines.filter((l) => lineState(l).key === 'waiting');
        return (
          <Card
            key={claimId} size="small" className="bl-rem-claim-card"
            title={(
              <span className="bl-rem-claim-title">
                {first.claim_id ? <Link to={paths.claim(first.claim_id)}>{first.claim_number_on_file ?? 'Open the claim'}</Link> : 'Claim'}
                <Typography.Text type="secondary">{first.patient_name ?? ''}</Typography.Text>
                {first.payer_claim_number && <span className="bl-hint">Payer’s number <span className="bl-code">{first.payer_claim_number}</span></span>}
                {first.claimStatusMeaning && <Tooltip title={`Claim status code ${first.claim_status_code} on the remittance`}><Tag variant="filled">{first.claimStatusMeaning}</Tag></Tooltip>}
              </span>
            )}
            extra={<span className="bl-nowrap">Billed <Money value={sum(claimLines.map((l) => l.billed))} /> · Paid <Money value={sum(claimLines.map((l) => l.paid))} strong /></span>}
          >
            {phone ? (
              <div className="bl-stack-tight">
                {claimLines.map((l) => (
                  <div className="bl-rem-phone-line" key={l.id}>
                    <div className="bl-card-item-head"><Typography.Text strong>{chargeNumber(l)} · {formatDate(l.service_date)}</Typography.Text><Money value={l.paid} strong /></div>
                    <span className="bl-hint"><span className="bl-code">{serviceText(l)}</span> · billed {money(l.billed)}</span>
                    <PayerDid line={l} />
                    <span className="bl-row"><DecisionTag line={l} /><LineStateTag line={l} /></span>
                    <MatchTag line={l} />
                    {canPost && lineState(l).key === 'posted' && <div><Button size="small" icon={<UndoOutlined />} onClick={() => undo(l)}>Undo the posting</Button></div>}
                  </div>
                ))}
                {canPost && claimWaiting.length > 0 && <Button loading={busy === claimId} onClick={() => void post(claimWaiting.map((l) => l.id), claimId)}>Post this claim ({count(claimWaiting.length, 'line')})</Button>}
              </div>
            ) : (
              <Table
                size="small" rowKey="id" dataSource={claimLines} columns={columns} pagination={false} scroll={{ x: 'max-content' }}
                rowSelection={canPost && claimWaiting.length ? {
                  selectedRowKeys: selected.filter((id) => claimLines.some((l) => l.id === id)),
                  onChange: (keys) => setSelected((all) => [...all.filter((id) => !claimLines.some((l) => l.id === id)), ...(keys as string[])]),
                  getCheckboxProps: (l) => ({ disabled: lineState(l).key !== 'waiting', 'aria-label': `Accept ${chargeNumber(l)}` }),
                } : undefined}
              />
            )}
          </Card>
        );
      })}
      <ReasonModal request={reason} onClose={() => setReason(null)} />
    </div>
  );
}

export const waitingCount = (lines: RemitLine[]) => lines.filter((l) => isMatched(l) && !l.posted && !l.reversed).length;
