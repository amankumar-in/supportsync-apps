// Our comprehensive assessment once it is signed, read at a glance: what was found (needs with whether the care plan has them, strengths, warnings), then every answer by topic, with what has
// no answer counted at the head of its topic. Nothing is summed up in words nobody wrote. Precedents: Epic's social drivers findings and Headway's read view of an intake; drawings design/member-pages.
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Button } from 'antd';
import { Panel } from '../../../ui/Page';
import { Icon } from '../../../ui/Icon';
import { useSize } from '../../../ui/size';
import { displayValue, isEmpty, isHidden, isInput, isSignature, otherKey, tr, type FormDefinition, type FormEvaluation, type FormField, type Lang, type Unanswered, unansweredWords } from '../forms-eval';
import { count } from '../../../lib/format';
import { useNeeds } from './MemberForms';
import '../../../styles/assessments-member.css';

interface Line { key: string; label: string; value: string; look?: boolean; /** The question whether there is a need, answered no. */ none?: boolean }
interface Topic { key: string; title: string; lines: Line[]; open: Array<{ key: string; label: string; why: string }> }
/** One name for one topic: what the list of needs calls it, its answers are headed with too. */
const CALLED: Record<string, string> = { income_need: 'Money', transportation_need: 'Rides' };
/** The line under a topic on a phone: words somebody wrote, never a bare Yes. */
const preview = (list: Line[]) => { const l = list.find((x) => /_summary$|^member_priorities$/.test(x.key)) ?? list.find((x) => !/_need$|^strengths$/.test(x.key) /* strengths stand at the top */ && !/^(Yes|No)$/.test(x.value)) ?? list[0]; return !l ? 'Not answered' : l.look ? 'Needs help' : /^(Yes|No)$/.test(l.value) ? `${l.label} ${l.value}` : l.value; };
const lines = (value: unknown): string[] => (typeof value === 'string' && !isHidden(value) ? value.split(/\n+/).map((x) => x.trim()).filter(Boolean) : isHidden(value) ? ['Restricted'] : []);

