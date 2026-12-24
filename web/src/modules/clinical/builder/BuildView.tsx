// The design surface: the palette of question kinds, the canvas of pages, sections and questions, and the settings panel.
// On wide screens the three sit side by side; on tablets and phones the palette and settings open as drawers.
import { Icon, type IconName } from '../../../ui/Icon';
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, closestCenter, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { App, Button, Drawer, Grid, Input, Tag, Typography } from 'antd';
import { MoreActions } from '../../../ui/Page';
import { useState, type ReactNode } from 'react';
import { allFields, type FormDefinition, type FormField, type FormFieldType, type FormPage, type FormSection } from '../forms-eval';
import { FIELD_TYPES, NOT_OFFERED, TYPE_GROUPS, esText, findField, findSection, flatSections, forgetField, hasSpanish, moveItem, newField, sectionId, text, typeLabel, uniqueKey } from './defs';
import { FieldProperties, PageProperties, SectionProperties, type Mutate } from './FieldProperties';

export type Selection = { kind: 'field'; key: string } | { kind: 'section'; page: string; key: string } | { kind: 'page'; key: string } | null;

const TYPE_ICONS: Partial<Record<FormFieldType, IconName>> = {
  short_text: 'edit', long_text: 'note', number: 'data', phone: 'phone', email: 'mail', address: 'place', person_name: 'person', currency: 'billing', url: 'link',
  single_choice: 'check', multi_choice: 'list', dropdown: 'down', yes_no: 'swap', scale: 'admin', matrix: 'columns', grid: 'table', rating: 'star', slider: 'admin', ranking: 'sort',
  date: 'calendar', time: 'clock', datetime: 'calendar', date_range: 'calendar', table: 'table', file: 'attach', signature: 'signature', initials: 'signature', terms: 'file',
  body_map: 'firstAid', barcode: 'tag', unique_id: 'tag', sequence: 'list', timestamp: 'history', hidden: 'hide', lookup: 'search',
  heading: 'board', instructions: 'info', image: 'view', divider: 'menu', pdf: 'file', video: 'video', rich_text: 'note', calculated: 'data', score: 'reports',
};

