// Where a case begins. The starting points are read from the top: the first whose condition is met counts, and the usual one, without a condition, stands last.
import { App, Button, Drawer, Dropdown, Form, Input, Select } from 'antd';
import { useState } from 'react';
import { DataTable } from '../../../platform/DataTable';
import { Choose } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Nothing } from '../../../ui/Page';
import { cleanConditions, ConditionEditor, conditionProblem } from '../shared/ConditionEditor';
import type { WorkflowBody } from '../types';
import { useStepChoices } from './fields';
import { useEditor } from './model';

type Rule = NonNullable<WorkflowBody['start']>[number];
type Row = { rule: Rule; index: number };
const usual = (r: Rule) => !r.when?.conditions.length;

function StartPanel({ row, onClose, onSave, onRemove }: { row: { rule: Rule; index: number | null }; onClose: () => void; onSave: (rule: Rule) => Promise<boolean>; onRemove: () => void }) {
  const { body, readOnly, subject, aliases } = useEditor(); const { message, modal } = App.useApp(); const steps = useStepChoices(); const creating = row.index === null;
  const [rule, setRule] = useState<Rule>(row.rule); const [always, setAlways] = useState(!creating && usual(row.rule)); const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(false); const [check, setCheck] = useState(false);
  const set = (patch: Partial<Rule>) => { setRule({ ...rule, ...patch }); setDirty(true); }; const taken = (body.start ?? []).some((r, i) => i !== row.index && usual(r));
  const wrong = always ? (taken ? 'A default start rule already exists. Add a condition here.' : null) : usual(rule) ? 'At least one condition is required.' : conditionProblem(rule.when);
  const close = () => (dirty && !readOnly ? modal.confirm({ title: 'Discard changes?', content: 'Your changes to this start rule will be lost.', okText: 'Discard changes', cancelText: 'Keep editing', onOk: onClose }) : onClose());
  const save = async () => {
    setCheck(true); if (wrong) { message.error(wrong); return; }
    const next: Rule = {}; const when = always ? undefined : cleanConditions(rule.when); if (when) next.when = when; if (rule.skip) next.skip = true; else if (rule.step) next.step = rule.step; if (rule.note?.trim()) next.note = rule.note.trim();
    setBusy(true); const ok = await onSave(next); setBusy(false); if (ok) { message.success(creating ? 'Start rule added' : 'Start rule saved'); onClose(); }
  };
  return (
    <Drawer open size={640} className="ss-form-drawer" onClose={close} mask={{ closable: !dirty || readOnly }} title={creating ? 'Add start rule' : readOnly ? 'Start rule' : 'Edit start rule'}
      extra={!creating && !readOnly && <Dropdown trigger={['click']} menu={{ items: [{ key: 'delete', label: 'Delete start rule', danger: true, onClick: onRemove }] }}><Button type="text" icon={<Icon name="more" />} aria-label="Start rule actions" /></Dropdown>}
      footer={<div className="ss-drawer-footer">{readOnly ? <Button onClick={onClose}>Close</Button> : <><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} disabled={!creating && !dirty} onClick={() => void save()}>{creating ? 'Add start rule' : 'Save start rule'}</Button></>}</div>}>
      <Form layout="vertical" component="div" disabled={readOnly}>
        <Form.Item label="Which cases" required validateStatus={check && always && wrong ? 'error' : undefined} help={check && always ? wrong : undefined}><Choose label="Which cases" value={always ? 'all' : 'some'} onChange={(v) => { setAlways(v === 'all'); setDirty(true); }} options={[{ value: 'some', label: 'Cases with a condition' }, { value: 'all', label: 'All other cases' }]} /></Form.Item>
        {!always && <Form.Item label="Condition" required validateStatus={check && usual(rule) ? 'error' : undefined} help={check && usual(rule) ? wrong : undefined}><ConditionEditor object={subject} aliases={aliases} value={rule.when} disabled={readOnly} check={check} allowChanged={false} onChange={(when) => set({ when })} emptyText="No condition" /></Form.Item>}
        <Form.Item label="What happens" required><Choose label="What happens" value={rule.skip ? 'skip' : 'step'} onChange={(v) => set(v === 'skip' ? { skip: true, step: undefined } : { skip: undefined })} options={[{ value: 'step', label: 'The case starts at a step' }, { value: 'skip', label: 'The workflow does not start' }]} /></Form.Item>
        {!rule.skip && <Form.Item label="Step" extra={rule.step ? undefined : 'If blank, starts with the first step of the first phase.'}><Select allowClear placeholder="Step" value={rule.step} onChange={(step?: string) => set({ step })} options={steps} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>}
        <Form.Item label="Note" htmlFor="wfb-start-note"><Input.TextArea id="wfb-start-note" autoSize={{ minRows: 1, maxRows: 4 }} maxLength={500} value={rule.note ?? ''} onChange={(e) => set({ note: e.target.value })} /></Form.Item>
      </Form>
    </Drawer>
  );
}

