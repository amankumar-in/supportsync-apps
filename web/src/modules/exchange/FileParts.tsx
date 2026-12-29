// Parts of a file's page: the validation report, what changed since the last file, all values as a grid, the comparison with billing,
// the coverage a received file lists, and the proof.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Select } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, download } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Choose, searchBox } from '../../ui/Choose';
import { Facts, Nothing, Section, Status } from '../../ui/Page';
import { copyText, count, errorText, FormDialog, Loaded, required } from '../billing/shared';
import { act } from '../cards/data';
import { FileField, ProofLink, type ProofFile } from '../planforms/ProofFields';
import { rowsOf, useExchangeRefresh, useRows } from './data';
import { groupsOf, paths, type FileIssue, type IssueGroup } from './shared';
import type { DataRow, FileRow, FileView, Proof, Reply } from './types';

interface Report { issues: FileIssue[]; total: { errors: number; warnings: number }; columns: Array<{ id: string; label: string; n: number }> }
/** What is wrong with the whole file, first on its page: each fault once, with the rows it stands in. `todo` says what a person does about it. */
export function FileIssues({ fileId, rows, title, todo }: { fileId: string; rows: number; title: string; todo: string }) {
  const query = useQuery({ queryKey: ['exchange', 'report', fileId, ''], queryFn: () => api<Report>(`/api/exchange/files/${fileId}/report?`) }); const groups = groupsOf(query.data?.issues ?? []); const mixed = new Set(groups.map((g) => g.level)).size > 1;
  if (query.data && !groups.length) return null;
  return <Section title={title}><p className="l-quiet">{todo}</p><Loaded query={query} rows={3} title="Could not load the issues">{() => <DataTable<IssueGroup> className="pg-rows" rowKey="key" opens={null} dataSource={groups} pagination={false} cards={['Rows']} columns={[
    { title: 'Issue', key: 'i', render: (_, g) => <><b className="exch-issue">{g.title}{mixed && g.level === 'warning' && <Status tone="warn">Warning</Status>}</b>{g.about && <span className="bl-under l-clamp">{g.about}</span>}</> },
    { title: 'Rows', key: 'r', align: 'right', width: 120, render: (_, g) => <span className="bl-nowrap">{g.rows === rows && rows > 1 ? `All ${rows}` : g.rows}</span> },
  ]} />}</Loaded></Section>;
}
export function ValidationReport({ fileId }: { fileId: string }) {
  const { message } = App.useApp(); const [level, setLevel] = useState<string>(); const [column, setColumn] = useState<string>(); const q = new URLSearchParams({ ...(level ? { level } : {}), ...(column ? { column } : {}) }).toString();
  const query = useQuery({ queryKey: ['exchange', 'report', fileId, q], queryFn: () => api<Report>(`/api/exchange/files/${fileId}/report?${q}`), placeholderData: (p) => p });
  return <Loaded query={query} title="Could not load the report">{(d) => <>
    <div className="ss-list-toolbar">
      <Select allowClear aria-label="Severity" placeholder="Severity" value={level} onChange={setLevel} options={[{ value: 'error', label: `Errors (${d.total.errors})` }, { value: 'warning', label: `Warnings (${d.total.warnings})` }]} />
      <Select allowClear aria-label="Column" placeholder="Column" value={column} onChange={setColumn} popupMatchSelectWidth={false} showSearch={searchBox(d.columns.length)} options={d.columns.map((c) => ({ value: c.id, label: `${c.label} (${c.n})` }))} />
      <Button onClick={() => void download(`/api/exchange/files/${fileId}/report?download=1${q ? `&${q}` : ''}`).catch((e) => message.error(errorText(e)))}>Download report</Button>
    </div>
    <DataTable<FileIssue & { key: number }> rowKey="key" opens={null} dataSource={d.issues.map((i, key) => ({ ...i, key }))} scroll={{ x: 'max-content' }} pagination={{ pageSize: 25, hideOnSinglePage: true, showSizeChanger: false }} cards={['Severity', 'Column', 'Issue']} locale={{ emptyText: <Nothing title="No issues" /> }}
      columns={[{ title: 'Row', key: 'r', render: (_, i) => <><b>{i.row}</b>{i.member && <span className="bl-under">{i.member}</span>}</> }, { title: 'Severity', key: 'l', render: (_, i) => <Status tone={i.level === 'error' ? 'bad' : 'warn'}>{i.level === 'error' ? 'Error' : 'Warning'}</Status> }, { title: 'Column', key: 'c', render: (_, i) => <span className="bl-needs">{i.column}</span> }, { title: 'Issue', key: 'm', render: (_, i) => <><span className="bl-needs">{i.message}</span><span className="bl-under">{i.rule}</span></> }, { title: 'Page in the guide', key: 'p', align: 'right', render: (_, i) => i.page }]} />
  </>}</Loaded>;
}

