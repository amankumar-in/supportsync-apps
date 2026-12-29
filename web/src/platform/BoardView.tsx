// The board: one column per stage, or per value of any other dropdown. A card says who has it, what is next and whether it has gone quiet.
// Dragging moves it; so does the menu on the card, which is how it works on a phone and with the keyboard. Precedents: HubSpot, Pipedrive.
import { Presence } from './Presence';
import { DndContext, DragOverlay, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { App, Avatar, Button, Dropdown, Select, Skeleton } from 'antd';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { formatDate, formatDollars, formatNumber } from '../lib/format';
import { useMeta } from '../lib/meta';
import { useRecords, useSaveRecord, type ListParams } from '../lib/records';
import type { FieldDef, ObjectDef, PicklistOption, RecordRow } from '../lib/types';
import { itemsOf } from '../lib/types';
import { Choose } from '../ui/Choose';
import { Icon } from '../ui/Icon';
import { Nothing } from '../ui/Page';
import { useSize } from '../ui/size';
import { FieldValue, recordPath } from './FieldValue';
import { useStageMove, useStages } from './useStageMove';
import { API_URL } from '../config';

interface Facts { cover?: string | null; last: string | null; next: { subject: string; on: string | null; overdue: boolean } | null; days_in_stage: number; quiet_days: number; stale: boolean; late?: boolean }
const NONE = '__none';
const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).filter((_, i, a) => i === 0 || i === a.length - 1).join('').toUpperCase();

function Card({ record, def, fields, facts, moves, onMove, canEdit, ghost }: { record: RecordRow; def: ObjectDef; fields: FieldDef[]; facts?: Facts; moves: PicklistOption[]; onMove: (to: PicklistOption) => void; canEdit: boolean; ghost?: boolean }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: ghost ? `ghost-${record.id}` : record.id, disabled: !canEdit || ghost }); const { meta } = useMeta();
  const owner = meta.people.find((p) => p.id === record.owner_id); const { role: _role, tabIndex: _tab, ...rest } = attributes;
  return (
    <article ref={setNodeRef} {...listeners} {...rest} className={['bd-card', isDragging && 'is-moving', ghost && 'is-ghost'].filter(Boolean).join(' ')}>
      {facts?.cover && <img className="bd-cover" src={`${API_URL}/api/documents/${facts.cover}/content`} alt="" loading="lazy" draggable={false} />}
      <header>
        <Link to={recordPath(def.key, record.id)} draggable={false}>{record._name || 'Untitled'}</Link>
        {canEdit && moves.length > 0 && <Dropdown trigger={['click']} menu={{ items: [{ key: 'to', type: 'group', label: 'Move to', children: moves.map((o) => ({ key: o.value, label: o.label, onClick: () => onMove(o) })) }] }}><Button type="text" size="small" icon={<Icon name="more" />} aria-label={`Move ${record._name ?? 'record'}`} onPointerDown={(e) => e.stopPropagation()} /></Dropdown>}
      </header>
      {fields.map((f) => (record[f.key] === null || record[f.key] === undefined || record[f.key] === '' ? null : <div key={f.key} className="bd-fact">{f.type === 'currency' ? formatDollars(record[f.key]) : <FieldValue field={f} record={record} compact />}</div>))}
      <footer>
        <span className={facts?.next?.overdue ? 'is-late' : undefined}>{facts?.next ? <>{facts.next.subject}{facts.next.on && `, ${facts.next.overdue ? 'due ' : ''}${formatDate(facts.next.on)}`}</> : facts && def.key !== 'task' ? 'Nothing planned' : ''}</span>
        {owner && <Presence userId={owner.id}><Avatar size={24} src={owner.image ?? undefined} className="bd-owner" alt={owner.name}>{initials(owner.name)}</Avatar></Presence>}
      </footer>
      {facts?.late && <p className="bd-quiet"><Icon name="late" />First response is late</p>}
      {facts?.stale && !facts.late && <p className="bd-quiet"><Icon name="late" />No activity for {facts.quiet_days} days</p>}
    </article>
  );
}

