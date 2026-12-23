// One required report being prepared: the figures from signed records, the text around them, and what is left to do. The owner approved the picture.
import { ArrowLeftOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Form, Input, Modal, Select, Typography } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { Spark } from '../assistant/Panel';
import { useAiButtons } from '../ai/WriteWithAi';
import { act } from '../cards/data';
import { FiguredText, plainText, type Counts } from './Figured';
import { StateTag, type Rule, type State } from './Required';
import '../../styles/ai.css';
import '../../styles/required.css';

interface Text { text: string; by_ai?: boolean; by?: string; at?: string }
interface One {
  id: string; report: Rule; period: string; due: string; status: 'open' | 'in_review' | 'approved' | 'sent'; state: State; texts: Record<string, Text>; figures: { rows: Array<{ key: string; label: string; now: number; before: number | null }>; now_label: string; before_label: string | null; at: string } | null;
  todo: Array<{ key: string; text: string; who: string | null; path: string | null; step: 'open' | 'write' | 'format' }>; asked_by: string | null; asked_at: string | null; decided_by: string | null; decided_at: string | null; return_note: string | null; sent: { on: string; how: string; proof: string; by: string } | null; can_edit: boolean; can_approve: boolean; can_send: boolean;
}
const HOW = [{ value: 'portal', label: 'Portal' }, { value: 'secure_email', label: 'Secure email' }, { value: 'mail', label: 'Mail' }, { value: 'fax', label: 'Fax' }, { value: 'other', label: 'Other' }];
type Step = 'approve' | 'return' | 'sent' | 'format' | 'preview' | { figure: string; label: string };

