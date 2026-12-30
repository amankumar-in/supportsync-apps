// Building blocks shared by the calendar settings and working hours screens.
import { Stopped } from '../../../platform/Stopped';
import { CheckCircleFilled, CloseCircleFilled, LoadingOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { App, Empty, Input, InputNumber, Skeleton, Switch } from 'antd';
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { BOOT_KEY, errorText } from '../api';
import { cx } from '../dyncss';
import { Section as PageSection } from '../../../ui/Page';
import { GroupsEdit, Shown, useReading } from '../../../ui/reading';
import { clock, type TimeFormat } from '../time';
import type { Bootstrap, CalendarInfo, HoursBlock, Level, WeekHours } from '../types';

// ----- "Saved" feedback: every change is sent at once and the header says so quietly -----
type SaveState = 'idle' | 'saving' | 'saved' | 'failed';
interface SavedApi { state: SaveState; track: <T>(work: Promise<T>, done?: string) => Promise<T | undefined> }
const SavedContext = createContext<SavedApi | null>(null);

export function SavedProvider({ children }: { children: ReactNode }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const [state, setState] = useState<SaveState>('idle');
  const running = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const track = useCallback(async <T,>(work: Promise<T>): Promise<T | undefined> => {
    running.current += 1;
    window.clearTimeout(timer.current);
    setState('saving');
    try {
      const result = await work;
      running.current -= 1;
      if (!running.current) { setState('saved'); timer.current = window.setTimeout(() => setState('idle'), 4000); }
      return result;
    } catch (error) {
      running.current -= 1;
      setState('failed');
      void message.error(errorText(error));
      // Put the screen back to what the server really has.
      void client.invalidateQueries({ queryKey: BOOT_KEY });
      return undefined;
    }
  }, [message, client]);
  const value = useMemo(() => ({ state, track }), [state, track]);
  // A page of settings: its groups read as text first, each with its own Edit.
  return <SavedContext.Provider value={value}><GroupsEdit value>{children}</GroupsEdit></SavedContext.Provider>;
}

/** Sends a change and reports the outcome. Works on the settings page (quiet badge) and anywhere else (short toast). */
export function useTrack(): SavedApi['track'] {
  const context = useContext(SavedContext);
  const { message } = App.useApp();
  const client = useQueryClient();
  const loose = useCallback(async <T,>(work: Promise<T>, done = 'Saved'): Promise<T | undefined> => {
    try { const result = await work; void message.open({ key: 'cals-saved', type: 'success', content: done, duration: 1.5 }); return result; }
    catch (error) { void message.error(errorText(error)); void client.invalidateQueries({ queryKey: BOOT_KEY }); return undefined; }
  }, [message, client]);
  return context?.track ?? loose;
}

export function SavedBadge() {
  const state = useContext(SavedContext)?.state ?? 'idle';
  const text = state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : state === 'failed' ? 'Not saved' : '';
  return (
    <span className={cx('cals-saved', `is-${state}`)} role="status" aria-live="polite">
      {state === 'saving' ? <LoadingOutlined /> : state === 'saved' ? <CheckCircleFilled /> : state === 'failed' ? <CloseCircleFilled /> : null}
      {text}
    </span>
  );
}

/** Reloads the calendar start-up data (calendars, appointment types, rooms…). */
export function useReloadBoot() {
  const client = useQueryClient();
  return useCallback(() => client.invalidateQueries({ queryKey: BOOT_KEY }), [client]);
}
/** Changes one calendar on screen at once, before the server answers. */
export function usePatchCalendarLocally() {
  const client = useQueryClient();
  return useCallback((id: string, patch: Partial<CalendarInfo>) => {
    client.setQueryData<Bootstrap>(BOOT_KEY, (old) => (old ? { ...old, calendars: old.calendars.map((c) => (c.id === id ? { ...c, ...patch } : c)) } : old));
  }, [client]);
}

// ----- Layout pieces -----
/** A group of settings: the shared section with a line of explanation. Inside a page of settings it reads as text first and has its "Edit" (ui/reading.tsx); `flush` holds a list with buttons of its own and is never read-only. */
export function Section({ title, description, extra, children, flush, edits }: { title: string; description?: ReactNode; extra?: ReactNode; children?: ReactNode; flush?: boolean; edits?: boolean }) {
  return (
    <PageSection title={title} extra={extra} edits={flush ? false : edits} className="cals-section">
      {description && <p className="cals-section-desc">{description}</p>}
      {children !== undefined && <div className={flush ? 'cals-section-flush' : 'cals-section-body'}>{children}</div>}
    </PageSection>
  );
}

/** One setting: its name and explanation on the left, the control on the right (below it on a phone). */
export function Row({ label, help, htmlFor, children, top, stack, kind, shown, open, fixed }: { /** This person may not change it. */ fixed?: boolean; label: ReactNode; help?: ReactNode; htmlFor?: string; children: ReactNode; top?: boolean; stack?: boolean; kind?: 'switch'; /** The value as words, while the group is read. */ shown?: ReactNode; /** Holds a link or a button, no setting: stays usable while the group is read. */ open?: boolean }) {
  const reading = useReading() && !open;
  // Several boxes that are all empty say "Not set" once, not once for each box with the words between them.
  const parts = useRef<HTMLSpanElement>(null); const [blank, setBlank] = useState(false);
  useLayoutEffect(() => { const all = reading && parts.current ? [...parts.current.querySelectorAll('[data-shown]')] : []; setBlank(all.length > 1 && all.every((x) => x.hasAttribute('data-empty'))); }, [reading, children]);
  return (
    <div className={cx('cals-row', top && 'cals-row-top', stack && 'cals-row-stack', kind === 'switch' && 'cals-row-switch')}>
      <div className="cals-row-text">
        <label className="cals-row-label" htmlFor={htmlFor}>{label}</label>
        {help && <div className="cals-row-help">{help}</div>}
      </div>
      {reading && shown !== undefined ? <div className="cals-row-control"><Shown fixed={fixed}>{shown}</Shown></div> : <div className="cals-row-control">{blank && <Shown empty>Not set</Shown>}<span className="cals-row-parts" ref={parts} hidden={blank}>{children}</span></div>}
    </div>
  );
}
export function SwitchRow({ label, help, checked, onChange, disabled }: { label: string; help?: ReactNode; checked: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return <Row label={label} help={help} htmlFor={id} kind="switch" shown={checked ? 'On' : 'Off'} fixed={disabled}><Switch id={id} checked={checked} onChange={onChange} disabled={disabled} /></Row>;
}

/** A text box that saves when the person leaves it or presses Enter. */
export function SaveOnBlurInput({ value, onSave, id, maxLength, placeholder, disabled, required, area, rows = 2, className, label }: { value: string | null | undefined; onSave: (text: string) => void; id?: string; maxLength?: number; placeholder?: string; disabled?: boolean; required?: boolean; area?: boolean; rows?: number; className?: string; label?: string }) {
  const reading = useReading();
  const [text, setText] = useState(value ?? '');
  const [seen, setSeen] = useState(value ?? '');
  if ((value ?? '') !== seen) { setSeen(value ?? ''); setText(value ?? ''); }
  const commit = () => {
    const next = text.trim();
    if (required && !next) { setText(value ?? ''); return; }
    if (next !== (value ?? '')) onSave(next);
  };
  if (reading) return <Shown empty={!value} fixed={disabled}>{value ? (area ? <span className="l-preline">{value}</span> : value) : 'Not set'}</Shown>;
  if (area) return <Input.TextArea id={id} aria-label={label} className={className} value={text} disabled={disabled} maxLength={maxLength} placeholder={placeholder} autoSize={{ minRows: rows, maxRows: 10 }} onChange={(e) => setText(e.target.value)} onBlur={commit} />;
  return <Input id={id} aria-label={label} className={className} value={text} disabled={disabled} maxLength={maxLength} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={commit} onPressEnter={(e) => (e.target as HTMLInputElement).blur()} />;
}
/** A number box that saves when the person leaves it, presses Enter or uses the arrows. */
export function SaveOnBlurNumber({ value, onSave, id, min, max, suffix, disabled, label, allowEmpty }: { value: number | null | undefined; onSave: (value: number | null) => void; id?: string; min?: number; max?: number; suffix?: string; disabled?: boolean; label?: string; allowEmpty?: boolean }) {
  const reading = useReading();
  const [draft, setDraft] = useState<number | null>(value ?? null);
  const [seen, setSeen] = useState(value ?? null);
  if ((value ?? null) !== seen) { setSeen(value ?? null); setDraft(value ?? null); }
  const commit = (next: number | null) => {
    if (next === null && !allowEmpty) { setDraft(value ?? null); return; }
    if (next !== (value ?? null)) onSave(next);
  };
  if (reading) return <Shown empty={value === null || value === undefined} fixed={disabled}>{value === null || value === undefined ? 'Not set' : `${value}${suffix ? ` ${suffix}` : ''}`}</Shown>;
  return <InputNumber id={id} aria-label={label} className="cals-number" value={draft} min={min} max={max} suffix={suffix} disabled={disabled} precision={0} onChange={(v) => setDraft(v === null || v === undefined ? null : Number(v))} onBlur={() => commit(draft)} onPressEnter={() => commit(draft)} onStep={(v) => { setDraft(Number(v)); commit(Number(v)); }} />;
}

export function Loading() { return <div className="cals-section cals-section-pad"><Skeleton active paragraph={{ rows: 5 }} className="ss-gap-top" /></div>; }
export function Failed({ error, retry }: { error: unknown; retry?: () => void }) {
  return <div className="cals-section"><Stopped error={error} onRetry={retry} /></div>;
}
export function Nothing({ text, children }: { text: ReactNode; children?: ReactNode }) {
  return <div className="cals-empty"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={text}>{children}</Empty></div>;
}

// ----- Words -----
export const LEVEL_LABELS: Record<Level, string> = { free_busy: 'Free/busy only', details: 'View all details', edit: 'Edit', manage: 'Edit and manage sharing' };
export const AGENCY_ACCESS_OPTIONS = [
  { value: 'none', label: 'None (shared people only)' }, { value: 'free_busy', label: 'Free/busy only' },
  { value: 'details', label: 'View all details' }, { value: 'edit', label: 'Edit' },
];
export const CALENDAR_TYPE_LABELS: Record<CalendarInfo['type'], string> = { personal: 'Personal', team: 'Shared or team', resource: 'Room or resource', holiday: 'Holidays', external: 'Subscribed' };

/** Dropdown choices from one of the agency's lists (retired options left out, the current value kept). */
export function useListOptions() {
  const { picklist } = useMeta();
  return useCallback((key: string, keep?: unknown) => (picklist(key)?.options ?? []).filter((o) => o.active !== false || o.value === keep || (Array.isArray(keep) && keep.includes(o.value))).map((o) => ({ value: o.value, label: o.label })), [picklist]);
}
/** The agency's own name for a field, so renamed labels show here too. */
export function useFieldLabel(object: string) {
  const { field } = useMeta();
  return useCallback((key: string, fallback: string) => field(object, key)?.label ?? fallback, [field, object]);
}

const DAY_ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const DAY_SHORT: Record<string, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const blocksText = (blocks: HoursBlock[], format: TimeFormat) => (blocks.length ? [...blocks].sort((a, b) => a.start.localeCompare(b.start)).map((b) => `${clock(minutesOf(b.start), format)} – ${clock(minutesOf(b.end), format)}`).join(', ') : 'Not working');
/** "Mon – Fri 9 AM – 5 PM · Sat 9 AM – 12 PM" */
export function hoursSummary(hours: WeekHours, format: TimeFormat): string {
  const parts: string[] = [];
  let start = 0;
  while (start < DAY_ORDER.length) {
    const text = blocksText(hours[DAY_ORDER[start]!] ?? [], format);
    let end = start;
    while (end + 1 < DAY_ORDER.length && blocksText(hours[DAY_ORDER[end + 1]!] ?? [], format) === text) end += 1;
    if (text !== 'Not working') parts.push(`${end > start ? `${DAY_SHORT[DAY_ORDER[start]!]} – ${DAY_SHORT[DAY_ORDER[end]!]}` : DAY_SHORT[DAY_ORDER[start]!]} ${text}`);
    start = end + 1;
  }
  return parts.length ? parts.join(' · ') : 'No hours set';
}

// ----- Record types edited from these screens (appointment types, holidays, rooms) -----
export function useRecordWriter(object: string) {
  const client = useQueryClient();
  const reload = useCallback(() => {
    void client.invalidateQueries({ queryKey: ['records', object] });
    void client.invalidateQueries({ queryKey: ['record', object] });
    void client.invalidateQueries({ queryKey: BOOT_KEY });
  }, [client, object]);
  const save = useCallback(async (id: string | undefined, values: Record<string, unknown>) => {
    const saved = id ? await api<RecordRow>(`/api/o/${object}/${id}`, { method: 'PATCH', json: values }) : await api<RecordRow>(`/api/o/${object}`, { json: values });
    reload();
    return saved;
  }, [object, reload]);
  const remove = useCallback(async (id: string) => { await api<void>(`/api/o/${object}/${id}`, { method: 'DELETE' }); reload(); }, [object, reload]);
  return { save, remove, reload };
}