export function Start() {
  const editor = useEditor(); const { body, readOnly, subject, words } = editor; const { modal, message } = App.useApp(); const [open, setOpen] = useState<{ rule: Rule; index: number | null } | null>(null); const rules = body.start ?? [];
  // The usual start is asked last, wherever it was added.
  const keep = (next: Rule[]) => editor.saveBody({ ...body, start: [...next.filter((r) => !usual(r)), ...next.filter(usual)] });
  const move = (index: number, by: number) => { const next = [...rules]; const [one] = next.splice(index, 1); next.splice(index + by, 0, one!); void keep(next); };
  const remove = (index: number) => modal.confirm({ title: 'Delete this starting point?', content: 'It is removed from the draft only.', okText: 'Delete start rule', okButtonProps: { danger: true }, onOk: async () => { if (await keep(rules.filter((_, i) => i !== index))) { message.success('Start rule deleted'); setOpen(null); } } });
  const first = [...body.phases].sort((a, b) => a.n - b.n)[0]; const special = rules.filter((r) => !usual(r)).length;
  const stepName = (key?: string) => { const s = body.steps.find((x) => x.key === (key ?? first?.entry[0] ?? body.steps.find((y) => y.phase === first?.key)?.key)); return s?.title ?? (key ? 'A step that no longer exists' : 'The first step'); };
  return (
    <>
      {!readOnly && <div className="ss-list-toolbar"><span className="ss-toolbar-spacer" /><Button icon={<Icon name="plus" />} onClick={() => setOpen({ index: null, rule: { when: { match: 'all', conditions: [] } } })}>Add start rule</Button></div>}
      <DataTable<Row> opens={{ run: (r) => setOpen(r) }} rowKey="index" pagination={false} dataSource={rules.map((rule, index) => ({ rule, index }))} cards={['start']} locale={{ emptyText: <Nothing title="No start rules" /> }} columns={[
        { title: 'Which cases', key: 'when', width: '45%', render: (_, { rule }) => <b>{usual(rule) ? (special ? 'All other cases' : 'All cases') : words.conditions(subject, rule.when)}</b> },
        { title: 'Starts at', key: 'start', className: 'ls-keep', width: '35%', render: (_, { rule }) => (rule.skip ? 'The workflow does not start' : stepName(rule.step)) },
        ...(rules.some((r) => r.note) ? [{ title: 'Note', key: 'note', width: '20%', render: (_: unknown, { rule }: Row) => rule.note }] : []),
        ...(readOnly ? [] : [{ key: 'actions', title: <span className="ss-sr-only">Actions</span>, width: 56, render: (_: unknown, { rule, index }: Row) => <Dropdown trigger={['click']} menu={{ items: [
          { key: 'up', label: 'Move up', disabled: usual(rule) || index === 0, onClick: () => move(index, -1) }, { key: 'down', label: 'Move down', disabled: usual(rule) || index >= special - 1, onClick: () => move(index, 1) }, { type: 'divider' }, { key: 'delete', label: 'Delete', danger: true, onClick: () => remove(index) },
        ] }}><Button type="text" icon={<Icon name="more" />} aria-label={`Actions for starting point ${index + 1}`} /></Dropdown> }]),
      ]} />
      {open && <StartPanel key={open.index ?? 'new'} row={open} onClose={() => setOpen(null)} onRemove={() => remove(open.index!)} onSave={(rule) => keep(open.index === null ? [...rules, rule] : rules.map((r, i) => (i === open.index ? rule : r)))} />}
    </>
  );
}