export function RequiredReportPage() {
  const { id = '' } = useParams(); const [params] = useSearchParams(); const { message } = App.useApp(); const q = useQuery({ queryKey: ['reports', 'required', id], queryFn: () => act<One>('get_required_report', { id }) }); const [step, setStep] = useState<Step | null>(params.get('preview') ? 'preview' : null); const [busy, setBusy] = useState(false); const [form] = Form.useForm(); const saving = useRef(new Set<Promise<unknown>>());
  const d = q.data; const counts = useMemo<Counts>(() => Object.fromEntries((d?.figures?.rows ?? []).map((r) => [r.key, { label: r.label, now: r.now, before: r.before }])), [d?.figures]);
  if (q.error) return <div className="ss-page"><Alert type="error" showIcon title="Report could not be loaded." description={(q.error as Error).message} action={<Button size="small" onClick={() => void q.refetch()}>Retry</Button>} /></div>; if (!d) return <div className="ss-page" aria-busy="true" />;
  const run = async (name: string, input: Record<string, unknown>, said: string) => { setBusy(true); try { await Promise.all([...saving.current]); await act(name, { id, ...input }); void message.success(said); setStep(null); form.resetFields(); await q.refetch(); } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); } };
  const track = (p: Promise<unknown>) => { saving.current.add(p); void p.finally(() => saving.current.delete(p)); };
  const name = `${d.report.name}${d.period ? `, ${d.period}` : ''}`; const write = (key: string) => { const el = document.getElementById(`rq-${key}`); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); el?.querySelector<HTMLElement>('[contenteditable=true]')?.focus({ preventScroll: true }); };
  return (
    <div className="ss-page">
      <header className="ss-page-head"><div><span className="rq-kind"><Link to="/reports/required" aria-label="Back to required reports"><ArrowLeftOutlined /></Link> Required report · {d.report.goes_to}</span><Typography.Title level={3} className="ss-page-title">{name} <StateTag s={d.state} /></Typography.Title><Typography.Text type="secondary">Due {formatDate(d.due)}{d.report.owner_id ? ` · Owner: ${(d.report as Rule & { owner?: string }).owner ?? ''}` : ''}{d.asked_by ? ` · Prepared by ${d.asked_by}` : ''}{d.decided_by && d.status !== 'open' ? ` · Approved by ${d.decided_by}` : ''}</Typography.Text></div>
        <div className="ai-review-act"><Button onClick={() => { void Promise.all([...saving.current]).then(() => q.refetch()).then(() => setStep('preview')); }}>Preview</Button>{d.can_edit && <Button type="primary" loading={busy} onClick={() => void run('send_required_report_for_approval', {}, 'Sent for approval')}>Send for approval</Button>}{d.can_approve && <><Button onClick={() => setStep('return')}>Return</Button><Button type="primary" onClick={() => setStep('approve')}>Approve</Button></>}{d.can_send && <Button type="primary" onClick={() => setStep('sent')}>Record as sent</Button>}</div></header>
      {d.return_note && d.status === 'open' && <Alert className="ss-gap-bottom" type="warning" showIcon title={`Returned by ${d.decided_by ?? ''}`} description={d.return_note} />}
      {d.sent && <Alert className="ss-gap-bottom" type="info" showIcon title={`Sent ${formatDate(d.sent.on)} by ${d.sent.by}`} description={`${HOW.find((h) => h.value === d.sent!.how)?.label ?? ''} · ${d.sent.proof}`} />}
      <div className={d.todo.length ? 'rq-cols' : undefined}>
        <div className="rq-main">
          {d.figures && <Card size="small" title="Figures" extra={<span className="ai-note">From signed records, {formatDateTime(d.figures.at)}</span>}><Figures d={d} onOpen={(figure, label) => setStep({ figure, label })} /></Card>}
          {d.report.sections.map((s) => <Section key={s.key} id={d.id} name={s.label} section={s.key} fromFigures={s.ai === 'figures' && Boolean(d.figures)} saved={d.texts[s.key]} counts={counts} editable={d.can_edit} track={track} onSaved={() => void q.refetch()} />)}
        </div>
        {d.todo.length > 0 && <Card size="small" className="rq-side" title="To finish"><ul className="rq-todo">{d.todo.map((t) => <li key={t.key}><div>{t.text}{t.who && <span>{t.who}</span>}</div>{t.path ? <Link to={t.path}><Button size="small">Open</Button></Link> : t.step === 'write' ? d.can_edit && <Button size="small" onClick={() => write(t.key.split(':')[1]!)}>Write</Button> : d.can_edit && <Button size="small" onClick={() => setStep('format')}>Record</Button>}</li>)}</ul></Card>}
      </div>
      <Modal open={step === 'approve'} title={`Approve ${name}?`} okText="Approve" confirmLoading={busy} onCancel={() => setStep(null)} onOk={() => void run('decide_required_report', { approve: true }, 'Report approved')}>The figures and the text no longer change after approval.</Modal>
      <Modal open={step === 'return' || step === 'format' || step === 'sent'} title={step === 'return' ? 'Return report' : step === 'format' ? 'Record the confirmed format' : 'Record as sent'} okText={step === 'return' ? 'Return' : 'Save'} confirmLoading={busy} onCancel={() => setStep(null)} onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} layout="vertical" requiredMark={false} preserve={false} onFinish={(v) => void (step === 'return' ? run('decide_required_report', { approve: false, note: v.note }, 'Report returned') : step === 'format' ? run('confirm_required_report_format', { note: v.note }, 'Saved') : run('record_required_report_sent', v, 'Recorded as sent'))}>
          {step === 'sent' ? <><Form.Item name="sent_on" label="Date sent" rules={[{ required: true, message: 'Date sent is required.' }]}><DateInput /></Form.Item><Form.Item name="how" label="Method" rules={[{ required: true, message: 'Method is required.' }]}><Select options={HOW} /></Form.Item><Form.Item name="proof" label="Confirmation" rules={[{ required: true, whitespace: true, min: 2, message: 'Confirmation is required.' }]}><Input maxLength={300} placeholder="Confirmation number, or who received it" /></Form.Item></>
            : <Form.Item name="note" label={step === 'format' ? 'Who confirmed it, when and how' : 'Reason'} rules={[{ required: true, whitespace: true, min: step === 'format' ? 5 : 3, message: 'This is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item>}
        </Form>
      </Modal>
      {typeof step === 'object' && step && <FigureList id={id} figure={step.figure} label={step.label} onClose={() => setStep(null)} />}
      {step === 'preview' && <Preview d={d} counts={counts} onClose={() => setStep(null)} />}
    </div>
  );
}

function Figures({ d, onOpen }: { d: One; onOpen?: (key: string, label: string) => void }) {
  const f = d.figures!; return <table className="rq-figures"><thead><tr><th aria-label="Figure" /><th>{f.now_label}</th>{f.before_label && <th>{f.before_label}</th>}</tr></thead><tbody>{f.rows.map((r) => <tr key={r.key}><td>{r.label}</td><td>{onOpen ? <Button type="link" onClick={() => onOpen(r.key, r.label)}>{r.now.toLocaleString('en-US')}</Button> : r.now.toLocaleString('en-US')}</td>{f.before_label && <td>{(r.before ?? 0).toLocaleString('en-US')}</td>}</tr>)}</tbody></table>;
}

type How = 'write' | 'shorter' | 'again';
function Section({ id, section, name, fromFigures, saved, counts, editable, track, onSaved }: { id: string; section: string; name: string; fromFigures: boolean; saved?: Text; counts: Counts; editable: boolean; track: (p: Promise<unknown>) => void; onSaved: () => void }) {
  const { message } = App.useApp(); const buttons = useAiButtons() && editable; const [text, setText] = useState(saved?.text ?? ''); const [ai, setAi] = useState(Boolean(saved?.by_ai)); const [words, setWords] = useState<string | null>(null); const [busy, setBusy] = useState<How | null>(null); const timer = useRef<number | undefined>(undefined);
  const store = (t: string, byAi: boolean) => { const p = act('save_required_report_text', { id, section, text: t, by_ai: byAi }).then(onSaved).catch((e: unknown) => { void message.error(e instanceof Error ? e.message : 'Could not save.'); }); track(p); };
  const type = (t: string) => { setText(t); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => store(t, ai), 900); }; useEffect(() => () => window.clearTimeout(timer.current), []);
  const run = async (how: How) => { const mine = how === 'write' ? text : words ?? ''; setBusy(how); window.clearTimeout(timer.current); try { const r = await act<{ text: string }>('write_report_section', { id, section, words: how === 'write' || words !== null ? plainText(mine, counts) : '', how, before: how === 'write' ? null : text }); if (how === 'write') setWords(mine); setText(r.text); setAi(true); store(r.text, true); } catch (e) { void message.error(e instanceof Error ? e.message : 'The AI could not write this.'); } finally { setBusy(null); } };
  const undo = () => { const t = words ?? ''; setText(t); setAi(false); setWords(null); store(t, false); }; const empty = !text.trim();
  return (
    <Card size="small" id={`rq-${section}`} title={name} extra={buttons && !ai ? <Button size="small" icon={<Spark />} loading={busy === 'write'} disabled={empty && !fromFigures} title={empty && !fromFigures ? 'Write or say a few words first' : undefined} onClick={() => void run('write')}>Write with AI</Button> : null}>
      <FiguredText value={text} counts={counts} label={name} readOnly={!editable} onChange={type} />
      {ai && editable && <div className="ai-write-line"><span className="ai-spark"><Spark /></span><span>Written with AI.{/\{\{/.test(text) ? ' Shaded numbers come from the table and change with it.' : ' Check it before you send it.'}</span>{buttons && <><Button type="link" size="small" loading={busy === 'again'} disabled={busy !== null} onClick={() => void run('again')}>Try again</Button><Button type="link" size="small" disabled={busy !== null} onClick={undo}>Undo</Button></>}</div>}
    </Card>
  );
}

function FigureList({ id, figure, label, onClose }: { id: string; figure: string; label: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['reports', 'required', id, figure], queryFn: () => act<{ rows: Array<{ id: string; name: string; detail: string | null; path: string }> }>('list_required_report_figure', { id, figure }) });
  return <Modal open title={label} footer={null} onCancel={onClose}>{q.error ? <Alert type="error" showIcon title={(q.error as Error).message} /> : !q.data ? <div aria-busy="true" /> : !q.data.rows.length ? <Typography.Text type="secondary">No records you can open</Typography.Text> : <ul className="rq-todo">{q.data.rows.map((r) => <li key={r.id}><Link to={r.path}>{r.name}</Link>{r.detail && <span>{/^\d{4}-/.test(r.detail) ? formatDate(r.detail) : r.detail}</span>}</li>)}</ul>}</Modal>;
}

function Preview({ d, counts, onClose }: { d: One; counts: Counts; onClose: () => void }) {
  const { meta } = useMeta(); const print = () => { const w = window.open('', '_blank', 'width=860,height=1000'); const page = document.getElementById('rq-print'); if (!w || !page) return; w.document.title = d.report.name; const css = w.document.createElement('style'); css.textContent = 'body{font:14px/1.6 Inter,Arial,sans-serif;margin:48px;color:#111}h1{font-size:22px;margin:0}h2{font-size:16px;margin:24px 0 8px}p{white-space:pre-wrap}table{width:100%;border-collapse:collapse}th,td{padding:8px;border-bottom:1px solid #ccc;text-align:right}td:first-child,th:first-child{text-align:left}'; w.document.head.append(css); w.document.body.append(w.document.importNode(page, true)); w.focus(); w.print(); };
  return (
    <Modal open width={860} title="Preview" onCancel={onClose} footer={[<Button key="c" onClick={onClose}>Close</Button>, <Button key="p" type="primary" onClick={print}>Print or save as PDF</Button>]}>
      <article id="rq-print" className="rq-page"><h1>{d.report.name}</h1><p>{meta.agency.legal_name ?? meta.agency.name}{d.period ? ` · ${d.period}` : ''} · For {d.report.goes_to}{d.status === 'open' || d.status === 'in_review' ? ' · DRAFT' : ''}</p>{d.figures && <><h2>Figures</h2><Figures d={d} /></>}{d.report.sections.map((s) => <section key={s.key}><h2>{s.label}</h2><p>{plainText(d.texts[s.key]?.text ?? '', counts) || 'Empty'}</p></section>)}</article>
    </Modal>
  );
}
