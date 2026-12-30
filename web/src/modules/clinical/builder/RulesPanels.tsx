import { useState } from 'react';
// Scoring, alerts, stop rules, skip rules, checks across answers, and the overview of every rule in plain sentences.
import { Icon } from '../../../ui/Icon';
import { Nothing, Section as Part, Status } from '../../../ui/Page';
import { Button, Checkbox, Dropdown, Input, InputNumber, Select } from 'antd';
import type { ReactNode } from 'react';
import { allFields, conditionFields, itemPoints, type AlertRule, type FormDefinition, type ScoreBand, type ScoreDef, type Severity, type TaskTemplate } from '../forms-eval';
import { logicReport } from '../forms-eval';
import { hasSpanish, logicLines, text, uniqueKey, type LogicLine } from './defs';
import { FormulaInput, type Mutate } from './FieldProperties';
import { ConditionEditor, Row, TextField } from './pieces';

const SEVERITIES: Array<{ value: Severity; label: string }> = [{ value: 'none', label: 'No concern (green)' }, { value: 'low', label: 'Low (blue)' }, { value: 'moderate', label: 'Moderate (yellow)' }, { value: 'high', label: 'High (orange)' }, { value: 'critical', label: 'Urgent (red)' }];
const PRIORITIES = [{ value: 'low', label: 'Low' }, { value: 'normal', label: 'Normal' }, { value: 'high', label: 'High' }, { value: 'urgent', label: 'Urgent' }];
const ASSIGN = [{ value: 'author', label: 'Person completing the form' }, { value: 'care_manager', label: 'Care manager' }, { value: 'supervisor', label: 'Supervisor' }];

function RuleCard({ title, onRemove, disabled, children }: { title: ReactNode; onRemove: () => void; disabled?: boolean; children: ReactNode }) {
  return <div className="clb-rule-box"><header><b>{title}</b>{!disabled && <Button type="text" icon={<Icon name="trash" />} onClick={onRemove}>Remove</Button>}</header>{children}</div>;
}
function Section({ title, onAdd, addLabel, disabled, children, count }: { title: string; onAdd: () => void; addLabel: string; disabled?: boolean; children: ReactNode; count: number }) {
  // Whoever may only read is not shown a heading with a 0 and nothing under it.
  if (disabled && count === 0) return null;
  return <Part title={title} count={count} extra={!disabled && <Button icon={<Icon name="plus" />} onClick={onAdd}>{addLabel}</Button>}>{count === 0 ? null : children}</Part>;
}

function TaskEditor({ task, onChange, spanish, disabled, id }: { task: TaskTemplate | undefined; onChange: (task: TaskTemplate | undefined) => void; spanish: boolean; disabled?: boolean; id: string }) {
  return (
    <div className="clb-props">
      <Checkbox disabled={disabled} checked={Boolean(task)} onChange={(e) => onChange(e.target.checked ? { subject: 'Follow up on this form', priority: 'high', assignTo: 'author' } : undefined)}>Create follow-up task</Checkbox>
      {task && (
        <div className="clb-nested">
          <TextField id={`${id}-subject`} label="Task wording" value={task.subject} spanish={spanish} disabled={disabled} onChange={(v) => onChange({ ...task, subject: v ?? '' })} />
          <div className="clb-grid3">
            <Row label="Priority" htmlFor={`${id}-pr`}><Select id={`${id}-pr`} disabled={disabled} value={task.priority ?? 'normal'} options={PRIORITIES} onChange={(priority) => onChange({ ...task, priority })} /></Row>
            <Row label="Assignee" htmlFor={`${id}-as`}><Select id={`${id}-as`} disabled={disabled} value={task.assignTo ?? 'author'} options={ASSIGN} onChange={(assignTo) => onChange({ ...task, assignTo })} /></Row>
            <Row label="Due in (hours)" htmlFor={`${id}-due`}><InputNumber id={`${id}-due`} disabled={disabled} className="ss-full" min={0} placeholder="No due time" value={task.dueInHours ?? null} onChange={(v) => onChange({ ...task, dueInHours: v ?? undefined })} /></Row>
          </div>
        </div>
      )}
    </div>
  );
}

