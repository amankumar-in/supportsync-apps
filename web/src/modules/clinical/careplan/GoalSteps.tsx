// After a goal is reworded: its objectives and interventions are offered again, from the goal library or written by AI for the new wording. The person ticks what
// stays and what is added. Precedent: the care plan templates of Salesforce Health Cloud, where problems, goals and tasks are picked one by one.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Drawer, Radio, Skeleton, Typography } from 'antd';
import { useState } from 'react';
import { Spark } from '../../assistant/Panel';
import { useAiButtons } from '../../ai/WriteWithAi';
import { act } from '../../cards/data';
import { errorText } from '../api';
import { usePickLabel } from '../shared';
import type { GoalDraft } from './GoalFields';

export interface StepAction { id?: string; description: string; responsible_type?: string | null; frequency?: string | null }
export interface StepObjective { text: string; days?: number | null; target_date?: string | null; status?: string | null }
interface Fits { title: string; goal: string; source: string; objectives: StepObjective[]; interventions: StepAction[] }
export interface KeptSteps { objectives: StepObjective[]; interventions: StepAction[]; removed: StepAction[] }
interface Props { episodeId: string; goal: Pick<GoalDraft, 'text' | 'domain' | 'problem' | 'measurable'>; objectives: StepObjective[]; interventions: StepAction[]; /** The wording the present steps were made for. */ madeFor?: string | null; onClose: () => void; onSave: (steps: KeptSteps) => Promise<void> | void }

const flip = (list: string[], key: string, on: boolean) => (on ? [...list, key] : list.filter((k) => k !== key));
export function GoalSteps({ episodeId, goal, objectives, interventions, madeFor, onClose, onSave }: Props) {
  const { message } = App.useApp(); const label = usePickLabel(); const ai = useAiButtons(); const [busy, setBusy] = useState<'ai' | 'save' | null>(null); const [written, setWritten] = useState<Fits | null>(null); const [pick, setPick] = useState<number | 'ai' | null>(null);
  const [keep, setKeep] = useState<string[]>([...objectives.map((_, i) => `o${i}`), ...interventions.map((_, i) => `i${i}`)]); const [add, setAdd] = useState<string[]>([]);
  const ask = { episode_id: episodeId, text: goal.text, domain: goal.domain, problem: goal.problem ?? null, measurable: goal.measurable ?? null };
  const library = useQuery({ queryKey: ['goal-steps', episodeId, goal.text, goal.domain], queryFn: async () => (await act<{ proposals: Fits[] }>('propose_goal_steps', { ...ask, from: 'library' })).proposals });
  const shown = pick === 'ai' ? written : pick === null ? null : library.data?.[pick] ?? null; const all = (f: Fits) => [...f.objectives.map((_, i) => `o${i}`), ...f.interventions.map((_, i) => `i${i}`)];
  const choose = (next: number | 'ai', f: Fits) => { setPick(next); setAdd(all(f)); };
  const write = async () => { setBusy('ai'); try { const [f] = (await act<{ proposals: Fits[] }>('propose_goal_steps', { ...ask, from: 'ai' })).proposals; if (f) { setWritten(f); choose('ai', f); } } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); } };
  const save = async () => {
    setBusy('save');
    try { await onSave({ objectives: [...objectives.filter((_, i) => keep.includes(`o${i}`)), ...(shown?.objectives ?? []).filter((_, i) => add.includes(`o${i}`))], interventions: [...interventions.filter((_, i) => keep.includes(`i${i}`)), ...(shown?.interventions ?? []).filter((_, i) => add.includes(`i${i}`))], removed: interventions.filter((_, i) => !keep.includes(`i${i}`)) }); onClose(); }
    catch (e) { void message.error(errorText(e)); } finally { setBusy(null); }
  };
  const lines = (f: { objectives: StepObjective[]; interventions: StepAction[] }, ticked: string[], set: (v: string[]) => void) => (
    <>
      {f.objectives.length > 0 && <><Typography.Text type="secondary">Objectives</Typography.Text><ul className="ai-changes">{f.objectives.map((o, i) => <li key={`o${i}`}><Checkbox checked={ticked.includes(`o${i}`)} onChange={(e) => set(flip(ticked, `o${i}`, e.target.checked))}>{o.text}</Checkbox></li>)}</ul></>}
      {f.interventions.length > 0 && <><Typography.Paragraph type="secondary" className="ss-gap-top">Interventions</Typography.Paragraph><ul className="ai-changes">{f.interventions.map((a, i) => <li key={`i${i}`}><Checkbox checked={ticked.includes(`i${i}`)} onChange={(e) => set(flip(ticked, `i${i}`, e.target.checked))}>{a.description} <Typography.Text type="secondary">{[label('responsible_type', a.responsible_type ?? 'staff'), a.frequency].filter(Boolean).join(', ')}</Typography.Text></Checkbox></li>)}</ul></>}
    </>
  );
  const total = keep.length + (shown ? add.length : 0);
  return (
    <Drawer open onClose={onClose} size={640} title="Objectives and interventions" footer={<div className="clp-drawer-foot"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy === 'save'} disabled={total === 0} onClick={() => void save()}>Save {total} {total === 1 ? 'step' : 'steps'}</Button></div>}>
      <Typography.Paragraph strong>{goal.text}</Typography.Paragraph>
      {keep.length + objectives.length + interventions.length > 0 && <>
        <div className="cl-row"><Typography.Title level={5} className="clp-form-title">Current</Typography.Title>{keep.length > 0 && <Button type="link" size="small" onClick={() => setKeep([])}>Clear all</Button>}</div>
        {madeFor && <Alert className="ss-gap-bottom" type="warning" showIcon title={`Made for “${madeFor}”`} />}{lines({ objectives, interventions }, keep, setKeep)}
      </>}
      <Typography.Title level={5} className="clp-form-title">Add from</Typography.Title>
      {library.isLoading ? <Skeleton active paragraph={{ rows: 3 }} /> : <div className="ss-gap-bottom">
        {library.error && <Alert className="ss-gap-bottom" type="error" showIcon title={errorText(library.error)} action={<Button size="small" onClick={() => void library.refetch()}>Retry</Button>} />}
        <Radio.Group className="cl-stack-radio" value={pick} onChange={(e) => { const v = e.target.value as number | 'ai'; const f = v === 'ai' ? written : library.data?.[v]; if (f) choose(v, f); }} options={[...(library.data ?? []).map((f, i) => ({ value: i, label: `Goal library: ${f.title}` })), ...(written ? [{ value: 'ai' as const, label: 'AI, from this goal’s wording' }] : [])]} />
        {ai && !written && <Button className="ss-gap-top" icon={<Spark />} loading={busy === 'ai'} onClick={() => void write()}>Suggest with AI</Button>}
      </div>}
      {shown && lines(shown, add, setAdd)}
    </Drawer>
  );
}
