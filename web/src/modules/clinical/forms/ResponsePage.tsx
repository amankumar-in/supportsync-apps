// One filled-in form: fill it page by page with autosave, see scores and alerts as answers come in,
// complete it, sign it, send it to the member, verify what a member sent, amend it after signing,
// submit it for review, and reassess. Nothing is sent or signed without a person pressing a button.
import { CheckCircleOutlined, EditOutlined, ExclamationCircleOutlined, FileDoneOutlined, HistoryOutlined, LinkOutlined, PrinterOutlined, ReloadOutlined, SendOutlined, WarningOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, Descriptions, Divider, Dropdown, Input, List, Modal, Progress, Radio, Segmented, Select, Space, Steps, Tag, Timeline, Tooltip, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { listRecords } from '../../../lib/records';
import { cGet, cPatch, cPost, errorText, useClinical, useClinicalReference, useRefreshClinical, type ResponseView, type ScorePoint } from '../api';
import { ASSISTANT_MARK, useAssistantAnswers } from '../../assistant/filled';
import { Phrases } from '../notes/phrases';
import { RecordFiles } from '../../documents/files/RecordFiles';
import { act as runAction } from '../../cards/data';
import { FormRenderer, focusFormField, ScoreDisplay, useFormEvaluation } from '../FormRenderer';
import { tr, type Answers, type Lang } from '../forms-eval';
import { LoadError, MemberLink, PageHead, SeverityTag, useAsk } from '../shared';
import { openQuestions, unansweredWords, type Unanswered } from '../forms-eval';
import { OpenQuestions } from './OpenQuestions';
import { DocumentPage, useDocumentPen } from '../../../ui/document/pen';

const DELIVERY = [{ value: 'in_person', label: 'In person' }, { value: 'telephone', label: 'Telephone' }, { value: 'video', label: 'Video' }, { value: 'member_online', label: 'Member online' }, { value: 'offline_field', label: 'Offline in the field' }];
const STATUS: Record<string, { label: string; color?: string }> = { draft: { label: 'In progress', color: 'gold' }, completed: { label: 'Completed', color: 'blue' }, signed: { label: 'Signed', color: 'green' }, amended: { label: 'Amended', color: 'purple' } };

export function ResponsePage() {
  const { id } = useParams();
  const query = useClinical<ResponseView>(['response', id], id ? `/responses/${id}` : null);
  const { can, meta } = useMeta(); const writes = query.data?.response.status === 'draft' && can('form_response.edit'); const pen = useDocumentPen('form_response', id ?? '', writes, query.refetch, query.data?.response.updated_at);
  if (query.isLoading) return <div className="ss-page"><Card loading /></div>;
  if (query.error || !query.data) return <div className="ss-page"><LoadError page error={query.error} onRetry={() => void query.refetch()} /></div>;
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
  const editable = r.status === 'draft' && can('form_response.edit') && !reading;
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
    pending.current = next;
    setSaveState('unsaved');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 900);
  };
  useEffect(() => () => { window.clearTimeout(timer.current); void flush(); }, [flush]);
  // Answers typed without a connection stay on the page and are saved when it returns.
  useEffect(() => { const back = () => void flush(); window.addEventListener('online', back); return () => window.removeEventListener('online', back); }, [flush]);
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
    title: 'Sign form?', icon: <FileDoneOutlined />, okText: 'Sign form',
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

  const written = useAssistantAnswers('form_response', r.status === 'signed' ? undefined : r.id, r.updated_at as string);
  const marks = Object.fromEntries([...written].map((k) => [k, ASSISTANT_MARK]));
  const isMemberReported = r.fill_source === 'member' && !r.verified && r.status !== 'draft';
  const actions = (
    <Space wrap>
      <Typography.Text type="secondary" className="cl-save-state" role="status" aria-live="polite">{editable ? { saved: 'Saved', saving: 'Saving…', unsaved: 'Unsaved changes', failed: 'Not saved' }[saveState] : ''}</Typography.Text>
      {def.languages.length > 1 && <Segmented size="small" value={lang} onChange={(v) => setLang(v as Lang)} options={def.languages.map((l) => ({ value: l, label: l === 'es' ? 'Español' : 'English' }))} aria-label="Language" />}
      {editable && <Button icon={<SendOutlined />} onClick={() => setLinkOpen(true)}>Send to member</Button>}
      {editable && <Button type="primary" icon={<CheckCircleOutlined />} loading={busy === 'complete'} onClick={() => void complete()}>Complete form</Button>}
      {r.status === 'completed' && (view.needsSignature !== false) && can('notes.sign') && <Button type="primary" icon={<FileDoneOutlined />} loading={busy === 'sign'} onClick={sign}>Sign form</Button>}
      <Dropdown trigger={['click']} menu={{ items: [
        { key: 'print', icon: <PrinterOutlined />, label: 'Print' },
        ...(r.status !== 'draft' && r.review_status !== 'pending' ? [{ key: 'review', icon: <SendOutlined />, label: 'Submit for review' }] : []),
        ...(r.review_status === 'pending' && can('notes.cosign') ? [{ key: 'approve', label: 'Approve' }, { key: 'return', label: 'Return' }] : []),
        ...(['signed', 'amended'].includes(r.status) && can('notes.amend_signed') ? [{ key: 'amend', icon: <EditOutlined />, label: 'Amend form' }] : []),
        ...(r.status !== 'draft' ? [{ key: 'reassess', icon: <ReloadOutlined />, label: 'Reassess' }] : []),
        { key: 'history', icon: <HistoryOutlined />, label: 'Audit trail' },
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

  const words = new Map(((r.unanswered as Unanswered[] | null) ?? []).map((u) => [u.field, unansweredWords(u)]));
  const memberName = (r._labels as Record<string, string> | undefined)?.member_id;
  return (
    <div className="ss-page cl-response">
      {editable && evaluation && r.category === 'assessment' && <OpenQuestions shown={listing} needed={evaluation.errors.map((e) => ({ field: e.field, message: e.message }))} open={open} busy={busy === 'complete'} onClose={() => setListing(false)} onGo={(f) => { setListing(false); goTo(f); }} onDone={(list) => void complete(list)} />}
      <PageHead
        kind={<span>{r.number} · <MemberLink id={r.member_id} name={memberName} /></span>}
        title={tr(def.title, lang) || r.form_name}
        tags={<><Tag color={STATUS[r.status]?.color}>{STATUS[r.status]?.label}</Tag>{r.version && <Tag>v{r.version}</Tag>}{r.practice_mode && <Tag color="orange">Practice</Tag>}{r.review_status === 'pending' && <Tag color="gold">Pending review</Tag>}{r.review_status === 'returned' && <Tag color="red">Returned</Tag>}</>}
        sub={<span>Administered {formatDate(r.administered_on)}{r.signed_at ? ` · Signed ${formatDateTime(r.signed_at)} · ${r.signer_name}${r.signer_credentials ? `, ${r.signer_credentials}` : ''}` : ''}</span>}
        back="/forms/responses" extra={actions}
      />
      {view.watermark && <Alert type="warning" showIcon className="ss-gap-bottom" title={`${view.watermark}: practice mode until the agency is designated to use this tool for referrals.`} />}
      {r.review_status === 'returned' && r.review_comment && <Alert type="error" showIcon className="ss-gap-bottom" title="Returned" description={r.review_comment} />}
      {isMemberReported && <VerifyBanner view={view} onDone={(next) => { setView(next); refresh(); }} />}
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
          {r.form_key === 'dhcs_8765_b' && (
            <Card size="small" title="Supporting documents" className="ss-gap-top">
              {editable && !(answers.b43 || answers.b48) && <Space wrap className="ss-gap-bottom"><Typography.Text type="secondary">No destination contact filled</Typography.Text><Button size="small" onClick={() => void act('destination', async () => { await runAction('fill_destination_contact', { response_id: r.id }); return cGet<ResponseView>(`/responses/${r.id}`); }, 'Destination contact filled')}>Fill destination contact</Button></Space>}
              <RecordFiles object="form_response" id={r.id} label={`${r.number} ${r.form_name}`} />
            </Card>
          )}
          {(r.amendments?.length ?? 0) > 0 && (
            <Card size="small" title="Amendments" className="ss-gap-top">
              <Timeline items={r.amendments!.map((a) => ({ content: <div><Typography.Text strong>{formatDateTime(a.at)} · {a.by_name ?? a.by}</Typography.Text><div className="cl-muted">Reason: {a.reason}</div><div className="cl-prewrap">{a.text}</div></div> }))} />
            </Card>
          )}
        </div>
        <aside className="cl-response-side">
          {evaluation?.stop && <Alert type="error" showIcon icon={<WarningOutlined />} title="Stopped early" description={<>{evaluation.stop.message}{evaluation.stop.outcome === 'crisis' && <><br /><strong>Crisis protocol: </strong><span className="cl-prewrap">{view.crisisProtocol ?? 'No agency crisis protocol is recorded.'}</span></>}</>} />}
          {(evaluation?.alerts.length ?? 0) > 0 && (
            <Card size="small" title={<span><ExclamationCircleOutlined /> Alerts</span>}>
              <List size="small" dataSource={evaluation!.alerts} renderItem={(a) => <List.Item><Space orientation="vertical" size={2}><SeverityTag severity={a.severity} /><span>{a.message}</span>{a.task && <Typography.Text type="secondary" className="cl-muted">Creates a follow-up task on completion</Typography.Text>}</Space></List.Item>} />
            </Card>
          )}
          {scores.length > 0 && !evaluation?.stop && (
            <Card size="small" title="Scores">
              {scores.map((s) => <div key={s.key} className="cl-score-row"><Typography.Text type="secondary">{s.label}</Typography.Text><ScoreDisplay evaluation={evaluation} scoreKey={s.key} lang={lang} large={scores.length === 1} /></div>)}
            </Card>
          )}
          {r.status !== 'draft' && (r.alerts ?? []).some((a) => (a as { flag?: string }).flag === 'substance_use_referral_offer') && <SudOffer responseId={r.id} offer={(r as { sud_offer?: SudState | null }).sud_offer ?? null} onDone={(next) => { setView((old) => ({ ...old, response: { ...old.response, ...next } })); refresh(); }} />}
          {Boolean((r as { level_of_care?: LevelOfCare | null }).level_of_care) && r.status !== 'draft' && <LevelCard responseId={r.id} held={(r as unknown as { level_of_care: LevelOfCare }).level_of_care} levels={(def.scoring?.[0]?.bands ?? []).map((b) => tr(b.label, lang))} onDone={() => { void act('level', () => cGet<ResponseView>(`/responses/${r.id}`), 'Level of care recorded'); }} />}
          <Trend memberId={r.member_id} formKey={r.form_key} current={r.id} />
          {r.form_key?.startsWith('dhcs_8765') && r.status !== 'draft' && <ScreeningOverride responseId={r.id} memberId={r.member_id} override={r.override} onDone={(next) => { setView((old) => ({ ...old, response: { ...old.response, ...next } })); refresh(); }} />}
          <Card size="small" title="Form details">
            <Descriptions size="small" column={1} items={[
              { key: 'by', label: 'Completed by', children: r.fill_source === 'member' ? 'Member' : r.fill_source === 'staff_assisted' ? 'Staff with member' : 'Staff' },
              ...(r.category === 'note_template' ? [] : [{ key: 'how', label: 'How it was given', children: editable ? <Select size="small" className="ss-full" placeholder="Select" aria-label="How it was given" value={(r as { given_by_method?: string | null }).given_by_method ?? undefined} options={DELIVERY} onChange={(givenBy) => void act('delivery', async () => { await cPost(`/responses/${r.id}/delivery`, { givenBy }); return cGet<ResponseView>(`/responses/${r.id}`); })} /> : DELIVERY.find((d) => d.value === (r as { given_by_method?: string | null }).given_by_method)?.label ?? 'Not recorded' }]),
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
      <Alert type="warning" showIcon className="ss-gap-bottom" title="Member-reported answers. Verify them before use." action={<Button size="small" type="primary" onClick={() => setOpen(true)}>Verify answers</Button>} />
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

/** A single-use link for the member to fill the form on their own phone or computer. */
function MemberLinkDialog({ responseId, onClose }: { responseId: string; onClose: () => void }) {
  const { message } = App.useApp();
  const [days, setDays] = useState(7);
  const [link, setLink] = useState<{ path: string; expiresAt: string } | null>(null);
  const make = async () => { try { setLink(await cPost(`/responses/${responseId}/member-link`, { days })); } catch (e) { void message.error(errorText(e)); } };
  const url = link ? `${location.origin}${link.path}` : '';
  return (
    <Modal open title="Send form to member" onCancel={onClose} footer={<Button onClick={onClose}>Done</Button>} destroyOnHidden>
      <Typography.Paragraph type="secondary">Single-use link, no sign-in. Answers are marked member-reported until verified.</Typography.Paragraph>
      <Space><span>Link expires in</span><Select value={days} onChange={setDays} options={[1, 3, 7, 14, 30].map((d) => ({ value: d, label: `${d} ${d === 1 ? 'day' : 'days'}` }))} aria-label="Link expiry" /><Button type="primary" icon={<LinkOutlined />} onClick={() => void make()}>Create link</Button></Space>
      {link && (
        <div className="ss-gap-top">
          <Input.Search readOnly value={url} enterButton="Copy" onSearch={() => { void navigator.clipboard.writeText(url); void message.success('Link copied'); }} aria-label="Member link" />
          <Typography.Text type="secondary">Expires {formatDateTime(link.expiresAt)}. The link is shown once.</Typography.Text>
        </div>
      )}
    </Modal>
  );
}

/** DHCS adult and youth screening: a practitioner of a license type the state lists may override the result, with a reason. */
function ScreeningOverride({ responseId, memberId, override, onDone }: { responseId: string; memberId: string; override: Record<string, unknown> | null; onDone: (patch: Record<string, unknown>) => void }) {
  const ref = useClinicalReference();
  const { can } = useMeta();
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [attach, setAttach] = useState(false);
  const [reason, setReason] = useState<'HIGHER' | 'LOWER'>();
  const [rationale, setRationale] = useState('');
  const [referralId, setReferralId] = useState<string>();
  const license = useClinical<{ license: { type: string; standing: string } | null }>(['override-license'], can('notes.sign') ? '/override-license' : null);
  const referrals = useQuery({ queryKey: ['records', 'referral_out', 'member', memberId], queryFn: () => listRecords('referral_out', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 50 }), enabled: attach });
  const o = ref.data?.screeningOverride;
  return (
    <Card size="small" title="Clinical override">
      {override ? <Typography.Text>{override.outcome === 'refer_mhp' ? 'Refer to the county mental health plan' : 'Refer to the health plan'} · {String(override.by_name ?? '')}, {String(override.practitioner_type ?? '')} · {String(override.rationale ?? '')}</Typography.Text> : <Typography.Text type="secondary">No override</Typography.Text>}
      <Space wrap className="ss-gap-top">
        {!override && license.data?.license && <Button size="small" onClick={() => setOpen(true)}>Override result</Button>}
        {can('referral_out.edit') && <Button size="small" onClick={() => setAttach(true)}>Attach to referral</Button>}
      </Space>
      {!override && license.data && !license.data.license && <Typography.Paragraph type="secondary" className="cl-muted">Your staff record has no verified license of a type that can override.</Typography.Paragraph>}
      <Modal open={open} title="Override screening result" okText="Save override" okButtonProps={{ disabled: !reason || rationale.trim().length < 10 }} onCancel={() => setOpen(false)} destroyOnHidden
        onOk={async () => { try { const r = await cPost<{ response: Record<string, unknown> }>(`/responses/${responseId}/override`, { reason, rationale }); onDone(r.response); setOpen(false); } catch (e) { void message.error(errorText(e)); } }}>
        <Space orientation="vertical" className="ss-full">
          <Typography.Text type="secondary">{license.data?.license ? `${license.data.license.type} · ${license.data.license.standing}` : ''}</Typography.Text>
          <Radio.Group value={reason} onChange={(e) => setReason(e.target.value)} className="cl-stack-radio">
            {Object.entries(o?.reasons ?? {}).map(([k, v]) => <Radio key={k} value={k}>{v.text}</Radio>)}
          </Radio.Group>
          <Input.TextArea placeholder="Rationale" value={rationale} onChange={(e) => setRationale(e.target.value)} autoSize={{ minRows: 3, maxRows: 6 }} maxLength={2000} aria-label="Rationale" />
        </Space>
      </Modal>
      <Modal open={attach} title="Attach to referral" okText="Attach to referral" okButtonProps={{ disabled: !referralId }} onCancel={() => setAttach(false)} destroyOnHidden
        onOk={async () => { try { await cPost(`/responses/${responseId}/attach-referral`, { referralId }); setAttach(false); void message.success('Attached'); } catch (e) { void message.error(errorText(e)); } }}>
        <Select className="ss-full" placeholder="Select referral" aria-label="Outgoing referral" value={referralId} onChange={setReferralId} loading={referrals.isLoading} notFoundContent="No outgoing referrals"
          options={(referrals.data?.records ?? []).map((x) => ({ value: String(x.id), label: `${String(x.number)} · ${String(x.organization_name ?? (x._labels as Record<string, string> | undefined)?.organization_id ?? 'Referral')}` }))} />
      </Modal>
    </Card>
  );
}

type SudState = { state: 'offered' | 'accepted' | 'declined'; at: string; by_name: string };
const SUD_WORDS = { offered: 'Offered', accepted: 'Accepted', declined: 'Declined' } as const;
/** A substance use answer is not scored: the assessment referral is offered once and the answer recorded. */
function SudOffer({ responseId, offer, onDone }: { responseId: string; offer: SudState | null; onDone: (patch: Record<string, unknown>) => void }) {
  const { message } = App.useApp();
  const { can } = useMeta();
  const set = async (state: string) => { try { onDone(await cPost<Record<string, unknown>>(`/responses/${responseId}/substance-referral`, { state })); } catch (e) { void message.error(errorText(e)); } };
  return (
    <Card size="small" title="Substance use assessment referral">
      {offer ? <Typography.Text>{SUD_WORDS[offer.state]} · {offer.by_name} · {formatDateTime(offer.at)}</Typography.Text> : <Typography.Text type="secondary">Offer the referral and record the answer</Typography.Text>}
      {can('form_response.edit') && (!offer || offer.state === 'offered') && <Space wrap className="ss-gap-top">
        {!offer && <Button size="small" onClick={() => void set('offered')}>Offered</Button>}
        <Button size="small" onClick={() => void set('accepted')}>Accepted</Button>
        <Button size="small" onClick={() => void set('declined')}>Declined</Button>
      </Space>}
    </Card>
  );
}

type LevelOfCare = { recommended: string; chosen?: string; reason?: string | null; by_name?: string; at?: string };
/** The level the tool recommends and the level a clinician chose, both kept. */
function LevelCard({ responseId, held, levels, onDone }: { responseId: string; held: LevelOfCare; levels: string[]; onDone: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState<string>();
  const [reason, setReason] = useState('');
  const differs = Boolean(level) && level !== held.recommended;
  return (
    <Card size="small" title="Level of care">
      <Descriptions size="small" column={1} items={[{ key: 'r', label: 'Recommended', children: held.recommended }, { key: 'c', label: 'Clinician’s level', children: held.chosen ? `${held.chosen} · ${held.by_name ?? ''} · ${formatDate(held.at)}` : 'Not recorded' }, ...(held.reason ? [{ key: 'why', label: 'Reason', children: held.reason }] : [])]} />
      {can('notes.sign') && <Button size="small" onClick={() => { setLevel(held.chosen ?? held.recommended); setReason(held.reason ?? ''); setOpen(true); }}>Record level of care</Button>}
      <Modal open={open} title="Record level of care" okText="Record level of care" okButtonProps={{ disabled: !level || (differs && !reason.trim()) }} onCancel={() => setOpen(false)} destroyOnHidden
        onOk={async () => { try { await runAction('record_level_of_care', { response_id: responseId, level, reason: differs ? reason : undefined }); setOpen(false); onDone(); } catch (e) { void message.error(errorText(e)); } }}>
        <Space orientation="vertical" className="ss-full">
          <Select className="ss-full" aria-label="Level of care" value={level} onChange={setLevel} options={levels.map((l) => ({ value: l, label: l }))} />
          {differs && <Input.TextArea placeholder="Reason" aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} autoSize={{ minRows: 3, maxRows: 6 }} maxLength={2000} />}
        </Space>
      </Modal>
    </Card>
  );
}
