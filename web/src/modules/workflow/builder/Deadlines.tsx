// The deadlines that steps of this workflow share: how long, counted from what, whose rule it is and whether somebody confirmed it in the source's own document.
import { App, Button, Checkbox, Drawer, Dropdown, Form, Input, InputNumber } from 'antd';
import { useMemo, useState } from 'react';
import { count } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { Choose } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Nothing, Status } from '../../../ui/Page';
import { DateInput } from '../../../platform/FieldInput';
import type { ClockDef, StepDef } from '../types';
import { DaysInput, LengthFields, lengthProblem, SourceFields } from './fields';
import { makeKey, ruleWords, useEditor } from './model';

const PARTIES: Array<{ value: NonNullable<ClockDef['party']>; label: string }> = [{ value: 'agency', label: 'Agency' }, { value: 'plan', label: 'Health plan' }, { value: 'state', label: 'State' }];
const fresh = (): ClockDef => ({ key: '', name: '', amount: 30, unit: 'calendar_days', direction: 'after', anchor: { type: 'workflow_started' }, label: 'AGENCY', text: '', confirmed: true, party: 'agency' });

/** A length nobody knows yet is allowed while the deadline is not confirmed, and where it was already kept that way. */
const needsLength = (d: ClockDef, was: ClockDef) => (d.amount !== null ? d.unit !== 'attempts' : d.confirmed && !(was.key && was.confirmed && was.amount === null));
/** What is still missing. */
function clockProblem(d: ClockDef, confirming: boolean, was: ClockDef): string | null {
  if (!d.name.trim()) return 'Name is required.';
  if (needsLength(d, was) && lengthProblem(d)) return lengthProblem(d);
  if (!confirming) return null;
  if (!d.confirmationNote?.trim()) return 'Confirmation source is required.';
  return d.label !== 'AGENCY' && (!d.edition?.trim() || !d.confirmedOn) ? 'Edition and the day it was confirmed are required.' : null;
}

