// "Suggest next steps" beside a field that holds next steps: proposed items, each with its source, that the person keeps or removes one by one.
import { CheckOutlined, CloseOutlined } from '@ant-design/icons';
import { App, Button, Popover } from 'antd';
import { useState } from 'react';
import { act } from '../cards/data';
import { Spark } from '../assistant/Panel';

interface Step { text: string; from: 'note' | 'goal'; source: string }
interface Props { recordId: string; field: string; name: string; value: string; onChange: (v: string) => void; around?: () => Record<string, string>; goals?: () => unknown[] }
export function SuggestSteps({ recordId, field, name, value, onChange, around, goals }: Props) {
  const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [steps, setSteps] = useState<Step[] | null>(null);
  const run = async () => {
    setBusy(true);
    try { const others = Object.fromEntries(Object.entries(around?.() ?? {}).filter(([k]) => k !== name && k !== field)); const r = await act<{ steps: Step[] }>('suggest_next_steps', { record_id: recordId, field, label: name, words: value || null, around: others, goals: goals?.() ?? null }); if (r.steps.length) setSteps(r.steps); else void message.info('No next steps to suggest from this note.'); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'The AI could not suggest next steps.'); } finally { setBusy(false); }
  };
  const drop = (s: Step) => setSteps((all) => { const left = (all ?? []).filter((x) => x !== s); return left.length ? left : null; });
  const keep = (list: Step[]) => { onChange([value.trimEnd(), ...list.map((s) => s.text)].filter(Boolean).join('\n')); };
  return (
    <Popover open={steps !== null} onOpenChange={(o) => { if (!o) setSteps(null); }} trigger="click" placement="bottomRight" classNames={{ root: 'ai-steps' }} title="Suggested next steps"
      content={steps && <>
        <ul>{steps.map((s) => <li key={s.text}><div><p>{s.text}</p><span className="ai-note">{s.from === 'goal' ? `Care plan goal: ${s.source}` : `From this note: “${s.source}”`}</span></div>
          <Button size="small" icon={<CheckOutlined />} onClick={() => { keep([s]); drop(s); }}>Keep</Button><Button size="small" type="text" icon={<CloseOutlined />} aria-label={`Remove: ${s.text}`} onClick={() => drop(s)} /></li>)}</ul>
        {steps.length > 1 && <Button type="link" size="small" onClick={() => { keep(steps); setSteps(null); }}>Keep all {steps.length}</Button>}
      </>}>
      <Button size="small" icon={<Spark />} loading={busy} onClick={(e) => { e.stopPropagation(); void run(); }}>Suggest next steps</Button>
    </Popover>
  );
}
