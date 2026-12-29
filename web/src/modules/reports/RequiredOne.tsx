// One required report being prepared: the figures from signed records, the text around them, and what is left to do. Precedent: a section in Workiva.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal, Select, Skeleton } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { agencyToday, formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { download } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { Columns, Facts, Head, MoreActions, Nothing, Notice, Page, Side, Stages } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { useAiButtons } from '../ai/WriteWithAi';
import { Spark } from '../assistant/Panel';
import { AiButton } from '../ai/AiButton';
import { act } from '../cards/data';
import { errorText, fetchBytes, saveBytes } from '../documents/api';
import { ProofFields, ProofLink, type ProofFile } from '../planforms/ProofFields';
import { FiguredText, plainText, type Counts } from './Figured';
import { Sheet } from './Frame';
import { StateTag, type Rule, type State } from './Required';
import '../../styles/ai.css';
import '../../styles/required.css';

interface Text { text: string; by_ai?: boolean; by?: string; at?: string }
interface One {
  id: string; report: Rule; period: string; due: string; status: 'open' | 'in_review' | 'approved' | 'sent'; state: State; texts: Record<string, Text>; figures: { rows: Array<{ key: string; label: string; now: number; before: number | null }>; now_label: string; before_label: string | null; at: string } | null;
  todo: Array<{ key: string; text: string; who: string | null; path: string | null; step: 'open' | 'write' | 'format' }>; asked_by: string | null; asked_at: string | null; decided_by: string | null; decided_at: string | null; return_note: string | null; sent: { on: string; how: string; proof: string | null; proof_id: string | null; by: string } | null; /** The fixed PDF of the approved version. */ copy_id: string | null; /** Format of the file it is submitted in, if the receiver asks for one. */ file: 'csv' | 'xlsx' | null; can_edit: boolean; can_approve: boolean; can_send: boolean;
}
const HOW = [{ value: 'portal', label: 'Portal' }, { value: 'secure_email', label: 'Secure email' }, { value: 'mail', label: 'Mail' }, { value: 'fax', label: 'Fax' }, { value: 'other', label: 'Other' }];
type Step = 'approve' | 'return' | 'sent' | 'format' | 'preview' | { figure: string; label: string };

const AT = { open: 0, in_review: 1, approved: 2, sent: 3 };
const TITLE = { return: 'Return report', format: 'Record the confirmed format', sent: 'Record as sent' };
const nameOf = (d: One) => `${d.report.name}${d.period ? `, ${d.period}` : ''}`;

