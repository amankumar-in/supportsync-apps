// Rows of received files that wait for a person: who is this, or what is wrong with the row. Records are never merged without a decision.
// Precedent: the claim edit work queues of athenaOne and Epic: the reason and an owner on the row, many settled together, one opened beside the list.
import { App, Button, Dropdown, Drawer, Form, Input, Select } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { UserInput } from '../../platform/FieldInput';
import { RecordSelect } from '../calendar/shared';
import { Icon } from '../../ui/Icon';
import { Facts, Notice, Nothing, Section } from '../../ui/Page';
import { count, errorText, FormDialog, FormError, Loaded, ReasonField, required } from '../billing/shared';
import { act } from '../cards/data';
import { decideRow, useExchangeRefresh, useReview } from './data';
import { groupsOf, issueOf, issuesIn, nameOf, paths, Problems, sharedIssues } from './shared';
import type { Options, ReviewQueue, ReviewRow } from './types';

/** Values are wrong: the first one by name, and how many more. Otherwise why the person is not clear. */
const why = (r: ReviewRow, same?: Set<string>) => {
  const wrong = r.problems.filter((p) => p.level === 'error' && !same?.has(issueOf(p))); const values = r.match_status === 'invalid' || r.fits; const first = values ? wrong[0] : r.match_reason ? undefined : r.problems[0];
  if (values && !first && same?.size) return { text: '', more: 0 };
  return first ? { text: `${issueOf(first)}`, more: Math.max(0, wrong.length - 1) } : { text: r.match_reason ?? '', more: 0 };
};
/** Rows whose person is clear: only values are wrong, and the row can be taken in without them. */
const canTake = (r: ReviewRow) => Boolean(r.fits);

