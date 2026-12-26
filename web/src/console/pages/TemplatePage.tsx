// The plan every new agency starts from. Changing it does not touch plans that already started.
import { Button, Checkbox, Input, InputNumber, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { useConsole } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import { Page, Section, Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';

interface TTask { key: string; title: string; side: 'client' | 'supportsync'; day: number; description?: string | null; auto?: string | null; link?: string | null; required?: boolean }
interface TStage { key: string; name: string; tasks: TTask[] }
const fresh = () => `x${crypto.randomUUID().slice(0, 8)}`;

export function TemplatePage() {
  const query = useConsole<{ stages: TStage[] }>(['template'], '/api/console/onboarding/template');
  return <Page><QueryState query={query}>{({ stages }) => <Editor key={JSON.stringify(stages).length} initial={stages} />}</QueryState></Page>;
}

function Editor({ initial }: { initial: TStage[] }) {
  const [stages, setStages] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const { save, busy, problem } = useSave();
  const change = (next: TStage[]) => { setStages(next); setDirty(true); };
  const setStage = (i: number, patch: Partial<TStage>) => change(stages.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const setTask = (i: number, k: number, patch: Partial<TTask>) => setStage(i, { tasks: stages[i]!.tasks.map((t, n) => (n === k ? { ...t, ...patch } : t)) });
  const swap = <T,>(list: T[], a: number, b: number) => { const next = [...list]; [next[a], next[b]] = [next[b]!, next[a]!]; return next; };
  return (
    <>
      <PageHead title="Onboarding template" actions={<Button type="primary" disabled={!dirty} loading={busy} onClick={async () => { if (await save('/api/console/onboarding/template', 'PUT', { stages }, 'Template saved')) setDirty(false); }}>Save</Button>} />
      <Problem error={problem} />
      {stages.map((stage, i) => (
        <Section key={stage.key}   title={<Input variant="borderless" className="pc-stage-name" value={stage.name} maxLength={80} aria-label="Stage name" onChange={(e) => setStage(i, { name: e.target.value })} />}
          extra={<Space size={0}><Button type="text" icon={<Icon name="rise" />} aria-label="Move stage up" disabled={i === 0} onClick={() => change(swap(stages, i, i - 1))} /><Button type="text" icon={<Icon name="fall" />} aria-label="Move stage down" disabled={i === stages.length - 1} onClick={() => change(swap(stages, i, i + 1))} /><Button type="text" icon={<Icon name="trash" />} aria-label="Remove stage" onClick={() => change(stages.filter((_, j) => j !== i))} /></Space>}>
          <div className="pc-task-row pc-task-head l-quiet l-tiny"><span>Step</span><span>Owner</span><span>Due (business days)</span><span /><span /></div>
          {stage.tasks.map((t, k) => (
            <div key={t.key} className="pc-task-row">
              <Input value={t.title} maxLength={200} aria-label="Step" onChange={(e) => setTask(i, k, { title: e.target.value })} />
              <Select value={t.side} aria-label="Owner" onChange={(side) => setTask(i, k, { side })} options={[{ value: 'client', label: 'Client' }, { value: 'supportsync', label: 'SupportSync' }]} />
              <InputNumber min={0} max={365} value={t.day} aria-label="Due, business days after the start" onChange={(day) => setTask(i, k, { day: Number(day ?? 0) })} />
              <Space size={4}><Checkbox checked={t.required !== false} onChange={(e) => setTask(i, k, { required: e.target.checked })}>Required</Checkbox>{t.auto && <Tag tone="none">Automatic</Tag>}</Space>
              <Space size={0}><Button type="text" size="small" icon={<Icon name="rise" />} aria-label="Move step up" disabled={k === 0} onClick={() => setStage(i, { tasks: swap(stage.tasks, k, k - 1) })} /><Button type="text" size="small" icon={<Icon name="trash" />} aria-label="Remove step" onClick={() => setStage(i, { tasks: stage.tasks.filter((_, n) => n !== k) })} /></Space>
            </div>
          ))}
          <Button type="link" size="small" icon={<Icon name="plus" />} onClick={() => setStage(i, { tasks: [...stage.tasks, { key: fresh(), title: '', side: 'client', day: stage.tasks.at(-1)?.day ?? 5, required: true }] })}>Add step</Button>
        </Section>
      ))}
      <Button icon={<Icon name="plus" />} onClick={() => change([...stages, { key: fresh(), name: 'New stage', tasks: [] }])}>Add stage</Button>
      {dirty && <Typography.Text type="secondary" className="pc-unsaved">Unsaved changes</Typography.Text>}
    </>
  );
}
