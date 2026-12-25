// One place that changes calendar entries. Every change is shown at once, sent to the server, and
// offered back with Undo. Scheduling warnings (409) open a dialog that lists each one in plain
// words; a person with the permission can give a reason and schedule anyway.
import { ExclamationCircleFilled } from '@ant-design/icons';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Form, Input, List, Modal, Radio, Segmented, Select, Space, Tag, Typography } from 'antd';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { CheckInDialog } from './CheckInDialog';
import { useMeta } from '../../lib/meta';
import { calendarApi, ConflictError, errorText, EVENTS_KEY, useBootstrap, useRefreshCalendar, type WriteExtra } from './api';
import { timeRange, whenText, shortDate, dayOf } from './time';
import type { ActionResult, CalEvent, EventsResult, Scope, WaitlistMatch, Warning } from './types';
import { SlotOfferModal, type OpenSlot } from './SlotOffer';

export interface MoveChange { start_at?: string; end_at?: string; all_day?: boolean; start_date?: string; end_date?: string; staff_id?: string | null; room_id?: string | null; calendar_id?: string }
interface RunSpec {
  request: (extra: WriteExtra) => Promise<ActionResult>;
  /** How the entries on screen should look while the server answers. */
  optimistic?: (events: CalEvent[]) => CalEvent[];
  /** Words for the toast, for example "Appointment moved". */
  done?: string;
  /** Lets the dialog offer "Skip these dates" (new repeating entries only). */
  canSkip?: boolean;
  onSuccess?: (result: ActionResult) => void;
}
export interface CalActions {
  run: (spec: RunSpec) => Promise<ActionResult | null>;
  moveEvent: (event: CalEvent, change: MoveChange, options?: { copy?: boolean; what?: string }) => Promise<ActionResult | null>;
  deleteEvent: (event: CalEvent) => Promise<void>;
  cancelEvent: (event: CalEvent) => void;
  setStatus: (event: CalEvent, action: string) => Promise<void>;
  duplicateEvent: (event: CalEvent, calendarId?: string) => Promise<ActionResult | null>;
  startNote: (event: CalEvent, memberId?: string) => Promise<void>;
  undoLast: () => Promise<void>;
  announce: (text: string) => void;
  askScope: (event: CalEvent, what: 'change' | 'delete') => Promise<Scope | null>;
  offerSlot: (slot: OpenSlot, matches?: WaitlistMatch[]) => void;
}
const Context = createContext<CalActions | null>(null);
export function useCalActions(): CalActions {
  const value = useContext(Context);
  if (!value) throw new Error('useCalActions outside CalActionsProvider');
  return value;
}

export const LOCKED_STATUSES = ['checked_in', 'in_session', 'completed', 'no_show', 'cancelled_by_member', 'cancelled_by_agency', 'rescheduled'];
export const CLOSED_STATUSES = ['cancelled_by_member', 'cancelled_by_agency', 'rescheduled', 'no_show'];
/** Held where it is: by the agency's rule (the server says), or because it is cancelled or was rescheduled. */
export const isLocked = (event: CalEvent) => event.kind === 'appointment' && (event.locked ?? LOCKED_STATUSES.includes(event.status)) || (event.kind === 'appointment' && CLOSED_STATUSES.includes(event.status));
export const canDrag = (event: CalEvent) => event.can_edit && event.access === 'details' && !isLocked(event) && !event.external_source && !event._pending && event.kind !== 'task' && event.kind !== 'holiday';
export const isRepeating = (event: CalEvent) => Boolean(event.occurrence || (event.rrule && event.is_recurring));

/** Dates to leave out of a new series, and the reason for keeping the others. */
interface ConflictAnswer { reason?: string; skip?: string[] }
interface ConflictState { warnings: Warning[]; canOverride: boolean; canSkip: boolean; resolve: (answer: ConflictAnswer | null) => void }
interface ConfirmState { event: CalEvent; what: 'change' | 'delete'; title: string; needsScope: boolean; needsNotify: boolean; summary?: string; resolve: (answer: { scope?: Scope; notify: boolean } | null) => void }
interface ReasonState { event: CalEvent; mode: 'cancel' | 'no_show'; resolve: () => void }

