// An assessment held as a conversation: one topic after another, a few questions at a time, with the words to open each topic, what is on file to be confirmed instead of asked again,
// and what was heard so far beside it. It draws the same form, with the same rules and the same saving, as the document page (forms/ResponsePage.tsx), which shows it once it is completed.
// Precedents, looked at on Mobbin on 2026-12-27: Headspace's check-in (one quiet question with large answers and Next in reach of the thumb), Mercury's application (the topics at the
// left, one part of the form beside them) and Zillow's listing (answers as buttons, a side card that says why it matters, Back and Next at the foot).
import { App, Button, Drawer, Input, Radio } from 'antd';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { act as runAction } from '../../cards/data';
import { errorText, type ResponseView } from '../api';
import { agencyToday } from '../../../lib/format';
import { Icon } from '../../../ui/Icon';
import { Status } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { displayValue, formWords, isEmpty, isHidden, isInput, labelOf, openQuestions, suggestTier, testCondition, tr, type Answers, type FormDefinition, type FormEvaluation, type FormField, type FormPage, type FormSection } from '../forms-eval';
import { FormRenderer } from '../FormRenderer';
import { Phrases } from '../notes/phrases';
import { pagesOf, stepsOf, topicState, type Step } from './steps';
import { ToolPanel } from './ToolPanel';
import { TopicArt } from './TopicArt';
import '../../../styles/interview.css';

export interface Carried { from: string; values: Answers; sources?: Record<string, string> }
interface Props {
  view: ResponseView; def: FormDefinition; answers: Answers; evaluation: FormEvaluation; ctx: Record<string, unknown>; carried: Carried | null; memberName: string;
  onChange: (next: Answers) => void; confirm: (keys: string[]) => void; save: () => Promise<void>; reload: () => Promise<unknown>;
  showErrors: boolean; marks: Record<string, ReactNode>; saved: ReactNode; safety: ReactNode; busy: boolean; goTo: { field: string; n: number } | null; onFinish: () => void; onStop: () => void;
  /** Somebody else is writing, or this person may only read: the same pages with the answers as they stand. */ reading?: boolean; /** Who signs it, when this person may not. */ signs?: string | null;
}
const HELP = [['now', 'Wants help now'], ['later', 'Later'], ['no', 'No thanks']] as const;
const helpAreas = (s: FormSection) => (s.key.startsWith('help_') ? s.fields.filter((f) => f.key.endsWith('_help')).map((f) => f.key.slice(0, -5)) : []);
const only = (def: FormDefinition, page: FormPage, fields: FormField[]): FormDefinition => ({ ...def, instructions: undefined, prefill: undefined, pages: [{ key: page.key, sections: [{ key: 'part', fields }] }] });

