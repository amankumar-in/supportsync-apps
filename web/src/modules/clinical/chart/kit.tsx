// What the cards of the health record, the medicines and the orders of a member share: the quiet button of a card, a list that is cut to its newest rows, a state in the colors of its
// drop-down list, how a person is called, and what is read again after a change.
import { useQueryClient } from '@tanstack/react-query';
import { Button } from 'antd';
import { Fragment, useState, type ReactNode } from 'react';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { Rows, type RowItem } from '../../../ui/Cards';
import { Status, type Tone } from '../../../ui/Page';
import { whole } from '../../../ui/whole';
import { useRefreshClinical } from '../api';
import '../../../styles/member-health.css';

/** What the member is called: the name they go by, else the first one. */
export const calledOf = (member: RecordRow) => String(member.preferred_name || member.first_name || member._name || 'the member');

/** The one quiet control of a card, at its right. */
export const Quiet = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <Button type="link" className="mhl-quiet" onClick={onClick}>{children}</Button>;

/** The newest rows, and a button that shows all of them. Two more than its number are not worth a button. */
export function Newest({ items, label, first = 5, whole }: { items: RowItem[]; label: string; first?: number; /** Nothing is cut. */ whole?: boolean }) {
  const [all, setAll] = useState(false); const cut = !whole && !all && items.length > first + 2;
  return <><Rows label={label} items={cut ? items.slice(0, first) : items} />{cut && <Quiet onClick={() => setAll(true)}>Show all {items.length}</Quiet>}</>;
}

/** Rows that are seldom looked at (resolved, stopped, closed), behind one line that says how many there are. */
export function Past({ items, words, label }: { items: RowItem[]; /** "1 resolved". */ words: string; label: string }) {
  const [open, setOpen] = useState(false); if (!items.length) return null;
  return <div className="mhl-past"><Button type="link" className="mhl-quiet" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? `Hide ${words}` : words}</Button>{open && <Rows label={label} items={items} />}</div>;
}

const TONES: Record<string, Tone> = { red: 'bad', volcano: 'bad', gold: 'warn', orange: 'warn', green: 'good', blue: 'info', geekblue: 'info', purple: 'info' };
/** A value of a drop-down list as a state. Nothing for an empty value. */
export function Mark({ list, value, tone }: { list: string; value: unknown; tone?: Tone }) {
  const { option } = useMeta(); if (value === null || value === undefined || value === '') return null; const o = option(list, value);
  return <Status tone={tone ?? TONES[o?.color ?? ''] ?? 'none'}>{o?.label ?? String(value)}</Status>;
}

/** Whether a medicine is taken as it should be, said only when it is not. */
export const ADHERENCE: Record<string, string> = { no: 'Not taking it', sometimes: 'Takes it sometimes' };

/** What a stay is called in a sentence: "after the emergency visit". */
export const stayWord = (type: unknown) => (type === 'ed_visit' ? 'emergency visit' : ['hospital_admission', 'psychiatric_admission'].includes(String(type)) ? 'hospital stay' : 'stay');

/** A line of facts, without the empty ones. */
export const line = (...parts: unknown[]): ReactNode => { const said = parts.filter((p) => p !== null && p !== undefined && p !== false && p !== '') as ReactNode[]; return said.length ? said.map((p, i) => <Fragment key={i}><span>{whole(p)}</span>{i < said.length - 1 && '\u00a0· '}</Fragment>) : undefined; };

/** After a change: the chart, the lists that show the same rows, the orders, and the word beside the name of the place. */
export function useHealthChanged() {
  const client = useQueryClient(); const refresh = useRefreshClinical();
  return () => { refresh(); for (const key of ['case', 'orders', 'meds', 'rx']) void client.invalidateQueries({ queryKey: [key] }); };
}
