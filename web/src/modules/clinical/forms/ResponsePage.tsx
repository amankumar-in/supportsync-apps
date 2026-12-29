// One filled-in form, on a page of cards: while it is open the answers are typed in it, with what is still missing in the bar that stays in view; once it is finished its result stands first,
// then the answers, and the band says the one thing to do now (check, sign, send, approve). A comprehensive assessment is held as an interview (interview/Interview.tsx), also when somebody else
// is writing and this person reads along. After the signature the page says what usually comes next (forms/Done.tsx). Nothing is sent or signed without a person pressing a button.
// Precedents: Epic NoteWriter (write, sign, lock, addendum) and its flowsheets (required and incomplete); Jotform and REDCap for carried answers and corrections.
import { handOver } from '../../../lib/handed';
import { useMarkInError } from '../../../platform/EnteredInError';
import { LanguageChoice } from '../LanguageChoice';
import { ReferralFromForm } from '../referrals/FromForm';
import { useSensitiveTags } from '../../../platform/SensitiveTags';
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, ConfigProvider, Dropdown, Form, Input, Popover, Skeleton } from 'antd';
import { OneSave } from '../../../lib/one-save';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { memberAddress, memberWay } from '../../../lib/member-places';
import { useSeen } from '../../../lib/recent';
import { agencyToday, count, formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { Assessed } from './assessment-data';
import { api, ApiError, download, isMissing } from '../../../lib/api';
import { useSize } from '../../../ui/size';
import { useRecord } from '../../../lib/records';
import { useWayBack } from '../../../lib/way-back';
import { historyItem } from '../../../platform/FieldValue';
import { Band, Rows } from '../../../ui/Cards';
import { Choose } from '../../../ui/Choose';
import { useDocumentPen, type DocumentPen } from '../../../ui/document/pen';
import { Icon } from '../../../ui/Icon';
import { Calls } from '../../../ui/Calls';
import { Back, Columns, Facts, Head, MoreActions, Notice, Nothing, Page, Panel, type Situation } from '../../../ui/Page';
import { ASSISTANT_MARK, proposedSituation, useAssistantAnswers } from '../../assistant/filled';
import { act as runAction } from '../../cards/data';
import { Ask } from '../../programs/Ask';
import { RecordFiles } from '../../documents/files/RecordFiles';
import { MemberPaper } from '../../members/Paper';
import { MemberFacts } from '../../members/Head';
import { cGet, cPatch, cPost, errorText, useClinical, useRefreshClinical, type ResponseView } from '../api';
import { formWords, languageName, isEmpty, isInput, isSignature, openQuestions, tr, unansweredWords, type Answers, type FormEvaluation, type FormField, type Lang, type Unanswered } from '../forms-eval';
import { fieldDomId, FormRenderer, ScoreDisplay, useFormEvaluation, withHiddenAnswers } from '../FormRenderer';
import { Phrases } from '../notes/phrases';
import { MemberLink, SeverityTag, useAsk } from '../shared';
import { inSentence, twoNames, useAfterAssessment, useSigners } from './assessment-data';
import { Done, type How } from './Done';
import { SignedAssessment } from './SignedAssessment';
import { OpenQuestions } from './OpenQuestions';
import { Comments, SendDialog } from './ResponseParts';
import { LevelBlock, ScreeningOverride, SudOffer, Trend, VerifyDialog, type LevelOfCare, type SudState } from './ResponseSide';
import { ResponseStatus } from './status';
import { Interview, type Carried } from '../interview/Interview';
import '../../../styles/assessment.css';
import '../../../styles/member-assessments.css';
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
  // What this person just finished here: the page then says what comes next, not the same form again. It is kept here, because the form below starts again with another copy when it opens or closes.
  const [finished, setFinished] = useState<JustDone | null>(null); const after = finished?.id === id ? finished : null;
  const { can } = useMeta(); const writes = query.data?.response.status === 'draft' && !(query.data.response as Assessed).put_away_at && can('form_response.edit') && !after; const pen = useDocumentPen('form_response', id ?? '', writes, query.refetch, query.data?.response.updated_at);
  if (query.isLoading) return <Page cards><Skeleton active title paragraph={{ rows: 2 }} /><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  if (query.error || !query.data) {
    const status = query.error instanceof ApiError ? query.error.status : 0;
    return <OrRestricted object="form_response" id={id} status={query.error}><Page cards><Nothing title={status === 403 ? 'You can’t open this form' : isMissing(query.error) ? 'Form not found' : 'This form could not be loaded'} action={status === 403 || isMissing(query.error) ? <Link to="/forms/responses">Form responses</Link> : <Button onClick={() => void query.refetch()}>Try again</Button>}>{status === 403 ? <AskAdmin /> : isMissing(query.error) ? 'It may have been removed, or the address is wrong.' : errorText(query.error, 'Check your connection.')}</Nothing></Page></OrRestricted>;
  }
  // Whether somebody else is writing is known in a moment: until then nothing can be typed that would be lost.
  if (writes && pen.pen.state === 'checking' && query.data.definition.settings?.layout === 'interview') return <Page cards><Skeleton active title paragraph={{ rows: 2 }} /><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  return <ResponseScreen key={`${query.data.response.id}-${pen.copy}`} initial={query.data} pen={pen} after={after} setAfter={setFinished} />;
}

/** Another window writes: who, and the way to take over. It stands in the page's one notice. */
function usePenSituation({ pen }: DocumentPen, me: string): Situation | null {
  const { modal } = App.useApp(); if (pen.state !== 'other') return null;
  const self = pen.holder?.id === me; const who = pen.holder?.name ?? 'Someone else';
  return { tone: 'info', title: self ? 'You are writing this in another window' : `${who} is writing this`, why: self ? 'If you closed that window, this one can write within a minute, or at once with Take over.' : 'You can view it. New answers appear as they’re saved.',
    action: <ConfigProvider componentDisabled={false}><Button loading={pen.taking} onClick={() => modal.confirm({ title: 'Take over writing?', content: self ? 'The other window can no longer save.' : `${who} can no longer save. Saved answers are kept.`, okText: 'Take over', onOk: pen.take })}>Take over</Button></ConfigProvider> };
}

