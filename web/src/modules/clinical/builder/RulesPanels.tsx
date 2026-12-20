// Scoring, alerts, stop rules, skip rules, checks across answers, and the overview of every rule in plain sentences.
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Checkbox, Empty, Input, InputNumber, Select, Table, Tag, Typography } from 'antd';
import type { ReactNode } from 'react';
import { allFields, conditionFields, itemPoints, type AlertRule, type FormDefinition, type ScoreBand, type ScoreDef, type Severity, type TaskTemplate } from '../forms-eval';
import { hasSpanish, logicLines, text, uniqueKey, type LogicLine } from './defs';
import { FormulaInput, type Mutate } from './FieldProperties';
import { ConditionEditor, Row, TextField } from './pieces';

const SEVERITIES: Array<{ value: Severity; label: string }> = [{ value: 'none', label: 'No concern (green)' }, { value: 'low', label: 'Low (blue)' }, { value: 'moderate', label: 'Moderate (yellow)' }, { value: 'high', label: 'High (orange)' }, { value: 'critical', label: 'Urgent (red)' }];
const PRIORITIES = [{ value: 'low', label: 'Low' }, { value: 'normal', label: 'Normal' }, { value: 'high', label: 'High' }, { value: 'urgent', label: 'Urgent' }];
const ASSIGN = [{ value: 'author', label: 'The person who filled in the form' }, { value: 'care_manager', label: 'The member’s care manager' }, { value: 'supervisor', label: 'The supervisor' }];

function RuleCard({ title, onRemove, disabled, children }: { title: ReactNode; onRemove: () => void; disabled?: boolean; children: ReactNode }) {
  return <Card size="small" className="cl-card clb-rule-card" title={title} extra={!disabled && <Button type="text" danger size="small" icon={<DeleteOutlined />} onClick={onRemove}>Remove</Button>}>{children}</Card>;
}
function Section({ title, intro, onAdd, addLabel, disabled, children, count }: { title: string; intro: string; onAdd: () => void; addLabel: string; disabled?: boolean; children: ReactNode; count: number }) {
  return (
    <section className="clb-rules-section">
      <div className="cl-row-between"><div><Typography.Title level={5} className="clb-h">{title}</Typography.Title><Typography.Text type="secondary">{intro}</Typography.Text></div>{!disabled && <Button icon={<PlusOutlined />} onClick={onAdd}>{addLabel}</Button>}</div>
      {count === 0 ? <div className="clb-none">None yet.</div> : <div className="cl-stack-sm clb-gap-top">{children}</div>}
    </section>
  );
}

