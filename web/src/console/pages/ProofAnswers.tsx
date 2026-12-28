// The answer bank: questions of security questionnaires, the answer a second person approved, and copying the chosen ones. Precedents: Vanta's and Loopio's answer libraries.
import { App, Button, Drawer, Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { count, formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Facts, MoreActions, Notice, Section, Status } from '../../ui/Page';
import { capi, errorText, useConsole, type ConsoleOption } from '../api';
import { Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import { nameOf, type Proof } from './ProofPage';

const ROOT = '/api/console/answers';
interface Answer { id: string; key: string | null; topic: string; question: string; owner_id: string | null; owner: string | null; answer: string | null; proofs: string[]; live: string[]; version: number; approved_at: string | null; approved_by_name: string | null; checked_on: string | null; again_on: string | null; due: boolean; draft: string | null; draft_proofs: string[]; draft_live: string[]; draft_state: 'none' | 'draft' | 'waiting'; draft_shipped: boolean; draft_by_name: string | null; draft_at: string | null }
interface Bank { topics: ConsoleOption[]; answers: Answer[] }
const ready = (a: Answer) => Boolean(a.answer) && !a.due;
function State({ a }: { a: Answer }) {
  if (a.answer) return a.due ? <Status tone="warn">Check again</Status> : <Status tone="good">Approved</Status>; if (a.draft_state === 'waiting') return <Status tone="info">Waits for approval</Status>;
  return a.draft ? <Status tone="warn">Not confirmed</Status> : <Status tone="none">No answer</Status>;
}
type Show = 'all' | 'ready' | 'due' | 'open';

export function AnswersTab({ proof, may, fresh, id, due, go }: { proof: Proof; may: boolean; fresh: boolean; id: string | null; due: boolean; go: (next: Record<string, string>) => void }) {
  const query = useConsole<Bank>(['answers'], ROOT); const { message } = App.useApp(); const [text, setText] = useState(''); const [show, setShow] = useState<Show>(due ? 'due' : 'all'); const [picked, setPicked] = useState<string[]>([]); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [byHand, setByHand] = useState<string | null>(null);
  const copy = async () => {
    setBusy(true); setProblem(null);
    try { const r = await capi<{ text: string; copied: number; left_out: string[] }>(`${ROOT}/copy`, { method: 'POST', json: { ids: picked } }); try { await navigator.clipboard.writeText(r.text); void message.success(`${count(r.copied, 'answer')} copied${r.left_out.length ? `, ${r.left_out.length} left out` : ''}`); setPicked([]); } catch { setByHand(r.text); } } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  return <QueryState query={query}>{(d) => {
    const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean); const one = d.answers.find((a) => a.id === id);
    const rows = d.answers.filter((a) => (show === 'all' || (show === 'ready' ? ready(a) : show === 'due' ? a.due : !a.answer)) && words.every((w) => `${a.question} ${a.answer ?? a.draft ?? ''} ${nameOf(d.topics, a.topic)}`.toLowerCase().includes(w)));
    return <>
      <Problem error={problem} />
      <div className="ss-list-toolbar"><Input.Search allowClear aria-label="Search answers" placeholder="Search" className="pc-filter-search" value={text} onChange={(e) => setText(e.target.value)} />
        <Choose<Show> view label="Show" value={show} onChange={setShow} options={[{ value: 'all', label: 'All' }, { value: 'ready', label: 'Approved' }, { value: 'due', label: 'Check again' }, { value: 'open', label: 'Not approved' }]} />
        {picked.length > 0 && <Button icon={<Icon name="copy" />} loading={busy} onClick={() => void copy()}>Copy answers ({picked.length})</Button>}</div>
      <DataTable<Answer> rowKey="id" pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['State', 'Owner', 'Checked']} dataSource={rows} opens={{ run: (a) => go({ id: a.id }) }} locale={{ emptyText: 'No questions found' }}
        rowSelection={{ selectedRowKeys: picked, preserveSelectedRowKeys: true, onChange: (keys) => setPicked(keys.map(String)), getCheckboxProps: (a) => ({ disabled: !ready(a), 'aria-label': `Choose “${a.question}”` } as object) }} columns={[
          { title: 'Question', render: (_, a) => <div className="pc-wrap"><strong>{a.question}</strong><div className="pc-quiet">{nameOf(d.topics, a.topic)}</div></div> }, { title: 'State', render: (_, a) => <State a={a} /> }, { title: 'Owner', render: (_, a) => a.owner ?? 'Nobody' }, { title: 'Checked', render: (_, a) => (a.checked_on ? <>{formatDate(a.checked_on)}<div className="pc-quiet">Again {formatDate(a.again_on)}</div></> : 'Never') },
        ]} />
      {fresh && may && <Edit bank={d} proof={proof} a={null} onClose={() => go({})} />}{one && <Record key={one.id} a={one} bank={d} proof={proof} may={may} onClose={() => go({})} />}
      <Modal open={byHand !== null} title="Copy the answers" onCancel={() => setByHand(null)} footer={<Button onClick={() => setByHand(null)}>Close</Button>}><p>The browser did not allow copying. Select the text and copy it.</p><Input.TextArea readOnly aria-label="Answers" value={byHand ?? ''} autoSize={{ minRows: 6, maxRows: 16 }} onFocus={(e) => e.target.select()} /></Modal>
    </>;
  }}</QueryState>;
}

const Proofs = ({ ids, live, proof }: { ids: string[]; live: string[]; proof: Proof }) => <>{!ids.length && !live.length ? 'None' : <ul className="pc-plain">{proof.documents.filter((x) => ids.includes(x.id)).map((x) => <li key={x.id}><Link to={`/console/proof?id=${x.id}`}>{x.title}</Link></li>)}{proof.live.filter((x) => live.includes(x.key)).map((x) => <li key={x.key}><Link to={x.to}>{x.title}</Link></li>)}</ul>}</>;
function Record({ a, bank, proof, may, onClose }: { a: Answer; bank: Bank; proof: Proof; may: boolean; onClose: () => void }) {
  const query = useConsole<{ versions: Array<{ version: number; question: string; answer: string; written_by_name: string | null; approved_by_name: string | null; approved_at: string }> }>(['answers', a.id, 'versions'], `${ROOT}/${a.id}/versions`); const [edit, setEdit] = useState(false); const [away, setAway] = useState(false); const { save, busy, problem } = useSave();
  if (edit) return <Edit bank={bank} proof={proof} a={a} onClose={() => setEdit(false)} />; const waiting = a.draft_state === 'waiting';
  return (
    <Drawer open size={640} title={a.question} onClose={onClose} extra={may && <MoreActions items={[]}>{!waiting && <Button onClick={() => setAway(true)}>Remove</Button>}{a.answer && <Button loading={busy && !away} onClick={() => void save(`${ROOT}/${a.id}/checked`, 'POST', {}, 'Checked')}>Still right</Button>}{!waiting && <Button type="primary" onClick={() => setEdit(true)}>Edit</Button>}</MoreActions>}>
      {!away && <Problem error={problem} />}
      <Notice of={[a.due && { tone: 'warn', title: 'Look at this answer again', why: 'It cannot be copied until somebody has checked it.' }, waiting && { tone: 'info', title: 'A second Operator has to approve the new answer', action: <Link to="/console/approvals">Open Approvals</Link> }]} />
      {a.answer && <Section title="Answer"><p className="pc-text">{a.answer}</p><Facts items={[['Approved', `${a.approved_by_name}, ${formatDate(a.approved_at)}`], ['Checked', formatDate(a.checked_on)], ['Check again', formatDate(a.again_on)], ['Proof', <Proofs key="p" ids={a.proofs} live={a.live} proof={proof} />]]} /></Section>}
      {a.draft && <Section title={a.answer ? 'New answer, not approved' : 'Draft'} extra={<Status tone="warn">Not confirmed</Status>}><p className="pc-text">{a.draft}</p><Facts items={[['Written by', a.draft_shipped ? 'SupportSync, from what the product does' : `${a.draft_by_name}, ${formatDate(a.draft_at)}`], ['Proof', <Proofs key="p" ids={a.draft_proofs} live={a.draft_live} proof={proof} />]]} /></Section>}
      {!a.answer && !a.draft && <p>No answer yet.</p>}<Facts items={[['Topic', nameOf(bank.topics, a.topic)], ['Owner', a.owner ?? 'Nobody']]} />
      <QueryState query={query}>{({ versions }) => (versions.length > 1 ? <Section title="Earlier answers"><ul className="pc-links">{versions.slice(1).map((v) => <li key={v.version}><p className="pc-text">{v.answer}</p><div className="pc-quiet">Version {v.version}, approved by {v.approved_by_name}, {formatDate(v.approved_at)}</div></li>)}</ul></Section> : null)}</QueryState>
      <Modal open={away} title="Remove this question?" onCancel={() => setAway(false)} footer={<><Button onClick={() => setAway(false)}>Cancel</Button><Button type="primary" danger loading={busy} onClick={() => void save(`${ROOT}/${a.id}`, 'DELETE', undefined, 'Question removed').then((ok) => { if (ok) onClose(); })}>Remove</Button></>}><Problem error={problem} />It is no longer in the list and cannot be copied.</Modal>
    </Drawer>
  );
}

interface Values { topic: string; question: string; text: string | null; owner_id: string | null; proofs: string[]; live: string[] }
function Edit({ bank, proof, a, onClose }: { bank: Bank; proof: Proof; a: Answer | null; onClose: () => void }) {
  const [form] = Form.useForm<Values>(); const { save, busy, problem } = useSave(); const text = Form.useWatch('text', form) ?? a?.draft ?? a?.answer ?? ''; const drafted = Boolean(a?.draft);
  const send = async (ask: boolean) => { let v: Values; try { v = await form.validateFields(); } catch { return; } if (await save(a ? `${ROOT}/${a.id}` : ROOT, a ? 'PUT' : 'POST', { ...v, text: v.text || null, owner_id: v.owner_id ?? null, ask }, ask ? 'Sent for approval' : 'Draft saved')) onClose(); };
  return (
    <Drawer open size={640} title={a ? 'Edit answer' : 'New question'} onClose={onClose} footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={() => void send(false)}>Save draft</Button><Button type="primary" loading={busy} disabled={!text.trim()} onClick={() => void send(true)}>Ask for approval</Button></div>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" requiredMark={false} initialValues={a ? { topic: a.topic, question: a.question, text: a.draft ?? a.answer, owner_id: proof.operators.find((o) => o.value === a.owner_id)?.value, proofs: (drafted ? a.draft_proofs : a.proofs).filter((p) => proof.documents.some((x) => x.id === p)), live: drafted ? a.draft_live : a.live } : { proofs: [], live: [] }}>
        <Form.Item name="topic" label="Topic" rules={[{ required: true, message: 'Topic is required.' }]}><Select options={bank.topics} showSearch={searchBox(8)} placeholder="Select" /></Form.Item>
        <Form.Item name="question" label="Question" rules={[{ required: true, whitespace: true, message: 'Question is required.' }]}><Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} maxLength={400} /></Form.Item>
        <Form.Item name="text" label="Answer" extra="Only what is true today and can be shown"><Input.TextArea autoSize={{ minRows: 4, maxRows: 16 }} maxLength={3000} /></Form.Item>
        <Form.Item name="proofs" label="Documents"><Select mode="multiple" options={proof.documents.map((x) => ({ value: x.id, label: x.title }))} showSearch={searchBox(proof.documents.length)} placeholder="None" /></Form.Item>
        <Form.Item name="live" label="Shown by the console"><Select mode="multiple" options={proof.live.map((x) => ({ value: x.key, label: x.title }))} showSearch={searchBox(proof.live.length)} placeholder="None" /></Form.Item>
        <Form.Item name="owner_id" label="Owner" extra="Looks at it again every 6 months"><Select allowClear options={proof.operators} showSearch={searchBox(proof.operators.length)} placeholder="Nobody" /></Form.Item>
      </Form>
    </Drawer>
  );
}
