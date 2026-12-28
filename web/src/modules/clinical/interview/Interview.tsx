// An assessment held as a conversation: one topic after another, a few questions at a time, with the words to open each topic, what is on file to be confirmed instead of asked again,
// and what was heard so far beside it. It draws the same form, with the same rules and the same saving, as the document page (forms/ResponsePage.tsx), which shows it once it is completed.
// Precedents, looked at on Mobbin on 2026-12-27: Headspace's check-in (one quiet question with large answers and Next in reach of the thumb), Mercury's application (the topics at the
// left, one part of the form beside them) and Zillow's listing (answers as buttons, a side card that says why it matters, Back and Next at the foot).
import { App, Button, Checkbox, Drawer, Input, Radio } from 'antd';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { act as runAction } from '../../cards/data';
import { cGet, errorText, type FormDetail, type FormRow, type ResponseView } from '../api';
import { LicenseModal } from '../builder/FormDialogs';
import { ApiError } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { agencyToday } from '../../../lib/format';
import { Icon } from '../../../ui/Icon';
import { Notice, Status, type Situation } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { displayValue, formWords, isEmpty, isHidden, isInput, labelOf, openQuestions, planNotes, splitNext, suggestTier, testCondition, tr, type Answers, type FormDefinition, type FormEvaluation, type FormField, type FormPage, type FormSection, type PlanNotes, type ToolAnswer } from '../forms-eval';
import { columnsFor, FormRenderer } from '../FormRenderer';
import { Phrases } from '../notes/phrases';
import { pagesOf, stepsOf, topicState, type Step } from './steps';
import { Medicines } from './Medicines';
import { ToolPanel } from './ToolPanel';
import { TopicArt } from './TopicArt';
import '../../../styles/interview.css';

export interface Carried { from: string; values: Answers; sources?: Record<string, string> }
interface Props {
  view: ResponseView; def: FormDefinition; answers: Answers; evaluation: FormEvaluation; ctx: Record<string, unknown>; carried: Carried | null; memberName: string;
  onChange: (next: Answers) => void; confirm: (keys: string[]) => void; save: () => Promise<void>; reload: () => Promise<unknown>;
  showErrors: boolean; marks: Record<string, ReactNode>; saved: ReactNode; /** The button that opens the crisis protocol. */ crisis: ReactNode; /** What an answer says about somebody’s safety: said at its question, and above the questions everywhere else. */ safety: Array<Situation & { key: string }>; busy: boolean; goTo: { field: string; n: number } | null; onFinish: () => void; onStop: () => void;
  /** Somebody else is writing, or this person may only read: the same pages with the answers as they stand. */ reading?: boolean; /** Who signs it, when this person may not. */ signs?: string | null;
}
const HELP = [['now', 'Wants help now'], ['later', 'Later'], ['no', 'No thanks']] as const;
const helpAreas = (s: FormSection) => (s.key.startsWith('help_') ? s.fields.filter((f) => f.key.endsWith('_help')).map((f) => f.key.slice(0, -5)) : []);
const three = (words: string[], narrow: boolean) => `cl-choices is-${columnsFor(words, narrow)}`;
const only = (def: FormDefinition, page: FormPage, fields: FormField[]): FormDefinition => ({ ...def, instructions: undefined, prefill: undefined, pages: [{ key: page.key, sections: [{ key: 'part', fields }] }] });