function TaskEditor({ task, onChange, spanish, disabled, id }: { task: TaskTemplate | undefined; onChange: (task: TaskTemplate | undefined) => void; spanish: boolean; disabled?: boolean; id: string }) {
  return (
    <div className="clb-props">
      <Checkbox disabled={disabled} checked={Boolean(task)} onChange={(e) => onChange(e.target.checked ? { subject: 'Follow up on this form', priority: 'high', assignTo: 'author' } : undefined)}>Create a follow-up task</Checkbox>
      {task && (
        <div className="clb-nested">
          <TextField id={`${id}-subject`} label="Task wording" value={task.subject} spanish={spanish} disabled={disabled} onChange={(v) => onChange({ ...task, subject: v ?? '' })} />
          <div className="clb-grid3">
            <Row label="Priority" htmlFor={`${id}-pr`}><Select id={`${id}-pr`} disabled={disabled} value={task.priority ?? 'normal'} options={PRIORITIES} onChange={(priority) => onChange({ ...task, priority })} /></Row>
            <Row label="Who gets it" htmlFor={`${id}-as`}><Select id={`${id}-as`} disabled={disabled} value={task.assignTo ?? 'author'} options={ASSIGN} onChange={(assignTo) => onChange({ ...task, assignTo })} /></Row>
            <Row label="Due in (hours)" htmlFor={`${id}-due`}><InputNumber id={`${id}-due`} disabled={disabled} className="clb-points" min={0} placeholder="No due time" value={task.dueInHours ?? null} onChange={(v) => onChange({ ...task, dueInHours: v ?? undefined })} /></Row>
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
            <Row label="What it means" htmlFor={`clb-b-${score.key}-${index}-l`}><Input id={`clb-b-${score.key}-${index}-l`} disabled={disabled} placeholder="For example: Moderate depression" value={text(band.label)} onChange={(e) => put(index, { label: spanish && typeof band.label === 'object' ? { ...band.label, en: e.target.value } : e.target.value })} /></Row>
            <Row label="Colour" htmlFor={`clb-b-${score.key}-${index}-s`}><Select id={`clb-b-${score.key}-${index}-s`} disabled={disabled} allowClear placeholder="None" value={band.severity} options={SEVERITIES} onChange={(severity) => put(index, { severity })} /></Row>
            {!disabled && <Button type="text" danger size="small" className="clb-band-remove" icon={<DeleteOutlined />} aria-label="Remove this range" onClick={() => set((s) => { s.bands!.splice(index, 1); })} />}
          </div>
          {spanish && <Input disabled={disabled} lang="es" aria-label="Meaning in Spanish" placeholder="Spanish wording" value={typeof band.label === 'object' ? band.label.es ?? '' : ''} onChange={(e) => put(index, { label: e.target.value ? { en: text(band.label), es: e.target.value } : text(band.label) })} />}
          <TextField id={`clb-b-${score.key}-${index}-g`} label="What staff should do" value={band.guidance} spanish={spanish} multiline disabled={disabled} onChange={(v) => put(index, { guidance: v })} />
          <details className="clb-details">
            <summary>More: result code and when this range applies{band.when || band.result ? ' (set)' : ''}</summary>
            <div className="clb-props clb-gap-top">
              <Row label="Result code" help="A short code other parts of the product can read, for example refer_mcp." htmlFor={`clb-b-${score.key}-${index}-r`}><Input id={`clb-b-${score.key}-${index}-r`} disabled={disabled} className="clb-mono" value={band.result ?? ''} onChange={(e) => put(index, { result: e.target.value || undefined })} /></Row>
              <Row label="This range applies only when" help="For cut-offs that differ by age or sex."><ConditionEditor def={def} value={band.when} disabled={disabled} emptyText="Always." onChange={(when) => put(index, { when })} /></Row>
            </div>
          </details>
        </div>
      ))}
      {!disabled && <Button size="small" icon={<PlusOutlined />} onClick={() => set((s) => { const last = s.bands?.[s.bands.length - 1]; s.bands = [...(s.bands ?? []), { min: last ? last.max + 1 : 0, max: last ? last.max + 5 : 4, label: '' }]; })}>Add a range</Button>}
    </div>
  );
}

