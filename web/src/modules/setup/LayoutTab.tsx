// The page of a record type: its sections, the fields in each, and what is on no page. Precedent: Salesforce page layout editor (drag a field to its place) with the
// draft and publishing of its app builder. Everything a drag does is also in the field's menu and works with the keyboard.
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, closestCenter, pointerWithin, useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent, type DragOverEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { App, Button, Dropdown, Form, Input, Modal, Select, Space, Switch } from 'antd';
import { useEffect, useState } from 'react';
import { act } from '../../lib/act';
import { ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { SectionDef } from '../../lib/types';
import { Icon } from '../../ui/Icon';
import { MoreActions, Notice, Status } from '../../ui/Page';
import { TYPE_LABEL, type FieldsData, type SetupField } from './field-model';

export interface RecordTypeData {
  key: string; standard: Look; now: Look; changed: string[]; version: number; changed_by: string | null; page: { version: number; changed_by: string | null };
  draft: { sections: SectionDef[]; saved_at: string; saved_by: string | null; outdated: boolean } | null; roles: RolePage[];
}
/** The page as one role has it, where it has its own. */
type RolePage = { role_id: string; sections: SectionDef[]; version: number };
interface Look { label: string; plural: string; sections: SectionDef[]; listColumns: string[] }
const OFF = 'off-page';
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function LayoutTab({ data, fields, reload, onDirty }: { data: RecordTypeData; fields: FieldsData; reload: () => Promise<unknown>; onDirty: (dirty: boolean) => void }) {
  const { meta, refresh } = useMeta(); const { message, modal } = App.useApp(); const [role, setRole] = useState<string | null>(null); const own = data.roles.find((r) => r.role_id === role); const roleName = meta.roles.find((r) => r.id === role)?.name;
  const start = role ? (own?.sections ?? data.now.sections) : (data.draft?.sections ?? data.now.sections); const [sections, setSections] = useState(start); const [busy, setBusy] = useState(''); const [dragged, setDragged] = useState<string | null>(null); const [named, setNamed] = useState<SectionDef | null>(null); const [problem, setProblem] = useState<string | null>(null); const [q, setQ] = useState('');
  const dirty = !same(sections, start); useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]); useEffect(() => { setSections(start); }, [data, role]); // eslint-disable-line react-hooks/exhaustive-deps
  const usable = fields.fields.filter((f) => f.state !== 'deleted'); const of = new Map(usable.map((f) => [f.key, f])); const placed = new Set(sections.flatMap((s) => s.fields)); const rest = usable.filter((f) => !placed.has(f.key) && f.shown).map((f) => f.key); const label = (key: string) => of.get(key)?.label ?? sections.find((s) => `section:${s.key}` === key)?.label ?? key;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const home = (id: string, list = sections) => (id.startsWith('box:') ? id.slice(4) : list.find((s) => s.fields.includes(id))?.key ?? (rest.includes(id) || id === OFF ? OFF : null));
  /** Puts a field before another one, or last in its new section. */
  const place = (key: string, to: string, before?: string | null) => (to === OFF && of.get(key)?.required ? undefined : setSections((all) => all.map((s) => { const f = s.fields.filter((x) => x !== key); if (s.key !== to) return f.length === s.fields.length ? s : { ...s, fields: f }; const i = before ? f.indexOf(before) : -1; return { ...s, fields: i < 0 ? [...f, key] : [...f.slice(0, i), key, ...f.slice(i)] }; })));
  const near: CollisionDetection = (args) => { const wanted = String(args.active.id).startsWith('section:'); const own = args.droppableContainers.filter((c) => String(c.id).startsWith('section:') === wanted); const a = { ...args, droppableContainers: own }; if (wanted) return closestCenter(a); const hit = pointerWithin(a); const field = hit.filter((h) => !String(h.id).startsWith('box:')); return field.length ? field : hit.length ? hit : closestCenter(a); };
  const over = ({ active, over: at }: DragOverEvent) => { if (!at) return; const id = String(active.id); if (id.startsWith('section:')) return; const from = home(id); const to = home(String(at.id)); if (to && from !== to) place(id, to, String(at.id).startsWith('box:') ? null : String(at.id)); };
  const drop = ({ active, over: at }: DragEndEvent) => {
    setDragged(null); if (!at || active.id === at.id) return; const a = String(active.id); const b = String(at.id);
    if (a.startsWith('section:')) return setSections((all) => arrayMove(all, all.findIndex((s) => `section:${s.key}` === a), all.findIndex((s) => `section:${s.key}` === b)));
    setSections((all) => all.map((s) => (s.fields.includes(a) && s.fields.includes(b) ? { ...s, fields: arrayMove(s.fields, s.fields.indexOf(a), s.fields.indexOf(b)) } : s)));
  };
  const run = async (what: string, work: () => Promise<unknown>, said: string) => { setBusy(what); setProblem(null); try { await work(); await Promise.all([reload(), refresh()]); message.success(said); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(''); } };
  const object = data.key; const keep = () => act('save_layout_draft', { object, sections, seen: data.draft?.saved_at ?? null });
  const publish = async () => {
    setBusy('publish'); setProblem(null);
    try { if (dirty || !data.draft) await keep(); await act('publish_layout_draft', { object }); await Promise.all([reload(), refresh()]); message.success('Page published'); } catch (e) {
      await reload(); if (e instanceof ApiError && e.status === 409 && /Publishing replaces/.test(e.message)) modal.confirm({ title: 'Replace the page in use?', content: e.message, okText: 'Publish', onOk: () => run('publish', () => act('publish_layout_draft', { object, anyway: true }), 'Page published') }); else setProblem(e instanceof Error ? e.message : 'Could not publish.');
    } finally { setBusy(''); }
  };
  const edit = (key: string, part: Partial<SectionDef>) => setSections((all) => all.map((s) => (s.key === key ? { ...s, ...part } : s))); const step = (list: string[], key: string, by: number) => arrayMove(list, list.indexOf(key), list.indexOf(key) + by);
  /** A mark stands with its field and goes with it to another section. */
  const marked = (k: 'required' | 'locked', key: string) => (role ? data.now.sections : sections).some((s) => s[k]?.includes(key));
  const forRole = (next: string | null) => (dirty ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: () => setRole(next) }) : setRole(next));
  const saveRole = (next: SectionDef[] | null, said: string) => run(next ? 'publish' : 'everyone', () => act('change_role_layout', { object, role_id: role, sections: next, version: own?.version ?? null }), said);
  const mark = (k: 'required' | 'locked', key: string) => { const on = !marked(k, key); setSections((all) => all.map((s) => { const { [k]: had, ...rest } = s; const next = [...(had ?? []).filter((f) => f !== key), ...(on && s.fields.includes(key) ? [key] : [])]; return next.length ? { ...rest, [k]: next } : rest; })); };
  const fixed = (key: string) => { const f = of.get(key); return !f || f.set_by_product || Boolean(f.settings.formula ?? f.settings.rollup ?? f.settings.numbering); };
  const removeSection = (s: SectionDef) => setSections((all) => all.filter((x) => x.key !== s.key));
  const fieldItems = (s: SectionDef | null, key: string) => [
    ...(s ? [{ key: 'up', label: 'Move up', disabled: s.fields[0] === key, onClick: () => edit(s.key, { fields: step(s.fields, key, -1) }) }, { key: 'down', label: 'Move down', disabled: s.fields.at(-1) === key, onClick: () => edit(s.key, { fields: step(s.fields, key, 1) }) }] : []),
    { key: 'to', label: s ? 'Move to' : 'Add to', children: sections.filter((x) => x.key !== s?.key).map((x) => ({ key: `to:${x.key}`, label: x.label, onClick: () => place(key, x.key) })) },
    ...(s && !role && !fixed(key) ? [{ type: 'divider' as const }, { key: 'required', label: marked('required', key) ? 'Make optional' : 'Make required', disabled: Boolean(of.get(key)?.required) || marked('locked', key), onClick: () => mark('required', key) }, { key: 'locked', label: marked('locked', key) ? 'Allow changes' : 'Make read-only', disabled: marked('required', key), onClick: () => mark('locked', key) }] : []),
    ...(s ? [{ type: 'divider' as const }, { key: 'off', label: 'Remove from page', disabled: Boolean(of.get(key)?.required), onClick: () => edit(s.key, { fields: s.fields.filter((f) => f !== key) }) }] : []),
  ];
  const found = rest.filter((k) => label(k).toLowerCase().includes(q.trim().toLowerCase()));
  return <>
    <Notice of={[problem && { tone: 'bad', title: problem }, !role && data.draft?.outdated && { tone: 'warn', title: 'The page changed after this draft was started', why: `${data.page.changed_by ?? 'Someone'} changed it. Publishing the draft replaces that change.` }]} />
    <div className="ss-list-toolbar">
      <Select aria-label="Page for" popupMatchSelectWidth={false} showSearch={{ optionFilterProp: 'label' }} value={role ?? ''} onChange={(v) => forRole(v || null)}
        options={[{ value: '', label: 'Everyone’s page' }, ...meta.roles.map((r) => ({ value: r.id, label: data.roles.some((x) => x.role_id === r.id) ? `${r.name} (own page)` : r.name }))]} />
      {!role && data.draft ? <span className="l-quiet l-small"><Status tone="info">Draft</Status> {data.draft.saved_by}, {formatDateTime(data.draft.saved_at)}</span> : dirty ? <span className="l-quiet l-small">Not saved</span> : null}<span className="ss-toolbar-spacer" />
      {role ? <>
        <MoreActions items={[{ key: 'undo', label: 'Undo changes', disabled: !dirty, onClick: () => setSections(start) }, ...(own ? [{ key: 'everyone', label: 'Use everyone’s page', onClick: () => modal.confirm({ title: `Give ${roleName} everyone’s page?`, content: 'The role’s own arrangement is removed. It stays in the setup history.', okText: 'Use everyone’s page', onOk: () => saveRole(null, 'The role has everyone’s page') }) }] : [])]} />
        <Button type="primary" loading={busy === 'publish'} disabled={!dirty} onClick={() => void saveRole(sections, `Page saved for ${roleName}`)}>Save for this role</Button>
      </> : <><MoreActions items={[
        { key: 'undo', label: 'Undo changes', disabled: !dirty, onClick: () => setSections(start) },
        ...(data.draft ? [{ key: 'discard', label: 'Discard draft', onClick: () => modal.confirm({ title: 'Discard this draft?', content: 'The page in use stays as it is.', okText: 'Discard', okButtonProps: { danger: true }, onOk: () => run('discard', () => act('discard_layout_draft', { object }), 'Draft discarded') }) }] : []),
        { key: 'standard', label: 'Start from the standard page', disabled: same(sections, data.standard.sections), onClick: () => setSections(data.standard.sections) },
      ]}><Button data-saves loading={busy === 'draft'} disabled={!dirty} onClick={() => void run('draft', keep, 'Draft saved')}>Save draft</Button></MoreActions>
      <Button type="primary" loading={busy === 'publish'} disabled={!dirty && !data.draft} onClick={() => void publish()}>Publish</Button></>}
    </div>
    <DndContext sensors={sensors} collisionDetection={near} onDragStart={(e) => setDragged(String(e.active.id))} onDragOver={over} onDragEnd={drop} onDragCancel={() => setDragged(null)} accessibility={{ announcements: { onDragStart: ({ active }) => `${label(String(active.id))} picked up.`, onDragOver: ({ active, over: at }) => (at ? `${label(String(active.id))} is over ${label(String(at.id))}.` : ''), onDragEnd: ({ active }) => `${label(String(active.id))} dropped.`, onDragCancel: ({ active }) => `${label(String(active.id))} put back.` } }}>
      <div className="fs-layout">
        <div className="fs-page l-grid l-g16 l-left">
          <SortableContext items={sections.map((s) => `section:${s.key}`)} strategy={verticalListSortingStrategy}>
            {sections.map((s, i) => <Box key={s.key} section={s} short={Boolean(dragged?.startsWith('section:'))} menu={[
              { key: 'edit', label: 'Section settings', onClick: () => setNamed(s) }, { key: 'up', label: 'Move up', disabled: !i, onClick: () => setSections(arrayMove(sections, i, i - 1)) }, { key: 'down', label: 'Move down', disabled: i === sections.length - 1, onClick: () => setSections(arrayMove(sections, i, i + 1)) },
              { type: 'divider' }, { key: 'remove', label: 'Remove section', danger: true, disabled: sections.length === 1, onClick: () => removeSection(s) },
            ]}><SortableContext items={s.fields} strategy={rectSortingStrategy}>{s.fields.filter((k) => of.has(k)).map((k) => <Tile key={k} id={k} field={of.get(k)!} required={marked('required', k)} locked={marked('locked', k)} items={fieldItems(s, k)} />)}</SortableContext></Box>)}
          </SortableContext>
          <Button icon={<Icon name="plus" />} onClick={() => setNamed({ key: `s_${Date.now().toString(36)}`, label: '', columns: 2, fields: [] })}>Add section</Button>
        </div>
        <Off count={rest.length}><Input.Search allowClear size="small" placeholder="Search" aria-label="Search fields not on the page" value={q} onChange={(e) => setQ(e.target.value)} />
          <SortableContext items={found} strategy={verticalListSortingStrategy}>{found.map((k) => <Tile key={k} id={k} field={of.get(k)!} items={fieldItems(null, k)} />)}</SortableContext>{!found.length && <p className="fs-none">{rest.length ? 'No match' : 'Every field is on the page'}</p>}</Off>
      </div>
      <DragOverlay dropAnimation={null}>{dragged && <div className="fs-tile is-held"><Icon name="drag" /><span>{label(dragged)}</span></div>}</DragOverlay>
    </DndContext>
    {named && <SectionDialog section={named} onClose={() => setNamed(null)} onSave={(s) => { setSections((all) => (all.some((x) => x.key === s.key) ? all.map((x) => (x.key === s.key ? { ...x, ...s } : x)) : [...all, s])); setNamed(null); }} />}
  </>;
}