export function Interview(p: Props) {
  const { def, answers, evaluation, view, reading } = p; const [params, setParams] = useSearchParams(); const narrow = useSize() !== 'web'; const { message } = App.useApp(); const t = formWords(def, 'en');
  const steps = useMemo(() => stepsOf(def, evaluation), [def, evaluation]); const pages = useMemo(() => pagesOf(steps), [steps]);
  const has = (s: Step) => s.fields.some((f) => isInput(f) && !f.readOnly && !p.carried?.sources?.[f.key] && !isEmpty(answers[f.key]));
  // It opens where the conversation stopped: at the first part after the last one with an answer.
  const [first] = useState(() => { let last = -1; steps.forEach((s, i) => { if (has(s)) last = i; }); return steps[last === steps.length - 1 ? last : Math.min(last + 1, steps.length - 2)]?.key; });
  const at = Math.max(0, steps.findIndex((s) => s.key === (params.get('part') ?? first))); const step = steps[at]!; const pageAt = pages.findIndex((x) => x.key === step.page.key);
  const top = useRef<HTMLDivElement>(null); const [list, setList] = useState(false); const [changing, setChanging] = useState<Set<string>>(() => new Set()); const [kept, setKept] = useState<Record<string, string>>({}); const [tool, setTool] = useState<string | null>(null); const [busy, setBusy] = useState<string | null>(null); const { can } = useMeta(); const [unlicensed, setUnlicensed] = useState<{ form: FormRow; field: FormField; formKey: string } | null>(null);
  const typed = useRef(new Set<string>()); const typing = useCallback((key: string, on: boolean) => { if (on) typed.current.add(key); else typed.current.delete(key); }, []);
  const go = (key: string, field?: string) => {
    if (typed.current.size && key !== step.key) { void message.warning('Save the medicine you started, or clear it.'); setList(false); return; }
    setList(false); setParams((q) => { q.set('part', key); return q; }, { replace: true });
    // A window that led here gives the keyboard back to where it was opened from as it closes, so the question takes it once more afterwards.
    const focus = () => { const el = field ? document.querySelector<HTMLElement>(`.iv [data-field="${CSS.escape(field)}"]`) : null; if (el && !el.contains(document.activeElement)) el.querySelector<HTMLElement>('input, textarea, button')?.focus({ preventScroll: true }); return el; };
    window.setTimeout(() => { if (field) { focus()?.scrollIntoView({ block: 'center' }); window.setTimeout(focus, 300); } else { window.scrollTo({ top: 0 }); top.current?.focus({ preventScroll: true }); } }, 80);
  };
  const toField = (field: string) => { const s = steps.find((x) => x.fields.some((f) => f.key === field)); if (s) { if (p.carried?.sources?.[field]) setChanging((c) => new Set(c).add(field)); go(s.key, field); } };
  // Somebody asked for a question from outside: a required one that is missing, or one of the open questions.
  // Going through the questions without an answer: from one part that still has some to the next, and then back to the end.
  const [missing, setMissing] = useState(false); const openNow = openQuestions(def, evaluation); const openIn = (s: Step) => openNow.find((q) => s.fields.some((f) => f.key === q.field)); const nextOpen = (from: number) => steps.slice(from, -1).find(openIn);
  const toOpen = (from: number) => { const s = nextOpen(from); if (s) go(s.key, openIn(s)!.field); else { setMissing(false); go(steps.at(-1)!.key); } }; const answerMissing = (field?: string) => { setMissing(true); if (field) toField(field); else toOpen(0); };
  const { goTo } = p; const toFieldNow = useRef(toField); useEffect(() => { toFieldNow.current = toField; }); useEffect(() => { if (goTo) toFieldNow.current(goTo.field); }, [goTo]);

  const scope = { answers: evaluation.values, scores: evaluation.scores, ctx: p.ctx, today: agencyToday() };
  const opening = step.page.opening?.find((o) => testCondition(o.when, scope)); const firstAsked = steps.find((s) => s.page.key === step.page.key && s.fields.some((f) => !f.staffOnly)); const opens = firstAsked?.key === step.key;
  const last = at === steps.length - 1; const closesPage = steps[at + 1]?.page.key !== step.page.key;
  const known = step.fields.filter((f) => p.carried?.sources?.[f.key] && !changing.has(f.key) && !isEmpty(answers[f.key]) && !isHidden(answers[f.key])); const who = known.filter((f) => !wasAsked(f)); const told = known.filter(wasAsked); const toConfirm = known.filter((f) => f.key in (p.carried?.values ?? {})); const rest = step.fields.filter((f) => !known.includes(f));
  const sources = (step.section.sources ?? []).filter((s) => testCondition(s.when, scope)).map((s) => s.name);
  const areas = helpAreas(step.section).filter((a) => evaluation.visible[`${a}_help`]); const heard = evaluation.findings ?? [];
  // What the member already said about help is filled in when the page opens, not asked again; and an offered step that no longer fits the answers makes way for the one that does.
  const asked = (a: string) => def.saidHelp?.find((x) => x.area === a && testCondition(x.when, scope))?.help;
  const offers = (a: string) => heard.find((x) => x.area === a && x.step)?.step; const stepsNow = (a: string) => { const f = heard.filter((x) => x.area === a); return [...new Set([...f.flatMap((x) => x.step ?? []), ...f.flatMap((x) => x.more ?? [])])]; }; const stepsEver = (a: string) => [...new Set((def.findings ?? []).filter((x) => x.area === a).flatMap((x) => [...(x.step ? [x.step] : []), ...(x.more ?? [])]).map((x) => tr(x, 'en')))];
  // Without the picks that no longer fit the answers. Words that somebody wrote always stay.
  const stillFits = (a: string, v: string) => { const { picked, own } = splitNext(v, stepsEver(a)); const now = stepsNow(a); return picked.every((x) => now.includes(x)) ? v : [...picked.filter((x) => now.includes(x)), ...(own ? [own] : [])].join('; ') || (offers(a) ?? ''); };
  const helped = (a: string, help: string, from: Answers): Answers => { const n = { ...from, [`${a}_help`]: help }; const step = offers(a); const had = from[`${a}_help`]; if (step && help !== 'no' && isEmpty(n[`${a}_next`]) && had !== 'now' && had !== 'later') n[`${a}_next`] = step; return n; };
  let filled = answers; for (const a of areas) { const said = asked(a); const was = String(filled[`${a}_next`] ?? ''); const fits = stillFits(a, was); if (said && isEmpty(filled[`${a}_help`])) filled = helped(a, said, filled); else if (fits !== was) filled = { ...filled, [`${a}_next`]: fits }; }
  const fill = useRef(() => {}); useEffect(() => { fill.current = () => { if (filled !== answers) p.onChange(filled); }; }); const toFill = !reading && filled !== answers; useEffect(() => { if (toFill) fill.current(); }, [toFill, step.key]);
  const errors = new Map(evaluation.errors.map((e) => [e.field.split('.')[0]!, e.message]));
  const state = (page: FormPage) => { const { asked, full } = topicState(steps, page.key, evaluation); return { full, started: steps.some((s) => s.page.key === page.key && has(s)), miss: p.showErrors && asked.some((f) => errors.has(f.key)) }; };

  const openTool = async (field: FormField, formKey: string) => { setBusy(`${field.key}.${formKey}`); try { await p.save(); const { id } = await runAction<{ id: string }>('start_assessment_tool', { response_id: view.response.id, field: field.key, form_key: formKey }); setTool(id); } catch (e) {
    const form = e instanceof ApiError ? e.details.license : undefined;
    if (typeof form === 'string' && can('forms.publish')) { try { setUnlicensed({ form: (await cGet<FormDetail>(`/forms/${form}`)).form, field, formKey }); } catch (x) { void message.error(errorText(x)); } } else void message.error(errorText(e));
  } finally { setBusy(null); } };
  const toRecord = async (field: FormField) => { setBusy(field.key); try { await p.save(); await runAction('update_record_from_answer', { response_id: view.response.id, field: field.key }); void message.success('Member record updated'); setKept((k) => ({ ...k, [field.key]: JSON.stringify(answers[field.key]) })); setChanging((c) => { const n = new Set(c); n.delete(field.key); return n; }); } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); } };
  // Also for an answer that the record did not hold yet: without it a new name or phone number would stay in the assessment alone.
  const forRecord = (f: FormField) => Boolean(f.record) && !isEmpty(answers[f.key]) && (changing.has(f.key) || !p.carried?.sources?.[f.key]) && kept[f.key] !== JSON.stringify(answers[f.key]);
  const marks: Record<string, ReactNode> = reading ? {} : { ...p.marks, ...Object.fromEntries(rest.filter(forRecord).map((f) => [f.key, <Button key={f.key} type="link" size="small" loading={busy === f.key} onClick={() => void toRecord(f)}>Save to the member record too</Button>])) };
  // A warning stands at the last question of this part that it was read from.
  const raisedBy = (key: string) => { const when = JSON.stringify(def.alerts?.find((a) => a.key === key)?.when ?? null); return rest.filter((f) => when.includes(`"${f.key}"`) && !isEmpty(answers[f.key])).at(-1)?.key; }; const here = new Map<string, Situation[]>(); const elsewhere: Situation[] = [];
  for (const x of p.safety) { const at = raisedBy(x.key); if (at) here.set(at, [...(here.get(at) ?? []), x]); else elsewhere.push(x); } for (const [key, of] of here) marks[key] = <>{marks[key]}<Notice of={of} /></>;
  const draw = (fields: FormField[]) => fields.length > 0 && <FormRenderer def={only(def, step.page, fields)} answers={answers} onChange={reading ? undefined : (next) => p.onChange(next)} readOnly={reading} evaluation={evaluation} ctx={p.ctx} showErrors={p.showErrors} marks={marks} tiles attachTo={{ object: 'form_response', id: view.response.id }}
    tool={(field, key) => { const at = answers[field.key] as ToolAnswer | undefined; const same = at?.form_key === key; return <Button type={same && at?.done ? 'text' : 'default'} loading={busy === `${field.key}.${key}`} onClick={() => void openTool(field, key)}>{!same ? 'Start' : at?.done ? 'Redo' : 'Continue'} {TOOL_NAMES[key] ?? key}</Button>; }} />;

  const topics = (
    <nav className="iv-topics" aria-label="Topics"><ol>{pages.map((page, i) => { const s = state(page); const here = page.key === step.page.key; const parts = steps.filter((x) => x.page.key === page.key); return (
      <li key={page.key} className={here ? 'is-here' : undefined}>
        <button type="button" aria-current={here ? 'step' : undefined} onClick={() => go(parts[0]!.key)}><span className={`iv-dot${s.miss ? ' is-miss' : s.full ? ' is-full' : s.started ? ' is-started' : ''}`}>{s.full ? <Icon name="check" size={12} /> : i + 1}</span><span>{tr(page.title, 'en')}</span></button>
        {here && parts.length > 1 && <ol>{parts.map((x) => <li key={x.key}><button type="button" aria-current={x.key === step.key ? 'true' : undefined} onClick={() => go(x.key)}>{tr(x.section.title, 'en')}</button></li>)}</ol>}
      </li>); })}</ol></nav>
  );
  const forPlan = planNotes(def, evaluation, { ctx: p.ctx, today: agencyToday() }); const hasPlan = Object.values(forPlan).some((x) => x.length);
  const notes = <div className="iv-notes"><Heard def={def} answers={answers} findings={heard} />{hasPlan && <ForPlan notes={forPlan} open={narrow} />}</div>;

  return (
    <div className={last ? 'iv is-last' : 'iv'}>
      {!narrow && <aside className="iv-left">{topics}</aside>}
      <div className="iv-main" ref={top} tabIndex={-1}>
        {narrow && <div className="iv-top"><button type="button" onClick={() => setList(true)}><strong>{tr(step.page.title, 'en')}</strong><span>{pageAt + 1} of {pages.length}<Icon name="down" size={12} /></span></button><div className="iv-bars" aria-hidden>{pages.map((x, i) => <i key={x.key} className={i < pageAt ? 'is-past' : i === pageAt ? 'is-here' : undefined} />)}</div></div>}
        {p.crisis && <div>{p.crisis}</div>}
        <Notice of={elsewhere} />
        {opens && opening && !step.page.before && <div className="iv-open"><TopicArt name={step.page.picture ?? step.page.key} /><blockquote>{tr(opening.text, 'en')}</blockquote></div>}
        {/* What has to be said before private questions: both texts in one quiet place, so that the first question stays near the top. */}
        {opens && step.page.before && <div className="iv-before"><Icon name="lock" /><div><p>{tr(step.page.before, 'en')}</p>{opening && <p>“{tr(opening.text, 'en')}”</p>}</div></div>}
        <section className="iv-card ss-box" aria-labelledby="iv-title">
          <h2 id="iv-title" className={last ? 'ss-sr-only' : undefined}>{last ? 'Goals and next steps' : areas.length ? 'Based on what they said' : tr(step.section.title, 'en')}</h2>
          {!last && !areas.length && step.fields.every((f) => f.staffOnly) && <p className="iv-you"><Icon name="lock" />This page is for staff.</p>}
          {rest.some((f) => f.exact && f.type !== 'tool') && <p className="iv-exact"><Icon name="quote" />Read each question exactly as it’s written.</p>}
          {last ? <Finish {...p} steps={steps} heard={heard} toField={toField} answerMissing={answerMissing} draw={draw} /> : areas.length ? (
            <><p className="iv-you"><Icon name="lock" />This page is for staff. Only read the words in quotes out loud.</p>
            <ul className="iv-helps">{areas.map((a) => { const help = `${a}_help`; const next = `${a}_next`; const given = String(answers[help] ?? ''); const said = heard.filter((x) => x.area === a); const set = (key: string, v: unknown) => { const n = { ...answers }; if (isEmpty(v)) delete n[key]; else n[key] = v; p.onChange(n); }; return (
              <li key={a} data-field={help}>
                <h3 id={`iv-${a}`}>{tr(def.areas?.[a], 'en') || a}</h3>
                {said.length > 0 && <p>From their answers: {said.map((x) => x.words).join('. ')}.</p>}
                {!asked(a) && !reading && <p className="iv-ask">“Would you like help with this?”</p>}
                <Radio.Group aria-labelledby={`iv-${a}`} disabled={reading} className={three(HELP.map(([, w]) => w), narrow)} value={given || undefined} onChange={(e) => p.onChange(helped(a, e.target.value as string, answers))}>{HELP.map(([v, w]) => <Radio key={v} value={v} className="cl-choice">{w}</Radio>)}</Radio.Group>
                {given && !reading && asked(a) === given && <small className="iv-from">Filled in from their answer. Change it if that’s not right.</small>}
                {evaluation.visible[next] && (reading ? !isEmpty(answers[next]) && <p><b>Next:</b> {String(answers[next]).split('; ').join('. ')}</p> : <NextStep area={tr(def.areas?.[a], 'en') || a} value={String(answers[next] ?? '')} steps={stepsNow(a)} large={narrow} onChange={(v) => set(next, v)} />)}
              </li>); })}</ul></>
          ) : <Phrases memberId={view.response.member_id}>
            {known.length > 0 && <div className="iv-known">
              {who.length > 0 && <ul className="iv-who">{who.map((f) => <li key={f.key} data-field={f.key}><span>{tr(labelOf(f, evaluation), 'en')}</span><b>{displayValue(f, answers[f.key], 'en', t)}</b></li>)}</ul>}
              {told.length > 0 && <dl>{told.map((f) => { const open = f.key in (p.carried?.values ?? {}); return (
                <div key={f.key} data-field={f.key}><dt>{tr(labelOf(f, evaluation), 'en')}</dt><dd>{displayValue(f, answers[f.key], 'en', t)}<small>{p.carried!.sources![f.key]}</small></dd>
                  <span className="iv-known-do">{!open && !f.readOnly ? <Icon name="ok" label="Confirmed" /> : null}{!f.readOnly && !reading && <Button type="text" size="small" onClick={() => setChanging((c) => new Set(c).add(f.key))} aria-label={`Change ${tr(labelOf(f, evaluation), 'en')}`}>Change</Button>}</span></div>); })}</dl>}
              {toConfirm.length > 0 && !reading && <Button icon={<Icon name="check" />} onClick={() => p.confirm(toConfirm.map((f) => f.key))}>{toConfirm.length === 1 ? 'This is right' : 'All of this is right'}</Button>}
            </div>}
            {runs(rest).map((x) => (Array.isArray(x) ? <Fragment key={x[0]!.key}>{draw(x)}</Fragment> : <Medicines key={x.key} memberId={String(view.response.member_id)} said={answers.medicine_list as string | undefined} typing={typing} reading={reading} />))}
          </Phrases>}
          {sources.length > 0 && <p className="iv-source">{sources.length === 1 ? 'Source' : 'Sources'}: {sources.join('; ')}</p>}
        </section>
        {closesPage && step.page.pause && !reading && <div className="iv-pause"><Icon name="pause" /><p>{tr(step.page.pause, 'en')}</p><Button onClick={p.onStop}>Save and finish later</Button></div>}
        <footer className="iv-foot">
          <Button size="large" type="text" disabled={at === 0} onClick={() => go(steps[at - 1]!.key)}>Back</Button>
          <span className="iv-saved">{last && p.signs && !reading ? `${p.signs} signs it. ` : null}{p.saved}</span>
          {!last ? missing ? <Button size="large" type="primary" onClick={() => toOpen(at + 1)}>{nextOpen(at + 1) ? 'Next missing question' : 'Back to the end'}</Button> : <Button size="large" type="primary" onClick={() => go(steps[at + 1]!.key)}>Continue</Button>
            : reading ? <Button size="large" onClick={p.onStop}>Close</Button> : <Button size="large" type="primary" loading={p.busy} onClick={p.onFinish}>{p.signs ? 'Finish' : 'Finish and sign'}</Button>}
        </footer>
        {missing && !last && <p className="iv-missing">{openNow.length} {openNow.length === 1 ? 'question' : 'questions'} left without an answer. <Button type="link" className="l-p0" onClick={() => { setMissing(false); go(steps.at(-1)!.key); }}>Stop and go to the end</Button></p>}
      </div>
      {!narrow && !last && <aside className="iv-right">{notes}</aside>}
      {narrow && <Drawer open={list} onClose={() => setList(false)} placement="bottom" title="Topics" size="large"><div className="iv-sheet">{topics}{(heard.length > 0 || hasPlan) && notes}</div></Drawer>}
      <LicenseModal form={unlicensed?.form ?? null} okText="Confirm and start" onClose={() => setUnlicensed(null)} onDone={() => { const u = unlicensed!; setUnlicensed(null); void openTool(u.field, u.formKey); }} />
      {tool && <ToolPanel id={tool} memberName={p.memberName} onClose={(done) => { setTool(null); if (done) void message.success('Result added'); void p.reload(); }} />}
    </div>
  );
}
/** The questions in runs, cut where the member's own list stands between them. */
const runs = (fields: FormField[]) => fields.reduce<Array<FormField[] | FormField>>((out, f) => { const end = out.at(-1); if (f.chart) out.push(f); else if (Array.isArray(end)) end.push(f); else out.push([f]); return out; }, []);
const wasAsked = (f: FormField) => !['member_cin', 'member_authorization', 'member_first_name', 'member_last_name', 'member_birth_date'].includes(f.key) && !f.staffOnly;
const TOOL_NAMES: Record<string, string> = { phq2: 'PHQ-2', phq9: 'PHQ-9', phq_a: 'PHQ-A', gad7: 'GAD-7', cssrs_screener: 'C-SSRS screener', epds: 'Edinburgh scale (EPDS)', psc17: 'PSC-17', cage_aid: 'CAGE-AID', audit_c: 'AUDIT-C' };

