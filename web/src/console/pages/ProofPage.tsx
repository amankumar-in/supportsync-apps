// Proof that data is protected: the documents with their dates, what the console proves by itself, and the approved answers to security questionnaires.
// Precedents: Vanta's document center, SafeBase (who may receive what).
import { Button, Drawer, Form, Input, Select, Upload } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { count, formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { ListViews } from '../../ui/ListBar';
import { Facts, MoreActions, Page, Section, type Tone } from '../../ui/Page';
import { capi, cdownload, errorText, useConsole, useOperator, type ConsoleOption } from '../api';
import { ListCard, PageHead, Problem, QueryState, Status } from '../bits';
import { DayInput } from '../DayInput';
import { ReasonModal } from '../ReasonModal';
import { useSave } from '../useSave';
import { AnswersTab } from './ProofAnswers';

const ROOT = '/api/console/proof';
interface Doc { id: string; kind: string; title: string; note: string | null; owner_id: string | null; owner: string | null; share: string; giver_id: string | null; giver: string | null; version: number | null; version_id: string | null; file: string | null; link: string | null; dated_on: string | null; valid_until: string | null; days_left: number | null }
export interface Live { key: string; title: string; state: 'good' | 'warn' | 'bad' | 'none'; words: string; to: string }
export interface Proof { today: string; kinds: ConsoleOption[]; shares: ConsoleOption[]; operators: ConsoleOption[]; documents: Doc[]; live: Live[] }
interface Version { id: string; version: number; file: string | null; link: string | null; dated_on: string; valid_until: string | null; note: string | null; added_by_name: string; added_at: string }
export const nameOf = (list: ConsoleOption[], value: string) => list.find((x) => x.value === value)?.label ?? value;
const TONE: Record<Live['state'], Tone> = { good: 'good', warn: 'warn', bad: 'bad', none: 'none' };
function Until({ d }: { d: Doc }) {
  if (d.version === null) return <Status tone="warn">No file yet</Status>; if (!d.valid_until || d.days_left === null) return <>No end</>;
  return d.days_left < 0 ? <Status tone="bad">Ended {formatDate(d.valid_until)}</Status> : d.days_left <= 90 ? <Status tone="warn">{d.days_left === 0 ? 'Ends today' : `Ends in ${count(d.days_left, 'day')}`}</Status> : <>{formatDate(d.valid_until)}</>;
}

export function ProofPage() {
  const me = useOperator().data; const [params, setParams] = useSearchParams(); const tab = params.get('tab') === 'answers' ? 'answers' : 'documents';
  if (me?.scopeAgencyId) return <Page cards sheet><PageHead title="Proof and answers" /><p>Your Operator account is limited to one agency. This page belongs to all of them.</p></Page>;
  return <Body may={me?.keys.includes('operations.manage') ?? false} tab={tab} params={params} go={(next) => setParams({ ...(tab === 'answers' ? { tab } : {}), ...next }, { replace: true })} pick={(t) => setParams(t === 'answers' ? { tab: t } : {}, { replace: true })} />;
}

function Body({ may, tab, params, go, pick }: { may: boolean; tab: 'documents' | 'answers'; params: URLSearchParams; go: (next: Record<string, string>) => void; pick: (tab: string) => void }) {
  const query = useConsole<Proof>(['proof'], ROOT); const id = params.get('id'); const fresh = params.get('new') === '1';
  return (
    <Page cards sheet>
      <PageHead title="Proof and answers" actions={may && <Button type="primary" icon={<Icon name="plus" />} onClick={() => go({ new: '1' })}>{tab === 'answers' ? 'New question' : 'New document'}</Button>} />
      <QueryState query={query}>{(d) => { const one = d.documents.find((x) => x.id === id); return <>
          <ListViews label="Proof and answers" items={[{ key: 'documents', label: 'Documents', count: d.documents.length }, { key: 'answers', label: 'Answers' }].map((v) => ({ ...v, on: tab === v.key, onPick: () => pick(v.key) }))} />
          {tab === 'documents' ? <>
            <ListCard><DataTable<Doc> rowKey="id" pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Valid until', 'Owner', 'Given to']} dataSource={d.documents} opens={{ run: (x) => go({ id: x.id }) }} locale={{ emptyText: 'No documents yet' }} columns={[
              { title: 'Document', render: (_, x) => <div className="pc-wrap"><strong>{x.title}</strong><div className="pc-quiet">{nameOf(d.kinds, x.kind)}</div></div> }, { title: 'Valid until', render: (_, x) => <Until d={x} /> }, { title: 'Date', render: (_, x) => (x.dated_on ? formatDate(x.dated_on) : '') },
              { title: 'Owner', render: (_, x) => x.owner ?? 'Nobody' }, { title: 'Given to', render: (_, x) => <>{nameOf(d.shares, x.share)}{x.giver && <div className="pc-quiet">By {x.giver}</div>}</> },
            ]} /></ListCard>
            <Section title="What the console shows by itself">
              <DataTable<Live> rowKey="key" pagination={false} opens={null} cards={['Now']} dataSource={d.live} columns={[{ title: 'Proof', render: (_, l) => <Link to={l.to}>{l.title}</Link> }, { title: 'Now', render: (_, l) => <Status tone={TONE[l.state]}>{l.words}</Status> }]} />
            </Section>
            {fresh && may && <Edit d={d} doc={null} onClose={() => go({})} onSaved={(x) => go({ id: x })} />}{one && <Record key={one.id} doc={one} d={d} may={may} onClose={() => go({})} />}
          </> : <AnswersTab proof={d} may={may} fresh={fresh} id={id} due={params.get('show') === 'due'} go={go} />}
      </>; }}</QueryState>
    </Page>
  );
}