interface Compared { with: { id: string; number: string; period_start: string; period_end: string } | null; added: string[]; removed: string[]; changed: Array<{ row: number; member: string; cells: Array<{ column: string; before: string; after: string }> }>; unchanged: number }
export function LastFile({ fileId }: { fileId: string }) {
  const query = useQuery({ queryKey: ['exchange', 'compare', fileId], queryFn: () => api<Compared>(`/api/exchange/files/${fileId}/compare`) });
  return <Loaded query={query} title="Could not compare the files">{(d) => (!d.with ? <Nothing title="No earlier file to compare with" /> : <>
    <Facts items={[['Compared with', <Link key="w" to={paths.file(d.with.id)}>{d.with.number}</Link>], ['Added', d.added.length ? d.added.join('; ') : 'None'], ['Removed', d.removed.length ? d.removed.join('; ') : 'None'], ['Unchanged', d.unchanged]]} />
    {d.changed.length > 0 && <DataTable<Compared['changed'][number]> rowKey="row" opens={null} dataSource={d.changed} scroll={{ x: 'max-content' }} pagination={{ pageSize: 25, hideOnSinglePage: true, showSizeChanger: false }} columns={[{ title: 'Changed', key: 'm', render: (_, c) => <b>{c.member}</b> }, { title: 'Values', key: 'v', render: (_, c) => <ul className="exch-lines">{c.cells.map((x) => <li key={x.column}><span className="ss-quiet">{x.column}</span><span><span className="exch-from">{x.before || 'Blank'}</span> {x.after || 'Blank'}</span></li>)}</ul> }]} />}
  </>)}</Loaded>;
}

