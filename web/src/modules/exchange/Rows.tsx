// The rows of one file. A prepared row opens beside the list with what is missing and the place where it is recorded; nobody types into a file.
// Precedent: the validation results of the leading EDI validators: the issue in words on the row, filters by severity, gaps given to a person.
import { App, Button, Drawer, Form, Input, Select } from 'antd';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput, UserInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Fold, Notice, Nothing, Section, Status, type Tone } from '../../ui/Page';
import { count, FormDialog, LoadError, ReasonField, required } from '../billing/shared';
import { act } from '../cards/data';
import { useExchangeRefresh, useRows } from './data';
import { fixLink, issueOf, Problems, sharedIssues } from './shared';
import type { DataRow, FileView, Options, Problem, RowsPage } from './types';

const MATCH: Record<string, [Tone, string]> = { matched: ['good', 'Existing member'], new: ['info', 'New member'], review: ['warn', 'To review'], invalid: ['bad', 'Invalid values'], skipped: ['none', 'Skipped'], by_hand: ['good', 'Entered manually'] };
const CHANGE: Record<string, string> = { new: 'New', changed: 'Changed', same: 'Unchanged' };
const ACTION: Record<string, string> = { created: 'Member added', updated: 'Record updated', unchanged: 'No change', failed: 'Failed', skipped: 'Skipped', by_hand: 'Entered manually' };
const IN = [{ value: 'all', label: 'All rows' }, { value: 'errors', label: 'With errors' }, { value: 'review', label: 'To review' }, { value: 'invalid', label: 'Invalid values' }, { value: 'new', label: 'New members' }, { value: 'matched', label: 'Existing members' }, { value: 'changed', label: 'New or changed' }, { value: 'failed', label: 'Failed' }];
const OUT = [{ value: 'all', label: 'All rows' }, { value: 'errors', label: 'With errors' }, { value: 'warnings', label: 'With warnings' }, { value: 'by_hand', label: 'With a decision' }, { value: 'left_out', label: 'Excluded' }];
const worst = (r: DataRow) => [...r.problems].sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));

