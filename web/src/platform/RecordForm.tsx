import { recordPath } from './FieldValue';
import { useQuery } from '@tanstack/react-query';
import { numberProblem } from '../ui/number';
import { Alert, App, Button, Col, Collapse, Drawer, Form, Radio, Row, Space, Typography } from 'antd';
import { Link, useLocation } from 'react-router';
import { useEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { sectionActionFor } from '../modules/registry';
import { api, ApiError } from '../lib/api';
import { SYSTEM_FIELDS, useMeta } from '../lib/meta';
import { agencyToday, formatDateTime, youngerThan, zoned } from '../lib/format';
import { useFormDraft } from '../lib/form-draft';
import { useChosen } from '../lib/lookup';
import { useSaveRecord } from '../lib/records';
import { inStage, resultOf } from '../lib/pipeline';
import type { FieldDef, Filter, ObjectDef, RecordRow } from '../lib/types';
import { AddressNote } from './AddressNote';
import { FieldInput } from './FieldInput';
import { FieldValue } from './FieldValue';
import { InPlace } from './in-place';
import { Notice } from '../ui/Page';
import { isRequired } from '../lib/required';
import { Icon } from '../ui/Icon';
import { useSize } from '../ui/size';

interface Props {
  object: string;
  open: boolean;
  onClose: () => void;
  /** Existing record to edit. Leave out to create. */
  record?: RecordRow | null;
  /** Values filled in for a new record (for example the member when adding from a member's page). */
  defaults?: Record<string, unknown>;
  defaultLabels?: Record<string, string>;
  onSaved?: (record: RecordRow) => void;
  title?: string;
  /** The button of a new record, when the title would only be said again. */
  ok?: string;
  /** Said above the fields, such as what still has to be checked. */
  notice?: ReactNode;
  /** The values come from a shorter panel that the person was just filling (modules/members/NewMember.tsx): every field is shown and the panel's own draft is not offered back. */
  carriesOn?: boolean;
  /** The field a link asked for: shown and focused when the form opens. */
  focus?: string | null;
}

/** Their numbers and addresses reach a person: one that already stands on another record is said while it is typed. */
const PEOPLE = ['member', 'member_contact', 'contact', 'lead'];
const span = (columns: number | undefined) => ({ xs: 24, md: columns === 1 ? 24 : 12, xl: columns === 1 ? 24 : columns === 4 ? 6 : columns === 3 ? 8 : 12 });

/** Whether a field has to be filled, given the others. */
/** Phone, email and ZIP are checked for their form while typing; the server checks them again on save (SCRM-166). */
const FORMATS: Array<[(f: FieldDef) => boolean, RegExp, string]> = [
  [(f) => f.type === 'email', /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, 'Enter a full email address.'],
  [(f) => f.type === 'phone', /^(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}$/, 'Enter a 10-digit US phone number.'],
  [(f) => f.format === 'zip', /^\d{5}(-?\d{4})?$/, 'Enter a 5-digit or 9-digit ZIP code.'],
];
export const formatRules = (field: FieldDef) => FORMATS.filter(([is]) => is(field)).map(([, pattern, message]) => ({ pattern, message }));

/** `on` is the record on file, for a field that is asked for once another one differs from it. */
export const isNeeded = (field: FieldDef, values: Record<string, unknown> | undefined, on?: RecordRow | null): boolean => Boolean(field.required || field.requiredWhen?.some((w) => {
  const v = values?.[w.field]; const empty = v === undefined || v === null || v === '';
  if (w.changed) return !on ? w.changed === 'new' && !empty : w.field in (values ?? {}) && !(empty && on._masked?.includes(w.field)) && JSON.stringify(empty ? null : v) !== JSON.stringify(on[w.field] ?? null);
  return w.set === undefined ? w.in!.includes(v ?? null) : w.set ? !empty : empty;
}));

export function editableFields(def: ObjectDef, creating: boolean): Map<string, FieldDef> {
  const map = new Map<string, FieldDef>();
  for (const field of def.fields) {
    if (field.type === 'autonumber' || (field.type === 'json' && !field.listOf) || field.readOnly || field.locked || (field.ownControl && !creating) || (field.later && creating)) continue;
    map.set(field.key, field);
  }
  map.set('owner_id', SYSTEM_FIELDS.owner_id!);
  return map;
}

/** What a new record starts with. Defaults that mean "now", "today" or "me" are filled in, so nobody types what the form already knows. */
export function startValues(fields: Map<string, FieldDef>, me: string): Record<string, unknown> {
  const initial: Record<string, unknown> = {};
  for (const field of fields.values()) {
    if (field.default !== undefined && typeof field.default !== 'string') initial[field.key] = field.default;
    else if (typeof field.default === 'string' && !field.default.startsWith('$')) initial[field.key] = field.default;
    else if (field.default === '$now') initial[field.key] = new Date().toISOString();
    else if (field.default === '$today') initial[field.key] = agencyToday();
    else if (field.default === '$me') initial[field.key] = me;
  }
  return initial;
}

/** Where this form stands, so that what was typed is found again: the record, or what a new one is added to. */
/** A record with one of these stays off the device, also while there is no connection. */
const CLOSED = ['sensitive_tags', 'safety_hold', 'confidential_address', 'restricted'];
const isSet = (v: unknown) => (Array.isArray(v) ? v.length > 0 : v === true);
function placeOf(object: string, record: RecordRow | null | undefined, defaults: Record<string, unknown> | undefined, def: ObjectDef): string {
  if (record) return `${object}:${record.id}`;
  const on = ['episode_id', 'member_id', ...def.fields.map((f) => f.key)].map((k) => def.fields.find((f) => f.key === k && f.type === 'lookup' && f.ref && typeof defaults?.[k] === 'string')).find(Boolean);
  return `${object}:new${on ? `:${on.ref}:${String(defaults![on.key])}` : ''}`;
}
/** What was typed in a search becomes the name of the new record. */
function nameAs(def: ObjectDef, words: string): Record<string, unknown> {
  const text = words.trim(); if (!text || /\d/.test(text)) return {}; const has = (k: string) => def.fields.some((f) => f.key === k);
  if (has('first_name') && has('last_name')) { const [first, ...rest] = text.includes(',') ? text.split(',').reverse().map((w) => w.trim()) : text.split(/\s+/); return { first_name: first, ...(rest.length ? { last_name: rest.join(' ') } : {}) }; }
  return has('name') ? { name: text } : {};
}

interface Level { object: string; defaults?: Record<string, unknown>; done?: (record: { id: string; name: string }) => void }

/** The drawer. A record that a field needs and that is not there yet is added in the same drawer, over the form that asked for it, which keeps everything typed. */
export function RecordForm(props: Props) {
  const { object: getObject } = useMeta(); const [inner, setInner] = useState<Level | null>(null); const [foot, setFoot] = useState<HTMLDivElement | null>(null); const [dirty, setDirty] = useState(false); const close = useRef<() => void>(() => undefined);
  const def = getObject(props.object)!; const at = inner ? getObject(inner.object)! : def;
  return (
    <Drawer
      title={inner ? `New ${at.label.toLowerCase()}` : props.title ?? (props.record ? `Edit ${def.label.toLowerCase()}` : `New ${def.label.toLowerCase()}`)}
      open={props.open} onClose={() => close.current()} size="large" className="ss-form-drawer ss-asks" destroyOnHidden mask={{ closable: !dirty && !inner }} afterOpenChange={(o) => { if (!o) { setInner(null); setDirty(false); } }}
      footer={<div ref={setFoot} />}
    >
      <InPlace.Provider value={inner ? null : (object, words, done) => setInner({ object, done, defaults: nameAs(getObject(object)!, words) })}>
        <div hidden={Boolean(inner)}><Fields key={`${props.object}:${props.record?.id ?? 'new'}`} {...props} adds={props.ok ?? (props.title && /^(Add|Record) /.test(props.title) ? props.title : undefined)} foot={inner ? null : foot} closingRef={inner ? null : close} onDirty={setDirty} /></div>
      </InPlace.Provider>
      {inner && <InPlace.Provider value={null}><Fields object={inner.object} open defaults={inner.defaults} foot={foot} closingRef={close} back={def.label.toLowerCase()} onClose={() => setInner(null)} onSaved={(r) => inner.done?.({ id: r.id, name: String(r._name ?? at.label) })} /></InPlace.Provider>}
    </Drawer>
  );
}

/** For a form that stands on a page of its own: a record that a field needs and that is not there yet is added in a drawer beside it, and the page keeps everything typed. Stands around the form, not in it. */
export function AddInPlace({ children }: { children: ReactNode }) {
  const { object: getObject } = useMeta(); const [level, setLevel] = useState<Level | null>(null);
  return (
    <>
      <InPlace.Provider value={(object, words, done) => setLevel({ object, done, defaults: nameAs(getObject(object)!, words) })}>{children}</InPlace.Provider>
      {level && <RecordForm object={level.object} open defaults={level.defaults} onClose={() => setLevel(null)} onSaved={(r) => level.done?.({ id: r.id, name: String(r._name ?? getObject(level.object)!.label) })} />}
    </>
  );
}

/** One field that two people changed: both values, and which one stays. */
function Both({ field, theirs, mine, picked, onPick }: { field: FieldDef; theirs: RecordRow; mine: unknown; picked?: 'theirs' | 'mine'; onPick: (which: 'theirs' | 'mine') => void }) {
  const names = useChosen(field.ref ?? '', field.type === 'lookup' && typeof mine === 'string' ? [mine] : []); const own = { ...theirs, _masked: [], [field.key]: mine, _labels: { ...theirs._labels, [field.key]: names.get(String(mine)) ?? theirs._labels?.[field.key] ?? '' } } as RecordRow;
  return (
    <fieldset className="ss-both"><legend>{field.label}</legend>
      <Radio.Group vertical value={picked} onChange={(e) => onPick(e.target.value as 'theirs' | 'mine')} options={[{ value: 'theirs', label: <>Saved now: <FieldValue field={field} record={theirs} compact /></> }, { value: 'mine', label: <>Yours: <FieldValue field={field} record={own} compact /></> }]} />
    </fieldset>
  );
}

const CHECKED = ['text', 'email', 'phone', 'url', 'number', 'currency', 'percent'];

function Fields({ object, open, onClose, record, defaults, defaultLabels, onSaved, notice, focus, carriesOn, foot, closingRef, back, onDirty, adds }: Omit<Props, 'title'> & { /** What the button of a new record says, when the window has a name of its own. */ adds?: string;  foot: HTMLElement | null; closingRef: { current: () => void } | null; /** Added for a field of another form: its name. */ back?: string; onDirty?: (dirty: boolean) => void }) {
  const { object: getObject, meta, option, picklist } = useMeta();
  const def = getObject(object)!;
  const { message, notification } = App.useApp();
  const [form] = Form.useForm();
  const save = useSaveRecord(object);
  const [dirty, setDirtyHere] = useState(false); const setDirty = (d: boolean) => { setDirtyHere(d); onDirty?.(d); };
  // A new member starts with what the agency requires, and nothing else until asked.
  const [allFields, setAllFields] = useState(false);
  // Which parts of a long form stand open, and what the server marked on a field that had to be shown first.
  const [opened, setOpened] = useState<string[] | null>(null); const [marked, setMarked] = useState<Array<{ name: string; errors: string[] }>>([]);
  useEffect(() => {
    if (!marked.length) return undefined;
    // After the fields it names have appeared: one that was just put on the form takes a message only a moment later.
    const say = setTimeout(() => form.setFields(marked), 50); const go = setTimeout(() => form.scrollToField(marked[0]!.name, { behavior: 'smooth', block: 'center' }), 350);
    return () => { clearTimeout(say); clearTimeout(go); };
  }, [marked, form]);
  const creating = !record;
  // Added from the page of a member it is for that member: the page says who, so the form does not ask again. The field stays in the form, for the lists that go by it.
  const { pathname } = useLocation(); const settled = creating && typeof defaults?.member_id === 'string' && pathname === `/o/member/${defaults.member_id}` ? 'member_id' : null;
  // What the form was opened with, and after somebody else's change what stands there now.
  const [refused, setRefused] = useState<string | null>(null); const refusedRef = useRef<HTMLDivElement>(null);
  // A refusal stands in the form, where the person is looking, until the next try. A passing message above the page is easily missed.
  useEffect(() => { if (refused) refusedRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [refused]);
  useEffect(() => setRefused(null), [open]);
  const [base, setBase] = useState(record ?? null); const [clash, setClash] = useState<{ fields: FieldDef[]; mine: Record<string, unknown>; by: string | null } | null>(null); const [picked, setPicked] = useState<Record<string, 'theirs' | 'mine'>>({});
  const [leaving, setLeaving] = useState(false); const [added, setAdded] = useState<string[]>([]); const phone = useSize() === 'phone';
  const fields = useMemo(() => editableFields(def, creating), [def, creating]);
  const values = Form.useWatch([], form) as Record<string, unknown> | undefined;
  const draft = useFormDraft(def.addOnly ? null : placeOf(object, record, defaults, def), open, CLOSED.some((k) => isSet(record?.[k]) || isSet(defaults?.[k])) ? null : `${meta.agency.id}:${meta.user.id}`);
  const mayHold = !back && !def.addOnly;

  const begin = () => {
    form.resetFields();
    const initial: Record<string, unknown> = {};
    if (record) {
      for (const key of fields.keys()) if (!record._masked?.includes(key)) initial[key] = record[key] ?? undefined;
    } else {
      Object.assign(initial, startValues(fields, meta.user.id));
      Object.assign(initial, defaults);
    }
    form.setFieldsValue(initial); setBase(record ?? null); setClash(null); setPicked({}); setLeaving(false); setAdded([]);
    setDirty(false);
    setAllFields(Boolean(carriesOn)); setOpened(null); setMarked([]);
  };
  // What the page behind loads again never takes away what is being typed.
  const from = JSON.stringify([record?.updated_at, defaults]); const start = useRef(begin); const typed = useRef(false); useEffect(() => { start.current = begin; typed.current = dirty; });
  useEffect(() => { if (open && !typed.current) start.current(); }, [open, from]);

  // A record added from a case opens with what the case already says: its program and health plan. What was typed stays.
  const caseId = !record && typeof defaults?.episode_id === 'string' ? defaults.episode_id : null;
  useEffect(() => {
    const wanted = ['program_id', 'payer_id'].filter((key) => fields.has(key));
    if (!open || !caseId || !wanted.length) return undefined;
    let gone = false;
    void api<Record<string, unknown>>(`/api/o/episode/${caseId}`).then((from) => {
      if (!gone) form.setFieldsValue(Object.fromEntries(wanted.filter((key) => from[key] && !form.getFieldValue(key)).map((key) => [key, from[key]])));
    }).catch(() => undefined); // Only a convenience: the fields stay to be chosen by hand.
    return () => { gone = true; };
  }, [open, caseId, fields, form]);

  useEffect(() => {
    if (!open || !focus) return undefined;
    const t = setTimeout(() => { form.scrollToField(focus, { behavior: 'smooth', block: 'center' }); (form.getFieldInstance(focus) as { focus?: () => void } | undefined)?.focus?.(); }, 350);
    return () => clearTimeout(t);
  }, [open, focus, form]);

  const close = () => { if (dirty) setLeaving(true); else onClose(); };
  useEffect(() => { if (closingRef) closingRef.current = close; });
  const discard = () => { draft.drop(); setDirty(false); onClose(); };

  /** What was changed in this form, beside what stood there when it was opened. */
  const changes = (input: Record<string, unknown>): Record<string, unknown> => {
    const payload: Record<string, unknown> = {};
    for (const key of fields.keys()) {
      if (!(key in input)) continue;
      const next = input[key] === undefined ? null : input[key];
      if (base) {
        if (base._masked?.includes(key) && (next === null || next === '')) continue;
        if (JSON.stringify(base[key] ?? null) === JSON.stringify(next)) continue;
      } else if (next === null || next === '') continue;
      payload[key] = next;
    }
    return payload;
  };
  /** Somebody else saved first. Their other fields come in; a field that both changed is asked about. */
  const meet = async (mine: Record<string, unknown>, paths: string[]) => {
    const theirs = await api<RecordRow>(`/api/o/${object}/${record!.id}`);
    form.setFieldsValue(Object.fromEntries([...fields.keys()].filter((k) => !(k in mine) && !theirs._masked?.includes(k)).map((k) => [k, theirs[k] ?? undefined])));
    setBase(theirs); setPicked({}); setClash({ fields: paths.map((p) => fields.get(p)).filter((f): f is FieldDef => Boolean(f)), mine, by: meta.people.find((p) => p.id === theirs.updated_by)?.name ?? null });
  };
  const pick = (field: FieldDef, which: 'theirs' | 'mine') => { setPicked({ ...picked, [field.key]: which }); form.setFieldValue(field.key, (which === 'mine' ? clash!.mine[field.key] : base![field.key]) ?? undefined); };

  const submit = async () => {
    let input: Record<string, unknown>;
    if (clash?.fields.some((f) => !picked[f.key])) { message.error('Choose which value to keep.'); return; }
    try {
      // What the opener set and the form does not show goes along as well.
      input = { ...(record ? {} : defaults), ...(await form.validateFields()) };
    } catch (error) {
      const wrong = (error as { errorFields?: Array<{ name: Array<string | number> }> }).errorFields ?? []; unfold(wrong.map((w) => String(w.name[0])));
      // Two or more are listed above the form (ui/antd.tsx), and the cursor goes there.
      if (wrong.length === 1) form.scrollToField(wrong[0]!.name, { behavior: 'smooth', block: 'center' });
      return;
    }
    setRefused(null);
    const payload = changes(input);
    if (base) { payload._version = base.updated_at; payload._was = Object.fromEntries(Object.keys(payload).filter((k) => k !== '_version').map((k) => [k, base[k] ?? null])); }
    try {
      const saved = await save.mutateAsync({ id: record?.id, values: payload });
      // Billing setup under change control answers with a note that the change waits for a second person's approval.
      const { _pending: pending, _merged: merged } = saved as { _pending?: unknown; _merged?: boolean };
      if (typeof pending === 'string') message.info(pending, 8);
      else message.success(merged ? `${def.label} saved. Someone else’s changes to other fields were kept.` : record ? `${def.label} saved` : `${def.label} created`);
      const { _note: note } = saved as { _note?: unknown }; if (typeof note === 'string') notification.warning({ title: note, duration: 0 });
      draft.drop(); setDirty(false);
      onSaved?.(saved);
      onClose();
    } catch (error) {
      setLeaving(false);
      if (error instanceof ApiError && error.code === 'record_changed') { try { await meet(payload, error.fields.map((f) => f.path)); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not load the record.'); } return; }
      if (error instanceof ApiError && error.fields.length) {
        const known = error.fields.filter((f) => fields.has(f.path));
        const marks = known.map((f) => ({ name: f.path, errors: [f.message.replace(/^[^:]+:\s*/, '').replace(/^./, (c) => c.toUpperCase())] }));
        // A field that is not in front of the person (short form, closed part, other step, hidden by an answer) is brought up, and its reason is said with its name.
        const unseen = error.fields.filter((f) => !onScreen(f.path));
        form.setFields(marks); unfold(known.map((f) => f.path)); setMarked(marks);
        if (unseen.length) setRefused(unseen.map((f) => named(f.path, f.message)).join(' '));
      } else setRefused(error instanceof Error ? error.message : 'Could not save.');
    }
  };

  // While adding a person or organization, warn when a matching record already exists.
  const DUP_KEYS = ['first_name', 'last_name', 'name', 'date_of_birth', 'cin', 'phone', 'email', 'npi', 'payer_id'];
  const dupValues = Object.fromEntries(DUP_KEYS.filter((k) => values?.[k]).map((k) => [k, values![k]]));
  const [dupKey, setDupKey] = useState('');
  useEffect(() => { const t = setTimeout(() => setDupKey(JSON.stringify(dupValues)), 600); return () => clearTimeout(t); });
  const dupEnabled = open && creating && ['member', 'lead', 'contact', 'organization', 'payer'].includes(object) && dupKey.length > 2;
  const duplicates = useQuery({ queryKey: ['dup-check', object, dupKey], enabled: dupEnabled, queryFn: () => api<{ askSupervisor?: boolean; candidates: Array<{ id: string; name: string; reasons: string[] }>; hidden: number }>('/api/duplicates/check', { json: { object, values: JSON.parse(dupKey) } }) });

  // The result follows from the stage chosen here, before the server keeps it.
  const stage = def.stageField ? fields.get(def.stageField) : undefined;
  const valueOf = (key: string) => (key === 'result' && stage?.picklist ? resultOf(option(stage.picklist, values?.[stage.key])) : values?.[key] ?? null);
  const visible = (field: FieldDef) => (!field.visibleWhen || field.visibleWhen.in.includes(valueOf(field.visibleWhen.field))) && (!field.underAge || youngerThan(values?.[field.underAge.field], field.underAge.years));
  // A list whose choices go with another answer: it waits for that answer, and a choice that no longer fits is taken out.
  const goesWith = (field: FieldDef): { among?: string[] | null; first?: string; filters?: Filter[] } => {
    if (field.offers) return { filters: [{ field: field.offers.key, op: 'eq', value: valueOf(field.offers.from) }] };
    const parent = field.dependsOn && fields.get(field.dependsOn.field); if (!parent) { const fits = field.picklist ? inStage(picklist(field.picklist)?.options, values?.stage ?? record?.stage) : null; return fits ? { among: fits } : {}; }
    const at = values?.[parent.key]; return at === undefined || at === null || at === '' ? { first: parent.label } : { among: field.dependsOn!.map[String(at)] ?? null };
  };
  /** The day of the record: some values of a list belong to a time. */
  const on = def.dateField ? (values?.[def.dateField] as string | undefined) : undefined; const day = on ? (on.length === 10 ? on : zoned(on).format('YYYY-MM-DD')) : undefined;
  const tidy = (changed: Record<string, unknown>) => {
    for (const field of fields.values()) {
      if (!field.dependsOn || !(field.dependsOn.field in changed)) continue;
      const at = changed[field.dependsOn.field]; const fits = at === undefined || at === null ? [] : field.dependsOn.map[String(at)]; const had = form.getFieldValue(field.key) as string | string[] | undefined; if (!fits || !had) continue;
      const left = Array.isArray(had) ? had.filter((v) => fits.includes(v)) : fits.includes(had) ? had : undefined; if (JSON.stringify(left) !== JSON.stringify(had)) form.setFieldValue(field.key, left);
    }
  };
  const needed = (field: FieldDef) => isNeeded(field, values, base);
  const quick = creating && (object === 'member' || object === 'referral' || object === 'task') && !allFields;
  const partsOf = (short: boolean) => def.sections
    .map((section) => ({ ...section, fields: section.fields.map((key) => fields.get(key)).filter((f): f is FieldDef => Boolean(f) && (!short || Boolean(f!.quickAdd || (f!.required && !(object !== 'member' && f!.default !== undefined))))) }))
    .filter((section) => section.fields.length);
  // How to reach a new person or place is asked among the first fields, not in a part that starts closed.
  const reachFirst = (parts: ReturnType<typeof partsOf>) => {
    if (!creating || parts.length < 2) return parts;
    const up = ['phone', 'email'].map((type) => parts.flatMap((x) => x.fields).find((f) => f.type === type && !/fax/.test(f.key))).filter((f): f is FieldDef => Boolean(f) && !parts[0]!.fields.includes(f!));
    if (!up.length) return parts;
    return parts.map((x, i) => (i === 0 ? { ...x, fields: [...x.fields, ...up] } : { ...x, fields: x.fields.filter((f) => !up.includes(f)) })).filter((x) => x.fields.length);
  };
  const sections = reachFirst(partsOf(quick));
  // A new record opens with the parts that must be filled in, and the first one; a part that is seldom used is one line until it is needed (Midday's panel, and
  // Jobber's "Add email" on a phone). A record that exists shows all its parts. A part with a field that was refused opens by itself.
  const startOpen = sections.filter((s, i) => !creating || (!s.collapsed && (i === 0 || s.fields.some((f) => visible(f) && needed(f))))).map((s) => s.key); const openNow = opened ?? startOpen;

  /** Whether the person has this field in front of them. */
  const onScreen = (key: string) => sections.some((s) => (sections.length === 1 || openNow.includes(s.key)) && s.fields.some((f) => f.key === key && visible(f)));
  /** Opens whatever part of the form a field stands in: all fields or a closed part. */
  const reveal = (keys: string[]) => {
    const short = keys.some((k) => !sections.some((s) => s.fields.some((f) => f.key === k)));
    const all = partsOf(quick && !short); const holds = all.filter((s) => s.fields.some((f) => keys.includes(f.key)));
    if (!holds.length) return;
    if (quick && short) setAllFields(true);
    setOpened([...new Set([...openNow, ...holds.map((s) => s.key)])]);
  };
  const named = (path: string, said: string) => {
    const label = def.fields.find((f) => f.key === path)?.label ?? fields.get(path)?.label; const words = said.replace(/^[^:]+:\s*/, '').replace(/^./, (c) => c.toUpperCase());
    return !label ? said : words.toLowerCase().includes(label.toLowerCase()) ? words : `${label}: ${words}`;
  };

  /** A field that was filled in and left is checked by the server's own rules, so that a wrong number is found before the save. */
  const asked = useRef(new Map<string, string>());
  const left = (field: FieldDef, e: FocusEvent<HTMLElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null) || !CHECKED.includes(field.type)) return;
    // The box itself hands over its last form first.
    window.setTimeout(() => {
      const value = form.getFieldValue(field.key) as unknown; const text = JSON.stringify(value ?? null); if (value === undefined || value === null || value === '' || asked.current.get(field.key) === text || JSON.stringify(record?.[field.key] ?? null) === text || (typeof value === 'number' && numberProblem(value, { min: field.min, max: field.max, precision: field.type === 'currency' ? 2 : field.decimals }))) return; asked.current.set(field.key, text);
      void api<{ problem: string | null }>(`/api/o/${object}/check`, { json: { id: record?.id ?? null, field: field.key, value } }).then(({ problem }) => {
        if (problem && JSON.stringify(form.getFieldValue(field.key) ?? null) === text) form.setFields([{ name: field.key, errors: [problem.replace(/^[^:]+:\s*/, '').replace(/^./, (c) => c.toUpperCase())] }]);
      }).catch(() => undefined); // The save says it as well.
    }, 0);
  };

  // On a phone a new record asks for what is needed and what already has an answer; every other field is one line that opens it
  // (after Jobber's "Add email"). A form of up to eight fields is one column.
  const few = sections.reduce((n, x) => n + x.fields.filter(visible).length, 0) <= 8;
  const filled = (field: FieldDef) => { const v = form.getFieldValue(field.key) as unknown; return field.type === 'boolean' || (v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)); };
  const waits = (field: FieldDef) => phone && creating && !needed(field) && !added.includes(field.key) && !filled(field);
  const add = (field: FieldDef) => { setAdded((had) => [...had, field.key]); window.setTimeout(() => document.querySelector<HTMLElement>(`.ss-form-drawer [data-field="${field.key}"] :is(input, textarea, [contenteditable])`)?.focus(), 0); };
  // The smaller group carries the mark: a form of mostly free fields says "(required)" at the few, one of mostly required fields "(optional)" at the rest.
  const all = sections.flatMap((x) => x.fields.filter(visible)); const mostFree = all.filter((f) => !needed(f)).length > all.length / 2;
  const requiredWords = mostFree ? (label: ReactNode, { required }: { required: boolean }) => (required ? <>{label}<span className="ant-form-item-optional">(required)</span></> : label) : undefined;
  const renderSection = (section: (typeof sections)[number]) => (
    <Row gutter={16}>
      {sectionActionFor(object, section.key) && <Col span={24}>{sectionActionFor(object, section.key)!(form)}</Col>}
      {section.fields.filter((f) => visible(f) && !waits(f)).map((field) => (
        // eslint-disable-next-line react-hooks/refs -- `left` runs when the field is left, never while the form is drawn
        <Col key={field.key} data-field={field.key} className={field.key === settled ? 'rf-settled' : undefined} onBlur={(e) => left(field, e)} {...span(few || field.type === 'textarea' || field.type === 'richtext' ? 1 : section.columns)}>
          <Form.Item
            name={field.key}
            label={field.label}
            tooltip={field.help}
            valuePropName={field.type === 'boolean' ? 'value' : 'value'}
            rules={[...(needed(field) ? [{ required: true, message: isRequired(field.label) }] : []), ...formatRules(field)]}
            validateDebounce={formatRules(field).length ? 700 : undefined}
            extra={record?._masked?.includes(field.key) && field.apart ? 'Confidential. It is changed on the member’s page.' : record?._masked?.includes(field.key) ? (field.kind || field.display === 'masked' ? 'Not shown here. Blank keeps the current value.' : 'Hidden for your role. Blank keeps the current value.') : PEOPLE.includes(object) && (field.type === 'phone' || field.type === 'email') && values?.[field.key] ? <AddressNote channel={field.type === 'phone' ? 'sms' : 'email'} value={values[field.key]} was={record?.[field.key]} id={record?.id} /> : undefined}
          >
            <FieldInput field={field} {...goesWith(field)} day={day} pipeline={field.key === def.stageField ? (values?.[def.processField ?? ''] as string | undefined) : undefined} initialLabel={record?._labels?.[field.key] ?? defaultLabels?.[field.key]} />
          </Form.Item>
        </Col>
      ))}
      {section.fields.filter((f) => visible(f) && waits(f)).map((field) => (
        <Col key={field.key} span={24}><Button type="link" className="ss-form-add" icon={<Icon name="plus" size={16} />} aria-label={`Add ${field.label}`} onClick={() => add(field)}>{field.label}</Button></Col>
      ))}
    </Row>
  );

  /** Opens the part a field stands in, and on a phone the field itself when it waits behind its "+ Label". */
  const unfold = (keys: string[]) => { reveal(keys); setAdded((had) => [...new Set([...had, ...keys])]); };
  const offered = draft.found && !dirty && !carriesOn ? draft.found : null;
  const footer = leaving ? (
    <div className="ss-drawer-footer is-leaving" role="alertdialog" aria-label="Unsaved changes">
      <b>Unsaved changes</b>
      <Button danger onClick={discard}>Discard</Button>
      {mayHold && creating && <Button data-saves onClick={() => { void draft.flush(); message.success('Kept for later'); onClose(); }}>Save for later</Button>}
      {!creating && <Button data-saves loading={save.isPending} onClick={() => void submit()}>Save</Button>}
      <Button type="primary" autoFocus onClick={() => setLeaving(false)}>Keep editing</Button>
    </div>
  ) : (
    <div className="ss-drawer-footer">
      <Button onClick={close}>{back ? `Back to ${back}` : 'Cancel'}</Button>
      <Button type="primary" loading={save.isPending} onClick={() => void submit()}>{creating ? (adds ?? `Add ${def.label.toLowerCase()}`) : 'Save'}</Button>
    </div>
  );

  return (
    <>
      {foot && createPortal(footer, foot)}
      {notice}
      {offered && <Notice of={[{ tone: 'info', title: `Draft from ${formatDateTime(offered.at)}`, action: <Space size={8}><Button size="small" onClick={draft.drop}>Discard draft</Button><Button size="small" onClick={() => { form.setFieldsValue(offered.values); setAllFields(true); setDirty(true); }}>Continue draft</Button></Space> }]} />}
      {clash && (
        <section className="ss-clash" role="alert">
          <b>{clash.by ?? 'Someone else'} saved this {def.label.toLowerCase()} while you were editing</b>
          {clash.fields.map((f) => <Both key={f.key} field={f} theirs={base!} mine={clash.mine[f.key]} picked={picked[f.key]} onPick={(w) => pick(f, w)} />)}
        </section>
      )}
      {dupEnabled && duplicates.data?.candidates.length ? (
        <Alert
          type="warning" showIcon className="ss-gap-bottom" title={`Possible duplicate: ${duplicates.data.candidates.length === 1 ? '1 matching record' : `${duplicates.data.candidates.length} matching records`}`}
          description={<Space orientation="vertical" size={2}>{duplicates.data.candidates.slice(0, 4).map((c) => <span key={c.id}><Link to={recordPath(object, c.id)} target="_blank">{c.name}</Link> <Typography.Text type="secondary">({c.reasons.join(', ')})</Typography.Text></span>)}</Space>}
        />
      ) : null}
      {dupEnabled && duplicates.data?.askSupervisor ? <Alert type="warning" showIcon className="ss-gap-bottom" title="Ask a supervisor to check for an existing record" /> : null}
      <div ref={refusedRef}><Notice of={[refused && { tone: 'bad', title: refused }]} /></div>
      <Form form={form} layout="vertical" requiredMark={requiredWords} onValuesChange={(changed: Record<string, unknown>) => { setDirty(true); tidy(changed); if (mayHold) { const all = { ...(form.getFieldsValue(true) as Record<string, unknown>) }; draft.keep(record ? changes(all) : all); } }} scrollToFirstError onFinish={() => void submit()}
        // Enter in a date, time or dropdown field picks the value; it never saves the whole form half-filled.
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).closest('.ant-picker, .ant-select')) e.preventDefault(); }}>
        {sections.length > 1 ? (
          <Collapse
            ghost
            className="ss-form-parts" activeKey={[sections[0]?.key ?? '', ...openNow]} onChange={(keys) => setOpened([keys].flat().map(String))}
            items={sections.map((section) => ({ key: section.key, label: <Typography.Text strong>{section.label}</Typography.Text>, children: renderSection(section), forceRender: true }))}
          />
        ) : sections[0] ? renderSection(sections[0]) : null}
        {quick && <Button type="link" className="ss-form-all" onClick={() => setAllFields(true)}>All fields</Button>}
        <button type="submit" hidden aria-hidden />
      </Form>
    </>
  );
}