function DeadlinePanel({ clock, users, onClose, onRemove }: { clock: ClockDef; users: StepDef[]; onClose: () => void; onRemove: () => void }) {
  const editor = useEditor(); const { body, readOnly } = editor; const { message, modal } = App.useApp(); const creating = !clock.key;
  const [draft, setDraft] = useState<ClockDef>(clock); const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(false); const [check, setCheck] = useState(false);
  const set = (patch: Partial<ClockDef>) => { setDraft({ ...draft, ...patch }); setDirty(true); };
  // An outside rule is confirmed with the document it stands in. The agency's own rule needs no document.
  const outside = draft.label !== 'AGENCY'; const confirming = draft.confirmed && ((creating && outside) || (!creating && !clock.confirmed));
  const close = () => (dirty && !readOnly ? modal.confirm({ title: 'Discard changes?', content: 'Your changes to this deadline will be lost.', okText: 'Discard changes', cancelText: 'Keep editing', onOk: onClose }) : onClose());
  const save = async () => {
    setCheck(true); const wrong = clockProblem(draft, confirming, clock); if (wrong) { message.error(wrong); return; }
    const next: ClockDef = { ...draft, name: draft.name.trim(), key: creating ? makeKey(draft.name, body.clocks.map((c) => c.key), 'c') : draft.key };
    if (!next.confirmed || !next.confirmationNote?.trim()) delete next.confirmationNote;
    for (const key of Object.keys(next) as Array<keyof ClockDef>) if (next[key] === undefined) delete next[key];
    setBusy(true); const ok = await editor.savePart('clocks', next); setBusy(false);
    if (ok) { message.success(creating ? 'Deadline added' : 'Deadline saved'); onClose(); }
  };
  const nameless = check && !draft.name.trim(); const unproven = check && confirming && !draft.confirmationNote?.trim();
  return (
    <Drawer open size={640} className="ss-form-drawer" onClose={close} mask={{ closable: !dirty || readOnly }} title={creating ? 'Add deadline' : readOnly ? 'Deadline' : 'Edit deadline'}
      extra={!creating && !readOnly && <Dropdown trigger={['click']} menu={{ items: [{ key: 'delete', label: 'Delete deadline', danger: true, onClick: onRemove }] }}><Button type="text" icon={<Icon name="more" />} aria-label="Deadline actions" /></Dropdown>}
      footer={<div className="ss-drawer-footer">{readOnly ? <Button onClick={onClose}>Close</Button> : <><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} disabled={!creating && !dirty} onClick={() => void save()}>{creating ? 'Add deadline' : 'Save deadline'}</Button></>}</div>}>
      <Form layout="vertical" component="div" disabled={readOnly}>
        <Form.Item label="Name" required htmlFor="wfb-clock-name" validateStatus={nameless ? 'error' : undefined} help={nameless ? 'Name is required.' : undefined}><Input id="wfb-clock-name" maxLength={160} autoFocus={creating} value={draft.name} onChange={(e) => set({ name: e.target.value })} /></Form.Item>
        <LengthFields value={draft} onChange={(patch) => set(patch as Partial<ClockDef>)} skipClock={draft.key} check={check && needsLength(draft, clock)} />
        <Form.Item label="Responsible party" required><Choose label="Responsible party" value={draft.party ?? 'agency'} onChange={(party) => set({ party })} options={PARTIES} /></Form.Item>
        <SourceFields single labels={[draft.label]} onLabels={([label]) => set({ label })} confirmed={draft.confirmed} onConfirmed={(confirmed) => set({ confirmed })} />
        {draft.confirmed && (outside || confirming || draft.confirmationNote) && <Form.Item label="Confirmation source" required={confirming} htmlFor="wfb-clock-proof" extra="Document, contract section or email" validateStatus={unproven ? 'error' : undefined} help={unproven ? 'Confirmation source is required.' : undefined}><Input.TextArea id="wfb-clock-proof" autoSize={{ minRows: 1, maxRows: 4 }} maxLength={500} value={draft.confirmationNote ?? ''} onChange={(e) => set({ confirmationNote: e.target.value })} /></Form.Item>}
        {draft.confirmed && outside && <>
          <Form.Item label="Edition of the source" required={confirming} htmlFor="wfb-clock-edition"><Input id="wfb-clock-edition" maxLength={200} value={draft.edition ?? ''} onChange={(e) => set({ edition: e.target.value || undefined })} /></Form.Item>
          <Form.Item label="Confirmed on" required={confirming} htmlFor="wfb-clock-day"><DateInput id="wfb-clock-day" value={draft.confirmedOn} onChange={(confirmedOn) => set({ confirmedOn: confirmedOn ? String(confirmedOn).slice(0, 10) : undefined })} /></Form.Item>
        </>}
        <Form.Item label="Rule text from the source" htmlFor="wfb-clock-text"><Input.TextArea id="wfb-clock-text" autoSize={{ minRows: 2, maxRows: 6 }} maxLength={2000} value={draft.text} onChange={(e) => set({ text: e.target.value })} /></Form.Item>
        <Form.Item label="Remind this many days before" extra="If blank, the agency’s usual reminders are used."><DaysInput label="Remind this many days before" value={draft.leadTimes} onChange={(leadTimes) => set({ leadTimes })} /></Form.Item>
        <Form.Item label="At risk this many days before" extra="If blank, 3 days." htmlFor="wfb-clock-warn"><InputNumber id="wfb-clock-warn" min={0} max={365} precision={0} value={draft.warnDays ?? null} onChange={(n) => set({ warnDays: n ?? undefined })} /></Form.Item>
        <Form.Item label="If it falls on a non-working day" required><Choose label="If it falls on a non-working day" value={draft.roll ?? 'none'} onChange={(roll) => set({ roll })} options={[{ value: 'none', label: 'Keep the date' }, { value: 'previous_business_day', label: 'Business day before' }, { value: 'next_business_day', label: 'Business day after' }]} /></Form.Item>
        {users.length > 0 && <Form.Item label="Used by"><ul className="wfb-links">{users.map((s) => <li key={s.key}>{s.title}</li>)}</ul></Form.Item>}
      </Form>
    </Drawer>
  );
}