export function ReviewList({ options, fileId }: { options: Options; fileId?: string }) {
  const { meta } = useMeta(); const { message, modal } = App.useApp(); const refresh = useExchangeRefresh(); const query = useReview(); const [owner, setOwner] = useState<'all' | 'mine' | 'none'>('all'); const [picked, setPicked] = useState<string[]>([]); const [assigning, setAssigning] = useState(false); const [openId, setOpenId] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  return <Loaded query={query} rows={6} title="Could not load the rows">{(queue) => {
    const all = queue.rows.filter((r) => !fileId || r.file_id === fileId); const rows = all.filter((r) => owner === 'all' || (owner === 'mine' ? r.owner_id === meta.user.id : !r.owner_id)); const chosen = rows.filter((r) => picked.includes(r.id)); const open = all.find((r) => r.id === openId); const takable = chosen.filter(canTake); const same = rows.every(canTake) ? sharedIssues(rows) : new Set<string>(); const one = !fileId && rows.length > 1 && new Set(rows.map((r) => r.file_id)).size === 1 ? rows[0]! : null; const own = !same.size || rows.some((r) => why(r, same).text || r.asked_on);
    const take = (of: ReviewRow[]) => modal.confirm({ title: `Accept ${count(of.length, 'row')} without the invalid values?`, okText: 'Accept', content: 'Invalid values are not imported. The original file is unchanged.', onOk: async () => {
      setBusy(true); try { const r = await act<{ taken: number; failed: Array<{ row: number; why: string }> }>('take_in_plan_file_rows', { row_ids: of.map((x) => x.id) }); if (r.failed.length) message.warning(`${count(r.taken, 'row')} accepted, ${r.failed.length} not. Row ${r.failed[0]!.row}: ${r.failed[0]!.why}`); else message.success(`${count(r.taken, 'row')} accepted`); setPicked([]); refresh(true); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
    } });
    return <>
      {all.length > 0 && <div className="ss-list-toolbar exch-bar">
        {all.some((r) => r.owner_id) && <Select aria-label="Owner" value={owner} onChange={setOwner} options={[{ value: 'all', label: 'All owners' }, { value: 'mine', label: 'My rows' }, { value: 'none', label: 'Unassigned' }]} />}
        {one && <span className="l-quiet exch-of">From <Link to={paths.file(one.file_id)}>{one.file_number}</Link>, {one.payer_name}, received {formatDate(one.received_at)}</span>}
        {chosen.length === 0 && queue.canDecide && rows.length > 1 && rows.every(canTake) && <Button className="l-push" loading={busy} onClick={() => take(rows)}>Accept all {rows.length} rows</Button>}
        {chosen.length > 0 && <><span>{chosen.length} selected</span><Button onClick={() => setAssigning(true)}>Assign</Button><Button loading={busy} disabled={takable.length !== chosen.length} title={takable.length === chosen.length ? undefined : 'Some of these rows have no clear member'} onClick={() => take(takable)}>Accept without invalid values</Button></>}
      </div>}
      {same.size > 0 && <p className="exch-same">{groupsOf(issuesIn(rows.map((r) => ({ ...r, problems: r.problems.filter((p) => same.has(issueOf(p))) })))).map((g) => <span key={g.key}><b>{g.title === 'Missing values' ? 'Missing in every row:' : `${g.title}:`}</b> {g.about}</span>)}<span className="l-quiet">An accepted row is taken in without {same.size === 1 ? 'this value' : 'these values'}.</span></p>}
      <DataTable<ReviewRow> className="pg-rows" rowKey="id" dataSource={rows} scroll={{ x: 'max-content' }} opens={{ run: (r) => setOpenId(r.id) }} pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }} cards={['Reason', 'Owner', 'File']} locale={{ emptyText: <Nothing sign="check" title="No rows to review" /> }}
        rowSelection={queue.canDecide ? { selectedRowKeys: picked, onChange: (k) => setPicked(k as string[]), getCheckboxProps: (r) => ({ 'aria-label': `Select row ${r.row_index + 1} of ${r.file_number}` }) as unknown as Record<string, unknown> } : undefined}
        columns={[
          { title: 'Member in the file', key: 'm', render: (_, r) => <><b>{r.member_label ?? `Row ${r.row_index + 1}`}</b>{r.fromPlan.dateOfBirth && <span className="bl-under">Born {r.fromPlan.dateOfBirth}</span>}</> },
          ...(own ? [{ title: 'Reason', key: 'w', render: (_: unknown, r: ReviewRow) => <>{why(r, same).text && <span className="bl-needs">{why(r, same).text}</span>}{why(r, same).more > 0 && <span className="bl-under">and {why(r, same).more} more</span>}{r.asked_on && <span className="bl-under">Question sent {formatDate(r.asked_on)}: {r.asked_note}</span>}</> }] : []),
          ...(fileId || one ? [{ title: 'Row', key: 'n', align: 'right' as const, render: (_: unknown, r: ReviewRow) => r.row_index + 1 }] : [{ title: 'File', key: 'f', render: (_: unknown, r: ReviewRow) => <><Link to={paths.file(r.file_id)}>{r.file_number}</Link>, row {r.row_index + 1}<span className="bl-under">{r.payer_name}, received {formatDate(r.received_at)}</span></> }]),
          ...(rows.some((r) => r.owner_name) ? [{ title: 'Owner', key: 'o', render: (_: unknown, r: ReviewRow) => r.owner_name ?? 'Unassigned' }] : []),
          ...(queue.canDecide ? [{ title: '', key: 'x', className: 'ls-right', align: 'right' as const, width: 110, render: (_: unknown, r: ReviewRow) => (canTake(r) ? <Button loading={busy} onClick={() => take([r])}>Accept</Button> : <Button onClick={() => setOpenId(r.id)}>Match</Button>) }] : []),
        ]} />
      {assigning && <FormDialog<{ user_id: string }> title={`Assign ${count(chosen.length, 'row')}`} ok="Assign" onClose={() => setAssigning(false)} onSave={async (v) => { await act('assign_plan_file_rows', { row_ids: picked, user_id: v.user_id }); message.success('Assigned'); setPicked([]); refresh(); }}><Form.Item name="user_id" label="Owner" rules={[required('Owner')]}><UserInput /></Form.Item></FormDialog>}
      {open && <Decide key={open.id} row={open} queue={queue} options={options} onClose={() => setOpenId(null)} onTake={() => { setOpenId(null); take([open]); }} />}
    </>;
  }}</Loaded>;
}