export function Interview(p: Props) {
  const { def, answers, evaluation, view, reading } = p; const [params, setParams] = useSearchParams(); const narrow = useSize() !== 'web'; const { message } = App.useApp(); const t = formWords(def, 'en');
  const steps = useMemo(() => stepsOf(def, evaluation), [def, evaluation]); const pages = useMemo(() => pagesOf(steps), [steps]);
  const has = (s: Step) => s.fields.some((f) => isInput(f) && !f.readOnly && !p.carried?.sources?.[f.key] && !isEmpty(answers[f.key]));
  // It opens where the conversation stopped: at the first part after the last one with an answer.
  const [first] = useState(() => { let last = -1; steps.forEach((s, i) => { if (has(s)) last = i; }); return steps[Math.min(last + 1, steps.length - 1)]?.key; });
  const at = Math.max(0, steps.findIndex((s) => s.key === (params.get('part') ?? first))); const step = steps[at]!; const pageAt = pages.findIndex((x) => x.key === step.page.key);
  const top = useRef<HTMLDivElement>(null); const [list, setList] = useState(false); const [changing, setChanging] = useState<Set<string>>(() => new Set()); const [tool, setTool] = useState<string | null>(null); const [busy, setBusy] = useState<string | null>(null);
  const go = (key: string, field?: string) => {
    setList(false); setParams((q) => { q.set('part', key); return q; }, { replace: true });
    window.setTimeout(() => { if (field) { const el = document.querySelector<HTMLElement>(`.iv [data-field="${CSS.escape(field)}"]`); el?.scrollIntoView({ block: 'center' }); el?.querySelector<HTMLElement>('input, textarea, button')?.focus({ preventScroll: true }); } else { window.scrollTo({ top: 0 }); top.current?.focus({ preventScroll: true }); } }, 80);
  };
  const toField = (field: string) => { const s = steps.find((x) => x.fields.some((f) => f.key === field)); if (s) { if (p.carried?.sources?.[field]) setChanging((c) => new Set(c).add(field)); go(s.key, field); } };
  // Somebody asked for a question from outside: a required one that is missing, or one of the open questions.
  const { goTo } = p; const toFieldNow = useRef(toField); useEffect(() => { toFieldNow.current = toField; }); useEffect(() => { if (goTo) toFieldNow.current(goTo.field); }, [goTo]);

  const scope = { answers: evaluation.values, scores: evaluation.scores, ctx: p.ctx, today: agencyToday() };
  const opening = step.page.opening?.find((o) => testCondition(o.when, scope)); const firstAsked = steps.find((s) => s.page.key === step.page.key && s.fields.some((f) => !f.staffOnly)); const opens = firstAsked?.key === step.key;
  const last = at === steps.length - 1; const closesPage = steps[at + 1]?.page.key !== step.page.key;
  const known = step.fields.filter((f) => p.carried?.sources?.[f.key] && !changing.has(f.key) && !isEmpty(answers[f.key]) && !isHidden(answers[f.key])); const who = known.filter((f) => !wasAsked(f)); const told = known.filter(wasAsked); const toConfirm = known.filter((f) => f.key in (p.carried?.values ?? {})); const rest = step.fields.filter((f) => !known.includes(f));
  const areas = helpAreas(step.section).filter((a) => evaluation.visible[`${a}_help`]); const heard = evaluation.findings ?? [];
  const errors = new Map(evaluation.errors.map((e) => [e.field.split('.')[0]!, e.message]));
  const state = (page: FormPage) => { const { asked, full } = topicState(steps, page.key, evaluation); return { full, started: steps.some((s) => s.page.key === page.key && has(s)), miss: p.showErrors && asked.some((f) => errors.has(f.key)) }; };

  const openTool = async (field: FormField, formKey: string) => { setBusy(`${field.key}.${formKey}`); try { await p.save(); const { id } = await runAction<{ id: string }>('start_assessment_tool', { response_id: view.response.id, field: field.key, form_key: formKey }); setTool(id); } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); } };
  const toRecord = async (field: FormField) => { setBusy(field.key); try { await p.save(); await runAction('update_record_from_answer', { response_id: view.response.id, field: field.key }); void message.success('Member record updated'); setChanging((c) => { const n = new Set(c); n.delete(field.key); return n; }); } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); } };
  const marks = reading ? {} : { ...p.marks, ...Object.fromEntries(rest.filter((f) => changing.has(f.key) && f.record && !isEmpty(answers[f.key])).map((f) => [f.key, <Button key={f.key} type="link" size="small" loading={busy === f.key} onClick={() => void toRecord(f)}>Save to the member record too</Button>])) };
  const draw = (fields: FormField[]) => fields.length > 0 && <FormRenderer def={only(def, step.page, fields)} answers={answers} onChange={reading ? undefined : (next) => p.onChange(next)} readOnly={reading} evaluation={evaluation} ctx={p.ctx} showErrors={p.showErrors} marks={marks} tiles attachTo={{ object: 'form_response', id: view.response.id }}
    tool={(field, key) => <Button loading={busy === `${field.key}.${key}`} onClick={() => void openTool(field, key)}>{(answers[field.key] as { response_id?: string } | undefined)?.response_id ? 'Continue' : 'Start'} {TOOL_NAMES[key] ?? key}</Button>} />;

  const topics = (
    <nav className="iv-topics" aria-label="Topics"><ol>{pages.map((page, i) => { const s = state(page); const here = page.key === step.page.key; const parts = steps.filter((x) => x.page.key === page.key); return (
      <li key={page.key} className={here ? 'is-here' : undefined}>
        <button type="button" aria-current={here ? 'step' : undefined} onClick={() => go(parts[0]!.key)}><span className={`iv-dot${s.miss ? ' is-miss' : s.full ? ' is-full' : s.started ? ' is-started' : ''}`}>{s.full ? <Icon name="check" size={12} /> : i + 1}</span><span>{tr(page.title, 'en')}</span></button>
        {here && parts.length > 1 && <ol>{parts.map((x) => <li key={x.key}><button type="button" aria-current={x.key === step.key ? 'true' : undefined} onClick={() => go(x.key)}>{tr(x.section.title, 'en')}</button></li>)}</ol>}
      </li>); })}</ol></nav>
  );
  const notes = <Heard def={def} answers={answers} findings={heard} />;

  return (
    <div className={last ? 'iv is-last' : 'iv'}>
      {!narrow && <aside className="iv-left">{topics}</aside>}
      <div className="iv-main" ref={top} tabIndex={-1}>
        {narrow && <div className="iv-top"><button type="button" onClick={() => setList(true)}><strong>{tr(step.page.title, 'en')}</strong><span>{pageAt + 1} of {pages.length}<Icon name="down" size={12} /></span></button><div className="iv-bars" aria-hidden>{pages.map((x, i) => <i key={x.key} className={i < pageAt ? 'is-past' : i === pageAt ? 'is-here' : undefined} />)}</div></div>}
        {p.safety && <div className="iv-safety">{p.safety}</div>}
        {opens && opening && <div className="iv-open"><TopicArt name={step.page.picture ?? step.page.key} /><blockquote>{tr(opening.text, 'en')}</blockquote></div>}
        {opens && step.page.before && <p className="iv-before"><Icon name="lock" /><span>{tr(step.page.before, 'en')}</span></p>}
        <section className="iv-card" aria-labelledby="iv-title">
          <h2 id="iv-title" className={last ? 'ss-sr-only' : undefined}>{last ? 'Goals and next steps' : areas.length ? 'What would help?' : tr(step.section.title, 'en')}</h2>
          {rest.some((f) => f.exact && f.type !== 'tool') && <p className="iv-exact"><Icon name="quote" />Read each question exactly as it’s written.</p>}
          {last ? <Finish {...p} steps={steps} heard={heard} toField={toField} draw={draw} /> : areas.length ? (
            <ul className="iv-helps">{areas.map((a) => { const help = `${a}_help`; const next = `${a}_next`; const given = String(answers[help] ?? ''); const said = heard.filter((x) => x.area === a); const set = (key: string, v: unknown) => { const n = { ...answers }; if (isEmpty(v)) delete n[key]; else n[key] = v; p.onChange(n); }; return (
              <li key={a} data-field={help}>
                <h3 id={`iv-${a}`}>{tr(def.areas?.[a], 'en') || a}</h3>
                {said.length > 0 && <p>{said.map((x) => x.words).join('. ')}.</p>}
                <Radio.Group aria-labelledby={`iv-${a}`} disabled={reading} className="cl-choices iv-three" value={given || undefined} onChange={(e) => set(help, e.target.value)}>{HELP.map(([v, w]) => <Radio key={v} value={v} className="cl-choice">{w}</Radio>)}</Radio.Group>
                {evaluation.visible[next] && <label className="iv-next"><span>What should happen next?</span><Input size={narrow ? 'large' : 'middle'} readOnly={reading} maxLength={500} value={String(answers[next] ?? '')} onChange={(e) => set(next, e.target.value)} /></label>}
              </li>); })}</ul>
          ) : <Phrases memberId={view.response.member_id}>
            {known.length > 0 && <div className="iv-known">
              {who.length > 0 && <ul className="iv-who">{who.map((f) => <li key={f.key} data-field={f.key}><span>{tr(labelOf(f, evaluation), 'en')}</span><b>{displayValue(f, answers[f.key], 'en', t)}</b></li>)}</ul>}
              {told.length > 0 && <dl>{told.map((f) => { const open = f.key in (p.carried?.values ?? {}); return (
                <div key={f.key} data-field={f.key}><dt>{tr(labelOf(f, evaluation), 'en')}</dt><dd>{displayValue(f, answers[f.key], 'en', t)}<small>{p.carried!.sources![f.key]}</small></dd>
                  <span className="iv-known-do">{!open && !f.readOnly ? <Icon name="ok" label="Confirmed" /> : null}{!f.readOnly && !reading && <Button type="text" size="small" onClick={() => setChanging((c) => new Set(c).add(f.key))} aria-label={`Change ${tr(labelOf(f, evaluation), 'en')}`}>Change</Button>}</span></div>); })}</dl>}
              {toConfirm.length > 0 && !reading && <Button icon={<Icon name="check" />} onClick={() => p.confirm(toConfirm.map((f) => f.key))}>{toConfirm.length === 1 ? 'This is right' : 'All of this is right'}</Button>}
            </div>}
            {draw(rest)}
          </Phrases>}
        </section>
        {closesPage && step.page.pause && !reading && <div className="iv-pause"><Icon name="pause" /><p>{tr(step.page.pause, 'en')}</p><Button onClick={p.onStop}>Stop for today</Button></div>}
        <footer className="iv-foot">
          <Button size="large" type="text" disabled={at === 0} onClick={() => go(steps[at - 1]!.key)}>Back</Button>
          <span className="iv-saved">{last && p.signs && !reading ? `${p.signs} signs it. ` : null}{p.saved}</span>
          {!last ? <Button size="large" type="primary" onClick={() => go(steps[at + 1]!.key)}>Continue</Button> : reading ? <Button size="large" onClick={p.onStop}>Close</Button> : <Button size="large" type="primary" loading={p.busy} onClick={p.onFinish}>{p.signs ? 'Finish' : 'Finish and sign'}</Button>}
        </footer>
      </div>
      {!narrow && !last && <aside className="iv-right">{notes}</aside>}
      {narrow && <Drawer open={list} onClose={() => setList(false)} placement="bottom" title="Topics" size="large"><div className="iv-sheet">{topics}{heard.length > 0 && notes}</div></Drawer>}
      {tool && <ToolPanel id={tool} memberName={p.memberName} onClose={(done) => { setTool(null); if (done) void message.success('Result added'); void p.reload(); }} />}
    </div>
  );
}
const wasAsked = (f: FormField) => !['member_cin', 'member_authorization', 'member_first_name', 'member_last_name', 'member_birth_date'].includes(f.key) && !f.staffOnly;
const TOOL_NAMES: Record<string, string> = { phq2: 'PHQ-2', phq9: 'PHQ-9', phq_a: 'PHQ-A', gad7: 'GAD-7', cssrs_screener: 'C-SSRS screener', epds: 'Edinburgh scale (EPDS)', psc17: 'PSC-17', cage_aid: 'CAGE-AID', audit_c: 'AUDIT-C' };