/** The file as rows and columns, and to copy into the plan's own template while its layout is not confirmed. */
export function Grid({ fileId, file }: { fileId: string; file: FileRow }) {
  const { message } = App.useApp(); const [page, setPage] = useState(1); const [busy, setBusy] = useState(false); const query = useRows(fileId, 'all', page, 25); const value = (r: DataRow, id: string) => r.overrides[id]?.value ?? r.values[id] ?? '';
  const copy = async () => {
    setBusy(true);
    try {
      const all: DataRow[] = []; let first = query.data!; for (let n = 1; ; n += 1) { const p = await rowsOf(fileId, 'all', n, 200); first = p; all.push(...p.rows); if (all.length >= p.total || !p.rows.length) break; }
      const cell = (v: string) => v.replace(/[\t\r\n]+/g, ' '); const text = [first.columns.map((c) => cell(c.label)), ...all.filter((r) => !r.excluded).map((r) => first.columns.map((c) => cell(value(r, c.id))))].map((l) => l.join('\t')).join('\n'); if (await copyText(text)) message.success('Values copied'); else message.error('The browser did not allow copying.');
    } catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return <Loaded query={query} title="Could not load the values">{(d) => <>
    <div className="ss-list-toolbar"><Button loading={busy} disabled={!d.total} onClick={() => void copy()}>Copy values</Button></div>
    <DataTable<DataRow> rowKey="id" opens={null} size="small" dataSource={d.rows} scroll={{ x: 'max-content' }} pagination={{ current: page, pageSize: 25, total: d.total, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false }} locale={{ emptyText: <Nothing title="No rows" /> }}
      columns={[{ title: 'Row', key: 'n', fixed: 'left', render: (_, r) => <><b>{r.row_index + 1}</b>{r.excluded && <span className="bl-under">Excluded</span>}</> }, ...d.columns.map((c) => ({ title: c.label, key: c.id, render: (_: unknown, r: DataRow) => { const v = file.direction === 'inbound' ? r.values[c.id] ?? '' : value(r, c.id); const l = d.labels[c.id]?.[v]; return <><span className="bl-nowrap">{v}</span>{l && l !== v && <span className="bl-under">{l}</span>}</>; } }))]} />
  </>}</Loaded>;
}

interface Difference { code: string; date: string; what: string; message: string; link: { path: string; label: string } }
interface Reconciliation { canCompare: boolean; why: string | null; totals: { reported: number; billedAndSent: number; notBillable: number; differences: number }; byCode: Array<{ code: string; label: string; count: number }>; members: Array<{ memberId: string; member: string; inFile: boolean; differences: Difference[] }> }
/** The contacts a return file reports beside the services billed for the same days. Each difference opens the record where it is corrected. */
export function BillingCompare({ fileId }: { fileId: string }) {
  const query = useQuery({ queryKey: ['exchange', 'billing-compare', fileId], queryFn: () => api<Reconciliation>(`/api/exchange/files/${fileId}/billing-compare`) }); const [code, setCode] = useState<string>();
  return <Loaded query={query} title="Could not compare with billing">{(r) => { if (!r.canCompare) return <Nothing title={r.why ?? 'Nothing to compare'} />; const lines = r.members.flatMap((m) => m.differences.map((d, i) => ({ ...d, key: `${m.memberId}-${d.code}-${i}`, member: m.member, inFile: m.inFile }))).filter((d) => !code || d.code === code);
    return <>
      <Facts items={[['Contacts reported', r.totals.reported], ['Billed and submitted', r.totals.billedAndSent], ['Not billable', r.totals.notBillable], ['Differences', r.totals.differences]]} />
      {r.byCode.length > 1 && <div className="ss-list-toolbar"><Select allowClear aria-label="Difference" placeholder="Difference" value={code} onChange={setCode} popupMatchSelectWidth={false} options={r.byCode.map((c) => ({ value: c.code, label: `${c.label} (${c.count})` }))} /></div>}
      {r.totals.differences > 0 && <DataTable<(typeof lines)[number]> rowKey="key" dataSource={lines} opens={{ to: (d) => d.link.path }} scroll={{ x: 'max-content' }} pagination={{ pageSize: 25, hideOnSinglePage: true, showSizeChanger: false }} cards={['Date', 'Difference']} columns={[{ title: 'Member', key: 'm', render: (_, d) => <><b>{d.member}</b>{!d.inFile && <span className="bl-under">Not in this file</span>}</> }, { title: 'Date', key: 'd', render: (_, d) => <span className="bl-nowrap">{formatDate(d.date)}</span> }, { title: 'Difference', key: 'w', render: (_, d) => <><span className="bl-needs">{d.what}</span><span className="bl-under bl-wrap">{d.message}</span></> }]} />}
    </>; }}</Loaded>;
}

interface Listed { id: string; number: string; member_id: string; member: string; payer: string; plan_name?: string | null; member_number?: string | null; from?: string | null }
/** Coverage the file lists for members who have none on record with the plan. It covers nothing until a person adds it. */
export function ListedCoverage({ fileId }: { fileId: string }) {
  const { can } = useMeta(); const { message } = App.useApp(); const refresh = useExchangeRefresh(); const [picked, setPicked] = useState<string[]>([]); const [busy, setBusy] = useState(false); const query = useQuery({ queryKey: ['exchange', 'coverage', fileId], enabled: can('coverage.view'), queryFn: () => act<{ rows: Listed[]; hidden: number; may_add: boolean }>('list_plan_file_coverage', { file_id: fileId }) }); const d = query.data;
  if (!d || (!d.rows.length && !d.hidden)) return null;
  const add = async () => { setBusy(true); try { const r = await act<{ added: number; failed: Array<{ why: string }> }>('add_plan_file_coverage', { change_ids: picked }); if (r.failed.length) message.warning(`${r.added} added, ${r.failed.length} not: ${r.failed[0]!.why}`); else message.success(`Coverage added for ${count(r.added, 'member')}`); setPicked([]); refresh(true); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  return (
    <Section title="Coverage to add" count={d.rows.length + d.hidden} extra={d.may_add && <Button disabled={!picked.length} loading={busy} onClick={() => void add()}>Add coverage</Button>}>
      <DataTable<Listed> rowKey="id" dataSource={d.rows} scroll={{ x: 'max-content' }} opens={{ to: (r) => `/eligibility/changes/${r.id}` }} rowSelection={d.may_add ? { selectedRowKeys: picked, onChange: (k) => setPicked(k as string[]) } : undefined} pagination={{ pageSize: 25, hideOnSinglePage: true, showSizeChanger: false }} cards={['Plan', 'Member ID', 'Effective date']}
        columns={[{ title: 'Member', key: 'm', render: (_, r) => <b>{r.member}</b> }, { title: 'Plan', key: 'p', render: (_, r) => r.plan_name || r.payer }, { title: 'Member ID', key: 'n', render: (_, r) => r.member_number }, { title: 'Effective date', key: 'd', render: (_, r) => (r.from ? formatDate(r.from) : <Status tone="warn">Missing</Status>) }]} />
      {d.hidden > 0 && <p className="ss-quiet">{count(d.hidden, 'more member')} your role can’t open.</p>}
    </Section>
  );
}

const WHAT: Record<string, string> = { receipt: 'Receipt', screenshot: 'Screenshot', completed_template: 'Completed template', plan_answer: 'Plan’s answer', received_file: 'Received file' };
export const ProofList = ({ of }: { of: Proof[] }) => (of.length ? <ul className="exch-lines">{of.map((p) => <li key={p.document_id}><ProofLink id={p.document_id} label={p.name} /><span className="ss-quiet">{WHAT[p.what] ?? p.what}, {formatDate(p.on)}, {p.by}</span></li>)}</ul> : <p className="ss-quiet">None</p>);
export const PROOF_KINDS = '.pdf,.png,.jpg,.jpeg,.tif,.tiff,.csv,.xlsx,.txt';
export function AddProof({ view, onClose }: { view: FileView; onClose: () => void }) {
  const refresh = useExchangeRefresh(); const outbound = view.file.direction === 'outbound';
  return <FormDialog<{ what: string; file: ProofFile }> title="Add proof" ok="Add" initial={{ what: outbound ? 'receipt' : 'received_file' }} onClose={onClose} onSave={async (v) => { await act('add_plan_file_proof', { file_id: view.file.id, document_id: v.file.id, what: v.what }); refresh(); }}>
    <Form.Item name="what" label="Type" rules={[required('Type')]}><Choose options={(outbound ? ['receipt', 'screenshot', 'completed_template', 'plan_answer'] : ['received_file', 'screenshot']).map((value) => ({ value, label: WHAT[value]! }))} /></Form.Item><Form.Item name="file" label="File" rules={[required('File')]}><FileField accept={PROOF_KINDS} /></Form.Item>
  </FormDialog>;
}
const ANSWER: Record<Reply['answer'], ['good' | 'bad' | 'warn', string]> = { accepted: ['good', 'Accepted'], rejected: ['bad', 'Rejected'], correction: ['warn', 'Correction requested'] };
export const Answers = ({ of }: { of: Reply[] }) => <ul className="exch-lines">{of.map((r, i) => <li key={i}><Status tone={ANSWER[r.answer][0]}>{ANSWER[r.answer][1]}</Status><span className="ss-quiet">{[formatDate(r.on), r.reference, r.by].filter(Boolean).join(', ')}</span>{r.note && <span>{r.note}</span>}{r.document_id && <ProofLink id={r.document_id} label="Report" />}</li>)}</ul>;
