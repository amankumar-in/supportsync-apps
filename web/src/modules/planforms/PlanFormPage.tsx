// A plan form, completed on the plan's own PDF. The pages are the plan's blank; each control sits where the plan put
// it. Controls prefilled from verified records are locked and say where they came from; a control left blank says why
// and links to the record to fix; the rest are typed or ticked here. Signature lines are never filled. Beside the form:
// what is still needed, then the steps to the plan's confirmation (finalize, send, confirm) and the version history.
// Precedent: fill-on-the-document form completion (Adobe Acrobat Fill & Sign, DocuSign prefilled forms).
import { ArrowLeftOutlined, CheckCircleFilled, ExclamationCircleFilled, FileDoneOutlined, PrinterOutlined, SendOutlined, UploadOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, DatePicker, Form, Input, Modal, Radio, Segmented, Select, Skeleton, Space, Steps, Tag, Timeline, Tooltip, Typography, Upload } from 'antd';
import type { Dayjs } from 'dayjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { formatDate, formatDateTime, agencyDay } from '../../lib/format';
import { UserInput } from '../../platform/FieldInput';
import { useMeta } from '../../lib/meta';
import { errorText, fetchBytes, saveBytes, uploadFile } from '../documents/api';
import { PdfPages, type PageInfo } from '../documents/PdfPages';
import '../../styles/documents.css';
import '../../styles/planforms.css';
import { acknowledgeForm, bringInCarePlan, cancelForm, clearFormHold, correctForm, decideFormReview, finalizeForm, requestFormReview, getForm, getStatement, ROUTES, saveEntries, sendForm, STATUS, type ControlState, type PlanFormView, type Todo } from './api';

type Dialog = null | 'finalize' | 'send' | 'confirm' | 'correct' | 'cancel' | 'review' | 'return' | { hold: string };
const clean = (label: string) => label.replace(/\*/g, '').replace(/:\s*$/, '').trim();
const TIED: Record<string, string> = { SUD_PART2: 'substance use disorder treatment information', HOUSING: 'housing information' };
const STEP = { draft: 0, finalized: 1, sent: 2, acknowledged: 3, superseded: 1, cancelled: 0 } as const;