export function CalActionsProvider({ children }: { children: ReactNode }) {
  const { message, notification } = App.useApp();
  const client = useQueryClient();
  const refresh = useRefreshCalendar();
  const navigate = useNavigate();
  const { data: boot } = useBootstrap();
  const tz = boot?.settings.time_zone ?? boot?.time_zone ?? 'America/Los_Angeles';
  const format = boot?.settings.time_format ?? '12h';
  const lastUndo = useRef<string | null>(null);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [reason, setReason] = useState<ReasonState | null>(null);
  const [checkIn, setCheckIn] = useState<CalEvent | null>(null);
  const [slot, setSlot] = useState<{ slot: OpenSlot; matches?: WaitlistMatch[] } | null>(null);
  const [live, setLive] = useState('');
  const announce = useCallback((text: string) => { setLive(''); window.setTimeout(() => setLive(text), 30); }, []);

  const undo = useCallback(async (undoId: string) => {
    try {
      const result = await calendarApi.undo(undoId);
      if (lastUndo.current === undoId) lastUndo.current = null;
      void message.success(`Undone: ${result.summary}`);
      announce(`Undone: ${result.summary}`);
    } catch (error) { void message.error(errorText(error)); }
    refresh();
  }, [message, refresh, announce]);

  const toast = useCallback((text: string, undoId: string | null) => {
    announce(text);
    if (!undoId) { void message.success(text); return; }
    lastUndo.current = undoId;
    const key = `cal-undo-${undoId}`;
    void message.open({
      key, type: 'success', duration: 7,
      content: <span className="cal-toast">{text}<Button type="link" size="small" className="cal-toast-undo" onClick={() => { message.destroy(key); void undo(undoId); }}>Undo</Button></span>,
    });
  }, [message, undo, announce]);

  const run = useCallback(async (spec: RunSpec): Promise<ActionResult | null> => {
    const apply = () => {
      if (!spec.optimistic) return [] as Array<[QueryKey, EventsResult | undefined]>;
      const snapshot = client.getQueriesData<EventsResult>({ queryKey: EVENTS_KEY });
      client.setQueriesData<EventsResult>({ queryKey: EVENTS_KEY }, (old) => (Array.isArray(old?.events) ? { ...old, events: spec.optimistic!(old.events) } : old));
      return snapshot;
    };
    const rollback = (snapshot: Array<[QueryKey, EventsResult | undefined]>) => { for (const [key, data] of snapshot) client.setQueryData(key, data); };
    let extra: WriteExtra = {};
    for (let attempt = 0; attempt < 4; attempt++) {
      const snapshot = apply();
      try {
        const result = await spec.request(extra);
        toast(spec.done ?? 'Saved', result.undo_id);
        if (result.warnings?.length && !extra.override_reason) notification.warning({ title: 'Saved with warnings', description: result.warnings.map((w) => w.message).join(' ') });
        if (result.skipped_holidays?.length) notification.info({ title: 'Holidays skipped', description: `Skipped: ${result.skipped_holidays.map((s) => `${shortDate(s.date)} (${s.holiday})`).join(', ')}.` });
        if (result.affected?.length) notification.warning({ title: `${result.affected.length} ${result.affected.length === 1 ? 'visit stands' : 'visits stand'} on these days`, description: `Rebook or hand over: ${result.affected.slice(0, 5).map((e) => shortDate(e.start_at.slice(0, 10))).join(', ')}${result.affected.length > 5 ? '…' : ''}.` });
        if (result.ends_with_authorization) notification.info({ title: `The visits stop on ${shortDate(result.ends_with_authorization)}, when the authorization ends.`, duration: 8 });
        if (result.follow_up_task_id) notification.info({ title: 'Follow-up task created' });
        if (result.missed_alert) notification.warning({ title: 'Repeated missed appointments', description: `${result.missed_alert.missed} in the last ${result.missed_alert.days} days. A review task was created.` });
        refresh();
        spec.onSuccess?.(result);
        return result;
      } catch (error) {
        rollback(snapshot);
        if (error instanceof ConflictError) {
          const answer = await new Promise<ConflictAnswer | null>((resolve) => setConflict({ warnings: error.warnings, canOverride: error.canOverride && boot?.me.can_override_conflicts !== false, canSkip: Boolean(spec.canSkip) && error.warnings.some((w) => w.occurrence), resolve }));
          setConflict(null);
          if (!answer) { announce('Not saved.'); return null; }
          extra = { ...extra, ...(answer.reason ? { override_reason: answer.reason } : {}), ...(answer.skip?.length ? { skip_occurrences: [...new Set([...(extra.skip_occurrences ?? []), ...answer.skip])] } : {}) };
          continue;
        }
        void message.error(errorText(error));
        announce(`Not saved. ${errorText(error)}`);
        refresh();
        return null;
      }
    }
    return null;
  }, [client, toast, notification, refresh, message, announce, boot?.me.can_override_conflicts]);

  const ask = useCallback((state: Omit<ConfirmState, 'resolve'>) => new Promise<{ scope?: Scope; notify: boolean } | null>((resolve) => setConfirm({ ...state, resolve })).then((answer) => { setConfirm(null); return answer; }), []);
  const askScope = useCallback(async (event: CalEvent, what: 'change' | 'delete') => {
    const answer = await ask({ event, what, title: what === 'delete' ? 'Delete repeating entry' : 'Change repeating entry', needsScope: true, needsNotify: false });
    return answer?.scope ?? null;
  }, [ask]);

  const moveEvent = useCallback(async (event: CalEvent, change: MoveChange, options: { copy?: boolean; what?: string } = {}) => {
    const patched: CalEvent = { ...event, ...change, _pending: true } as CalEvent;
    if (options.copy) {
      return run({
        request: (extra) => calendarApi.duplicate(event.instance_id, { start_at: change.start_at, end_at: change.end_at, override_reason: extra.override_reason ?? null }),
        optimistic: (events) => [...events, { ...patched, instance_id: `copy-${event.instance_id}`, id: `copy-${event.id}` }],
        done: 'Copied',
      });
    }
    const repeating = isRepeating(event);
    const withMember = event.kind === 'appointment' && Boolean(event.member_id) && (change.start_at !== undefined || change.start_date !== undefined);
    let scope: Scope | undefined; let notify = false;
    if (repeating || withMember) {
      const summary = change.start_at ? whenText({ ...event, ...change } as CalEvent, tz, format) : undefined;
      const answer = await ask({ event, what: 'change', title: options.what ?? (repeating ? 'Change repeating entry' : 'Move appointment'), needsScope: repeating, needsNotify: withMember, summary });
      if (!answer) return null;
      scope = answer.scope; notify = answer.notify;
    }
    return run({
      request: (extra) => calendarApi.move(event.instance_id, { ...change }, { ...extra, scope, notify, version: event.version }),
      optimistic: (events) => events.map((e) => (e.instance_id === event.instance_id ? patched : e)),
      done: options.what ?? (change.staff_id !== undefined && change.start_at === undefined ? 'Reassigned' : 'Moved'),
    });
  }, [run, ask, tz, format]);

  const cancelEvent = useCallback((event: CalEvent) => { setReason({ event, mode: 'cancel', resolve: () => setReason(null) }); }, []);

  const deleteEvent = useCallback(async (event: CalEvent) => {
    if (event.kind === 'appointment' && event.member_id && !CLOSED_STATUSES.includes(event.status)) { cancelEvent(event); return; }
    let scope: Scope | undefined;
    if (isRepeating(event)) { const picked = await askScope(event, 'delete'); if (!picked) return; scope = picked; }
    await run({
      request: () => calendarApi.remove(event.instance_id, { scope }),
      optimistic: (events) => events.filter((e) => (scope && scope !== 'this' ? e.series_id !== event.series_id || (scope === 'following' && e.start_at < event.start_at) : e.instance_id !== event.instance_id)),
      done: 'Deleted',
    });
  }, [run, askScope, cancelEvent]);

  const setStatus = useCallback(async (event: CalEvent, action: string) => {
    if (action === 'no_show') { setReason({ event, mode: 'no_show', resolve: () => setReason(null) }); return; }
    if (action === 'check_in' && event.member_id && !event.is_group && boot?.agency_settings.check_in_details !== false) { setCheckIn(event); return; }
    const labels: Record<string, [string, string]> = { approve: ['scheduled', 'Approved'], confirm: ['confirmed', 'Confirmed'], check_in: ['checked_in', 'Checked in'], start: ['in_session', 'Session started'], complete: ['completed', 'Completed'], reopen: ['scheduled', 'Reopened'] };
    const [status, done] = labels[action] ?? [event.status, 'Status changed'];
    await run({ request: (extra) => calendarApi.status(event.instance_id, action, { override_reason: extra.override_reason }), optimistic: (events) => events.map((e) => (e.instance_id === event.instance_id ? { ...e, status } : e)), done });
  }, [run, boot?.agency_settings.check_in_details]);

  const duplicateEvent = useCallback((event: CalEvent, calendarId?: string) => run({ request: (extra) => calendarApi.duplicate(event.instance_id, { calendar_id: calendarId, override_reason: extra.override_reason ?? null }), done: calendarId ? 'Copied to calendar' : 'Duplicated' }), [run]);

  const startNote = useCallback(async (event: CalEvent, memberId?: string) => {
    try {
      const result = await calendarApi.note(event.instance_id, memberId);
      refresh();
      navigate(`/notes/${result.note.id}`);
    } catch (error) { void message.error(errorText(error)); }
  }, [message, navigate, refresh]);

  const undoLast = useCallback(async () => {
    if (!lastUndo.current) { void message.info('Nothing to undo'); return; }
    message.destroy(`cal-undo-${lastUndo.current}`);
    await undo(lastUndo.current);
  }, [undo, message]);

  const offerSlot = useCallback((open: OpenSlot, matches?: WaitlistMatch[]) => setSlot({ slot: open, matches }), []);
  const value = useMemo<CalActions>(() => ({ run, moveEvent, deleteEvent, cancelEvent, setStatus, duplicateEvent, startNote, undoLast, announce, askScope, offerSlot }), [run, moveEvent, deleteEvent, cancelEvent, setStatus, duplicateEvent, startNote, undoLast, announce, askScope, offerSlot]);

  return (
    <Context.Provider value={value}>
      {children}
      <div className="ss-sr-only" role="status" aria-live="polite">{live}</div>
      {conflict && <ConflictDialog state={conflict} tz={tz} />}
      {confirm && <ConfirmDialog state={confirm} tz={tz} format={format} />}
      {checkIn && <CheckInDialog event={checkIn} onClose={() => setCheckIn(null)} onCheckIn={async (confirmed) => { const r = await run({ request: () => calendarApi.status(checkIn.instance_id, 'check_in', { contact_confirmed: confirmed }), optimistic: (events) => events.map((e) => (e.instance_id === checkIn.instance_id ? { ...e, status: 'checked_in' } : e)), done: 'Checked in' }); if (r) setCheckIn(null); }} />}
      {reason && <ReasonDialog state={reason} run={run} onSuggestions={(open, matches) => setSlot({ slot: open, matches })} />}
      {slot && <SlotOfferModal slot={slot.slot} matches={slot.matches} onClose={() => setSlot(null)} />}
    </Context.Provider>
  );
}