export function SignedAssessment({ memberId, responseId, def, evaluation, lang, unanswered, plan }: { memberId: string; responseId: string; def: FormDefinition; evaluation: FormEvaluation; lang: Lang; unanswered: Unanswered[]; /** The care plan that there is, with the way to it and whether this person may add a goal. */ plan?: { to: string; mayAdd: boolean } | null }) {
  const phone = useSize() === 'phone'; const [find, setFind] = useState(''); const v = evaluation.values; const needs = useNeeds(memberId)(responseId, v); const why = new Map(unanswered.map((u) => [u.field, u]));
  const summary = lines(v.assessor_summary); const wants = lines(v.member_goals ?? v.member_priorities); const strengths = lines(v.strengths); const warnings = evaluation.alerts.filter((a) => !String(a.flag ?? '').startsWith('need_'));
  const lead = summary.length > 0 ? 'assessor_summary' : wants.length > 0 ? (v.member_goals == null ? 'member_priorities' : 'member_goals') : ''; // said once, at the top
  const said = (f: FormField) => (isHidden(v[f.key]) ? 'Restricted' : [displayValue(f, v[f.key], lang, def.words?.[lang]), f.options?.some((o) => o.other) ? String(v[otherKey(f.key)] ?? '') : ''].filter(Boolean).join(': '));
  const topics: Topic[] = def.pages.flatMap((page) => page.sections.map((section): Topic => {
    const shown = section.fields.filter((f) => isInput(f) && !isSignature(f) && !f.wordingPending && !['member_name', 'date_of_birth'].includes(f.key) /* said in the head of the page */ && evaluation.visible[f.key] !== false);
    return {
      key: `${page.key}.${section.key}`, title: CALLED[shown.find((f) => CALLED[f.key] && String(v[f.key]).toLowerCase() === 'yes')?.key ?? ''] ?? (tr(section.title ?? page.title, lang) || tr(page.title, lang)),
      lines: shown.filter((f) => f.key !== lead && !isEmpty(v[f.key])).map((f) => ({ key: f.key, label: tr(evaluation.wording?.[f.key]?.label ?? f.label, lang), value: said(f), look: /_need$/.test(f.key) && String(v[f.key]).toLowerCase() === 'yes', none: /_need$/.test(f.key) && !isHidden(v[f.key]) && String(v[f.key]).toLowerCase() === 'no' })),
      open: shown.filter((f) => isEmpty(v[f.key])).map((f) => ({ key: f.key, label: tr(evaluation.wording?.[f.key]?.label ?? f.label, lang), why: unansweredWords(why.get(f.key)) })),
    };
  })).filter((t) => t.lines.length || t.open.length);
  const words = find.trim().toLowerCase(); const found = words ? topics.map((t) => ({ ...t, lines: t.lines.filter((l) => `${t.title} ${l.label} ${l.value}`.toLowerCase().includes(words)), open: t.open.filter((l) => `${t.title} ${l.label}`.toLowerCase().includes(words)) })).filter((t) => t.lines.length || t.open.length) : topics;

  // A topic that says no more than "no need" stands with the others of its kind in one line; what was not answered in them stays to open.
  const quiet = found.filter((t) => t.lines.length === 1 && t.lines[0]!.none); const told = found.filter((t) => !quiet.includes(t)); const left = quiet.filter((t) => t.open.length); const unsaid = left.reduce((n, t) => n + t.open.length, 0);
  const rest = unsaid > 0 && <details className="as-open"><summary>{unsaid} not answered<Icon name="down" size={12} /></summary>{left.map((t) => <section key={t.key}><h4>{t.title}</h4><dl>{t.open.map((l) => <div key={l.key}><dt>{l.label}</dt><dd>{l.why}</dd></div>)}</dl></section>)}</details>;
  const none = quiet.length > 0 && <div className="as-noneed">{phone
      ? <details className="as-topic"><summary><span><b>{count(quiet.length, 'area')} without a need</b></span><Icon name="down" size={16} /></summary><p className="l-quiet">{quiet.map((t) => t.title).join(', ')}</p>{rest}</details>
      : <><p>No need found in: {quiet.map((t) => t.title).join(', ')}</p>{rest}</>}
  </div>;

  const block = (title: string, children: ReactNode, extra?: ReactNode, of?: string) => <section className={of}><h3>{title}{extra}</h3><ul>{children}</ul></section>;
  const need = needs.length > 0 && block('Needs', [needs.map((n) => <li key={n.domain} className="as-need"><span>{n.area.charAt(0).toUpperCase() + n.area.slice(1)}</span>{n.planned !== null && <small className={n.planned ? undefined : 'is-out'}>{n.planned ? 'In the care plan' : 'Not in the care plan'}</small>}{n.planned === false && plan?.mayAdd && <span className="mb-acts as-add"><Link to={plan.to} aria-label={`Add ${n.area} to the care plan`}><Button size="small">Add</Button></Link></span>}</li>)], plan && <span className="mb-acts as-add"><Link to={plan.to}><Button size="small">Open the care plan</Button></Link></span>, 'as-needs');
  const strong = strengths.length > 0 && block('Strengths', strengths.map((x, i) => <li key={i}>{x}</li>));
  const warn = warnings.length > 0 && block('Warnings', warnings.map((a, i) => <li key={i}>{a.message}</li>));
  const open = (t: Topic) => t.open.length > 0 && <details className="as-open"><summary>{t.open.length} not answered<Icon name="down" size={12} /></summary><dl>{t.open.map((l) => <div key={l.key}><dt>{l.label}</dt><dd>{l.why}</dd></div>)}</dl></details>;
  const answers = (t: Topic) => <dl>{t.lines.map((l) => <div key={l.key}><dt>{l.label}</dt><dd className={l.look ? 'is-out' : undefined}>{l.value}</dd></div>)}</dl>;

  return (
    <>
      {(summary.length > 0 || wants.length > 0 || need || strong || warn) && <Panel className="as-found">
        {(summary.length > 0 ? summary : wants).map((x, i) => <p key={i} className="as-lead">{x}</p>)}
        <div className="as-three">{need}{phone ? <>{warn}{strong}</> : <>{strong}{warn}</>}</div>
      </Panel>}
      <Panel title="Answers" className="as-answers" extra={!phone && <label className="as-search"><Icon name="search" size={16} /><input type="search" placeholder="Search answers" aria-label="Search answers" value={find} onChange={(e) => setFind(e.target.value)} /></label>}>
        {!found.length && <p className="l-quiet">No answer has these words.</p>}
        {phone ? told.map((t) => <details key={t.key} className="as-topic"><summary><span><b>{t.title}</b><small>{preview(t.lines)}</small></span><Icon name="down" size={16} /></summary>{answers(t)}{open(t)}</details>)
          : <div className="as-topics">{told.map((t) => <section key={t.key} className="as-topic"><header><h3>{t.title}</h3>{open(t)}</header>{answers(t)}</section>)}</div>}
        {none}
      </Panel>
    </>
  );
}