const shortly = (words: string[]) => (words.length > 3 ? `${words.slice(0, 2).join('. ')}, and ${words.length - 2} more` : words.join('. '));

/** What the answers point to, as they are given: it becomes the start of the care plan. Beside the questions stand the names alone; what was said about each opens on a press. */
function Heard({ def, answers, findings }: { def: FormDefinition; answers: Answers; findings: FormEvaluation['findings'] }) {
  const [open, setOpen] = useState(false); const areas = [...new Set((findings ?? []).map((f) => f.area))];
  return (
    <section className="iv-heard"><h2>Needs help with</h2>{!areas.length && <p>None yet</p>}<ul>{areas.map((a) => { const help = HELP.find(([v]) => v === answers[`${a}_help`]); return (
      <li key={a}><span>{tr(def.areas?.[a], 'en') || a}</span>{help && <em className={`is-${help[0]}`}>{help[1]}</em>}{open && <small>{shortly(findings!.filter((f) => f.area === a).map((f) => f.words))}</small>}</li>); })}</ul>
      {areas.length > 0 && <button type="button" className="iv-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide details' : 'Show details'}<Icon name={open ? 'up' : 'down'} size={12} /></button>}</section>
  );
}

const PLAN_PARTS: Array<[keyof PlanNotes, string]> = [['follow', 'Come back to'], ['strength', 'Strengths'], ['step', 'Small steps to choose from'], ['why', 'Why it matters to them'], ['staff', 'How staff can help'], ['barrier', 'What gets in the way'], ['culture', 'What to respect']];
/** Strengths and small steps, as they are said: they go to the care plan with the needs. */
function ForPlan({ notes, open: first }: { notes: PlanNotes; open: boolean }) {
  const [open, setOpen] = useState(first); const parts = PLAN_PARTS.filter(([k]) => notes[k].length); const offered = notes.step.filter((n) => !n.own).length;
  return <section className="iv-heard iv-plan"><button type="button" className="iv-more is-title" aria-expanded={open} onClick={() => setOpen(!open)}><span>For the care plan</span><Icon name={open ? 'up' : 'down'} size={12} /></button>
    {open ? parts.map(([k, title]) => <div key={k}><h3>{title}</h3><ul>{notes[k].map((n) => <li key={n.text}>{n.own ? `“${n.text}”` : n.text}</li>)}</ul>{k === 'step' && offered > 1 && <p>Choose 2 or 3 together. Change the numbers to fit the member.</p>}</div>)
      : <p>{parts.map(([k, title]) => `${title}: ${notes[k].length}`).join('. ')}</p>}</section>;
}

/** The offer to write the summary. The draft is read first: it reaches the assessment only when the person uses it. */
function WriteSummary({ id, save, hidden, onUse }: { id: string; save: () => Promise<void>; /** Needs from private answers, which the draft leaves out. */ hidden: string[]; onUse: (text: string) => void }) {
  const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [draft, setDraft] = useState<{ text: string; by: 'ai' | 'app' } | null>(null); const [change, setChange] = useState(''); const [gone, setGone] = useState(false);
  const write = async () => { setBusy(true); try { await save(); setDraft(await runAction<{ text: string; by: 'ai' | 'app' }>('summarize_assessment', { response_id: id, before: draft?.text.trim() || null, change: change.trim() || null })); setChange(''); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  if (gone) return <Button type="link" className="l-p0 iv-write-again" onClick={() => { setGone(false); setDraft(null); setChange(''); }}>Write the summary for me</Button>;
  if (!draft) return <div className="iv-write"><b>Would you like me to write the summary for you?</b><div><Button loading={busy} onClick={() => void write()}>Yes, write it</Button><Button type="text" disabled={busy} onClick={() => setGone(true)}>No, I’ll write it</Button></div></div>;
  return <div className="iv-write" role="status"><b>{draft.by === 'ai' ? 'Draft written with AI' : 'Draft from the answers'}</b>
    <Input.TextArea aria-label="Summary draft" autoSize={{ minRows: 4, maxRows: 14 }} maxLength={4000} disabled={busy} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
    <small>Read it, and change anything you like.{hidden.length > 0 && ` Private answers are left out: ${hidden.join(', ')}.`}</small>
    {draft.by === 'ai' && <div className="iv-rewrite"><Input aria-label="What should change?" placeholder="What should change? For example: make it shorter" maxLength={500} disabled={busy} value={change} onChange={(e) => setChange(e.target.value)} onPressEnter={() => void write()} /><Button loading={busy} onClick={() => void write()}>Rewrite it</Button></div>}
    <div><Button disabled={busy || !draft.text.trim()} onClick={() => onUse(draft.text.trim())}>Use this</Button><Button type="text" disabled={busy} onClick={() => setGone(true)}>No thanks</Button></div></div>;
}
const NEXT_SHOWN = 6; const NEXT_LONGEST = 500;
/** What should happen next with a need: steps to pick, the ones that fit the answers first, and a line for the staff member's own. All of it is one answer. */
function NextStep({ area, value, steps, large, onChange }: { area: string; value: string; steps: string[]; large: boolean; onChange: (v: string) => void }) {
  const [all, setAll] = useState(false); const { picked, own } = splitNext(value, steps); const put = (p: string[], o: string) => onChange([...p, ...(o ? [o] : [])].join('; ')); const shown = steps.filter((s, i) => all || i < NEXT_SHOWN || picked.includes(s));
  return <div className="iv-next"><b>What should happen next?</b>
    {steps.length > 0 && <><small>Pick what fits. It goes to the care plan.</small>
      <Checkbox.Group className="cl-checks iv-steps" aria-label={`${area}: what should happen next?`} value={picked} onChange={(v) => put(steps.filter((s) => v.includes(s)), own)}><div className="cl-checks-part"><div>{shown.map((s) => <Checkbox key={s} value={s} className="cl-choice" disabled={!picked.includes(s) && value.length + s.length + 2 > NEXT_LONGEST}>{s}</Checkbox>)}</div></div></Checkbox.Group>
      {shown.length < steps.length && <Button type="link" size="small" className="l-p0" onClick={() => setAll(true)}>More choices</Button>}</>}
    <Input size={large ? 'large' : 'middle'} aria-label={`${area}: something else`} placeholder={steps.length ? 'Something else' : undefined} maxLength={Math.max(own.length, NEXT_LONGEST - (value.length - own.length) - 2)} value={own} onChange={(e) => put(picked, e.target.value)} /></div>;
}
/** The end of the conversation: said back in the member's words, then the contact tier and the summary, which only staff fill in. */
function Finish({ def, answers, evaluation, ctx, view, reading, onChange, save, steps, heard, toField, answerMissing, draw, showErrors }: Props & { steps: Step[]; heard: NonNullable<FormEvaluation['findings']>; toField: (field: string) => void; /** Goes through the questions without an answer, from this one or from the first. */ answerMissing: (field?: string) => void; draw: (fields: FormField[]) => ReactNode }) {
  const goals = (Array.isArray(answers.goals_top) ? answers.goals_top as Array<{ goal?: string }> : []).map((g) => g.goal).filter(Boolean); const firstStep = steps.flatMap((x) => x.fields).filter((f) => f.key.startsWith('goals_one_thing') && !isEmpty(answers[f.key])).map((f) => displayValue(f, answers[f.key], 'en')); const together = String(answers.goals_work_together ?? '').trim(); const areas = [...new Set(heard.map((f) => f.area))]; const finish = steps.at(-1)!.fields; const field = (k: string) => finish.find((f) => f.key === k);
  const [listed, setListed] = useState(false); const tiers = view.tier?.set; const s = tiers ? suggestTier({ ...def, contactTiers: [{ ...tiers, plans: [] }] }, evaluation, null, { ctx, today: agencyToday() }) : null; const chosen = answers.acuity_tier as string | undefined; const lead = s?.set.tiers.find((x) => x.key === s.tier); const open = openQuestions(def, evaluation);
  const notAsked = areas.filter((a) => evaluation.visible[`${a}_help`] !== false && isEmpty(answers[`${a}_help`]));
  const set = (key: string, v: unknown) => onChange({ ...answers, [key]: v }); const nameOf = (a: string) => tr(def.areas?.[a], 'en') || a; const bad = (k: string) => (showErrors ? evaluation.errors.find((e) => e.field === k)?.message : undefined);
  return (
    <div className="iv-finish">
      <div className="iv-open iv-said"><TopicArt name="goals" /><div><blockquote>Here’s what I heard. Did I get that right?</blockquote>{firstStep.length > 0 && <><h3>To do first</h3><p>{firstStep.join('. ')}</p></>}{together && <><h3>To do together</h3><p>{together}</p></>}{goals.length > 0 && <><h3>Top goals</h3><ol>{goals.map((g, i) => <li key={i}>{g}</li>)}</ol></>}{!firstStep.length && !together && !goals.length && <p>No goals written yet.{!reading && <> <Button type="link" className="l-p0" onClick={() => toField('goals_one_thing')}>Go back to Goals</Button></>}</p>}</div></div>
      <div className="iv-needs">
      {areas.length > 0 && <div><h3>What you may want help with</h3><p className="iv-from">A summary of the answers in this assessment.</p>{!reading && notAsked.length > 0 && <Button onClick={() => toField(`${notAsked[0]!}_help`)}>{notAsked.length === areas.length ? 'Ask what they want help with' : `Ask about the other ${notAsked.length}`}</Button>}<ul className="iv-say">{areas.map((a) => { const help = HELP.find(([v]) => v === answers[`${a}_help`]); return (
        <li key={a}><b>{nameOf(a)}</b>{help ? <em className={`is-${help[0]}`}>{help[1]}</em> : notAsked.length < areas.length && <small>Not asked yet</small>}<ul>{heard.filter((f) => f.area === a).map((f) => <li key={f.words}>{f.words}</li>)}{!isEmpty(answers[`${a}_next`]) && <li>Next: {String(answers[`${a}_next`]).split('; ').join('. ')}</li>}</ul></li>); })}</ul></div>}
      </div><div className="iv-decide">
      <p className="iv-you"><Icon name="lock" />This part is for staff. It isn’t read out loud.</p>
      {open.length > 0 && <div className="iv-left-open"><b>{open.length} {open.length === 1 ? 'question has' : 'questions have'} no answer yet</b><div>{!reading && <Button onClick={() => answerMissing()}>{open.length === 1 ? 'Answer it now' : 'Answer them now'}</Button>}<Button type="link" aria-expanded={listed} onClick={() => setListed(!listed)}>{listed ? 'Hide the list' : 'See the list'}</Button></div>{listed && <ul>{open.map((q) => <li key={q.field}><Button type="link" size="small" className="l-p0" onClick={() => (reading ? toField(q.field) : answerMissing(q.field))}>{q.label}</Button></li>)}</ul>}</div>}
      {s && <div data-field="acuity_tier"><h3 id="iv-tier">How often to contact them</h3>
        {!lead && <div className="iv-suggest"><b>Not enough answers yet to suggest one</b><ul>{s.open.map((o) => <li key={o.label}><Button type="link" size="small" className="l-p0" onClick={() => toField(o.fields[0]!)}>{o.label}</Button></li>)}</ul></div>}
        <Radio.Group aria-labelledby="iv-tier" disabled={reading} className="cl-choices is-1 iv-tiers" value={chosen} onChange={(e) => set('acuity_tier', e.target.value)}>{s.set.tiers.map((x) => <Radio key={x.key} value={x.key} className={`cl-choice${x === lead && !chosen ? ' is-suggested' : ''}`}><span className="iv-tier"><b>{tr(x.label, 'en')}</b>{x === lead && <Status tone="warn">Suggested</Status>}</span><small>{tr(x.contact, 'en')}</small>{x === lead && <ul>{s.reasons.filter((r) => r.tier === x.key).map((r) => <li key={r.key}>{r.label}</li>)}</ul>}</Radio>)}</Radio.Group>
        {bad('acuity_tier') && <div className="cl-ff-error" role="alert">Choose how often to contact them.</div>}
        {chosen && s.tier && chosen !== s.tier && <label className="iv-next" data-field="acuity_why"><span>Why a different tier?</span><Input.TextArea readOnly={reading} autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} value={String(answers.acuity_why ?? '')} onChange={(e) => set('acuity_why', e.target.value)} /></label>}
      </div>}
      {(areas.length > 0 || goals.length > 0 || firstStep.length > 0 || together) && isEmpty(answers.summary_narrative) && !reading && <WriteSummary id={view.response.id} save={save} hidden={[...new Set(heard.filter((f) => f.restricted).map((f) => nameOf(f.area)))]} onUse={(text) => set('summary_narrative', text)} />}
      {draw(['summary_narrative'].map(field).filter((f): f is FormField => Boolean(f)))}
    </div></div>
  );
}