// ----- Scoring and alerts -----
function BandsEditor({ score, def, set, disabled, spanish }: { score: ScoreDef; def: FormDefinition; set: (change: (s: ScoreDef) => void) => void; disabled?: boolean; spanish: boolean }) {
  const bands = score.bands ?? [];
  const put = (index: number, patch: Partial<ScoreBand>) => set((s) => { s.bands![index] = { ...s.bands![index]!, ...patch }; });
  return (
    <div className="clb-bands">
      {bands.map((band, index) => (
        <div key={index} className={`clb-band cl-sev-${band.severity ?? 'unknown'}`}>
          <div className="clb-band-main">
            <Row label="From" htmlFor={`clb-b-${score.key}-${index}-min`}><InputNumber id={`clb-b-${score.key}-${index}-min`} disabled={disabled} className="clb-points" value={band.min} onChange={(v) => put(index, { min: v ?? 0 })} /></Row>
            <Row label="To" htmlFor={`clb-b-${score.key}-${index}-max`}><InputNumber id={`clb-b-${score.key}-${index}-max`} disabled={disabled} className="clb-points" value={band.max} onChange={(v) => put(index, { max: v ?? 0 })} /></Row>
            <Row label="Meaning" htmlFor={`clb-b-${score.key}-${index}-l`}><Input id={`clb-b-${score.key}-${index}-l`} disabled={disabled} placeholder="Band label" value={text(band.label)} onChange={(e) => put(index, { label: spanish && typeof band.label === 'object' ? { ...band.label, en: e.target.value } : e.target.value })} /></Row>
            <Row label="Color" htmlFor={`clb-b-${score.key}-${index}-s`}><Select id={`clb-b-${score.key}-${index}-s`} disabled={disabled} allowClear placeholder="None" value={band.severity} options={SEVERITIES} onChange={(severity) => put(index, { severity })} /></Row>
            {!disabled && <Button type="text" size="small" className="clb-band-remove" icon={<Icon name="trash" />} aria-label="Remove this range" onClick={() => set((s) => { s.bands!.splice(index, 1); })} />}
          </div>
          {spanish && <Input disabled={disabled} lang="es" aria-label="Meaning in Spanish" placeholder="Spanish text" value={typeof band.label === 'object' ? band.label.es ?? '' : ''} onChange={(e) => put(index, { label: e.target.value ? { en: text(band.label), es: e.target.value } : text(band.label) })} />}
          <TextField id={`clb-b-${score.key}-${index}-g`} label="Guidance" value={band.guidance} spanish={spanish} multiline disabled={disabled} onChange={(v) => put(index, { guidance: v })} />
          <details className="clb-details">
            <summary>More: result code and when this range applies{band.when || band.result ? ' (set)' : ''}</summary>
            <div className="clb-props clb-gap-top">
              <Row label="Result code" help="A short code used in reports." htmlFor={`clb-b-${score.key}-${index}-r`}><Input id={`clb-b-${score.key}-${index}-r`} disabled={disabled} className="clb-mono" value={band.result ?? ''} onChange={(e) => put(index, { result: e.target.value || undefined })} /></Row>
              <Row label="Applies when" help="For cut-offs that differ by age or sex."><ConditionEditor def={def} value={band.when} disabled={disabled} emptyText="Always." onChange={(when) => put(index, { when })} /></Row>
            </div>
          </details>
        </div>
      ))}
      {!disabled && <Button size="small" icon={<Icon name="plus" />} onClick={() => set((s) => { const last = s.bands?.[s.bands.length - 1]; s.bands = [...(s.bands ?? []), { min: last ? last.max + 1 : 0, max: last ? last.max + 5 : 4, label: '' }]; })}>Add a range</Button>}
    </div>
  );
}

