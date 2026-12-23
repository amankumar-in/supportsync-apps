// One filled-in form: fill it page by page with autosave, see scores and alerts as answers come in,
// complete it, sign it, send it to the member, verify what a member sent, amend it after signing,
// submit it for review, and reassess. Nothing is sent or signed without a person pressing a button.
import { useSeen } from '../../../lib/recent';
import { belongsTo } from '../../../lib/belongs';
import { download, api } from '../../../lib/api';
import { Icon } from '../../../ui/Icon';
import { Head, MoreActions, Notice, Page, Status, type Tone } from '../../../ui/Page';
import { Comments, SendDialog } from './ResponseParts';
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Checkbox, Descriptions, Input, List, Modal, Progress, Radio, Segmented, Select, Space, Steps, Timeline, Tooltip, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { cGet, cPatch, cPost, errorText, useClinical, useClinicalReference, useRefreshClinical, type ResponseView, type ScorePoint } from '../api';
import { ASSISTANT_MARK, useAssistantAnswers } from '../../assistant/filled';
import { Phrases } from '../notes/phrases';
import { FormRenderer, focusFormField, ScoreDisplay, useFormEvaluation } from '../FormRenderer';
import { tr, type Answers, type Lang } from '../forms-eval';
import { LoadError, MemberLink, SeverityTag, useAsk } from '../shared';
import { openQuestions, unansweredWords, type Unanswered } from '../forms-eval';
import { OpenQuestions } from './OpenQuestions';
import { DocumentPage, useDocumentPen } from '../../../ui/document/pen';

const STATUS: Record<string, { label: string; tone: Tone }> = { draft: { label: 'In progress', tone: 'warn' }, completed: { label: 'Completed', tone: 'info' }, signed: { label: 'Signed', tone: 'good' }, amended: { label: 'Amended', tone: 'good' } };

export function ResponsePage() {
  const { id } = useParams(); useSeen('form_response', id);
  const query = useClinical<ResponseView>(['response', id], id ? `/responses/${id}` : null);
  const { can, meta } = useMeta(); const writes = query.data?.response.status === 'draft' && can('form_response.edit'); const pen = useDocumentPen('form_response', id ?? '', writes, query.refetch, query.data?.response.updated_at);
  if (query.isLoading) return <Page><Card loading /></Page>;
  if (query.error || !query.data) return <Page><LoadError page error={query.error} onRetry={() => void query.refetch()} /></Page>;
  return <DocumentPage pen={pen} me={meta.user.id}><ResponseScreen key={`${query.data.response.id}-${pen.copy}`} initial={query.data} reading={pen.reading} /></DocumentPage>;
}

