// National code tables, kept by edition. Each release is loaded as its own edition with the date it takes effect; an earlier edition is never changed, so an old
// payment still reads with the wording in force when it was paid. Below them the national coding edits, which an agency loads from the published quarterly files.
import { useQuery } from '@tanstack/react-query';
import { Button, Form, Input, Select, Upload } from 'antd';
import { useEffect, useState } from 'react';
import { Icon } from '../../ui/Icon';
import { formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Head, Nothing, Notice, Page, Section, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { billingPost, useBilling } from './data';
import { useDone } from './memberShared';
import { count, FormDialog, Loaded, LoadError, paths, readFileText, required } from './shared';
import { None, SetupPage } from './setupShared';

interface EditionRow { id: string; edition: string; effective_from: string; source: string | null; license_reference: string | null; row_count: number; loaded_by_name: string | null; loaded_at: string; starts_later: boolean }
interface SetRow { key: string; label: string; about: string; fixed: boolean; license: string | null; /** Comes with the product, a new edition each year. */ built_in: number; in_force: { edition: string; effective_from: string | null; rows: number } | null; editions: EditionRow[] }
interface Tables { can_load: boolean; can_hide: boolean; sets: SetRow[] }
interface LoadResult { loaded: boolean; rows: number; problems: string[]; added: number; reworded: number; dropped: number; compared_with: string }
interface Found { edition: string | null; as_of: string; count: number; codes: Array<{ code: string; description: string; ended: boolean; hidden: boolean }> }
interface Release { id: string; kind: 'pairs' | 'limits'; edition: string; effective_on: string; rows: number; left_out: number; loaded_by_name: string | null; loaded_at: string }
interface Releases { releases: Release[]; codes: string[]; shared: boolean; can_load: boolean }
const KIND = { pairs: 'Codes not billed together', limits: 'Most units in a day' };
const useTables = () => useBilling<Tables>(['code-sets'], '/code-sets');

export function SetupCodeTables() {
  const q = useTables();
  return (
    <SetupPage title="Code tables">
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load code tables" /> : (
        <DataTable<SetRow> opens={{ to: (r) => paths.setupAt('tables', r.key) }} rowKey="key" loading={q.isLoading} dataSource={q.data?.sets ?? []} pagination={false} scroll={{ x: 'max-content' }} cards={['Edition in use', 'From', 'Codes']}
          columns={[
            { title: 'Table', key: 't', render: (_, r) => <span className="bl-needs"><b>{r.label}</b><span className="bl-under">{r.about}</span></span> },
            { title: 'Edition in use', key: 'e', render: (_, r) => <span className="bl-row">{r.in_force ? r.in_force.edition : r.built_in ? 'Built-in list' : <None>Not loaded</None>}{r.editions.some((e) => e.starts_later) && <Status tone="info">Next one loaded</Status>}{r.license && !r.editions.length && <Status tone="none">Needs a license</Status>}</span> },
            { title: 'From', key: 'f', render: (_, r) => formatDate(r.in_force?.effective_from) },
            { title: 'Codes', key: 'n', align: 'right', render: (_, r) => (r.in_force?.rows ?? r.built_in ?? 0).toLocaleString() },
          ]} />
      )}
      <CodingEdits />
    </SetupPage>
  );
}

