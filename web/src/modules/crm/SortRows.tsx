// Rows in an order of their own: drag one, or move it with the keyboard. A row opens what it stands for.
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { HolderOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import type { ReactNode } from 'react';
import { Icon } from '../../ui/Icon';

export interface SortRow { key: string; name: string; title?: ReactNode; facts: ReactNode[]; onOpen?: () => void; onRemove?: () => void; /** What else can be done with the row. */ menu?: ReactNode }

function Row({ row, editable }: { row: SortRow; editable: boolean }) {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: row.key, disabled: !editable });
  const words = <><b>{row.title ?? row.name}</b><span>{row.facts.filter(Boolean).map((f, i) => <span key={i}>{i > 0 && ' · '}{f}</span>)}</span></>;
  return (
    // The position while it is dragged is worked out by the drag library, so it can only stand here.
    <li ref={(node) => { setNodeRef(node); if (node) { node.style.transform = CSS.Translate.toString(transform) ?? ''; node.style.transition = transition ?? ''; } }} className={isDragging ? 'is-dragging' : undefined}>
      {editable && <button type="button" ref={setActivatorNodeRef} className="crm-q-move" aria-label={`Move ${row.name}`} {...attributes} {...listeners}><HolderOutlined /></button>}
      {row.onOpen ? <button type="button" className="crm-q-open" disabled={!editable} onClick={row.onOpen}>{words}</button> : <div className="crm-q-open">{words}</div>}
      {editable && row.onRemove && <Button type="text" icon={<Icon name="close" />} aria-label={`Remove ${row.name}`} onClick={row.onRemove} />}
      {editable && row.menu}
    </li>
  );
}

/** `onOrder` gets the keys in their new order. */
export function SortRows({ rows, editable = true, first, onOrder }: { rows: SortRow[]; editable?: boolean; first?: ReactNode; onOrder: (keys: string[]) => void }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })); const keys = rows.map((r) => r.key);
  const drop = ({ active, over }: DragEndEvent) => { if (over && active.id !== over.id) onOrder(arrayMove(keys, keys.indexOf(String(active.id)), keys.indexOf(String(over.id)))); };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={drop}>
      <SortableContext items={keys} strategy={verticalListSortingStrategy}><ol className="crm-q">{first}{rows.map((r) => <Row key={r.key} row={r} editable={editable} />)}</ol></SortableContext>
    </DndContext>
  );
}
