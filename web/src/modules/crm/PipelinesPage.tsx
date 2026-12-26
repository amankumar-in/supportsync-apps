// Admin › CRM settings › Pipelines: the stages of opportunities and leads, in order, and what each one asks for (precedent: HubSpot pipelines, Salesforce Path).
import { useQuery } from '@tanstack/react-query';
import { CrmFrame } from './Frame';
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Select } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { inProcess, resultOf } from '../../lib/pipeline';
import type { PicklistOption } from '../../lib/types';
import { Choose, searchBox } from '../../ui/Choose';
import { MoreActions, Nothing, Notice, Page, Section, Status } from '../../ui/Page';
import { toneOf } from '../../ui/tone';
import { MoveRecordsTo, moveAll, MovesTo, useStanding } from '../setup/stage-moves';
import { SortRows } from './SortRows';
import { AskAdmin } from '../../platform/denied';
import '../../styles/crm.css';

type Kind = 'opportunity' | 'lead';
const KINDS = { opportunity: { list: 'opportunity_stage', process: 'opportunity_pipeline', processLabel: 'Pipelines', one: 'stage', many: 'Stages' }, lead: { list: 'lead_status', process: 'lead_type', processLabel: 'Lead types', one: 'status', many: 'Statuses' } } as const;
const COLORS = [['default', 'Gray'], ['blue', 'Blue'], ['green', 'Green'], ['gold', 'Yellow'], ['red', 'Red']] as const;
/** Older lists name more colors than are drawn, so the closest one stands for them. */
const colorOf = (c?: string) => COLORS.find(([v]) => toneOf(v) === toneOf(c))![0];
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

