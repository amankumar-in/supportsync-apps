// Rows a person must decide: is this someone already on file, or a new person? Records are never merged automatically.
import { Alert, App, Button, Empty, Input, Modal, Radio, Skeleton, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime, formatPhone } from '../../lib/format';
import { useExchangeRefresh, useReview } from './data';
import { errorText, plural } from './shared';
import type { ReviewQueue, ReviewRow } from './types';

const iso = (mdY: string) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(mdY); return m ? `${m[3]}-${m[1]}-${m[2]}` : ''; };
const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();

function Fact({ label, value, differs }: { label: string; value: string | null | undefined; differs?: boolean }) {
  return <><dt>{label}</dt><dd>{value ? <span className={differs ? 'exch-differs' : undefined}>{value}</span> : <span className="ss-empty">Not given</span>}</dd></>;
}

function ReviewCard({ row, queue, onDone }: { row: ReviewRow; queue: ReviewQueue; onDone: () => void }) {
  const { message } = App.useApp();
  const [choice, setChoice] = useState<string | null>(row.candidates.length === 1 ? row.candidates[0]!.id : null);
  const [busy, setBusy] = useState<string | null>(null);
  const [aside, setAside] = useState(false);
  const [reason, setReason] = useState('');
  const p = row.fromPlan;
  const decide = async (body: Record<string, unknown>, done: string) => {
    setBusy(String(body.decision));
    try {
      await api(`/api/exchange/rows/${row.id}/resolve`, { json: body });
      message.success(done);
      onDone();
    } catch (e) { message.error(errorText(e)); } finally { setBusy(null); }
  };
  return (
    <article className="exch-rowcard" aria-label={`Row ${row.row_index + 1} of ${row.file_number}`}>
      <div className="exch-rowcard-head">
        <span className="exch-rowcard-name">{row.member_label}</span>
        <Tag variant="outlined">{row.kind === 'MIF' ? 'Member file' : 'Authorization status file'}</Tag>
        <span className="exch-muted">{row.payer_name} · <Link to={`/exchange?tab=receive&file=${row.file_id}`}>{row.file_number}</Link>, row {row.row_index + 1} · received {formatDateTime(row.received_at)}</span>
      </div>
      <Typography.Paragraph type="secondary" className="ss-tight">{row.match_reason}</Typography.Paragraph>
      <div className="exch-match">
        <div className="exch-match-side">
          <Typography.Title level={5}>From the plan’s file</Typography.Title>
          <dl className="exch-facts">
            <Fact label="Name" value={`${p.lastName}, ${p.firstName}`} /><Fact label="Born" value={p.dateOfBirth} /><Fact label="Medi-Cal ID" value={p.cin} />
            <Fact label="Phone" value={/^0+$/.test(p.phone ?? '') ? '' : formatPhone(p.phone)} /><Fact label="Address" value={[p.street, p.city, p.zip].filter(Boolean).join(', ')} />
          </dl>
        </div>
        <div className="exch-match-side">
          <Typography.Title level={5}>Already on file</Typography.Title>
          <Radio.Group className="exch-candidates" value={choice} onChange={(e) => setChoice(e.target.value as string)}>
            {row.candidates.map((c) => {
              const m = queue.members[c.id];
              return (
                <div className="exch-candidate" key={c.id}>
                  <Radio value={c.id}><strong>{c.name}</strong> <Link to={`/o/member/${c.id}`} target="_blank" rel="noreferrer">Open</Link></Radio>
                  <div className="exch-row-tight">{c.reasons.map((r) => <Tag key={r} variant="filled" color={/different/i.test(r) ? 'orange' : 'blue'}>{r}</Tag>)}</div>
                  {m && (
                    <dl className="exch-facts">
                      <Fact label="Born" value={formatDate(m.date_of_birth)} differs={Boolean(m.date_of_birth) && m.date_of_birth !== iso(p.dateOfBirth ?? '')} />
                      <Fact label="Medi-Cal ID" value={m.cin ?? m.plan_member_id} differs={Boolean(m.cin) && !same(m.cin, p.cin)} />
                      <Fact label="Phone" value={formatPhone(m.phone)} /><Fact label="Address" value={[m.street, m.city, m.zip].filter(Boolean).join(', ')} />
                    </dl>
                  )}
                </div>
              );
            })}
          </Radio.Group>
        </div>
      </div>
      {queue.canDecide ? (
        <div className="exch-actions">
          <Button type="primary" disabled={!choice} loading={busy === 'use_existing'} onClick={() => void decide({ decision: 'use_existing', memberId: choice }, 'Matched to the existing member.')}>Same person: use the chosen member</Button>
          <Button loading={busy === 'create_new'} onClick={() => void decide({ decision: 'create_new' }, 'Marked as a new person.')}>Different person: add as new</Button>
          <Button type="text" onClick={() => setAside(true)}>Set aside</Button>
        </div>
      ) : <Typography.Paragraph type="secondary" className="ss-gap-top">You can see this queue but not decide. Ask someone who works on plan data files.</Typography.Paragraph>}
      <Modal title="Set this row aside" open={aside} onCancel={() => setAside(false)} okText="Set aside" confirmLoading={busy === 'skip'} onOk={() => void decide({ decision: 'skip', reason }, 'Set aside. The row stays with the file.').then(() => setAside(false))} destroyOnHidden>
        <Typography.Paragraph>The row is kept with the file but nothing is created from it. Say why, so the next person knows.</Typography.Paragraph>
        <Input.TextArea aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={250} rows={3} />
      </Modal>
    </article>
  );
}

export function ReviewTab() {
  const review = useReview();
  const refresh = useExchangeRefresh();
  if (review.isLoading) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (review.error || !review.data) return <Alert type="error" showIcon title="Could not load the match queue" description={errorText(review.error)} action={<Button onClick={() => void review.refetch()}>Try again</Button>} />;
  const queue = review.data;
  return (
    <div className="exch-stack">
      <Alert type="info" showIcon title="Why these rows wait" description="A row comes here when the plan’s Medi-Cal ID is not on any member but a similar person is, or when the ID matches and the date of birth does not. Two records are never joined without a person deciding. Once the file has been applied, your decision takes effect straight away." />
      {!queue.rows.length && <Empty description="Nothing is waiting. Every row has been matched or decided." />}
      {queue.rows.length > 0 && <Typography.Text type="secondary">{plural(queue.rows.length, 'row')} waiting, oldest first.</Typography.Text>}
      {queue.rows.map((row) => <ReviewCard key={row.id} row={row} queue={queue} onDone={() => refresh(true)} />)}
    </div>
  );
}