function scorableItems(def: FormDefinition) {
  const out: Array<{ value: string; label: string; scored: boolean; group?: string; short?: string }> = [];
  for (const field of allFields(def)) {
    const label = `${field.number ? `${field.number}. ` : ''}${text(field.label) || field.key}`;
    const scored = field.type === 'yes_no' || field.type === 'number' || field.type === 'scale' || field.type === 'calculated' || (field.options ?? []).some((o) => o.score !== undefined || typeof o.value === 'number');
    if (field.type === 'matrix') for (const row of field.rows ?? []) out.push({ value: `${field.key}.${row.key}`, label: `${text(row.label)} · ${label}`, short: text(row.label), group: label, scored });
    else if (['single_choice', 'dropdown', 'multi_choice', 'yes_no', 'number', 'scale', 'calculated'].includes(field.type)) out.push({ value: field.key, label, scored });
  }
  return out;
}
/** Lines of one grid stand under its name once, so that each choice reads by its own word. */
function grouped(list: ReturnType<typeof scorableItems>, words: (i: ReturnType<typeof scorableItems>[number]) => string) {
  const out: Array<{ value?: string; label: string; options?: Array<{ value: string; label: string }> }> = [];
  for (const i of list) {
    if (!i.group) { out.push({ value: i.value, label: words(i) }); continue; }
    let g = out.find((o) => o.options && o.label === i.group);
    if (!g) out.push(g = { label: i.group, options: [] });
    g.options!.push({ value: i.value, label: words(i) });
  }
  return out;
}
/** The highest total the listed items can give, to suggest a maximum. */
function possibleMax(def: FormDefinition, score: ScoreDef): number | null {
  if (score.method !== 'sum') return null;
  let total = 0;
  for (const path of score.items ?? []) {
    const field = allFields(def).find((f) => f.key === path || path.startsWith(`${f.key}.`));
    if (!field) return null;
    const points = field.type === 'yes_no' ? [itemPoints(field, 'yes'), itemPoints(field, 'no')] : (field.options ?? []).map((o) => itemPoints(field, o.value));
    const best = Math.max(...points.filter((p): p is number => p !== null), field.scale?.max ?? -Infinity);
    if (!Number.isFinite(best)) return null;
    total += best * (score.weights?.[path] ?? 1);
  }
  return total;
}