export function Deadlines() {
  const editor = useEditor(); const { body, readOnly } = editor; const { modal, message } = App.useApp();
  const [open, setOpen] = useState<ClockDef | null>(null); const [search, setSearch] = useState(''); const [only, setOnly] = useState<'all' | 'open'>('all');
  const usedBy = useMemo(() => {
    const map = new Map<string, StepDef[]>();
    for (const step of body.steps) for (const key of new Set([step.deadline?.clock, ...(step.deadline?.variants ?? []).map((v) => v.clock), step.clock])) if (key) map.set(key, [...(map.get(key) ?? []), step]);
    return map;
  }, [body.steps]);
  const waiting = body.clocks.filter((c) => !c.confirmed).length; const term = search.trim().toLowerCase();
  const rows = body.clocks.filter((c) => (only === 'all' || !c.confirmed) && (!term || `${c.name} ${c.text}`.toLowerCase().includes(term)));
  const remove = (clock: ClockDef) => {
    const users = usedBy.get(clock.key) ?? []; const others = [...body.clocks.filter((c) => c.anchor?.type === 'clock' && c.anchor.clock === clock.key).map((c) => c.name), ...body.phases.filter((p) => p.startTriggers?.some((t) => t.clock === clock.key)).map((p) => p.title)];
    if (users.length || others.length) { modal.info({ title: 'This deadline is in use', content: `${[users.length && count(users.length, 'step'), others.length && count(others.length, 'other deadline or phase', 'other deadlines or phases')].filter(Boolean).join(' and ')} ${users.length + others.length === 1 ? 'uses' : 'use'} “${clock.name}”: ${[...users.map((s) => s.title), ...others].slice(0, 4).map((t) => `“${t}”`).join(', ')}${users.length + others.length > 4 ? ' and others' : ''}. Choose another deadline there first.` }); return; }
    modal.confirm({ title: `Delete “${clock.name}”?`, content: 'It is removed from the draft only.', okText: 'Delete deadline', okButtonProps: { danger: true }, onOk: async () => { if (await editor.removePart('clocks', clock.key)) { message.success('Deadline deleted'); setOpen(null); } } });
  };
  return (
    <>
      <div className="ss-list-toolbar">
        <Input allowClear prefix={<Icon name="search" />} className="ss-list-search" placeholder="Search deadlines" aria-label="Search deadlines" value={search} onChange={(e) => setSearch(e.target.value)} />
        {waiting > 0 && <Checkbox checked={only === 'open'} onChange={(e) => setOnly(e.target.checked ? 'open' : 'all')}>Not confirmed ({waiting})</Checkbox>}
        <span className="ss-toolbar-spacer" />
        {!readOnly && <Button icon={<Icon name="plus" />} onClick={() => setOpen(fresh())}>Add deadline</Button>}
      </div>
      <DataTable<ClockDef> opens={{ run: setOpen }} rowKey="key" dataSource={rows} pagination={rows.length > 25 ? { pageSize: 25, showSizeChanger: false } : false} cards={['rule', 'source']}
        locale={{ emptyText: <Nothing title={term || only === 'open' ? 'No deadlines found' : 'No deadlines'} /> }}
        columns={[
          { title: 'Deadline', key: 'name', render: (_, r) => <b>{r.name}</b> },
          // How long it is, is what this list is read for: it is never put away. Without a length it says what the rule says.
          { title: 'When', key: 'rule', className: 'ls-wide', render: (_, r) => (r.amount === null || r.amount === undefined || !r.unit ? r.text || ruleWords(r, editor) : ruleWords(r, editor)) },
          // Only what is not confirmed carries a tag.
          { title: 'Source', key: 'source', render: (_, r) => (!r.confirmed || r.label === 'TV' ? <Status tone="warn">Not confirmed</Status> : `${r.label === 'LAW' ? 'Law or DHCS policy' : r.label === 'PLAN' ? 'Plan document' : 'Agency setting'}${editor.lockedClocks.includes(r.key) ? ', locked' : ''}`) },
          { title: 'Responsible party', key: 'party', render: (_, r) => PARTIES.find((p) => p.value === (r.party ?? 'agency'))!.label },
          { title: 'Used by', key: 'used', render: (_, r) => (usedBy.get(r.key)?.length ? count(usedBy.get(r.key)!.length, 'step') : <span className="l-quiet l-plain">No step</span>) },
        ]} />
      {open && <DeadlinePanel key={open.key || 'new'} clock={open} users={usedBy.get(open.key) ?? []} onClose={() => setOpen(null)} onRemove={() => remove(open)} />}
    </>
  );
}