function StagePanel({ kind, start, onSave, onClose }: { kind: Kind; start: PicklistOption; onSave: (o: PicklistOption) => Promise<unknown>; onClose: () => void }) {
  const { object, picklist } = useMeta(); const [o, setO] = useState(start); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [to, setTo] = useState<string>();
  const k = KINDS[kind]; const stages = picklist(k.list)?.options ?? []; const standing = useStanding(k.list)[start.value] ?? 0; const leaving = Boolean(start.value) && start.active !== false && o.active === false && standing > 0; const def = object(kind); const set = (patch: Partial<PicklistOption>) => setO({ ...o, ...patch }); const result = resultOf(o); const processes = (picklist(k.process)?.options ?? []).filter((p) => p.active !== false);
  const roles = useQuery({ queryKey: ['setup-roles'], queryFn: () => api<{ roles: Array<{ id: string; key: string; name: string }> }>('/api/setup/roles') });
  // What the server sets by itself, and what every record has anyway, cannot be asked for.
  const askable = (def?.fields ?? []).filter((f) => !f.readOnly && !f.required && f.key !== def?.stageField && f.key !== def?.processField && f.key !== 'lost_reason' && f.type !== 'boolean').map((f) => ({ value: f.key, label: f.label }));
  const fixed = kind === 'lead' && (start.value === 'converted' || start.value === 'new'); const forecasts = (picklist('forecast_category')?.options ?? []).map((f) => ({ value: f.value, label: f.label }));
  const save = async () => {
    if (leaving && !to) { setProblem(`Choose the ${k.one} its records move to.`); return; }
    setBusy(true); setProblem(null);
    // An empty value is sent as empty, because a value left out falls back to the standard list.
    const won = result === 'won'; const lost = result === 'lost';
    try { if (leaving && to) await moveAll(k.list, start.value, to); await onSave({ ...o, moves_to: o.moves_to ?? [], label: o.label.trim(), closed: result !== 'open', outcome: o.outcome ?? null, probability: kind === 'lead' ? undefined : won ? 100 : lost ? 0 : o.probability ?? null, forecast: kind === 'lead' ? undefined : result === 'open' ? o.forecast ?? 'pipeline' : null, stale_days: result === 'open' ? o.stale_days ?? null : null, guidance: o.guidance?.trim() ?? '', required: o.required ?? [], roles: o.roles ?? [], pipelines: o.pipelines ?? [] }); onClose(); }
    catch (e) { setProblem(e instanceof Error ? e.message : `Could not save the ${k.one}.`); setBusy(false); }
  };
  return (
    <Drawer open title={start.value ? start.label : `New ${k.one}`} size={640} onClose={onClose} footer={<div className="l-flex l-g8 l-end"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} disabled={!o.label.trim()} onClick={() => void save()}>Save {k.one}</Button></div>}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form layout="vertical">
        <Form.Item label="Name" htmlFor="st-name"><Input id="st-name" value={o.label} maxLength={60} onChange={(e) => set({ label: e.target.value })} /></Form.Item>
        {!fixed && (
          <Form.Item label="Counts as">
            <Choose label="Counts as" value={result} onChange={(v) => set({ outcome: v === 'open' ? null : v, closed: v !== 'open' })}
              options={kind === 'lead' ? [{ value: 'open', label: 'Open' }, { value: 'lost', label: 'Closed' }] : [{ value: 'open', label: 'Open' }, { value: 'won', label: 'Won' }, { value: 'lost', label: 'Lost' }]} />
          </Form.Item>
        )}
        {kind === 'opportunity' && result === 'open' && <>
          <Form.Item label="Probability" htmlFor="st-chance"><InputNumber id="st-chance" min={0} max={100} value={o.probability ?? null} suffix="%" onChange={(v) => set({ probability: v })} /></Form.Item>
          <Form.Item label="Forecast category"><Choose label="Forecast category" value={(o.forecast ?? 'pipeline') as string} onChange={(forecast) => set({ forecast })} options={forecasts} /></Form.Item>
        </>}
        {processes.length > 1 && <Form.Item label={k.processLabel} htmlFor="st-in"><Select id="st-in" mode="multiple" placeholder="All" value={o.pipelines ?? []} onChange={(pipelines) => set({ pipelines })} showSearch={searchBox(processes.length)} options={processes.map((p) => ({ value: p.value, label: p.label }))} /></Form.Item>}
        {start.value && <Form.Item label="Can move to" htmlFor="st-next"><MovesTo id="st-next" options={stages} self={start.value} value={o.moves_to} onChange={(moves_to) => set({ moves_to })} /></Form.Item>}
        <Form.Item label="Required fields" htmlFor="st-need"><Select id="st-need" mode="multiple" placeholder="None" value={o.required ?? []} onChange={(required) => set({ required })} showSearch={searchBox(askable.length)} options={askable} /></Form.Item>
        <Form.Item label={`Who can move a record to this ${k.one}`} htmlFor="st-who"><Select id="st-who" mode="multiple" placeholder="Everyone who can edit" loading={roles.isLoading} value={o.roles ?? []} onChange={(v) => set({ roles: v })} showSearch={searchBox(roles.data?.roles.length ?? 0)} options={(roles.data?.roles ?? []).map((r) => ({ value: r.key, label: r.name }))} /></Form.Item>
        {result === 'open' && <Form.Item label="Mark as quiet after" htmlFor="st-quiet"><InputNumber id="st-quiet" min={1} max={365} value={o.stale_days ?? null} suffix="days" onChange={(v) => set({ stale_days: v })} /></Form.Item>}
        <Form.Item label="Guidance" htmlFor="st-guide"><Input.TextArea id="st-guide" value={o.guidance ?? ''} maxLength={500} autoSize={{ minRows: 2, maxRows: 6 }} onChange={(e) => set({ guidance: e.target.value })} /></Form.Item>
        <Form.Item label="Color"><Choose label="Color" value={colorOf(o.color) as string} onChange={(color) => set({ color })} options={COLORS.map(([value, label]) => ({ value: value as string, label }))} /></Form.Item>
        {!fixed && start.value && <Form.Item><Checkbox checked={o.active !== false} onChange={(e) => set({ active: e.target.checked })}>In use</Checkbox></Form.Item>}
        {leaving && <MoveRecordsTo n={standing} options={stages} self={start.value} value={to} onChange={setTo} />}
      </Form>
    </Drawer>
  );
}

