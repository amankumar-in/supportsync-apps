// A plan form, completed on the plan's own PDF. The pages are the plan's blank; each control sits where the plan put
// it. Controls prefilled from verified records are locked and say where they came from; a control left blank says why
// and links to the record to fix; the rest are typed or ticked here. Signature lines are never filled. Beside the form:
// what is still needed, then the steps to the plan's confirmation (finalize, send, confirm) and the version history.
// Precedent: fill-on-the-document form completion (Adobe Acrobat Fill & Sign, DocuSign prefilled forms).
import { useAssistantAnswers } from '../assistant/filled';
import { CheckCircleFilled, ExclamationCircleFilled, FileDoneOutlined, PrinterOutlined, SendOutlined, SignatureOutlined, UploadOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Descriptions, Form, Input, Modal, Progress, Radio, Segmented, Select, Skeleton, Space, Steps, Tag, Timeline, Tooltip, Typography, Upload } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs, { type Dayjs } from 'dayjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { formatDate, formatDateTime, agencyDay } from '../../lib/format';
import { UserInput, DateInput } from '../../platform/FieldInput';
import { useMeta } from '../../lib/meta';
import { errorText, fetchBytes, saveBytes, uploadFile } from '../documents/api';
import { PdfPages, type PageInfo } from '../documents/PdfPages';
import '../../styles/documents.css';
import '../../styles/planforms.css';
import { acknowledgeForm, bringInCarePlan, startSigning, cancelForm, clearFormHold, correctForm, decideFormReview, finalizeForm, requestFormReview, withdrawFormReview, getForm, getStatement, ROUTES, saveEntries, sendForm, rejectForm, setBillingReadiness, STATUS, type ControlState, type PlanFormView, type Todo } from './api';
import { dateFormats } from '../../lib/dates-input';
import { DocumentPage, penReason, useDocumentPen } from '../../ui/document/pen';
import { Back } from '../../ui/Page';

type Dialog = null | 'finalize' | 'send' | 'confirm' | 'reject' | 'billing' | 'correct' | 'cancel' | 'review' | 'return' | { hold: string };
const clean = (label: string) => label.replace(/\*/g, '').replace(/:\s*$/, '').trim();
const TIED: Record<string, string> = { SUD_PART2: 'substance use disorder treatment information', HOUSING: 'housing information' };
const STEP = { draft: 0, finalized: 1, sent: 2, acknowledged: 3, superseded: 1, cancelled: 0, rejected: 3 } as const;
const CLINICAL = { pending: 'Pending review', approved: 'Approved', returned: 'Returned' } as const;
const BILLING = { ready: 'Ready', not_ready: 'Not ready' } as const;
const ACCEPTANCE = { not_submitted: 'Not submitted', submitted: 'Submitted, no answer recorded', received: 'Received by the plan', rejected: 'Rejected by the plan' } as const;