const CODE = /^[A-Z0-9]\d{3}[A-Z0-9]$/;
const isoDay = (v: string) => { const t = v.trim(); let m = /^(\d{4})(\d{2})(\d{2})$/.exec(t); if (m) return `${m[1]}-${m[2]}-${m[3]}`; m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t); return m ? `${m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}` : /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null; };
/** The published files are far larger than an agency needs: only rows with its own codes leave this computer, the rest is counted. */
export function readRelease(kind: Release['kind'], text: string, codes: string[]) {
  const own = new Set(codes); let left_out = 0; const pairs: Array<{ code1: string; code2: string; effective_on: string; deleted_on: string | null; modifier_ok: boolean }> = []; const limits: Array<{ code: string; units: number }> = [];
  for (const line of text.split(/\r?\n/)) {
    const c = line.split(line.includes('\t') ? '\t' : ',').map((x) => x.trim().replace(/^"|"$/g, '')); if (!CODE.test(c[0] ?? '')) continue;
    if (kind === 'limits') { if (!/^\d+$/.test(c[1] ?? '')) continue; if (own.has(c[0]!)) limits.push({ code: c[0]!, units: Number(c[1]) }); else left_out += 1; continue; }
    const from = isoDay(c[3] ?? ''); if (!CODE.test(c[1] ?? '') || !from || !/^[01]$/.test(c[5] ?? '')) continue;
    if (own.has(c[0]!) && own.has(c[1]!)) pairs.push({ code1: c[0]!, code2: c[1]!, effective_on: from, deleted_on: isoDay(c[4] ?? ''), modifier_ok: c[5] === '1' }); else left_out += 1;
  }
  return { pairs, limits, left_out };
}

function CodingEdits() {
  const q = useQuery({ queryKey: ['billing', 'coding-releases'], queryFn: () => act<Releases>('list_coding_releases', {}) }); const done = useDone(); const [loading, setLoading] = useState(false); const [file, setFile] = useState<{ name: string; text: string } | null>(null); const d = q.data;
  return (
    <Section title="National coding edits" extra={d?.can_load && <Button size="small" onClick={() => { setFile(null); setLoading(true); }}>Load release</Button>}>
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load coding edits" /> : (
        <DataTable<Release> opens={null} rowKey="id" loading={q.isLoading} dataSource={d?.releases ?? []} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Kind', 'From', 'Rows']} locale={{ emptyText: <Nothing title="No releases loaded">{d?.shared ? 'The edits that SupportSync loaded for all agencies are used.' : 'Charges aren’t checked against national coding edits until they’re loaded.'}</Nothing> }}
          columns={[{ title: 'Release', key: 'e', render: (_, r) => <b>{r.edition}</b> }, { title: 'Kind', key: 'k', render: (_, r) => KIND[r.kind] }, { title: 'From', key: 'f', render: (_, r) => formatDate(r.effective_on) }, { title: 'Rows', key: 'n', align: 'right', render: (_, r) => r.rows.toLocaleString() }, { title: 'For codes not in use', key: 'l', align: 'right', render: (_, r) => r.left_out.toLocaleString() }, { title: 'Loaded', key: 'w', render: (_, r) => `${formatDateTime(r.loaded_at)}${r.loaded_by_name ? ` by ${r.loaded_by_name}` : ''}` }]} />
      )}
      {loading && d && <FormDialog<{ kind: Release['kind']; edition: string; effective_on: string }> title="Load coding edits" ok="Load release" about="The files that CMS publishes each quarter. Only rows with codes from your service codes are kept." initial={{ kind: 'pairs' }} onClose={() => setLoading(false)}
        onSave={async (v) => { if (!file) throw new Error('Choose the file.'); const read = readRelease(v.kind, file.text, d.codes); const n = v.kind === 'pairs' ? read.pairs.length : read.limits.length; if (!n) throw new Error(read.left_out ? 'None of the codes in this file is in your service codes.' : 'No rows could be read. Choose the published file, saved as CSV or text.'); await done(act<{ rows: number }>('load_coding_release', { ...v, edition: v.edition.trim(), left_out: read.left_out, pairs: read.pairs, limits: read.limits }), (r) => `${count(r.rows, 'row')} loaded`); }}>
        <Form.Item name="kind" label="File contents" rules={[required('File contents')]}><Choose options={[{ value: 'pairs', label: KIND.pairs }, { value: 'limits', label: KIND.limits }]} /></Form.Item>
        <div className="bl-form-row"><Form.Item name="edition" label="Release" rules={[required('Release')]}><Input maxLength={80} placeholder="2027 quarter 1" /></Form.Item><Form.Item name="effective_on" label="Effective from" rules={[required('Effective from')]}><DateInput /></Form.Item></div>
        <Form.Item label="File" required><Upload accept=".csv,.txt,.tsv" maxCount={1} showUploadList={false} beforeUpload={(f) => { void readFileText(f).then((text) => setFile({ name: f.name, text })); return false; }}><Button>{file?.name ?? 'Choose file'}</Button></Upload></Form.Item>
      </FormDialog>}
    </Section>
  );
}