function PipelinePanel({ start, onSave, onClose }: { start: PicklistOption; onSave: (o: PicklistOption) => Promise<unknown>; onClose: () => void }) {
  const [o, setO] = useState(start); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const save = async () => { setBusy(true); setProblem(null); try { await onSave({ ...o, label: o.label.trim(), forward_only: Boolean(o.forward_only) }); onClose(); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save the pipeline.'); setBusy(false); } };
  return (
    <Drawer open title={start.value ? start.label : 'New pipeline'} size={640} onClose={onClose} footer={<div className="l-flex l-g8 l-end"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} disabled={!o.label.trim()} onClick={() => void save()}>Save pipeline</Button></div>}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form layout="vertical">
        <Form.Item label="Name" htmlFor="pl-name"><Input id="pl-name" value={o.label} maxLength={60} onChange={(e) => setO({ ...o, label: e.target.value })} /></Form.Item>
        <Form.Item><Checkbox checked={Boolean(o.forward_only)} onChange={(e) => setO({ ...o, forward_only: e.target.checked })}>Only moves forward</Checkbox></Form.Item>
        {start.value && <Form.Item><Checkbox checked={o.active !== false} onChange={(e) => setO({ ...o, active: e.target.checked })}>In use</Checkbox></Form.Item>}
      </Form>
    </Drawer>
  );
}

export function PipelinesPage() {
  const { can, picklist, object, refresh } = useMeta(); const { message, modal } = App.useApp(); const [params, setParams] = useSearchParams(); const keep = (next: Record<string, string | null>) => setParams((now) => { const p = new URLSearchParams(now); for (const [k, v] of Object.entries(next)) if (v) p.set(k, v); else p.delete(k); return p; }, { replace: true }); const [editing, setEditing] = useState<{ what: 'stage' | 'pipeline'; option: PicklistOption } | null>(null); const [problem, setProblem] = useState<string | null>(null);
  const kind: Kind = params.get('of') === 'leads' ? 'lead' : 'opportunity'; const k = KINDS[kind];
  const pipelines = picklist('opportunity_pipeline')?.options ?? []; const process = params.get('pipeline'); const all = picklist(k.list)?.options ?? []; const shown = all.filter((o) => kind === 'lead' || !process || inProcess(o, process));
  if (!can('setup.customize')) return <Page><Nothing title="You cannot open pipelines"><AskAdmin /></Nothing></Page>;
  const put = async (key: string, options: PicklistOption[], said: string) => { await api(`/api/setup/picklists/${key}`, { method: 'PUT', json: { options: options.map((o) => (o.value ? o : { ...o, value: undefined })) } }); await refresh(); message.success(said); };
  const store = (key: string, list: PicklistOption[], option: PicklistOption, said: string) => {
    if (option.value) return put(key, list.map((o) => (o.value === option.value ? option : o)), said);
    // A new open stage goes behind the last open one, in front of the stages that end the pipeline.
    const end = option.closed ? -1 : list.findIndex((o) => o.closed); return put(key, end < 0 ? [...list, option] : [...list.slice(0, end), option, ...list.slice(end)], said);
  };
  const order = async (key: string, list: PicklistOption[], keys: string[]) => {
    // Only the rows on the screen change places. A stage of another pipeline keeps its own.
    const moved = keys.map((v) => list.find((o) => o.value === v)!); let i = 0; setProblem(null);
    try { await put(key, list.map((o) => (keys.includes(o.value) ? moved[i++]! : o)), 'Order saved'); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save the order.'); }
  };
  const reset = () => modal.confirm({ title: `Reset ${k.many.toLowerCase()} to standard?`, content: `Names, order and rules return to the standard. ${k.many} you added are no longer in use.`, okText: `Reset ${k.many.toLowerCase()}`, onOk: async () => { await api(`/api/setup/picklists/${k.list}`, { method: 'DELETE' }); await refresh(); message.success(`${k.many} reset`); } });
  const field = (key: string) => object(kind)?.fields.find((f) => f.key === key)?.label ?? key;
  const counts = (o: PicklistOption) => { const r = resultOf(o); const word = r === 'open' ? '' : kind === 'lead' ? (r === 'won' ? 'Converted' : 'Closed') : r === 'won' ? 'Won' : 'Lost'; return word === o.label ? '' : word; };
  const factsOf = (o: PicklistOption) => [
    o.active === false && 'Not in use', counts(o), kind === 'opportunity' && !o.closed && o.probability != null && `${o.probability}%`,
    o.required?.length ? `Needs ${o.required.length > 2 ? plural(o.required.length, 'field') : o.required.map(field).join(' and ')}` : '', o.moves_to?.length ? `Moves to ${plural(o.moves_to.length, 'stage')}` : '', o.roles?.length ? `For ${plural(o.roles.length, 'role')}` : '', o.stale_days ? `Quiet after ${plural(o.stale_days, 'day')}` : '',
  ];
  return (
    <CrmFrame
        actions={<><MoreActions items={[{ key: 'reset', label: `Reset ${k.many.toLowerCase()} to standard`, onClick: reset }]} /><Button type="primary" onClick={() => setEditing({ what: 'stage', option: { value: '', label: '', color: 'blue', active: true, ...(process ? { pipelines: [process] } : {}) } })}>Add {k.one}</Button></>}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Choose view label="Records" value={kind} onChange={(v) => keep({ of: v === 'lead' ? 'leads' : null, pipeline: null })} options={[{ value: 'opportunity', label: 'Opportunities' }, { value: 'lead', label: 'Leads' }]} />
      {kind === 'opportunity' && (
        <Section title="Pipelines" count={pipelines.length} extra={<Button onClick={() => setEditing({ what: 'pipeline', option: { value: '', label: '', active: true } })}>Add pipeline</Button>}>
          <SortRows onOrder={(keys) => void order('opportunity_pipeline', pipelines, keys)} rows={pipelines.map((p) => ({ key: p.value, name: p.label, facts: [p.active === false && 'Not in use', plural(all.filter((s) => s.active !== false && inProcess(s, p.value)).length, 'stage'), p.forward_only && 'Only moves forward'], onOpen: () => setEditing({ what: 'pipeline', option: p }) }))} />
        </Section>
      )}
      <Section title={k.many} count={shown.length} extra={kind === 'opportunity' && pipelines.length > 1 && <Select aria-label="Pipeline" className="crm-pick" value={process ?? ''} onChange={(v) => keep({ pipeline: v || null })} options={[{ value: '', label: 'All pipelines' }, ...pipelines.map((p) => ({ value: p.value, label: p.label }))]} />}>
        <SortRows onOrder={(keys) => void order(k.list, all, keys)} rows={shown.map((o) => ({ key: o.value, name: o.label, title: <Status tone={toneOf(o.color)}>{o.label}</Status>, facts: factsOf(o), onOpen: () => setEditing({ what: 'stage', option: o }) }))} />
      </Section>
      {editing?.what === 'stage' && <StagePanel kind={kind} start={editing.option} onClose={() => setEditing(null)} onSave={(o) => store(k.list, all, o, kind === 'lead' ? 'Status saved' : 'Stage saved')} />}
      {editing?.what === 'pipeline' && <PipelinePanel start={editing.option} onClose={() => setEditing(null)} onSave={(o) => store('opportunity_pipeline', pipelines, o, 'Pipeline saved')} />}
    </CrmFrame>
  );
}