function PaletteItem({ type, label, hint, onAdd, disabled, draggable }: { type: FormFieldType; label: string; hint: string; onAdd: () => void; disabled?: boolean; draggable: boolean }) {
  const { setNodeRef: setDragNode, isDragging: dragging, listeners: dragListeners, attributes: dragAttributes } = useDraggable({ id: `new:${type}`, disabled: disabled || !draggable });
  return (
    <button ref={setDragNode} type="button" className={`clb-palette-item${dragging ? ' clb-dragging' : ''}`} disabled={disabled} title={hint} onClick={onAdd} {...dragListeners} {...dragAttributes} aria-roledescription={draggable ? 'Draggable question kind. Press Enter to add it.' : undefined}>
      <Icon name={TYPE_ICONS[type] ?? 'edit'} /><span>{label}</span>
    </button>
  );
}
function Palette({ onAdd, disabled, draggable }: { onAdd: (type: FormFieldType) => void; disabled?: boolean; draggable: boolean }) {
  const [q, setQ] = useState('');
  const match = FIELD_TYPES.filter((t) => !NOT_OFFERED.has(t.type)).filter((t) => !q || `${t.label} ${t.hint}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="clb-palette">
      <Input allowClear size="small" placeholder="Search field types" aria-label="Search field types" value={q} onChange={(e) => setQ(e.target.value)} />
      {TYPE_GROUPS.map((group) => {
        const items = match.filter((t) => t.group === group);
        if (!items.length) return null;
        return (
          <div key={group} className="clb-palette-group">
            <div className="clb-palette-title">{group}</div>
            {items.map((t) => <PaletteItem key={t.type} type={t.type} label={t.label} hint={t.hint} disabled={disabled} draggable={draggable} onAdd={() => onAdd(t.type)} />)}
          </div>
        );
      })}
      {!match.length && <Typography.Text type="secondary">No field types</Typography.Text>}
    </div>
  );
}

function badges(def: FormDefinition, field: FormField): ReactNode[] {
  const out: ReactNode[] = [];
  if (field.showIf || field.requiredIf) out.push(<Tag key="l" variant="outlined">Has a rule</Tag>);
  if ((def.scoring ?? []).some((s) => s.items?.some((i) => i === field.key || i.startsWith(`${field.key}.`)))) out.push(<Tag key="s" variant="outlined">Scored</Tag>);
  if (def.prefill?.some((m) => m.field === field.key)) out.push(<Tag key="p" variant="outlined">Prefilled</Tag>);
  if (def.writeback?.some((m) => m.field === field.key)) out.push(<Tag key="w" variant="outlined">Saved to record</Tag>);
  if (field.sensitive) out.push(<Tag key="x" variant="outlined">Restricted</Tag>);
  if (field.wordingPending) out.push(<Tag key="wp" variant="outlined">Wording not loaded</Tag>);
  if (hasSpanish(def) && !esText(field.label)) out.push(<Tag key="es" variant="outlined">No Spanish</Tag>);
  return out;
}

function FieldSummary({ field }: { field: FormField }) {
  if (field.options?.length) return <span className="clb-field-detail">{field.options.slice(0, 5).map((o) => text(o.label) || String(o.value)).join(' · ')}{field.options.length > 5 ? ` · +${field.options.length - 5} more` : ''}</span>;
  if (field.type === 'scale' && field.scale) return <span className="clb-field-detail">{field.scale.min} to {field.scale.max}</span>;
  if (field.type === 'table') return <span className="clb-field-detail">Each entry: {(field.columns ?? []).map((c) => text(c.label) || c.key).join(', ')}</span>;
  return null;
}

interface CardActions { select: (s: Selection) => void; move: (key: string, by: -1 | 1) => void; duplicate: (key: string) => void; remove: (key: string) => void }
function FieldCard({ def, field, selected, overId, activeId, disabled, actions, first, last }: { def: FormDefinition; field: FormField; selected: boolean; overId: string | null; activeId: string | null; disabled?: boolean; actions: CardActions; first: boolean; last: boolean }) {
  const { setNodeRef: setSortNode, setActivatorNodeRef: setHandle, isDragging: sorting, listeners: sortListeners, attributes: sortAttributes } = useSortable({ id: field.key, disabled });
  const isStatic = ['heading', 'instructions', 'image', 'divider', 'pdf'].includes(field.type);
  const dropHere = overId === field.key && activeId !== null && activeId !== field.key;
  return (
    <div ref={setSortNode} className={`clb-field${field.layout?.span === 2 ? ' clb-half' : ''}${selected ? ' clb-selected' : ''}${sorting ? ' clb-dragging' : ''}${dropHere ? ' clb-drop-before' : ''}`}>
      {!disabled && <button type="button" ref={setHandle} className="clb-handle" aria-label={`Drag to move: ${text(field.label) || field.key}`} {...sortListeners} {...sortAttributes}><Icon name="sort" /></button>}
      <button type="button" className="clb-field-main" aria-pressed={selected} onClick={() => actions.select({ kind: 'field', key: field.key })}>
        <span className="clb-field-top">{typeLabel(field.type)}</span>
        <span className={`clb-field-label${field.type === 'heading' ? ' clb-field-heading' : ''}`}>{field.number ? `${field.number}. ` : ''}{text(field.label) || <em>No label</em>}{field.required && !isStatic && <span className="clb-required" title="Required"> *</span>}</span>
        <FieldSummary field={field} />
        {badges(def, field).length > 0 && <span className="clb-badges">{badges(def, field)}</span>}
      </button>
      {!disabled && (
        <span className="clb-field-tools">
          <MoreActions label={`Question actions: ${text(field.label) || 'untitled'}`} items={[
            { key: 'up', label: 'Move up', disabled: first, onClick: () => actions.move(field.key, -1) },
            { key: 'down', label: 'Move down', disabled: last, onClick: () => actions.move(field.key, 1) },
            { key: 'copy', label: 'Make a copy', onClick: () => actions.duplicate(field.key) },
            { type: 'divider' },
            { key: 'remove', label: 'Remove', danger: true, onClick: () => actions.remove(field.key) },
          ]} />
        </span>
      )}
    </div>
  );
}

function SectionBlock({ def, page, section, selection, overId, activeId, disabled, actions, mutate, firstKey, lastKey }: { def: FormDefinition; page: FormPage; section: FormSection; selection: Selection; overId: string | null; activeId: string | null; disabled?: boolean; actions: CardActions; mutate: Mutate; firstKey?: string; lastKey?: string }) {
  const { modal } = App.useApp();
  const id = sectionId(page, section);
  const { setNodeRef: setDropNode } = useDroppable({ id, disabled });
  const index = page.sections.indexOf(section);
  const selected = selection?.kind === 'section' && selection.key === section.key && selection.page === page.key;
  const setSection = (change: (s: FormSection, p: FormPage) => void) => mutate((draft) => { const p = draft.pages.find((x) => x.key === page.key); const s = p?.sections.find((x) => x.key === section.key); if (p && s) change(s, p); });
  const remove = () => {
    const run = () => mutate((draft) => { const p = draft.pages.find((x) => x.key === page.key)!; for (const f of section.fields) forgetField(draft, f.key); p.sections = p.sections.filter((s) => s.key !== section.key); if (!p.sections.length) p.sections = [{ key: 's1', fields: [] }]; });
    if (!section.fields.length) run();
    else modal.confirm({ title: 'Remove section?', content: `${section.fields.length} question${section.fields.length === 1 ? '' : 's'} will be removed.`, okText: 'Remove', okButtonProps: { danger: true }, onOk: run });
  };
  return (
    <section className={`clb-section${selected ? ' clb-selected' : ''}`} aria-label={text(section.title) || 'Section'}>
      <div className="clb-section-head">
        <Input variant="borderless" className="clb-section-title" disabled={disabled} placeholder="Section heading" aria-label="Section heading" value={text(section.title)} onChange={(e) => setSection((s) => { s.title = typeof s.title === 'object' && s.title ? { ...s.title, en: e.target.value } : e.target.value || undefined; })} />
        {section.showIf && <Tag color="blue" variant="outlined">Has a rule</Tag>}
        {!disabled && (
          <span className="clb-field-tools">
            <MoreActions label="Section actions" items={[
              { key: 'settings', label: 'Section settings and rules', onClick: () => actions.select({ kind: 'section', page: page.key, key: section.key }) },
              { key: 'up', label: 'Move up', disabled: index === 0, onClick: () => setSection((_s, p) => moveItem(p.sections, index, index - 1)) },
              { key: 'down', label: 'Move down', disabled: index === page.sections.length - 1, onClick: () => setSection((_s, p) => moveItem(p.sections, index, index + 1)) },
              { type: 'divider' },
              { key: 'remove', label: 'Remove section', danger: true, onClick: remove },
            ]} />
          </span>
        )}
      </div>
      <SortableContext items={section.fields.map((f) => f.key)} strategy={() => null}>
        <div ref={setDropNode} className={`clb-fields${overId === id ? ' clb-drop-end' : ''}`}>
          {section.fields.map((field) => <FieldCard key={field.key} def={def} field={field} selected={selection?.kind === 'field' && selection.key === field.key} overId={overId} activeId={activeId} disabled={disabled} actions={actions} first={field.key === firstKey} last={field.key === lastKey} />)}
          {!section.fields.length && <div className="clb-empty-section">{disabled ? 'No questions in this section.' : 'Drag a kind of question here, or pick one from the list.'}</div>}
        </div>
      </SortableContext>
    </section>
  );
}

export function BuildView({ def, mutate, selection, setSelection, disabled, published }: { def: FormDefinition; mutate: Mutate; selection: Selection; setSelection: (s: Selection) => void; disabled?: boolean; published: boolean }) {
  const screens = Grid.useBreakpoint();
  const { modal, message } = App.useApp();
  const wide = Boolean(screens.xl);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const order = allFields(def).map((f) => f.key);

  /** A new question goes after the selected one, or at the end of the selected (or last) section. */
  const add = (type: FormFieldType) => {
    let added = '';
    mutate((draft) => {
      const field = newField(type, draft); added = field.key;
      const spot = selection?.kind === 'field' ? findField(draft, selection.key) : null;
      if (spot) { draft.pages[spot.page]!.sections[spot.section]!.fields.splice(spot.index + 1, 0, field); return; }
      const page = selection?.kind === 'section' || selection?.kind === 'page' ? draft.pages.find((p) => p.key === (selection.kind === 'section' ? selection.page : selection.key)) : undefined;
      const section = (selection?.kind === 'section' ? page?.sections.find((s) => s.key === selection.key) : page?.sections[page.sections.length - 1]) ?? draft.pages[draft.pages.length - 1]!.sections[draft.pages[draft.pages.length - 1]!.sections.length - 1]!;
      section.fields.push(field);
    });
    setSelection({ kind: 'field', key: added });
    setPaletteOpen(false);
    window.setTimeout(() => document.querySelector('.clb-field.clb-selected')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 60);
  };
  const actions: CardActions = {
    select: setSelection,
    move: (key, by) => mutate((draft) => {
      const spot = findField(draft, key); if (!spot) return;
      const list = draft.pages[spot.page]!.sections[spot.section]!.fields;
      const to = spot.index + by;
      if (to >= 0 && to < list.length) { moveItem(list, spot.index, to); return; }
      const sections = flatSections(draft); const at = sections.indexOf(draft.pages[spot.page]!.sections[spot.section]!);
      const next = sections[at + by]; if (!next) return;
      list.splice(spot.index, 1);
      if (by < 0) next.fields.push(spot.field); else next.fields.unshift(spot.field);
    }),
    duplicate: (key) => {
      let added = '';
      mutate((draft) => {
        const spot = findField(draft, key); if (!spot) return;
        const copy = structuredClone(spot.field); copy.key = uniqueKey(`${key}_copy`, allFields(draft).map((f) => f.key)); delete copy.number; added = copy.key;
        draft.pages[spot.page]!.sections[spot.section]!.fields.splice(spot.index + 1, 0, copy);
      });
      if (added) setSelection({ kind: 'field', key: added });
    },
    remove: (key) => {
      mutate((draft) => { const spot = findField(draft, key); if (!spot) return; draft.pages[spot.page]!.sections[spot.section]!.fields.splice(spot.index, 1); forgetField(draft, key); });
      if (selection?.kind === 'field' && selection.key === key) setSelection(null);
      message.info('Question removed. Use Undo to bring it back.');
    },
  };
  const onDragEnd = (event: DragEndEvent) => {
    const active = String(event.active.id); const over = event.over ? String(event.over.id) : null;
    setActiveId(null); setOverId(null);
    if (!over || active === over) return;
    // Dropped on the right third of a question: the two stand side by side.
    const at = event.active.rect.current.translated; const on = event.over!.rect;
    const beside = !over.startsWith('sec:') && Boolean(at) && at!.left + at!.width / 2 > on.left + on.width * 0.67 && at!.left > on.left + on.width * 0.33;
    let added = '';
    mutate((draft) => {
      const half = (f: FormField) => { f.layout = { ...(f.layout ?? {}), span: 2 }; };
      const overSection = over.startsWith('sec:') ? findSection(draft, over)?.section : undefined;
      const overSpot = overSection ? null : findField(draft, over);
      const target = overSection ?? (overSpot ? draft.pages[overSpot.page]!.sections[overSpot.section]! : undefined);
      if (!target) return;
      if (active.startsWith('new:')) {
        const field = newField(active.slice(4) as FormFieldType, draft); added = field.key;
        if (beside && overSpot) { half(field); half(overSpot.field); }
        target.fields.splice(overSpot ? overSpot.index + (beside ? 1 : 0) : target.fields.length, 0, field);
        return;
      }
      const from = findField(draft, active); if (!from) return;
      draft.pages[from.page]!.sections[from.section]!.fields.splice(from.index, 1);
      const index = overSpot ? target.fields.findIndex((f) => f.key === over) : target.fields.length;
      if (beside && index >= 0) { half(from.field); half(target.fields[index]!); }
      target.fields.splice(index < 0 ? target.fields.length : index + (beside ? 1 : 0), 0, from.field);
    });
    if (added) setSelection({ kind: 'field', key: added });
  };
  const addPage = () => { let key = ''; mutate((draft) => { key = uniqueKey(`p${draft.pages.length + 1}`, draft.pages.map((p) => p.key)); draft.pages.push({ key, title: `Page ${draft.pages.length + 1}`, sections: [{ key: 's1', fields: [] }] }); }); setSelection({ kind: 'page', key }); };
  const removePage = (page: FormPage) => {
    const count = page.sections.reduce((n, s) => n + s.fields.length, 0);
    const run = () => { mutate((draft) => { for (const s of page.sections) for (const f of s.fields) forgetField(draft, f.key); draft.pages = draft.pages.filter((p) => p.key !== page.key); draft.skips = draft.skips?.filter((s) => s.target !== page.key && s.fromPage !== page.key); }); setSelection(null); };
    if (!count) run(); else modal.confirm({ title: 'Remove page?', content: `${count} question${count === 1 ? '' : 's'} will be removed.`, okText: 'Remove', okButtonProps: { danger: true }, onOk: run });
  };

  // With nothing picked, a wide screen shows the first question rather than an empty column.
  const shown: Selection = selection ?? (wide && order[0] ? { kind: 'field', key: order[0] } : null);
  const selectedField = shown?.kind === 'field' ? findField(def, shown.key) : null;
  const selectedPage = shown?.kind === 'page' ? def.pages.find((p) => p.key === shown.key) : shown?.kind === 'section' ? def.pages.find((p) => p.key === shown.page) : undefined;
  const selectedSection = shown?.kind === 'section' ? selectedPage?.sections.find((s) => s.key === shown.key) : undefined;
  const hasSelection = Boolean(selectedField || (shown?.kind === 'page' && selectedPage) || selectedSection);
  const panel = selectedField ? <FieldProperties def={def} fieldKey={selectedField.field.key} mutate={mutate} disabled={disabled} published={published} onRenamed={(key) => setSelection({ kind: 'field', key })} />
    : selectedSection && selectedPage ? <SectionProperties def={def} page={selectedPage} section={selectedSection} mutate={mutate} disabled={disabled} />
      : shown?.kind === 'page' && selectedPage ? <PageProperties def={def} page={selectedPage} mutate={mutate} disabled={disabled} />
        : null;
  const activeLabel = activeId ? (activeId.startsWith('new:') ? typeLabel(activeId.slice(4)) : text(findField(def, activeId)?.field.label) || activeId) : '';

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={(e) => setActiveId(String(e.active.id))} onDragOver={(e) => setOverId(e.over ? String(e.over.id) : null)} onDragCancel={() => { setActiveId(null); setOverId(null); }} onDragEnd={onDragEnd}>
      <div className={`clb-build${wide ? ' clb-build-wide' : ''}`}>
        {wide && !disabled && <aside className="clb-pane clb-pane-palette" aria-label="Field types"><Typography.Text strong>Field types</Typography.Text><Palette onAdd={add} draggable /></aside>}
        <div className="clb-canvas" aria-label="Form">
          {!wide && !disabled && <Button type="primary" icon={<Icon name="plus" />} className="clb-add-floating" onClick={() => setPaletteOpen(true)}>Add question</Button>}
          {def.pages.map((page, index) => (
            <div key={page.key} className={`clb-page${shown?.kind === 'page' && shown.key === page.key ? ' clb-selected' : ''}`}>
              <div className="clb-page-head">
                <Tag variant="outlined">Page {index + 1} of {def.pages.length}</Tag>
                <Input variant="borderless" className="clb-page-title" disabled={disabled} placeholder="Page title" aria-label={`Title of page ${index + 1}`} value={text(page.title)} onChange={(e) => mutate((draft) => { const p = draft.pages.find((x) => x.key === page.key)!; p.title = typeof p.title === 'object' && p.title ? { ...p.title, en: e.target.value } : e.target.value || undefined; })} />
                {page.showIf && <Tag color="blue" variant="outlined">Has a rule</Tag>}
                {!disabled && (
                  <span className="clb-field-tools">
                    <MoreActions label={`Page ${index + 1} actions`} items={[
                      { key: 'settings', label: 'Page settings and rules', onClick: () => setSelection({ kind: 'page', key: page.key }) },
                      { key: 'up', label: 'Move up', disabled: index === 0, onClick: () => mutate((draft) => moveItem(draft.pages, index, index - 1)) },
                      { key: 'down', label: 'Move down', disabled: index === def.pages.length - 1, onClick: () => mutate((draft) => moveItem(draft.pages, index, index + 1)) },
                      { type: 'divider' },
                      { key: 'remove', label: 'Remove page', danger: true, disabled: def.pages.length === 1, onClick: () => removePage(page) },
                    ]} />
                  </span>
                )}
              </div>
              {page.sections.map((section) => <SectionBlock key={section.key} def={def} page={page} section={section} selection={shown} overId={overId} activeId={activeId} disabled={disabled} actions={actions} mutate={mutate} firstKey={order[0]} lastKey={order[order.length - 1]} />)}
              {!disabled && <Button type="dashed" size="small" icon={<Icon name="plus" />} onClick={() => mutate((draft) => { const p = draft.pages.find((x) => x.key === page.key)!; p.sections.push({ key: uniqueKey(`s${p.sections.length + 1}`, p.sections.map((s) => s.key)), fields: [] }); })}>Add section</Button>}
            </div>
          ))}
          {!disabled && <Button type="dashed" block icon={<Icon name="plus" />} onClick={addPage}>Add a page</Button>}
        </div>
        {wide && <aside className="clb-pane clb-pane-props" aria-label="Settings">{panel}</aside>}
      </div>
      <DragOverlay dropAnimation={null}>{activeId ? <div className="clb-drag-ghost">{activeLabel}</div> : null}</DragOverlay>
      {!wide && (
        <>
          <Drawer title="Add question" placement="left" size={320} open={paletteOpen} onClose={() => setPaletteOpen(false)}><Palette onAdd={add} disabled={disabled} draggable={false} /></Drawer>
          <Drawer title="Settings" placement="right" size={screens.md ? 480 : 'large'} className="clb-props-drawer" open={hasSelection} onClose={() => setSelection(null)} mask={!screens.md} destroyOnHidden>{panel}</Drawer>
        </>
      )}
    </DndContext>
  );
}