type Items = NonNullable<React.ComponentProps<typeof Dropdown>['menu']>['items'];
const move = (node: HTMLElement | null, transform: Parameters<typeof CSS.Translate.toString>[0], transition?: string) => { if (node) { node.style.transform = CSS.Translate.toString(transform) ?? ''; node.style.transition = transition ?? ''; } };
function Tile({ id, field, items, required, locked }: { id: string; field: SetupField; items: Items; required?: boolean; locked?: boolean }) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id });
  return <div ref={(n) => { setNodeRef(n); move(n, transform, transition); }} className={`fs-tile${isDragging ? ' is-gone' : ''}${field.shown ? '' : ' is-off'}`}>
    <button type="button" ref={setActivatorNodeRef} className="fs-grip" aria-label={`Move ${field.label}`} {...attributes} {...listeners}><Icon name="drag" /><span><b>{field.label}{(field.required || required) && <i aria-hidden> *</i>}</b><small>{TYPE_LABEL[field.type]}{required && ', required'}{locked && ', read-only'}{field.shown ? '' : ', inactive'}</small></span></button>
    <Dropdown trigger={['click']} menu={{ items }}><Button type="text" size="small" icon={<Icon name="more" />} aria-label={`More actions for ${field.label}`} /></Dropdown>
  </div>;
}
function Box({ section, menu, short, children }: { section: SectionDef; menu: Items; short: boolean; children: React.ReactNode }) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: `section:${section.key}` }); const { setNodeRef: box, isOver } = useDroppable({ id: `box:${section.key}` });
  return <section ref={(n) => { setNodeRef(n); move(n, transform, transition); }} className={`fs-box${isDragging ? ' is-gone' : ''}`} aria-label={section.label}>
    <header><button type="button" ref={setActivatorNodeRef} className="fs-grip" aria-label={`Move section ${section.label}`} {...attributes} {...listeners}><Icon name="drag" /><b>{section.label}</b></button>{section.collapsed && <small>Collapsed by default</small>}<Dropdown trigger={['click']} menu={{ items: menu }}><Button type="text" size="small" icon={<Icon name="more" />} aria-label={`More actions for section ${section.label}`} /></Dropdown></header>
    {!short && <div ref={box} className={`fs-fields is-${section.columns ?? 2}${isOver ? ' is-over' : ''}`}>{children}{!section.fields.length && <p className="fs-none">No fields</p>}</div>}
  </section>;
}
function Off({ count, children }: { count: number; children: React.ReactNode }) {
  const { setNodeRef } = useDroppable({ id: `box:${OFF}` }); return <aside ref={setNodeRef} className="fs-off" aria-label="Not on the page"><h2>Not on the page ({count})</h2>{children}</aside>;
}
function SectionDialog({ section, onClose, onSave }: { section: SectionDef; onClose: () => void; onSave: (s: SectionDef) => void }) {
  const [form] = Form.useForm<{ label: string; columns: SectionDef['columns']; collapsed: boolean }>();
  return <Modal open title={section.label || 'New section'} okText={section.label ? 'Save' : 'Add section'} onCancel={onClose} onOk={() => void form.validateFields().then((v) => onSave({ ...section, ...v, label: v.label.trim() }), () => undefined)}>
    <Form form={form} layout="vertical" initialValues={{ columns: 2, collapsed: false, ...section }}><Form.Item name="label" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={80} autoFocus /></Form.Item><Form.Item name="columns" label="Columns"><Select options={[1, 2, 3, 4].map((n) => ({ value: n, label: String(n) }))} /></Form.Item><Space><Form.Item name="collapsed" valuePropName="checked" noStyle><Switch id="fs-closed" /></Form.Item><label htmlFor="fs-closed">Collapsed by default</label></Space></Form>
  </Modal>;
}