function ConflictDialog({ state, tz }: { state: ConflictState; tz: string }) {
  const { picklist } = useMeta();
  // One entry per wording, even if the list holds the same reason twice.
  const reasons = (picklist('schedule_override_reason')?.options ?? []).filter((o, i, all) => o.active !== false && all.findIndex((x) => x.label.trim().toLowerCase() === o.label.trim().toLowerCase()) === i);
  const [reason, setReason] = useState<string>();
  const [other, setOther] = useState('');
  const [tried, setTried] = useState(false);
  const text = reason && reason !== 'Other' ? (other.trim() ? `${reason}: ${other.trim()}` : reason) : other.trim();
  const unique = state.warnings.filter((w, i, all) => all.findIndex((x) => x.message === w.message && x.occurrence === w.occurrence) === i);
  const dayFromKey = (key: string) => `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`;
  // A new series: each date with a conflict is skipped unless the person keeps it. A date the rules refuse is always skipped.
  const dates = state.canSkip ? [...new Set(unique.filter((w) => w.occurrence).map((w) => w.occurrence!))].sort() : [];
  const [kept, setKept] = useState<string[]>([]);
  const rest = unique.filter((w) => !state.canSkip || !w.occurrence);
  const refusedDate = (key: string) => unique.some((w) => w.occurrence === key && w.blocking);
  const refused = rest.some((w) => w.blocking);
  // A question only (an unusually long visit): yes is enough.
  const question = state.warnings.length > 0 && state.warnings.every((w) => w.ask);
  const needsReason = !question && (rest.length > 0 || kept.length > 0);
  const canSave = !refused && (!needsReason || state.canOverride);
  const save = () => { setTried(true); if (needsReason && !text) return; state.resolve({ ...(needsReason ? { reason: text } : question ? { reason: 'Length confirmed' } : {}), ...(dates.length ? { skip: dates.filter((d) => !kept.includes(d)) } : {}) }); };
  const notAllowed = <Tag color="red" variant="filled" className="cal-inline-tag">Not allowed</Tag>;
  return (
    // Above whatever asked: a dialog opened from a popover or another dialog stands higher than a plain one.
    <Modal
      open centered zIndex={2300} title={<span><ExclamationCircleFilled className="cal-warn-icon" /> {question ? 'Long visit' : dates.length ? `Conflicts on ${dates.length} ${dates.length === 1 ? 'date' : 'dates'}` : unique.length === 1 ? 'Scheduling conflict' : `${unique.length} scheduling conflicts`}</span>}
      onCancel={() => state.resolve(null)} destroyOnHidden width={620}
      footer={[
        <Button key="back" onClick={() => state.resolve(null)}>Back</Button>,
        canSave ? <Button key="ok" type="primary" danger={needsReason} onClick={save}>{question ? 'Save' : needsReason ? 'Schedule anyway' : `Skip ${dates.length} ${dates.length === 1 ? 'date' : 'dates'}`}</Button> : null,
      ]}
    >
      {rest.length > 0 && <List size="small" className="cal-conflict-list" dataSource={rest} renderItem={(w) => <List.Item><span>{w.occurrence ? <strong>{shortDate(dayFromKey(w.occurrence))}: </strong> : null}{w.message}{w.blocking ? notAllowed : null}</span></List.Item>} />}
      {dates.length > 0 && (
        <>
          {dates.length > 1 && state.canOverride && dates.some((d) => !refusedDate(d)) && <Space className="cal-conflict-all"><Button size="small" onClick={() => setKept([])}>Skip all</Button><Button size="small" onClick={() => setKept(dates.filter((d) => !refusedDate(d)))}>Keep all</Button></Space>}
          <List
            size="small" className="cal-conflict-list" dataSource={dates}
            renderItem={(key) => (
              <List.Item actions={[refusedDate(key) || !state.canOverride ? <Tag key="skip" variant="filled">Skipped</Tag> : (
                <Segmented key="choice" size="small" aria-label={shortDate(dayFromKey(key))} value={kept.includes(key) ? 'keep' : 'skip'} onChange={(v) => setKept((k) => (v === 'keep' ? [...k, key] : k.filter((x) => x !== key)))} options={[{ value: 'skip', label: 'Skip' }, { value: 'keep', label: 'Keep' }]} />
              )]}
              >
                <span><strong>{shortDate(dayFromKey(key))}</strong>{unique.filter((w) => w.occurrence === key).map((w) => <span key={w.message} className="cal-conflict-why">{w.message}{w.blocking ? notAllowed : null}</span>)}</span>
              </List.Item>
            )}
          />
        </>
      )}
      {refused ? (
        <Alert className="ss-gap-top" type="error" showIcon title="Not allowed by agency rules" description="Select another time, room, or person." />
      ) : needsReason && !state.canOverride ? (
        <Alert className="ss-gap-top" type="info" showIcon title="You can’t schedule over these warnings" description="Select another time or ask a supervisor." />
      ) : needsReason ? (
        <Form layout="vertical" className="ss-gap-top">
          <Form.Item label="Override reason" required validateStatus={tried && !text ? 'error' : undefined} help={tried && !text ? 'Override reason is required.' : 'Kept with the entry and in the audit trail.'}>
            <Space orientation="vertical" className="ss-full">
              {reasons.length > 0 && <Select aria-label="Reason" placeholder="Select reason" value={reason} onChange={setReason} options={reasons.map((o) => ({ value: o.label, label: o.label }))} className="ss-full" />}
              <Input.TextArea aria-label="Comments" placeholder={reason === 'Other' || !reasons.length ? 'Reason' : 'Comments'} value={other} onChange={(e) => setOther(e.target.value)} maxLength={400} autoSize={{ minRows: 2, maxRows: 4 }} />
            </Space>
          </Form.Item>
        </Form>
      ) : null}
      <Typography.Text type="secondary" className="ss-sr-only">Times are shown in {tz}.</Typography.Text>
    </Modal>
  );
}