const iso = (mdY: string) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(mdY); return m ? `${m[3]}-${m[1]}-${m[2]}` : ''; };
const plain = (v: string | null | undefined) => (v ?? '').trim().toLowerCase();
/** One row beside the members it could be. */
function Decide({ row, queue, options, onClose, onTake }: { row: ReviewRow; queue: ReviewQueue; options: Options; onClose: () => void; onTake: () => void }) {
  const { can } = useMeta(); const { message } = App.useApp(); const refresh = useExchangeRefresh(); const [choice, setChoice] = useState<string | null>(row.candidates.length === 1 ? row.candidates[0]!.id : null); const [busy, setBusy] = useState<string | null>(null); const [error, setError] = useState<string | null>(null); const [ask, setAsk] = useState<'skip' | 'ask' | 'hand' | null>(null);
  const p = row.fromPlan; const wrong = row.match_status === 'invalid'; const decide = async (body: Record<string, unknown>, done: string) => { await decideRow(row.id, body); message.success(done); refresh(true); onClose(); };
  const go = async (body: Record<string, unknown>, done: string) => { setBusy(String(body.decision)); setError(null); try { await decide(body, done); } catch (e) { setError(errorText(e)); setBusy(null); } };
  const facts: Array<{ label: string; plan: string; ours: (m: Record<string, string | null>) => string; differs: (m: Record<string, string | null>) => boolean }> = [
    { label: 'Name', plan: [p.lastName, p.firstName].filter(Boolean).join(', '), ours: (m) => [m.last_name, m.first_name].filter(Boolean).join(', '), differs: (m) => plain(m.last_name) !== plain(p.lastName) || plain(m.first_name) !== plain(p.firstName) },
    { label: 'Date of birth', plan: p.dateOfBirth ?? '', ours: (m) => formatDate(m.date_of_birth), differs: (m) => Boolean(m.date_of_birth) && m.date_of_birth !== iso(p.dateOfBirth ?? '') },
    { label: 'Medi-Cal ID', plan: p.cin ?? '', ours: (m) => m.cin ?? m.plan_member_id ?? '', differs: (m) => Boolean(m.cin) && plain(m.cin) !== plain(p.cin) },
    { label: 'Phone', plan: /^0*$/.test(p.phone ?? '') ? '' : formatPhone(p.phone), ours: (m) => formatPhone(m.phone), differs: () => false },
    { label: 'Address', plan: [p.street, p.city, p.zip].filter(Boolean).join(', '), ours: (m) => [m.street, m.city, m.zip].filter(Boolean).join(', '), differs: () => false },
  ];
  const known = row.candidates.filter((c) => queue.members[c.id]);
  const more = [{ key: 'ask', label: 'Log question to plan', onClick: () => setAsk('ask') }, { key: 'hand', label: 'Link a member entered manually', onClick: () => setAsk('hand') }, { key: 'skip', label: 'Skip row', onClick: () => setAsk('skip') }];
  const main = canTake(row) ? <Button type="primary" onClick={onTake}>Accept without invalid values</Button> : wrong ? null : row.candidates.length ? <><Button loading={busy === 'create_new'} onClick={() => void go({ decision: 'create_new' }, 'Added as a new member')}>Add as new member</Button><Button type="primary" disabled={!choice} loading={busy === 'use_existing'} onClick={() => void go({ decision: 'use_existing', memberId: choice }, 'Matched')}>Match</Button></> : <Button type="primary" loading={busy === 'create_new'} onClick={() => void go({ decision: 'create_new' }, 'Added as a new member')}>Add as new member</Button>;
  return (
    <Drawer open size={known.length > 1 ? 960 : 640} rootClassName="bl-phone-drawer" title={`${nameOf(options, row.kind)}, row ${row.row_index + 1}`} onClose={onClose} footer={queue.canDecide ? <div className="bl-dialog-foot"><span><Dropdown trigger={['click']} menu={{ items: more }}><Button icon={<Icon name="more" />} aria-label="More actions" /></Dropdown></span>{main ?? <Button type="primary" onClick={() => setAsk('hand')}>Link member</Button>}</div> : undefined}>
      <Notice of={[{ tone: wrong ? 'bad' : 'warn', title: row.match_reason ?? (wrong ? 'The row has invalid values' : 'This may be someone on file') }, row.asked_on && { tone: 'info', title: `Question sent ${formatDate(row.asked_on)}`, why: row.asked_note }]} />
      <Section title={known.length ? 'Compare' : 'In the file'}>
        <table className="exch-compare">
          <thead><tr><td /><th scope="col">Plan file</th>{known.map((c) => <th scope="col" key={c.id}>{known.length > 1 && queue.canDecide ? <label className="bl-row"><input type="radio" name="match" checked={choice === c.id} onChange={() => setChoice(c.id)} />{c.name}</label> : c.name}{can('member.view') && <span className="bl-under"><Link to={`/o/member/${c.id}`} target="_blank" rel="noreferrer">{`${c.name}’s record`}</Link></span>}</th>)}</tr></thead>
          <tbody>{facts.map((f) => <tr key={f.label}><th scope="row">{f.label}</th><td>{f.plan}</td>{known.map((c) => { const m = queue.members[c.id]!; return <td key={c.id} className={f.differs(m) ? 'is-other' : undefined}>{f.ours(m)}</td>; })}</tr>)}
            {known.length > 0 && <tr><th scope="row">Match</th><td />{known.map((c) => <td key={c.id}>{c.reasons.map((r) => <span className="bl-under" key={r}>{r}</span>)}</td>)}</tr>}</tbody>
        </table>
        {row.candidates.length > known.length && <p className="ss-quiet">{count(row.candidates.length - known.length, 'possible match', 'possible matches')} your role can’t open.</p>}
      </Section>
      {row.problems.length > 0 && <Section title="Issues" count={row.problems.length}><Problems of={row.problems} /></Section>}
      <Section title="Details"><Facts items={[['File', <Link key="f" to={paths.file(row.file_id)}>{row.file_number}</Link>], ['Health plan', row.payer_name], ['Received', formatDate(row.received_at)], ['Owner', row.owner_name ?? 'Unassigned']]} /></Section>
      <FormError>{error}</FormError>
      {ask === 'skip' && <FormDialog<{ reason: string }> title="Skip row" ok="Skip" about="Nothing from this row is saved. It stays in the file." onClose={() => setAsk(null)} onSave={(v) => decide({ decision: 'skip', reason: v.reason }, 'Row skipped')}><ReasonField /></FormDialog>}
      {ask === 'ask' && <FormDialog<{ note: string }> title="Log question to plan" ok="Record" initial={{ note: row.asked_note ?? undefined }} onClose={() => setAsk(null)} onSave={(v) => decide({ decision: 'ask_plan', note: v.note }, 'Question recorded')}><Form.Item name="note" label="Question" rules={[required('Question')]}><Input.TextArea autoSize={{ minRows: 3 }} maxLength={500} /></Form.Item></FormDialog>}
      {ask === 'hand' && <FormDialog<{ memberId: string }> title="Link a member entered manually" ok="Link" onClose={() => setAsk(null)} onSave={(v) => decide({ decision: 'by_hand', memberId: v.memberId }, 'Linked')}><Form.Item name="memberId" label="Member" rules={[required('Member')]}><RecordSelect object="member" purpose="filing" /></Form.Item></FormDialog>}
    </Drawer>
  );
}