export function PlanFormPage() {
  const { id = '' } = useParams();
  const { message } = App.useApp();
  const { picklist, can, meta } = useMeta();
  const relationships = (picklist('relationship')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: ['plan-form', id], queryFn: () => getForm(id), refetchOnWindowFocus: true });
  const pen = useDocumentPen('plan_form', id, Boolean(q.data?.status === 'draft' && q.data.can.edit && q.data.review?.status !== 'pending'), q.refetch, null);
  const blank = useQuery({ queryKey: ['plan-form-blank', id], queryFn: async () => (await fetchBytes(`/api/plan-forms/${id}/blank`)).data, staleTime: Infinity, enabled: Boolean(q.data) });
  const statement = useQuery({ queryKey: ['plan-form-statement'], queryFn: getStatement, staleTime: Infinity });
  const v = q.data;

  // What the person has typed or ticked since the last save. Typing does not redraw the pages.
  const text = useRef<Record<string, string>>({});
  const [checks, setChecks] = useState<Record<string, string>>({});
  const pending = useRef<{ text: Record<string, string>; checks: Record<string, string> }>({ text: {}, checks: {} });
  const timer = useRef<number | null>(null);
  const [saveState, setSaveState] = useState<'saved' | 'unsaved' | 'saving' | 'failed'>('saved');
  // A phone opens the form at twice its width so the boxes are large enough to read and tap.
  const [zoom, setZoom] = useState(() => (window.innerWidth < 768 ? 2 : 1));
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [form] = Form.useForm();
  const [signed, setSigned] = useState<{ id: string; name: string } | null>(null);
  // Text boxes keep their own typing; after values are placed from elsewhere they are drawn afresh.
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!v) return;
    const next: Record<string, string> = {};
    for (const c of v.controls) if (c.type === 'check' && c.checked && c.on && c.mode === 'entry') next[c.name] = c.on;
    setChecks((current) => ({ ...next, ...Object.fromEntries(Object.entries(current).filter(([name]) => name in pending.current.checks)) }));
  }, [v]);

  const flush = useCallback(async () => {
    if (timer.current) { window.clearTimeout(timer.current); timer.current = null; }
    const body = pending.current;
    if (!Object.keys(body.text).length && !Object.keys(body.checks).length) return true;
    pending.current = { text: {}, checks: {} };
    setSaveState('saving');
    try {
      queryClient.setQueryData(['plan-form', id], await saveEntries(id, body));
      setSaveState(Object.keys(pending.current.text).length || Object.keys(pending.current.checks).length ? 'unsaved' : 'saved');
      setProblem(null);
      return true;
    } catch (e) {
      // What could not be saved stays on the screen and is offered again with the next change.
      pending.current = { text: { ...body.text, ...pending.current.text }, checks: { ...body.checks, ...pending.current.checks } };
      setSaveState('failed'); setProblem(errorText(e));
      return false;
    }
  }, [id, queryClient]);
  const queue = useCallback(() => {
    setSaveState('unsaved');
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 1200);
  }, [flush]);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (Object.keys(pending.current.text).length || Object.keys(pending.current.checks).length) event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const byPage = useMemo(() => {
    const map = new Map<number, ControlState[]>();
    for (const c of v?.controls ?? []) map.set(c.page, [...(map.get(c.page) ?? []), c]);
    return map;
  }, [v?.controls]);
  const editable = Boolean(v?.can.edit) && !v?.refusal && !pen.reading;
  const needed = useMemo(() => new Set((v?.todo ?? []).map((t) => t.control)), [v?.todo]);

  const written = useAssistantAnswers('plan_form', v?.status === 'draft' ? id : undefined, String(version));
  const goTo = (control: string) => { setFocus(control); document.querySelector(`[data-control="${CSS.escape(control)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
  // The answers the assistant wrote, one after the other in reading order.
  const toCheck = (v?.controls ?? []).filter((c) => written.has(c.name) && (c.type !== 'check' || c.on === checks[c.name])).sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x).map((c) => c.key);
  const review = () => { const next = toCheck[(toCheck.indexOf(focus ?? '') + 1) % toCheck.length]; if (next) goTo(next); };
  const reviewing = useRef(false); const [searchParams] = useSearchParams(); const asked = searchParams.get('review') === '1' && toCheck.length > 0 && Boolean(blank.data);
  useEffect(() => { if (!asked || reviewing.current) return undefined; reviewing.current = true; const t = setTimeout(() => goTo(toCheck[0]!), 900); return () => clearTimeout(t); }); // Once, when the pages are drawn.
  // A task for blank required answers opens its page.
  const jumped = useRef(false); const atPage = Number(searchParams.get('page')) || 0; const drawn = Boolean(blank.data);
  useEffect(() => { if (jumped.current || !atPage || !drawn || !v) return undefined; const first = v.todo.find((t) => t.page === atPage)?.control ?? v.controls.find((c) => c.page === atPage)?.key; if (!first) return undefined; jumped.current = true; const t = setTimeout(() => goTo(first), 900); return () => clearTimeout(t); });
  const overlay = useCallback((page: PageInfo) => (byPage.get(page.number) ?? []).map((c) => {
    const box = { x: c.x, y: page.height - c.y - c.h, width: c.w, height: c.h };
    const name = clean(c.label) || c.name;
    const on = `${focus === c.key ? ' is-focus' : ''}${written.has(c.name) && (c.type !== 'check' || c.on === checks[c.name]) ? ' is-assistant' : ''}`;
    if (c.mode === 'never') {
      return <foreignObject key={c.key} {...box}><Tooltip title={c.why}><div className="pf-box pf-never" data-control={c.key} aria-label={`${name}: left for a pen on the printed form`}>{c.type === 'check' ? '' : 'By hand'}</div></Tooltip></foreignObject>;
    }
    if (c.type === 'check') {
      const checked = c.mode === 'entry' && editable ? checks[c.name] === c.on : Boolean(c.checked);
      if (c.mode === 'entry' && editable) {
        return (
          <foreignObject key={c.key} {...box}>
            <button type="button" role="checkbox" aria-checked={checked} aria-label={name} data-control={c.key} className={`pf-box pf-check${checked ? ' is-on' : ''}${on}`}
              onClick={() => { const next = checked ? '' : c.on ?? ''; setChecks((s) => ({ ...s, [c.name]: next })); pending.current.checks[c.name] = next; queue(); }}>{checked ? '✓' : ''}</button>
          </foreignObject>
        );
      }
      return <foreignObject key={c.key} {...box}><Tooltip title={c.mode === 'record' ? c.why ?? (c.from ? `From ${c.from}` : undefined) : undefined}><div role="checkbox" aria-checked={checked} aria-disabled aria-label={name} data-control={c.key} className={`pf-box pf-check is-locked${checked ? ' is-on' : ''}${on}`}>{checked ? '✓' : ''}</div></Tooltip></foreignObject>;
    }
    if (c.mode === 'entry' && editable) {
      const limit = v?.limits[c.name];
      const fresh = `${c.key}-${version}`;
      const common = { 'data-control': c.key, 'aria-label': name, defaultValue: c.text ?? '', maxLength: limit?.maxLength, className: `pf-box pf-input${on}`,
        onChange: (event: { target: { value: string } }) => { text.current[c.name] = event.target.value; pending.current.text[c.name] = event.target.value; queue(); }, onBlur: () => void flush() };
      return <foreignObject key={c.key} {...box}>{limit?.multiline || c.h > 34 ? <textarea key={fresh} {...common} /> : <input key={fresh} type="text" autoComplete="off" {...common} />}</foreignObject>;
    }
    const missing = needed.has(c.key);
    return (
      <foreignObject key={c.key} {...box}>
        <Tooltip title={c.mode === 'record' ? (c.text ? `From ${c.from ?? 'a record'}. Change it there.` : c.why) : undefined}>
          <div data-control={c.key} aria-label={`${name}: ${c.text || 'blank'}`} className={`pf-box pf-locked${missing ? ' is-missing' : ''}${c.h > 34 ? ' is-multi' : ''}${on}`}>{c.text}</div>
        </Tooltip>
      </foreignObject>
    );
  }), [byPage, checks, editable, flush, focus, needed, queue, v?.limits, version, written]);

  if (q.isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 14 }} /></div>;
  if (q.error || !v) return <div className="ss-page"><Alert type="error" showIcon title="Form could not be opened" description={errorText(q.error)} action={<Button onClick={() => navigate(-1)}>Back</Button>} /></div>;

  const status = STATUS[v.status] ?? { label: v.status, color: 'default' };
  const back = v.referral && v.form.kind === 'referral' ? { to: `/referrals/${v.referral.id}`, label: `Referral ${v.referral.number}` } : v.member ? { to: `/o/member/${v.member.id}`, label: v.member.name } : { to: '/referrals', label: 'Referral inbox' };
  // A consent form is kept on file, not sent to a plan.
  const onFile = v.form.kind === 'consent';
  const conflicts = v.todo.filter((t) => t.kind === 'conflict');
  // Boxes that are blank for the same reason, with the same fix, are listed together.
  const groups: Array<{ kind: Todo['kind']; message: string; fix?: Todo['fix']; items: Todo[] }> = [];
  for (const t of v.todo) {
    const same = groups.find((g) => g.kind === t.kind && g.message === t.message && g.fix?.path === t.fix?.path);
    if (same) same.items.push(t); else groups.push({ kind: t.kind, message: t.message, fix: t.fix, items: [t] });
  }
  // A form with a signature line may be completed by hand on the signed copy; any other form must be complete here.
  const blockedByMissing = !v.form.hasSignature && v.todo.length > 0;
  // The plan's assessment form is reviewed by a second person before it is signed.
  const awaitingReview = Boolean(v.review) && v.review!.status !== 'approved' && v.review!.status !== 'pending';
  const show = (t: Todo) => goTo(t.control);
  const questions = v.progress.reduce((n, p) => n + p.questions, 0);
  const answered = v.progress.reduce((n, p) => n + p.answered, 0);
  const unanswered = questions - answered;
  const run = async (done: string, work: () => Promise<unknown>) => {
    setBusy(true); setProblem(null);
    try { const result = await work(); setDialog(null); form.resetFields(); setSigned(null); void message.success(done); return result; }
    catch (e) { setProblem(errorText(e)); return null; }
    finally { setBusy(false); }
  };
  const set = (next: PlanFormView) => queryClient.setQueryData(['plan-form', id], next);
  const openCopy = async (download: boolean) => {
    if (!(await flush())) return;
    try {
      const file = await fetchBytes(`/api/plan-forms/${id}/pdf${download ? '?download=1' : ''}`);
      if (download) saveBytes(file.data, file.type, file.name);
      else window.open(URL.createObjectURL(new Blob([file.data], { type: 'application/pdf' })), '_blank', 'noopener');
    } catch (e) { setProblem(errorText(e)); }
  };
  // Goals already on the member's care plan are placed in the form's rows by area, so they are not typed twice.
  const bring = async () => {
    if (!(await flush())) return;
    setBusy(true); setProblem(null);
    try {
      const r = await bringInCarePlan(id);
      set(r.form); setVersion((n) => n + 1);
      if (r.left.length) setProblem(`${r.placed} ${r.placed === 1 ? 'goal' : 'goals'} imported. ${r.left.length === 1 ? '1 goal' : `${r.left.length} goals`} didn't fit: ${r.left.map((x) => `“${x.goal}” (${x.why})`).join(' ')}`);
      else void message.success(r.placed ? `${r.placed} ${r.placed === 1 ? 'goal' : 'goals'} imported from care plan ${r.plan?.number ?? ''}.` : 'All care plan goals are already on the form.');
    } catch (e) { setProblem(errorText(e)); }
    finally { setBusy(false); }
  };
  const signedHere = v.signing?.status === 'completed' && v.signing.current && v.signing.documentId ? v.signing : null;
  const open = async (next: Dialog) => {
    if (!(await flush())) return;
    setProblem(null);
    if (next === 'finalize' && signedHere) setSigned({ id: signedHere.documentId!, name: signedHere.documentName ?? 'Signed copy' });
    setDialog(next);
  };
  const sign = async () => {
    if (!(await flush())) return;
    setBusy(true); setProblem(null);
    try { navigate(`/documents/signing/${(await startSigning(id)).requestId}`); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };

  return (
    <DocumentPage pen={pen} me={meta.user.id}><div className="ss-page pf-page">
      <header className="ss-page-head">
        <div>
          <Back to={back.to} label={back.label} />
          <Typography.Title level={3} className="ss-page-title">{v.form.title}</Typography.Title>
          <Space wrap size={6}>
            <Tag color={status.color} variant="filled">{status.label}</Tag>
            <Tag variant="outlined">Version {v.version}</Tag>
            <Typography.Text type="secondary">{v.number} · {v.plan.name}{v.form.number ? ` · ${v.form.number}` : ''} · {v.form.language}{v.member ? ` · ${v.member.name}` : ''}</Typography.Text>
            {v.status === 'draft' && v.can.edit && <Typography.Text type={saveState === 'failed' ? 'danger' : 'secondary'} className="pf-save" aria-live="polite">{{ saved: 'All changes saved', unsaved: 'Unsaved changes', saving: 'Saving…', failed: 'Not saved' }[saveState]}</Typography.Text>}
          </Space>
        </div>
        <Space wrap>
          <Button disabled={false} icon={<PrinterOutlined />} onClick={() => void openCopy(false)}>{v.status === 'draft' ? 'Preview or print' : 'Open final copy'}</Button>
          <Button disabled={false} onClick={() => void openCopy(true)}>Download</Button>
          {v.status === 'draft' && v.can.edit && v.form.kind === 'care_plan' && !/DII/.test(v.form.id) && <Button loading={busy} onClick={() => void bring()}>Import care plan goals</Button>}
          {v.status === 'draft' && v.can.review && <Button onClick={() => void open('return')}>Return</Button>}
          {v.status === 'draft' && v.can.review && <Button type="primary" icon={<CheckCircleFilled />} loading={busy} onClick={() => void run('Approved.', () => decideFormReview(id, 'approved').then(set))}>Approve</Button>}
          {v.can.withdraw && <Button loading={busy} onClick={() => void run('Withdrawn from review.', () => withdrawFormReview(id).then(set))}>Withdraw from review</Button>}
          {v.status === 'draft' && v.can.edit && v.form.hasSignature && !awaitingReview && !signedHere && can('signature_request.create') && <Button icon={<SignatureOutlined />} loading={busy} onClick={() => void sign()}>{v.signing && v.signing.status !== 'completed' ? 'Open signature request' : 'Send for signature'}</Button>}
          {v.status === 'draft' && v.can.edit && <Button danger onClick={() => void open('cancel')}>Cancel draft</Button>}
          {v.status === 'draft' && v.can.edit && awaitingReview && <Tooltip title={penReason(pen.pen, meta.user.id) ?? v.refusal ?? (conflicts.length ? 'Records conflict. Correct them first.' : questions > 0 && answered === 0 ? 'No question is answered yet.' : '')}><Button type="primary" icon={<SendOutlined />} disabled={pen.reading || Boolean(v.refusal) || conflicts.length > 0 || (questions > 0 && answered === 0)} onClick={() => void open('review')}>{v.review?.status === 'returned' ? 'Resubmit for review' : 'Submit for review'}</Button></Tooltip>}
          {v.status === 'draft' && v.can.edit && !awaitingReview && <Tooltip title={penReason(pen.pen, meta.user.id) ?? v.refusal ?? (conflicts.length ? 'Records conflict. Correct them first.' : blockedByMissing ? `Complete the ${v.todo.length === 1 ? 'missing item' : `${v.todo.length} missing items`} first.` : '')}><Button type="primary" icon={<FileDoneOutlined />} disabled={pen.reading || Boolean(v.refusal) || conflicts.length > 0 || blockedByMissing} onClick={() => void open('finalize')}>Finalize</Button></Tooltip>}
          {v.status === 'finalized' && v.can.act && !onFile && <Button type="primary" icon={<SendOutlined />} onClick={() => void open('send')}>Record submission</Button>}
          {v.status === 'sent' && v.can.act && <Button type="primary" icon={<CheckCircleFilled />} onClick={() => void open('confirm')}>Record plan acknowledgment</Button>}
          {['sent', 'acknowledged'].includes(v.status) && v.can.act && !onFile && <Button onClick={() => void open('reject')}>Record plan rejection</Button>}
          {['finalized', 'sent', 'acknowledged', 'rejected'].includes(v.status) && v.can.act && <Button type={v.status === 'rejected' ? 'primary' : 'default'} onClick={() => void open('correct')}>Correct form</Button>}
        </Space>
      </header>
      {v.memberLanguage && v.status === 'draft' && <Alert className="pf-alert" type="warning" showIcon title={`Member’s written language is ${v.memberLanguage}. This form is in ${v.form.language}.`} />}

      {problem && !dialog && <Alert className="pf-alert" type="error" showIcon closable onClose={() => setProblem(null)} title={problem} />}
      {v.refusal && <Alert className="pf-alert" type="error" showIcon title="Form no longer matches the case" description={v.refusal} />}
      {!v.plan.accepted && v.status === 'draft' && <Alert className="pf-alert" type="info" showIcon title={`${v.plan.name} has not confirmed it accepts software-completed forms`} description={`${v.plan.acceptanceNote} Submission method: ${v.form.channel}.`} />}
      {v.status === 'draft' && v.review?.status === 'pending' && <Alert className="pf-alert" type="info" showIcon title={v.can.review ? 'Pending your review' : 'Pending review'} description={v.can.review ? `Submitted by ${v.review.requestedBy ?? 'a colleague'}.` : 'The form is locked until the reviewer approves or returns it.'} />}
      {v.status === 'draft' && v.review?.status === 'returned' && <Alert className="pf-alert" type="warning" showIcon title={`Returned${v.review.by ? ` by ${v.review.by}` : ''}`} description={v.review.comment} />}
      {v.status === 'draft' && v.review?.status === 'approved' && <Alert className="pf-alert" type="success" showIcon title={`Approved${v.review.by ? ` by ${v.review.by}` : ''}${v.review.at ? ` on ${formatDateTime(v.review.at)}` : ''}`} description="Changing the form now sends it back for review." />}
      {v.status === 'draft' && v.holds.map((h) => (
        <Alert key={h.id} className="pf-alert" type="warning" showIcon title="Form on hold" description={<>{h.reason} <strong>Clears when:</strong> {h.clearsWhen}</>}
          action={v.can.act ? <Button size="small" onClick={() => { setProblem(null); setDialog({ hold: h.id }); }}>Clear hold</Button> : undefined} />
      ))}
      {v.status === 'superseded' && <Alert className="pf-alert" type="warning" showIcon title="Superseded by a correction" />}
      {v.correction && <Alert className="pf-alert" type="info" showIcon title={`Corrects version ${v.version - 1}`} description={v.correction.reason} action={<Button size="small" onClick={() => navigate(`/plan-forms/${v.correction!.of}`)}>Open previous version</Button>} />}

      <div className="pf-columns">
        <section className="pf-doc" aria-label="Form">
          <div className="pf-tools">
            <Typography.Text type="secondary">{v.form.pages} pages{v.status === 'draft' ? ' · Shaded boxes are filled from records and change there.' : ''}{toCheck.length > 0 ? ' Dotted boxes were filled in by the assistant. Check them.' : ''}</Typography.Text>
            {toCheck.length > 0 && <Button size="small" onClick={review}>{focus && toCheck.includes(focus) ? `Next answer (${toCheck.indexOf(focus) + 1} of ${toCheck.length})` : `Review ${toCheck.length} ${toCheck.length === 1 ? 'answer' : 'answers'}`}</Button>}
            <Segmented size="small" value={zoom} onChange={(value) => setZoom(Number(value))} options={[{ label: '100%', value: 1 }, { label: '125%', value: 1.25 }, { label: '150%', value: 1.5 }, { label: '200%', value: 2 }]} aria-label="Zoom" />
          </div>
          <div className="pf-scroll">
            {blank.error ? <Alert type="error" showIcon title="Blank form could not be loaded" description={errorText(blank.error)} /> : <PdfPages data={blank.data ?? null} overlay={overlay} zoom={zoom} className="pf-pages" />}
          </div>
        </section>

        <aside className="pf-side">
          <section className="pf-card">
            <Typography.Title level={5}>Steps</Typography.Title>
            <Steps orientation="vertical" size="small" current={(onFile ? Math.min(STEP[v.status], 1) : STEP[v.status]) + (!v.review ? 0 : v.status !== 'draft' ? 1 : v.review.status === 'approved' ? 2 : v.review.status === 'pending' ? 1 : 0)} status={v.sent?.late ? 'error' : undefined} items={[
              { title: 'Draft' },
              ...(v.review ? [{ title: 'Review', content: v.review.status === 'approved' ? `Approved${v.review.by ? ` by ${v.review.by}` : ''}` : v.review.status === 'pending' ? 'Pending review' : v.review.status === 'returned' ? 'Returned' : v.status === 'draft' ? 'Not submitted' : undefined }] : []),
              { title: onFile ? 'Signed and recorded' : 'Final', content: v.final ? `${formatDateTime(v.final.at)}${v.final.by ? ` by ${v.final.by}` : ''}. ${v.final.signedHow ?? ''}` : v.form.hasSignature ? 'Signed copy required' : undefined },
              ...(onFile ? [] : [{ title: 'Submitted to plan', content: v.sent ? `${formatDateTime(v.sent.at)}${v.sent.by ? ` by ${v.sent.by}` : ''}, ${ROUTES.find((r) => r.value === v.sent!.via)?.label ?? v.sent.via}${v.sent.reference ? `, ${v.sent.reference}` : ''}` : v.form.channel },
              { title: 'Plan acknowledgment', content: v.acknowledged ? `${formatDateTime(v.acknowledged.at)}${v.acknowledged.by ? `, recorded by ${v.acknowledged.by}` : ''}. ${v.acknowledged.reference ?? ''}` : v.sent ? (v.sent.acknowledgeBy ? `${v.sent.late ? 'Overdue: expected' : 'Expected'} by ${formatDate(v.sent.acknowledgeBy)}` : 'No acknowledgment deadline set on the payer.') : undefined }]),
            ]} />
            {v.final && <Typography.Paragraph type="secondary" className="pf-hash">Final copy SHA-256: <Typography.Text code copyable>{v.final.sha256}</Typography.Text></Typography.Paragraph>}
          </section>

          {v.statuses && (
            <section className="pf-card">
              <Typography.Title level={5}>Status</Typography.Title>
              <Descriptions size="small" column={1} items={[
                { key: 'clinical', label: 'Clinical approval', children: v.statuses.clinical ? CLINICAL[v.statuses.clinical] : 'Not submitted' },
                { key: 'billing', label: 'Billing readiness', children: <>{v.statuses.billing.status ? `${BILLING[v.statuses.billing.status]}${v.statuses.billing.by ? `, ${v.statuses.billing.by}` : ''}` : 'Not reviewed'}{v.statuses.billing.note && <div>{v.statuses.billing.note}</div>}</> },
                { key: 'plan', label: 'Plan acceptance', children: <>{ACCEPTANCE[v.statuses.plan]}{v.statuses.rejected && <div>{v.statuses.rejected.reason} ({formatDate(v.statuses.rejected.at)}{v.statuses.rejected.by ? `, recorded by ${v.statuses.rejected.by}` : ''})</div>}</> },
              ]} />
              {v.can.billing && <Button size="small" onClick={() => void open('billing')}>Record billing readiness</Button>}
            </section>
          )}

          {questions > 0 && (
            <section className="pf-card">
              <Typography.Title level={5}>Questions answered</Typography.Title>
              <Progress percent={Math.floor((answered / questions) * 100)} format={() => `${answered} of ${questions}`} status={unanswered ? 'normal' : 'success'} size="small" />
              {v.review?.unansweredReason && unanswered > 0 && <Typography.Paragraph className="pf-reason"><strong>Left blank:</strong> {v.review.unansweredReason}</Typography.Paragraph>}
              {unanswered > 0 && (
                <ul className="pf-unanswered">
                  {v.progress.filter((p) => p.answered < p.questions).map((p) => (
                    <li key={p.page}><button type="button" className="pf-todo-go" onClick={() => p.first && goTo(p.first)}><strong>Page {p.page}</strong></button><Typography.Text type="secondary">{p.questions - p.answered} unanswered</Typography.Text></li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {v.status === 'draft' && (
            <section className="pf-card">
              <Typography.Title level={5}>{v.todo.length ? `Missing (${v.todo.length})` : 'Required items'}</Typography.Title>
              {!v.identity.ok && <Alert type="warning" showIcon title="Identity not verified" description={<>{v.identity.why} {v.identity.fix && <Link to={v.identity.fix.path}>{v.identity.fix.label}</Link>}</>} />}
              {v.todo.length === 0 ? <Typography.Text type="secondary"><CheckCircleFilled className="pf-ok" /> No missing items</Typography.Text> : (
                <ul className="pf-todo">
                  {groups.map((g) => (
                    <li key={g.items[0]!.control} className={g.kind === 'conflict' ? 'is-conflict' : ''}>
                      <span className="pf-todo-items">
                        <ExclamationCircleFilled />
                        {g.items.map((t) => <button key={t.control} type="button" className="pf-todo-go" onClick={() => show(t)}><strong>{t.label}</strong> <span>page {t.page}</span></button>)}
                      </span>
                      <Typography.Text type="secondary">{g.message}</Typography.Text>
                      {g.fix && <Link to={g.fix.path}>{g.fix.label}</Link>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {Object.keys(v.attested).length > 0 && (
            <section className="pf-card">
              <Typography.Title level={5}>Attestations</Typography.Title>
              <ul className="pf-attested">
                {Object.entries(v.attested).map(([name, a]) => <li key={name}><strong>{clean(v.controls.find((c) => c.name === name)?.label ?? name)}</strong><Typography.Text type="secondary">{a.name}, {formatDateTime(a.at)}</Typography.Text></li>)}
              </ul>
            </section>
          )}

          <section className="pf-card">
            <Typography.Title level={5}>Versions</Typography.Title>
            <ul className="pf-versions">
              {v.versions.map((x) => (
                <li key={x.id}>
                  {x.id === v.id ? <strong>Version {x.version}</strong> : <Link to={`/plan-forms/${x.id}`}>Version {x.version}</Link>}
                  <Tag color={STATUS[x.status]?.color ?? 'default'} variant="filled">{STATUS[x.status]?.label ?? x.status}</Tag>
                </li>
              ))}
            </ul>
          </section>

          <section className="pf-card">
            <Typography.Title level={5}>History</Typography.Title>
            <Timeline className="pf-history" items={v.history.slice(0, 30).map((h) => ({ key: h.id, content: <><Typography.Text>{h.summary ?? h.action}</Typography.Text><br /><Typography.Text type="secondary">{h.user_name ?? 'System'} · {formatDateTime(h.at)}{h.reason ? ` · ${h.reason}` : ''}</Typography.Text></> }))} />
          </section>
        </aside>
      </div>

      <Modal open={dialog === 'finalize'} title="Finalize form" okText="Finalize" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void form.validateFields().then((values: { statement: boolean; signedHow?: string; acceptMissing?: boolean; signedOn?: Dayjs; signers?: string[]; signerName?: string; signerRelationship?: string; legalRepAuthority?: boolean; byHand?: Record<string, string> }) => run(v.form.consent ? 'Form finalized and consent recorded.' : 'Form finalized.', async () => set(await finalizeForm(id, {
          statement: values.statement, signedDocumentId: signed?.id ?? null, signedHow: values.signedHow ?? null, acceptMissing: values.acceptMissing ?? (v.form.consent ? true : undefined),
          consent: v.form.consent ? { signedOn: values.signedOn!.format('YYYY-MM-DD'), signers: values.signers ?? [], signerName: (values.signerName ?? '').trim(), signerRelationship: values.signerRelationship ?? null, legalRepAuthority: values.legalRepAuthority === true, byHand: values.byHand } : undefined,
        }))))}>
        {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
        <Typography.Paragraph>A finalized form can't be edited. Later changes create a new version.</Typography.Paragraph>
        <Form form={form} layout="vertical" requiredMark={false}>
          {v.form.hasSignature && (
            <>
              {signedHere ? <Alert className="pf-alert" type="success" showIcon title={`Signed electronically by ${signedHere.signers ?? 'the signer'}`} /> : <Alert className="pf-alert" type="info" showIcon title="Signature required" description="Send the form for signature, or print it, collect the signature, and attach the signed copy." />}
              <Form.Item label="Signed copy" required extra="PDF, PNG, JPEG, or TIFF">
                <Upload accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff" maxCount={1} showUploadList={false} customRequest={({ file, onSuccess, onError }) => {
                  uploadFile('/api/documents/upload', file as File, { object: 'plan_form', record_id: id, on_duplicate: 'keep_both' }, () => undefined).done.then((r) => {
                    const doc = (r.results ?? []).find((x) => x.document)?.document;
                    if (!doc) throw new Error((r.results ?? [])[0]?.message ?? 'The signed copy was not saved.');
                    setSigned({ id: doc.id, name: doc.name }); setProblem(null); onSuccess?.(doc);
                  }).catch((e: unknown) => { setProblem(errorText(e)); onError?.(e as Error); });
                }}>
                  <Button icon={<UploadOutlined />}>{signed ? `Attached: ${signed.name}` : 'Attach signed copy'}</Button>
                </Upload>
              </Form.Item>
              {signed?.id !== signedHere?.documentId && <Form.Item name="signedHow" label="Signature method" initialValue="Signed on paper; scanned copy attached" rules={[{ required: true, message: 'Signature method is required.' }]}>
                <Select options={['Signed on paper; scanned copy attached', 'Signed electronically outside SupportSync; signed file attached'].map((value) => ({ value, label: value }))} />
              </Form.Item>}
              {v.todo.length > 0 && !v.form.consent && <Form.Item name="acceptMissing" valuePropName="checked" rules={[{ validator: (_, value) => (value ? Promise.resolve() : Promise.reject(new Error('Complete the missing items, or confirm they were completed by hand.'))) }]}><Checkbox>{v.todo.length} missing item{v.todo.length === 1 ? ' was' : 's were'} completed by hand on the signed copy.</Checkbox></Form.Item>}
            </>
          )}
          {v.form.consent && (
            <>
              <Alert className="pf-alert" type="info" showIcon title="Finalizing records the consent" description="The consent answers come from the boxes marked on this form. They must match the signed copy." />
              <Form.Item name="signedOn" label="Date signed" initialValue={signedHere?.signedOn ? dayjs(signedHere.signedOn) : undefined} rules={[{ required: true, message: 'Date signed is required.' }]}><DatePicker format={dateFormats('MMM D, YYYY')} disabledDate={(x) => x.isAfter(agencyDay(), 'day')} className="pf-wide" /></Form.Item>
              <Form.Item name="signers" label="Signed by" rules={[{ required: true, message: 'Signed by is required.' }]}><Checkbox.Group options={[{ value: 'member', label: 'The member' }, { value: 'representative', label: 'Parent, guardian, or legal representative' }]} /></Form.Item>
              <Form.Item name="signerName" label="Signer name" rules={[{ required: true, whitespace: true, message: 'Signer name is required.' }]}><Input maxLength={200} /></Form.Item>
              <Form.Item noStyle shouldUpdate={(a, b) => a.signers !== b.signers}>
                {({ getFieldValue }) => ((getFieldValue('signers') as string[] | undefined)?.includes('representative') ? (
                  <>
                    <Form.Item name="signerRelationship" label="Relationship to member" rules={[{ required: true, message: 'Relationship to member is required.' }]}><Select options={relationships} /></Form.Item>
                    <Form.Item name="legalRepAuthority" valuePropName="checked"><Checkbox>Legal authority to sign is on file</Checkbox></Form.Item>
                  </>
                ) : null)}
              </Form.Item>
              {v.form.consent.tied.map((permission) => (
                <Form.Item key={permission} name={['byHand', permission]} label={`Marked by hand: ${TIED[permission] ?? permission}`} rules={[{ required: true, message: 'This answer is required.' }]}>
                  <Radio.Group options={[{ value: 'Yes', label: 'Yes' }, { value: 'No / Does not apply to me', label: 'No / Does not apply to me' }]} />
                </Form.Item>
              ))}
            </>
          )}
          <Form.Item name="statement" valuePropName="checked" rules={[{ validator: (_, value) => (value ? Promise.resolve() : Promise.reject(new Error('Confirm the statement.'))) }]}>
            <Checkbox>{statement.data?.statement}</Checkbox>
          </Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'send'} title="Record submission" okText="Record submission" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void form.validateFields().then((values: { via: string; reference?: string; sentAt?: string }) => run('Submission recorded.', async () => set(await sendForm(id, { via: values.via, reference: values.reference ?? null, sentAt: values.sentAt ? values.sentAt : null }))))}>
        {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
        <Typography.Paragraph>SupportSync doesn't send this form. Send the final copy by {v.form.channel}, then record it here.</Typography.Paragraph>
        <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="via" label="Submission method" initialValue="portal" rules={[{ required: true, message: 'Submission method is required.' }]}><Select options={ROUTES} /></Form.Item>
          <Form.Item name="sentAt" label="Date submitted" initialValue={dayjs().toISOString()} rules={[{ required: true, message: 'Date submitted is required.' }]}><DateInput showTime disabledDate={(d) => d.isAfter(agencyDay(), 'day')} className="pf-wide" /></Form.Item>
          <Form.Item name="reference" label="Confirmation number"><Input maxLength={200} /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'reject'} title="Record plan rejection" okText="Record rejection" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void form.validateFields().then((values: { reason: string; at?: string }) => run('Rejection recorded.', async () => set(await rejectForm(id, { reason: values.reason, at: values.at ? values.at : null }))))}>
        {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
        <Typography.Paragraph>Version {v.version} cannot be sent again. A correction makes the version to send.</Typography.Paragraph>
        <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="reason" label="Plan’s reason" rules={[{ required: true, whitespace: true, message: 'Plan’s reason is required.' }]}><Input.TextArea maxLength={2000} autoSize={{ minRows: 3, maxRows: 6 }} /></Form.Item>
          <Form.Item name="at" label="Rejection date" initialValue={dayjs().toISOString()} rules={[{ required: true, message: 'Rejection date is required.' }]}><DateInput showTime disabledDate={(d) => d.isAfter(agencyDay(), 'day')} className="pf-wide" /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'billing'} title="Record billing readiness" okText="Record billing readiness" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void form.validateFields().then((values: { status: 'ready' | 'not_ready'; note?: string }) => run('Billing readiness recorded.', async () => set(await setBillingReadiness(id, { status: values.status, note: values.note ?? null }))))}>
        {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
        <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="status" label="Billing readiness" rules={[{ required: true, message: 'Billing readiness is required.' }]}><Radio.Group optionType="button" options={[{ value: 'ready', label: 'Ready' }, { value: 'not_ready', label: 'Not ready' }]} /></Form.Item>
          <Form.Item name="note" label="Comments"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'confirm'} title="Record plan acknowledgment" okText="Record acknowledgment" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void form.validateFields().then((values: { reference: string; at?: string }) => run('Acknowledgment recorded.', async () => set(await acknowledgeForm(id, { reference: values.reference, at: values.at ? values.at : null }))))}>
        {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
        <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="reference" label="Confirmation number" rules={[{ required: true, whitespace: true, message: 'Confirmation number is required.' }]}><Input maxLength={200} /></Form.Item>
          <Form.Item name="at" label="Acknowledgment date" initialValue={dayjs().toISOString()} rules={[{ required: true, message: 'Acknowledgment date is required.' }]}><DateInput showTime disabledDate={(d) => d.isAfter(agencyDay(), 'day')} className="pf-wide" /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'correct'} title="Correct form" okText="Create correction" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void form.validateFields().then((values: { reason: string }) => run('Correction created.', () => correctForm(id, values.reason)).then((result) => { if (result) navigate(`/plan-forms/${(result as { id: string }).id}`); }))}>
        {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
        <Typography.Paragraph>Creates draft version {v.version + 1}. Version {v.version} stays current until the correction is finalized.</Typography.Paragraph>
        <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={3} maxLength={2000} showCount /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'review'} title="Submit for review" okText="Submit for review" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void form.validateFields().then((values: { reviewerId?: string | null; unansweredReason?: string }) => run('Submitted for review.', () => requestFormReview(id, values.reviewerId, values.unansweredReason).then(set)))}>
        {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
        {v.todo.length > 0 && <Typography.Paragraph type="warning">{v.todo.length === 1 ? '1 item is' : `${v.todo.length} items are`} missing. The reviewer will see them.</Typography.Paragraph>}
        <Form form={form} layout="vertical" requiredMark={false}>
          {unanswered > 0 && <Form.Item name="unansweredReason" label={`Reason ${unanswered === 1 ? '1 question is' : `${unanswered} questions are`} unanswered`} rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={3} maxLength={1000} showCount /></Form.Item>}
          <Form.Item name="reviewerId" label="Reviewer" extra="Defaults to your supervisor."><UserInput /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'return'} title="Return form" okText="Return" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void form.validateFields().then((values: { comment: string }) => run('Returned to the author.', () => decideFormReview(id, 'returned', values.comment).then(set)))}>
        {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
        <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="comment" label="Comments" rules={[{ required: true, whitespace: true, message: 'Comments are required.' }]}><Input.TextArea rows={3} maxLength={2000} showCount /></Form.Item>
        </Form>
      </Modal>

      <Modal open={typeof dialog === 'object' && dialog !== null} title="Clear hold" okText="Clear hold" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void form.validateFields().then((values: { how: string }) => run('Hold cleared.', () => clearFormHold((dialog as { hold: string }).hold, values.how).then(set)))}>
        {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
                <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="how" label="Resolution" rules={[{ required: true, whitespace: true, message: 'Resolution is required.' }]}><Input.TextArea rows={3} maxLength={1000} showCount /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'cancel'} title="Cancel draft" okText="Cancel draft" okButtonProps={{ danger: true }} cancelText="Keep draft" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void form.validateFields().then((values: { reason: string }) => run('Draft canceled.', () => cancelForm(id, values.reason)).then((result) => { if (result) navigate(back.to); }))}>
        {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
        <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="reason" label="Cancellation reason" rules={[{ required: true, whitespace: true, message: 'Cancellation reason is required.' }]}><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
        </Form>
      </Modal>
    </div></DocumentPage>
  );
}