function ConfirmDialog({ state, tz, format }: { state: ConfirmState; tz: string; format: '12h' | '24h' }) {
  const [scope, setScope] = useState<Scope>('this');
  const [notify, setNotify] = useState(false);
  const noun = state.event.kind === 'appointment' ? 'appointment' : 'event';
  return (
    <Modal open centered width={420} zIndex={2250} title={state.title} okText={state.what === 'delete' ? 'Delete' : 'Save'} okButtonProps={{ danger: state.what === 'delete' }} onOk={() => state.resolve({ scope: state.needsScope ? scope : undefined, notify })} onCancel={() => state.resolve(null)} destroyOnHidden>
      <Typography.Paragraph type="secondary" className="ss-tight">
        {state.event.title} · {state.event.all_day ? shortDate(state.event.start_date ?? dayOf(state.event.start_at, tz)) : `${shortDate(dayOf(state.event.start_at, tz))}, ${timeRange(state.event.start_at, state.event.end_at, tz, format)}`}
      </Typography.Paragraph>
      {state.summary && <Typography.Paragraph><strong>New time:</strong> {state.summary}</Typography.Paragraph>}
      {state.needsScope && (
        <Radio.Group value={scope} onChange={(e) => setScope(e.target.value)} className="cal-scope" aria-label="Which entries">
          <Radio value="this">This {noun}</Radio>
          <Radio value="following">This and following {noun}s</Radio>
          <Radio value="all">All {noun}s</Radio>
        </Radio.Group>
      )}
      {state.needsNotify && <Checkbox checked={notify} onChange={(e) => setNotify(e.target.checked)} className="ss-gap-top">Notify member</Checkbox>}
      {state.needsNotify && <Typography.Paragraph type="secondary" className="cal-note">A notice goes out only if the member agreed to this kind of contact.</Typography.Paragraph>}
    </Modal>
  );
}

