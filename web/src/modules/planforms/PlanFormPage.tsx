// A plan form, completed on the plan's own PDF or in a list of its boxes, on a page of cards. Under the title what is in the way, once; the form on the left; on the right the next step with what is
// missing, then how it goes to the plan. The solid button is always the next step, and after a step that ends something the page says what usually comes next. It goes back to Authorization of its member. Precedent: DocuSign's prepared document with its list of what is left, and CoverMyMeds for the way to the plan's answer.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Segmented, Skeleton, Tooltip } from 'antd';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import '../../styles/documents.css';
import '../../styles/planforms.css';
import '../../styles/member-money.css';
import { DocumentPage, penReason, useDocumentPen } from '../../ui/document/pen';
import { MEMBER_PLACES, memberAddress, memberWay } from '../../lib/member-places';
import { useWayBack } from '../../lib/way-back';
import { Band, Finished, Ring, Rows } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { Columns, Facts, Fold, Head, MoreActions, Nothing, Notice, Page, Panel, Stages, Status, type Situation, type Tone } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { proposedSituation, useAssistantAnswers } from '../assistant/filled';
import { act } from '../cards/data';
import { errorText, fetchBytes, saveBytes } from '../documents/api';
import { checkAddress } from '../eligibility/shared';
import { MemberFacts } from '../members/Head';
import { bringInCarePlan, decideFormReview, getForm, KIND, ROUTES, fillFromAssessment, saveEntries, startSigning, STATUS, statusOf, withdrawFormReview, type FormSuggestion, type PlanFormView, type Todo } from './api';
import { FormDialog, type Ask } from './FormDialogs';
import { clean, FormList, FormPages, SuggestionLine, type Writing } from './FormSheet';
import { asLine, gapsOf, requiredOf } from './open-items';
import { All, leftToFinish, linesLeft, partsLeft, questionsIn, ToFinish } from './ToFinish';

interface Changes { text: Record<string, string>; checks: Record<string, string>; answers: Record<string, 'no' | 'unsure' | ''> }
const none = (): Changes => ({ text: {}, checks: {}, answers: {} }); const any = (p: Changes) => Object.keys(p.text).length > 0 || Object.keys(p.checks).length > 0 || Object.keys(p.answers).length > 0;
const AT: Record<string, number> = { draft: 0, finalized: 1, sent: 2, acknowledged: 3, rejected: 3, superseded: 1, cancelled: 0 };
const way = (via: string) => ROUTES.find((r) => r.value === via)?.label ?? via; const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A step that ended something: the page then says what comes next instead of showing the same form again. */
type Ended = 'finalize' | 'send' | 'review' | 'accepted';
/** The one solid button. While the step cannot be taken it is off and says why. */
function Step({ off, busy, onClick, short, children }: { off?: string | null; busy: boolean; onClick: () => void; /** On a phone it stands in the top bar, beside the way back. */ short?: string; children: string }) { const phone = useSize() === 'phone'; return <Tooltip title={off ?? undefined}><Button type="primary" loading={busy} disabled={Boolean(off)} aria-label={phone && short ? children : undefined} onClick={onClick}>{phone && short ? short : children}</Button></Tooltip>; }

