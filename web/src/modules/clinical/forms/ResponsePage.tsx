// One filled-in form, read and written as a document: the answers are filled in where they stand, the sections and what each still misses are beside the
// paper, and the one solid button leads to the next missing answer, then to signing. It is also where a member's answers are checked, a signed form is
// corrected and a reassessment starts. Nothing is sent or signed without a person pressing a button. Precedents: Epic NoteWriter (write, sign, lock,
// addendum) and its flowsheets (required and incomplete); Jotform and REDCap for carried answers and corrections. The owner approved the picture of this
// page on 2026-12-23.
import { handOver } from '../../../lib/handed';
import { useMarkInError } from '../../../platform/EnteredInError';
import { LanguageChoice } from '../LanguageChoice';
import { ReferralFromForm } from '../referrals/FromForm';
import { useSensitiveTags } from '../../../platform/SensitiveTags';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, ConfigProvider, Dropdown, Input, Modal, Popover, Radio, Select, Skeleton, Space } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { belongsTo } from '../../../lib/belongs';
import { useSeen } from '../../../lib/recent';
import { agencyToday, formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { api, ApiError, download, isMissing } from '../../../lib/api';
import { useSize } from '../../../ui/size';
import { useRecord } from '../../../lib/records';
import { useWayBack } from '../../../lib/way-back';
import type { RecordRow } from '../../../lib/types';
import { FieldValue, historyItem } from '../../../platform/FieldValue';
import { useDocumentPen, type DocumentPen } from '../../../ui/document/pen';
import { Icon } from '../../../ui/Icon';
import { Calls } from '../../../ui/Calls';
import { Columns, Head, MoreActions, Notice, Nothing, Page, Side, type Situation } from '../../../ui/Page';
import { TimeChart } from '../../../ui/TimeChart';
import { ASSISTANT_MARK, proposedSituation, useAssistantAnswers } from '../../assistant/filled';
import { act as runAction } from '../../cards/data';
import { RecordFiles } from '../../documents/files/RecordFiles';
import { MemberFacts } from '../../members/Head';
import { cGet, cPatch, cPost, errorText, useClinical, useClinicalReference, useRefreshClinical, type ResponseView, type ScorePoint } from '../api';
import { formWords, languageName, isEmpty, isInput, isSignature, openQuestions, tr, unansweredWords, type Answers, type FormEvaluation, type FormField, type Lang, type Unanswered } from '../forms-eval';
import { fieldDomId, FormRenderer, ScoreDisplay, useFormEvaluation, withHiddenAnswers } from '../FormRenderer';
import { Phrases } from '../notes/phrases';
import { MemberLink, memberPath, SeverityTag, useAsk } from '../shared';
import { OpenQuestions } from './OpenQuestions';
import { Comments, SendDialog } from './ResponseParts';
import { ResponseStatus } from './status';
import { Interview, type Carried } from '../interview/Interview';
import '../../../styles/assessment.css';
import { OrRestricted } from '../../../modules/security/RestrictedRecords';
import { AskAdmin } from '../../../platform/denied';

const SOURCES = [{ value: 'in_person', label: 'In person' }, { value: 'phone', label: 'By phone' }, { value: 'video', label: 'By video' }, { value: 'paper', label: 'From paper' }];
/** Who gave the form its answers, by name. */
const writer = (r: { fill_source?: unknown }, name: string | null, member: string) => (r.fill_source === 'member' ? member === 'The member' ? member : `${member}, the member` : `${name || 'Staff'}${r.fill_source === 'staff_assisted' ? ', with the member' : ''}`);
const ageOn = (born: string, day: string) => Number(day.slice(0, 4)) - Number(born.slice(0, 4)) - (day.slice(5) < born.slice(5) ? 1 : 0);
const answers_ = (n: number) => `${n} ${n === 1 ? 'answer' : 'answers'}`;

export function ResponsePage() {
  const { id } = useParams(); useSeen('form_response', id);
  const query = useClinical<ResponseView>(['response', id], id ? `/responses/${id}` : null);
  const { can } = useMeta(); const writes = query.data?.response.status === 'draft' && can('form_response.edit'); const pen = useDocumentPen('form_response', id ?? '', writes, query.refetch, query.data?.response.updated_at);
  if (query.isLoading) return <Page><Skeleton active title paragraph={{ rows: 2 }} /><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  if (query.error || !query.data) {
    const status = query.error instanceof ApiError ? query.error.status : 0;
    return <OrRestricted object="form_response" id={id} status={query.error}><Page><Nothing title={status === 403 ? 'You can’t open this form' : isMissing(query.error) ? 'Form not found' : 'This form could not be loaded'} action={status === 403 || isMissing(query.error) ? <Link to="/forms/responses">Form responses</Link> : <Button onClick={() => void query.refetch()}>Try again</Button>}>{status === 403 ? <AskAdmin /> : isMissing(query.error) ? 'It may have been removed, or the address is wrong.' : errorText(query.error, 'Check your connection.')}</Nothing></Page></OrRestricted>;
  }
  // An interview opens as itself: the document to read shows only once it is known that somebody else is writing.
  if (writes && pen.pen.state === 'checking' && query.data.definition.settings?.layout === 'interview') return <Page><Skeleton active title paragraph={{ rows: 2 }} /><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  return <ResponseScreen key={`${query.data.response.id}-${pen.copy}`} initial={query.data} pen={pen} />;
}

/** Another window writes: who, and the way to take over. It stands in the page's one notice. */
function usePenSituation({ pen }: DocumentPen, me: string): Situation | null {
  const { modal } = App.useApp(); if (pen.state !== 'other') return null;
  const self = pen.holder?.id === me; const who = pen.holder?.name ?? 'Someone else';
  return { tone: 'info', title: self ? 'You are writing this in another window' : `${who} is writing this`, why: self ? 'If you closed that window, this one can write within a minute, or at once with Take over.' : 'You can view it. New answers appear as they’re saved.',
    action: <ConfigProvider componentDisabled={false}><Button loading={pen.taking} onClick={() => modal.confirm({ title: 'Take over writing?', content: self ? 'The other window can no longer save.' : `${who} can no longer save. Saved answers are kept.`, okText: 'Take over', onOk: pen.take })}>Take over</Button></ConfigProvider> };
}

interface Unit { key: string; title: string; attr: 'page' | 'section'; fields: FormField[] }

function ResponseScreen({ initial, pen }: { initial: ResponseView; pen: DocumentPen }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { message, modal } = App.useApp();
  const { can, meta, personName } = useMeta();
  const client = useQueryClient();
  const refresh = useRefreshClinical();
  const ask = useAsk();
  const reading = pen.reading;
  const [view, setView] = useState<ResponseView>(initial);
  const r = view.response;
  const def = view.definition;
  const [correcting, setCorrecting] = useState(false);
  const drafting = r.status === 'draft' && can('form_response.edit') && !reading;
  const editable = drafting || correcting;
  const extra = r as unknown as { signature_status?: string | null; signature_request_id?: string | null; answer_source?: string | null; carried?: Carried | null; clinician_signs?: boolean | null; clinician_name?: string | null; clinician_license?: string | null; reviewed_at?: string | null };
  const correctable = Boolean((view as unknown as { correctable?: boolean }).correctable) && can('form_response.edit');
  const [answers, setAnswers] = useState<Answers>(r.answers ?? {});
  const [lang, setLang] = useState<Lang>((r.language as Lang) ?? 'en');
  const [showErrors, setShowErrors] = useState(false);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'unsaved' | 'failed'>('saved');
  const [busy, setBusy] = useState<string | null>(null);
  const [linkOpen, setLinkOpen] = useState(params.get('send') === '1');
  const [verifying, setVerifying] = useState(false);
  // The conditions of a form ask for the member's age and sex at birth, which the response does not carry: they come from the member's record. So does the first name that a question may show.
  const member = useRecord('member', r.member_id).data;
  const born = member?.date_of_birth ? String(member.date_of_birth).slice(0, 10) : null;
  const ctx = useMemo(() => ({ member: { age: born ? ageOn(born, agencyToday()) : null, sex_at_birth: member?.sex_at_birth ?? null, first_name: member?.first_name ?? null } }), [born, member]);
  const local = useFormEvaluation(def, answers, { ctx, lang });
  // The same work on the answers as they were last saved: what differs from it is what this person typed since, and that is told at once beside the server's part.
  const savedAnswers = useMemo(() => r.answers ?? {}, [r.answers]); const asSaved = useFormEvaluation(def, savedAnswers, { ctx, lang });
  const evaluation = useMemo(() => withHiddenAnswers(local, view.evaluation, answers, r.status === 'draft' ? null : r.scores as FormEvaluation['scores'] | null, { def, saved: asSaved, lang }), [local, view.evaluation, answers, r.status, r.scores, def, asSaved, lang]);
  // A finished form that could not be scored says so nowhere twice: only a draft shows a score still to come.
  const scores = Object.values(evaluation?.scores ?? {}).filter((x) => r.status === 'draft' || x.restricted || x.value !== null);
  const versionRef = useRef<string | undefined>(r.updated_at as string | undefined);
  const title = tr(def.title, lang) || r.form_name;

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
      // A save answers with the form alone: what came with the page, such as the contact tiers of the plan, stays.
      setView((old) => ({ ...saved, tier: saved.tier ?? old.tier, definition: old.definition }));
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
  // Answers typed without a connection stay on the page and are saved when it returns.
  useEffect(() => { const back = () => void flush(); window.addEventListener('online', back); return () => window.removeEventListener('online', back); }, [flush]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (pending.current) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  /** To a question, wherever it stands, with the keyboard in it. */
  const interview = drafting && def.settings?.layout === 'interview'; const [asked, setAsked] = useState<{ field: string; n: number } | null>(null);
  const goTo = (field: string) => {
    const key = field.split('.')[0]!; if (interview) { setAsked((old) => ({ field: key, n: (old?.n ?? 0) + 1 })); return; }
    window.setTimeout(() => {
      const el = document.getElementById(key === 'answer_source' ? 'rs-given' : fieldDomId('ff', key)) ?? document.querySelector<HTMLElement>(`.rs-paper [data-field="${CSS.escape(key)}"]`);
      if (!el) return; el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      window.setTimeout(() => (el.matches('input') ? el : el.querySelector<HTMLElement>('input, textarea, select, [tabindex], button'))?.focus({ preventScroll: true }), 250);
    }, 60);
  };
  const act = async (name: string, work: () => Promise<ResponseView | void>, done?: string) => {
    setBusy(name);
    try {
      window.clearTimeout(timer.current); await flush();
      const next = await work();
      // Only a read of the response says whether it may be corrected; the answer to a step does not.
      if (next) { setView((old) => ({ correctable: (old as unknown as { correctable?: boolean }).correctable, tier: old.tier, ...next, definition: next.definition ?? old.definition })); setAnswers(next.response.answers ?? answers); versionRef.current = next.response.updated_at as string | undefined; }
      if (done) void message.success(done);
      refresh();
      return next;
    } catch (e) {
      const fields = (e as { fields?: Array<{ path: string; message: string }> }).fields;
      if (fields?.length) { setShowErrors(true); goTo(fields[0]!.path.replace(/^answers\./, '')); }
      void message.error(errorText(e));
    } finally { setBusy(null); }
  };

  // ----- What is still missing -----
  const toldHow = Boolean(extra.answer_source) && extra.answer_source !== 'paper';
  // The state's screening tools are not completed without how the answers were given.
  const needsHow = drafting && r.form_key.startsWith('dhcs_8765_') && r.fill_source !== 'member' && !toldHow;
  // What stops the form as a whole and stands at no question, such as the wrong tool for the member's age.
  const fieldKeys = useMemo(() => new Set(def.pages.flatMap((p) => p.sections.flatMap((s) => s.fields.map((f) => f.key)))), [def]);
  const general = editable && member ? (evaluation?.errors ?? []).filter((e) => !fieldKeys.has(e.field.split('.')[0]!)) : [];
  const needed = editable ? [...(needsHow ? [{ field: 'answer_source', message: 'Select how the answers were collected: in person, phone, or video.' }] : []), ...(evaluation?.errors ?? []).filter((e) => fieldKeys.has(e.field.split('.')[0]!))] : [];
  const missing = needed.filter((e) => e.field === 'answer_source' || isEmpty(answers[e.field.split('.')[0]!])).length;
  const last = useRef<string | null>(null);
  const nextMissing = () => {
    setShowErrors(true); if (!needed.length) return;
    const at = needed.findIndex((e) => e.field === last.current); const e = needed[(at + 1) % needed.length]!; last.current = e.field; goTo(e.field);
  };
  const [listing, setListing] = useState(false); const open = evaluation && r.category === 'assessment' && r.fill_source !== 'member' ? openQuestions(def, evaluation, lang) : [];
  const complete = async (unanswered?: Unanswered[]) => {
    setShowErrors(true);
    if (needsHow) { goTo('answer_source'); void message.warning('Select how the answers were collected: in person, phone, or video.'); return; }
    if (!unanswered && r.category === 'assessment' && evaluation && (open.length > 0 || !evaluation.complete)) { setListing(true); return; }
    if (general.length) { void message.warning(general[0]!.message); return; }
    if (evaluation && !evaluation.complete) {
      if (evaluation.errors[0]) goTo(evaluation.errors[0].field);
      void message.warning(`${evaluation.errors.length} ${evaluation.errors.length === 1 ? 'answer needs' : 'answers need'} correction before you can complete the form.`);
      return;
    }
    // A “No” about a need beside an answer that shows one is asked about once, before the assessment is completed.
    if (r.category === 'assessment') {
      try {
        await flush(); const { against } = await runAction<{ against: Array<{ field: string; area: string; shows: string | null }> }>('check_need_answers', { response_id: r.id });
        if (against.length && !(await new Promise<boolean>((yes) => { modal.confirm({ title: 'No need in these areas?', width: 560, okText: 'Complete form', cancelText: 'Check answers', content: <><p>The need is answered No, but another answer shows one:</p><ul>{against.map((a) => <li key={a.field + String(a.shows)}><strong>{a.area}</strong>: {a.shows ?? 'an answer you cannot see'}</li>)}</ul></>, onOk: () => yes(true), onCancel: () => yes(false) }); }))) { setListing(false); goTo(against[0]!.field); return; }
      } catch (e) { void message.error(errorText(e)); return; }
    }
    const result = await act('complete', () => cPost<ResponseView>(`/responses/${r.id}/complete`, { answers, unanswered: unanswered ?? [] }), 'Form completed');
    if (result) setListing(false);
    if (result && interview) await signNow();
    if (result && 'tasks' in result && result.tasks?.length) void message.info(`${result.tasks.length} follow-up ${result.tasks.length === 1 ? 'task' : 'tasks'} created`);
  };
  /** Signed, and where a licensed clinician signs too, on its way to them. */
  const signNow = () => act('sign', async () => { const signed = await cPost<ResponseView>(`/responses/${r.id}/sign`); if (!extra.clinician_signs) return signed; await cPost(`/responses/${r.id}/submit-for-review`, {}); return cGet<ResponseView>(`/responses/${r.id}`); }, extra.clinician_signs ? 'Signed, and sent to the clinician' : 'Signed');
  const sign = () => modal.confirm({
    title: 'Sign form?', okText: 'Sign form',
    content: <span>Signing as <strong>{meta.user.name}</strong>. After signing, changes require an amendment.</span>,
    onOk: signNow,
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
    const comment = await ask({ title: decision === 'approved' ? (extra.clinician_signs ? 'Sign as the clinician' : 'Approve form') : 'Return form', label: decision === 'approved' ? 'Comment' : 'Comments', required: decision === 'returned', okText: decision === 'approved' ? (extra.clinician_signs ? 'Sign' : 'Approve') : 'Return' });
    if (comment === null) return;
    await act('decide', async () => { await cPost(`/responses/${r.id}/review`, { decision, comment }); return cGet<ResponseView>(`/responses/${r.id}`); }, decision === 'approved' ? (extra.clinician_signs ? 'Signed' : 'Approved') : 'Returned');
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
    try { await api('/api/actions/delete_form_response', { json: { response_id: r.id, reason } }); void message.success('Response deleted'); await navigate('/forms/responses'); refresh(); }
    catch (e) { void message.error(errorText(e)); }
  };
  const signHere = async () => {
    try { const x = await api<{ url: string }>('/api/actions/sign_form_in_person', { json: { response_id: r.id } }); handOver(x.url); }
    catch (e) { void message.error(errorText(e)); }
  };
  const giveSource = (answerSource: string) => void act('source', () => cPatch<ResponseView>(`/responses/${r.id}`, { answers, answerSource, version: versionRef.current }));
  /** A carried answer keeps its mark until a person confirms or changes it. */
  const [toConfirm, confirm] = useState<string[]>([]);
  useEffect(() => {
    if (!toConfirm.length) return;
    confirm([]);
    void act('confirm', () => cPatch<ResponseView>(`/responses/${r.id}`, { answers, confirmed: toConfirm, version: versionRef.current }));
    // Runs once for each press.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toConfirm]);
  const stillCarried = Object.entries(extra.carried?.values ?? {}).filter(([k, v]) => JSON.stringify(answers[k] ?? null) === JSON.stringify(v)).map(([k]) => k);
  const patched = (next: Record<string, unknown>) => { setView((old) => ({ ...old, response: { ...old.response, ...next } })); refresh(); };

  const written = useAssistantAnswers('form_response', r.status === 'signed' ? undefined : r.id, r.updated_at as string);
  const marks = Object.fromEntries([
    ...(interview ? [] : stillCarried).map((k) => [k, <span key={k}>Carried from {extra.carried!.from}{drafting && <Button type="link" size="small" onClick={() => confirm([k])}>Confirm</Button>}</span>] as const),
    ...[...written].map((k) => [k, ASSISTANT_MARK] as const),
  ]);
  const words = new Map(((r.unanswered as Unanswered[] | null) ?? []).map((u) => [u.field, unansweredWords(u)]));
  const narrow = useSize() !== 'web'; const [overriding, setOverriding] = useState(false); const back = useWayBack(belongsTo(r, can) ?? (['assessment', 'instrument'].includes(r.category) ? { to: '/forms', label: 'Assessments' } : { to: '/forms/responses', label: 'Form responses' }));
  const inError = useMarkInError('form_response', r.id, () => { window.location.assign('/forms/responses'); });
  const memberName = (r._labels as Record<string, string> | undefined)?.member_id;

  // ----- The sections: the form's pages, or the titled sections of its only page -----
  const units = useMemo<Unit[]>(() => {
    const shown = def.pages.filter((p) => { const s = evaluation?.pages.find((x) => x.key === p.key); return s?.reachable !== false && s?.visible !== false; });
    const inputs = (fields: FormField[]) => fields.filter((f) => isInput(f) && !isSignature(f) && !f.wordingPending && evaluation?.visible[f.key] !== false);
    const all: Unit[] = shown.length > 1
      ? shown.map((p) => ({ key: p.key, title: tr(p.title, lang) || 'Page', attr: 'page', fields: inputs(p.sections.flatMap((s) => s.fields)) }))
      : (shown[0]?.sections ?? []).filter((s) => tr(s.title, lang)).map((s) => ({ key: s.key, title: tr(s.title, lang), attr: 'section', fields: inputs(s.fields) }));
    return all.filter((u) => u.fields.length);
  }, [def, evaluation, lang]);
  const answered = (f: FormField) => !isEmpty(answers[f.key]) || words.has(f.key);
  const total = units.length ? units.reduce((n, u) => n + u.fields.length, 0) : evaluation?.progress.total ?? 0;
  const done = units.length ? units.reduce((n, u) => n + u.fields.filter(answered).length, 0) : evaluation?.progress.answered ?? 0;
  const toUnit = (u: Unit) => document.querySelector(`.rs-paper [data-${u.attr}="${CSS.escape(u.key)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  // ----- The one next step -----
  const isMemberReported = r.fill_source === 'member' && !r.verified && r.status !== 'draft';
  const pendingReview = r.review_status === 'pending'; const practice = r.practice_mode === true; const screening = Boolean(r.form_key?.startsWith('dhcs_8765')) && r.status !== 'draft' && !practice;
  const maySign = r.status === 'completed' && can('notes.sign'); const asksSignature = Boolean(def.settings?.requireSignature);
  const mayApprove = pendingReview && can('notes.cosign');
  const waiting = extra.signature_status === 'waiting';
  const step = correcting ? 'correct' : drafting ? (needed.length ? 'missing' : 'complete') : isMemberReported && can('form_response.edit') ? 'verify' : mayApprove ? 'approve' : waiting && extra.signature_request_id ? 'member' : maySign && asksSignature && !extra.signature_status ? 'sign' : null;
  const signedHere = !practice && ['signed', 'amended'].includes(r.status) && Boolean(r.member_id && r.episode_id);
  const nextOfCase = useQuery({ queryKey: ['case', r.member_id, r.episode_id], enabled: signedHere && step === null, queryFn: () => api<{ lead: { key: string; link: string | null; action: string | null } | null }>(`/api/members/${r.member_id}/case?episode=${r.episode_id as string}`) }).data?.lead;
  const planNext = nextOfCase?.key.startsWith('plan_') ? nextOfCase : null;
  const main = step === 'missing' ? <Button type="primary" onClick={nextMissing}>{missing === needed.length ? 'Find missing answers' : 'Find answers to correct'}</Button>
    : step === 'complete' ? <Button type="primary" loading={busy === 'complete'} onClick={() => void complete()}>Complete form</Button>
      : step === 'verify' ? <Button type="primary" onClick={() => setVerifying(true)}>Verify answers</Button>
        : step === 'approve' ? <Button type="primary" loading={busy === 'decide'} onClick={() => void decide('approved')}>{extra.clinician_signs ? 'Sign as clinician' : 'Approve'}</Button>
          : step === 'sign' ? <Button type="primary" loading={busy === 'sign'} onClick={sign}>Sign form</Button>
            : step === 'member' ? <Button type="primary" onClick={() => void signHere()}>Sign in person</Button> : step === 'correct' ? <Button type="primary" loading={busy === 'correct'} onClick={() => void saveCorrection()}>Save correction</Button>
              // A signed assessment hands over to the care plan when that is what the case asks for next (the same answer as the member's page).
              : planNext?.link && planNext.action ? <Link to={planNext.link}><Button type="primary">{planNext.action}</Button></Link> : null;
  const sensitive = useSensitiveTags('form_response', { id: r.id, memberId: r.member_id, tags: (r as { sensitive_tags?: string[] | null }).sensitive_tags }, r.status !== 'draft');
  // A finished safety or crisis plan can stand on the member website once the member said yes.
  const plan = ['safety_plan', 'crisis_plan'].includes(r.form_key) && r.status !== 'draft' && !practice; const sharedOn = (r as { shared_to_member_at?: string | null }).shared_to_member_at ?? null;
  const share = async (on: boolean) => { await modal.confirm({
    title: on ? 'Share this plan on the member website?' : 'Take this plan off the member website?', content: on ? 'The member said yes to seeing it there. Helpers see it only when they were given access.' : 'The member no longer sees it there.', okText: on ? 'The member agreed, share' : 'Take off',
    onOk: async () => { try { await runAction('share_plan_with_member', { response_id: r.id, share: on, member_agreed: on }); patched({ shared_to_member_at: on ? new Date().toISOString() : null }); } catch (e) { void message.error(errorText(e)); } },
  }); };
  const menu = [
    ...(plan && can('form_response.edit') ? [{ key: 'share', label: sharedOn ? 'Take off member website' : 'Share with member', onClick: () => void share(!sharedOn) }] : []),
    ...(step === 'missing' ? [{ key: 'complete', label: 'Complete form', onClick: () => void complete() }] : []),
    ...(drafting && !interview && can('forms.assign') ? [{ key: 'send', label: 'Send to member', onClick: () => setLinkOpen(true) }] : []),
    ...(correctable && !correcting ? [{ key: 'correct', label: 'Correct answers', onClick: () => setCorrecting(true) }] : []),
    ...(maySign && step !== 'sign' ? [{ key: 'sign', label: 'Sign form', onClick: sign }] : []),
    ...(screening && !r.override && can('notes.sign') ? [{ key: 'override', label: 'Override result', onClick: () => setOverriding(true) }] : []),
    ...(can('feature.print') ? [{ key: 'pdf', label: 'Download PDF', onClick: () => void download(`/api/forms/responses/${r.id}/pdf`).catch((e: unknown) => void message.error(errorText(e))) },
    { key: 'print', label: 'Print', onClick: () => void navigate(`/forms/responses/${r.id}/print`) }] : []),
    ...(['signed', 'amended'].includes(r.status) && !pendingReview && can('form_response.edit') ? [{ key: 'review', label: 'Submit for review', onClick: () => void submitReview() }] : []),
    ...(['signed', 'amended'].includes(r.status) && can('notes.amend_signed') ? [{ key: 'amend', label: 'Amend form', onClick: () => void amend() }] : []),
    ...(r.status !== 'draft' ? [{ key: 'reassess', label: 'Reassess', onClick: () => void reassess() }] : []),
    ...sensitive.items, historyItem('form_response', r.id),
    ...(!['signed', 'amended'].includes(r.status) && extra.signature_status !== 'signed' && can('form_response.delete') ? [{ type: 'divider' as const }, { key: 'delete', label: 'Delete response', danger: true, onClick: () => void remove() }] : []),
  ];

  const alerts = evaluation?.alerts ?? []; const grave = alerts.filter((a) => a.severity === 'critical' || a.severity === 'high'); const mild = alerts.filter((a) => !grave.includes(a));
  const openFollowUp = view.followUps?.find((t) => !['done', 'cancelled'].includes(t.status)) ?? null;
  // A task for a self-harm answer or a crisis stop is made when the answer is saved; the others when the form is completed.
  const follow = (a: { task?: unknown; flag?: string | null; severity?: string }) => (a.task && r.status === 'draft' && a.flag !== 'suicide_risk' && a.severity !== 'critical' ? 'A follow-up task is made when the form is completed.' : undefined);
  // The same warning stands in the bar that stays on screen and opens by itself when the answer is given: the question may be far below the top of the page.
  const crisis = grave.find((a) => a.flag === 'suicide_risk')?.message ?? (evaluation?.stop?.outcome === 'crisis' ? evaluation.stop.message : null);
  const protocol = view.crisisProtocol ?? 'Your agency has not recorded one. 988 Suicide and Crisis Lifeline: call or text 988, at any hour. In immediate danger: call 911.';
  const [crisisShown, setCrisisShown] = useState(false); const hadCrisis = useRef(Boolean(crisis));
  useEffect(() => { if (crisis && !hadCrisis.current) setCrisisShown(true); hadCrisis.current = Boolean(crisis); }, [crisis]);
  const penSituation = usePenSituation(pen, meta.user.id);
  const notices: Array<Situation | null | false | undefined | ''> = [
    proposedSituation(written.size),
    ...general.map((e): Situation => ({ tone: 'bad', title: e.message })),
    evaluation?.stop && { tone: 'bad', title: 'Stopped early', why: <>{evaluation.stop.message}{evaluation.stop.outcome === 'crisis' && <span className="l-block l-pre"><b>Crisis protocol: </b><Calls>{protocol}</Calls></span>}</> },
    ...(interview ? [] : grave).map((a): Situation => (a.flag === 'suicide_risk'
      ? { tone: 'bad', title: a.message, why: <>{follow(a)}<span className="l-block l-pre"><b>Crisis protocol: </b><Calls>{protocol}</Calls></span></>,
        action: openFollowUp ? <Link to={`/o/task/${openFollowUp.id}`}><Button type="primary" danger>Open the follow-up task</Button></Link> : !view.crisisProtocol && can('setup.customize') ? <Link to="/setup/screening"><Button>Add the crisis protocol</Button></Link> : undefined }
      : { tone: 'bad', title: a.message, why: follow(a) })),
    r.review_status === 'returned' && { tone: 'warn', title: 'Returned for changes', why: r.review_comment ? String(r.review_comment) : undefined },
    drafting && !interview && stillCarried.length > 0 && { tone: 'warn', title: `${answers_(stillCarried.length)} carried from ${extra.carried!.from}`, action: <Button data-saves onClick={() => confirm(stillCarried)}>Confirm all</Button> },
    waiting && { tone: 'warn', title: 'Waiting for signature', action: extra.signature_request_id ? <><Button type="link" onClick={() => void navigate(`/documents/signing/${extra.signature_request_id}`)}>Open request</Button></> : undefined },
    extra.signature_status === 'declined' && { tone: 'bad', title: 'The signature was declined' },
    view.watermark && { tone: 'info', title: practice ? 'Practice only, not for referral' : view.watermark, why: 'Do not refer anyone from the result until the plan has designated your agency to use this tool.' },
  ];

  const saveWords = <><span className={saveState === 'failed' ? 'l-warn l-strong' : undefined}>{{ saved: 'Saved', saving: 'Saving…', unsaved: 'Unsaved changes', failed: 'Not saved' }[saveState]}</span>{saveState === 'failed' && <Button size="small" type="link" onClick={() => void flush()}>Try again</Button>}</>;
  const saved = { saved: 'Saved', saving: 'Saving…', unsaved: 'Unsaved changes', failed: 'Not saved' }[saveState];
  const languages = def.languages.length > 1 && <ConfigProvider componentDisabled={false}><LanguageChoice own={false} langs={def.languages} value={lang} onChange={setLang} /></ConfigProvider>;
  const locked = correcting ? null : r.status === 'signed' || r.status === 'amended' ? `Locked when signed on ${formatDateTime(r.signed_at)}.` : r.status === 'completed' ? `Completed${r.completed_at ? ` ${formatDateTime(r.completed_at as string)}` : ''}. The answers can’t be changed.` : null;
  const missingIn = (u: (typeof units)[number]) => needed.filter((e) => u.fields.some((f) => f.key === e.field.split('.')[0])).length;
  const unitWords = (u: (typeof units)[number]) => { const miss = missingIn(u); return miss ? `${miss} missing` : `${u.fields.filter(answered).length} of ${u.fields.length}`; };
  const crisisButton = crisis ? <Popover open={crisisShown} onOpenChange={setCrisisShown} trigger="click" placement="bottomLeft" title={crisis} content={<div className="rs-crisis"><p><b>Crisis protocol: </b><Calls>{protocol}</Calls></p>{openFollowUp ? <Link to={`/o/task/${openFollowUp.id}`}>Open the follow-up task</Link> : null}</div>}><Button size="small" danger type="primary">Safety: crisis protocol</Button></Popover> : null;
  const bar = (
    <div className={`rs-bar${needed.length && showErrors ? ' is-bad' : ''}`} role="status">
      {locked ? <><Icon name="lock" /><span>{locked}</span></> : <>
        <Icon name={needed.length ? 'warning' : done >= total ? 'check' : 'info'} />
        {crisisButton}
        {correcting && <b>Correcting answers</b>}
        {drafting && needed.length > 0 && <b>{missing === needed.length ? `${needed.length} required ${needed.length === 1 ? 'answer is' : 'answers are'} missing` : `${answers_(needed.length)} to correct or add`}</b>}
        <span className="rs-count">{done} of {total} answered</span>
      </>}
      <span className="rs-bar-end">
        {narrow && units.length > 1 && <Dropdown trigger={['click']} menu={{ className: 'rs-jump', items: units.map((u) => ({ key: u.key, label: <span className="rs-jump-row"><span>{u.title}</span><em>{unitWords(u)}</em></span>, onClick: () => toUnit(u) })) }}><Button size="small" type="text" icon={<Icon name="list" />}>Sections</Button></Dropdown>}
        {drafting && <span className={saveState === 'failed' ? 'l-warn l-strong' : undefined}>{saved}</span>}
        {saveState === 'failed' && <Button size="small" type="link" onClick={() => void flush()}>Try again</Button>}
        {languages}
      </span>
    </div>
  );

  const howShown = r.category !== 'note_template' && r.fill_source !== 'member' && (drafting || Boolean(extra.answer_source));
  const facts: Array<[string, ReactNode] | false> = [
    ['Date administered', formatDate(r.administered_on)],
    [r.status === 'draft' ? 'Started by' : 'Completed by', r.status === 'draft' ? personName(String((r as unknown as { created_by?: string }).created_by ?? '')) || 'Staff' : writer(r, personName(String((r as unknown as { completed_by?: string }).completed_by ?? '')), memberName ?? 'The member')],
    howShown && ['Answers given', drafting
      ? <Select id="rs-given" className="ss-full" placeholder="Select" aria-label="Answers given" status={needsHow && showErrors ? 'error' : undefined} value={extra.answer_source ?? undefined} options={SOURCES} onChange={giveSource} />
      : SOURCES.find((x) => x.value === extra.answer_source)?.label ?? 'Not recorded'],
    def.languages.length < 2 && ['Language', languageName(r.language ?? 'en')],
    Boolean(r.prior_response_id) && ['Earlier response', <Link key="p" to={`/forms/responses/${String(r.prior_response_id)}`}>Open the earlier one</Link>],
    Boolean((r as { shared_to_member_at?: string | null }).shared_to_member_at) && ['Member website', `Shared ${formatDateTime((r as { shared_to_member_at?: string }).shared_to_member_at!)}`],
    Boolean(r.link_expires_at) && ['Member link', r.link_used_at ? `Used ${formatDateTime(r.link_used_at)}` : `Expires ${formatDateTime(r.link_expires_at)}`],
  ];
  const source = def.source ? [def.source.name, def.source.edition].filter(Boolean).join(', ') : null;

  // The button at the top is the next step; words beside the paper only where somebody else is asked.
  const next = pendingReview && step !== 'approve' ? (extra.clinician_signs ? (view.clinician?.licensed ? `${view.clinician.name} reviews and signs it` : 'No licensed clinician can open this case') : 'A reviewer approves or returns it') : null;
  const level = (r as unknown as { level_of_care?: LevelOfCare | null }).level_of_care;
  const sud = r.status !== 'draft' && (r.alerts ?? []).some((a) => (a as { flag?: string }).flag === 'substance_use_referral_offer');
  const side = (
    <>
      {next && <Side title="Next step"><p className="l-strong">{next}</p>{view.clinician && !view.clinician.licensed && <p><Link to={`/o/member/${r.member_id}`}>Add one to the care team</Link>, then <Button size="small" type="link" loading={busy === 'review'} onClick={() => void submitReview()}>send it again</Button></p>}</Side>}
      {!narrow && units.length > 1 && <Side title="Sections"><ul className="rs-sections">{units.map((u) => {
        const miss = missingIn(u); const count = u.fields.filter(answered).length;
        const state = miss ? 'is-miss' : count === u.fields.length ? 'is-done' : '';
        return <li key={u.key}><button type="button" className={state} onClick={() => toUnit(u)}><Icon name={miss ? 'warning' : state ? 'check' : 'clock'} /><span>{u.title}</span><em>{unitWords(u)}</em></button></li>;
      })}</ul></Side>}
      {scores.length > 0 && !evaluation?.stop && <Side title={practice ? 'Practice result' : scores.length === 1 ? 'Score' : 'Scores'}>{scores.map((s) => <div key={s.key} className="rs-score"><span>{s.label}</span><ScoreDisplay evaluation={evaluation} scoreKey={s.key} words={formWords(def, 'en')} large={scores.length === 1} />{practice && <span className="rs-quiet">For practice only</span>}</div>)}</Side>}
      <Trend memberId={r.member_id} formKey={r.form_key} name={title} />
      {mild.length > 0 && <Side title="Alerts"><ul className="rs-alerts">{mild.map((a, i) => <li key={i}><SeverityTag severity={a.severity} /><span>{a.message}</span>{follow(a) && <small>{follow(a)}</small>}</li>)}</ul></Side>}
      {sud && <SudOffer responseId={r.id} offer={(r as { sud_offer?: SudState | null }).sud_offer ?? null} onDone={patched} />}
      {level && r.status !== 'draft' && <LevelBlock responseId={r.id} held={level} levels={(def.scoring?.[0]?.bands ?? []).map((b) => tr(b.label, lang))} onDone={() => { void act('level', () => cGet<ResponseView>(`/responses/${r.id}`), 'Level of care recorded'); }} />}
      {r.status !== 'draft' && !practice && r.member_id && (can('referral_out.create') || can('referral_out.edit')) && <Side title="Referral"><ReferralFromForm responseId={r.id} episodeId={(r.episode_id as string | null) ?? null} member={{ id: r.member_id, name: r._labels?.member_id ?? 'Member' }} /></Side>}
      {screening && <ScreeningOverride open={overriding} onClose={() => setOverriding(false)} responseId={r.id} override={r.override} onDone={patched} />}
    </>
  );

  // An assessment with an interview is held topic by topic while it is open; completed, it is read as the document below.
  if (interview && evaluation) {
    const others = grave.filter((a) => a.flag !== 'suicide_risk' || !crisis);
    return (
      <Page className="iv-page">
        <OpenQuestions shown={listing} needed={evaluation.errors.map((e) => ({ field: e.field, message: e.message }))} open={open} busy={busy === 'complete'} onClose={() => setListing(false)} onGo={(f) => { setListing(false); goTo(f); }} onDone={(list) => void complete(list)} />
        <Head title={narrow ? 'Assessment' : memberName ? `${memberName}’s ${title.charAt(0).toLowerCase() + title.slice(1)}` : title} tab={title} back={back} about={<span className="pg-who"><MemberLink id={r.member_id} name={memberName ? `${memberName}’s record` : undefined} />{!narrow && <MemberFacts id={r.member_id} />}</span>} actions={<MoreActions items={menu} />} />
        <Notice of={[proposedSituation(written.size), ...general.map((e): Situation => ({ tone: 'bad', title: e.message })), r.review_status === 'returned' && { tone: 'warn', title: 'Returned for changes', why: r.review_comment ? String(r.review_comment) : undefined }]} />{sensitive.dialog}
        <Interview view={view} def={def} answers={answers} evaluation={evaluation} ctx={ctx} carried={extra.carried ?? null} memberName={memberName ?? 'The member'} onChange={onChange} confirm={confirm} save={async () => { window.clearTimeout(timer.current); await flush(); }}
          reload={async () => { const next = await cGet<ResponseView>(`/responses/${r.id}`); versionRef.current = next.response.updated_at as string | undefined; setView(next); setAnswers(next.response.answers ?? {}); }}
          showErrors={showErrors} marks={marks} saved={saveWords} busy={busy === 'complete' || busy === 'sign'} goTo={asked} onStop={() => void navigate(memberPath(r.member_id))} onFinish={() => void complete()}
          safety={crisis || others.length ? <>{crisisButton}{others.map((a, i) => <p key={i}><Icon name="harm" /><span>{a.message}</span>{openFollowUp && <Link to={`/o/task/${openFollowUp.id}`}>Open the follow-up task</Link>}</p>)}</> : null} />
      </Page>
    );
  }

  return (
    <ConfigProvider componentDisabled={reading && r.status === 'draft' ? true : undefined}>
      <Page className="rs">
        {editable && evaluation && r.category === 'assessment' && <OpenQuestions shown={listing} needed={evaluation.errors.map((e) => ({ field: e.field, message: e.message }))} open={open} busy={busy === 'complete'} onClose={() => setListing(false)} onGo={(f) => { setListing(false); goTo(f); }} onDone={(list) => void complete(list)} />}
        {inError.dialog}
        <Head title={memberName ? `${memberName}’s ${/^[A-Z][a-z]/.test(title) ? title.charAt(0).toLowerCase() + title.slice(1) : title}` : title} tab={title} status={<ResponseStatus r={{ ...r, fill_source: undefined, practice_mode: false }} />} back={back}
          about={<span className="pg-who"><MemberLink id={r.member_id} name={memberName ? `${memberName}’s record` : undefined} /><MemberFacts id={r.member_id} />{r.due_date && r.status === 'draft' ? <span>Due {formatDate(r.due_date)}</span> : null}<span>{r.number}</span></span>}
          actions={<ConfigProvider componentDisabled={reading && r.status === 'draft' ? true : undefined}><MoreActions items={[...menu, ...(r.status === 'draft' ? [] : inError.items)]}>{step === 'approve' ? <Button onClick={() => void decide('returned')}>Return</Button> : correcting ? <Button onClick={() => { setCorrecting(false); setAnswers(r.answers ?? {}); setShowErrors(false); }}>Cancel</Button> : null}</MoreActions>{narrow ? null : main}</ConfigProvider>} reach={narrow && main ? <ConfigProvider componentDisabled={reading && r.status === 'draft' ? true : undefined}>{main}</ConfigProvider> : undefined} />
        <Notice of={[penSituation]} />{sensitive.dialog}<Notice of={notices} />
        <Columns document side={side}>
          {bar}
          <article className="rs-paper">
            <header className="rs-letter">
              <p><b>{meta.agency.name}</b><span>{title}{r.version ? `, version ${r.version}` : ''}</span></p>
              <dl>{facts.filter((f): f is [string, ReactNode] => Boolean(f)).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
            </header>
            <Phrases memberId={editable ? r.member_id : null}><FormRenderer def={def} answers={answers} onChange={editable ? onChange : undefined} evaluation={evaluation} ctx={ctx} lang={lang} readOnly={!editable} showErrors={showErrors} staffNotes marks={marks} openWords={words} attachTo={{ object: 'form_response', id: r.id }} /></Phrases>
            {(r.amendments?.length ?? 0) > 0 && (
              <section className="rs-part l-mt32">
                <h2>Amendments</h2>
                <ol className="rs-amendments l-list l-grid l-g16">{r.amendments!.map((a, i) => <li key={i}><b>{formatDateTime(a.at)} · {a.by_name ?? a.by}</b><span>Reason: {a.reason}</span><p>{a.text}</p></li>)}</ol>
              </section>
            )}
            {(r.signed_at || (r.status === 'completed' && asksSignature && !extra.signature_status)) && (
              <section className="rs-part l-mt32">
                <h2>Signature</h2>
                {r.signed_at ? <p><b>{r.signer_name}{r.signer_credentials ? `, ${r.signer_credentials}` : ''}</b><span className="rs-quiet">Signed {formatDateTime(r.signed_at)}</span></p> : <p className="rs-quiet">Not signed</p>}
                {extra.clinician_name && <p className="ss-gap-top"><b>{extra.clinician_name}{extra.clinician_license ? `, ${extra.clinician_license}` : ''}</b><span className="rs-quiet">Signed as the clinician {formatDateTime(extra.reviewed_at)}</span></p>}
              </section>
            )}
            {(source || def.license?.attribution) && <footer className="rs-source">{source && <p>Source: {source}</p>}{def.license?.attribution && <p>{def.license.attribution}</p>}</footer>}
          </article>
          {r.form_key === 'dhcs_8765_b' && (
            <section className="rs-files l-mt32">
              <h2>Supporting documents</h2>
              {editable && !(answers.b43 || answers.b48) && <Space wrap className="ss-gap-bottom"><span className="rs-quiet">No destination contact entered</span><Button onClick={() => void act('destination', async () => { await runAction('fill_destination_contact', { response_id: r.id }); return cGet<ResponseView>(`/responses/${r.id}`); }, 'Destination contact filled')}>Fill destination contact</Button></Space>}
              <RecordFiles object="form_response" id={r.id} label={`${r.number} ${r.form_name}`} />
            </section>
          )}
          <div className="rs-comments l-mt32"><Comments responseId={r.id} /></div>
        </Columns>
        {linkOpen && <SendDialog responseId={r.id} onClose={() => { setLinkOpen(false); if (params.get('send')) { params.delete('send'); setParams(params, { replace: true }); } void client.invalidateQueries({ queryKey: ['clinical', 'response', r.id] }); }} />}
        {verifying && <VerifyDialog view={view} onClose={() => setVerifying(false)} onDone={(next) => { setView(next); setVerifying(false); refresh(); }} />}
      </Page>
    </ConfigProvider>
  );
}

/** The same tool over time: a chart from the second day on. Scores of one day are said in words, since a chart of them would be one upright line. */
function Trend({ memberId, formKey, name }: { memberId: string; formKey: string; name: string }) {
  const q = useClinical<{ points: ScorePoint[] }>(['scores', memberId, formKey], memberId && formKey ? `/members/${memberId}/scores/${formKey}` : null);
  const points = (q.data?.points ?? []).filter((p) => p.total_score !== null).map((p) => ({ on: p.administered_on.slice(0, 10), value: Number(p.total_score), means: p.score_band }));
  if (points.length < 2) return null;
  const days = [...new Map(points.map((p) => [p.on, p])).values()];
  return <Side title="Over time">{days.length > 1 ? <TimeChart label={`${name}: scores over time`} whole height={160} lines={[{ name, points: days }]} /> : <ul className="rs-alerts">{points.map((p, i) => <li key={i}><span><b>{p.value}</b>{p.means ? ` ${p.means}` : ''} · {formatDate(p.on)}</span></li>)}</ul>}</Side>;
}

/** A form the member filled in through a link. What goes into the member's record is ticked line by line, with what the record says now; every other answer is
 *  only read. Each answer is drawn as the form draws it, so that no stored value reaches the screen. */
function VerifyDialog({ view, onDone, onClose }: { view: ResponseView; onDone: (next: ResponseView) => void; onClose: () => void }) {
  const { message } = App.useApp();
  const { object, field: fieldOf } = useMeta();
  const r = view.response; const def = view.definition; const answers = r.answers ?? {};
  const member = useRecord('member', r.member_id); const episode = useRecord('episode', (r.episode_id as string | null) ?? undefined);
  const [busy, setBusy] = useState(false); const [chosen, setChosen] = useState<string[] | null>(null);
  const places = def.pages.flatMap((page) => page.sections.flatMap((section) => section.fields.map((f) => ({ page, section, f }))));
  const answered = places.filter(({ f }) => isInput(f) && !isEmpty(answers[f.key]));
  const targets = (key: string) => (def.writeback ?? []).filter((m) => m.field === key).map((m) => {
    const [type, ...rest] = m.target.split('.'); const property = rest.join('.'); const held = (type === 'member' ? member.data : type === 'episode' ? episode.data : null) as RecordRow | null | undefined; const known = fieldOf(type!, property);
    return { ...m, known, held, name: `${object(type!)?.label ?? type}: ${known?.label ?? property}`, has: !isEmpty(held?.[property]) };
  });
  const updates = answered.filter(({ f }) => targets(f.key).length); const others = answered.filter(({ f }) => !targets(f.key).length);
  // Ticked at the start: what the form itself would have saved. What needs a person to accept it, or would replace a value it should not, is left to the person.
  const accept = chosen ?? updates.filter(({ f }) => targets(f.key).every((t) => t.mode === 'overwrite' || (t.mode === 'if_empty' && !t.has))).map(({ f }) => f.key);
  const drawn = ({ page, section, f }: (typeof places)[number]) => <FormRenderer def={{ ...def, instructions: undefined, pages: [{ ...page, title: undefined, sections: [{ ...section, title: undefined, description: undefined, collapsible: false, fields: [f] }] }] }} answers={answers} lang="en" readOnly idPrefix={`vf-${f.key}`} />;
  return (
    <Modal open title="Verify member answers" okText="Confirm verified answers" confirmLoading={busy} okButtonProps={{ disabled: member.isLoading }} onCancel={onClose} width={640} wrapClassName="rs-open" destroyOnHidden
      onOk={async () => { setBusy(true); try { onDone(await cPost<ResponseView>(`/responses/${r.id}/verify`, { acceptFields: accept })); void message.success('Answers verified'); } catch (e) { void message.error(errorText(e)); setBusy(false); } }}>
      {updates.length > 0 && <>
        <h3 className="rs-verify-head">Updates the record</h3>
        <ul className="rs-verify l-list">{updates.map((place) => (
          <li key={place.f.key}>
            <Checkbox checked={accept.includes(place.f.key)} onChange={(e) => setChosen(e.target.checked ? [...accept, place.f.key] : accept.filter((k) => k !== place.f.key))} aria-label={`Update the record with: ${tr(place.f.label)}`} />
            <div>{drawn(place)}{targets(place.f.key).map((t) => <p key={t.target} className="rs-quiet">{t.name}. Now: {t.has && t.known ? <FieldValue field={t.known} record={t.held!} compact /> : 'not recorded'}</p>)}</div>
          </li>
        ))}</ul>
      </>}
      {others.length > 0 && <>
        <h3 className="rs-verify-head">{updates.length ? 'View only' : 'Answers'}</h3>
        <ul className="rs-verify l-list">{others.map((place) => <li key={place.f.key}><div>{drawn(place)}</div></li>)}</ul>
      </>}
    </Modal>
  );
}

/** DHCS adult and youth screening: a practitioner of a license type the state lists may override the result, with a reason. */
function ScreeningOverride({ open, onClose, responseId, override, onDone }: { open: boolean; onClose: () => void; responseId: string; override: Record<string, unknown> | null; onDone: (patch: Record<string, unknown>) => void }) {
  const ref = useClinicalReference();
  const { can } = useMeta();
  const { message } = App.useApp();
  const [reason, setReason] = useState<'HIGHER' | 'LOWER'>();
  const [rationale, setRationale] = useState('');
  const license = useClinical<{ license: { type: string; standing: string } | null }>(['override-license'], can('notes.sign') ? '/override-license' : null);
  const o = ref.data?.screeningOverride;
  return (
    <>
      {override && <Side title="Clinical override"><p><b>{override.outcome === 'refer_mhp' ? 'Refer to the county mental health plan' : 'Refer to the health plan'}</b></p><p>{String(override.rationale ?? '')}</p><p className="rs-quiet">{[override.by_name, override.practitioner_type].filter(Boolean).map(String).join(', ')}</p></Side>}
      <Modal open={open} title="Override screening result" okText="Save override" footer={license.data && !license.data.license ? <Button type="primary" onClick={onClose}>Close</Button> : undefined} okButtonProps={{ disabled: !reason || rationale.trim().length < 10 }} onCancel={onClose} destroyOnHidden
        onOk={async () => { try { const r = await cPost<{ response: Record<string, unknown> }>(`/responses/${responseId}/override`, { reason, rationale }); onDone(r.response); onClose(); } catch (e) { void message.error(errorText(e)); } }}>
        {license.data && !license.data.license ? <p>An override needs a verified license of a type the state lists. Your staff record has none. An administrator adds it to your staff profile.</p> : <Space orientation="vertical" className="ss-full">
          <span className="rs-quiet">{license.data?.license ? `${license.data.license.type} · ${license.data.license.standing}` : ''}</span>
          <Radio.Group value={reason} onChange={(e) => setReason(e.target.value)} className="cl-stack-radio">
            {Object.entries(o?.reasons ?? {}).map(([k, v]) => <Radio key={k} value={k}>{v.text}</Radio>)}
          </Radio.Group>
          <Input.TextArea placeholder="Rationale" value={rationale} onChange={(e) => setRationale(e.target.value)} autoSize={{ minRows: 3, maxRows: 6 }} maxLength={2000} aria-label="Rationale" />
        </Space>}
      </Modal>
    </>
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
    <Side title="Substance use assessment referral">
      <p className={offer ? undefined : 'rs-quiet'}>{offer ? `${SUD_WORDS[offer.state]} · ${offer.by_name} · ${formatDateTime(offer.at)}` : 'Offer the referral and record the answer'}</p>
      {can('form_response.edit') && (!offer || offer.state === 'offered') && <Space wrap>
        {!offer && <Button onClick={() => void set('offered')}>Offered</Button>}
        <Button onClick={() => void set('accepted')}>Accepted</Button>
        <Button onClick={() => void set('declined')}>Declined</Button>
      </Space>}
    </Side>
  );
}

type LevelOfCare = { recommended: string; chosen?: string; reason?: string | null; by_name?: string; at?: string };
/** The level the tool recommends and the level a clinician chose, both kept. */
function LevelBlock({ responseId, held, levels, onDone }: { responseId: string; held: LevelOfCare; levels: string[]; onDone: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState<string>();
  const [reason, setReason] = useState('');
  const differs = Boolean(level) && level !== held.recommended;
  return (
    <Side title="Level of care">
      <dl className="rs-kv">
        <div><dt>Recommended</dt><dd>{held.recommended}</dd></div>
        <div><dt>Clinician’s level</dt><dd>{held.chosen ? `${held.chosen} · ${held.by_name ?? ''} · ${formatDate(held.at)}` : 'Not recorded'}</dd></div>
        {held.reason && <div><dt>Reason</dt><dd>{held.reason}</dd></div>}
      </dl>
      {can('notes.sign') && <Button data-saves onClick={() => { setLevel(held.chosen ?? held.recommended); setReason(held.reason ?? ''); setOpen(true); }}>Record level of care</Button>}
      <Modal open={open} title="Record level of care" okText="Record level of care" okButtonProps={{ disabled: !level || (differs && !reason.trim()) }} onCancel={() => setOpen(false)} destroyOnHidden
        onOk={async () => { try { await runAction('record_level_of_care', { response_id: responseId, level, reason: differs ? reason : undefined }); setOpen(false); onDone(); } catch (e) { void message.error(errorText(e)); } }}>
        <Space orientation="vertical" className="ss-full">
          <Select className="ss-full" aria-label="Level of care" value={level} onChange={setLevel} options={levels.map((l) => ({ value: l, label: l }))} />
          {differs && <Input.TextArea placeholder="Reason" aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} autoSize={{ minRows: 3, maxRows: 6 }} maxLength={2000} />}
        </Space>
      </Modal>
    </Side>
  );
}