export function CodeTablePage({ id }: { id: string }) {
  const q = useTables(); const [loading, setLoading] = useState(false); const back = { to: paths.setupAt('tables'), label: 'Code tables' }; const set = q.data?.sets.find((s) => s.key === id);
  if (!set) return <Page><Head title="Code table" back={back} />{q.isLoading ? null : q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load code tables" /> : <Nothing title="There is no such code table" />}</Page>;
  return (
    <SetupPage title={set.label} back={back} about={set.about} actions={q.data!.can_load && !set.fixed && <Button type="primary" onClick={() => setLoading(true)}>Load edition</Button>}>
      <Notice of={[set.license && !set.editions.length && { tone: 'info', title: 'This list needs a license', why: set.license }]} />
      {!set.fixed && <Section title="Editions">
        <DataTable<EditionRow> opens={null} rowKey="id" dataSource={set.editions} pagination={false} scroll={{ x: 'max-content' }} cards={['From', 'Codes', 'Source']} locale={{ emptyText: <Nothing title="No editions loaded">{set.built_in ? `The built-in list with ${count(set.built_in, 'code')} is used.` : undefined}</Nothing> }}
          columns={[
            { title: 'Edition', key: 'e', render: (_, e) => <span className="bl-row"><b>{e.edition}</b>{e.starts_later ? <Status tone="info">Starts later</Status> : set.in_force?.edition === e.edition ? <Status tone="good">In use</Status> : null}</span> }, { title: 'From', key: 'f', render: (_, e) => formatDate(e.effective_from) }, { title: 'Codes', key: 'n', align: 'right', render: (_, e) => e.row_count.toLocaleString() },
            { title: 'Source', key: 's', render: (_, e) => <span className="bl-needs">{e.source || <None>Not recorded</None>}{e.license_reference && <span className="bl-under">License {e.license_reference}</span>}</span> }, { title: 'Loaded', key: 'l', render: (_, e) => `${formatDate(e.loaded_at)}${e.loaded_by_name ? ` by ${e.loaded_by_name}` : ''}` },
          ]} />
      </Section>}
      <Codes set={set} canHide={q.data!.can_hide} />
      {loading && <LoadEdition set={set} onClose={() => setLoading(false)} />}
    </SetupPage>
  );
}

function Codes({ set, canHide }: { set: SetRow; canHide: boolean }) {
  const done = useDone(); const [show, setShow] = useState<'all' | 'hidden'>('all'); const [text, setText] = useState(''); const [q, setQ] = useState(''); const [on, setOn] = useState<string | null>(null); useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(t); }, [text]);
  const search = new URLSearchParams(); if (q) search.set('q', q); if (on) search.set('on', on); search.set('show', show); const found = useBilling<Found>(['code-sets', set.key, q, on ?? '', show], `/code-sets/${set.key}/codes?${search}`, { keep: true });
  const hide = canHide ? (c: Found['codes'][number]) => void done(act('hide_code', { set: set.key, code: c.code, hidden: !c.hidden }), c.hidden ? `${c.code} shown` : `${c.code} hidden`).catch(() => undefined) : undefined; const ask = set.fixed && show === 'all' && q.length < 2;
  return (
    <Section title="Codes">
      <div className="ss-list-toolbar"><Input allowClear className="bl-search" prefix={<Icon name="search" />} placeholder="Code or description" aria-label="Find a code" value={text} onChange={(e) => setText(e.target.value)} /><label className="bl-row">As of<DateInput className="bl-filter" value={on ?? undefined} onChange={(d) => setOn((d as string | null) ?? null)} /></label><Select aria-label="Codes shown" value={show} onChange={setShow} options={[{ value: 'all', label: 'All codes' }, { value: 'hidden', label: 'Hidden codes' }]} /></div>
      <Loaded query={found} rows={5}>{(f) => (f.codes.length ? <><CodeWordsList codes={f.codes} onHide={hide} /><p className="ss-quiet">{f.count > f.codes.length ? `The first ${f.codes.length} of ${f.count.toLocaleString()}. Search to find the others.` : count(f.count, 'code')}</p></> : <Nothing title={ask ? 'Search for a code or description' : show === 'hidden' ? 'No hidden codes' : q ? 'No codes match' : 'No codes on this date'} />)}</Loaded>
    </Section>
  );
}
export const CodeWordsList = <C extends { code: string; description: string; ended?: boolean; hidden?: boolean }>({ codes, onHide }: { codes: C[]; onHide?: (c: C) => void }) => <dl className="bl-code-list l-m0">{codes.map((c) => <div key={c.code}><dt className="bl-code">{c.code}</dt><dd>{c.description}{c.ended && <span className="ss-quiet"> (ended)</span>}{onHide ? <Button size="small" type="link" aria-label={`${c.hidden ? 'Show' : 'Hide'} ${c.code}`} onClick={() => onHide(c)}>{c.hidden ? 'Show' : 'Hide'}</Button> : c.hidden && <span className="ss-quiet"> (hidden)</span>}</dd></div>)}</dl>;

