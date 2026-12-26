// The onboarding questionnaire: one section at a time, each answer saved as it is given (Typeform and Rocketlane forms).
import { QuestionCircleOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Input, InputNumber, Menu, Progress, Radio, Select, Space, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import { errorText } from '../console/api';
import { CA_COUNTIES } from './counties';
import type { Option, Question, QuestionnaireView } from './types';
import { Status as Tag } from '../ui/Page';
import { Icon } from '../ui/Icon';

interface Props { view: QuestionnaireView; onAnswer: (id: string, value: unknown) => Promise<unknown>; onPlans: (plans: string[]) => Promise<unknown>; readOnly?: boolean; onHistory?: (q: Question) => void }

export function Questionnaire({ view, onAnswer, onPlans, readOnly, onHistory }: Props) {
  const [section, setSection] = useState(() => view.scorecard.sections.find((s) => s.answered < s.required)?.section ?? view.sections[0]!);
  const at = view.sections.indexOf(section);
  const total = view.scorecard.sections.reduce((n, s) => n + s.required, 0);
  const answered = view.scorecard.sections.reduce((n, s) => n + s.answered, 0);
  const score = (name: string) => view.scorecard.sections.find((s) => s.section === name);
  return (
    <div className="ob-q">
      <aside className="ob-q-side">
        <Typography.Text strong>{answered} of {total} required answers</Typography.Text>
        <Progress percent={total ? Math.round((answered / total) * 100) : 0} showInfo={false} aria-label="Required answers given" />
        <Menu mode="inline" selectedKeys={[section]} onClick={({ key }) => setSection(key)} items={view.sections.map((name) => { const s = score(name); return { key: name, label: <span className="l-mid l-flex l-g8 l-between">{name}{s && s.required > 0 && s.answered >= s.required ? <Icon name="ok" on className="ob-auto-done" label="Complete" /> : <Typography.Text type="secondary">{s?.answered ?? 0}/{s?.required ?? 0}</Typography.Text>}</span> }; })} />
      </aside>
      <div className="ob-q-main">
        <Select className="ob-q-pick ss-gap-bottom" value={section} onChange={setSection} options={view.sections.map((s) => ({ value: s, label: s }))} aria-label="Section" />
        <Typography.Title level={4}>{section}</Typography.Title>
        {section === 'Contracts' && (
          <Card size="small" className="l-mb12">
            <PlansPicker value={view.selectedPlans} options={view.plans} disabled={readOnly} onSave={onPlans} />
          </Card>
        )}
        {view.questions.filter((q) => q.section === section).map((q) => <QuestionCard key={q.id} q={q} view={view} onAnswer={onAnswer} readOnly={readOnly} onHistory={onHistory} />)}
        <Space className="ss-gap-top">
          {at > 0 && <Button onClick={() => setSection(view.sections[at - 1]!)}>Back</Button>}
          {at < view.sections.length - 1 && <Button type="primary" onClick={() => setSection(view.sections[at + 1]!)}>Next</Button>}
        </Space>
      </div>
    </div>
  );
}

function PlansPicker({ value, options, disabled, onSave }: { value: string[]; options: Option[]; disabled?: boolean; onSave: (plans: string[]) => Promise<unknown> }) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <>
      <Typography.Text strong>Health plans</Typography.Text>
      <Select mode="multiple" className="ss-full ob-field" value={value} options={options} disabled={disabled} showSearch={{ optionFilterProp: 'label' }} placeholder="Select the health plans you work with" aria-label="Health plans" onChange={(plans) => { setProblem(null); onSave(plans).catch((e: unknown) => setProblem(errorText(e))); }} />
      {problem && <Alert type="error" showIcon title={problem} className="ob-field" />}
    </>
  );
}

