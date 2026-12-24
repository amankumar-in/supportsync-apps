// The builder's other panels: who may still send the form in and who is told, its time points, the map of its branches, the library of reusable
// questions and sections, publishing on a date, and a translator's review. Precedents: REDCap (logic, time points), Jotform (limits, notices).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Modal, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { DateInput } from '../../../platform/FieldInput';
import { Choose } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Facts, Section } from '../../../ui/Page';
import { errorText, type FormDetail, type FormRow } from '../api';
import { allFields, logicReport, type Condition, type FormDefinition, type FormField, type FormSection } from '../forms-eval';
import { ConditionEditor } from './pieces';
import { findField, text, typeLabel, uniqueKey } from './defs';
import type { Mutate } from './FieldProperties';

export const act = <T,>(name: string, input: unknown) => api<T>(`/api/actions/${name}`, { json: input });
export const ROLE_OPTIONS = [['supervisor', 'Supervisors'], ['care_manager', 'Care managers'], ['clinician', 'Clinicians'], ['intake_coordinator', 'Intake coordinators'], ['nurse', 'Nurses'], ['agency_admin', 'Agency admins']].map(([v, l]) => ({ value: `role:${v}`, label: l! }));
type Who = { user_id?: string; role?: string; when?: Condition };
const whoValue = (w: Who) => (w.role ? `role:${w.role}` : String(w.user_id));
const whoOf = (v: string): Who => (v.startsWith('role:') ? { role: v.slice(5) } : { user_id: v });

export interface FormRulesValue { editAfterSubmit?: boolean; onePerMember?: boolean; cap?: number | null; opensOn?: string | null; closesOn?: string | null; carryForward?: boolean; /** Tell the member their form arrived, by text or email, without any of it. */ receipt?: boolean; notify?: Who[]; approver?: Who | null; linkCheck?: 'none' | 'dob' | 'code'; theme?: { accent?: string; background?: string } | null; schedule?: { points: Array<{ label: string; months: number }> } | null }

export const ACCENT_OPTIONS = [{ value: 'blue', label: 'Blue' }, { value: 'teal', label: 'Teal' }, { value: 'green', label: 'Green' }, { value: 'plum', label: 'Plum' }, { value: 'slate', label: 'Slate' }];