interface Values { kind: string; title: string; note: string | null; owner_id: string; share: string; giver_id: string | null }
function Edit({ d, doc, onClose, onSaved }: { d: Proof; doc: Doc | null; onClose: () => void; onSaved: (id: string) => void }) {
  const [form] = Form.useForm<Values>(); const { save, busy, problem } = useSave(); const share = Form.useWatch('share', form) ?? doc?.share ?? 'internal'; const known = (id: string | null | undefined) => d.operators.find((o) => o.value === id)?.value;
  const submit = async (v: Values) => { const r = await save<{ id: string }>(doc ? `${ROOT}/${doc.id}` : ROOT, doc ? 'PUT' : 'POST', { ...v, giver_id: v.giver_id ?? null }, 'Document saved'); if (r) onSaved(r.id); }; const people = <Select options={d.operators} showSearch={searchBox(d.operators.length)} placeholder="Select" />;
  return (
    <Drawer open size={640} title={doc ? 'Edit document' : 'New document'} onClose={onClose} footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save document</Button></div>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" requiredMark={false} initialValues={doc ? { ...doc, owner_id: known(doc.owner_id), giver_id: known(doc.giver_id) } : { share: 'internal' }} onFinish={(v) => void submit(v)}>
        <Form.Item name="kind" label="Kind" rules={[{ required: true, message: 'Kind is required.' }]}><Select options={d.kinds} showSearch={searchBox(10)} placeholder="Select" /></Form.Item>
        <Form.Item name="title" label="Title" rules={[{ required: true, whitespace: true, message: 'Title is required.' }]}><Input maxLength={160} /></Form.Item>
        <Form.Item name="owner_id" label="Owner" extra="Hears 90, 60, 30, 14 and 7 days before it ends" rules={[{ required: true, message: 'Owner is required.' }]}>{people}</Form.Item>
        <Form.Item name="share" label="Who outside may have it"><Choose options={d.shares} /></Form.Item>
        {share !== 'internal' && <Form.Item name="giver_id" label="Who gives it out" rules={[{ required: true, message: 'Who gives it out is required.' }]}>{people}</Form.Item>}
        <Form.Item name="note" label="Note"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={1000} /></Form.Item>
      </Form>
    </Drawer>
  );
}