export function RequiredReportPage() {
  const { id = '' } = useParams(); const [params] = useSearchParams(); const { message } = App.useApp(); const phone = useSize() === 'phone'; const [form] = Form.useForm(); const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['reports', 'required', id], queryFn: () => act<One>('get_required_report', { id }) }); const [step, setStep] = useState<Step | null>(params.get('preview') ? 'preview' : null); const saving = useRef(new Set<Promise<unknown>>());
  const d = q.data; const counts = useMemo<Counts>(() => Object.fromEntries((d?.figures?.rows ?? []).map((r) => [r.key, { label: r.label, now: r.now, before: r.before }])), [d?.figures]); const back = { to: '/reports?view=required', label: 'Required reports' };
  if (q.error) return <Page open className="rp-page"><Head title="Required report" back={back} /><Nothing title="Could not load the report" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{(q.error as Error).message}</Nothing></Page>;
  if (!d) return <Page open className="rp-page"><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  const settled = () => Promise.all([...saving.current]);
  const run = async (name: string, input: Record<string, unknown>, said: string) => { setBusy(true); try { await settled(); await act(name, { id, ...input }); void message.success(said); setStep(null); form.resetFields(); await q.refetch(); } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); } };
  const track = (p: Promise<unknown>) => { saving.current.add(p); void p.finally(() => saving.current.delete(p)); };
  const write = (key: string) => { const el = document.getElementById(`rq-${key}`); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); el?.querySelector<HTMLElement>('[contenteditable=true]')?.focus({ preventScroll: true }); };
  const pdf = async () => { const f = await fetchBytes(`/api/documents/${d.copy_id}/content`); saveBytes(f.data, f.type, f.name); };
  const send = (v: { note?: string; sent_on?: string; how?: string; reference?: string; proof?: ProofFile }) => void (step === 'return' ? run('decide_required_report', { approve: false, note: v.note }, 'Report returned') : step === 'format' ? run('confirm_required_report_format', { note: v.note }, 'Format recorded') : run('record_required_report_sent', { sent_on: v.sent_on, how: v.how, reference: v.reference ?? null, proof_document_id: v.proof?.id ?? null }, 'Recorded as sent'));
  const asks = typeof step === 'string' && step in TITLE ? (step as keyof typeof TITLE) : null; const over = d.due < agencyToday() && d.status !== 'sent';
  const todo = d.todo.length > 0 && <ul className="rq-todo">{d.todo.map((t) => <li key={t.key}><div>{t.key.startsWith('section:') ? `Empty section: ${t.text.replace(/ is empty$/, '')}` : t.text}{t.who && <span>{t.who}</span>}</div>{t.path ? <Link to={t.path} className="rq-open">Open</Link> : d.can_edit && (t.key.startsWith('check:') ? null : t.step === 'write' ? <Button type="link" size="small" onClick={() => write(t.key.split(':')[1]!)}>Write</Button> : <Button type="link" data-saves size="small" onClick={() => setStep('format')}>Record</Button>)}</li>)}</ul>;
  return (
    <Page open className="rp-page">
      <Head title={nameOf(d)} status={<StateTag s={d.state} />} tab="Required report" back={back} about={`For ${d.report.goes_to}. Due ${formatDate(d.due)}${over ? ', overdue' : ''}${d.report.confirmed ? '' : '. The date is not confirmed'}.`} actions={<>
        <MoreActions items={[]}><Button onClick={() => void settled().then(() => q.refetch()).then(() => setStep('preview'))}>Preview</Button>{d.copy_id && <Button icon={<Icon name="download" />} onClick={() => void pdf().catch((x) => message.error(errorText(x)))}>Download PDF</Button>}{d.file && ['approved', 'sent'].includes(d.status) && <Button icon={<Icon name="download" />} onClick={() => void download(`/api/reports/required/${id}/file`, {}).catch((x) => message.error(errorText(x)))}>{d.file === 'csv' ? 'Download CSV file' : 'Download Excel file'}</Button>}{d.can_approve && <Button onClick={() => setStep('return')}>Return</Button>}</MoreActions>
        {d.can_edit && !d.todo.some((t) => t.key.startsWith('section:')) && <Button type={d.todo.length ? 'default' : 'primary'} loading={busy} onClick={() => void run('send_required_report_for_approval', {}, 'Sent for approval')}>Send for approval</Button>}{d.can_approve && <Button type="primary" onClick={() => setStep('approve')}>Approve</Button>}{d.can_send && <Button type="primary" onClick={() => setStep('sent')}>Record as sent</Button>}</>} />
      <Notice of={[d.return_note && d.status === 'open' && { tone: 'warn', title: `Returned by ${d.decided_by ?? 'the approver'}`, why: d.return_note }]} />
      <Stages label="Steps of the report" at={AT[d.status]} items={[{ key: 'write', label: 'Prepare' }, { key: 'approve', label: 'Approve' }, { key: 'send', label: 'Send' }]} />
      <Columns side={<>
        {!phone && todo && <Side title="To finish">{todo}</Side>}
        <Side title="About"><Facts items={[['Owner', d.report.owner ?? 'No owner'], d.report.edition && ['Guide and edition', d.report.edition], d.report.source && ['Source', d.report.source], d.asked_by && d.status !== 'open' && ['Prepared by', d.asked_by], d.decided_by && ['approved', 'sent'].includes(d.status) && ['Approved by', <>{d.decided_by}{d.decided_at && `, ${formatDateTime(d.decided_at)}`}</>],
          d.sent && ['Sent', <>{formatDate(d.sent.on)}{`, ${HOW.find((h) => h.value === d.sent!.how)?.label ?? 'other'}, by ${d.sent.by}`}</>], d.sent && ['Proof', <>{d.sent.proof} {d.sent.proof_id && <ProofLink id={d.sent.proof_id} label="File" />}</>]]} /></Side>
      </>}>
        {phone && todo && <Sheet title="To finish">{todo}</Sheet>}
        {d.figures && <Sheet title="Figures" extra={<span className="ai-note">From signed records, {formatDateTime(d.figures.at)}</span>}><Figures d={d} onOpen={(figure, label) => setStep({ figure, label })} /></Sheet>}
        {d.report.sections.map((s) => <Part key={s.key} id={d.id} name={s.label} section={s.key} fromFigures={s.ai === 'figures' && Boolean(d.figures)} saved={d.texts[s.key]} counts={counts} editable={d.can_edit} track={track} onSaved={() => void q.refetch()} />)}
      </Columns>
      <Modal open={step === 'approve'} title={`Approve ${nameOf(d)}?`} okText="Approve" confirmLoading={busy} onCancel={() => setStep(null)} onOk={() => void run('decide_required_report', { approve: true }, 'Report approved')}>The figures and the text no longer change after approval.</Modal>
      <Modal open={Boolean(asks)} title={asks ? TITLE[asks] : ''} okText={asks === 'return' ? 'Return' : 'Save'} confirmLoading={busy} onCancel={() => setStep(null)} onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} layout="vertical" preserve={false} onFinish={send}>
          {asks === 'sent' ? <><Form.Item name="sent_on" label="Date sent" rules={[{ required: true, message: 'Date sent is required.' }]}><DateInput what="Date sent" max="today" /></Form.Item><Form.Item name="how" label="Sent by" rules={[{ required: true, message: 'Sent by is required.' }]}><Select options={HOW} showSearch={false} /></Form.Item><ProofFields max={300} /></>
            : <Form.Item name="note" label={asks === 'format' ? 'Confirmation details' : 'Reason'} rules={[{ required: true, whitespace: true, min: asks === 'format' ? 5 : 3, message: asks === 'format' ? 'Confirmed by is required.' : 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item>}
        </Form>
      </Modal>
      {typeof step === 'object' && step && <FigureList id={id} figure={step.figure} label={step.label} onClose={() => setStep(null)} />}
      {step === 'preview' && <Preview d={d} counts={counts} onClose={() => setStep(null)} />}
    </Page>
  );
}

function Figures({ d, onOpen }: { d: One; onOpen?: (key: string, label: string) => void }) {
  const f = d.figures!; const n = (x: number) => formatNumber(x);
  return <table className="rq-figures"><thead><tr><th aria-label="Figure" /><th>{f.now_label}</th>{f.before_label && <th>{f.before_label}</th>}</tr></thead><tbody>{f.rows.map((r) => <tr key={r.key}><td>{r.label}</td><td>{onOpen && r.now > 0 ? <Button type="link" aria-label={`${r.label}: ${n(r.now)}`} onClick={() => onOpen(r.key, r.label)}>{n(r.now)}</Button> : n(r.now)}</td>{f.before_label && <td>{n(r.before ?? 0)}</td>}</tr>)}</tbody></table>;
}

type How = 'write' | 'shorter' | 'again';
function Part({ id, section, name, fromFigures, saved, counts, editable, track, onSaved }: { id: string; section: string; name: string; fromFigures: boolean; saved?: Text; counts: Counts; editable: boolean; track: (p: Promise<unknown>) => void; onSaved: () => void }) {
  const { message } = App.useApp(); const buttons = useAiButtons() && editable; const [text, setText] = useState(saved?.text ?? ''); const [ai, setAi] = useState(Boolean(saved?.by_ai)); const [words, setWords] = useState<string | null>(null); const [busy, setBusy] = useState<How | null>(null); const timer = useRef<number | undefined>(undefined);
  const store = (t: string, byAi: boolean) => { const p = act('save_required_report_text', { id, section, text: t, by_ai: byAi }).then(onSaved).catch((e: unknown) => { void message.error(e instanceof Error ? e.message : 'Could not save.'); }); track(p); };
  const type = (t: string) => { setText(t); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => store(t, ai), 900); }; useEffect(() => () => window.clearTimeout(timer.current), []);
  const run = async (how: How) => { const mine = how === 'write' ? text : words ?? ''; setBusy(how); window.clearTimeout(timer.current); try { const r = await act<{ text: string }>('write_report_section', { id, section, words: how === 'write' || words !== null ? plainText(mine, counts) : '', how, before: how === 'write' ? null : text }); if (how === 'write') setWords(mine); setText(r.text); setAi(true); store(r.text, true); } catch (e) { void message.error(e instanceof Error ? e.message : 'The AI could not write this.'); } finally { setBusy(null); } };
  const undo = () => { const t = words ?? ''; setText(t); setAi(false); setWords(null); store(t, false); }; const empty = !text.trim();
  return (
    <div id={`rq-${section}`} className="rq-part"><Sheet title={name} extra={buttons && !ai ? <AiButton size="small" loading={busy === 'write'} disabled={empty && !fromFigures} hint={empty && !fromFigures ? 'Enter or dictate a few words first' : undefined} onClick={() => void run('write')}>Write with AI</AiButton> : null}>
      <FiguredText value={text} counts={counts} label={name} readOnly={!editable} onChange={type} />
      {ai && editable && <div className="ai-write-line"><span className="ai-spark"><Spark /></span><span>Written with AI.{/\{\{/.test(text) ? ' Shaded numbers come from the table and change with it.' : ' Check it before you send it.'}</span>{buttons && <><Button type="link" size="small" loading={busy === 'again'} disabled={busy !== null} onClick={() => void run('again')}>Try again</Button><Button type="link" size="small" disabled={busy !== null} onClick={undo}>Undo</Button></>}</div>}
    </Sheet></div>
  );
}

function FigureList({ id, figure, label, onClose }: { id: string; figure: string; label: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['reports', 'required', id, figure], queryFn: () => act<{ rows: Array<{ id: string; name: string; detail: string | null; path: string }> }>('list_required_report_figure', { id, figure }) });
  return <Modal open title={label} footer={null} onCancel={onClose}>{q.error ? <Nothing title="Could not load the list" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{(q.error as Error).message}</Nothing> : !q.data ? <Skeleton active /> : !q.data.rows.length ? <Nothing title="No records you can open" /> : <ul className="rq-todo">{q.data.rows.map((r) => <li key={r.id}><Link to={r.path}>{r.name}</Link>{r.detail && <span>{/^\d{4}-/.test(r.detail) ? formatDate(r.detail) : r.detail}</span>}</li>)}</ul>}</Modal>;
}

function Preview({ d, counts, onClose }: { d: One; counts: Counts; onClose: () => void }) {
  const { meta } = useMeta(); const print = () => { const w = window.open('', '_blank', 'width=860,height=1000'); const page = document.getElementById('rq-print'); if (!w || !page) return; w.document.title = d.report.name; const css = w.document.createElement('style'); css.textContent = 'body{font:14px/1.6 Inter,Arial,sans-serif;margin:48px;color:#111}h1{font-size:22px;margin:0}h2{font-size:16px;margin:24px 0 8px}p{white-space:pre-wrap}table{width:100%;border-collapse:collapse}th,td{padding:8px;border-bottom:1px solid #ccc;text-align:right}td:first-child,th:first-child{text-align:left}'; w.document.head.append(css); w.document.body.append(w.document.importNode(page, true)); w.focus(); w.print(); }; /* own: the print window is a blank document without the style sheet, so its ink and rules are written here */
  return (
    <Modal open width={860} title="Preview" onCancel={onClose} footer={[<Button key="c" onClick={onClose}>Close</Button>, <Button key="p" onClick={print}>Print</Button>]}>
      <article id="rq-print" className="rq-page"><h1>{d.report.name}</h1><p>{meta.agency.legal_name ?? meta.agency.name}{d.period ? ` · ${d.period}` : ''} · For {d.report.goes_to}{d.status === 'open' || d.status === 'in_review' ? ' · DRAFT' : ''}</p>{d.figures && <><h2>Figures</h2><Figures d={d} /></>}{d.report.sections.map((s) => <section key={s.key}><h2>{s.label}</h2><p>{plainText(d.texts[s.key]?.text ?? '', counts) || 'Empty'}</p></section>)}</article>
    </Modal>
  );
}