interface Unit { key: string; title: string; attr: 'page' | 'section'; fields: FormField[] }

interface JustDone { id: string; how: How; tasks: number }
function ResponseScreen({ initial, pen, after, setAfter }: { initial: ResponseView; pen: DocumentPen; after: JustDone | null; setAfter: (after: JustDone | null) => void }) {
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
  const [correcting, setCorrecting] = useState(() => params.get('correct') === '1' && Boolean((initial as unknown as { correctable?: boolean }).correctable) && can('form_response.edit'));
  const putAway = (r as Assessed).put_away_at ?? null; const drafting = r.status === 'draft' && !putAway && can('form_response.edit') && !reading;
  const editable = drafting || correcting;
  const extra = r as unknown as { signature_status?: string | null; signature_request_id?: string | null; answer_source?: string | null; carried?: Carried | null; clinician_signs?: boolean | null; clinician_name?: string | null; clinician_license?: string | null; reviewed_at?: string | null };
  const correctable = Boolean((view as unknown as { correctable?: boolean }).correctable) && can('form_response.edit');
  const [answers, setAnswers] = useState<Answers>(r.answers ?? {});
  const [lang, setLang] = useState<Lang>((r.language as Lang) ?? 'en');
  const [showErrors, setShowErrors] = useState(false);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'unsaved' | 'failed'>('saved');
  const [busy, setBusy] = useState<string | null>(null);
  const [linkOpen, setLinkOpen] = useState(params.get('send') === '1');
  const [verifying, setVerifying] = useState(() => params.get('check') === '1' && initial.response.fill_source === 'member' && !initial.response.verified && initial.response.status !== 'draft' && can('form_response.edit'));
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
  const title = tr(def.title, lang) || r.form_name;

  // ----- Autosave -----
  const timer = useRef<number | undefined>(undefined);
  const [saver] = useState(() => new OneSave<Answers>(r.updated_at as string | undefined, {
    send: async (next, version) => {
      const saved = await cPatch<ResponseView>(`/responses/${r.id}`, { answers: next, version });
      // A save answers with the form alone: what came with the page, such as the contact tiers of the plan, stays.
      setView((old) => ({ ...saved, tier: saved.tier ?? old.tier, definition: old.definition }));
      return saved.response.updated_at as string | undefined;
    },
    tell: (state, e) => {
      setSaveState(state); const key = `unsaved-${r.id}`;
      if (state === 'failed') void message.error({ key, content: errorText(e, 'Could not save your answers. Retry.') }); else if (state === 'saved') message.destroy(key);
    },
  }));
  const flush = useCallback(() => { window.clearTimeout(timer.current); return saver.flush(); }, [saver]);
  const onChange = (next: Answers) => {
    setAnswers(next);
    // A correction is saved as one step, with its reason.
    if (correcting) return;
    saver.give(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 900);
  };
  useEffect(() => () => { void flush(); }, [flush]);
  // Answers typed without a connection stay on the page and are saved when it returns.
  useEffect(() => { const back = () => void flush(); window.addEventListener('online', back); return () => window.removeEventListener('online', back); }, [flush]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (saver.open) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saver]);

  const asksSignature = Boolean(def.settings?.requireSignature);
  /** To a question, wherever it stands, with the keyboard in it. */
  const interviewForm = def.settings?.layout === 'interview'; const interview = r.status === 'draft' && !putAway && interviewForm; const [asked, setAsked] = useState<{ field: string; n: number } | null>(null);
  const goTo = (field: string) => {
    const key = field.split('.')[0]!; if (interview) { setAsked((old) => ({ field: key, n: (old?.n ?? 0) + 1 })); return; }
    window.setTimeout(() => {
      const el = document.getElementById(key === 'answer_source' ? 'rs-given' : fieldDomId('ff', key)) ?? document.querySelector<HTMLElement>(`.rs-paper [data-field="${CSS.escape(key)}"]`);
      if (!el) return; el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      window.setTimeout(() => (el.matches('input') ? el : el.querySelector<HTMLElement>('input, textarea, select, [tabindex], button'))?.focus({ preventScroll: true }), 250);
    }, 60);
  };
  const act = async (name: string, work: (version: string | undefined) => Promise<ResponseView | void>, done?: string) => {
    setBusy(name);
    try {
      window.clearTimeout(timer.current); const step = await saver.during(work, (v) => v?.response.updated_at as string | undefined); if (!step) return undefined;
      const next = step.done;
      // Only a read of the response says whether it may be corrected; the answer to a step does not. What was answered while the step ran stays, and is saved next.
      if (next) { setView((old) => ({ correctable: (old as unknown as { correctable?: boolean }).correctable, tier: old.tier, ...next, definition: next.definition ?? old.definition })); if (!saver.changed) setAnswers(next.response.answers ?? answers); }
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
        if (!(await flush())) return; const { against } = await runAction<{ against: Array<{ field: string; area: string; shows: string | null }> }>('check_need_answers', { response_id: r.id });
        if (against.length && !(await new Promise<boolean>((yes) => { modal.confirm({ title: 'No need in these areas?', width: 560, okText: 'Finish', cancelText: 'Check answers', content: <><p>The need is answered No, but another answer shows one:</p><ul>{against.map((a) => <li key={a.field + String(a.shows)}><strong>{a.area}</strong>: {a.shows ?? 'an answer you cannot see'}</li>)}</ul></>, onOk: () => yes(true), onCancel: () => yes(false) }); }))) { setListing(false); goTo(against[0]!.field); return; }
      } catch (e) { void message.error(errorText(e)); return; }
    }
    const result = await act('complete', () => cPost<ResponseView>(`/responses/${r.id}/complete`, { answers, unanswered: unanswered ?? [] }), );
    if (!result) return; setListing(false); setShowErrors(false); const tasks = 'tasks' in result ? result.tasks?.length ?? 0 : 0;
    // The interview ends with the signature in the same press. Another form that asks for one says so on its band.
    if (interview && can('notes.sign')) return signNow(tasks);
    if (!asksSignature || !can('notes.sign')) finish('completed', tasks);
  };
  const finish = (how: How, tasks = 0) => { setAfter({ id: r.id, how, tasks }); window.scrollTo({ top: 0 }); };
  /** Signed, and where a licensed clinician signs too, on its way to them. */
  const signNow = async (tasks = 0) => { const signed = await act('sign', async () => { const signed = await cPost<ResponseView>(`/responses/${r.id}/sign`); if (!extra.clinician_signs) return signed; await cPost(`/responses/${r.id}/submit-for-review`, {}); return cGet<ResponseView>(`/responses/${r.id}`); }); if (signed) finish('signed', tasks); };
  const sign = () => modal.confirm({
    title: 'Sign form?', okText: 'Sign form',
    content: <span>Signing as <strong>{meta.user.name}</strong>. After signing, changes require an amendment.</span>,
    onOk: () => signNow(),
  });
  const [amending, setAmending] = useState(false);
  const amend = async (v: Record<string, unknown>) => { const next = await cPost<ResponseView>(`/responses/${r.id}/amend`, { reason: v.reason, text: v.text }); setView((old) => ({ ...old, ...next, definition: next.definition ?? old.definition })); refresh(); };
  const reassess = async () => {
    const next = await act('reassess', () => cPost<ResponseView>(`/responses/${r.id}/reassess`));
    if (next) navigate(`/forms/responses/${next.response.id}`);
  };
  const submitReview = async () => { await act('review', async () => { await cPost(`/responses/${r.id}/submit-for-review`, {}); return cGet<ResponseView>(`/responses/${r.id}`); }, extra.clinician_signs ? 'Sent to the clinician' : 'Sent for review'); };
  const decide = async (decision: 'approved' | 'returned', plain = false) => {
    const comment = plain ? '' : await ask({ title: decision === 'approved' ? (extra.clinician_signs ? 'Sign as the clinician' : 'Approve form') : 'Send the form back', label: decision === 'approved' ? 'Comment' : 'What has to change', required: decision === 'returned', okText: decision === 'approved' ? (extra.clinician_signs ? 'Sign' : 'Approve') : 'Send back' });
    if (comment === null) return;
    const decided = await act('decide', async () => { await cPost(`/responses/${r.id}/review`, { decision, comment }); return cGet<ResponseView>(`/responses/${r.id}`); }); if (decided) finish(decision);
  };
  const saveCorrection = async () => {
    const reason = await ask({ title: 'Save correction', label: 'Reason', required: true, okText: 'Save correction' });
    if (!reason) return;
    const done = await act('correct', async () => { await api('/api/actions/correct_form_response', { json: { response_id: r.id, answers, reason } }); return cGet<ResponseView>(`/responses/${r.id}`); }, 'Correction saved');
    if (done) setCorrecting(false);
  };
  const remove = async () => {
    const reason = await ask({ title: 'Delete this form?', label: 'Reason', required: true, okText: 'Delete form', danger: true, intro: 'It is removed from the member’s record.' });
    if (!reason) return;
    try { await api('/api/actions/delete_form_response', { json: { response_id: r.id, reason } }); void message.success('Form deleted'); await navigate(back.to); refresh(); }
    catch (e) { void message.error(errorText(e)); }
  };
  const signHere = async () => {
    try { const x = await api<{ url: string }>('/api/actions/sign_form_in_person', { json: { response_id: r.id } }); handOver(x.url); }
    catch (e) { void message.error(errorText(e)); }
  };
  const giveSource = (answerSource: string) => void act('source', (version) => cPatch<ResponseView>(`/responses/${r.id}`, { answers, answerSource, version }));
  /** A carried answer keeps its mark until a person confirms or changes it. */
  const [toConfirm, confirm] = useState<string[]>([]);
  useEffect(() => {
    if (!toConfirm.length) return;
    confirm([]);
    void act('confirm', (version) => cPatch<ResponseView>(`/responses/${r.id}`, { answers, confirmed: toConfirm, version }));
    // Runs once for each press.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toConfirm]);
  const stillCarried = Object.entries(extra.carried?.values ?? {}).filter(([k, v]) => JSON.stringify(answers[k] ?? null) === JSON.stringify(v)).map(([k]) => k);
  const patched = (next: Record<string, unknown>) => { setView((old) => ({ ...old, response: { ...old.response, ...next } })); refresh(); };

  const written = useAssistantAnswers('form_response', r.status === 'signed' ? undefined : r.id, r.updated_at as string);
  const marks = Object.fromEntries([
    ...(interviewForm ? [] : stillCarried).map((k) => [k, <span key={k}>Carried from {extra.carried!.from}{drafting && <Button type="link" size="small" onClick={() => confirm([k])}>Confirm</Button>}</span>] as const),
    ...[...written].map((k) => [k, ASSISTANT_MARK] as const),
  ]);
  const words = new Map(((r.unanswered as Unanswered[] | null) ?? []).map((u) => [u.field, unansweredWords(u)]));
  const narrow = useSize() !== 'web'; const [overriding, setOverriding] = useState(false); const memberName = (r._labels as Record<string, string> | undefined)?.member_id;
  const back = useWayBack(r.member_id && can('member.view') ? memberWay(r.member_id, memberName, 'assessments') : { to: '/forms', label: 'Assessments' });
  const inError = useMarkInError('form_response', r.id, () => { window.location.assign(back.to); });

  // Every card after the first draws the same form without its opening words.
  const later = useMemo(() => ({ ...def, instructions: undefined }), [def]);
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
  const isMemberReported = r.fill_source === 'member' && !r.verified && r.status !== 'draft'; const called = String(member?.preferred_name || member?.first_name || '') || (memberName ?? 'The member');
  const pendingReview = r.review_status === 'pending'; const practice = r.practice_mode === true; const screening = Boolean(r.form_key?.startsWith('dhcs_8765')) && r.status !== 'draft' && !practice;
  const maySign = r.status === 'completed' && can('notes.sign'); const signers = useSigners(r.member_id, r.status !== 'completed');
  const mayApprove = pendingReview && can('notes.cosign') && r.signed_by !== meta.user.id && (r as { completed_by?: string }).completed_by !== meta.user.id;
  const waiting = extra.signature_status === 'waiting'; const wantsSign = r.status === 'completed' && asksSignature && !extra.signature_status;
  const step = correcting ? 'correct' : drafting ? (needed.length ? 'missing' : 'complete') : isMemberReported && can('form_response.edit') ? 'verify' : mayApprove ? 'approve' : waiting && extra.signature_request_id ? 'member' : wantsSign ? (maySign ? 'sign' : 'unsigned') : pendingReview ? 'waits' : null;
  const signedHere = !practice && ['signed', 'amended'].includes(r.status) && Boolean(r.member_id && r.episode_id);
  const leads = useAfterAssessment(r.member_id, r.episode_id, signedHere && r.category === 'assessment' && step === null);
  const hasPlan = Boolean(leads.plan && leads.plan.title !== 'Start the care plan');
  // While the answers are typed the one solid button is in the head, which stays in view; a finished form has it on the band.
  const main = step === 'missing' ? <Button type="primary" onClick={nextMissing}>{missing === needed.length ? 'Find missing answers' : 'Find answers to correct'}</Button>
    : step === 'complete' ? <Button type="primary" loading={busy === 'complete'} onClick={() => void complete()}>{asksSignature && can('notes.sign') ? 'Finish, then sign' : 'Finish'}</Button>
      : step === 'correct' ? <Button type="primary" loading={busy === 'correct'} onClick={() => void saveCorrection()}>Save correction</Button> : null;
  // While most of a form is still open, answering comes first: on a phone the way to what is missing is the count in the line of progress, not a solid button.
  const early = narrow && step === 'missing' && done * 2 < total;
  const mark = (name: 'signature' | 'person' | 'clock' | 'next' | 'target') => <Icon name={name} size={24} />;
  const takeUp = async () => { try { await api('/api/actions/put_away_form', { json: { response_id: r.id, away: false } }); window.location.reload(); } catch (e) { void message.error(errorText(e)); } };
  const band = putAway ? <Band calm mark={mark('clock')} title="This form was put away" actions={can('form_response.edit') && !reading && <Button onClick={() => void takeUp()}>Take it up again</Button>}>{(r as Assessed).put_away_by === meta.user.id ? 'You' : personName(String((r as Assessed).put_away_by ?? '')) || 'Staff'} put it away {formatDate(putAway)}, before it was finished. {(r as Assessed).put_away_reason ? `Reason: ${(r as Assessed).put_away_reason}` : 'Its answers are kept.'}</Band>
    : step === 'verify' ? <Band mark={mark('person')} title={`Check what ${called} answered`} actions={<Button type="primary" onClick={() => setVerifying(true)}>Check answers</Button>}>You choose which answers go into the record.</Band>
    : step === 'approve' && extra.clinician_signs && view.clinician?.licensed === false && view.clinician.name === meta.user.name ? <Band calm mark={mark('signature')} title="Your license is needed to sign it" actions={<><Button onClick={() => void decide('returned')}>Send back</Button><Link to={`/workforce/staff/${meta.user.id}`}><Button>Open your staff record</Button></Link></>}>A licensed clinician signs this assessment, and your staff record has no license that was checked and is in force.</Band>
    : step === 'approve' ? <Band mark={mark('signature')} title={extra.clinician_signs ? 'Read it, then sign as the clinician' : 'Read it, then approve it or send it back'} actions={<><Button onClick={() => void decide('returned')}>Send back</Button><Button type="primary" loading={busy === 'decide'} onClick={() => void decide('approved', true)}>{extra.clinician_signs ? 'Sign as the clinician' : 'Approve'}</Button></>}>{r.signer_name ? `Signed by ${r.signer_name} on ${formatDate(r.signed_at)}.` : null}</Band>
      : step === 'member' ? <Band mark={mark('signature')} title="It waits for a signature" actions={<><Button onClick={() => void navigate(`/documents/signing/${extra.signature_request_id}`)}>Open the request</Button>{can('form_response.edit') && <Button type="primary" onClick={() => void signHere()}>Sign on this device</Button>}</>}>{called} can sign here and now, or with the link they were sent.</Band>
        : step === 'sign' ? <Band mark={mark('signature')} title="Sign it" actions={<Button type="primary" loading={busy === 'sign'} onClick={() => void signNow()}>Sign form</Button>}>You sign as {meta.user.name}. After that a change needs an amendment.</Band>
          : step === 'unsigned' ? <Band calm mark={mark('signature')} title="It waits for a signature">{signers} can sign it.</Band>
            : step === 'waits' ? <Band calm mark={mark('clock')} title={extra.clinician_signs ? (view.clinician && !view.clinician.licensed ? 'No licensed clinician can open this case' : `Waiting for the signature of ${view.clinician?.name ?? 'the clinician'}`) : 'Waiting for a review'} actions={view.clinician && !view.clinician.licensed ? <><Button loading={busy === 'review'} onClick={() => void submitReview()}>Send it again</Button><Link to={memberAddress(r.member_id)}><Button>Open the care team</Button></Link></> : undefined}>{view.clinician && !view.clinician.licensed ? 'Add one to the care team, then send it again.' : extra.clinician_signs ? 'The care plan starts after that.' : `${signers} can approve it or send it back.`}</Band>
              : leads.send && r.review_status !== 'approved' && can('form_response.edit') ? <Band mark={mark('next')} title={extra.clinician_signs ? 'Send it to the clinician' : 'Send it for review'} actions={<Button type="primary" loading={busy === 'review'} onClick={() => void submitReview()}>{extra.clinician_signs ? 'Send to the clinician' : 'Send for review'}</Button>}>{extra.clinician_signs ? 'A licensed clinician signs it too.' : 'It counts once a reviewer approved it.'}</Band>
                // A signed assessment hands over to the care plan.
                // Once there is a plan, the way to it is a quiet link among the needs and in the menu.
                : signedHere && r.category === 'assessment' && leads.plan && !hasPlan ? <Band calm mark={mark('target')} title="Next is the care plan" actions={<Link to={leads.plan.to}><Button>{leads.plan.words}</Button></Link>}>It starts from the needs in these answers.</Band> : null;
  const sensitive = useSensitiveTags('form_response', { id: r.id, memberId: r.member_id, tags: (r as { sensitive_tags?: string[] | null }).sensitive_tags }, r.status !== 'draft');
  // A finished safety or crisis plan can stand on the member website once the member said yes.
  const plan = ['safety_plan', 'crisis_plan'].includes(r.form_key) && r.status !== 'draft' && !practice; const sharedOn = (r as { shared_to_member_at?: string | null }).shared_to_member_at ?? null;
  const share = async (on: boolean) => { await modal.confirm({
    title: on ? 'Share this plan on the member website?' : 'Take this plan off the member website?', content: on ? 'The member said yes to seeing it there. Helpers see it only when they were given access.' : 'The member no longer sees it there.', okText: on ? 'The member agreed, share' : 'Take off',
    onOk: async () => { try { await runAction('share_plan_with_member', { response_id: r.id, share: on, member_agreed: on }); patched({ shared_to_member_at: on ? new Date().toISOString() : null }); } catch (e) { void message.error(errorText(e)); } },
  }); };
  // Ours, signed: read at a glance (below). There “Correct” stands beside the menu, not in it.
  const asSigned = r.form_key === 'ecm_comprehensive_assessment' && ['signed', 'amended'].includes(r.status) && !correcting && !putAway && Boolean(evaluation);
  const menu = [
    ...(hasPlan && signedHere && r.category === 'assessment' ? [{ key: 'plan', label: 'Open the care plan', onClick: () => void navigate(leads.plan!.to) }] : []),
    ...(plan && can('form_response.edit') ? [{ key: 'share', label: sharedOn ? 'Take off member website' : 'Share with member', onClick: () => void share(!sharedOn) }] : []),
    ...(step === 'missing' ? [{ key: 'complete', label: 'Finish form', onClick: () => void complete() }] : []),
    ...(drafting && !interview && can('forms.assign') ? [{ key: 'send', label: 'Send to member', onClick: () => setLinkOpen(true) }] : []),
    ...(correctable && !correcting && !asSigned ? [{ key: 'correct', label: 'Correct answers', onClick: () => setCorrecting(true) }] : []),
    ...(mayApprove ? [{ key: 'comment', label: extra.clinician_signs ? 'Sign with a comment' : 'Approve with a comment', onClick: () => void decide('approved') }] : []),
    ...(maySign && step !== 'sign' ? [{ key: 'sign', label: 'Sign form', onClick: sign }] : []),
    ...(screening && !r.override && can('notes.sign') ? [{ key: 'override', label: 'Override result', onClick: () => setOverriding(true) }] : []),
    ...(can('feature.print') ? [{ key: 'pdf', label: 'Download PDF', onClick: () => void download(`/api/forms/responses/${r.id}/pdf`).catch((e: unknown) => void message.error(errorText(e))) },
    { key: 'print', label: 'Print', onClick: () => void navigate(`/forms/responses/${r.id}/print`) }] : []),
    ...(['signed', 'amended'].includes(r.status) && !pendingReview && (r.review_status !== 'approved' || r.status === 'amended') && can('form_response.edit') ? [{ key: 'review', label: 'Send for review', onClick: () => void submitReview() }] : []),
    ...(['signed', 'amended'].includes(r.status) && can('notes.amend_signed') ? [{ key: 'amend', label: 'Amend form', onClick: () => setAmending(true) }] : []),
    ...(r.status !== 'draft' && can('form_response.create') ? [{ key: 'reassess', label: 'Do it again', onClick: () => void reassess() }] : []),
    ...sensitive.items, historyItem('form_response', r.id),
    ...(!['signed', 'amended'].includes(r.status) && extra.signature_status !== 'signed' && can('form_response.delete') ? [{ type: 'divider' as const }, { key: 'delete', label: 'Delete form', danger: true, onClick: () => void remove() }] : []),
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
  const readsOnly: Situation | null = putAway ? null : penSituation ?? (r.status === 'draft' && !drafting && !reading ? { tone: 'info', title: 'You can read this form', why: `It is not finished yet. ${personName(String((r as { created_by?: string }).created_by ?? '')) || 'Staff'} is filling it in.` } : null);
  const notices: Array<Situation | null | false | undefined | ''> = [
    readsOnly,
    proposedSituation(written.size),
    ...general.map((e): Situation => ({ tone: 'bad', title: e.message })),
    evaluation?.stop && { tone: 'bad', title: 'Stopped early', why: <>{evaluation.stop.message}{evaluation.stop.outcome === 'crisis' && <span className="l-block l-pre"><b>Crisis protocol: </b><Calls>{protocol}</Calls></span>}</> },
    ...(interview ? [] : grave).map((a): Situation => (a.flag === 'suicide_risk'
      ? { tone: 'bad', title: a.message, why: <>{follow(a)}<span className="l-block l-pre"><b>Crisis protocol: </b><Calls>{protocol}</Calls></span></>,
        action: openFollowUp ? <Link to={`/o/task/${openFollowUp.id}`}><Button type="primary" danger>Open the follow-up task</Button></Link> : !view.crisisProtocol && can('setup.customize') ? <Link to="/setup/screening"><Button>Add the crisis protocol</Button></Link> : undefined }
      : { tone: 'bad', title: a.message, why: follow(a) })),
    r.review_status === 'returned' && { tone: 'warn', title: 'Returned for changes', why: r.review_comment ? String(r.review_comment) : undefined },
    drafting && !interview && stillCarried.length > 0 && { tone: 'warn', title: `${answers_(stillCarried.length)} carried from ${extra.carried!.from}`, action: <Button data-saves onClick={() => confirm(stillCarried)}>Confirm all</Button> },
    waiting && !extra.signature_request_id && { tone: 'warn', title: 'Waiting for a signature' },
    extra.signature_status === 'declined' && { tone: 'bad', title: 'The signature was declined' },
    view.watermark && { tone: 'info', title: practice ? 'Practice only, not for referral' : view.watermark, why: 'Do not refer anyone from the result until the plan has designated your agency to use this tool.' },
  ];

  const saveWords = <><span className={saveState === 'failed' ? 'l-warn l-strong' : undefined}>{{ saved: 'Saved', saving: 'Saving…', unsaved: 'Unsaved changes', failed: 'Not saved' }[saveState]}</span>{saveState === 'failed' && <Button size="small" type="link" onClick={() => void flush()}>Try again</Button>}</>;
  const languages = def.languages.length > 1 && <ConfigProvider componentDisabled={false}><LanguageChoice own={false} langs={def.languages} value={lang} onChange={setLang} /></ConfigProvider>;
  const missingIn = (u: (typeof units)[number]) => needed.filter((e) => u.fields.some((f) => f.key === e.field.split('.')[0])).length;
  const unitWords = (u: (typeof units)[number]) => { const miss = missingIn(u); return miss ? `${miss} missing` : `${u.fields.filter(answered).length} of ${u.fields.length}`; };
  const crisisButton = crisis ? <Popover open={crisisShown} onOpenChange={setCrisisShown} trigger="click" placement="bottomLeft" title={crisis} content={<div className="rs-crisis"><p><b>Crisis protocol: </b><Calls>{protocol}</Calls></p>{openFollowUp ? <Link to={`/o/task/${openFollowUp.id}`}>Open the follow-up task</Link> : null}</div>}><Button size="small" danger type="primary">Safety: crisis protocol</Button></Popover> : null;
  const bar = (
    <div className={`rs-bar${needed.length && showErrors ? ' is-bad' : ''}`} role="status">
      <Icon name={needed.length ? 'warning' : done >= total ? 'check' : 'info'} />
      {crisisButton}
      {correcting && <b>Correcting answers</b>}
      {drafting && needed.length > 0 && (early ? <button type="button" className="rs-next" onClick={nextMissing}>{needed.length} missing</button> : <b>{missing === needed.length ? `${count(needed.length, 'required answer')} missing` : `${answers_(needed.length)} to correct or add`}</b>)}
      <span className="rs-count">{done} of {total}{narrow ? <span className="ss-sr-only"> answered</span> : ' answered'}</span>
      <span className="rs-bar-end">
        {narrow && units.length > 1 && <Dropdown trigger={['click']} menu={{ className: 'rs-jump', items: units.map((u) => ({ key: u.key, label: <span className="rs-jump-row"><span>{u.title}</span><em>{unitWords(u)}</em></span>, onClick: () => toUnit(u) })) }}><Button size="small" type="text" icon={<Icon name="list" />}>Sections</Button></Dropdown>}
        {drafting && saveWords}
        {languages}
      </span>
    </div>
  );

  const by = personName(String((r as unknown as { created_by?: string }).created_by ?? '')); const gives = r.category !== 'note_template' && r.fill_source !== 'member'; const source = def.source ? [def.source.name, def.source.edition].filter(Boolean).join(', ') : null;
  const facts: Array<[ReactNode, ReactNode] | null | false> = [
    [r.status === 'draft' ? 'Started' : 'Answered on', formatDate(r.administered_on)],
    [r.status === 'draft' ? 'Started by' : 'Answered by', r.status === 'draft' ? by || 'Staff' : writer(r, personName(String((r as unknown as { completed_by?: string }).completed_by ?? '')), memberName ?? 'The member')],
    gives && !drafting && Boolean(extra.answer_source) && ['Answers given', SOURCES.find((x) => x.value === extra.answer_source)?.label ?? 'Not recorded'],
    Boolean(r.signed_at) && ['Signed', <>{r.signer_name}{r.signer_credentials ? `, ${r.signer_credentials}` : ''}<small>{formatDateTime(r.signed_at)}</small></>],
    Boolean(extra.clinician_name) && ['Signed as the clinician', <>{extra.clinician_name}{extra.clinician_license ? `, ${extra.clinician_license}` : ''}<small>{formatDateTime(extra.reviewed_at)}</small></>],
    r.status === 'completed' && asksSignature && !extra.signature_status && ['Signature', 'Not signed yet'],
    Boolean(r.due_date) && r.status === 'draft' && ['Due', formatDate(r.due_date)],
    def.languages.length < 2 && r.language !== 'en' && ['Language', languageName(r.language ?? 'en')],
    Boolean(r.prior_response_id) && ['Before', <Link key="p" to={`/forms/responses/${String(r.prior_response_id)}`}>Open the earlier one</Link>],
    Boolean(sharedOn) && ['Member website', `Shared ${formatDateTime(sharedOn)}`],
    Boolean(r.link_expires_at) && ['Member link', r.link_used_at ? `Used ${formatDateTime(r.link_used_at)}` : `Ends ${formatDateTime(r.link_expires_at)}`],
    Boolean(twoNames(title)[1]) && ['Full name', twoNames(title)[1]], ['Number', String(r.number)], Boolean(r.version) && ['Version', String(r.version)], Boolean(source) && ['Source', source],
  ];
  const level = (r as unknown as { level_of_care?: LevelOfCare | null }).level_of_care; const sud = r.status !== 'draft' && (r.alerts ?? []).some((a) => (a as { flag?: string }).flag === 'substance_use_referral_offer');
  const result = scores.length > 0 && !evaluation?.stop && <Panel title={practice ? 'Practice result' : r.status === 'draft' ? 'Score so far' : 'Result'}>{scores.map((x) => <div key={x.key} className="rs-score">{scores.length > 1 && <span>{x.label}</span>}<ScoreDisplay evaluation={evaluation} scoreKey={x.key} words={formWords(def, 'en')} large={scores.length === 1} />{practice && <span className="l-quiet">For practice only</span>}</div>)}</Panel>;
  // A form that shows its own score says it where its questions end.
  const ownScore = def.pages.some((p) => p.sections.some((x) => x.fields.some((f) => f.type === 'score' && evaluation?.visible[f.key] !== false)));
  const side = (
    <>
      {r.status === 'draft' && !ownScore && result}
      {!narrow && units.length > 1 && <Panel title="Sections"><ul className="rs-sections">{units.map((u) => { const miss = missingIn(u); const full = !miss && u.fields.every(answered); return <li key={u.key}><button type="button" className={miss ? 'is-miss' : full ? 'is-done' : ''} onClick={() => toUnit(u)}><Icon name={miss ? 'warning' : full ? 'check' : 'clock'} /><span>{u.title}</span><em>{r.status === 'draft' || correcting ? unitWords(u) : ''}</em></button></li>; })}</ul></Panel>}
      {mild.length > 0 && <Panel title="Alerts"><ul className="rs-alerts">{mild.map((a, i) => <li key={i}><SeverityTag severity={a.severity} /><span>{a.message}</span>{follow(a) && <small>{follow(a)}</small>}</li>)}</ul></Panel>}
      {sud && <SudOffer responseId={r.id} offer={(r as { sud_offer?: SudState | null }).sud_offer ?? null} onDone={patched} />}
      {level && r.status !== 'draft' && <LevelBlock responseId={r.id} held={level} levels={(def.scoring?.[0]?.bands ?? []).map((b) => tr(b.label, lang))} onDone={() => { void act('level', () => cGet<ResponseView>(`/responses/${r.id}`), 'Level of care recorded'); }} />}
      {r.status !== 'draft' && !practice && r.member_id && (can('referral_out.create') || can('referral_out.edit')) && <Panel title="Refer for this result"><ReferralFromForm responseId={r.id} episodeId={(r.episode_id as string | null) ?? null} member={{ id: r.member_id, name: memberName ?? 'Member' }} /></Panel>}
      {screening && <ScreeningOverride open={overriding} onClose={() => setOverriding(false)} responseId={r.id} override={r.override} onDone={patched} />}
      <Trend memberId={r.member_id} formKey={r.form_key} name={title} responseId={r.id} />
      <Panel title="About this form" className="rs-about"><Facts items={facts} />{def.license?.attribution && <p className="l-quiet l-small">{def.license.attribution}</p>}</Panel>
    </>
  );
  const stopChecking = () => { setVerifying(false); if (params.get('check')) setParams((p) => { const n = new URLSearchParams(p); n.delete('check'); return n; }, { replace: true }); };
  // An assessment asks again about what has no answer before it is finished.
  const asking = editable && evaluation && r.category === 'assessment' && <OpenQuestions shown={listing} needed={evaluation.errors.map((e) => ({ field: e.field, message: e.message }))} open={open} busy={busy === 'complete'} onClose={() => setListing(false)} onGo={(f) => { setListing(false); goTo(f); }} onDone={(list) => void complete(list)} />;
  const [short] = twoNames(title); const headTitle = memberName ? `${memberName}’s ${/^[A-Z][^A-Z]*$/.test(short) ? inSentence(short) : short}` : short; const dangerNotice = notices.filter((x): x is Situation => typeof x === 'object' && x?.tone === 'bad');

  // Something was just finished here: what it was and what usually comes next.
  if (after) return (
    <Page cards>
      <Back {...back} />
      <Notice of={dangerNotice} />
      <Done how={after.how} tasks={after.tasks} view={view} name={short} called={called} score={scores.length === 1 && scores[0]!.value !== null && !scores[0]!.restricted ? `Score ${scores[0]!.value}${scores[0]!.max !== null ? ` of ${scores[0]!.max}` : ''}${scores[0]!.band ? `, ${inSentence(scores[0]!.band)}` : ''}.` : null} asksSignature={asksSignature || interviewForm} back={back} onRead={() => { setAfter(null); window.scrollTo({ top: 0 }); }} onSend={submitReview} sending={busy === 'review'} />
    </Page>
  );

  // An assessment with an interview is held topic by topic while it is open, and read the same way while somebody else writes; completed, it is read as the answers below.
  if (interview && evaluation) {
    const others = grave.filter((a) => a.flag !== 'suicide_risk' || !crisis);
    return (
      <Page className="iv-page">
        {asking}
        <Head title={narrow ? 'Assessment' : headTitle} tab={title} back={back} about={<span className="pg-who"><MemberLink id={r.member_id} name={memberName ? `${memberName}’s record` : undefined} />{!narrow && <MemberFacts id={r.member_id} />}</span>} actions={<MoreActions items={menu}>{drafting && <Button onClick={() => void navigate(back.to)}>Save and finish later</Button>}</MoreActions>} />
        <Notice of={[readsOnly, proposedSituation(written.size), ...general.map((e): Situation => ({ tone: 'bad', title: e.message })), r.review_status === 'returned' && { tone: 'warn', title: 'Sent back for changes', why: r.review_comment ? String(r.review_comment) : undefined }]} />{sensitive.dialog}
        <Interview view={view} def={def} answers={answers} evaluation={evaluation} ctx={ctx} carried={extra.carried ?? null} memberName={memberName ?? 'The member'} reading={!drafting} signs={can('notes.sign') ? null : signers} onChange={onChange} confirm={confirm} save={async () => { await flush(); }}
          reload={async () => { const next = await cGet<ResponseView>(`/responses/${r.id}`); saver.adopt(next.response.updated_at as string | undefined); setView(next); setAnswers(next.response.answers ?? {}); }}
          showErrors={showErrors} marks={marks} saved={drafting ? saveWords : null} busy={busy === 'complete' || busy === 'sign'} goTo={asked} onStop={() => void navigate(back.to)} onFinish={() => void complete()}
          safety={crisis || others.length ? <>{crisisButton}{others.map((a, i) => <p key={i}><Icon name="harm" /><span>{a.message}</span>{openFollowUp && <Link to={`/o/task/${openFollowUp.id}`}>Open the follow-up task</Link>}</p>)}</> : null} />
      </Page>
    );
  }

  const shownPages = def.pages.filter((p) => { const x = evaluation?.pages.find((y) => y.key === p.key); return x?.reachable !== false && x?.visible !== false && p.sections.some((sec) => sec.fields.some((f) => evaluation?.visible[f.key] !== false)); });
  // Ours, signed: read at a glance, what it found first. A correction goes back to the form.
  if (asSigned && evaluation) {
    const fix = correctable ? () => setCorrecting(true) : can('notes.amend_signed') ? () => setAmending(true) : null;
    const signed = [r.signer_name && `Signed by ${r.signer_name}${narrow ? ',' : ' on'} ${formatDate(r.signed_at)}`, extra.clinician_name && `and by ${extra.clinician_name} as the clinician`].filter(Boolean).join(', ');
    return (
      <MemberPaper memberId={r.member_id} place="assessments" className="rs as-signed">
        <Head title={title} tab={title} back={back} about={signed || undefined} actions={<>{fix && <Button onClick={fix}>Correct</Button>}<MoreActions items={[...menu, ...inError.items]} /></>} />
        <div className="rs-top"><Notice of={notices} />{band}</div>{sensitive.dialog}
        <SignedAssessment memberId={r.member_id} responseId={r.id} def={def} evaluation={evaluation} lang={lang} unanswered={(r.unanswered as Unanswered[] | null) ?? []} plan={hasPlan ? { to: leads.plan!.to, mayAdd: can('care_plan.edit') || can('care_plan.create') } : null} />
        {(r.amendments?.length ?? 0) > 0 && <Panel title="Amendments"><Rows items={r.amendments!.map((a, i) => ({ key: String(i), icon: 'edit', tone: 'none', title: <span className="l-pre">{a.text}</span>, note: `Reason: ${a.reason}. ${a.by_name ?? a.by}, ${formatDateTime(a.at)}` }))} /></Panel>}
        <Comments responseId={r.id} />
        <details className="as-more pg-panel"><summary>{scores.length > 0 ? 'Scores and form details' : 'Form details'}<Icon name="down" size={16} /></summary><div>{result}{side}</div></details>
        {languages && <div className="rs-lang">{languages}</div>}
        {amending && <Ask title="Amend the signed form" ok="Save amendment" done="Amendment saved" onClose={() => setAmending(false)} run={amend}>
          <Form.Item name="text" label="What is added or corrected" extra="The signed answers stay as they are. This stands under them." rules={[{ required: true, whitespace: true, message: 'Write the amendment.' }]}><Input.TextArea maxLength={4000} autoSize={{ minRows: 4, maxRows: 10 }} /></Form.Item>
          <Form.Item name="reason" label="Why" rules={[{ required: true, whitespace: true, message: 'Write why.' }]}><Input maxLength={500} /></Form.Item>
        </Ask>}
        {linkOpen && <SendDialog responseId={r.id} onClose={() => setLinkOpen(false)} />}
      </MemberPaper>
    );
  }
  return (
    <MemberPaper bar memberId={r.member_id} place="assessments" className="rs">
      {asking}{inError.dialog}
      <Head title={headTitle} tab={title} status={narrow && drafting ? undefined : <ResponseStatus r={{ ...r, fill_source: undefined, practice_mode: false }} />} back={back}
        about={<span className="pg-who"><MemberLink id={r.member_id} name={memberName ? `${memberName}’s record` : undefined} /><MemberFacts id={r.member_id} /></span>}
        actions={<><MoreActions items={[...menu, ...(r.status === 'draft' ? [] : inError.items)]}>{correcting ? <Button onClick={() => { setCorrecting(false); setAnswers(r.answers ?? {}); setShowErrors(false); }}>Cancel</Button> : null}</MoreActions>{narrow ? null : main}</>} reach={narrow && main && !early ? main : undefined} />
      <div className="rs-top"><Notice of={notices} />{!correcting && band}</div>{sensitive.dialog}
      <Columns side={side}>
        {r.status !== 'draft' && !correcting && result}
        {(editable || (r.status === 'draft' && !putAway)) ? bar : languages && <div className="rs-lang">{languages}</div>}
        {drafting && gives && <Panel title="How do you get the answers?" className={needsHow && showErrors ? 'rs-how is-bad' : 'rs-how'}><div id="rs-given" tabIndex={-1}><Choose label="Answers given" options={SOURCES} value={extra.answer_source ?? undefined} onChange={giveSource} />{needsHow && showErrors && <div className="cl-ff-error" role="alert">Select in person, by phone or by video.</div>}</div></Panel>}
        <Phrases memberId={editable ? r.member_id : null}><div className="rs-paper">{shownPages.map((p) => (
          <section key={p.key} className="pg-panel"><div className="pg-panel-body"><FormRenderer def={p === def.pages[0] ? def : later} pageKey={p.key} answers={answers} onChange={editable ? onChange : undefined} evaluation={evaluation} ctx={ctx} lang={lang} readOnly={!editable} showErrors={showErrors} staffNotes marks={marks} openWords={words} attachTo={{ object: 'form_response', id: r.id }} /></div></section>
        ))}</div></Phrases>
        {(r.amendments?.length ?? 0) > 0 && <Panel title="Amendments"><Rows items={r.amendments!.map((a, i) => ({ key: String(i), icon: 'edit', tone: 'none', title: <span className="l-pre">{a.text}</span>, note: `Reason: ${a.reason}. ${a.by_name ?? a.by}, ${formatDateTime(a.at)}` }))} /></Panel>}
        {r.form_key === 'dhcs_8765_b' && (
          <Panel title="Supporting documents">
            {editable && !(answers.b43 || answers.b48) && <p className="ma-empty"><span>No destination contact entered</span><Button onClick={() => void act('destination', async () => { await runAction('fill_destination_contact', { response_id: r.id }); return cGet<ResponseView>(`/responses/${r.id}`); }, 'Destination contact filled')}>Fill destination contact</Button></p>}
            <RecordFiles object="form_response" id={r.id} label={`${r.number} ${r.form_name}`} />
          </Panel>
        )}
        <Comments responseId={r.id} />
      </Columns>
      {amending && <Ask title="Amend the signed form" ok="Save amendment" done="Amendment saved" onClose={() => setAmending(false)} run={amend}>
        <Form.Item name="text" label="What is added or corrected" extra="The signed answers stay as they are. This stands under them." rules={[{ required: true, whitespace: true, message: 'Write the amendment.' }]}><Input.TextArea maxLength={4000} autoSize={{ minRows: 4, maxRows: 10 }} /></Form.Item>
        <Form.Item name="reason" label="Why" rules={[{ required: true, whitespace: true, message: 'Write why.' }]}><Input maxLength={500} /></Form.Item>
      </Ask>}
      {linkOpen && <SendDialog responseId={r.id} onClose={() => { setLinkOpen(false); if (params.get('send')) { params.delete('send'); setParams(params, { replace: true }); } void client.invalidateQueries({ queryKey: ['clinical', 'response', r.id] }); }} />}
      {verifying && <VerifyDialog view={view} called={called} onClose={stopChecking} onDone={(next) => { setView((old) => ({ ...old, ...next, definition: old.definition })); stopChecking(); refresh(); if (!asksSignature) finish('checked'); }} />}
    </MemberPaper>
  );
}