export function PlanFormPage() {
  const { id = '' } = useParams();
  const { message } = App.useApp();
  const { picklist } = useMeta();
  const relationships = (picklist('relationship')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: ['plan-form', id], queryFn: () => getForm(id), refetchOnWindowFocus: true });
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
  const editable = Boolean(v?.can.edit) && !v?.refusal;
  const needed = useMemo(() => new Set((v?.todo ?? []).map((t) => t.control)), [v?.todo]);

  const overlay = useCallback((page: PageInfo) => (byPage.get(page.number) ?? []).map((c) => {
    const box = { x: c.x, y: page.height - c.y - c.h, width: c.w, height: c.h };
    const name = clean(c.label) || c.name;
    const on = focus === c.key ? ' is-focus' : '';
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
  }), [byPage, checks, editable, flush, focus, needed, queue, v?.limits, version]);

  if (q.isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 14 }} /></div>;
  if (q.error || !v) return <div className="ss-page"><Alert type="error" showIcon title="This form could not be opened." description={errorText(q.error)} action={<Button onClick={() => navigate(-1)}>Go back</Button>} /></div>;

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
  const show = (t: Todo) => { setFocus(t.control); document.querySelector(`[data-control="${CSS.escape(t.control)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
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
      if (r.left.length) setProblem(`${r.placed} ${r.placed === 1 ? 'goal was' : 'goals were'} placed. ${r.left.length === 1 ? 'One did' : `${r.left.length} did`} not fit: ${r.left.map((x) => `“${x.goal}” (${x.why})`).join(' ')}`);
      else void message.success(r.placed ? `${r.placed} ${r.placed === 1 ? 'goal' : 'goals'} brought in from care plan ${r.plan?.number ?? ''}. Check each row.` : 'Every goal on the care plan is already on the form.');
    } catch (e) { setProblem(errorText(e)); }
    finally { setBusy(false); }
  };
  const open = async (next: Dialog) => { if (await flush()) { setProblem(null); setDialog(next); } };

  return (
    <div className="ss-page pf-page">
      <header className="ss-page-head">
        <div>
          <Link to={back.to} className="pf-back"><ArrowLeftOutlined /> {back.label}</Link>
          <Typography.Title level={3} className="ss-page-title">{v.form.title}</Typography.Title>
          <Space wrap size={6}>
            <Tag color={status.color} variant="filled">{status.label}</Tag>
            <Tag variant="outlined">Version {v.version}</Tag>
            <Typography.Text type="secondary">{v.number} · {v.plan.name}{v.form.number ? ` · ${v.form.number}` : ''} · {v.form.language}{v.member ? ` · ${v.member.name}` : ''}</Typography.Text>
            {v.status === 'draft' && v.can.edit && <Typography.Text type={saveState === 'failed' ? 'danger' : 'secondary'} className="pf-save" aria-live="polite">{{ saved: 'All changes saved', unsaved: 'Unsaved changes', saving: 'Saving…', failed: 'Not saved' }[saveState]}</Typography.Text>}
          </Space>
        </div>
        <Space wrap>
          <Button icon={<PrinterOutlined />} onClick={() => void openCopy(false)}>{v.status === 'draft' ? 'Review or print' : 'Open the final copy'}</Button>
          <Button onClick={() => void openCopy(true)}>Download</Button>
          {v.status === 'draft' && v.can.edit && v.form.kind === 'care_plan' && !/DII/.test(v.form.id) && <Button loading={busy} onClick={() => void bring()}>Bring in the care plan</Button>}
          {v.status === 'draft' && v.can.review && <Button onClick={() => void open('return')}>Return for changes</Button>}
          {v.status === 'draft' && v.can.review && <Button type="primary" icon={<CheckCircleFilled />} loading={busy} onClick={() => void run('Approved. The form can now be signed and finalized.', () => decideFormReview(id, 'approved').then(set))}>Approve</Button>}
          {v.status === 'draft' && v.can.edit && <Button danger onClick={() => void open('cancel')}>Cancel draft</Button>}
          {v.status === 'draft' && v.can.edit && awaitingReview && <Tooltip title={v.refusal ?? (conflicts.length ? 'Records disagree. Correct them first.' : '')}><Button type="primary" icon={<SendOutlined />} disabled={Boolean(v.refusal) || conflicts.length > 0} onClick={() => void open('review')}>{v.review?.status === 'returned' ? 'Send for review again' : 'Send for review'}</Button></Tooltip>}
          {v.status === 'draft' && v.can.edit && !awaitingReview && <Tooltip title={v.refusal ?? (conflicts.length ? 'Records disagree. Correct them first.' : blockedByMissing ? `Complete the ${v.todo.length === 1 ? 'item' : `${v.todo.length} items`} still needed first.` : '')}><Button type="primary" icon={<FileDoneOutlined />} disabled={Boolean(v.refusal) || conflicts.length > 0 || blockedByMissing} onClick={() => void open('finalize')}>Finalize</Button></Tooltip>}
          {v.status === 'finalized' && v.can.act && !onFile && <Button type="primary" icon={<SendOutlined />} onClick={() => void open('send')}>Record sending</Button>}
          {v.status === 'sent' && v.can.act && <Button type="primary" icon={<CheckCircleFilled />} onClick={() => void open('confirm')}>Record the plan’s confirmation</Button>}
          {['finalized', 'sent', 'acknowledged'].includes(v.status) && v.can.act && <Button onClick={() => void open('correct')}>Make a correction</Button>}
        </Space>
      </header>

      {problem && !dialog && <Alert className="pf-alert" type="error" showIcon closable onClose={() => setProblem(null)} title={problem} />}
      {v.refusal && <Alert className="pf-alert" type="error" showIcon title="This form no longer fits the case" description={v.refusal} />}
      {!v.plan.accepted && v.status === 'draft' && <Alert className="pf-alert" type="info" showIcon title={`${v.plan.name} has not confirmed that it accepts forms completed by software`} description={`${v.plan.acceptanceNote} How this form is delivered: ${v.form.channel}.`} />}
      {v.status === 'draft' && v.review?.status === 'pending' && <Alert className="pf-alert" type="info" showIcon title={v.can.review ? 'This assessment is waiting for your review' : 'Waiting for the reviewer'} description={v.can.review ? `${v.review.requestedBy ?? 'A colleague'} sent it. Read every page, then approve it or return it with what needs to change.` : 'The form cannot be changed until the reviewer approves it or returns it.'} />}
      {v.status === 'draft' && v.review?.status === 'returned' && <Alert className="pf-alert" type="warning" showIcon title={`Returned for changes${v.review.by ? ` by ${v.review.by}` : ''}`} description={v.review.comment} />}
      {v.status === 'draft' && v.review?.status === 'approved' && <Alert className="pf-alert" type="success" showIcon title={`Approved${v.review.by ? ` by ${v.review.by}` : ''}${v.review.at ? ` on ${formatDateTime(v.review.at)}` : ''}`} description="Print it, have it signed where it asks, then finalize with the signed copy. Changing the form now sends it back for review." />}
      {v.status === 'draft' && v.holds.map((h) => (
        <Alert key={h.id} className="pf-alert" type="warning" showIcon title="This form is on hold" description={<>{h.reason} <strong>What will clear it:</strong> {h.clearsWhen} Only this form is held; notes, tasks, outreach and other forms carry on.</>}
          action={v.can.act ? <Button size="small" onClick={() => { setProblem(null); setDialog({ hold: h.id }); }}>Clear the hold</Button> : undefined} />
      ))}
      {v.status === 'superseded' && <Alert className="pf-alert" type="warning" showIcon title="This version was replaced by a correction" description="It is kept as it was. Open the current version from the list beside the form." />}
      {v.correction && <Alert className="pf-alert" type="info" showIcon title={`This version corrects version ${v.version - 1}`} description={v.correction.reason} action={<Button size="small" onClick={() => navigate(`/plan-forms/${v.correction!.of}`)}>Open that version</Button>} />}

      <div className="pf-columns">
        <section className="pf-doc" aria-label="The form">
          <div className="pf-tools">
            <Typography.Text type="secondary">{v.form.pages} pages · {v.status === 'draft' ? 'Shaded boxes are filled from records and change there. White boxes are yours to fill.' : 'The form as it was finalized. Open the final copy for the file itself.'}</Typography.Text>
            <Segmented size="small" value={zoom} onChange={(value) => setZoom(Number(value))} options={[{ label: '100%', value: 1 }, { label: '125%', value: 1.25 }, { label: '150%', value: 1.5 }, { label: '200%', value: 2 }]} aria-label="Zoom" />
          </div>
          <div className="pf-scroll">
            {blank.error ? <Alert type="error" showIcon title="The plan’s blank form could not be loaded." description={errorText(blank.error)} /> : <PdfPages data={blank.data ?? null} overlay={overlay} zoom={zoom} className="pf-pages" />}
          </div>
        </section>

        <aside className="pf-side">
          <section className="pf-card">
            <Typography.Title level={5}>Steps</Typography.Title>
            <Steps orientation="vertical" size="small" current={(onFile ? Math.min(STEP[v.status], 1) : STEP[v.status]) + (!v.review ? 0 : v.status !== 'draft' ? 1 : v.review.status === 'approved' ? 2 : v.review.status === 'pending' ? 1 : 0)} status={v.sent?.late ? 'error' : undefined} items={[
              { title: 'Draft', content: v.status === 'draft' ? (v.review ? 'Complete the form, then send it for review.' : 'Complete the form, then finalize it.') : undefined },
              ...(v.review ? [{ title: 'Reviewed by a second person', content: v.review.status === 'approved' ? `Approved${v.review.by ? ` by ${v.review.by}` : ''}` : v.review.status === 'pending' ? 'Waiting for the reviewer.' : v.review.status === 'returned' ? 'Returned for changes.' : v.status === 'draft' ? 'Not sent yet.' : undefined }] : []),
              { title: onFile ? 'Signed and recorded' : 'Final', content: v.final ? `${formatDateTime(v.final.at)}${v.final.by ? ` by ${v.final.by}` : ''}. ${v.final.signedHow ?? ''}` : v.form.hasSignature ? 'Needs the copy a person signed.' : 'A named person confirms it is true and complete.' },
              ...(onFile ? [] : [{ title: 'Sent to the plan', content: v.sent ? `${formatDateTime(v.sent.at)}${v.sent.by ? ` by ${v.sent.by}` : ''}, ${ROUTES.find((r) => r.value === v.sent!.via)?.label ?? v.sent.via}${v.sent.reference ? `, ${v.sent.reference}` : ''}` : v.form.channel },
              { title: 'Plan confirmed receipt', content: v.acknowledged ? `${formatDateTime(v.acknowledged.at)}${v.acknowledged.by ? `, recorded by ${v.acknowledged.by}` : ''}. ${v.acknowledged.reference ?? ''}` : v.sent ? (v.sent.acknowledgeBy ? `${v.sent.late ? 'Overdue: expected' : 'Expected'} by ${formatDate(v.sent.acknowledgeBy)}` : 'The plan’s confirmation time is not set on the payer, so lateness cannot be flagged.') : undefined }]),
            ]} />
            {v.final && <Typography.Paragraph type="secondary" className="pf-hash">Final copy fingerprint (SHA-256): <Typography.Text code copyable>{v.final.sha256}</Typography.Text></Typography.Paragraph>}
          </section>

          {v.status === 'draft' && (
            <section className="pf-card">
              <Typography.Title level={5}>{v.todo.length ? `Still needed (${v.todo.length})` : 'Nothing is missing'}</Typography.Title>
              {!v.identity.ok && <Alert type="warning" showIcon title="Identity not verified" description={<>{v.identity.why} Member details stay blank until it is. {v.identity.fix && <Link to={v.identity.fix.path}>{v.identity.fix.label}</Link>}</>} />}
              {v.todo.length === 0 ? <Typography.Text type="secondary"><CheckCircleFilled className="pf-ok" /> Every required box has a value. Read each page before finalizing.</Typography.Text> : (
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
              <Typography.Title level={5}>Attested by a person</Typography.Title>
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

      <Modal open={dialog === 'finalize'} title="Finalize this form" okText="Finalize" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void form.validateFields().then((values: { statement: boolean; signedHow?: string; acceptMissing?: boolean; signedOn?: Dayjs; signers?: string[]; signerName?: string; signerRelationship?: string; legalRepAuthority?: boolean; byHand?: Record<string, string> }) => run(v.form.consent ? 'The form is final and the consent is recorded.' : 'The form is final.', async () => set(await finalizeForm(id, {
          statement: values.statement, signedDocumentId: signed?.id ?? null, signedHow: values.signedHow ?? null, acceptMissing: values.acceptMissing ?? (v.form.consent ? true : undefined),
          consent: v.form.consent ? { signedOn: values.signedOn!.format('YYYY-MM-DD'), signers: values.signers ?? [], signerName: (values.signerName ?? '').trim(), signerRelationship: values.signerRelationship ?? null, legalRepAuthority: values.legalRepAuthority === true, byHand: values.byHand } : undefined,
        }))))}>
        {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
        <Typography.Paragraph>A final form cannot be changed. A mistake found later is fixed by a correction, which makes a new version and keeps this one as it was.</Typography.Paragraph>
        <Form form={form} layout="vertical" requiredMark={false}>
          {v.form.hasSignature && (
            <>
              <Alert className="pf-alert" type="info" showIcon title="This form has a signature line" description="Print the form, have it signed, and attach the signed copy here. SupportSync never signs for anyone." />
              <Form.Item label="Signed copy" required extra="A PDF or a scan (PNG, JPEG or TIFF). It is filed with the member’s documents and locked.">
                <Upload accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff" maxCount={1} showUploadList={false} customRequest={({ file, onSuccess, onError }) => {
                  uploadFile('/api/documents/upload', file as File, { object: 'plan_form', record_id: id, on_duplicate: 'keep_both' }, () => undefined).done.then((r) => {
                    const doc = (r.results ?? []).find((x) => x.document)?.document;
                    if (!doc) throw new Error((r.results ?? [])[0]?.message ?? 'The signed copy was not saved.');
                    setSigned({ id: doc.id, name: doc.name }); setProblem(null); onSuccess?.(doc);
                  }).catch((e: unknown) => { setProblem(errorText(e)); onError?.(e as Error); });
                }}>
                  <Button icon={<UploadOutlined />}>{signed ? `Attached: ${signed.name}` : 'Attach the signed copy'}</Button>
                </Upload>
              </Form.Item>
              <Form.Item name="signedHow" label="How it was signed" initialValue="Signed on paper; scanned copy attached" rules={[{ required: true, message: 'Say how it was signed.' }]}>
                <Select options={['Signed on paper; scanned copy attached', 'Signed electronically outside SupportSync; signed file attached'].map((value) => ({ value, label: value }))} />
              </Form.Item>
              {v.todo.length > 0 && !v.form.consent && <Form.Item name="acceptMissing" valuePropName="checked" rules={[{ validator: (_, value) => (value ? Promise.resolve() : Promise.reject(new Error('Complete the missing items, or confirm they were completed by hand.'))) }]}><Checkbox>The {v.todo.length} item{v.todo.length === 1 ? '' : 's'} still listed as needed {v.todo.length === 1 ? 'was' : 'were'} completed by hand on the signed copy.</Checkbox></Form.Item>}
            </>
          )}
          {v.form.consent && (
            <>
              <Alert className="pf-alert" type="info" showIcon title="Finalizing records the consent" description="The member’s answers are taken from the boxes you marked on this form, which must match the signed copy. Nothing is assumed for a box left unmarked." />
              <Form.Item name="signedOn" label="Date signed" rules={[{ required: true, message: 'Enter the date on the signed form.' }]}><DatePicker format="MMM D, YYYY" disabledDate={(x) => x.isAfter(agencyDay(), 'day')} className="pf-wide" /></Form.Item>
              <Form.Item name="signers" label="Who signed" rules={[{ required: true, message: 'Say who signed.' }]}><Checkbox.Group options={[{ value: 'member', label: 'The member' }, { value: 'representative', label: 'A parent, guardian or legal representative' }]} /></Form.Item>
              <Form.Item name="signerName" label="Name as signed" rules={[{ required: true, whitespace: true, message: 'Enter the name as signed.' }]}><Input maxLength={200} /></Form.Item>
              <Form.Item noStyle shouldUpdate={(a, b) => a.signers !== b.signers}>
                {({ getFieldValue }) => ((getFieldValue('signers') as string[] | undefined)?.includes('representative') ? (
                  <>
                    <Form.Item name="signerRelationship" label="Their relationship to the member" rules={[{ required: true, message: 'Choose the relationship.' }]}><Select options={relationships} /></Form.Item>
                    <Form.Item name="legalRepAuthority" valuePropName="checked"><Checkbox>Their legal authority to sign for the member is on file.</Checkbox></Form.Item>
                  </>
                ) : null)}
              </Form.Item>
              {v.form.consent.tied.map((permission) => (
                <Form.Item key={permission} name={['byHand', permission]} label={`As marked by hand on the signed form: ${TIED[permission] ?? permission}`} rules={[{ required: true, message: 'Record the answer marked on the signed form.' }]} extra="The state’s file cannot hold this answer, so it is marked by hand on paper and recorded here.">
                  <Radio.Group options={[{ value: 'Yes', label: 'Yes' }, { value: 'No / Does not apply to me', label: 'No / Does not apply to me' }]} />
                </Form.Item>
              ))}
            </>
          )}
          <Form.Item name="statement" valuePropName="checked" rules={[{ validator: (_, value) => (value ? Promise.resolve() : Promise.reject(new Error('Confirm the statement to finalize.'))) }]}>
            <Checkbox>{statement.data?.statement}</Checkbox>
          </Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'send'} title="Record that the form was sent" okText="Record sending" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void form.validateFields().then((values: { via: string; reference?: string; sentAt?: Dayjs }) => run('Sending recorded.', async () => set(await sendForm(id, { via: values.via, reference: values.reference ?? null, sentAt: values.sentAt ? values.sentAt.toISOString() : null }))))}>
        {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
        <Typography.Paragraph>SupportSync does not send this form for you. Send the final copy the way the plan asks ({v.form.channel}), then record it here. Each version is recorded as sent once.</Typography.Paragraph>
        <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="via" label="Sent through" initialValue="portal" rules={[{ required: true }]}><Select options={ROUTES} /></Form.Item>
          <Form.Item name="sentAt" label="When" initialValue={agencyDay()} rules={[{ required: true, message: 'Enter when it was sent.' }]}><DatePicker showTime={{ format: 'h:mm A' }} format="MMM D, YYYY h:mm A" disabledDate={(d) => d.isAfter(agencyDay(), 'day')} className="pf-wide" /></Form.Item>
          <Form.Item name="reference" label="Confirmation or reference shown when sending" extra="For example the upload number the portal shows. Leave empty if there was none."><Input maxLength={200} /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'confirm'} title="Record the plan’s confirmation" okText="Record confirmation" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void form.validateFields().then((values: { reference: string; at?: Dayjs }) => run('Confirmation recorded.', async () => set(await acknowledgeForm(id, { reference: values.reference, at: values.at ? values.at.toISOString() : null }))))}>
        {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
        <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="reference" label="The plan’s confirmation number, or how the plan confirmed it" rules={[{ required: true, whitespace: true, message: 'Enter the confirmation number, or how the plan confirmed it.' }]}><Input maxLength={200} /></Form.Item>
          <Form.Item name="at" label="When the plan confirmed" initialValue={agencyDay()} rules={[{ required: true, message: 'Enter when the plan confirmed.' }]}><DatePicker showTime={{ format: 'h:mm A' }} format="MMM D, YYYY h:mm A" disabledDate={(d) => d.isAfter(agencyDay(), 'day')} className="pf-wide" /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'correct'} title="Make a correction" okText="Start the correction" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void form.validateFields().then((values: { reason: string }) => run('A new version is open.', () => correctForm(id, values.reason)).then((result) => { if (result) navigate(`/plan-forms/${(result as { id: string }).id}`); }))}>
        {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
        <Typography.Paragraph>This opens version {v.version + 1} as a draft with the same entries. Version {v.version} stays exactly as it is, and stays the current version until the correction is final.</Typography.Paragraph>
        <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="reason" label="What is being corrected, and why" rules={[{ required: true, whitespace: true, message: 'Say what is being corrected and why.' }]}><Input.TextArea rows={3} maxLength={2000} showCount /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'review'} title="Send for review" okText="Send for review" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void form.validateFields().then((values: { reviewerId?: string | null }) => run('Sent to the reviewer.', () => requestFormReview(id, values.reviewerId).then(set)))}>
        {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
        <Typography.Paragraph>A second person reads the assessment before it is signed. The form cannot be changed while it waits.</Typography.Paragraph>
        {v.todo.length > 0 && <Typography.Paragraph type="warning">{v.todo.length === 1 ? 'One item is' : `${v.todo.length} items are`} still empty on the form. The reviewer will see them.</Typography.Paragraph>}
        <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="reviewerId" label="Reviewer (optional)" extra="Leave empty to send it to your supervisor."><UserInput /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'return'} title="Return for changes" okText="Return it" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void form.validateFields().then((values: { comment: string }) => run('Returned to the author with your comment.', () => decideFormReview(id, 'returned', values.comment).then(set)))}>
        {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
        <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="comment" label="What needs to change" rules={[{ required: true, whitespace: true, message: 'Say what needs to change.' }]}><Input.TextArea rows={3} maxLength={2000} showCount /></Form.Item>
        </Form>
      </Modal>

      <Modal open={typeof dialog === 'object' && dialog !== null} title="Clear the hold" okText="Clear the hold" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void form.validateFields().then((values: { how: string }) => run('The hold is cleared.', () => clearFormHold((dialog as { hold: string }).hold, values.how).then(set)))}>
        {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
        <Typography.Paragraph>Only a person clears a hold. It is recorded with your name and the time, and it is refused while the cause is still there.</Typography.Paragraph>
        <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="how" label="How was the cause resolved?" rules={[{ required: true, whitespace: true, message: 'Say how the cause was resolved.' }]}><Input.TextArea rows={3} maxLength={1000} showCount /></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog === 'cancel'} title="Cancel this draft" okText="Cancel the draft" okButtonProps={{ danger: true }} cancelText="Keep it" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void form.validateFields().then((values: { reason: string }) => run('The draft was cancelled.', () => cancelForm(id, values.reason)).then((result) => { if (result) navigate(back.to); }))}>
        {problem && <Alert className="pf-alert" type="error" showIcon title={problem} />}
        <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="reason" label="Why the draft is cancelled" rules={[{ required: true, whitespace: true, message: 'Say why the draft is cancelled.' }]}><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
