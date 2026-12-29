// Rejected claims by payer and reason. A row is one fault on one or many claims; its panel says where the fault is put right and corrects the claims in one step.
import { App, Button, Drawer, Form, Input } from 'antd';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { PicklistInput } from '../../platform/FieldInput';
import { Nothing, Notice, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { ApproveModal, placeName, placeOf } from './claimShared';
import { listAll, useBillingRefresh } from './data';
import { count, DeadlineTag, FormError, LoadError, Money, paths, placeError, ReasonField, required } from './shared';
import type { Claim } from './types';
import { askedPayer } from './payerFilter';

interface Fix { object: string; id: string; field: string; line?: number }
interface Rejected { id: string; number: string; member_id: string; member: string; amount: number; first_sent_at: string | null; sent_at: string | null; sent_by: string | null; batch_id: string | null; filing_deadline: string | null; item: { id: string; number: string; assignee: string | null } | null; fixes: Fix[] }
export interface RejectionGroup { key: string; payer_id: string; payer: string; reasons: Array<{ text: string; detail: string }>; record: Fix | null; field: { key: string; label: string } | null; claims: Rejected[]; amount: number; deadline: string | null }
interface Result { id: string; number: string; ok: boolean; errors: number; warnings: number; message: string }

export const useRejections = (payer: string | null, q: string, enabled = true) => useQuery({ queryKey: ['billing', 'rejections', payer, q], enabled, placeholderData: keepPreviousData, queryFn: () => act<{ groups: RejectionGroup[]; claims: number; amount: number }>('list_rejections', { ...askedPayer(payer), ...(q ? { q } : {}) }) });

const reasonText = (g: RejectionGroup) => g.reasons.map((r) => r.text).join(' ');
/** Where the fault is, in a few words. */
const where = (g: RejectionGroup) => {
  if (g.field) return `${g.field.label}, on the charge`; if (g.record) return placeName(g.record.object);
  const places = [...new Set(g.claims.flatMap((c) => c.fixes.map((f) => placeName(f.object))))]; return places.length ? places.join(', ') : 'Not named by the payer';
};

export function RejectionList({ query, filtered }: { query: ReturnType<typeof useRejections>; filtered: boolean }) {
  const [open, setOpen] = useState<RejectionGroup | null>(null);
  if (query.error) return <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load rejections" />;
  return (
    <>
      <DataTable<RejectionGroup> rowKey="key" loading={query.isLoading} dataSource={query.data?.groups ?? []} scroll={{ x: 'max-content' }} opens={{ run: setOpen }} cards={['Payer', 'Claims', 'Amount', 'Where to correct']} locale={{ emptyText: <Nothing sign={filtered ? 'search' : 'check'} title={filtered ? 'No rejected claims found' : 'No rejected claims'} /> }} pagination={{ pageSize: 50, hideOnSinglePage: true }} columns={[
        { title: 'Reason', key: 'r', render: (_, g) => <b className="bl-needs">{reasonText(g)}</b> }, { title: 'Payer', dataIndex: 'payer' }, { title: 'Where to correct', key: 'w', render: (_, g) => where(g) }, { title: 'First filing deadline', key: 'd', render: (_, g) => <DeadlineTag date={g.deadline} /> },
        { title: 'Claims', key: 'n', align: 'right', render: (_, g) => g.claims.length }, { title: 'Amount', key: 'a', align: 'right', render: (_, g) => <Money value={g.amount} strong /> },
      ]} />
      {open && <GroupPanel group={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function GroupPanel({ group: g, onClose }: { group: RejectionGroup; onClose: () => void }) {
  const { can } = useMeta(); const { message, modal } = App.useApp(); const refresh = useBillingRefresh(); const [form] = Form.useForm<{ value?: string; reason: string }>(); const canCorrect = can('billing.correct') && (!g.field || can('service_line.edit'));
  const [chosen, setChosen] = useState<string[]>(g.claims.map((c) => c.id)); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null); const [results, setResults] = useState<Result[] | null>(null); const [approving, setApproving] = useState<Claim[] | null>(null);
  const close = () => { if (!results && form.isFieldsTouched()) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const run = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setError(null);
    try { setResults((await act<{ results: Result[] }>('correct_rejected_claims', { claim_ids: chosen, reason: v.reason.trim(), ...(g.field ? { field: g.field.key, value: v.value?.trim() } : {}) })).results); refresh(); } catch (e) { setError(placeError(form, e)); } finally { setBusy(false); }
  };
  const passed = (results ?? []).filter((r) => r.ok); const approve = async () => { setBusy(true); try { setApproving(await listAll<Claim>('claim', { filters: [{ field: 'id', op: 'in', value: passed.map((r) => r.id) }] })); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not load the claims.'); } finally { setBusy(false); } };
  const small = 'ant-btn ant-btn-default ant-btn-sm'; const each = !g.field && !g.record && g.claims.some((c) => c.fixes.length);
  return (
    <Drawer open size={960} rootClassName="bl-phone-drawer" onClose={close} title={results ? `${count(results.filter((r) => r.ok).length, 'claim')} corrected` : `${count(g.claims.length, 'rejected claim')}`}
      footer={<div className="bl-dialog-foot"><span />{results ? <><Button onClick={onClose}>Close</Button>{passed.length > 0 && can('billing.submit') && <Button type="primary" loading={busy} onClick={() => void approve()}>Approve {count(passed.length, 'claim')}</Button>}</> : <><Button onClick={close}>Cancel</Button>{canCorrect && <Button type="primary" loading={busy} disabled={!chosen.length} onClick={() => void run()}>{g.field ? 'Correct' : 'Return'} {count(chosen.length, 'claim')}{g.field ? '' : ' to draft'}</Button>}</>}</div>}>
      {results ? (
        <DataTable<Result> scroll={{ x: 'max-content' }} rowKey="id" size="small" pagination={false} dataSource={results} opens={{ to: (r) => paths.claim(r.id) }} cards={['Result', 'Remaining']} columns={[
          { title: 'Claim', key: 'n', render: (_, r) => <b className="ss-keep">{r.number}</b> }, { title: 'Result', key: 'r', render: (_, r) => (r.ok ? 'Ready to approve' : <Status tone="bad">Needs work</Status>) }, { title: 'Remaining', key: 'm', render: (_, r) => (r.ok ? (r.warnings ? count(r.warnings, 'warning') : 'Nothing') : r.message) },
        ]} />
      ) : (
        <div className="bl-stack l-grid l-g16">
          <Notice of={g.reasons.map((r, i) => ({ tone: 'bad' as const, title: r.text, why: i === 0 ? `${g.payer}. ${g.record ? 'Correct the record first, then return the claims to draft.' : g.field ? 'The value you enter goes on the charges the payer named.' : each ? 'The value differs by member. Correct each record first, then return the claims to draft.' : 'The payer named no field. Return the claims to draft to correct them.'}` : undefined, details: r.detail || undefined, action: i === 0 && g.record ? <Link className={small} to={placeOf(g.record.object, g.record.id, g.record.field)}>{placeName(g.record.object)}</Link> : undefined }))} />
          {canCorrect && <Form form={form} layout="vertical" className="bl-two-fields">
            {g.field && <Form.Item name="value" label={g.field.label} rules={[required(g.field.label)]}>{g.field.key === 'place_of_service' ? <PicklistInput picklist="place_of_service" /> : <Input maxLength={10} />}</Form.Item>}
            <ReasonField label="Rejection reason" />
          </Form>}
          <FormError>{error}</FormError>
          <DataTable<Rejected> scroll={{ x: 'max-content' }} rowKey="id" size="small" pagination={{ pageSize: 50, hideOnSinglePage: true }} dataSource={g.claims} opens={{ to: (c) => paths.claim(c.id) }} cards={['Member', 'Amount', 'Filing deadline', 'Last sent']}
            rowSelection={canCorrect ? { selectedRowKeys: chosen, onChange: (k) => setChosen(k as string[]), getCheckboxProps: (c) => ({ 'aria-label': `Select claim ${c.number}` }) as unknown as Record<string, unknown> } : undefined} columns={[
              { title: 'Claim', key: 'n', render: (_, c) => <b className="ss-keep">{c.number}</b> }, { title: 'Member', dataIndex: 'member' },
              ...(each ? [{ title: 'Correct on', key: 'f', render: (_: unknown, c: Rejected) => <span className="bl-row">{c.fixes.filter((f, i) => c.fixes.findIndex((o) => o.object === f.object && o.id === f.id) === i).map((f) => <Link key={f.object + f.id} to={f.object === 'service_line' || f.object === 'claim' ? paths.claim(c.id) : placeOf(f.object, f.id, f.field)}>{placeName(f.object)}</Link>)}</span> }] : []),
              { title: 'First sent', key: 's', render: (_, c) => formatDate(c.first_sent_at) }, { title: 'Last sent', key: 'l', render: (_, c) => <>{formatDate(c.sent_at)}{c.sent_by && <span className="bl-under">{c.sent_by}</span>}</> }, { title: 'Filing deadline', key: 'd', render: (_, c) => <DeadlineTag date={c.filing_deadline} /> },
              { title: 'Follow-up', key: 'i', render: (_, c) => (c.item ? <Link to={paths.followUpItem(c.item.id)}>{c.item.number}</Link> : 'None') }, { title: 'Amount', key: 'a', align: 'right', render: (_, c) => <Money value={c.amount} /> },
            ]} />
        </div>
      )}
      <ApproveModal claims={approving} onClose={() => setApproving(null)} onDone={onClose} />
    </Drawer>
  );
}