export function RowsSection({ view, options, fixing = 0 }: { view: FileView; options: Options; /** Raised by the page's step: opens the first row that has something to fix. */ fixing?: number }) {
  const { message } = App.useApp(); const refresh = useExchangeRefresh(); const f = view.file; const inbound = f.direction === 'inbound'; const editable = f.status === 'draft' && options.can.send; const errors = view.summary.rowsWithErrors ?? 0;
  const [show, setShow] = useState(!inbound && f.status === 'draft' && errors ? 'errors' : 'all'); const [page, setPage] = useState(1); const [picked, setPicked] = useState<string[]>([]); const [assigning, setAssigning] = useState(false); const [openId, setOpenId] = useState<string | null>(null);
  const query = useRows(f.id, show, page, 25, options.can.rows); const data = query.data; const open = data?.rows.find((r) => r.id === openId); const kept = (data?.rows ?? []).filter((r) => !r.excluded); const same = sharedIssues(kept); const own = (r: DataRow) => worst(r).filter((p) => !same.has(issueOf(p))); const mixed = new Set(kept.map((r) => own(r)[0]?.level).filter(Boolean)).size > 1; const listed = (data?.rows ?? []).some((r) => r.excluded || own(r).length > 0); const choice = (v: string) => { setShow(v); setPage(1); setPicked([]); };
  // One row after the other: at the end of a page the next page goes on.
  const [wish, setWish] = useState(false); const list = data?.rows ?? []; const here = list.findIndex((r) => r.id === openId); const more = data ? data.page * data.pageSize < data.total : false;
  useEffect(() => { if (fixing) { setShow('errors'); setPage(1); setPicked([]); setWish(true); } }, [fixing]);
  useEffect(() => { if (wish && data && !query.isPlaceholderData && data.page === page) { setWish(false); setOpenId(data.rows[0]?.id ?? null); } }, [wish, data, page, query.isPlaceholderData]);
  const onNext = here >= 0 && here < list.length - 1 ? () => setOpenId(list[here + 1]!.id) : more ? () => { setPage(page + 1); setWish(true); } : undefined;
  if (!options.can.rows) return <Section title="Rows"><Nothing title="Only people who work on plan files can open the rows" /></Section>;
  return (
    <Section title="Rows" count={f.row_count ?? undefined} extra={<Select aria-label="Show rows" value={show} onChange={choice} options={inbound ? IN : OUT} />}>
      {picked.length > 0 && <div className="ss-list-toolbar"><span>{picked.length} selected</span><Button onClick={() => setAssigning(true)}>Assign</Button></div>}
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load rows" /> : (
        <DataTable<DataRow> className="pg-rows" rowKey="id" loading={query.isLoading} dataSource={data?.rows ?? []} scroll={{ x: 'max-content' }} opens={{ run: (r) => setOpenId(r.id) }} cards={inbound ? ['Status', 'Issues', 'Result'] : ['Issues', 'Owner']} locale={{ emptyText: <Nothing title={show === 'errors' ? 'No rows with errors' : 'No rows'} /> }}
          rowSelection={editable ? { selectedRowKeys: picked, onChange: (k) => setPicked(k as string[]), getCheckboxProps: (r) => ({ disabled: !r.problems.length || r.excluded, 'aria-label': `Select row ${r.row_index + 1}` }) as unknown as Record<string, unknown> } : undefined}
          pagination={{ current: page, pageSize: 25, total: data?.total ?? 0, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false, showTotal: (t) => count(t, 'row') }}
          columns={[
            { title: 'Member', key: 'm', render: (_, r) => <><b>{r.member_label ?? 'No name'}</b><span className="bl-under">Row {r.row_index + 1}</span></> },
            ...(inbound ? [{ title: 'Status', key: 't', render: (_: unknown, r: DataRow) => { const m = r.match_status ? MATCH[r.match_status] : null; return m && <Status tone={m[0]}>{m[1]}</Status>; } }, ...(data?.rows.some((r) => r.change) ? [{ title: 'Since last file', key: 'c', render: (_: unknown, r: DataRow) => (r.change ? CHANGE[r.change] ?? r.change : '') }] : [])] : []),
            ...(listed || !same.size || !inbound ? [{ title: 'Issues', key: 'p', render: (_: unknown, r: DataRow) => { const [first, ...rest] = own(r); const named = inbound ? [] : [...new Set(r.problems.filter((p) => p.level === 'error' && p.label).map((p) => p.label!.replace(/ \(MM\/DD\/YYYY\)$/, '')))]; return r.excluded ? <Status tone="none">Excluded</Status> : named.length ? <span className="bl-needs l-clamp">{named.join(', ')}</span> : first ? <>{mixed && first.level !== 'error' && <Status tone="warn">Warning</Status>} <span className="bl-needs">{issueOf(first)}</span>{rest.length > 0 && <span className="bl-under">and {rest.length} more</span>}</> : same.size ? null : <span className="ss-quiet">No issues</span>; } }] : []),
            ...(inbound ? !data?.rows.some((r) => r.result) ? [] : [{ title: 'Result', key: 'r', render: (_: unknown, r: DataRow) => (r.result ? <span className={r.result.action === 'failed' ? 'bl-attention' : undefined}>{ACTION[r.result.action] ?? r.result.action}</span> : '') }] : f.status === 'draft' ? [{ title: 'Owner', key: 'o', render: (_: unknown, r: DataRow) => (r.problems.length && !r.excluded ? r.owner?.name ?? 'Unassigned' : '') }] : []),
          ]} />
      )}
      {assigning && <FormDialog<{ user_id: string; due_date?: string }> title={`Assign ${count(picked.length, 'row')}`} ok="Assign" onClose={() => setAssigning(false)} onSave={async (v) => { await act('assign_plan_file_gaps', { row_ids: picked, user_id: v.user_id, due_date: v.due_date ?? null }); message.success('Assigned'); setPicked([]); refresh(); }}>
        <Form.Item name="user_id" label="Owner" rules={[required('Owner')]}><UserInput /></Form.Item><Form.Item name="due_date" label="Due date"><DateInput /></Form.Item>
      </FormDialog>}
      {open && data && <RowPanel row={open} page={data} key={open.id} inbound={inbound} editable={editable} onNext={onNext} onClose={() => setOpenId(null)} />}
    </Section>
  );
}