function Column({ option, count, money, folded, onFold, children }: { option: PicklistOption; count: number; money: string | null; folded: boolean; onFold: () => void; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: option.value });
  return (
    <section ref={setNodeRef} className={['bd-col', isOver && 'is-over', folded && 'is-folded'].filter(Boolean).join(' ')} aria-label={option.label}>
      <button type="button" className="bd-head" aria-expanded={!folded} onClick={onFold}><b>{option.label}</b><span className="pg-count">{count}</span><Icon name={folded ? 'right' : 'left'} size={12} label={folded ? 'Expand' : 'Collapse'} />{money && !folded && <small>{money}</small>}</button>
      {!folded && <div className="bd-cards">{children}</div>}
    </section>
  );
}

export function BoardView({ def, params, boardField, onBoardField, fields: onCards, fixed }: { /** What the page limits its list to: a process it leaves out is not offered. */ fixed?: ListParams['filters']; def: ObjectDef; params: ListParams; boardField: string; onBoardField?: (key: string) => void; /** The fields the person chose for the cards; left out, the list's first ones. */ fields?: string[] }) {
  const { picklist, can } = useMeta(); const { message } = App.useApp(); const phone = useSize() === 'phone'; const canEdit = can(`${def.key}.edit`); const store = `ss-board:${def.key}`;
  const [folded, setFolded] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(store) ?? '[]') as string[]; } catch { return []; } });
  const fold = (value: string) => { const next = folded.includes(value) ? folded.filter((x) => x !== value) : [...folded, value]; setFolded(next); localStorage.setItem(store, JSON.stringify(next)); };
  const { processField, processes: every, stagesFor } = useStages(def); const staged = boardField === def.stageField; const field = def.fields.find((f) => f.key === boardField)!;
  const only = processField && fixed?.find((f) => f.field === processField.key && Array.isArray(f.value) && (f.op === 'in' || f.op === 'not_in')); const processes = only ? every.filter((p) => (only.value as unknown[]).includes(p.value) === (only.op === 'in')) : every;
  // A record type with processes shows one at a time, each with its own stages.
  const [chosen, setChosen] = useState<string | null>(null); const process = staged && processField && every.length > 1 && processes.length ? chosen ?? processes[0]!.value : null;
  const options = staged ? stagesFor(process) : (picklist(field.picklist)?.options ?? []).filter((o) => o.active !== false);
  const { data, isLoading, error, refetch } = useRecords(def.key, { ...params, ...(process ? { match: 'and' as const, filters: [{ field: processField!.key, op: 'in' as const, value: [process] }], within: [{ filters: params.filters ?? [], match: params.match, within: params.within }] } : {}), page: 1, pageSize: 300 });
  const ids = useMemo(() => (data?.records ?? []).map((r) => r.id), [data]);
  const facts = useQuery({ queryKey: ['board-facts', def.key, ids], enabled: ids.length > 0 && Boolean(def.stageField), placeholderData: keepPreviousData, queryFn: () => api<{ cards: Record<string, Facts> }>('/api/actions/get_board_facts', { json: { object: def.key, record_ids: ids } }) });
  const { move, dialog } = useStageMove(def); const save = useSaveRecord(def.key); const [dragging, setDragging] = useState<string | null>(null); const [column, setColumn] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const put = (record: RecordRow, to: PicklistOption) => {
    if (record[boardField] === to.value) return; if (staged) { move(record, to); return; }
    save.mutate({ id: record.id, values: { [boardField]: to.value } }, { onSuccess: () => message.success(`Moved to ${to.label}`), onError: (e) => message.error(e instanceof Error ? e.message : 'Could not move the record.') });
  };
  const amount = def.fields.find((f) => f.type === 'currency'); const chance = def.fields.find((f) => f.key === 'probability');
  const cardFields = (onCards ?? def.listColumns).map((k) => def.fields.find((f) => f.key === k)).filter((f): f is FieldDef => Boolean(f) && ![boardField, def.nameField, 'number', 'next_step_date', 'next_follow_up', 'probability', 'forecast', processField?.key].includes(f!.key) && !def.nameTemplate?.includes(`{${f!.key}}`)).slice(0, onCards ? 6 : 3);
  const groupable = def.fields.filter((f) => f.type === 'picklist' && f.picklist && !f.readOnly && !f.locked && (picklist(f.picklist)?.options.length ?? 0) <= 20);
  const bar = (
    <div className="bd-bar">
      {process && processes.length > 1 && <Choose label={processField!.label} value={process} onChange={(v) => { setChosen(v); setColumn(null); }} options={processes.map((p) => ({ value: p.value, label: p.label }))} />}
      {onBoardField && groupable.length > 1 && <label className="im-inline">Columns <Select popupMatchSelectWidth={false} aria-label="Columns" value={boardField} onChange={(v) => { onBoardField(v); setColumn(null); }} showSearch={groupable.length > 7 ? { optionFilterProp: 'label' } : false} options={groupable.map((f) => ({ value: f.key, label: f.label }))} /></label>}
      {amount && data && staged && <span className="bd-sum">{(() => { const open = data.records.filter((r) => !options.find((o) => o.value === r[boardField])?.closed); const all = open.reduce((s, r) => s + Number(r[amount.key] ?? 0), 0); const weighted = open.reduce((s, r) => s + Number(r[amount.key] ?? 0) * Number(r.probability ?? 0) / 100, 0); return <>Open <b>{formatDollars(all)}</b>{chance && <> Weighted <b>{formatDollars(weighted)}</b></>}</>; })()}</span>}
    </div>
  );
  if (error) return <Nothing title="The board could not load" action={<Button onClick={() => void refetch()}>Try again</Button>} />;
  if (isLoading || !data) return <>{bar}<div className="bd">{[1, 2, 3, 4].map((n) => <section key={n} className="bd-col"><Skeleton active paragraph={{ rows: 4 }} /></section>)}</div></>;
  if (!data.records.length) return <>{bar}<Nothing title={params.q || params.filters?.length ? `No ${itemsOf(def)} found` : `No ${itemsOf(def)}`} /></>;
  const none = data.records.filter((r) => !options.some((o) => o.value === r[boardField])); const columns = none.length ? [{ value: NONE, label: 'None' } as PicklistOption, ...options] : options;
  const of = (value: string) => (value === NONE ? none : data.records.filter((r) => r[boardField] === value)); const moved = data.records.find((r) => r.id === dragging);
  const money = (value: string) => { const rows = of(value); if (!amount || !rows.length) return null; return formatDollars(rows.reduce((s, r) => s + Number(r[amount.key] ?? 0), 0)); };
  const card = (r: RecordRow, ghost = false) => <Card key={r.id} ghost={ghost} record={r} def={def} fields={cardFields} facts={facts.data?.cards[r.id]} canEdit={canEdit} moves={options.filter((o) => o.value !== r[boardField])} onMove={(o) => put(r, o)} />;
  const shown = phone ? columns.find((c) => c.value === column) ?? columns.find((c) => of(c.value).length > 0) ?? columns[0]! : null;
  return (
    <>
      {bar}
      {data.total > data.records.length && <p className="ss-quiet">First {data.records.length} of {formatNumber(data.total)}</p>}
      {shown ? (
        <div className="bd-phone">
          <Select className="ss-full" aria-label={field.label} value={shown.value} onChange={setColumn} showSearch={false} options={columns.map((c) => ({ value: c.value, label: `${c.label} (${of(c.value).length})` }))} />
          {of(shown.value).length ? <div className="bd-cards">{of(shown.value).map((r) => card(r))}</div> : <Nothing title={`No ${itemsOf(def)} in ${shown.label}`} />}
        </div>
      ) : (
        <DndContext sensors={sensors} onDragStart={(e) => setDragging(String(e.active.id))} onDragCancel={() => setDragging(null)} onDragEnd={(e: DragEndEvent) => { setDragging(null); const r = data.records.find((x) => x.id === e.active.id); const to = options.find((o) => o.value === e.over?.id); if (r && to) put(r, to); }}>
          <div className="bd">
            {columns.map((c) => <Column key={c.value} option={c} count={of(c.value).length} money={money(c.value)} folded={folded.includes(c.value)} onFold={() => fold(c.value)}>{of(c.value).map((r) => card(r))}</Column>)}
          </div>
          <DragOverlay dropAnimation={null}>{moved && card(moved, true)}</DragOverlay>
        </DndContext>
      )}
      {dialog}
    </>
  );
}