function LoadEdition({ set, onClose }: { set: SetRow; onClose: () => void }) {
  const done = useDone(); const [check, setCheck] = useState<LoadResult | null>(null); interface Edition { edition: string; effective_from: string; source?: string; license_reference?: string; text: string } const ready = check && !check.problems.length && check.rows > 0;
  const send = (v: Edition, preview: boolean) => billingPost<LoadResult>('/code-sets', { set: set.key, edition: v.edition, effective_from: v.effective_from, source: v.source || null, license_reference: v.license_reference || null, text: v.text, preview });
  return (
    <FormDialog<Edition> wide title="Load edition" ok={ready ? 'Load edition' : 'Check the list'} onClose={onClose} onSave={async (v) => { if (ready) { await done(send(v, false), (r) => `${count(r.rows, 'code')} loaded`); return undefined; } setCheck(await send(v, true)); return 'stay'; }}>
      {(form) => <div onInput={() => setCheck(null)}>
        <div className="bl-form-row"><Form.Item name="edition" label="Edition" rules={[required('Edition')]}><Input maxLength={120} placeholder="July 2027 release" /></Form.Item><Form.Item name="effective_from" label="Effective from" rules={[required('Effective from')]}><DateInput /></Form.Item></div>
        <Form.Item name="source" label="Source"><Input maxLength={300} placeholder="Publisher and release" /></Form.Item>
        {set.license && <Form.Item name="license_reference" label="License" rules={[required('License')]}><Input maxLength={300} placeholder="Agreement or order number and date" /></Form.Item>}
        <Form.Item name="text" label="Codes" rules={[required('Codes')]} extra="One code per line: code, description, and optional first and last day, separated by commas or tabs."><Input.TextArea className="bl-code" autoSize={{ minRows: 5, maxRows: 10 }} /></Form.Item>
        <Upload accept=".csv,.txt,.tsv" maxCount={1} showUploadList={false} beforeUpload={(f) => { void readFileText(f).then((t) => { form.setFieldsValue({ text: t }); setCheck(null); }); return false; }}><Button>Choose file</Button></Upload>
        {check && (check.problems.length ? <Notice of={[{ tone: 'bad', title: `${count(check.problems.length, 'line')} cannot be read`, why: check.problems.slice(0, 8).join(' ') }]} /> : <p className="bl-worked" role="status"><b>{count(check.rows, 'code')}</b><span>Compared with {check.compared_with}: {check.added.toLocaleString()} new, {check.reworded.toLocaleString()} reworded, {check.dropped.toLocaleString()} no longer listed.{check.dropped ? ' Claims cannot use those from the first day of this edition.' : ''}</span></p>)}
      </div>}
    </FormDialog>
  );
}