function QuestionCard({ q, view, onAnswer, readOnly, onHistory }: Omit<Props, 'onPlans'> & { q: Question }) {
  const saved = view.answers[q.id];
  const [value, setValue] = useState<unknown>(saved?.value ?? null);
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  const commit = async (given: unknown = value) => {
    // A row that is still empty is not part of the answer yet.
    const next = q.type === 'file' && Array.isArray(given) ? given.filter((r: { name?: string }) => r.name?.trim()) : q.type === 'table' && Array.isArray(given) ? given.filter((r: Record<string, string>) => Object.values(r).some((x) => x?.trim())) : given;
    if (JSON.stringify(next ?? null) === JSON.stringify(saved?.value ?? null)) return;
    setState('saving'); setProblem(null);
    try { await onAnswer(q.id, next); setState('saved'); } catch (e) { setProblem(errorText(e)); setState('idle'); }
  };
  const now = (next: unknown) => { setValue(next); void commit(next); };
  return (
    <Card size="small" className="l-mb12">
      <div className="l-base l-flex l-g12 l-between">
        <label htmlFor={`q-${q.id}`}><Typography.Text strong>{q.text}</Typography.Text> {q.why && <Tooltip title={q.why}><QuestionCircleOutlined aria-label={q.why} tabIndex={0} /></Tooltip>}</label>
        {!q.required && <Typography.Text type="secondary">Optional</Typography.Text>}
      </div>
      <div className="ob-field"><Field q={q} value={value} view={view} disabled={readOnly} onChange={setValue} onNow={now} onCommit={() => void commit()} /></div>
      {problem && <Alert type="error" showIcon title={problem} className="ob-field" />}
      <Space className="ob-question-foot">
        {state === 'saving' ? <Typography.Text type="secondary">Saving…</Typography.Text> : saved?.value === 'unsure' ? <Tag tone="warn">Still open</Tag> : saved ? <Typography.Text type="secondary">Answered by {saved.byName}</Typography.Text> : q.blocksGoLive ? <Tag tone="none">Needed before go-live</Tag> : null}
        {onHistory && saved && <Button type="link" size="small" onClick={() => onHistory(q)}>History</Button>}
      </Space>
    </Card>
  );
}