function ResponseScreen({ initial, reading }: { initial: ResponseView; /** Another window writes in it. */ reading: boolean }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { message, modal } = App.useApp();
  const { can, meta } = useMeta();
  const client = useQueryClient();
  const refresh = useRefreshClinical();
  const ask = useAsk();
  const [view, setView] = useState<ResponseView>(initial);
  const r = view.response;
  const def = view.definition;
  const [correcting, setCorrecting] = useState(false);
  const drafting = r.status === 'draft' && can('form_response.edit') && !reading;
  const editable = drafting || correcting;
  const extra = r as unknown as { signature_status?: string | null; signature_request_id?: string | null; answer_source?: string | null };
  const correctable = (view as unknown as { correctable?: boolean }).correctable && can('form_response.edit');
  const [answers, setAnswers] = useState<Answers>(r.answers ?? {});
  const [lang, setLang] = useState<Lang>((r.language as Lang) ?? 'en');
  const [pageIndex, setPageIndex] = useState(0);
  const [showErrors, setShowErrors] = useState(false);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'unsaved' | 'failed'>('saved');
  const [busy, setBusy] = useState<string | null>(null);
  const [linkOpen, setLinkOpen] = useState(params.get('send') === '1');
  const ctx = useMemo(() => ({ member: { age: (r as Record<string, unknown>).member_age ?? null } }), [r]);
  const evaluation = useFormEvaluation(def, answers, { ctx, lang }) ?? view.evaluation;
  const reachable = (evaluation?.pages ?? def.pages.map((p) => ({ key: p.key, visible: true, reachable: true }))).filter((p) => p.visible && p.reachable);
  const page = reachable[Math.min(pageIndex, reachable.length - 1)];
  const scores = Object.values(evaluation?.scores ?? {});
  const versionRef = useRef<string | undefined>(r.updated_at as string | undefined);

  // ----- Autosave -----
  const pending = useRef<Answers | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const flush = useCallback(async () => {
    const next = pending.current;
    if (!next) return;
    pending.current = null;
    setSaveState('saving');
    try {
      const saved = await cPatch<ResponseView>(`/responses/${r.id}`, { answers: next, version: versionRef.current });
      versionRef.current = saved.response.updated_at as string | undefined;
      setView((old) => ({ ...saved, definition: old.definition }));
      setSaveState(pending.current ? 'unsaved' : 'saved');
    } catch (e) {
      setSaveState('failed');
      void message.error(errorText(e, 'Could not save your answers. Retry.'));
      pending.current = next;
    }
  }, [r.id, message]);
  const onChange = (next: Answers) => {
    setAnswers(next);
    // A correction is saved as one step, with its reason.
    if (correcting) return;
    pending.current = next;
    setSaveState('unsaved');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 900);
  };
  useEffect(() => () => { window.clearTimeout(timer.current); void flush(); }, [flush]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (pending.current) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const act = async (name: string, work: () => Promise<ResponseView | void>, done?: string) => {
    setBusy(name);
    try {
      window.clearTimeout(timer.current); await flush();
      const next = await work();
      if (next) { setView((old) => ({ ...next, definition: next.definition ?? old.definition })); setAnswers(next.response.answers ?? answers); versionRef.current = next.response.updated_at as string | undefined; }
      if (done) void message.success(done);
      refresh();
      return next;
    } catch (e) {
      const fields = (e as { fields?: Array<{ path: string; message: string }> }).fields;
      if (fields?.length) { setShowErrors(true); const first = fields[0]!.path.replace(/^answers\./, ''); focusFormField('ff', first); }
      void message.error(errorText(e));
    } finally { setBusy(null); }
  };

  const goTo = (field: string) => {
    const key = field.split('.')[0]!; const target = reachable.findIndex((p) => def.pages.find((dp) => dp.key === p.key)?.sections.some((s) => s.fields.some((f) => f.key === key)));
    if (target >= 0) setPageIndex(target); window.setTimeout(() => focusFormField('ff', key), 60);
  };
  const [listing, setListing] = useState(false); const open = evaluation && r.category === 'assessment' && r.fill_source !== 'member' ? openQuestions(def, evaluation, lang) : [];
  const complete = async (unanswered?: Unanswered[]) => {
    setShowErrors(true);
    if (!unanswered && r.category === 'assessment' && evaluation && (open.length > 0 || !evaluation.complete)) { setListing(true); return; }
    if (evaluation && !evaluation.complete) {
      const first = evaluation.errors[0];
      if (first) {
        const target = reachable.findIndex((p) => def.pages.find((dp) => dp.key === p.key)?.sections.some((s) => s.fields.some((f) => f.key === first.field.split('.')[0])));
        if (target >= 0) setPageIndex(target);
        window.setTimeout(() => focusFormField('ff', first.field.split('.')[0]!), 60);
      }
      void message.warning(`${evaluation.errors.length} ${evaluation.errors.length === 1 ? 'answer needs' : 'answers need'} correction before you can complete the form.`);
      return;
    }
    const result = await act('complete', () => cPost<ResponseView>(`/responses/${r.id}/complete`, { answers, unanswered: unanswered ?? [] }), 'Form completed');
    if (result) setListing(false);
    if (result && 'tasks' in result && result.tasks?.length) void message.info(`${result.tasks.length} follow-up ${result.tasks.length === 1 ? 'task' : 'tasks'} created`);
  };
  const sign = () => modal.confirm({
    title: 'Sign form?', okText: 'Sign form',
    content: <span>Signing as <strong>{meta.user.name}</strong>. After signing, changes require an amendment.</span>,
    onOk: () => act('sign', () => cPost<ResponseView>(`/responses/${r.id}/sign`), 'Signed'),
  });
  const amend = async () => {
    const reason = await ask({ title: 'Amend signed form', label: 'Reason', required: true, okText: 'Next' });
    if (!reason) return;
    const text = await ask({ title: 'Amend signed form', label: 'Amendment text', required: true, rows: 6, okText: 'Save amendment' });
    if (!text) return;
    await act('amend', () => cPost<ResponseView>(`/responses/${r.id}/amend`, { reason, text }), 'Amendment saved');
  };
  const reassess = async () => {
    const next = await act('reassess', () => cPost<ResponseView>(`/responses/${r.id}/reassess`));
    if (next) navigate(`/forms/responses/${next.response.id}`);
  };
  const submitReview = async () => { await act('review', async () => { await cPost(`/responses/${r.id}/submit-for-review`, {}); return cGet<ResponseView>(`/responses/${r.id}`); }, 'Submitted for review'); };
  const decide = async (decision: 'approved' | 'returned') => {
    const comment = await ask({ title: decision === 'approved' ? 'Approve form' : 'Return form', label: decision === 'approved' ? 'Comment' : 'Comments', required: decision === 'returned' });
    if (comment === null) return;
    await act('decide', async () => { await cPost(`/responses/${r.id}/review`, { decision, comment }); return cGet<ResponseView>(`/responses/${r.id}`); }, decision === 'approved' ? 'Approved' : 'Returned');
  };

  const saveCorrection = async () => {
    const reason = await ask({ title: 'Save correction', label: 'Reason', required: true, okText: 'Save correction' });
    if (!reason) return;
    const done = await act('correct', async () => { await api('/api/actions/correct_form_response', { json: { response_id: r.id, answers, reason } }); return cGet<ResponseView>(`/responses/${r.id}`); }, 'Correction saved');
    if (done) setCorrecting(false);
  };
  const remove = async () => {
    const reason = await ask({ title: 'Delete this response?', label: 'Reason', required: true, okText: 'Delete response', danger: true, intro: 'It is removed from the member’s record.' });
    if (!reason) return;
    try { await api('/api/actions/delete_form_response', { json: { response_id: r.id, reason } }); refresh(); void message.success('Response deleted'); navigate('/forms/responses'); }
    catch (e) { void message.error(errorText(e)); }
  };
  const signHere = async () => {
    try { const x = await api<{ url: string }>('/api/actions/sign_form_in_person', { json: { response_id: r.id } }); window.location.assign(x.url); }
    catch (e) { void message.error(errorText(e)); }
  };
  const written = useAssistantAnswers('form_response', r.status === 'signed' ? undefined : r.id, r.updated_at as string);
  const carried = (r as unknown as { carried?: { from: string; values: Answers } | null }).carried;
  // Carried from the member's last copy: marked until someone confirms or changes it.
  const [toConfirm, setToConfirm] = useState<string[]>([]);
  useEffect(() => {
    if (!toConfirm.length) return;
    setToConfirm([]);
    void act('confirm', () => cPatch<ResponseView>(`/responses/${r.id}`, { answers, confirmed: toConfirm, version: versionRef.current }));
    // Runs once for each press.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toConfirm]);
  const stillCarried = Object.entries(carried?.values ?? {}).filter(([k, v]) => JSON.stringify(answers[k] ?? null) === JSON.stringify(v)).map(([k]) => k);
  const marks = Object.fromEntries([
    ...stillCarried.map((k) => [k, <span key={k}>Carried from {carried!.from}{drafting && <Button type="link" size="small" onClick={() => setToConfirm([k])}>Confirm</Button>}</span>] as const),
    ...[...written].map((k) => [k, ASSISTANT_MARK] as const),
  ]);
  const isMemberReported = r.fill_source === 'member' && !r.verified && r.status !== 'draft';
  const waiting = extra.signature_status === 'waiting';
  const main = drafting ? <Button type="primary" loading={busy === 'complete'} onClick={() => void complete()}>Complete form</Button>
    : correcting ? <Button type="primary" loading={busy === 'correct'} onClick={() => void saveCorrection()}>Save correction</Button>
      : r.status === 'completed' && view.needsSignature !== false && can('notes.sign') ? <Button type="primary" icon={<Icon name="signature" />} loading={busy === 'sign'} onClick={sign}>Sign form</Button> : null;
  const menu = [
    { key: 'pdf', label: 'Download PDF', onClick: () => void download(`/api/forms/responses/${r.id}/pdf`).catch((e: unknown) => void message.error(errorText(e))) },
    { key: 'print', label: 'Print', onClick: () => navigate(`/forms/responses/${r.id}/print`) },
    ...(drafting && can('forms.assign') ? [{ key: 'send', label: 'Send to member', onClick: () => setLinkOpen(true) }] : []),
    ...(correctable && !correcting ? [{ key: 'correct', label: 'Correct answers', onClick: () => setCorrecting(true) }] : []),
    ...(r.status !== 'draft' && r.review_status !== 'pending' ? [{ key: 'review', label: 'Submit for review', onClick: () => void submitReview() }] : []),
    ...(r.review_status === 'pending' && can('notes.cosign') ? [{ key: 'approve', label: 'Approve', onClick: () => void decide('approved') }, { key: 'return', label: 'Return', onClick: () => void decide('returned') }] : []),
    ...(['signed', 'amended'].includes(r.status) && can('notes.amend_signed') ? [{ key: 'amend', label: 'Amend form', onClick: () => void amend() }] : []),
    ...(r.status !== 'draft' ? [{ key: 'reassess', label: 'Reassess', onClick: () => void reassess() }] : []),
    { key: 'history', label: 'Audit trail', onClick: () => navigate(`/o/form_response/${r.id}`) },
    ...(!['signed', 'amended'].includes(r.status) && extra.signature_status !== 'signed' && can('form_response.delete') ? [{ type: 'divider' as const }, { key: 'delete', label: 'Delete response', danger: true, onClick: () => void remove() }] : []),
  ];
  const actions = (
    <>
      {def.languages.length > 1 && <Segmented value={lang} onChange={(v) => setLang(v as Lang)} options={def.languages.map((l) => ({ value: l, label: l === 'es' ? 'Español' : 'English' }))} aria-label="Language" />}
      {correcting && <Button onClick={() => { setCorrecting(false); setAnswers(r.answers ?? {}); }}>Cancel</Button>}
      <MoreActions items={menu} />
      {main}
    </>
  );

  const words = new Map(((r.unanswered as Unanswered[] | null) ?? []).map((u) => [u.field, unansweredWords(u)]));
  const memberName = (r._labels as Record<string, string> | undefined)?.member_id;
  return (
    <Page className="cl-response">
      {drafting && evaluation && r.category === 'assessment' && <OpenQuestions shown={listing} needed={evaluation.errors.map((e) => ({ field: e.field, message: e.message }))} open={open} busy={busy === 'complete'} onClose={() => setListing(false)} onGo={(f) => { setListing(false); goTo(f); }} onDone={(list) => void complete(list)} />}
      <Head
        back={belongsTo(r, can) ?? { to: '/forms/responses', label: 'Form responses' }}
        title={tr(def.title, lang) || r.form_name}
        status={<Status tone={STATUS[r.status]?.tone ?? 'none'}>{STATUS[r.status]?.label}</Status>}
        about={<><span>{r.number} · <MemberLink id={r.member_id} name={memberName} /></span><span>Administered {formatDate(r.administered_on)}{r.version ? ` · Version ${r.version}` : ''}{r.signed_at ? ` · Signed ${formatDateTime(r.signed_at)} by ${r.signer_name}${r.signer_credentials ? `, ${r.signer_credentials}` : ''}` : ''}</span>{drafting && <span role="status" aria-live="polite">{{ saved: 'Saved', saving: 'Saving…', unsaved: 'Unsaved changes', failed: 'Not saved' }[saveState]}</span>}</>}
        actions={<div className="pg-actions cl-no-print">{actions}</div>}
      />
      <Notice of={[
        evaluation?.stop && { tone: 'bad', title: 'Stopped early', why: evaluation.stop.message },
        r.review_status === 'returned' && r.review_comment && { tone: 'bad', title: 'Returned', why: r.review_comment },
        isMemberReported && { tone: 'warn', title: 'Member-reported answers. Check them before use.', action: <VerifyButton view={view} onDone={(next) => { setView(next); refresh(); }} /> },
        drafting && stillCarried.length > 0 && { tone: 'warn', title: `${stillCarried.length} answer${stillCarried.length === 1 ? ' is' : 's are'} carried from ${carried!.from}`, action: <Button onClick={() => setToConfirm(stillCarried)}>Confirm all</Button> },
        waiting && { tone: 'warn', title: 'Waiting for signature', action: extra.signature_request_id ? <><Button onClick={() => void signHere()}>Sign in person</Button> <Button type="link" onClick={() => navigate(`/documents/signing/${extra.signature_request_id}`)}>Open request</Button></> : undefined },
        extra.signature_status === 'declined' && { tone: 'bad', title: 'The signature was declined' },
        r.review_status === 'pending' && { tone: 'info', title: 'Pending review' },
        view.watermark && { tone: 'info', title: view.watermark, why: 'Practice mode until the agency is designated to use this tool for referrals.' },
      ]} />
      <div className="cl-response-grid">
        <div className="cl-response-main">
          {reachable.length > 1 && editable && (
            <Steps size="small" titlePlacement="vertical" current={Math.min(pageIndex, reachable.length - 1)} onChange={setPageIndex} className="cl-response-steps"
              items={reachable.map((p) => ({ title: tr(def.pages.find((x) => x.key === p.key)?.title, lang) || 'Page' }))} />
          )}
          {editable && evaluation && <Progress percent={evaluation.progress.percent} size="small" format={() => `${evaluation.progress.answered} of ${evaluation.progress.total} answered`} className="cl-response-progress" />}
          <Card className="cl-response-card">
            <Phrases memberId={editable ? r.member_id : null}><FormRenderer def={def} answers={answers} onChange={editable ? onChange : undefined} evaluation={evaluation} ctx={ctx} lang={lang} readOnly={!editable} showErrors={showErrors} pageKey={editable && reachable.length > 1 ? page?.key : undefined} staffNotes marks={marks} openWords={words} attachTo={{ object: 'form_response', id: r.id }} /></Phrases>
            {editable && reachable.length > 1 && (
              <div className="cl-response-nav">
                <Button disabled={pageIndex === 0} onClick={() => { setPageIndex(pageIndex - 1); window.scrollTo({ top: 0 }); }}>Back</Button>
                <span className="ss-toolbar-spacer" />
                {pageIndex < reachable.length - 1 ? <Button type="primary" onClick={() => { setPageIndex(pageIndex + 1); window.scrollTo({ top: 0 }); }}>Next</Button> : <Button type="primary" loading={busy === 'complete'} onClick={() => void complete()}>Complete</Button>}
              </div>
            )}
          </Card>
          {(r.amendments?.length ?? 0) > 0 && (
            <Card size="small" title="Amendments" className="ss-gap-top">
              <Timeline items={r.amendments!.map((a) => ({ content: <div><Typography.Text strong>{formatDateTime(a.at)} · {a.by_name ?? a.by}</Typography.Text><div className="cl-muted">Reason: {a.reason}</div><div className="cl-prewrap">{a.text}</div></div> }))} />
            </Card>
          )}
        </div>
        <aside className="cl-response-side">
          {(evaluation?.alerts.length ?? 0) > 0 && (
            <Card size="small" title="Alerts">
              <List size="small" dataSource={evaluation!.alerts} renderItem={(a) => <List.Item><Space orientation="vertical" size={2}><SeverityTag severity={a.severity} /><span>{a.message}</span>{a.task && <Typography.Text type="secondary" className="cl-muted">Creates a follow-up task on completion</Typography.Text>}</Space></List.Item>} />
            </Card>
          )}
          {scores.length > 0 && (
            <Card size="small" title="Scores">
              {scores.map((s) => <div key={s.key} className="cl-score-row"><Typography.Text type="secondary">{s.label}</Typography.Text><ScoreDisplay evaluation={evaluation} scoreKey={s.key} lang={lang} large={scores.length === 1} /></div>)}
            </Card>
          )}
          <Trend memberId={r.member_id} formKey={r.form_key} current={r.id} />
          {r.form_key?.startsWith('dhcs_8765') && r.status !== 'draft' && <ScreeningOverride responseId={r.id} override={r.override} onDone={(next) => { setView((old) => ({ ...old, response: { ...old.response, ...next } })); refresh(); }} />}
          {drafting && r.fill_source === 'staff_assisted' && <Card size="small" title="Answers given"><Select className="ss-full" aria-label="Answers given" allowClear placeholder="Select" value={extra.answer_source ?? undefined} options={[{ value: 'in_person', label: 'In person' }, { value: 'phone', label: 'By phone' }, { value: 'video', label: 'By video' }, { value: 'paper', label: 'From paper' }]} onChange={(answerSource) => void act('source', () => cPatch<ResponseView>(`/responses/${r.id}`, { answers, answerSource: answerSource ?? null, version: versionRef.current }))} /></Card>}
          <Comments responseId={r.id} />
          <Card size="small" title="Form details">
            <Descriptions size="small" column={1} items={[
              { key: 'by', label: 'Completed by', children: r.fill_source === 'member' ? 'Member' : r.fill_source === 'staff_assisted' ? 'Staff with member' : 'Staff' },
              { key: 'lang', label: 'Language', children: r.language === 'es' ? 'Spanish' : 'English' },
              ...(r.due_date ? [{ key: 'due', label: 'Due', children: formatDate(r.due_date) }] : []),
              ...(r.prior_response_id ? [{ key: 'prior', label: 'Prior response', children: <a onClick={() => navigate(`/forms/responses/${r.prior_response_id}`)}>Open</a> }] : []),
              ...(r.link_expires_at ? [{ key: 'link', label: 'Member link', children: r.link_used_at ? `Used ${formatDateTime(r.link_used_at)}` : `Expires ${formatDateTime(r.link_expires_at)}` }] : []),
              ...(def.source ? [{ key: 'src', label: 'Source', children: [def.source.name, def.source.edition].filter(Boolean).join(', ') }] : []),
            ]} />
            {def.license?.attribution && <Typography.Paragraph type="secondary" className="cl-muted">{def.license.attribution}</Typography.Paragraph>}
          </Card>
        </aside>
      </div>
      {linkOpen && <SendDialog responseId={r.id} onClose={() => { setLinkOpen(false); if (params.get('send')) { params.delete('send'); setParams(params, { replace: true }); } void client.invalidateQueries({ queryKey: ['clinical', 'response', r.id] }); }} />}
    </Page>
  );
}

/** Score history for the same tool, newest last, to see change over time. */
function Trend({ memberId, formKey, current }: { memberId: string; formKey: string; current: string }) {
  const q = useClinical<{ points: ScorePoint[] }>(['scores', memberId, formKey], memberId && formKey ? `/members/${memberId}/scores/${formKey}` : null);
  const points = (q.data?.points ?? []).filter((p) => p.total_score !== null);
  if (points.length < 2) return null;
  const max = Math.max(...points.map((p) => p.total_score ?? 0), 1);
  return (
    <Card size="small" title="Over time">
      <div className="cl-trend" role="img" aria-label={`Scores over time: ${points.map((p) => `${formatDate(p.administered_on)} ${p.total_score}`).join(', ')}`}>
        {points.slice(-10).map((p, i) => (
          <Tooltip key={i} title={`${formatDate(p.administered_on)}: ${p.total_score}${p.score_band ? ` (${p.score_band})` : ''}`}>
            <div className={`cl-trend-bar${(p as { id?: string }).id === current ? ' is-current' : ''}`}><span className={`cl-trend-fill cl-h-${Math.round(((p.total_score ?? 0) / max) * 10)}`} /><span className="cl-trend-value">{p.total_score}</span></div>
          </Tooltip>
        ))}
      </div>
    </Card>
  );
}

/** A form the member filled in through a link: staff check each answer before it counts or updates the record. */
function VerifyButton({ view, onDone }: { view: ResponseView; onDone: (next: ResponseView) => void }) {
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const fields = view.definition.pages.flatMap((p) => p.sections.flatMap((s) => s.fields)).filter((f) => view.response.answers?.[f.key] !== undefined && !['heading', 'instructions', 'calculated', 'score'].includes(f.type));
  const [accept, setAccept] = useState<string[]>(fields.map((f) => f.key));
  return (
    <>
      <Button onClick={() => setOpen(true)}>Check answers</Button>
      <Modal open={open} title="Verify member answers" okText="Confirm verified answers" onCancel={() => setOpen(false)} width={640} destroyOnHidden
        onOk={async () => { try { onDone(await cPost<ResponseView>(`/responses/${view.response.id}/verify`, { acceptFields: accept })); setOpen(false); void message.success('Answers verified'); } catch (e) { void message.error(errorText(e)); } }}>
        <Typography.Paragraph type="secondary">Only selected answers update the member record. Others stay member-reported.</Typography.Paragraph>
        <Checkbox.Group value={accept} onChange={(v) => setAccept(v as string[])} className="cl-verify-list">
          {fields.map((f) => <Checkbox key={f.key} value={f.key}><strong>{tr(f.label)}</strong>: {String(view.response.answers?.[f.key] ?? '')}</Checkbox>)}
        </Checkbox.Group>
      </Modal>
    </>
  );
}

/** DHCS adult and youth screening: a practitioner may override the tool's result, with a reason. */
function ScreeningOverride({ responseId, override, onDone }: { responseId: string; override: Record<string, unknown> | null; onDone: (patch: Record<string, unknown>) => void }) {
  const ref = useClinicalReference();
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<string>();
  const [reason, setReason] = useState<'HIGHER' | 'LOWER'>();
  const [rationale, setRationale] = useState('');
  const o = ref.data?.screeningOverride;
  return (
    <Card size="small" title="Clinical override">
      {override ? <Typography.Text>Overridden to {String(override.reason).toLowerCase()} · {String(override.practitioner_type ?? '')} · {String(override.rationale ?? '')}</Typography.Text> : <Typography.Text type="secondary">No override</Typography.Text>}
      {!override && <Button className="ss-gap-top" size="small" onClick={() => setOpen(true)}>Override result</Button>}
      <Modal open={open} title="Override screening result" okText="Save override" okButtonProps={{ disabled: !type || !reason || rationale.trim().length < 5 }} onCancel={() => setOpen(false)} destroyOnHidden
        onOk={async () => { try { const r = await cPost<{ response: Record<string, unknown> }>(`/responses/${responseId}/override`, { practitionerType: type, reason, rationale }); onDone(r.response); setOpen(false); } catch (e) { void message.error(errorText(e)); } }}>
        <Space orientation="vertical" className="ss-full">
          <Select placeholder="Practitioner type" value={type} onChange={setType} options={(o?.practitionerTypes ?? []).map((t) => ({ value: t, label: t }))} aria-label="Practitioner type" />
          <Radio.Group value={reason} onChange={(e) => setReason(e.target.value)} className="cl-stack-radio">
            {Object.entries(o?.reasons ?? {}).map(([k, v]) => <Radio key={k} value={k}>{v.text}</Radio>)}
          </Radio.Group>
          <Input.TextArea placeholder="Rationale" value={rationale} onChange={(e) => setRationale(e.target.value)} autoSize={{ minRows: 3, maxRows: 6 }} maxLength={2000} aria-label="Rationale" />
        </Space>
      </Modal>
    </Card>
  );
}
