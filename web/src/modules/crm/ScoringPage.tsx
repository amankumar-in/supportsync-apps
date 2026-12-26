// Admin › CRM settings › Lead scoring: points for what is on a lead and for what happened with it. People who ask for care are never scored on health.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useUnsavedView } from '../../platform/Views';
import { CrmFrame } from './Frame';
import { App, Button, Checkbox, Form, Input, InputNumber, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { useMeta } from '../../lib/meta';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Nothing, Notice, Page, Section } from '../../ui/Page';
import { AskAdmin } from '../../platform/denied';
import '../../styles/crm.css';

interface Rule { kind: 'field' | 'event'; field?: string | null; value?: string | null; event?: string | null; points: number }
interface Part { on: boolean; rules: Rule[] }
interface Rules { partner: Part; member: Part }
interface Answer extends Rules { fields: Record<'partner' | 'member', Array<{ key: string; label: string; picklist: string | null }>>; events: Array<{ key: string; label: string }> }

export function ScoringPage() {
  const { can } = useMeta(); const q = useQuery({ queryKey: ['lead-scoring'], queryFn: () => act<Answer>('get_scoring_rules'), enabled: can('setup.customize') });
  if (!can('setup.customize')) return <Page><Nothing title="You cannot open lead scoring"><AskAdmin /></Nothing></Page>;
  if (q.isLoading) return <Page><Skeleton active /></Page>;
  if (!q.data) return <Page><Nothing title="Lead scoring could not load" action={<Button onClick={() => void q.refetch()}>Try again</Button>} /></Page>;
  return <Editor start={q.data} />;
}

function Editor({ start }: { start: Answer }) {
  const { picklist } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const [who, setWho] = useState<'partner' | 'member'>('partner'); const [all, setAll] = useState<Rules>({ partner: start.partner, member: start.member }); const [changed, setChanged] = useState(false); useUnsavedView(changed); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const part = all[who]; const fields = start.fields[who]; const set = (patch: Partial<Part>) => { setAll({ ...all, [who]: { ...part, ...patch } }); setChanged(true); }; const rule = (i: number, r: Rule) => set({ rules: part.rules.map((x, j) => (j === i ? r : x)) });
  const looks = [{ label: 'Fields', options: fields.map((f) => ({ value: `field:${f.key}`, label: f.label })) }, { label: 'Activity', options: start.events.map((e) => ({ value: `event:${e.key}`, label: e.label })) }];
  const save = async () => {
    setBusy(true); setProblem(null);
    try { await act('save_scoring_rules', { ...all }); setChanged(false); await client.invalidateQueries({ queryKey: ['lead-scoring'] }); message.success('Lead scoring saved'); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save lead scoring.'); } finally { setBusy(false); }
  };
  return (
    <CrmFrame actions={changed && <Button type="primary" loading={busy} disabled={(['partner', 'member'] as const).some((p) => all[p].rules.some((r) => r.points === null || (r.kind === 'field' ? !r.field : !r.event)))} onClick={() => void save()}>Save scoring</Button>}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Choose label="Lead type" value={who} onChange={setWho} options={[{ value: 'partner', label: 'Partner inquiries' }, { value: 'member', label: 'Prospective members' }]} />
      <Form layout="vertical" className="crm-gap"><Checkbox checked={part.on} onChange={(e) => set({ on: e.target.checked })}>Score {who === 'partner' ? 'partner inquiries' : 'prospective members'}</Checkbox></Form>
      {part.on && (
        <Section title="Points" count={part.rules.length} extra={<Button onClick={() => set({ rules: [...part.rules, { kind: 'field', field: fields[0]?.key, points: 5 }] })}>Add rule</Button>}>
          {part.rules.length === 0 ? <Nothing title="No rules" /> : (
            <div className="l-grid l-g8">
              {part.rules.map((r, i) => {
                const list = r.kind === 'field' ? picklist(fields.find((f) => f.key === r.field)?.picklist ?? undefined)?.options.filter((o) => o.active !== false || o.value === r.value) : undefined;
                return (
                  <div key={i} className="crm-rule">
                    <Select aria-label="What counts" value={r.kind === 'field' ? `field:${r.field}` : `event:${r.event}`} options={looks} showSearch={searchBox(fields.length + start.events.length)} onChange={(v) => { const [kind, key] = v.split(':') as ['field' | 'event', string]; rule(i, { kind, points: r.points, ...(kind === 'field' ? { field: key } : { event: key }) }); }} />
                    {list ? <Select aria-label="Value" allowClear placeholder="Any value" value={r.value ?? undefined} options={list.map((o) => ({ value: o.value, label: o.label }))} showSearch={searchBox(list.length)} onChange={(v) => rule(i, { ...r, value: v ?? null })} />
                      : r.kind === 'field' ? <Input aria-label="Value" placeholder="Any value" maxLength={200} value={r.value ?? ''} onChange={(e) => rule(i, { ...r, value: e.target.value || null })} /> : <span />}
                    <InputNumber aria-label="Points" min={-100} max={100} value={r.points} suffix="points" onChange={(v) => rule(i, { ...r, points: v as number })} />
                    <Button type="text" icon={<Icon name="close" />} aria-label="Remove rule" onClick={() => set({ rules: part.rules.filter((_, j) => j !== i) })} />
                  </div>
                );
              })}
            </div>
          )}
        </Section>
      )}
    </CrmFrame>
  );
}