export function ScoringPanel({ def, mutate, disabled }: { def: FormDefinition; mutate: Mutate; disabled?: boolean }) {
  const spanish = hasSpanish(def);
  const scores = def.scoring ?? [];
  const alerts = def.alerts ?? [];
  const items = scorableItems(def);
  const setScore = (key: string) => (change: (s: ScoreDef) => void) => mutate((draft) => { const s = draft.scoring?.find((x) => x.key === key); if (s) change(s); });
  const setAlert = (key: string) => (change: (a: AlertRule) => void) => mutate((draft) => { const a = draft.alerts?.find((x) => x.key === key); if (a) change(a); });
  return (
    <div className="cl-stack">
      <Section title="Scores" addLabel="Add a score" disabled={disabled} count={scores.length}
        onAdd={() => mutate((draft) => { const key = uniqueKey(draft.scoring?.length ? 'score' : 'total', (draft.scoring ?? []).map((s) => s.key)); draft.scoring = [...(draft.scoring ?? []), { key, label: draft.scoring?.length ? 'Score' : 'Total score', method: 'sum', items: scorableItems(draft).filter((i) => i.scored).map((i) => i.value), bands: [] }]; })}>
        {scores.map((score, at) => {
          const set = setScore(score.key);
          const suggested = possibleMax(def, score);
          return (
            <RuleCard key={score.key} disabled={disabled} title={`Score ${at + 1}`} onRemove={() => mutate((draft) => { draft.scoring = draft.scoring!.filter((s) => s.key !== score.key); if (!draft.scoring.length) delete draft.scoring; })}>
              <div className="clb-props">
                <div className="clb-grid2">
                  <TextField id={`clb-sc-${score.key}-label`} label="Score name" value={score.label} spanish={spanish} disabled={disabled} onChange={(v) => set((s) => { s.label = v ?? ''; })} />
                  <Row label="Method" htmlFor={`clb-sc-${score.key}-m`}>
                    <Select id={`clb-sc-${score.key}-m`} disabled={disabled} value={score.method} onChange={(method) => set((s) => { s.method = method; if (method === 'formula') s.formula = s.formula ?? 'sum()'; })} options={[{ value: 'sum', label: 'Sum of points' }, { value: 'count', label: 'Count of answers' }, { value: 'mean', label: 'Average of points' }, { value: 'formula', label: 'A formula' }]} />
                  </Row>
                </div>
                {score.method === 'formula'
                  ? <Row label="Formula" htmlFor={`clb-sc-${score.key}-f`}><FormulaInput id={`clb-sc-${score.key}-f`} def={def} disabled={disabled} value={score.formula} onChange={(formula) => set((s) => { s.formula = formula; })} /></Row>
                  : (
                    <>
                      <Row label="Questions" htmlFor={`clb-sc-${score.key}-items`} help={!items.length ? 'Add choice, yes/no, number or scale questions first.' : undefined}>
                        <Select id={`clb-sc-${score.key}-items`} disabled={disabled} mode="multiple" showSearch={{ optionFilterProp: 'label' }} placeholder="Select questions" value={score.items ?? []} options={grouped(items, (i) => `${i.short ?? i.label}${i.scored || score.method === 'count' ? '' : ' (no points set)'}`)} onChange={(next) => set((s) => { s.items = next; s.reverse = s.reverse?.filter((r) => next.includes(r)); })} />
                      </Row>
                      {score.method === 'count'
                        ? <Row label="Counted answers" help="Type each answer value and press Enter. Leave empty to count “yes”." htmlFor={`clb-sc-${score.key}-cv`}><Select id={`clb-sc-${score.key}-cv`} disabled={disabled} mode="tags" value={(score.countValues ?? []).map(String)} onChange={(v) => set((s) => { s.countValues = v.length ? v : undefined; })} /></Row>
                        : <Row label="Reverse-scored questions" help="The highest choice gives the fewest points." htmlFor={`clb-sc-${score.key}-rev`}><Select id={`clb-sc-${score.key}-rev`} disabled={disabled} mode="multiple" placeholder="None" value={score.reverse ?? []} options={grouped(items.filter((i) => score.items?.includes(i.value)), (i) => i.short ?? i.label)} onChange={(v) => set((s) => { s.reverse = v.length ? v : undefined; })} /></Row>}
                      <details className="clb-details">
                        <summary>Weights{score.weights && Object.keys(score.weights).length ? ' (set)' : ''}</summary>
                        <div className="clb-weights clb-gap-top">
                          {(score.items ?? []).map((path) => (
                            <label key={path} className="clb-weight"><span>{items.find((i) => i.value === path)?.label ?? path}</span><InputNumber disabled={disabled} aria-label="Weight" className="clb-points" placeholder="1" value={score.weights?.[path] ?? null} onChange={(v) => set((s) => { const w = { ...(s.weights ?? {}) }; if (v === null || v === 1) delete w[path]; else w[path] = v; s.weights = Object.keys(w).length ? w : undefined; })} /></label>
                          ))}
                        </div>
                      </details>
                    </>
                  )}
                <Row label="Maximum score" help={suggested !== null ? `From current points: ${suggested}. Leave blank to calculate.` : 'Leave empty to work it out.'} htmlFor={`clb-sc-${score.key}-max`}><InputNumber id={`clb-sc-${score.key}-max`} disabled={disabled} className="clb-points" value={score.max ?? null} onChange={(v) => set((s) => { s.max = v ?? undefined; })} /></Row>
                <Row label="Score ranges"><BandsEditor score={score} def={def} set={set} disabled={disabled} spanish={spanish} /></Row>
              </div>
            </RuleCard>
          );
        })}
      </Section>

      <Section title="Alerts" addLabel="Add an alert" disabled={disabled} count={alerts.length}
        onAdd={() => mutate((draft) => { draft.alerts = [...(draft.alerts ?? []), { key: uniqueKey('alert', (draft.alerts ?? []).map((a) => a.key)), when: { all: [] }, severity: 'high', message: '' }]; })}>
        {alerts.map((alert, at) => {
          const set = setAlert(alert.key);
          return (
            <RuleCard key={alert.key} disabled={disabled} title={<span><Status tone={alert.severity === 'critical' || alert.severity === 'high' ? 'bad' : alert.severity === 'moderate' ? 'warn' : 'info'}>{SEVERITIES.find((s) => s.value === alert.severity)?.label.split(' (')[0]}</Status> Alert {at + 1}</span>} onRemove={() => mutate((draft) => { draft.alerts = draft.alerts!.filter((a) => a.key !== alert.key); if (!draft.alerts.length) delete draft.alerts; })}>
              <div className="clb-props">
                <Row label="Alert when"><ConditionEditor def={def} value={alert.when} disabled={disabled} emptyText="Add a condition. Without one the alert is raised every time." onChange={(when) => set((a) => { a.when = when ?? { all: [] }; })} /></Row>
                <TextField id={`clb-al-${alert.key}-m`} label="Alert message" value={alert.message} spanish={spanish} multiline disabled={disabled} onChange={(v) => set((a) => { a.message = v ?? ''; })} />
                <div className="clb-grid2">
                  <Row label="Severity" htmlFor={`clb-al-${alert.key}-s`}><Select id={`clb-al-${alert.key}-s`} disabled={disabled} value={alert.severity} options={SEVERITIES} onChange={(severity) => set((a) => { a.severity = severity; })} /></Row>
                  <Row label="Chart flag" help="A short code, for example suicide_risk. need_food, need_housing, or another need_ code creates an identified need. Leave empty for none." htmlFor={`clb-al-${alert.key}-f`}><Input id={`clb-al-${alert.key}-f`} disabled={disabled} className="clb-mono" value={alert.flag ?? ''} onChange={(e) => set((a) => { a.flag = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') || undefined; })} /></Row>
                </div>
                <TaskEditor id={`clb-al-${alert.key}-t`} task={alert.task} spanish={spanish} disabled={disabled} onChange={(task) => set((a) => { a.task = task; })} />
                <Checkbox disabled={disabled} checked={Boolean(alert.notifySupervisor)} onChange={(e) => set((a) => { a.notifySupervisor = e.target.checked || undefined; })}>Notify supervisor (no clinical detail in message)</Checkbox>
              </div>
            </RuleCard>
          );
        })}
      </Section>
    </div>
  );
}

// ----- Logic: overview, skips, stops, checks across answers -----
function unreachable(def: FormDefinition): string[] {
  const order = allFields(def).map((f) => f.key);
  const notes: string[] = [];
  for (const field of allFields(def)) {
    const position = order.indexOf(field.key);
    for (const path of conditionFields(field.showIf)) {
      const other = order.indexOf(path.split('.')[0]!);
      if (other > position) notes.push(`“${text(field.label) || field.key}” is shown by an answer that comes after it (“${text(allFields(def)[other]!.label)}”). The person will not see it until they answer the later question.`);
      if (path === field.key) notes.push(`“${text(field.label) || field.key}” is shown by its own answer, which nobody can give before it appears.`);
    }
  }
  return [...new Set(notes)];
}

export function LogicPanel({ def, mutate, disabled, onSelect }: { def: FormDefinition; mutate: Mutate; disabled?: boolean; onSelect: (select: NonNullable<LogicLine['select']>) => void }) {
  const spanish = hasSpanish(def);
  const lines = logicLines(def);
  const [find, setFind] = useState('');
  // Two questions may carry the same words, so each rule names the part of the form it is in.
  const partOf = (line: LogicLine) => { const key = line.select?.kind === 'field' ? line.select.key : null; if (!key) return null; for (const p of def.pages) for (const s of p.sections) if (s.fields.some((f) => f.key === key)) return text(s.title) || text(p.title); return null; };
  const grouped = new Map<string, LogicLine[]>();
  for (const line of lines.filter((l) => l.sentence.toLowerCase().includes(find.trim().toLowerCase()))) { const part = partOf(line) ?? 'Whole form'; grouped.set(part, [...(grouped.get(part) ?? []), line]); }
  const warnings = [...unreachable(def), ...logicReport(def).loops.filter((loop) => new Set(loop).size > 1).map((loop) => `These depend on each other in a circle: ${loop.map((key) => `“${text(allFields(def).find((f) => f.key === key)?.label) || key}”`).join(' → ')}`)];
  const skips = def.skips ?? []; const stops = def.stops ?? []; const checks = def.validations ?? [];
  const pageOptions = def.pages.map((p, i) => ({ value: p.key, label: text(p.title) || `Page ${i + 1}` }));
  const addSkip = () => mutate((draft) => { draft.skips = [...(draft.skips ?? []), { key: uniqueKey('skip', (draft.skips ?? []).map((s) => s.key)), when: { all: [] }, action: draft.pages.length > 1 ? 'goto_page' : 'end', target: draft.pages[draft.pages.length - 1]?.key }]; });
  const addStop = () => mutate((draft) => { draft.stops = [...(draft.stops ?? []), { key: uniqueKey('stop', (draft.stops ?? []).map((s) => s.key)), when: { all: [] }, outcome: 'stopped', message: '', severity: 'high' }]; });
  const addCheck = () => mutate((draft) => { draft.validations = [...(draft.validations ?? []), { key: uniqueKey('check', (draft.validations ?? []).map((s) => s.key)), when: { all: [] }, message: '', level: 'error' }]; });
  if (!lines.length && !warnings.length && !skips.length && !stops.length && !checks.length) return (
    <Nothing title="No rules yet" action={!disabled && <Dropdown trigger={['click']} menu={{ items: [{ key: 'skip', label: 'Skip rule', onClick: addSkip }, { key: 'stop', label: 'Stop rule', onClick: addStop }, { key: 'check', label: 'Check', onClick: addCheck }] }}><Button icon={<Icon name="plus" />}>Add a rule</Button></Dropdown>}>A rule shows, skips, or checks a question based on answers.</Nothing>
  );
  return (
    <div className="cl-stack">
      {(lines.length > 0 || warnings.length > 0) && <Part title="Rules">
        {warnings.map((w) => <div key={w} className="clb-map-bad"><Icon name="warning" />{w}</div>)}
        <Input className="ss-full" allowClear prefix={<Icon name="search" />} placeholder="Find a rule" aria-label="Find a rule" value={find} onChange={(e) => setFind(e.target.value)} />
        {[...grouped].map(([part, list]) => (
          <div key={part} className="clb-rules">
            <h4>{part}</h4>
            <ul>{list.map((line) => <li key={`${line.kind}-${line.sentence}`}>
              <button type="button" disabled={!line.select} onClick={() => { if (line.select) onSelect(line.select); }}>
                <span>{line.sentence.split(/(“[^”]+”)/).map((words, i) => (i % 2 ? <b key={i}>{words.slice(1, -1)}</b> : words))}</span><small className="l-quiet">{line.kind}</small>
              </button>
            </li>)}</ul>
          </div>
        ))}
        {!grouped.size && <p className="l-quiet">No rules match</p>}
      </Part>}

      <Section title="Skip rules" addLabel="Add a skip rule" disabled={disabled} count={skips.length}
        onAdd={addSkip}>
        {skips.map((rule) => {
          const set = (change: (r: typeof rule) => void) => mutate((draft) => { const r = draft.skips?.find((x) => x.key === rule.key); if (r) change(r); });
          return (
            <RuleCard key={rule.key} disabled={disabled} title={rule.action === 'end' ? 'End the form' : 'Jump to a page'} onRemove={() => mutate((draft) => { draft.skips = draft.skips!.filter((s) => s.key !== rule.key); if (!draft.skips.length) delete draft.skips; })}>
              <div className="clb-props">
                <Row label="When"><ConditionEditor def={def} value={rule.when} disabled={disabled} emptyText="Add a condition." onChange={(when) => set((r) => { r.when = when ?? { all: [] }; })} /></Row>
                <div className="clb-grid3">
                  <Row label="Then" htmlFor={`clb-sk-${rule.key}-a`}><Select id={`clb-sk-${rule.key}-a`} disabled={disabled} value={rule.action} options={[{ value: 'goto_page', label: 'Skip to page' }, { value: 'end', label: 'End the form' }]} onChange={(action) => set((r) => { r.action = action; if (action === 'end') delete r.target; else r.target = r.target ?? def.pages[def.pages.length - 1]?.key; })} /></Row>
                  {rule.action === 'goto_page' && <Row label="Target page" htmlFor={`clb-sk-${rule.key}-t`}><Select id={`clb-sk-${rule.key}-t`} disabled={disabled} value={rule.target} options={pageOptions} onChange={(target) => set((r) => { r.target = target; })} /></Row>}
                  <Row label="After page" help="Leave empty to apply after any page." htmlFor={`clb-sk-${rule.key}-f`}><Select id={`clb-sk-${rule.key}-f`} disabled={disabled} allowClear placeholder="Any page" value={rule.fromPage} options={pageOptions} onChange={(fromPage) => set((r) => { r.fromPage = fromPage; })} /></Row>
                </div>
              </div>
            </RuleCard>
          );
        })}
      </Section>

      <Section title="Stop rules" addLabel="Add a stop rule" disabled={disabled} count={stops.length}
        onAdd={addStop}>
        {stops.map((rule) => {
          const set = (change: (r: typeof rule) => void) => mutate((draft) => { const r = draft.stops?.find((x) => x.key === rule.key); if (r) change(r); });
          return (
            <RuleCard key={rule.key} disabled={disabled} title={text(rule.message) || 'New stop rule'} onRemove={() => mutate((draft) => { draft.stops = draft.stops!.filter((s) => s.key !== rule.key); if (!draft.stops.length) delete draft.stops; })}>
              <div className="clb-props">
                <Row label="Stop when"><ConditionEditor def={def} value={rule.when} disabled={disabled} emptyText="Add a condition." onChange={(when) => set((r) => { r.when = when ?? { all: [] }; })} /></Row>
                <TextField id={`clb-st-${rule.key}-m`} label="Display text" value={rule.message} spanish={spanish} multiline disabled={disabled} onChange={(v) => set((r) => { r.message = v ?? ''; })} />
                <div className="clb-grid2">
                  <Row label="Result code" help="A short code used in reports." htmlFor={`clb-st-${rule.key}-o`}><Input id={`clb-st-${rule.key}-o`} disabled={disabled} className="clb-mono" value={rule.outcome} onChange={(e) => set((r) => { r.outcome = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'); })} /></Row>
                  <Row label="Severity" htmlFor={`clb-st-${rule.key}-s`}><Select id={`clb-st-${rule.key}-s`} disabled={disabled} value={rule.severity ?? 'high'} options={SEVERITIES} onChange={(severity) => set((r) => { r.severity = severity; })} /></Row>
                </div>
                <TaskEditor id={`clb-st-${rule.key}-t`} task={rule.task} spanish={spanish} disabled={disabled} onChange={(task) => set((r) => { r.task = task; })} />
              </div>
            </RuleCard>
          );
        })}
      </Section>

      <Section title="Cross-field validation" addLabel="Add a check" disabled={disabled} count={checks.length}
        onAdd={addCheck}>
        {checks.map((rule) => {
          const set = (change: (r: typeof rule) => void) => mutate((draft) => { const r = draft.validations?.find((x) => x.key === rule.key); if (r) change(r); });
          return (
            <RuleCard key={rule.key} disabled={disabled} title={text(rule.message) || 'New check'} onRemove={() => mutate((draft) => { draft.validations = draft.validations!.filter((s) => s.key !== rule.key); if (!draft.validations.length) delete draft.validations; })}>
              <div className="clb-props">
                <Row label="Invalid when"><ConditionEditor def={def} value={rule.when} disabled={disabled} emptyText="Add a condition." onChange={(when) => set((r) => { r.when = when ?? { all: [] }; })} /></Row>
                <TextField id={`clb-ck-${rule.key}-m`} label="Message" value={rule.message} spanish={spanish} disabled={disabled} onChange={(v) => set((r) => { r.message = v ?? ''; })} />
                <div className="clb-grid2">
                  <Row label="Effect" htmlFor={`clb-ck-${rule.key}-l`}><Select id={`clb-ck-${rule.key}-l`} disabled={disabled} value={rule.level} options={[{ value: 'error', label: 'Blocks completion' }, { value: 'warning', label: 'Warning only' }]} onChange={(level) => set((r) => { r.level = level; })} /></Row>
                  <Row label="Show message at" htmlFor={`clb-ck-${rule.key}-f`}><Select id={`clb-ck-${rule.key}-f`} disabled={disabled} mode="multiple" placeholder="Top of the form" value={rule.fields ?? []} options={allFields(def).map((f) => ({ value: f.key, label: text(f.label) || f.key }))} onChange={(fields) => set((r) => { r.fields = fields.length ? fields : undefined; })} /></Row>
                </div>
              </div>
            </RuleCard>
          );
        })}
      </Section>
    </div>
  );
}