function scorableItems(def: FormDefinition) {
  const out: Array<{ value: string; label: string; scored: boolean }> = [];
  for (const field of allFields(def)) {
    const label = `${field.number ? `${field.number}. ` : ''}${text(field.label) || field.key}`;
    const scored = field.type === 'yes_no' || field.type === 'number' || field.type === 'scale' || field.type === 'calculated' || (field.options ?? []).some((o) => o.score !== undefined || typeof o.value === 'number');
    if (field.type === 'matrix') for (const row of field.rows ?? []) out.push({ value: `${field.key}.${row.key}`, label: `${label}: ${text(row.label)}`, scored });
    else if (['single_choice', 'dropdown', 'multi_choice', 'yes_no', 'number', 'scale', 'calculated'].includes(field.type)) out.push({ value: field.key, label, scored });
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
      <Section title="Scores" intro="A score adds up points from the answers. Give points to the choices of each question first." addLabel="Add a score" disabled={disabled} count={scores.length}
        onAdd={() => mutate((draft) => { const key = uniqueKey(draft.scoring?.length ? 'score' : 'total', (draft.scoring ?? []).map((s) => s.key)); draft.scoring = [...(draft.scoring ?? []), { key, label: draft.scoring?.length ? 'Score' : 'Total score', method: 'sum', items: scorableItems(draft).filter((i) => i.scored).map((i) => i.value), bands: [] }]; })}>
        {scores.map((score) => {
          const set = setScore(score.key);
          const suggested = possibleMax(def, score);
          return (
            <RuleCard key={score.key} disabled={disabled} title={<span>{text(score.label) || 'Score'} <Typography.Text type="secondary" className="cl-small">short name: {score.key}</Typography.Text></span>} onRemove={() => mutate((draft) => { draft.scoring = draft.scoring!.filter((s) => s.key !== score.key); if (!draft.scoring.length) delete draft.scoring; })}>
              <div className="clb-props">
                <div className="clb-grid2">
                  <TextField id={`clb-sc-${score.key}-label`} label="Name of the score" value={score.label} spanish={spanish} disabled={disabled} onChange={(v) => set((s) => { s.label = v ?? ''; })} />
                  <Row label="How it is worked out" htmlFor={`clb-sc-${score.key}-m`}>
                    <Select id={`clb-sc-${score.key}-m`} disabled={disabled} value={score.method} onChange={(method) => set((s) => { s.method = method; if (method === 'formula') s.formula = s.formula ?? 'sum()'; })} options={[{ value: 'sum', label: 'Add up the points' }, { value: 'count', label: 'Count certain answers' }, { value: 'mean', label: 'Average of the points' }, { value: 'formula', label: 'A formula' }]} />
                  </Row>
                </div>
                {score.method === 'formula'
                  ? <Row label="Formula" htmlFor={`clb-sc-${score.key}-f`}><FormulaInput id={`clb-sc-${score.key}-f`} def={def} disabled={disabled} value={score.formula} onChange={(formula) => set((s) => { s.formula = formula; })} /></Row>
                  : (
                    <>
                      <Row label="Questions that count" htmlFor={`clb-sc-${score.key}-items`} help={!items.length ? 'Add choice, yes/no, number or scale questions first.' : undefined}>
                        <Select id={`clb-sc-${score.key}-items`} disabled={disabled} mode="multiple" showSearch={{ optionFilterProp: 'label' }} placeholder="Choose questions" value={score.items ?? []} options={items.map((i) => ({ value: i.value, label: i.scored || score.method === 'count' ? i.label : `${i.label} (no points set)` }))} onChange={(next) => set((s) => { s.items = next; s.reverse = s.reverse?.filter((r) => next.includes(r)); })} />
                      </Row>
                      {score.method === 'count'
                        ? <Row label="Answers that count as one point" help="Type each answer value and press Enter. Leave empty to count “yes”." htmlFor={`clb-sc-${score.key}-cv`}><Select id={`clb-sc-${score.key}-cv`} disabled={disabled} mode="tags" value={(score.countValues ?? []).map(String)} onChange={(v) => set((s) => { s.countValues = v.length ? v : undefined; })} /></Row>
                        : <Row label="Questions scored in reverse" help="The highest choice gives the fewest points." htmlFor={`clb-sc-${score.key}-rev`}><Select id={`clb-sc-${score.key}-rev`} disabled={disabled} mode="multiple" placeholder="None" value={score.reverse ?? []} options={items.filter((i) => score.items?.includes(i.value)).map((i) => ({ value: i.value, label: i.label }))} onChange={(v) => set((s) => { s.reverse = v.length ? v : undefined; })} /></Row>}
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
                <Row label="Highest possible score" help={suggested !== null ? `From the points set now: ${suggested}. Leave empty to work it out.` : 'Leave empty to work it out.'} htmlFor={`clb-sc-${score.key}-max`}><InputNumber id={`clb-sc-${score.key}-max`} disabled={disabled} className="clb-points" value={score.max ?? null} onChange={(v) => set((s) => { s.max = v ?? undefined; })} /></Row>
                <Row label="Ranges and what they mean"><BandsEditor score={score} def={def} set={set} disabled={disabled} spanish={spanish} /></Row>
              </div>
            </RuleCard>
          );
        })}
      </Section>

      <Section title="Alerts and follow-up" intro="When the answers match a rule, staff see the alert on the result and on the member’s chart, and a task can be created." addLabel="Add an alert" disabled={disabled} count={alerts.length}
        onAdd={() => mutate((draft) => { draft.alerts = [...(draft.alerts ?? []), { key: uniqueKey('alert', (draft.alerts ?? []).map((a) => a.key)), when: { all: [] }, severity: 'high', message: '' }]; })}>
        {alerts.map((alert) => {
          const set = setAlert(alert.key);
          return (
            <RuleCard key={alert.key} disabled={disabled} title={<span><Tag color={alert.severity === 'critical' ? 'red' : alert.severity === 'high' ? 'orange' : alert.severity === 'moderate' ? 'gold' : 'blue'} variant="outlined">{SEVERITIES.find((s) => s.value === alert.severity)?.label.split(' (')[0]}</Tag>{text(alert.message) || 'New alert'}</span>} onRemove={() => mutate((draft) => { draft.alerts = draft.alerts!.filter((a) => a.key !== alert.key); if (!draft.alerts.length) delete draft.alerts; })}>
              <div className="clb-props">
                <Row label="Raise the alert when"><ConditionEditor def={def} value={alert.when} disabled={disabled} emptyText="Add a condition. Without one the alert is raised every time." onChange={(when) => set((a) => { a.when = when ?? { all: [] }; })} /></Row>
                <TextField id={`clb-al-${alert.key}-m`} label="What staff see" value={alert.message} spanish={spanish} multiline disabled={disabled} onChange={(v) => set((a) => { a.message = v ?? ''; })} />
                <div className="clb-grid2">
                  <Row label="How serious" htmlFor={`clb-al-${alert.key}-s`}><Select id={`clb-al-${alert.key}-s`} disabled={disabled} value={alert.severity} options={SEVERITIES} onChange={(severity) => set((a) => { a.severity = severity; })} /></Row>
                  <Row label="Flag on the chart" help="A short code, for example suicide_risk. Leave empty for none." htmlFor={`clb-al-${alert.key}-f`}><Input id={`clb-al-${alert.key}-f`} disabled={disabled} className="clb-mono" value={alert.flag ?? ''} onChange={(e) => set((a) => { a.flag = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') || undefined; })} /></Row>
                </div>
                <TaskEditor id={`clb-al-${alert.key}-t`} task={alert.task} spanish={spanish} disabled={disabled} onChange={(task) => set((a) => { a.task = task; })} />
                <Checkbox disabled={disabled} checked={Boolean(alert.notifySupervisor)} onChange={(e) => set((a) => { a.notifySupervisor = e.target.checked || undefined; })}>Also tell the supervisor (the message has no clinical detail)</Checkbox>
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
      if (path === field.key) notes.push(`“${text(field.label) || field.key}” depends on its own answer, so it can never appear.`);
    }
  }
  return notes;
}

export function LogicPanel({ def, mutate, disabled, onSelect }: { def: FormDefinition; mutate: Mutate; disabled?: boolean; onSelect: (select: NonNullable<LogicLine['select']>) => void }) {
  const spanish = hasSpanish(def);
  const lines = logicLines(def);
  const warnings = unreachable(def);
  const skips = def.skips ?? []; const stops = def.stops ?? []; const checks = def.validations ?? [];
  const pageOptions = def.pages.map((p, i) => ({ value: p.key, label: text(p.title) || `Page ${i + 1}` }));
  return (
    <div className="cl-stack">
      <section className="clb-rules-section">
        <Typography.Title level={5} className="clb-h">Every rule in this form</Typography.Title>
        <Typography.Text type="secondary">Read this top to bottom to check the form behaves as you mean it to.</Typography.Text>
        {warnings.map((w) => <Alert key={w} type="warning" showIcon className="clb-gap-top" title={w} />)}
        {lines.length === 0
          ? <Empty className="clb-gap-top" image={Empty.PRESENTED_IMAGE_SIMPLE} description="This form has no rules yet. Every question is always shown." />
          : (
            <div className="cl-table clb-gap-top">
              <Table<LogicLine>
                size="small" pagination={false} rowKey={(line) => `${line.kind}-${line.sentence}`} dataSource={lines} scroll={{ x: 560 }}
                columns={[
                  { title: 'Kind', dataIndex: 'kind', width: 150, render: (kind: string) => <Tag variant="outlined">{kind}</Tag> },
                  { title: 'What happens', dataIndex: 'sentence', render: (sentence: string, line) => (line.select ? <Button type="link" className="clb-link" onClick={() => onSelect(line.select!)}>{sentence}</Button> : sentence) },
                  { title: 'Depends on', dataIndex: 'uses', width: 260, render: (uses: string[]) => (uses.length ? uses.map((u) => <Tag key={u} className="clb-dep">{u}</Tag>) : <span className="ss-empty">—</span>) },
                ]}
              />
            </div>
          )}
      </section>

      <Section title="Skip rules" intro="Jump over pages, or end the form, depending on the answers." addLabel="Add a skip rule" disabled={disabled} count={skips.length}
        onAdd={() => mutate((draft) => { draft.skips = [...(draft.skips ?? []), { key: uniqueKey('skip', (draft.skips ?? []).map((s) => s.key)), when: { all: [] }, action: draft.pages.length > 1 ? 'goto_page' : 'end', target: draft.pages[draft.pages.length - 1]?.key }]; })}>
        {skips.map((rule) => {
          const set = (change: (r: typeof rule) => void) => mutate((draft) => { const r = draft.skips?.find((x) => x.key === rule.key); if (r) change(r); });
          return (
            <RuleCard key={rule.key} disabled={disabled} title={rule.action === 'end' ? 'End the form' : 'Jump to a page'} onRemove={() => mutate((draft) => { draft.skips = draft.skips!.filter((s) => s.key !== rule.key); if (!draft.skips.length) delete draft.skips; })}>
              <div className="clb-props">
                <Row label="When"><ConditionEditor def={def} value={rule.when} disabled={disabled} emptyText="Add a condition." onChange={(when) => set((r) => { r.when = when ?? { all: [] }; })} /></Row>
                <div className="clb-grid3">
                  <Row label="Then" htmlFor={`clb-sk-${rule.key}-a`}><Select id={`clb-sk-${rule.key}-a`} disabled={disabled} value={rule.action} options={[{ value: 'goto_page', label: 'Jump to a page' }, { value: 'end', label: 'End the form' }]} onChange={(action) => set((r) => { r.action = action; if (action === 'end') delete r.target; else r.target = r.target ?? def.pages[def.pages.length - 1]?.key; })} /></Row>
                  {rule.action === 'goto_page' && <Row label="Page to jump to" htmlFor={`clb-sk-${rule.key}-t`}><Select id={`clb-sk-${rule.key}-t`} disabled={disabled} value={rule.target} options={pageOptions} onChange={(target) => set((r) => { r.target = target; })} /></Row>}
                  <Row label="After this page" help="Leave empty to apply after any page." htmlFor={`clb-sk-${rule.key}-f`}><Select id={`clb-sk-${rule.key}-f`} disabled={disabled} allowClear placeholder="Any page" value={rule.fromPage} options={pageOptions} onChange={(fromPage) => set((r) => { r.fromPage = fromPage; })} /></Row>
                </div>
              </div>
            </RuleCard>
          );
        })}
      </Section>

      <Section title="Stop rules" intro="End the form early with a message and no score, for example when an answer means the member needs help now." addLabel="Add a stop rule" disabled={disabled} count={stops.length}
        onAdd={() => mutate((draft) => { draft.stops = [...(draft.stops ?? []), { key: uniqueKey('stop', (draft.stops ?? []).map((s) => s.key)), when: { all: [] }, outcome: 'stopped', message: '', severity: 'high' }]; })}>
        {stops.map((rule) => {
          const set = (change: (r: typeof rule) => void) => mutate((draft) => { const r = draft.stops?.find((x) => x.key === rule.key); if (r) change(r); });
          return (
            <RuleCard key={rule.key} disabled={disabled} title={text(rule.message) || 'New stop rule'} onRemove={() => mutate((draft) => { draft.stops = draft.stops!.filter((s) => s.key !== rule.key); if (!draft.stops.length) delete draft.stops; })}>
              <div className="clb-props">
                <Row label="Stop when"><ConditionEditor def={def} value={rule.when} disabled={disabled} emptyText="Add a condition." onChange={(when) => set((r) => { r.when = when ?? { all: [] }; })} /></Row>
                <TextField id={`clb-st-${rule.key}-m`} label="What the person sees" value={rule.message} spanish={spanish} multiline disabled={disabled} onChange={(v) => set((r) => { r.message = v ?? ''; })} />
                <div className="clb-grid2">
                  <Row label="Result recorded" help="A short code, for example crisis or already_in_care." htmlFor={`clb-st-${rule.key}-o`}><Input id={`clb-st-${rule.key}-o`} disabled={disabled} className="clb-mono" value={rule.outcome} onChange={(e) => set((r) => { r.outcome = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'); })} /></Row>
                  <Row label="How serious" htmlFor={`clb-st-${rule.key}-s`}><Select id={`clb-st-${rule.key}-s`} disabled={disabled} value={rule.severity ?? 'high'} options={SEVERITIES} onChange={(severity) => set((r) => { r.severity = severity; })} /></Row>
                </div>
                <TaskEditor id={`clb-st-${rule.key}-t`} task={rule.task} spanish={spanish} disabled={disabled} onChange={(task) => set((r) => { r.task = task; })} />
              </div>
            </RuleCard>
          );
        })}
      </Section>

      <Section title="Checks across answers" intro="Compare two or more answers, for example an end date that must come after a start date." addLabel="Add a check" disabled={disabled} count={checks.length}
        onAdd={() => mutate((draft) => { draft.validations = [...(draft.validations ?? []), { key: uniqueKey('check', (draft.validations ?? []).map((s) => s.key)), when: { all: [] }, message: '', level: 'error' }]; })}>
        {checks.map((rule) => {
          const set = (change: (r: typeof rule) => void) => mutate((draft) => { const r = draft.validations?.find((x) => x.key === rule.key); if (r) change(r); });
          return (
            <RuleCard key={rule.key} disabled={disabled} title={text(rule.message) || 'New check'} onRemove={() => mutate((draft) => { draft.validations = draft.validations!.filter((s) => s.key !== rule.key); if (!draft.validations.length) delete draft.validations; })}>
              <div className="clb-props">
                <Row label="There is a problem when"><ConditionEditor def={def} value={rule.when} disabled={disabled} emptyText="Add a condition." onChange={(when) => set((r) => { r.when = when ?? { all: [] }; })} /></Row>
                <TextField id={`clb-ck-${rule.key}-m`} label="Message" value={rule.message} spanish={spanish} disabled={disabled} onChange={(v) => set((r) => { r.message = v ?? ''; })} />
                <div className="clb-grid2">
                  <Row label="What it does" htmlFor={`clb-ck-${rule.key}-l`}><Select id={`clb-ck-${rule.key}-l`} disabled={disabled} value={rule.level} options={[{ value: 'error', label: 'The form cannot be finished' }, { value: 'warning', label: 'Warn, but let the person continue' }]} onChange={(level) => set((r) => { r.level = level; })} /></Row>
                  <Row label="Show the message at" htmlFor={`clb-ck-${rule.key}-f`}><Select id={`clb-ck-${rule.key}-f`} disabled={disabled} mode="multiple" placeholder="Top of the form" value={rule.fields ?? []} options={allFields(def).map((f) => ({ value: f.key, label: text(f.label) || f.key }))} onChange={(fields) => set((r) => { r.fields = fields.length ? fields : undefined; })} /></Row>
                </div>
              </div>
            </RuleCard>
          );
        })}
      </Section>
    </div>
  );
}