/** Settings of the form itself: they apply as soon as they are saved, to every version. */
export function FormRulesPanel({ form, def, disabled, onSaved }: { form: FormRow; def: FormDefinition; disabled?: boolean; onSaved: (next: FormDetail) => void }) {
  const { message } = App.useApp();
  const { meta } = useMeta();
  const saved = ((form as unknown as { rules?: FormRulesValue }).rules ?? {}) as FormRulesValue;
  const [rules, setRules] = useState<FormRulesValue>(saved);
  const [busy, setBusy] = useState(false);
  const put = (patch: Partial<FormRulesValue>) => setRules((r) => ({ ...r, ...patch }));
  const people = [...ROLE_OPTIONS, ...meta.people.map((p) => ({ value: p.id, label: p.name }))];
  const points = rules.schedule?.points ?? [];
  const setPoints = (next: typeof points) => put({ schedule: next.length ? { points: next } : null });
  const save = async () => {
    setBusy(true);
    try { onSaved(await act<FormDetail>('save_form_rules', { form_id: form.id, rules: { receipt: Boolean(rules.receipt), editAfterSubmit: Boolean(rules.editAfterSubmit), onePerMember: Boolean(rules.onePerMember), cap: rules.cap ?? null, opensOn: rules.opensOn ?? null, closesOn: rules.closesOn ?? null, carryForward: Boolean(rules.carryForward), notify: rules.notify ?? [], approver: rules.approver ?? null, linkCheck: rules.linkCheck ?? 'none', theme: rules.theme ?? null, schedule: rules.schedule ?? null } })); message.success('Form settings saved'); }
    catch (e) { message.error(errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Section title="Responses and sharing" extra={!disabled && <Button loading={busy} disabled={JSON.stringify(rules) === JSON.stringify(saved)} onClick={() => void save()}>Save settings</Button>}>
      <Form layout="vertical" component="div" disabled={disabled} className="clb-rules-form">
        <div className="clb-switches">
          <Checkbox checked={Boolean(rules.onePerMember)} onChange={(e) => put({ onePerMember: e.target.checked })}>One response for each member</Checkbox>
          <Checkbox checked={Boolean(rules.editAfterSubmit)} onChange={(e) => put({ editAfterSubmit: e.target.checked })}>Staff can correct a completed response until it is signed</Checkbox>
          <Checkbox checked={Boolean(rules.carryForward)} onChange={(e) => put({ carryForward: e.target.checked })}>Start with the member’s last answers</Checkbox>
          <Checkbox checked={Boolean(rules.receipt)} onChange={(e) => put({ receipt: e.target.checked })}>Tell the member their form arrived, by text or email</Checkbox>
        </div>
        <div className="clb-grid3">
          <Form.Item label="Most responses"><InputNumber className="ss-full" min={1} placeholder="No limit" value={rules.cap ?? null} onChange={(cap) => put({ cap })} /></Form.Item>
          <Form.Item label="Opens on"><DateInput value={rules.opensOn ?? undefined} onChange={(v) => put({ opensOn: v })} aria-label="Opens on" /></Form.Item>
          <Form.Item label="Closes on"><DateInput value={rules.closesOn ?? undefined} onChange={(v) => put({ closesOn: v })} aria-label="Closes on" /></Form.Item>
        </div>
        <Form.Item label="Notify when a response comes in">
          {(rules.notify ?? []).map((n, i) => (
            <div key={whoValue(n)} className="clb-rule-box">
              <header><b>{people.find((p) => p.value === whoValue(n))?.label ?? 'Staff member'}</b><Button type="text" icon={<Icon name="trash" />} aria-label="Stop notifying them" onClick={() => put({ notify: rules.notify!.filter((_, j) => j !== i) })} /></header>
              <ConditionEditor def={def} value={n.when} disabled={disabled} emptyText="Every response." onChange={(when) => put({ notify: rules.notify!.map((x, j) => (j === i ? { ...x, when } : x)) })} />
            </div>
          ))}
          <Select aria-label="Add recipient" placeholder="Add a person or role" showSearch={{ optionFilterProp: 'label' }} value={null} options={people.filter((p) => !(rules.notify ?? []).some((n) => whoValue(n) === p.value))} onChange={(v: string | null) => { if (v) put({ notify: [...(rules.notify ?? []), whoOf(v)] }); }} />
        </Form.Item>
        <Form.Item label="Approver"><Select allowClear aria-label="Approver" placeholder="No approval" showSearch={{ optionFilterProp: 'label' }} value={rules.approver ? whoValue(rules.approver) : undefined} options={people} onChange={(v?: string) => put({ approver: v ? whoOf(v) : null })} /></Form.Item>
        <Form.Item label="Link check"><Choose label="Link check" value={rules.linkCheck ?? 'none'} onChange={(linkCheck) => put({ linkCheck })} options={[{ value: 'none', label: 'None' }, { value: 'dob', label: 'Date of birth' }, { value: 'code', label: 'Code' }]} /></Form.Item>
        <Form.Item label="Accent color"><Select allowClear aria-label="Accent color" placeholder="Agency’s color" value={rules.theme?.accent} options={ACCENT_OPTIONS} onChange={(accent?: string) => put({ theme: accent ? { ...rules.theme, accent } : null })} /></Form.Item>
        <Form.Item label="Time points from the start of the case">
          {points.map((p, i) => (
            <div key={i} className="clb-point">
              <Input aria-label={`Time point ${i + 1} name`} placeholder="Name" maxLength={60} value={p.label} onChange={(e) => setPoints(points.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              <InputNumber aria-label={`Time point ${i + 1} months`} min={0} max={120} suffix="months" value={p.months} onChange={(months) => setPoints(points.map((x, j) => (j === i ? { ...x, months: months ?? 0 } : x)))} />
              <Button type="text" icon={<Icon name="trash" />} aria-label={`Remove time point ${i + 1}`} onClick={() => setPoints(points.filter((_, j) => j !== i))} />
            </div>
          ))}
          <Button icon={<Icon name="plus" />} onClick={() => setPoints([...points, { label: points.length ? `${(points.at(-1)!.months ?? 0) + 3} months` : 'Intake', months: points.length ? points.at(-1)!.months + 3 : 0 }])}>Add time point</Button>
        </Form.Item>
      </Form>
    </Section>
  );
}

/** Every branch, questions nobody can reach, and rules that go round in a circle. */
export function LogicMap({ def, onSelect }: { def: FormDefinition; onSelect: (key: string) => void }) {
  const report = logicReport(def);
  const fields = new Map(allFields(def).map((f) => [f.key, f]));
  const name = (key: string) => (key === 'end' ? 'End of form' : text(fields.get(key)?.label) || text(def.pages.find((p) => p.key === key)?.title) || key);
  const go = (key: string) => (fields.has(key) ? <button type="button" className="clb-map-name" onClick={() => onSelect(key)}>{name(key)}</button> : <span>{name(key)}</span>);
  const WORD = { shows: 'shows', requires: 'requires', locks: 'locks or sets', choices: 'filters choices of', skips: 'jumps to', ends: 'ends at' };
  const keep = def.settings?.keepHidden;
  // With no rules at all the tab says so once, below.
  if (!report.links.length && !report.unreachable.length && !report.loops.length) return null;
  return (
    <Section title="Logic map" count={report.links.length}>
      {report.unreachable.map((u) => <div key={u.key} className="clb-map-bad"><Icon name="warning" />{go(u.key)} is never shown: {u.why}.</div>)}
      {report.loops.map((loop, i) => <div key={i} className="clb-map-bad"><Icon name="warning" />These depend on each other in a circle: {loop.map((k) => name(k)).join(' → ')}</div>)}
      {report.links.length ? <ul className="clb-map">{report.links.map((l, i) => <li key={i}>{go(l.from)} <span className="clb-map-kind">{WORD[l.kind]}</span> {go(l.to)}</li>)}</ul> : null}
      <Facts items={[['Hidden answers', keep ? 'Kept' : 'Cleared when sent']]} />
    </Section>
  );
}

interface Block { id: string; name: string; kind: 'field' | 'section' | 'form'; content: unknown; revision: number }
export const useBlocks = (open = true) => useQuery({ queryKey: ['clinical', 'blocks'], queryFn: () => api<{ blocks: Block[] }>('/api/forms/blocks'), enabled: open });
type Taken = { block: string; revision: number };
const takenFrom = (x: unknown) => (x as { from?: Taken }).from;

/** Questions and sections kept once. A form that took one can pull in the change. */
export function LibraryDrawer({ open, onClose, def, mutate, selected }: { open: boolean; onClose: () => void; def: FormDefinition; mutate: Mutate; selected: { field?: string; section?: { page: string; key: string } } }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const blocks = useBlocks(open);
  const [name, setName] = useState('');
  const field = selected.field ? findField(def, selected.field)?.field : undefined;
  const section = selected.section ? def.pages.find((p) => p.key === selected.section!.page)?.sections.find((s) => s.key === selected.section!.key) : undefined;
  const target = field ?? section;
  const refresh = () => client.invalidateQueries({ queryKey: ['clinical', 'blocks'] });
  const save = async (id?: string, given?: string) => {
    if (!target) return;
    const { from: _from, ...content } = target as unknown as Record<string, unknown>;
    try {
      const block = await act<Block>('save_form_block', { id, name: given ?? name, kind: field ? 'field' : 'section', content });
      mutate((draft) => { const x = field ? findField(draft, field.key)?.field : draft.pages.find((p) => p.key === selected.section!.page)?.sections.find((s) => s.key === selected.section!.key); if (x) (x as unknown as { from: Taken }).from = { block: block.id, revision: block.revision }; });
      setName(''); message.success('Saved to the library'); void refresh();
    } catch (e) { message.error(errorText(e)); }
  };
  /** A library item as it goes into this form: its keys made unique, marked with where it came from. */
  const copyOf = (b: Block, keys: string[]) => {
    const taken = new Set(keys);
    const fresh = (f: FormField) => { const key = uniqueKey(f.key, taken); taken.add(key); return { ...structuredClone(f), key }; };
    const from = { block: b.id, revision: b.revision };
    if (b.kind === 'field') return { ...fresh(b.content as FormField), from };
    const s = b.content as FormSection;
    return { ...structuredClone(s), key: uniqueKey(s.key, def.pages.flatMap((p) => p.sections.map((x) => x.key))), fields: s.fields.map(fresh), from };
  };
  const insert = (b: Block) => mutate((draft) => {
    const keys = allFields(draft).map((f) => f.key);
    const page = draft.pages.find((p) => p.key === selected.section?.page) ?? draft.pages.at(-1)!;
    if (b.kind === 'section') page.sections.push(copyOf(b, keys) as unknown as FormSection);
    else (page.sections.find((s) => s.key === selected.section?.key) ?? page.sections.at(-1)!).fields.push(copyOf(b, keys) as unknown as FormField);
  });
  const stale = (b: Block) => [...allFields(def), ...def.pages.flatMap((p) => p.sections)].some((x) => takenFrom(x)?.block === b.id && takenFrom(x)!.revision < b.revision);
  /** The question keeps its key, so answers and rules that use it still work. */
  const pull = (b: Block) => mutate((draft) => {
    const from = { block: b.id, revision: b.revision };
    for (const page of draft.pages) {
      page.sections = page.sections.map((s) => (takenFrom(s)?.block === b.id ? { ...structuredClone(b.content as FormSection), key: s.key, from } as unknown as FormSection : s));
      for (const s of page.sections) s.fields = s.fields.map((f) => (takenFrom(f)?.block === b.id ? { ...structuredClone(b.content as FormField), key: f.key, from } as unknown as FormField : f));
    }
  });
  const mine = target ? takenFrom(target) : undefined;
  const list = (blocks.data?.blocks ?? []).filter((b) => b.kind !== 'form');
  return (
    <Drawer title="Question library" open={open} onClose={onClose} size={640} destroyOnHidden>
      {target && (
        <div className="clb-save-block">
          <Input aria-label="Name in the library" placeholder={`Name for this ${field ? 'question' : 'section'}`} maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
          <Button disabled={!name.trim()} onClick={() => void save()}>Save to library</Button>
          {mine && list.some((b) => b.id === mine.block) && <Button onClick={() => void save(mine.block, list.find((b) => b.id === mine.block)!.name)}>Update library copy</Button>}
        </div>
      )}
      <DataTable<Block> opens={null} rowKey="id" loading={blocks.isLoading} dataSource={list} pagination={false} locale={{ emptyText: 'No saved questions' }}
        columns={[
          { title: 'Name', dataIndex: 'name', render: (v: string) => <b>{v}</b> },
          { title: 'Kind', render: (_, b) => (b.kind === 'field' ? typeLabel((b.content as FormField).type) : 'Section') },
          { title: '', align: 'right', render: (_, b) => <span className="clb-block-do">
            {stale(b) && <Button size="small" onClick={() => pull(b)}>Apply library update</Button>}
            <Button size="small" onClick={() => { insert(b); message.success('Added to the form'); }}>Add</Button>
            <Button size="small" type="text" icon={<Icon name="trash" />} aria-label={`Remove ${b.name} from the library`} onClick={() => void act('remove_form_block', { id: b.id }).then(refresh).catch((e: unknown) => void message.error(errorText(e)))} />
          </span> },
        ]} />
    </Drawer>
  );
}

export function PublishModal({ open, version, needsApproval, onClose, onPublish }: { open: boolean; version: number; needsApproval: boolean; onClose: () => void; onPublish: (changeNote: string, effectiveOn: string | null) => Promise<boolean> }) {
  const [note, setNote] = useState(''); const [on, setOn] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const title = needsApproval ? 'Send for approval' : `Publish version ${version}`;
  return (
    <Modal title={title} open={open} onCancel={onClose} okText={needsApproval ? 'Send for approval' : 'Publish'} confirmLoading={busy} destroyOnHidden
      onOk={async () => { setBusy(true); const ok = await onPublish(note.trim(), on); setBusy(false); if (ok) { setNote(''); setOn(null); onClose(); } }}>
      <Form layout="vertical" component="div">
        <Form.Item label="Change note"><Input.TextArea aria-label="Change note" autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></Form.Item>
        <Form.Item label="Effective date" extra="If blank, starts today."><DateInput aria-label="Effective date" value={on ?? undefined} onChange={setOn} /></Form.Item>
      </Form>
      <p>A published version can’t be edited. Forms in progress keep their version.</p>
    </Modal>
  );
}

export function TranslatorModal({ open, formId, onClose, onDone }: { open: boolean; formId: string; onClose: () => void; onDone: (next: FormDetail) => void }) {
  const { message } = App.useApp();
  const [name, setName] = useState(''); const [busy, setBusy] = useState(false);
  return (
    <Modal title="Record translator review" open={open} onCancel={onClose} okText="Record review" confirmLoading={busy} destroyOnHidden okButtonProps={{ disabled: name.trim().length < 3 }}
      onOk={async () => { setBusy(true); try { onDone(await act<FormDetail>('record_translator_review', { form_id: formId, reviewer: name.trim() })); message.success('Review recorded'); setName(''); onClose(); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } }}>
      <Form layout="vertical" component="div"><Form.Item label="Translator who reviewed the Spanish" extra="The review applies to the current wording."><Input aria-label="Translator who reviewed the Spanish" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></Form.Item></Form>
    </Modal>
  );
}