type PlanEntry = { value: string; documentRef?: string | null; programs?: string[] };
function Field({ q, value, view, disabled, onChange, onNow, onCommit }: { q: Question; value: unknown; view: QuestionnaireView; disabled?: boolean; onChange: (v: unknown) => void; onNow: (v: unknown) => void; onCommit: () => void }) {
  const id = `q-${q.id}`;
  if (q.type === 'yes_no' || q.type === 'yes_no_unsure') {
    return <Radio.Group id={id} disabled={disabled} value={value ?? undefined} onChange={(e) => onNow(e.target.value)} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, ...(q.type === 'yes_no_unsure' ? [{ value: 'unsure', label: 'Not sure' }] : [])]} />;
  }
  if (q.type === 'number') return <InputNumber id={id} min={0} disabled={disabled} value={value as number | null} onChange={(n) => onChange(n)} onBlur={onCommit} />;
  if (q.type === 'list') return <Select id={id} mode="tags" className="ss-full" disabled={disabled} value={(value as string[] | null) ?? []} options={q.options ?? (q.id === 'Q02' ? CA_COUNTIES : [])} onChange={onNow} showSearch={{ optionFilterProp: 'label' }} />;
  if (q.type === 'file') {
    const list = Array.isArray(value) ? value as Array<{ name: string; reference?: string | null }> : value && typeof value === 'object' ? [value as { name: string; reference?: string | null }] : [];
    const rows = list.length ? list : [{ name: '', reference: '' }];
    const set = (i: number, patch: Record<string, string>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
    return (
      <Space orientation="vertical" className="ss-full">
        {rows.map((r, i) => <Space.Compact key={i} className="ss-full"><Input id={i === 0 ? id : undefined} disabled={disabled} value={r.name} placeholder="Document name" aria-label="Document name" onChange={(e) => set(i, { name: e.target.value })} onBlur={onCommit} /><Input disabled={disabled} value={r.reference ?? ''} placeholder="Location" aria-label="Location" onChange={(e) => set(i, { reference: e.target.value })} onBlur={onCommit} /></Space.Compact>)}
        {!disabled && <Button size="small" onClick={() => onChange([...rows, { name: '', reference: '' }])}>Add document</Button>}
      </Space>
    );
  }
  if (q.type === 'table') {
    const rows = (Array.isArray(value) ? value : []) as Array<Record<string, string>>;
    const set = (i: number, key: string, text: string) => onChange(rows.map((r, j) => (j === i ? { ...r, [key]: text } : r)));
    return (
      <Space orientation="vertical" className="ss-full">
        {rows.map((r, i) => <Space.Compact key={i} className="ss-full">{(q.columns ?? []).map((c) => <Input key={c.key} disabled={disabled} value={r[c.key] ?? ''} placeholder={c.label} aria-label={c.label} onChange={(e) => set(i, c.key, e.target.value)} onBlur={onCommit} />)}<Button disabled={disabled} aria-label="Remove row" onClick={() => onNow(rows.filter((_, j) => j !== i))}>Remove</Button></Space.Compact>)}
        {!disabled && <Button size="small" onClick={() => onChange([...rows, {}])}>Add row</Button>}
      </Space>
    );
  }
  if (q.type === 'per_plan') {
    if (!view.selectedPlans.length) return <Typography.Text type="secondary">Select health plans first.</Typography.Text>;
    const all = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, PlanEntry | string>;
    const entry = (plan: string): PlanEntry => { const raw = all[plan]; return typeof raw === 'string' ? { value: raw } : raw ?? { value: '' }; };
    const set = (plan: string, patch: Partial<PlanEntry>) => ({ ...all, [plan]: { ...entry(plan), ...patch } });
    return (
      <Space orientation="vertical" className="ss-full">
        {view.selectedPlans.map((plan) => {
          const name = view.plans.find((p) => p.value === plan)?.label ?? plan; const e = entry(plan);
          return (
            <div key={plan} className="ob-plan">
              <Typography.Text>{name}</Typography.Text>
              <Input disabled={disabled} value={e.value} placeholder={q.id === 'Q07' ? 'Names of staff with portal accounts' : 'Answer'} aria-label={`${name}: answer`} onChange={(x) => onChange(set(plan, { value: x.target.value }))} onBlur={onCommit} />
              <Input disabled={disabled} value={e.documentRef ?? ''} placeholder="Document reference" aria-label={`${name}: document reference`} onChange={(x) => onChange(set(plan, { documentRef: x.target.value }))} onBlur={() => e.value.trim() && onCommit()} />
              {q.id === 'Q05' && <Select mode="multiple" disabled={disabled} value={e.programs ?? []} options={view.programs} placeholder="Programs" aria-label={`${name}: programs`} onChange={(programs) => onNow(set(plan, { programs }))} />}
            </div>
          );
        })}
      </Space>
    );
  }
  return <Input.TextArea id={id} disabled={disabled} value={(value as string | null) ?? ''} maxLength={2000} autoSize={{ minRows: 1, maxRows: 6 }} onChange={(e) => onChange(e.target.value)} onBlur={onCommit} />;
}

/** Answers that hold up go-live as they stand. Questions still to be answered are marked on the question itself. */
export function Blockers({ view }: { view: QuestionnaireView }) {
  const held = view.scorecard.blockers.filter((b) => b.reason !== 'not_answered' && view.answers[b.questionId]);
  if (!held.length) return null;
  return <Alert type="warning" showIcon className="ss-gap-bottom" title="Change these answers before go-live" description={<ul className="ob-list">{held.map((b) => <li key={b.questionId}>{b.question} <Typography.Text type="secondary">{b.text}</Typography.Text></li>)}</ul>} />;
}