function RowPanel({ row: r, page, inbound, editable, onNext, onClose }: { row: DataRow; page: RowsPage; inbound: boolean; editable: boolean; onNext?: () => void; onClose: () => void }) {
  const { can } = useMeta(); const { message } = App.useApp(); const refresh = useExchangeRefresh(); const [ask, setAsk] = useState<'exclude' | 'contact' | null>(null);
  const include = async () => { try { await api(`/api/exchange/rows/${r.id}`, { method: 'PATCH', json: { excluded: false } }); message.success('Row included'); refresh(); } catch (e) { message.error((e as Error).message); } };
  const decide = (p: Problem) => (p.code === 'protected_contact' && editable ? <Button size="small" onClick={() => setAsk('contact')}>Decide</Button> : fixLink(p.fix));
  const word = (id: string, v: string) => (page.labels[id]?.[v] && page.labels[id]![v] !== v ? `${v}: ${page.labels[id]![v]}` : v); const received = Object.entries(r.raw ?? {}).filter(([, v]) => v !== '');
  const values = page.columns.map((c) => ({ id: c.id, label: c.label, by: r.overrides[c.id], value: r.overrides[c.id]?.value ?? r.values[c.id] ?? '' }));
  return (
    <Drawer open size={640} rootClassName="bl-phone-drawer" title={r.member_label ?? `Row ${r.row_index + 1}`} onClose={onClose} footer={editable || onNext ? <div className="bl-dialog-foot"><span />{editable && (r.excluded ? <Button onClick={() => void include()}>Include row</Button> : <Button onClick={() => setAsk('exclude')}>Exclude row</Button>)}{onNext && <Button onClick={onNext}>Next row</Button>}</div> : undefined}>
      <Notice of={[r.excluded && { tone: 'info', title: 'Excluded from the file', why: r.excluded_reason }, r.result?.error && { tone: 'bad', title: 'The row could not be applied', why: r.result.error }, inbound && r.match_reason && ['review', 'invalid'].includes(r.match_status ?? '') && { tone: 'warn', title: r.match_reason }]} />
      {r.problems.length > 0 && <Section title="Issues" count={r.problems.length}><Problems of={worst(r)} act={decide} /></Section>}
      {(r.member_id || r.links.length > 0 || r.result?.referralId || (r.result?.taskIds?.length ?? 0) > 0) && <Section title="Records"><p className="bl-row">{r.member_id && can('member.view') && <Link to={`/o/member/${r.member_id}`}>Member</Link>}{r.links.filter((l) => l.object !== 'member' || l.id !== r.member_id).map((l) => <span key={`${l.object}-${l.id}`}>{fixLink(l)}</span>)}{r.result?.referralId && <Link to={`/referrals/${r.result.referralId}`}>Referral</Link>}{r.result?.taskIds?.map((id, i) => <Link key={id} to={`/o/task/${id}`}>{i ? `Task ${i + 1}` : 'Task'}</Link>)}</p></Section>}
      {r.change_cells.length > 0 && <Section title="Changed since the last file"><dl className="exch-values">{r.change_cells.map((c) => <div key={c.column}><dt>{c.label}</dt><dd><span className="exch-from">{c.from || 'Blank'}</span> {c.to || 'Blank'}</dd></div>)}</dl></Section>}
      {(r.result?.differences?.length ?? 0) > 0 && <Section title="Differs from the member record"><table className="exch-compare"><thead><tr><td /><th scope="col">Record</th><th scope="col">Plan file</th></tr></thead><tbody>{r.result!.differences!.map((d) => <tr key={d.field}><th scope="row">{d.label}</th><td>{d.ours}</td><td>{d.plan}</td></tr>)}</tbody></table></Section>}
      {inbound ? <Fold title="As received" summary={count(received.length, 'value')} open={!r.problems.length}><dl className="exch-values">{received.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></Fold>
        : <Section title="Values"><dl className="exch-values">{values.map((v) => <div key={v.id}><dt>{v.label}</dt><dd>{v.value ? word(v.id, v.value) : <span className="ss-quiet">Blank</span>}{v.by && <span className="bl-under">{v.by.byName}: {v.by.reason}</span>}</dd></div>)}{Object.entries(r.extras ?? {}).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || <span className="ss-quiet">Blank</span>}</dd></div>)}</dl></Section>}
      {ask === 'exclude' && <FormDialog<{ reason: string }> title="Exclude row" ok="Exclude" onClose={() => setAsk(null)} onSave={async (v) => { await api(`/api/exchange/rows/${r.id}`, { method: 'PATCH', json: { excluded: true, reason: v.reason } }); refresh(); onClose(); }}><ReasonField /></FormDialog>}
      {ask === 'contact' && <FormDialog<{ share: string; reason: string }> title="Protected contact details" ok="Save" onClose={() => setAsk(null)} onSave={async (v) => { await api(`/api/exchange/rows/${r.id}/protected-contact`, { json: { share: v.share === 'yes', reason: v.reason } }); refresh(); }}>
        <Form.Item name="share" label="New address or phone number" rules={[required('New address or phone number')]}><Choose options={[{ value: 'no', label: 'Leave out of the file' }, { value: 'yes', label: 'Send to the plan' }]} /></Form.Item><Form.Item name="reason" label="Reason" rules={[required('Reason')]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item>
      </FormDialog>}
    </Drawer>
  );
}