function Record({ doc: x, d, may, onClose }: { doc: Doc; d: Proof; may: boolean; onClose: () => void }) {
  const query = useConsole<{ versions: Version[] }>(['proof', x.id, 'versions'], `${ROOT}/${x.id}/versions`); const [mode, setMode] = useState<'edit' | 'version' | 'archive' | null>(null); const [failed, setFailed] = useState<string | null>(null); const { save, busy, problem, clear } = useSave();
  const get = (v: Version) => { setFailed(null); void cdownload(`${ROOT}/${x.id}/versions/${v.id}/file`, undefined, v.file ?? 'document').catch((e) => setFailed(errorText(e))); };
  if (mode === 'edit') return <Edit d={d} doc={x} onClose={() => setMode(null)} onSaved={() => setMode(null)} />; if (mode === 'version') return <NewVersion doc={x} today={d.today} onClose={() => setMode(null)} />;
  return (
    <Drawer open size={640} title={x.title} onClose={onClose} extra={may && <MoreActions items={[]}><Button onClick={() => { clear(); setMode('archive'); }}>Archive</Button><Button onClick={() => setMode('edit')}>Edit</Button><Button type="primary" onClick={() => setMode('version')}>New version</Button></MoreActions>}>
      <Problem error={failed} />
      <Facts items={[['Kind', nameOf(d.kinds, x.kind)], ['Valid until', <Until key="u" d={x} />], ['Owner', x.owner ?? 'Nobody'], ['Who outside may have it', nameOf(d.shares, x.share)], x.giver && ['Who gives it out', x.giver], x.note && ['Note', x.note]]} />
      <Section title="Versions"><QueryState query={query}>{({ versions }) => (versions.length ? <ul className="pc-links">{versions.map((v) => <li key={v.id} className="pc-link-row"><div><strong>Version {v.version}, {formatDate(v.dated_on)}</strong><div className="pc-quiet">{[v.valid_until && `Until ${formatDate(v.valid_until)}`, `${v.added_by_name}, ${formatDate(v.added_at)}`, v.note].filter(Boolean).join(', ')}</div></div>
        {v.link ? <a href={v.link} target={v.link.startsWith('/') ? undefined : '_blank'} rel="noopener noreferrer">Open</a> : <Button size="small" icon={<Icon name="download" />} aria-label={`Download version ${v.version}`} onClick={() => get(v)}>Download</Button>}</li>)}</ul> : <p>No file yet.</p>)}</QueryState></Section>
      {mode === 'archive' && <ReasonModal title="Archive the document" act="Archive" busy={busy} error={problem} onClose={() => setMode(null)} onSend={(reason) => void save(`${ROOT}/${x.id}/archive`, 'POST', { reason }, 'Document archived').then((ok) => { if (ok) onClose(); })} />}
    </Drawer>
  );
}

interface VersionValues { link?: string; dated_on: string; valid_until?: string | null; note?: string }
function NewVersion({ doc, today, onClose }: { doc: Doc; today: string; onClose: () => void }) {
  const client = useQueryClient(); const [form] = Form.useForm<VersionValues>(); const [by, setBy] = useState<'file' | 'link'>('file'); const [file, setFile] = useState<File | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const submit = async (v: VersionValues) => {
    if (by === 'file' && !file) { setProblem('Choose a file.'); return; } setBusy(true); setProblem(null);
    try {
      if (by === 'link') await capi(`${ROOT}/${doc.id}/link`, { method: 'POST', json: { ...v, valid_until: v.valid_until ?? null } });
      // The fields stand before the file: the server reads them while the file still comes in.
      else { const body = new FormData(); body.append('dated_on', v.dated_on); if (v.valid_until) body.append('valid_until', v.valid_until); if (v.note) body.append('note', v.note); body.append('file', file!, file!.name); await capi(`${ROOT}/${doc.id}/file`, { method: 'POST', body }); }
      await client.invalidateQueries({ queryKey: ['console'] }); onClose();
    } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Drawer open size={640} title={`New version of ${doc.title}`} onClose={onClose} footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Add version</Button></div>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" requiredMark={false} disabled={busy} initialValues={{ dated_on: today }} onFinish={(v) => void submit(v)}>
        <Form.Item label="What it is"><Choose label="What it is" value={by} onChange={setBy} options={[{ value: 'file', label: 'File' }, { value: 'link', label: 'Link' }]} /></Form.Item>
        {by === 'file' ? <Form.Item label="File"><Upload.Dragger multiple={false} showUploadList={false} beforeUpload={(f) => { setFile(f as unknown as File); setProblem(null); return false; }}><p>{file ? file.name : 'Choose or drop the file'}</p></Upload.Dragger></Form.Item>
          : <Form.Item name="link" label="Link" rules={[{ required: true, whitespace: true, message: 'Link is required.' }]}><Input type="url" maxLength={500} placeholder="https://" /></Form.Item>}
        <div className="pc-two"><Form.Item name="dated_on" label="Date of the document" rules={[{ required: true, message: 'Date is required.' }]}><DayInput /></Form.Item><Form.Item name="valid_until" label="Valid until" extra="Leave empty if it has no end"><DayInput /></Form.Item></div>
        <Form.Item name="note" label="What changed"><Input maxLength={500} /></Form.Item>
      </Form>
    </Drawer>
  );
}
