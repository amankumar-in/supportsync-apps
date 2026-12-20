// One filled-in form: fill it page by page with autosave, see scores and alerts as answers come in,
// complete it, sign it, send it to the member, verify what a member sent, amend it after signing,
// submit it for review, and reassess. Nothing is sent or signed without a person pressing a button.
import { CheckCircleOutlined, EditOutlined, ExclamationCircleOutlined, FileDoneOutlined, HistoryOutlined, LinkOutlined, PrinterOutlined, ReloadOutlined, SendOutlined, WarningOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, Descriptions, Divider, Dropdown, Input, List, Modal, Progress, Radio, Segmented, Select, Space, Steps, Tag, Timeline, Tooltip, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { cGet, cPatch, cPost, errorText, useClinical, useClinicalReference, useRefreshClinical, type ResponseView, type ScorePoint } from '../api';
import { FormRenderer, focusFormField, ScoreDisplay, useFormEvaluation } from '../FormRenderer';
import { tr, type Answers, type Lang } from '../forms-eval';
import { LoadError, MemberLink, PageHead, SeverityTag, useAsk } from '../shared';

const STATUS: Record<string, { label: string; color?: string }> = { draft: { label: 'In progress', color: 'gold' }, completed: { label: 'Completed', color: 'blue' }, signed: { label: 'Signed', color: 'green' }, amended: { label: 'Signed and amended', color: 'purple' } };

export function ResponsePage() {
  const { id } = useParams();
  const query = useClinical<ResponseView>(['response', id], id ? `/responses/${id}` : null);
  if (query.isLoading) return <div className="ss-page"><Card loading /></div>;
  if (query.error || !query.data) return <div className="ss-page"><LoadError page error={query.error} onRetry={() => void query.refetch()} /></div>;
  return <ResponseScreen key={query.data.response.id} initial={query.data} />;
}

function ResponseScreen({ initial }: { initial: ResponseView }) {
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
  const editable = r.status === 'draft' && can('form_response.edit');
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
      void message.error(errorText(e, 'Your answers could not be saved. They are still on screen; try again.'));
      pending.current = next;
    }
  }, [r.id, message]);
  const onChange = (next: Answers) => {
    setAnswers(next);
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

  const complete = async () => {
    setShowErrors(true);
    if (evaluation && !evaluation.complete) {
      const first = evaluation.errors[0];
      if (first) {
        const target = reachable.findIndex((p) => def.pages.find((dp) => dp.key === p.key)?.sections.some((s) => s.fields.some((f) => f.key === first.field.split('.')[0])));
        if (target >= 0) setPageIndex(target);
        window.setTimeout(() => focusFormField('ff', first.field.split('.')[0]!), 60);
      }
      void message.warning(`${evaluation.errors.length} ${evaluation.errors.length === 1 ? 'answer needs' : 'answers need'} attention before the form can be completed.`);
      return;
    }
    const result = await act('complete', () => cPost<ResponseView>(`/responses/${r.id}/complete`, { answers }), 'Form completed');
    if (result && 'tasks' in result && result.tasks?.length) void message.info(`${result.tasks.length} follow-up ${result.tasks.length === 1 ? 'task was' : 'tasks were'} created from the answers.`);
  };
  const sign = () => modal.confirm({
    title: 'Sign this form?', icon: <FileDoneOutlined />, okText: 'Sign',
    content: <span>You are signing as <strong>{meta.user.name}</strong>. After signing, answers can only be corrected with an amendment that keeps the original.</span>,
    onOk: () => act('sign', () => cPost<ResponseView>(`/responses/${r.id}/sign`), 'Signed'),
  });
  const amend = async () => {
    const reason = await ask({ title: 'Amend a signed form', label: 'Why is it being amended?', required: true, okText: 'Next' });
    if (!reason) return;
    const text = await ask({ title: 'Amend a signed form', label: 'The correction (the original answers stay as they are)', required: true, rows: 6, okText: 'Save amendment' });
    if (!text) return;
    await act('amend', () => cPost<ResponseView>(`/responses/${r.id}/amend`, { reason, text }), 'Amendment saved');
  };
  const reassess = async () => {
    const next = await act('reassess', () => cPost<ResponseView>(`/responses/${r.id}/reassess`));
    if (next) navigate(`/forms/responses/${next.response.id}`);
  };
  const submitReview = async () => { await act('review', async () => { await cPost(`/responses/${r.id}/submit-for-review`, {}); return cGet<ResponseView>(`/responses/${r.id}`); }, 'Sent for review'); };
  const decide = async (decision: 'approved' | 'returned') => {
    const comment = await ask({ title: decision === 'approved' ? 'Approve this form' : 'Return this form', label: decision === 'approved' ? 'Comment' : 'What needs to change?', required: decision === 'returned' });
    if (comment === null) return;
    await act('decide', async () => { await cPost(`/responses/${r.id}/review`, { decision, comment }); return cGet<ResponseView>(`/responses/${r.id}`); }, decision === 'approved' ? 'Approved' : 'Returned');
  };

  const isMemberReported = r.fill_source === 'member' && !r.verified && r.status !== 'draft';
  const actions = (
    <Space wrap>
      <Typography.Text type="secondary" className="cl-save-state" role="status" aria-live="polite">{editable ? { saved: 'All changes saved', saving: 'Saving…', unsaved: 'Unsaved changes', failed: 'Not saved' }[saveState] : ''}</Typography.Text>
      {def.languages.length > 1 && <Segmented size="small" value={lang} onChange={(v) => setLang(v as Lang)} options={def.languages.map((l) => ({ value: l, label: l === 'es' ? 'Español' : 'English' }))} aria-label="Language" />}
      {editable && <Button icon={<SendOutlined />} onClick={() => setLinkOpen(true)}>Send to member</Button>}
      {editable && <Button type="primary" icon={<CheckCircleOutlined />} loading={busy === 'complete'} onClick={() => void complete()}>Complete</Button>}
      {r.status === 'completed' && (view.needsSignature !== false) && can('notes.sign') && <Button type="primary" icon={<FileDoneOutlined />} loading={busy === 'sign'} onClick={sign}>Sign</Button>}
      <Dropdown trigger={['click']} menu={{ items: [
        { key: 'print', icon: <PrinterOutlined />, label: 'Print or save as PDF' },
        ...(r.status !== 'draft' && r.review_status !== 'pending' ? [{ key: 'review', icon: <SendOutlined />, label: 'Send to a supervisor for review' }] : []),
        ...(r.review_status === 'pending' && can('notes.cosign') ? [{ key: 'approve', label: 'Approve' }, { key: 'return', label: 'Return with a comment' }] : []),
        ...(['signed', 'amended'].includes(r.status) && can('notes.amend_signed') ? [{ key: 'amend', icon: <EditOutlined />, label: 'Amend' }] : []),
        ...(r.status !== 'draft' ? [{ key: 'reassess', icon: <ReloadOutlined />, label: 'Give it again (reassess)' }] : []),
        { key: 'history', icon: <HistoryOutlined />, label: 'History of changes' },
      ], onClick: ({ key }) => {
        if (key === 'print') navigate(`/forms/responses/${r.id}/print`);
        else if (key === 'review') void submitReview();
        else if (key === 'approve') void decide('approved');
        else if (key === 'return') void decide('returned');
        else if (key === 'amend') void amend();
        else if (key === 'reassess') void reassess();
        else if (key === 'history') navigate(`/o/form_response/${r.id}`);
      } }}><Button>More</Button></Dropdown>
    </Space>
  );

  const memberName = (r._labels as Record<string, string> | undefined)?.member_id;
  return (
    <div className="ss-page cl-response">
      <PageHead
        kind={<span>{r.number} · <MemberLink id={r.member_id} name={memberName} /></span>}
        title={tr(def.title, lang) || r.form_name}
        tags={<><Tag color={STATUS[r.status]?.color}>{STATUS[r.status]?.label}</Tag>{r.version && <Tag>Version {r.version}</Tag>}{r.practice_mode && <Tag color="orange">Practice</Tag>}{r.review_status === 'pending' && <Tag color="gold">Waiting for review</Tag>}{r.review_status === 'returned' && <Tag color="red">Returned</Tag>}</>}
        sub={<span>Given {formatDate(r.administered_on)}{r.signed_at ? ` · signed ${formatDateTime(r.signed_at)} by ${r.signer_name}${r.signer_credentials ? `, ${r.signer_credentials}` : ''}` : ''}</span>}
        back="/forms/responses" extra={actions}
      />
      {view.watermark && <Alert type="warning" showIcon className="ss-gap-bottom" title={`${view.watermark}: this tool is in practice mode until the agency is designated to use it for referrals.`} />}
      {r.review_status === 'returned' && r.review_comment && <Alert type="error" showIcon className="ss-gap-bottom" title="Returned by the reviewer" description={r.review_comment} />}
      {isMemberReported && <VerifyBanner view={view} onDone={(next) => { setView(next); refresh(); }} />}
      <div className="cl-response-grid">
        <div className="cl-response-main">
          {reachable.length > 1 && editable && (
            <Steps size="small" current={Math.min(pageIndex, reachable.length - 1)} onChange={setPageIndex} className="cl-response-steps"
              items={reachable.map((p) => ({ title: tr(def.pages.find((x) => x.key === p.key)?.title, lang) || 'Page' }))} />
          )}
          {editable && evaluation && <Progress percent={evaluation.progress.percent} size="small" format={() => `${evaluation.progress.answered} of ${evaluation.progress.total} answered`} className="cl-response-progress" />}
          <Card className="cl-response-card">
            <FormRenderer def={def} answers={answers} onChange={editable ? onChange : undefined} evaluation={evaluation} ctx={ctx} lang={lang} readOnly={!editable} showErrors={showErrors} pageKey={editable && reachable.length > 1 ? page?.key : undefined} staffNotes />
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
          {evaluation?.stop && <Alert type="error" showIcon icon={<WarningOutlined />} title="Stopped early" description={evaluation.stop.message} />}
          {(evaluation?.alerts.length ?? 0) > 0 && (
            <Card size="small" title={<span><ExclamationCircleOutlined /> Alerts</span>}>
              <List size="small" dataSource={evaluation!.alerts} renderItem={(a) => <List.Item><Space orientation="vertical" size={2}><SeverityTag severity={a.severity} /><span>{a.message}</span>{a.task && <Typography.Text type="secondary" className="cl-muted">A follow-up task is created when the form is completed.</Typography.Text>}</Space></List.Item>} />
            </Card>
          )}
          {scores.length > 0 && (
            <Card size="small" title="Scores">
              {scores.map((s) => <div key={s.key} className="cl-score-row"><Typography.Text type="secondary">{s.label}</Typography.Text><ScoreDisplay evaluation={evaluation} scoreKey={s.key} lang={lang} large={scores.length === 1} /></div>)}
              <Typography.Paragraph type="secondary" className="cl-muted">Scores support clinical judgment; they do not replace it.</Typography.Paragraph>
            </Card>
          )}
          <Trend memberId={r.member_id} formKey={r.form_key} current={r.id} />
          {r.form_key?.startsWith('dhcs_8765') && r.status !== 'draft' && <ScreeningOverride responseId={r.id} override={r.override} onDone={(next) => { setView((old) => ({ ...old, response: { ...old.response, ...next } })); refresh(); }} />}
          <Card size="small" title="About this form">
            <Descriptions size="small" column={1} items={[
              { key: 'by', label: 'Filled in by', children: r.fill_source === 'member' ? 'The member' : r.fill_source === 'staff_assisted' ? 'Staff with the member' : 'Staff' },
              { key: 'lang', label: 'Language', children: r.language === 'es' ? 'Spanish' : 'English' },
              ...(r.due_date ? [{ key: 'due', label: 'Due', children: formatDate(r.due_date) }] : []),
              ...(r.prior_response_id ? [{ key: 'prior', label: 'Earlier', children: <a onClick={() => navigate(`/forms/responses/${r.prior_response_id}`)}>Open the earlier one</a> }] : []),
              ...(r.link_expires_at ? [{ key: 'link', label: 'Member link', children: r.link_used_at ? `Used ${formatDateTime(r.link_used_at)}` : `Open until ${formatDateTime(r.link_expires_at)}` }] : []),
              ...(def.source ? [{ key: 'src', label: 'Source', children: String(def.source) }] : []),
            ]} />
            {def.license?.attribution && <Typography.Paragraph type="secondary" className="cl-muted">{def.license.attribution}</Typography.Paragraph>}
          </Card>
        </aside>
      </div>
      {linkOpen && <MemberLinkDialog responseId={r.id} onClose={() => { setLinkOpen(false); if (params.get('send')) { params.delete('send'); setParams(params, { replace: true }); } void client.invalidateQueries({ queryKey: ['clinical', 'response', r.id] }); }} />}
      <Divider className="cl-no-print" />
    </div>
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
function VerifyBanner({ view, onDone }: { view: ResponseView; onDone: (next: ResponseView) => void }) {
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const fields = view.definition.pages.flatMap((p) => p.sections.flatMap((s) => s.fields)).filter((f) => view.response.answers?.[f.key] !== undefined && !['heading', 'instructions', 'calculated', 'score'].includes(f.type));
  const [accept, setAccept] = useState<string[]>(fields.map((f) => f.key));
  return (
    <>
      <Alert type="warning" showIcon className="ss-gap-bottom" title="The member filled this in themselves. Check the answers with them before relying on them." action={<Button size="small" type="primary" onClick={() => setOpen(true)}>Check answers</Button>} />
      <Modal open={open} title="Check the member's answers" okText="Confirm checked answers" onCancel={() => setOpen(false)} width={640} destroyOnHidden
        onOk={async () => { try { onDone(await cPost<ResponseView>(`/responses/${view.response.id}/verify`, { acceptFields: accept })); setOpen(false); void message.success('Answers checked'); } catch (e) { void message.error(errorText(e)); } }}>
        <Typography.Paragraph type="secondary">Only checked answers update the member's record. Unchecked ones stay as "member-reported".</Typography.Paragraph>
        <Checkbox.Group value={accept} onChange={(v) => setAccept(v as string[])} className="cl-verify-list">
          {fields.map((f) => <Checkbox key={f.key} value={f.key}><strong>{tr(f.label)}</strong>: {String(view.response.answers?.[f.key] ?? '')}</Checkbox>)}
        </Checkbox.Group>
      </Modal>
    </>
  );
}

/** A single-use link for the member to fill the form on their own phone or computer. */
function MemberLinkDialog({ responseId, onClose }: { responseId: string; onClose: () => void }) {
  const { message } = App.useApp();
  const [days, setDays] = useState(7);
  const [link, setLink] = useState<{ path: string; expiresAt: string } | null>(null);
  const make = async () => { try { setLink(await cPost(`/responses/${responseId}/member-link`, { days })); } catch (e) { void message.error(errorText(e)); } };
  const url = link ? `${location.origin}${link.path}` : '';
  return (
    <Modal open title="Send the form to the member" onCancel={onClose} footer={<Button onClick={onClose}>Done</Button>} destroyOnHidden>
      <Typography.Paragraph type="secondary">The link opens this form for the member, with no sign-in. It works once, until it expires. Their answers come back marked as member-reported until you check them.</Typography.Paragraph>
      <Space><span>Open for</span><Select value={days} onChange={setDays} options={[1, 3, 7, 14, 30].map((d) => ({ value: d, label: `${d} ${d === 1 ? 'day' : 'days'}` }))} aria-label="How long the link works" /><Button type="primary" icon={<LinkOutlined />} onClick={() => void make()}>Make the link</Button></Space>
      {link && (
        <div className="ss-gap-top">
          <Input.Search readOnly value={url} enterButton="Copy" onSearch={() => { void navigator.clipboard.writeText(url); void message.success('Link copied. Send it by text or email.'); }} aria-label="Member link" />
          <Typography.Text type="secondary">Works until {formatDateTime(link.expiresAt)}. This is the only time the link is shown.</Typography.Text>
        </div>
      )}
    </Modal>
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
      {override ? <Typography.Text>Overridden to {String(override.reason).toLowerCase()} by a {String(override.practitionerType)}: {String(override.rationale ?? '')}</Typography.Text> : <Typography.Text type="secondary">A licensed practitioner can change the screening result when their judgment differs.</Typography.Text>}
      {!override && <Button className="ss-gap-top" size="small" onClick={() => setOpen(true)}>Override the result</Button>}
      <Modal open={open} title="Override the screening result" okText="Save override" okButtonProps={{ disabled: !type || !reason || rationale.trim().length < 5 }} onCancel={() => setOpen(false)} destroyOnHidden
        onOk={async () => { try { const r = await cPost<{ response: Record<string, unknown> }>(`/responses/${responseId}/override`, { practitionerType: type, reason, rationale }); onDone(r.response); setOpen(false); } catch (e) { void message.error(errorText(e)); } }}>
        <Space orientation="vertical" className="ss-full">
          <Select placeholder="Your practitioner type" value={type} onChange={setType} options={(o?.practitionerTypes ?? []).map((t) => ({ value: t, label: t }))} aria-label="Practitioner type" />
          <Radio.Group value={reason} onChange={(e) => setReason(e.target.value)} className="cl-stack-radio">
            {Object.entries(o?.reasons ?? {}).map(([k, v]) => <Radio key={k} value={k}>{v.text}</Radio>)}
          </Radio.Group>
          <Input.TextArea placeholder="Your clinical reasoning" value={rationale} onChange={(e) => setRationale(e.target.value)} autoSize={{ minRows: 3, maxRows: 6 }} maxLength={2000} aria-label="Clinical reasoning" />
        </Space>
      </Modal>
    </Card>
  );
}