function ReasonDialog({ state, run, onSuggestions }: { state: ReasonState; run: CalActions['run']; onSuggestions: (slot: OpenSlot, matches: WaitlistMatch[]) => void }) {
  const { picklist } = useMeta();
  const { event, mode } = state;
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const what = Form.useWatch('what', form) ?? 'cancel';
  const reasons = (picklist(mode === 'cancel' ? 'appointment_cancel_reason' : 'appointment_no_show_reason')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const repeating = isRepeating(event);
  const submit = async () => {
    const values = await form.validateFields();
    setBusy(true);
    try {
      if (mode === 'no_show') {
        await run({ request: () => calendarApi.status(event.instance_id, 'no_show', { reason: values.reason, note: values.note }), optimistic: (events) => events.map((e) => (e.instance_id === event.instance_id ? { ...e, status: 'no_show' } : e)), done: 'Marked no-show' });
      } else if (values.what === 'delete') {
        await calendarApi.update(event.instance_id, { cancel_note: `Deleted: ${reasons.find((r) => r.value === values.reason)?.label ?? values.reason}${values.note ? `. ${values.note}` : ''}` }, { scope: repeating ? values.scope : undefined }).catch(() => undefined);
        await run({ request: () => calendarApi.remove(event.instance_id, { scope: repeating ? values.scope : undefined, notify: values.notify }), optimistic: (events) => events.filter((e) => e.instance_id !== event.instance_id), done: 'Deleted' });
      } else {
        await run({
          request: () => calendarApi.cancel(event.instance_id, { reason: values.reason, note: values.note, cancelled_by: values.cancelled_by, scope: repeating ? values.scope : undefined, notify: values.notify }),
          optimistic: (events) => events.map((e) => (e.instance_id === event.instance_id ? { ...e, status: values.cancelled_by === 'member' ? 'cancelled_by_member' : 'cancelled_by_agency' } : e)),
          done: 'Appointment canceled',
          onSuccess: (result) => { if (result.waitlist_suggestions?.length) onSuggestions({ start_at: event.start_at, end_at: event.end_at, staff_id: event.staff_id ?? '', appointment_type_id: event.appointment_type_id ?? null, site_id: event.site_id ?? null, location_type: event.location_type ?? null }, result.waitlist_suggestions); },
        });
      }
      state.resolve();
    } finally { setBusy(false); }
  };
  return (
    <Modal open centered width={480} title={mode === 'no_show' ? 'Mark no-show' : event.member_id ? 'Cancel appointment' : 'Cancel entry'} okText={mode === 'no_show' ? 'Mark no-show' : what === 'delete' ? 'Delete' : 'Cancel appointment'} okButtonProps={{ danger: true, loading: busy }} cancelText="Keep" onOk={() => void submit()} onCancel={state.resolve} destroyOnHidden>
      <Typography.Paragraph type="secondary">{event.title}</Typography.Paragraph>
      <Form form={form} layout="vertical" initialValues={{ what: 'cancel', scope: 'this', notify: false }}>
        {mode === 'cancel' && (
          <Form.Item name="what" required label="Action">
            <Radio.Group className="cal-scope">
              <Radio value="cancel">Cancel (kept on the record as canceled)</Radio>
              <Radio value="delete">Delete (entered by mistake)</Radio>
            </Radio.Group>
          </Form.Item>
        )}
        <Form.Item name="reason" label="Reason" rules={[{ required: true, message: 'Reason is required.' }]}><Select options={reasons} placeholder="Select reason" showSearch={{ optionFilterProp: 'label' }} /></Form.Item>
        {mode === 'cancel' && what === 'cancel' && (
          <Form.Item name="cancelled_by" label="Canceled by" rules={[{ required: true, message: 'Canceled by is required.' }]}><Radio.Group options={[{ value: 'member', label: 'Member' }, { value: 'staff', label: 'Staff' }, { value: 'agency', label: 'Agency' }]} /></Form.Item>
        )}
        <Form.Item name="note" label="Comments"><Input.TextArea maxLength={800} autoSize={{ minRows: 2, maxRows: 4 }} /></Form.Item>
        {mode === 'cancel' && repeating && (
          <Form.Item name="scope" required label="Appointments">
            <Radio.Group className="cal-scope"><Radio value="this">This appointment</Radio><Radio value="following">This and following appointments</Radio><Radio value="all">All appointments</Radio></Radio.Group>
          </Form.Item>
        )}
        {mode === 'cancel' && event.member_id && <Form.Item name="notify" valuePropName="checked"><Checkbox>Notify member</Checkbox></Form.Item>}
      </Form>
    </Modal>
  );
}