const shortly = (words: string[]) => (words.length > 3 ? `${words.slice(0, 2).join('. ')}, and ${words.length - 2} more` : words.join('. '));

/** What the answers point to, as they are given: it becomes the start of the care plan. */
function Heard({ def, answers, findings }: { def: FormDefinition; answers: Answers; findings: FormEvaluation['findings'] }) {
  const areas = [...new Set((findings ?? []).map((f) => f.area))];
  return (
    <section className="iv-heard"><h2>Needs heard so far</h2>{!areas.length && <p>None yet</p>}<ul>{areas.map((a) => { const help = HELP.find(([v]) => v === answers[`${a}_help`]); return (
      <li key={a}><b>{tr(def.areas?.[a], 'en') || a}</b>{help && <em className={`is-${help[0]}`}>{help[1]}</em>}<span>{shortly(findings!.filter((f) => f.area === a).map((f) => f.words))}</span></li>); })}</ul></section>
  );
}

/** The end of the conversation: said back in the member's words, then the contact tier and the summary, which only staff fill in. */
function Finish({ def, answers, evaluation, ctx, view, reading, onChange, steps, heard, toField, draw, showErrors }: Props & { steps: Step[]; heard: NonNullable<FormEvaluation['findings']>; toField: (field: string) => void; draw: (fields: FormField[]) => ReactNode }) {
  const goals = (Array.isArray(answers.goals_top) ? answers.goals_top as Array<{ goal?: string }> : []).map((g) => g.goal).filter(Boolean); const areas = [...new Set(heard.map((f) => f.area))]; const finish = steps.at(-1)!.fields; const field = (k: string) => finish.find((f) => f.key === k);
  const tiers = view.tier?.set; const s = tiers ? suggestTier({ ...def, contactTiers: [{ ...tiers, plans: [] }] }, evaluation, null, { ctx, today: agencyToday() }) : null; const chosen = answers.acuity_tier as string | undefined; const lead = s?.set.tiers.find((x) => x.key === s.tier); const open = openQuestions(def, evaluation);
  const set = (key: string, v: unknown) => onChange({ ...answers, [key]: v }); const nameOf = (a: string) => tr(def.areas?.[a], 'en') || a; const bad = (k: string) => (showErrors ? evaluation.errors.find((e) => e.field === k)?.message : undefined);
  return (
    <div className="iv-finish">
      <div className="iv-open iv-said"><TopicArt name="goals" /><div><blockquote>Did I get that right?</blockquote>{goals.length > 0 ? <><h3>What matters most</h3><ol>{goals.map((g, i) => <li key={i}>{g}</li>)}</ol></> : !reading && <Button onClick={() => toField('goals_top')}>Add the member’s goals</Button>}</div></div>
      <div className="iv-needs">
      {areas.length > 0 && <div><h3>Where help would make a difference</h3><ul className="iv-say">{areas.map((a) => { const help = HELP.find(([v]) => v === answers[`${a}_help`]); return (
        <li key={a}><b>{nameOf(a)}</b>{help ? <em className={`is-${help[0]}`}>{help[1]}</em> : !reading && <Button size="small" onClick={() => toField(`${a}_help`)}>Ask about help</Button>}<ul>{heard.filter((f) => f.area === a).map((f) => <li key={f.words}>{f.words}</li>)}{!isEmpty(answers[`${a}_next`]) && <li>Next: {String(answers[`${a}_next`])}</li>}</ul></li>); })}</ul></div>}
      </div><div className="iv-decide">
      {s && <div data-field="acuity_tier"><h3 id="iv-tier">Contact tier</h3>
        {!lead && <div className="iv-suggest"><b>Not enough answers yet to suggest one</b><ul>{s.open.map((o) => <li key={o.label}><Button type="link" size="small" className="l-p0" onClick={() => toField(o.fields[0]!)}>{o.label}</Button></li>)}</ul></div>}
        <Radio.Group aria-labelledby="iv-tier" disabled={reading} className="cl-choices iv-tiers" value={chosen} onChange={(e) => set('acuity_tier', e.target.value)}>{s.set.tiers.map((x) => <Radio key={x.key} value={x.key} className={`cl-choice${x === lead && !chosen ? ' is-suggested' : ''}`}><span className="iv-tier"><b>{tr(x.label, 'en')}</b>{x === lead && <Status tone="warn">Suggested</Status>}</span><small>{tr(x.contact, 'en')}</small>{x === lead && <ul>{s.reasons.filter((r) => r.tier === x.key).map((r) => <li key={r.key}>{r.label}</li>)}</ul>}</Radio>)}</Radio.Group>
        {bad('acuity_tier') && <div className="cl-ff-error" role="alert">Choose a contact tier.</div>}
        {chosen && s.tier && chosen !== s.tier && <label className="iv-next" data-field="acuity_why"><span>Why a different tier?</span><Input.TextArea readOnly={reading} autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} value={String(answers.acuity_why ?? '')} onChange={(e) => set('acuity_why', e.target.value)} /></label>}
      </div>}
      {draw(['summary_narrative'].map(field).filter((f): f is FormField => Boolean(f)))}
      {open.length > 0 && <details className="iv-left-open"><summary><span>{open.length} {open.length === 1 ? 'question' : 'questions'} without an answer</span><Icon name="down" /></summary><ul>{open.map((q) => <li key={q.field}><Button type="link" size="small" className="l-p0" onClick={() => toField(q.field)}>{q.label}</Button></li>)}</ul></details>}
    </div></div>
  );
}