export function PlanFormPage() {
  const { id = '' } = useParams(); const { message } = App.useApp(); const { can, meta } = useMeta(); const navigate = useNavigate(); const client = useQueryClient(); const phone = useSize() === 'phone'; const key = useMemo(() => ['plan-form', id], [id]);
  const q = useQuery({ queryKey: key, queryFn: () => getForm(id), refetchOnWindowFocus: true }); const v = q.data;
  const pen = useDocumentPen('plan_form', id, Boolean(v?.status === 'draft' && v.can.edit && v.review?.status !== 'pending'), q.refetch, null);
  const blank = useQuery({ queryKey: ['plan-form-blank', id, v?.map.hash], queryFn: async () => (await fetchBytes(`/api/plan-forms/${id}/blank`)).data, staleTime: Infinity, enabled: Boolean(v) });

  // What was typed or ticked since the last save. Typing does not redraw the pages.
  const [checks, setChecks] = useState<Record<string, string>>({}); const [said, setSaid] = useState<Record<string, 'no' | 'unsure'>>({}); const pending = useRef<Changes>(none()); const timer = useRef<number | null>(null); const [saved, setSaved] = useState<'saved' | 'unsaved' | 'saving' | 'failed'>('saved');
  const [show, setShow] = useState<'finish' | 'pages' | 'list' | null>(null); const [search] = useSearchParams(); const [kept, setKept] = useState(false); const wants = show ?? (v?.behind && v.status === 'draft' && v.can.edit && search.get('review') !== '1' && (kept || questionsIn(leftToFinish(v)) > 0) ? 'finish' : phone ? 'list' : 'pages'); const mode = phone && wants === 'pages' ? 'list' : wants; const [zoom, setZoom] = useState(1); const [only, setOnly] = useState(false); const [ask, setAsk] = useState<Ask | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [focus, setFocus] = useState<string | null>(null); const [version, setVersion] = useState(0); const [allPages, setAllPages] = useState(false); const [ended, setEnded] = useState<Ended | null>(null); const [start, setStart] = useState<string | null>(null);
  useEffect(() => { if (!v) return; const next: Record<string, string> = {}; for (const c of v.controls) if (c.type === 'check' && c.checked && c.on && c.mode === 'entry') next[c.name] = c.on; setChecks((now) => ({ ...next, ...Object.fromEntries(Object.entries(now).filter(([name]) => name in pending.current.checks)) })); setSaid((now) => ({ ...v.said, ...Object.fromEntries(Object.entries(now).filter(([name]) => name in pending.current.answers)) })); }, [v]);
  const flush = useCallback(async () => {
    if (timer.current) { window.clearTimeout(timer.current); timer.current = null; } const body = pending.current; if (!any(body)) return true; pending.current = none(); setSaved('saving');
    try { client.setQueryData(key, await saveEntries(id, body)); setSaved(any(pending.current) ? 'unsaved' : 'saved'); setProblem(null); return true; }
    // What could not be saved stays on the screen and is offered again with the next change.
    catch (e) { pending.current = { text: { ...body.text, ...pending.current.text }, checks: { ...body.checks, ...pending.current.checks }, answers: { ...body.answers, ...pending.current.answers } }; setSaved('failed'); setProblem(errorText(e)); return false; }
  }, [id, client, key]);
  const queue = useCallback(() => { setSaved('unsaved'); if (timer.current) window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void flush(), 1200); }, [flush]);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);
  useEffect(() => { const warn = (e: BeforeUnloadEvent) => { if (any(pending.current)) e.preventDefault(); }; window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn); }, []);

  const assistant = useAssistantAnswers('plan_form', v?.status === 'draft' ? id : undefined, String(version)); const editable = Boolean(v?.can.edit) && !v?.refusal && !pen.reading;
  // From the list of what is left it leads to the box on the form; the pages take a moment to be drawn.
  const goTo = useCallback((control: string) => {
    setFocus(control); setOnly(false); setShow((now) => (now === 'list' || (now === 'pages' && !phone) ? now : phone ? 'list' : 'pages')); let tries = 0;
    const look = () => { const box = document.querySelector(`.pf-sheet [data-control="${CSS.escape(control)}"]`); if (box) box.scrollIntoView({ block: 'center', behavior: 'smooth' }); else if ((tries += 1) < 40) window.setTimeout(look, 100); }; window.setTimeout(look, 30);
  }, [phone]);
  const decide = useCallback(async (s: Pick<FormSuggestion, 'id'>, use: boolean, also: string[] = []) => { if (!(await flush())) return; try { client.setQueryData(key, await act<PlanFormView>('answer_plan_form_suggestion', { form_id: id, suggestion: s.id, use, ...(also.length ? { also } : {}) })); setVersion((n) => n + 1); } catch (e) { setProblem(errorText(e)); } }, [flush, client, key, id]);
  const w = useMemo<Writing>(() => ({ checks, version, editable, focus, assistant, said, answer: (s, use, also) => void decide(s, use, also),
    say: (name, on, a) => { const yes = a === 'yes'; setChecks((s) => ({ ...s, [name]: yes ? on : '' })); setSaid(({ [name]: _was, ...rest }) => (a === 'no' || a === 'unsure' ? { ...rest, [name]: a } : rest)); pending.current.checks[name] = yes ? on : ''; if (!yes) pending.current.answers[name] = a; else delete pending.current.answers[name]; queue(); }, text: (name, value) => { pending.current.text[name] = value; queue(); }, tick: (name, on) => { setChecks((s) => ({ ...s, [name]: on })); pending.current.checks[name] = on; queue(); }, leave: () => void flush() }), [checks, said, version, editable, focus, assistant, queue, flush, decide]);
  // The answers the assistant wrote, one after the other in reading order.
  const toCheck = (v?.controls ?? []).filter((c) => assistant.has(c.name) && (c.type !== 'check' || c.on === checks[c.name])).sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x).map((c) => c.key); const nextCheck = () => { const k = toCheck[(toCheck.indexOf(focus ?? '') + 1) % toCheck.length]; if (k) goTo(k); };
  const reviewed = useRef(false); const asked = search.get('review') === '1' && toCheck.length > 0 && Boolean(blank.data);
  useEffect(() => { if (!asked || reviewed.current) return undefined; reviewed.current = true; const t = setTimeout(() => goTo(toCheck[0]!), 900); return () => clearTimeout(t); }); // Once, when the pages are drawn.

  // A plan's own assessment or care plan stands with the member's others, every other form with the authorization.
  const stands = v?.form.kind === 'assessment' ? 'assessments' : v?.form.kind === 'care_plan' ? 'care-plan' : 'authorization';
  const back = useWayBack(v?.referral && v.form.kind === 'referral' ? { to: `/referrals/${v.referral.id}`, label: `Referral ${v.referral.number}` } : v?.member ? memberWay(v.member.id, v.member.name, stands) : { to: '/o/plan_form', label: 'Plan forms' });
  if (q.isLoading) return <Page cards><Panel><Skeleton active paragraph={{ rows: 14 }} /></Panel></Page>;
  if (!v) return <Page cards><Head title="Plan form" back={back} /><Panel><Nothing title="The form did not load" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{errorText(q.error)}</Nothing></Panel></Page>;

  const seeOpen = () => { setShow('list'); setOnly(true); };
  const draft = v.status === 'draft'; const onFile = v.form.kind === 'consent';
  const set = (next: PlanFormView) => client.setQueryData(key, next); const run = async (work: () => Promise<PlanFormView>, words: string) => { setBusy(true); setProblem(null); try { set(await work()); void message.success(words); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  const open = async (next: Ask) => { if (await flush()) { setProblem(null); setAsk(next); } };
  const file = async (path: string, save: boolean) => { if (!(await flush())) return; try { const f = await fetchBytes(`/api/plan-forms/${id}/${path}`); if (save) saveBytes(f.data, f.type, f.name); else window.open(URL.createObjectURL(new Blob([f.data], { type: 'application/pdf' })), '_blank', 'noopener'); } catch (e) { setProblem(errorText(e)); } };
  // Goals on the member's care plan go into the form's rows by area, so they are not typed twice.
  const bring = async () => { if (!(await flush())) return; setBusy(true); setProblem(null); try { const r = await bringInCarePlan(id); set(r.form); setVersion((n) => n + 1); if (r.left.length) setProblem(`${plural(r.placed, 'goal')} imported. ${plural(r.left.length, 'goal')} did not fit: ${r.left.map((x) => `“${x.goal}” (${x.why})`).join(' ')}`); else void message.success(r.placed ? `${plural(r.placed, 'goal')} imported from care plan ${r.plan?.number ?? ''}` : 'All care plan goals are on the form'); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  // The boxes that the signed assessment answers. What staff entered stays.
  const fill = async () => { if (!(await flush())) return; setBusy(true); setProblem(null); try { const r = await fillFromAssessment(id); set(r.form); setVersion((n) => n + 1); setShow('finish'); void message.success(r.changed ? `${plural(r.changed, 'box', 'boxes')} updated from the assessment` : 'The form already says what the assessment says'); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  const sign = async () => { if (!(await flush())) return; setBusy(true); try { navigate(`/documents/signing/${(await startSigning(id)).requestId}`); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  // One task for each group of people who can complete what is missing.
  const share = async () => { if (!(await flush())) return; setBusy(true); try { const r = await act<{ tasks: number }>('assign_plan_form_blanks', { form_id: id }); void message.success(`${plural(r.tasks, 'task')} assigned`); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  const move = async () => { if (!(await flush())) return; setBusy(true); try { const r = await act<{ form: PlanFormView; again: string[] }>('move_plan_form_to_new_edition', { form_id: id }); set(r.form); setVersion((n) => n + 1); if (r.again.length) setProblem(`Enter these again: ${r.again.join('; ')}`); else void message.success('Moved to the new edition'); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };

  const conflicts = v.todo.filter((t) => t.kind === 'conflict'); const missing = v.todo.filter((t) => t.kind !== 'conflict'); const left = draft && v.can.edit && v.behind ? leftToFinish(v) : null; const waits = questionsIn(left ?? []);
  // One count for the button, the tab, the card beside the form and the list: what waits for a person, and what no record holds yet.
  const inLeft = new Set((left ?? []).flatMap((a) => [...a.open.flatMap((o) => o.boxes), ...a.offers.map((s) => s.control), ...(a.kind === 'focus' ? v.controls.filter((c) => c.section === 'Populations of focus').map((c) => c.key) : [])])); const absent = gapsOf(v).filter((g) => !g.of.some((c) => inLeft.has(c)));
  const gaps = left ? [...absent, ...requiredOf(v, new Set([...inLeft, ...absent.flatMap((g) => g.of)]))] : absent; const lines = left ? linesLeft(left, gaps) : gaps.map(asLine); const total = lines.length; const tab = left !== null && (total > 0 || kept); const finishing = mode === 'finish' && tab; const goItem = (item: string) => { setStart(item); setShow('finish'); };
  // The list stays open after its last answer, so that the page does not change under the hand.
  if (waits > 0 && !kept) setKept(true);
  const unverified = v.identity.ok ? 0 : missing.filter((t) => t.message === v.identity.why).length; const questions = v.progress.reduce((n, p) => n + p.questions, 0); const answered = v.progress.reduce((n, p) => n + p.answered, 0);
  const signedHere = v.signing?.status === 'completed' && v.signing.current && v.signing.documentId ? v.signing : null; const toReview = draft && Boolean(v.review) && !['approved', 'pending'].includes(v.review!.status ?? ''); const upload = v.form.hasSignature || v.path === 'copy'; const newer = v.versions.find((x) => x.version > v.version && x.status !== 'cancelled');
  // A hold whose cause is still there is said by its cause. Once the cause is gone, a person clears it.
  const there: Record<string, boolean> = { conflicting_facts: conflicts.length > 0, form_rule: v.rules.some((r) => r.level === 'hold'), unverified_plan: !v.identity.ok, missing_fact: Boolean(v.refusal), unknown_age: Boolean(v.refusal) };
  // Why the next step cannot be taken yet, in the words of its button's hint.
  const sheet = !finishing && !phone && mode !== 'list';
  const stopped = penReason(pen.pen, meta.user.id) ?? (v.refusal || conflicts.length || v.holds.length || v.rules.some((r) => r.level === 'hold') ? 'Resolve the items above the form first' : null);
  const situations: Array<Situation | null | false | undefined | ''> = [
    draft && proposedSituation(assistant.size),
    problem && !ask && { tone: 'bad', title: problem, action: <Button size="small" onClick={() => setProblem(null)}>Dismiss</Button> },
    draft && v.refusal && { tone: 'bad', title: 'This form no longer fits the case', why: v.refusal },
    ...(draft ? conflicts.map((t): Situation => ({ tone: 'bad', title: `${t.label}: two records disagree`, why: t.message, action: t.fact && v.can.resolve ? <Button size="small" onClick={() => void open({ conflict: t.fact! })}>Decide</Button> : t.fix && <Link to={checkAddress(t.fix.path)}><Button size="small">{t.fix.label}</Button></Link> })) : []),
    draft && !v.identity.ok && !conflicts.length && { tone: 'warn', title: `Coverage with ${v.plan.name} is not verified`, why: `${v.identity.why}${unverified ? ` ${unverified === 1 ? 'One box' : `${unverified} boxes`} will be filled in once it is.` : ''}`, action: v.identity.fix && <Link to={checkAddress(v.identity.fix.path)}><Button size="small">{v.identity.fix.label}</Button></Link> },
    ...(draft ? v.rules.map((r): Situation => ({ tone: r.level === 'hold' ? 'bad' : 'warn', title: r.message, action: <Button size="small" onClick={() => goTo(v.controls.find((c) => c.name === r.box)?.key ?? r.box)}>Show</Button> })) : []),
    ...(draft ? v.holds.filter((h) => !there[h.code]).map((h): Situation => ({ tone: 'warn', title: 'On hold until someone confirms that this is resolved', why: h.reason, action: v.can.act && <Button size="small" onClick={() => void open({ hold: h.id })}>Clear hold</Button> })) : []),
    draft && v.review?.status === 'returned' && { tone: 'warn', title: `Returned${v.review.by ? ` by ${v.review.by}` : ''}`, why: v.review.comment },
    draft && v.ready && { tone: 'info', title: v.ready.on ? `Fill in this form from the assessment signed ${formatDate(v.ready.on)}` : 'Copy the answers from the signed assessment', why: 'What is already on the form stays.', action: editable && <Step busy={busy} off={stopped} onClick={() => void fill()}>Fill in form</Step> },
    v.closed && !phone && { tone: 'info', title: 'Parents and helpers can’t see this form', why: 'It holds answers the member gave in private. It stays out of their documents, records copies and signature requests.' },
    v.behind?.changed && !['superseded', 'cancelled'].includes(v.status) && { tone: 'warn', title: 'The assessment changed after this form was filled in', why: draft ? 'Update the form to get the new answers. What staff entered is kept.' : 'Correct the form to get the new answers.', action: draft ? editable && <Step busy={busy} off={stopped} onClick={() => void fill()}>Update form</Step> : v.can.act && <Button size="small" onClick={() => void open('correct')}>Correct form</Button> },
    v.newer && !v.newer.sameFile && { tone: 'warn', title: `${v.plan.name} has a newer edition${v.newer.number ? `, ${v.newer.number}` : ''}`, why: draft ? 'Answers carry over where the box is the same.' : 'Correct the form to move it, or have a supervisor send this one.', action: draft && editable && <Button size="small" loading={busy} onClick={() => void move()}>Move to new edition</Button> },
    v.status === 'sent' && v.sent?.late && { tone: 'bad', title: `The plan’s receipt was due ${formatDate(v.sent.acknowledgeBy)}` }, v.answerLate && { tone: 'bad', title: `The plan’s answer was due ${formatDate(v.answerBy)}` },
    v.status === 'rejected' && { tone: 'bad', title: `${v.plan.name} rejected this form on ${formatDate(v.answer?.on)}`, why: v.answer?.note, action: newer && <Link to={`/plan-forms/${newer.id}`}><Button size="small">Open version {newer.version}</Button></Link> },
    v.status === 'superseded' && newer && { tone: 'info', title: `Replaced by version ${newer.version}`, action: <Link to={`/plan-forms/${newer.id}`}><Button size="small">Open version {newer.version}</Button></Link> },
    v.status === 'finalized' && !onFile && !v.practice && !v.route && { tone: 'warn', title: `No way of sending forms to ${v.plan.name} is approved`, action: can('payer_contract.view') && <Link to="/billing/setup/routes"><Button size="small">Open routes</Button></Link> },
  ];

  const finish = !v.can.finalize ? null : signedHere || !upload ? <Step busy={busy} off={stopped ?? (!upload && missing.length ? `Complete ${plural(missing.length, 'missing item')} first` : null)} onClick={() => void open('finalize')}>Finalize</Step>
    : v.form.hasSignature && v.esign && can('signature_request.create') ? <Step busy={busy} short="Sign" off={stopped} onClick={() => void sign()}>{v.signing ? 'Open signature request' : 'Send for signature'}</Step> : <Step busy={busy} short="Add copy" off={stopped} onClick={() => void open('finalize')}>{v.form.hasSignature ? 'Add signed copy' : 'Add completed form'}</Step>;
  const changed = Boolean(v.behind?.changed); const submit = v.review?.status === 'returned' ? 'Submit again' : 'Submit for review';
  const step: ReactNode = draft ? (v.can.review ? <Step busy={busy} onClick={() => void run(() => decideFormReview(id, 'approved'), 'Approved')}>Approve</Step> : v.review?.status === 'pending' || !v.can.edit ? null
    : (v.ready || changed) && editable ? null // The notice above the form carries it.
    // While something waits on the form, the way on is to finish it; submitting it as it is stands under More actions.
      : waits > 0 ? (finishing ? null : <Step busy={busy} onClick={() => setShow('finish')}>Continue</Step>)
        : toReview ? (questions > 0 && answered === 0 ? null : <Step busy={busy} off={stopped} short="Submit" onClick={() => void open('review')}>{submit}</Step>) : finish)
    : v.status === 'finalized' && v.can.send && !onFile ? <Step busy={busy} short="Record" onClick={() => void open('send')}>Record submission</Step> : v.status === 'sent' && v.can.act ? <Step busy={busy} short="Record" onClick={() => void open('receipt')}>Record receipt</Step>
      : v.status === 'acknowledged' && !v.answer && v.can.send && !onFile ? <Step busy={busy} short="Record" onClick={() => void open('answer')}>Record answer</Step> : v.status === 'rejected' && !newer && v.can.act ? <Step busy={busy} short="Correct" onClick={() => void open('correct')}>Correct and send again</Step> : null;
  const second = draft && v.can.review ? <Button onClick={() => void open('return')}>Return</Button> : v.can.withdraw ? <Button loading={busy} onClick={() => void run(() => withdrawFormReview(id), 'Withdrawn from review')}>Withdraw</Button> : draft && v.path === 'copy' ? <Button onClick={() => void file('copy-sheet', false)}>Copy sheet</Button> : v.status === 'finalized' && v.portal ? <Button href={v.portal} target="_blank" rel="noreferrer">Open provider portal</Button> : null;
  const items = [
    { key: 'open', label: draft ? 'Preview or print' : 'Open final copy', onClick: () => void file('pdf', false) }, { key: 'save', label: 'Download', onClick: () => void file('pdf?download=1', true) }, ...(v.path !== 'copy' || !draft ? [{ key: 'sheet', label: 'Copy sheet', onClick: () => void file('copy-sheet', false) }] : []),
    ...(toReview && v.can.edit && v.review?.status !== 'pending' && answered > 0 && (waits > 0 || changed) ? [{ key: 'review', label: submit, disabled: Boolean(stopped), onClick: () => void open('review') }] : []),
    ...(draft && v.can.edit && v.behind && !changed ? [{ key: 'again', label: 'Update from assessment', disabled: pen.reading, onClick: () => void fill() }] : []), ...(draft && v.can.edit && v.form.kind === 'care_plan' && !/DII/.test(v.form.id) ? [{ key: 'goals', label: 'Import care plan goals', disabled: pen.reading, onClick: () => void bring() }] : []), ...(draft && v.can.finalize && !toReview && v.review?.status !== 'pending' && v.form.hasSignature && v.esign && !signedHere ? [{ key: 'signed', label: 'Add signed copy', disabled: Boolean(stopped), onClick: () => void open('finalize') }] : []),
    ...(v.status === 'finalized' && v.can.reroute && v.route ? [{ key: 'way', label: 'Approve another submission method', onClick: () => void open('other_way') }] : []), ...(v.status === 'sent' && v.can.send && !onFile ? [{ key: 'answer', label: 'Record answer', onClick: () => void open('answer') }] : []), ...(!draft && v.can.act && !onFile ? [{ key: 'asked', label: 'Record a request from the plan', onClick: () => void open('request') }] : []), ...(['finalized', 'sent', 'acknowledged'].includes(v.status) && v.can.act ? [{ key: 'correct', label: 'Correct form', onClick: () => void open('correct') }] : []),
    ...(left && missing.length > 0 ? [{ key: 'assign', label: 'Assign missing items', onClick: () => void share() }] : []),
    ...(v.can.billing ? [{ key: 'billing', label: 'Record billing readiness', onClick: () => void open('billing') }] : []), ...(draft && v.can.edit ? [{ type: 'divider' as const }, { key: 'cancel', label: 'Cancel draft', danger: true, onClick: () => void open('cancel') }] : []),
  ];
  // One status for the whole page: while something is left, the form is not ready, whatever its required boxes say.
  const complete = v.state === 'ready' && !waits && !changed && !v.ready && !(toReview && questions > 0 && answered === 0);
  const status: { label: string; tone: Tone } = !draft || ['pending', 'returned'].includes(v.review?.status ?? '') || v.state === 'hold' ? statusOf(v) : changed ? { label: 'Out of date', tone: 'warn' } : v.ready ? { label: 'Not started', tone: 'none' } : !complete ? { label: 'Not complete', tone: 'warn' } : { label: toReview ? 'Ready for review' : 'Ready', tone: 'good' };
  // The plan's whole name stands on its PDF; a phone shows what it is and which one.
  const code = /\((Form [^)]+)\)/.exec(v.form.title)?.[1]; const shortTitle = code ? `${KIND[v.form.kind] ?? 'Plan form'}, ${code}` : v.form.title;
  const stages = [{ key: 'draft', label: 'Fill in' }, ...(v.review ? [{ key: 'review', label: 'Review' }] : []), { key: 'final', label: v.form.hasSignature ? 'Sign' : 'Finalize' }, ...(onFile ? [] : [{ key: 'sent', label: 'Send' }, { key: 'received', label: 'Receipt' }, { key: 'answer', label: 'Answer' }])];
  const at = draft ? (v.review?.status === 'pending' || (toReview && complete) ? 1 : v.review?.status === 'approved' ? 2 : 0) : v.answer?.value === 'accepted' || (onFile && v.final) ? stages.length : AT[v.status]! + (v.review ? 1 : 0) + 1;
  // Blank for the same reason with the same fix: one line.
  const groups: Array<{ why: string; fix?: Todo['fix']; items: Todo[] }> = []; for (const t of missing) { if ((!v.identity.ok && t.message === v.identity.why)) continue; const same = groups.find((g) => g.why === t.message && g.fix?.path === t.fix?.path); if (same) same.items.push(t); else groups.push({ why: t.message, fix: t.fix, items: [t] }); }
  const lacking = groups.reduce((n, g) => n + g.items.length, 0); const attested = Object.entries(v.attested); const offers = v.suggestions.filter((s) => !left || (s.from !== 'the assessment' && !s.id.startsWith('population:'))); const asks = questions > 0 && !v.behind; // A page's open items are its questions and what a record lacks, as the list beside this counts them.
  const openPages = v.progress.map((p) => { const lacks = gaps.filter((g) => g.page === p.page); return { page: p.page, open: p.questions - p.answered + lacks.length, first: p.answered < p.questions && p.first ? p.first : lacks[0]?.control }; }).filter((p) => p.open > 0);
  const after = stands === 'assessments' ? 'care-plan' : stands; const place = v.member ? memberAddress(v.member.id, after) : back.to; const placeName = v.member ? MEMBER_PLACES[after] : back.label;
  if (ended) {
    // What usually comes next: after the last signature the plan, after the referral form the request itself, else the member's place.
    const go = <Link to={place}><Button type="primary">Go to {placeName}</Button></Link>; const asks = ended === 'send' && ['referral', 'authorization'].includes(v.form.kind) && v.member && can('authorization.edit');
    const said: Record<Ended, [string, ReactNode]> = {
      finalize: [onFile ? 'The form is final and on file' : 'The form is final', v.status === 'finalized' && v.can.send && !onFile ? <Band mark={<Icon name="send" size={24} />} title={`Send it to ${v.plan.name}`} actions={<>{v.portal && <Button href={v.portal} target="_blank" rel="noreferrer">Open the plan’s website</Button>}<Button type="primary" onClick={() => { setEnded(null); setProblem(null); setAsk('send'); }}>Record submission</Button></>}>SupportSync does not send this form. Send it{v.route ? ` by ${v.route.label.toLowerCase()}` : ''}, then record how it went.</Band> : <Band calm mark={<Icon name="ok" size={24} />} title={onFile ? 'The consent is recorded too' : 'Nothing more to do now'} actions={go} />],
      send: ['Submission recorded', asks ? <Band mark={<Icon name="seal" size={24} />} title="Record the authorization request" actions={<Link to={`${place}&add=authorization`}><Button type="primary">Record the request</Button></Link>}>This form carried it. Its day, way and number are filled in.</Band> : <Band calm mark={<Icon name="clock" size={24} />} title="Next: the plan’s receipt" actions={go}>{v.sent?.acknowledgeBy ? `Due ${formatDate(v.sent.acknowledgeBy)}.` : 'Record it when the plan confirms that the form came.'}</Band>],
      review: ['Submitted for review', <Band key="b" calm mark={<Icon name="clock" size={24} />} title="Next: the review" actions={go}>The reviewer gets it on their list. After the approval it is {v.form.hasSignature ? 'signed' : 'finalized'}.</Band>],
      accepted: [`${v.plan.name} accepted the form`, <Band key="b" calm mark={<Icon name="seal" size={24} />} title="Next: the authorization" actions={go}>Record the plan’s decision there when it comes.</Band>],
    };
    return (
      <Page cards><Head tab={`Plan form ${v.number}`} back={back} title={v.form.title} status={<Status tone={status.tone}>{status.label}</Status>} />
        <Finished title={said[ended][0]} next={said[ended][1]} others={v.final ? [{ key: 'copy', icon: 'file', title: 'Open the final copy', onClick: () => void file('pdf', false) }] : []} back={<Button type="link" onClick={() => setEnded(null)}>Back to the form</Button>} />
      </Page>
    );
  }
  return (
    <DocumentPage pen={pen} me={meta.user.id}>
      <Page cards parts className="pf-page">
        <Head tab={`Plan form ${v.number}`} back={back} title={phone ? shortTitle : v.form.title} status={<>{!(phone && changed) && <Status tone={status.tone}>{status.label}</Status>}{phone && v.closed && <Status tone="info">Closed to parents</Status>}</>}
          about={<span className="pg-who">{!phone && <span>{[v.number, v.version > 1 && `Version ${v.version}`, v.plan.name].filter(Boolean).join(' · ')}</span>}{v.member && <Link to={place}>{v.member.name}</Link>}{v.member && <MemberFacts id={v.member.id} />}</span>}
          actions={<><MoreActions items={items}>{second}</MoreActions>{!phone && step}</>} reach={step} />
        <Notice of={situations} />
        {v.status !== 'cancelled' && v.status !== 'superseded' && !phone && <Panel><Stages label="Form status" items={stages} at={at} /></Panel>}
        <Columns document side={<>
          {phone && at < stages.length && <Panel title="Progress"><p className="mm-line">Step {at + 1} of {stages.length}: <b>{stages[at]!.label}</b>{stages[at + 1] && `. Next: ${stages[at + 1]!.label}`}</p></Panel>}
          {draft && asks && <Panel title="Questions">
            <div className="mm-count"><Ring done={answered} total={questions} label="Questions answered" /><p>{answered} of {questions} questions answered</p></div>
            {openPages.length > 0 && <><Rows label="Pages with open items" items={openPages.slice(0, allPages ? undefined : 6).map((p) => ({ key: String(p.page), title: `Page ${p.page}`, end: `${p.open} open`, ...(p.first ? { onClick: () => goTo(p.first!) } : {}) }))} />{openPages.length > 6 && !allPages && <button type="button" className="pf-left-page" onClick={() => setAllPages(true)}>{plural(openPages.length - 6, 'more page')}</button>}</>}
          </Panel>}
          {left && !finishing && total > 0 && !phone && <Panel title={waits ? 'Still to finish' : 'Missing from the record'}><Rows label="What is left" items={!waits ? lines.map((l) => ({ key: l.key, title: l.title, onClick: () => goItem(l.key) })) : partsLeft(left, gaps).map((x) => ({ key: x.key, title: x.title, end: String(x.n), onClick: () => goItem(x.first) }))} /></Panel>}
          {draft && !left && lacking > 0 && <Panel title="Required before review" extra={v.can.edit ? <Button type="link" size="small" loading={busy} onClick={() => void share()}>Assign</Button> : undefined}>
            <ul className="pf-todo">{groups.map((g) => <li key={g.items[0]!.control}>{g.items.slice(0, 8).map((t) => <button key={t.control} type="button" onClick={() => goTo(t.control)}>{clean(t.label)}</button>)}{g.items.length > 8 && <small>and {g.items.length - 8} more</small>}<small>{g.why}{g.fix && <> <Link to={checkAddress(g.fix.path)}>{g.fix.label}</Link></>}</small></li>)}</ul>
          </Panel>}
          {draft && offers.length > 0 && <Panel title="Suggestions">{offers.slice(0, 8).map((s) => <div key={s.id} className="l-mb8"><SuggestionLine s={s} w={w} named /><Button type="link" size="small" onClick={() => goTo(s.control)}>Page {s.page}</Button></div>)}{offers.length > 8 && <small>and {offers.length - 8} more</small>}</Panel>}
          {!onFile && !['cancelled', 'superseded'].includes(v.status) && <Panel title={`Sending to ${v.plan.name}`}>{!v.sent && !v.route && <div className="pf-how"><span>How to send it</span><p>{v.form.channel ? `${v.form.channel}.` : 'Not known'}</p></div>}{v.named && !v.named.name && !absent.some((g) => g.key === 'gap:representative') && <div className="pf-how"><span>Representative on the form</span><p>Blank for now. {v.named.why} {v.named.fix && <Link to={checkAddress(v.named.fix.path)}>{v.named.fix.label}</Link>}</p></div>}<Facts items={[
            v.named?.name && ['Representative', v.named.name],
            v.sent ? ['Sent', `${formatDateTime(v.sent.at)}, ${way(v.sent.via)}${v.sent.by ? `, ${v.sent.by}` : ''}`] : v.route && ['Send by', v.route.label], !v.sent && v.route?.destination && ['To', v.route.destination], !v.sent && v.route && v.route.users.length > 0 && ['Portal users', v.route.users.join(', ')], v.sent?.reference && ['Confirmation', v.sent.reference],
            v.acknowledged ? ['Received', `${formatDateTime(v.acknowledged.at)}${v.acknowledged.reference ? `, ${v.acknowledged.reference}` : ''}`] : v.sent && !v.sent.late && ['Receipt due', v.sent.acknowledgeBy ? formatDate(v.sent.acknowledgeBy) : 'No response time set for this plan'], v.answer ? ['Answer', `${v.answer.value === 'accepted' ? 'Accepted' : 'Rejected'} ${formatDate(v.answer.on)}${v.answer.reference ? `, ${v.answer.reference}` : ''}`] : v.acknowledged && !v.answerLate && ['Answer due', v.answerBy ? formatDate(v.answerBy) : 'No response time set for this plan'],
            !v.sent && !v.practice && ['Completed copy', v.path === 'file' ? 'Accepted by the plan' : 'Not accepted: use the plan’s own form'], v.conditions && ['Conditions', v.conditions],
          ]} /></Panel>}
          {v.billing && <Panel title="Assessment status"><Facts items={[
            ['Clinical approval', v.review?.status === 'approved' ? `Approved${v.review.by ? `, ${v.review.by}` : ''}` : v.review?.status === 'pending' ? 'In review' : v.review?.status === 'returned' ? 'Returned' : 'Not submitted'],
            ['Billing readiness', <>{v.billing.status ? `${v.billing.status === 'ready' ? 'Ready' : 'Not ready'}${v.billing.by ? `, ${v.billing.by}` : ''}` : 'Not recorded'}{v.billing.note && <><br /><small>{v.billing.note}</small></>}</>],
            [v.plan.name, v.answer ? (v.answer.value === 'accepted' ? 'Accepted' : 'Rejected') : v.acknowledged ? 'Received' : v.sent ? 'Sent' : 'Not sent'],
          ]} /></Panel>}
          {v.final && <Panel title="Final copy"><Facts items={[v.final.kind === 'signed' && v.final.signer ? ['Signed by', `${v.final.signer}${v.final.credential ? `, ${v.final.credential}` : ''}`] : ['Finished as', v.final.kind === 'attested' ? 'Attested complete' : v.final.signedHow], v.final.kind === 'signed' && v.final.signedAt && ['Date signed', formatDate(v.final.signedAt)], v.final.kind === 'signed' && ['How', v.final.signedHow], ['Finalized', `${formatDateTime(v.final.at)}${v.final.by ? `, ${v.final.by}` : ''}`], v.editionReason && ['Earlier edition', v.editionReason]]} /></Panel>}
        </>}>
          <Panel className="pf-sheet">
          <div className="pf-tools">
            {(!phone || tab) && <Segmented<'finish' | 'pages' | 'list'> value={finishing || mode !== 'finish' ? mode : phone ? 'list' : 'pages'} onChange={(x) => { setStart(null); setShow(x); }} options={[...(tab ? [{ label: `${waits || !total ? 'To finish' : 'Missing'}${total ? ` (${total})` : ''}`, value: 'finish' as const }] : []), ...(phone ? [] : [{ label: 'Pages', value: 'pages' as const }]), { label: phone ? 'All answers' : 'List', value: 'list' }]} aria-label="Show as" />}
            {draft && v.can.edit && sheet && <span className={`pf-saved l-quiet${saved === 'failed' ? ' is-failed' : ''}`} aria-live="polite">{saved === 'saved' && <Icon name="check" size={16} />}{{ saved: 'Saved', unsaved: 'Not saved yet', saving: 'Saving', failed: 'Not saved' }[saved]}</span>}
            {sheet && <Segmented className="l-push" value={zoom} onChange={(x) => setZoom(Number(x))} options={[{ label: '100%', value: 1 }, { label: '150%', value: 1.5 }, { label: '200%', value: 2 }]} aria-label="Zoom" />}
            {!finishing && (phone || mode === 'list') && draft && (!tab || only) && <Checkbox checked={only} onChange={(e) => setOnly(e.target.checked)}>Only open questions</Checkbox>}
            {toCheck.length > 0 && <Button icon={<Icon name="ai" />} onClick={nextCheck}>{focus && toCheck.includes(focus) ? `Answer ${toCheck.indexOf(focus) + 1} of ${toCheck.length}` : `Check ${plural(toCheck.length, 'AI answer')}`}</Button>}
            {draft && v.can.edit && !sheet && (!phone || saved !== 'saved') && <span className={`pf-saved l-quiet l-push${saved === 'failed' ? ' is-failed' : ''}`} aria-live="polite">{saved === 'saved' && <Icon name="check" size={16} />}{{ saved: 'Saved', unsaved: 'Not saved yet', saving: 'Saving', failed: 'Not saved' }[saved]}</span>}
          </div>
          {left && !finishing && !waits && !changed && <All n={questions - answered} see={seeOpen} missing={gaps.length} />}
          {finishing ? <ToFinish v={v} w={w} goTo={goTo} answered={answered} questions={questions} see={seeOpen} gaps={gaps} start={start} /> : sheet ? <FormPages v={v} data={blank.data ?? null} error={blank.error} zoom={zoom} w={w} /> : <FormList v={v} w={w} only={only && draft} from={v.behind ? v.behind.on : null} open={draft ? lines : []} waits={waits > 0} go={goItem} />}
          </Panel>
          <Panel title="About this form">
            <Fold title="Details" summary={KIND[v.form.kind]}><Facts items={[['Number', `${v.number}, version ${v.version}`], ['Type', KIND[v.form.kind] ?? v.form.kind], v.form.number && ['Edition', v.form.number], ['Language', v.memberLanguage ? `${v.form.language}. Member’s language: ${v.memberLanguage}.` : v.form.language], v.form.purpose && ['Used for', v.form.purpose], ['Map', `Version ${v.map.version}`], ['Blank', <code key="b">{v.map.hash.slice(0, 16)}</code>], v.final && ['Final copy', <code key="f">{v.final.sha256.slice(0, 16)}</code>], v.form.url && ['Source', <a key="s" href={v.form.url} target="_blank" rel="noreferrer">{new URL(v.form.url).host}</a>]]} /></Fold>
            {v.basis && v.basis.length > 0 && <Fold title="Sources" summary={plural(v.basis.length, 'box', 'boxes')}><Facts items={v.basis.map((b): [ReactNode, ReactNode] => [clean(b.label), <Fragment key={b.box}>{[{ payer: 'Verified by the payer', checked: 'Confirmed by staff', person: b.source, record: `From ${b.source}` }[b.type], b.by].filter(Boolean).join(', ')}{b.on && <><br /><small>{b.on.length > 10 ? formatDateTime(b.on) : formatDate(b.on)}</small></>}</Fragment>])} /></Fold>}
            {attested.length > 0 && <Fold title="Checked by a reviewer" summary={plural(attested.length, 'box', 'boxes')}><Facts items={attested.map(([name, a]): [ReactNode, ReactNode] => [clean(v.controls.find((c) => c.name === name)?.label ?? name), `${a.name}, ${formatDateTime(a.at)}`])} /></Fold>}
            {v.versions.length > 1 && <Fold title="Other forms of this case" summary={v.versions.length - 1}><Rows items={v.versions.filter((x) => x.id !== v.id).map((x) => ({ key: x.id, title: x.version > 1 ? `${x.number}, version ${x.version}` : x.number, end: STATUS[x.status]?.label ?? x.status, to: `/plan-forms/${x.id}` }))} />{v.correction && <p className="mm-line">Version {v.version} corrects the one before: {v.correction.reason}</p>}</Fold>}
            <Fold title="History" summary={v.history[0] ? formatDate(v.history[0].at) : 'None'}><Rows label="History" items={v.history.slice(0, 40).map((h) => ({ key: String(h.id), title: h.summary ?? h.action, note: [h.user_name ?? 'System', formatDateTime(h.at), h.reason].filter(Boolean).join(' · ') }))} /></Fold>
          </Panel>
        </Columns>
        {ask && <FormDialog v={v} ask={ask} unanswered={questions - answered} see={() => { setAsk(null); seeOpen(); }} onClose={() => setAsk(null)} onDone={(next, words, to) => { const was = ask; setAsk(null); const now: Ended | null = next && (was === 'finalize' || was === 'send' || was === 'review') ? was : next && was === 'answer' && next.answer?.value === 'accepted' ? 'accepted' : null; if (now) setEnded(now); else void message.success(words); if (next) set(next); else void q.refetch(); if (to) navigate(to === 'back' ? back.to : to); }} />}
      </Page>
    </DocumentPage>
  );
}
