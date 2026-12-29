import { DocumentInput } from './DocumentInput';
import { STATE_NAMES } from '../lib/us-states';
import { DrugName } from './DrugName';
import { cinNote, mbiNote } from '../lib/cin';
import { formatDate } from '../lib/format';
import { Button, Form, Input, InputNumber, Radio, Select, Switch, Typography } from 'antd';
import { Stars } from './Stars';
import { DatePicker, TimePicker } from './pickers';
import { useQuery } from '@tanstack/react-query';
import { agencyNow, fromAgencyWall, toAgencyWall } from '../lib/agencyTime';
import dayjs, { type Dayjs } from 'dayjs';
import { lazy, Suspense, useContext, useState, type ComponentProps } from 'react';
import { findRecords, nothingFound, useChosen, type LookupPurpose } from '../lib/lookup';
import { useAgencyZone, useClockZone, useMeta } from '../lib/meta';
import { inProcess } from '../lib/pipeline';
import { api } from '../lib/api';
import type { FieldDef, Filter, PicklistOption } from '../lib/types';
import { searchBox } from '../ui/Choose';
import { AddressInput } from './AddressInput';
import { FileInput } from './FileInput';
import { InPlace } from './in-place';
import { ListInput } from './ListInput';
import { StreetInput } from './StreetInput';
import { ZoneSelect } from '../modules/calendar/shared';
import { hasShape, Typed } from './Typed';
import { DATE_FORMATS, DATETIME_FORMATS } from '../lib/dates-input';

const RichText = lazy(() => import('../lib/richtext').then((m) => ({ default: m.RichTextEditor })));
interface InputProps<T = unknown> { value?: T; onChange?: (value: T | null) => void; id?: string; disabled?: boolean; /** Its name for a screen reader, where no label of a form points at it. */ 'aria-label'?: string }

/** A date (YYYY-MM-DD) or, with `showTime`, a moment (ISO) in the agency's time zone. */
const zoneShort = (tz: string) => new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date()).find((x) => x.type === 'timeZoneName')?.value ?? tz;
export function DateInput({ value, onChange, id, disabled, showTime, className = 'ss-full', disabledDate, placeholder, size, allowClear, format, open, 'aria-label': label, min, max, what: named }: InputProps<string> & { /** The first and last day that can be chosen: a date, or 'today'. The calendar offers no other day, and a typed one is refused in words. A moment with `max="today"` also stops at this time of day. */ min?: string | null; max?: string | null; /** What the date is, for the words of a refusal. */ what?: string; /** Opens its calendar at once, where the press that showed it already asked for a date. */ open?: boolean; showTime?: boolean; className?: string; disabledDate?: (day: Dayjs) => boolean; placeholder?: string; size?: 'small'; allowClear?: boolean; format?: string; 'aria-label'?: string }) {
  // A time is typed in the zone in which times are shown; a day is the agency's.
  const agency = useAgencyZone(); const clock = useClockZone(); const tz = showTime ? clock : agency;
  const shown = value ? (showTime ? toAgencyWall(value, tz) : dayjs(value)) : null;
  const pick = (date: Dayjs | null) => onChange?.(date ? (showTime ? fromAgencyWall(date, tz) : date.format('YYYY-MM-DD')) : null);
  const day = (bound?: string | null) => (bound === 'today' ? agencyNow(tz).format('YYYY-MM-DD') : bound ? bound.slice(0, 10) : null);
  const first = day(min); const last = day(max);
  const outside = (d: Dayjs) => { const key = d.format('YYYY-MM-DD'); return Boolean((first && key < first) || (last && key > last)); };
  const todayOpen = !outside(agencyNow(tz).startOf('day'));
  // A moment that may not lie ahead: the hours and minutes after this one are not offered today.
  const hours = showTime && max === 'today' ? (d: Dayjs | null) => { const at = agencyNow(tz); if (!d || !d.isSame(at, 'day')) return {}; const after = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i); return { disabledHours: () => after(at.hour() + 1, 24), disabledMinutes: (h: number) => (h === at.hour() ? after(at.minute() + 1, 60) : []) }; } : undefined;
  const words = (d: Dayjs) => {
    const key = d.format('YYYY-MM-DD'); const es = document.documentElement.lang === 'es'; const what = named ?? label ?? (es ? 'La fecha' : 'Date');
    if (last && key > last) return max === 'today' ? (es ? `${what} no puede ser en el futuro.` : `${what} can’t be in the future.`) : es ? `${what} no puede ser después del ${formatDate(last)}.` : `${what} can’t be after ${formatDate(last)}.`;
    if (first && key < first) return min === 'today' ? (es ? `${what} no puede ser en el pasado.` : `${what} can’t be in the past.`) : es ? `${what} no puede ser antes del ${formatDate(first)}.` : `${what} can’t be before ${formatDate(first)}.`;
    return null;
  };
  const tooLate = showTime && max === 'today' ? (d: Dayjs) => (d.isAfter(agencyNow(tz).add(5, 'minute')) ? `${d.format('MMM D, YYYY h:mm A')} has not happened yet. Type the date and the time it happened.` : null) : undefined;
  return (
    <DatePicker
      id={id}
      disabled={disabled} autoFocus={open} defaultOpen={open}
      className={className} disabledDate={disabledDate || first || last ? (d: Dayjs) => outside(d) || Boolean(disabledDate?.(d)) : undefined} disabledTime={hours} refusal={words} tooLate={tooLate} placeholder={placeholder} size={size} allowClear={allowClear} aria-label={label}
      showTime={showTime ? { format: 'h:mm A', minuteStep: 5, use12Hours: true } : false}
      format={format ?? (showTime ? DATETIME_FORMATS : DATE_FORMATS)}
      value={shown}
      showNow={false}
      showToday={false}
      renderExtraFooter={() => todayOpen && !disabledDate?.(agencyNow(tz)) && <Button type="link" size="small" onClick={() => pick(showTime ? agencyNow(tz) : agencyNow(tz).startOf('day'))}>{showTime ? 'Now' : 'Today'}</Button>}
      onChange={(date) => pick(date)}
      {...(showTime && clock !== agency ? { suffix: <span className="ss-zone">{zoneShort(clock)}</span> } : {})}
    />
  );
}

/** The last day of a period in a form: nothing before the first day, which is the form's field named `since`, is offered. */
export function DateSince({ since, ...props }: ComponentProps<typeof DateInput> & { since: NonNullable<ComponentProps<typeof Form.Item>['name']> }) {
  const form = Form.useFormInstance();
  const first = Form.useWatch(since, form) as string | undefined;
  return <DateInput {...props} min={first ?? props.min} />;
}

export function TimeInput({ value, onChange, id, disabled }: InputProps<string>) {
  return <TimePicker id={id} disabled={disabled} className="ss-full" use12Hours format="h:mm A" minuteStep={5} needConfirm={false} value={value ? dayjs(value, 'HH:mm') : null} onChange={(time) => onChange?.(time ? time.format('HH:mm') : null)} />;
}

/** The last line of a list of records: add one that is not there yet. */
const NEW = '+new';
export function LookupInput({ value, onChange, id, disabled, object, initialLabel, filters, placeholder, onPick, purpose, fixed, 'aria-label': label }: InputProps<string> & { /** It always has an answer (required, or a list that starts with one): it is changed, never emptied. */ fixed?: boolean; object: string; purpose?: LookupPurpose; onPick?: (name: string | null) => void; initialLabel?: string; filters?: Filter[]; placeholder?: string }) {
  const { object: getObject, can } = useMeta();
  const [search, setSearch] = useState('');
  // Somebody who may add this kind of record adds it from here, in the same drawer.
  const start = useContext(InPlace); const def = getObject(object); const adds = start && def && can(`${object}.create`) && !def.addOnly && !def.kept && !def.hidden;
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(value && initialLabel ? { id: value, name: initialLabel } : null);
  const query = useQuery({
    queryKey: ['lookup', object, search, filters, purpose],
    queryFn: () => findRecords(object, { q: search, filters, purpose }),
    staleTime: 10_000,
  });
  const unnamed = query.data && value && !initialLabel && picked?.id !== value && !query.data.options.some((o) => o.id === value) ? [value] : [];
  const chosen = useChosen(object, unnamed);
  const options = [...(query.data?.options ?? [])];
  if (value && picked?.id === value && !options.some((o) => o.id === value)) options.unshift(picked);
  if (value && !options.some((o) => o.id === value)) options.unshift({ id: value, name: initialLabel ?? chosen.get(value) ?? '…' });
  return (
    <Select
      id={id}
      aria-label={label ?? (id ? undefined : placeholder ?? def?.label)}
      disabled={disabled}
      showSearch={{ filterOption: false, onSearch: setSearch }}
      allowClear={!fixed}
      className="ss-full"
      placeholder={placeholder ?? `Search ${getObject(object)?.plural.toLowerCase() ?? 'records'}`}
      loading={query.isFetching}
      value={value ?? undefined}
      onChange={(next) => { if (next === NEW) { start!(object, search, (made) => { setPicked(made); onPick?.(made.name); onChange?.(made.id); }); return; } const hit = options.find((o) => o.id === next) ?? null; setPicked(hit); onPick?.(hit?.name ?? null); onChange?.(next ?? null); }}
      options={[...options.map((o) => ({ value: o.id, label: o.name, subtitle: o.subtitle ?? null })), ...(adds && !query.isFetching ? [{ value: NEW, label: `New ${def.label.toLowerCase()}…`, subtitle: null }] : [])]}
      optionRender={(o) => <span className="cal-option"><span>{o.label}</span>{(o.data as { subtitle?: string | null }).subtitle && <Typography.Text type="secondary">{(o.data as { subtitle?: string | null }).subtitle}</Typography.Text>}</span>}
      notFoundContent={nothingFound(query.data, query.isFetching)}
    />
  );
}

export function UserInput({ value, onChange, id, disabled, multiple, roles, only, placeholder, relative, members, reviewers, fixed, 'aria-label': label }: InputProps<string | string[]> & { /** It always has an answer (required, or a list that starts with one): it is changed, never emptied. */ fixed?: boolean; /** The person chosen is given members: who is not cleared is shown so and cannot be chosen. */ members?: boolean; /** The person chosen reviews or co-signs: only who may and can open the case, never oneself. */ reviewers?: boolean | { episode?: string | null }; /** Also offers whoever is looking, and their team: for filters. */ relative?: boolean; multiple?: boolean; placeholder?: string; roles?: string[]; only?: string[] }) {
  const { meta } = useMeta();
  // A field can be limited to certain roles by key. A role the agency made itself is not in any such list, so its people are offered too.
  const fits = (p: (typeof meta.people)[number]) => (!only || only.includes(p.id)) && (!roles?.length || roles.includes(p.role_key ?? '') || p.role_system === false);
  const episode = typeof reviewers === 'object' ? reviewers.episode ?? null : null;
  const may = useQuery({ queryKey: ['reviewers', episode], enabled: Boolean(reviewers), staleTime: 60_000, queryFn: () => api<{ people: Array<{ id: string }> }>('/api/actions/list_reviewers', { json: { episode_id: episode } }) }).data?.people;
  const people = meta.people.filter((p) => (p.status === 'active' && fits(p) && (!reviewers || Boolean(may?.some((r) => r.id === p.id)))) || p.id === value || (Array.isArray(value) && value.includes(p.id)));
  return (
    <Select
      id={id}
      aria-label={label}
      disabled={disabled}
      mode={multiple ? 'multiple' : undefined}
      showSearch={searchBox(people.length)}
      allowClear={!fixed}
      className="ss-full"
      placeholder={placeholder ?? "Select user"}
      value={value ?? undefined}
      onChange={(next) => onChange?.(next ?? null)}
      options={[...(relative ? [{ value: 'me', label: 'Me' }, ...(meta.membership.team_id || (Array.isArray(value) && value.includes('my_team')) ? [{ value: 'my_team', label: 'My team' }] : [])] : []), ...people.map((p) => ({ value: p.id, label: `${p.id === meta.user.id && !relative ? `${p.name} (me)` : p.name}${members && p.not_cleared ? ' (not cleared)' : ''}`, disabled: members && p.not_cleared && p.id !== value }))]}
    />
  );
}

const inDates = (o: PicklistOption, day: string) => (!o.start_date || day >= o.start_date) && (!o.end_date || day <= o.end_date);
export function PicklistInput({ value, onChange, id, disabled, picklist, multiple, pipeline, among, day, placeholder = 'Select', fixed, 'aria-label': label }: InputProps<string | string[]> & { /** It always has an answer (required, or a list that starts with one): it is changed, never emptied. */ fixed?: boolean; /** The day of the record, for values that have dates. Today when left out. */ day?: string | null; picklist: string; multiple?: boolean; pipeline?: string | null; among?: string[] | null; placeholder?: string }) {
  const { picklist: getPicklist } = useMeta();
  const current = new Set(Array.isArray(value) ? value : value ? [value] : []); const states = picklist === 'us_state';
  const options = (getPicklist(picklist)?.options ?? []).filter((o) => ((o.dated ? Boolean(day) && inDates(o, day!) : o.active !== false && (!day || inDates(o, day))) && !o.hidden && inProcess(o, pipeline) && (!among || among.includes(o.value))) || current.has(o.value));
  return (
    <Select
      id={id}
      aria-label={label}
      disabled={disabled}
      mode={multiple ? 'multiple' : undefined}
      showSearch={states ? { optionFilterProp: 'find' } : searchBox(options.length)}
      allowClear={!fixed}
      className="ss-full"
      placeholder={placeholder}
      value={value ?? undefined}
      onChange={(next) => onChange?.(next ?? null)}
      options={options.map((o) => ({ value: o.value, label: o.label, ...(states ? { find: `${o.label} ${STATE_NAMES[o.value] ?? ''}` } : {}) }))}
    />
  );
}

/** A list the agency keeps, for a field that stores the words themselves. Words from before the list was changed stay as they are. */
export function ListWords({ value, onChange, id, disabled, picklist }: InputProps<string> & { picklist: string }) {
  const { picklist: getPicklist } = useMeta(); const words = (getPicklist(picklist)?.options ?? []).filter((o) => o.active !== false).map((o) => o.label); if (value && !words.includes(value)) words.unshift(value);
  return <Select id={id} disabled={disabled} allowClear className="ss-full" placeholder="Select" showSearch={searchBox(words.length)} value={value || undefined} onChange={(v) => onChange?.(v ?? null)} options={words.map((w) => ({ value: w, label: w }))} />;
}

function AnswerInput({ value, onChange, id, disabled }: InputProps<boolean>) {
  return <Radio.Group id={id} disabled={disabled} optionType="button" value={value === true ? 'yes' : value === false ? 'no' : undefined} onChange={(e) => onChange?.(e.target.value === 'yes')}
    options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />;
}

function BooleanInput({ value, onChange, id, disabled }: InputProps<boolean>) {
  return <Switch id={id} disabled={disabled} checked={Boolean(value)} onChange={(checked) => onChange?.(checked)} checkedChildren="Yes" unCheckedChildren="No" />;
}

/** The unit a label names, such as "Temperature (°F)", for the sentence that says the allowed range. */
const unitOf = (label: string) => /\((%|°F|mg\/dL|lb|in|bpm|pt|ms|bytes|per minute|(?:business )?days|hours|minutes|months|years)(?=[ )])/.exec(label)?.[1];

/** Minutes, typed as hours and minutes. */
function DurationInput({ value, onChange, id, disabled }: InputProps<number>) {
  const hours = value === null || value === undefined ? null : Math.floor(value / 60); const minutes = value === null || value === undefined ? null : value % 60;
  const put = (h: number | null, m: number | null) => onChange?.(h === null && m === null ? null : (h ?? 0) * 60 + (m ?? 0));
  return (
    <span className="ss-duration">
      <InputNumber id={id} disabled={disabled} min={0} precision={0} suffix="h" aria-label="Hours" value={hours} onChange={(h) => put(h, minutes)} />
      <InputNumber disabled={disabled} min={0} max={59} precision={0} suffix="min" aria-label="Minutes" value={minutes} onChange={(m) => put(hours, m)} />
    </span>
  );
}

/** The right input for a field. Works as the child of an Ant Design Form.Item. */
/** `among` limits a list to the choices that go with another answer. `first` names the field to answer before this one. */
export function FieldInput({ field, initialLabel, pipeline, among, first, day, filters, ...props }: InputProps & { filters?: Filter[]; day?: string | null; field: FieldDef; initialLabel?: string; pipeline?: string | null; among?: string[] | null; first?: string }) {
  const p = props as InputProps<never>;
  const ends = { max: field.dates === 'not_future' || field.max === 0 ? 'today' : undefined, min: field.dates === 'not_past' ? 'today' : undefined, what: field.label };
  if (field.listOf) return <ListInput {...(p as object)} listOf={field.listOf} {...(field.placeholder ? { placeholder: field.placeholder } : {})} value={props.value as string[] | null} onChange={(v) => props.onChange?.(v)} />;
  if (/time_zone$/.test(field.key)) return <ZoneSelect {...(p as object)} allowClear={!field.required} placeholder="Agency default" value={props.value as string | null} onChange={(v) => props.onChange?.(v)} />;
  if (hasShape(field.format)) {
    const say = field.format === 'cin' ? cinNote(props.value) : field.format === 'mbi' ? mbiNote(props.value) : null;
    return <><Typed {...(p as object)} kind={field.format} placeholder={field.placeholder ?? formatHint(field.format)} {...(['ssn', 'ein', 'npi', 'zip'].includes(field.format) ? { inputMode: 'numeric' as const } : {})} maxLength={field.format === 'cin' ? 20 : undefined} value={props.value as string} onChange={(v) => props.onChange?.(v)} />{say ? <div className="ss-field-note" role="status">{say}</div> : null}</>;
  }
  if (field.format === 'mbi') return <><Input {...(p as object)} maxLength={14} value={props.value as string} onChange={(e) => props.onChange?.(e.target.value)} />{mbiNote(props.value) ? <div className="ss-field-note" role="status">{mbiNote(props.value)}</div> : null}</>;
  if (field.wordsFrom) return <ListWords {...(props as InputProps<string>)} picklist={field.wordsFrom} />;
  switch (field.type) {
    case 'richtext':
      if (field.custom) return <Suspense fallback={<Input.TextArea disabled autoSize={{ minRows: 4 }} />}><RichText id={props.id} ariaLabel={field.label} disabled={props.disabled} value={(props.value as string) ?? ''} onChange={(html: string) => props.onChange?.(html || null)} /></Suspense>;
      return <Input.TextArea {...(p as object)} autoSize={{ minRows: 3, maxRows: 14 }} maxLength={field.maxLength ?? 100000} placeholder={field.placeholder} onChange={(e) => props.onChange?.(e.target.value)} value={props.value as string} />;
    case 'textarea':
      if (field.display === 'address') return <AddressInput {...(props as InputProps<string>)} />;
      return <Input.TextArea {...(p as object)} autoSize={{ minRows: 3, maxRows: 14 }} maxLength={field.maxLength ?? 100000} placeholder={field.placeholder} onChange={(e) => props.onChange?.(e.target.value)} value={props.value as string} />;
    case 'number':
      if (field.display === 'rating') return <Stars {...(p as object)} count={field.max ?? 5} value={Number(props.value ?? 0)} onChange={(v) => props.onChange?.(v || null)} />;
      if (field.display === 'duration') return <DurationInput {...(props as InputProps<number>)} />;
      return <InputNumber {...(p as object)} className="ss-full" min={field.min} max={field.max} precision={field.decimals} data-unit={unitOf(field.label)} placeholder={field.placeholder} value={props.value as number} onChange={(v) => props.onChange?.(v)} />;
    case 'currency':
      return <InputNumber {...(p as object)} className="ss-full" prefix="$" min={field.min} max={field.max} placeholder={field.placeholder} precision={2} value={props.value as number} onChange={(v) => props.onChange?.(v)} />;
    case 'percent':
      return <InputNumber {...(p as object)} className="ss-full" suffix="%" min={field.min ?? 0} max={field.max} value={props.value as number} onChange={(v) => props.onChange?.(v)} />;
    case 'date': return field.after ? <DateSince since={field.after} {...(props as InputProps<string>)} {...ends} /> : <DateInput {...(props as InputProps<string>)} {...ends} />;
    case 'datetime': return <DateInput {...(props as InputProps<string>)} showTime {...ends} />;
    case 'time': return <TimeInput {...(props as InputProps<string>)} />;
    // A yes/no question with no default is unanswered until someone answers it: nothing is pre-selected (research p4
    // d_explain). Toggles with a default stay switches.
    case 'boolean': return field.default === undefined ? <AnswerInput {...(props as InputProps<boolean>)} /> : <BooleanInput {...(props as InputProps<boolean>)} />;
    case 'picklist': return <PicklistInput {...(props as InputProps<string | string[]>)} fixed={Boolean(field.required) || field.default !== undefined} disabled={props.disabled || Boolean(first)} placeholder={first ? `Choose ${first} first` : field.placeholder} among={among} day={day} picklist={field.picklist!} pipeline={pipeline} />;
    case 'multipicklist': return <PicklistInput {...(props as InputProps<string | string[]>)} disabled={props.disabled || Boolean(first)} placeholder={first ? `Choose ${first} first` : field.placeholder} among={among} day={day} picklist={field.picklist!} multiple />;
    case 'tags': return <Select {...(p as object)} mode="tags" className="ss-full" tokenSeparators={[',']} placeholder="Add tag" value={(props.value as string[]) ?? []} onChange={(v) => props.onChange?.(v)} open={false} suffix={null} />;
    case 'lookup':
      if (field.display === 'file') return <FileInput {...(props as InputProps<string>)} initialLabel={initialLabel} />;
      if (field.ref === 'document') return <DocumentInput {...(props as InputProps<string>)} filters={filters} initialLabel={initialLabel} />;
      return <LookupInput {...(props as InputProps<string>)} object={field.ref!} fixed={Boolean(field.required)} purpose={field.purpose} filters={filters} initialLabel={initialLabel} />;
    case 'user': return <UserInput {...(props as InputProps<string | string[]>)} fixed={Boolean(field.required)} roles={field.roles} only={field.people} members={['care_manager_id', 'backup_care_manager_id'].includes(field.key)} />;
    case 'email': return <Input {...(p as object)} type="email" placeholder={field.placeholder} inputMode="email" autoComplete="off" value={props.value as string} onChange={(e) => props.onChange?.(e.target.value)} />;
    case 'phone': return <Typed {...(p as object)} kind="phone" inputMode="tel" placeholder={field.placeholder ?? '(805) 555-0100'} value={props.value as string} onChange={(v) => props.onChange?.(v)} />;
    case 'url': return <Input {...(p as object)} inputMode="url" placeholder={field.placeholder ?? 'https://'} value={props.value as string} onChange={(e) => props.onChange?.(e.target.value)} />;
    default:
      if (field.drugName) return <DrugName {...(p as object)} kind={field.drugName} value={props.value as string} onChange={(v) => props.onChange?.(v)} />;
      if (field.type === 'text' && /(^|_)street$/.test(field.key)) return <StreetInput {...(p as object)} field={field.key} maxLength={field.maxLength} value={props.value} onChange={(v) => props.onChange?.(v)} />;
      return <Input {...(p as object)} maxLength={field.maxLength ?? 255} placeholder={field.placeholder ?? formatHint(field.format) ?? field.pattern?.replace(/9/g, '0')} autoComplete="off" value={props.value as string} onChange={(e) => props.onChange?.(e.target.value)} />;
  }
}

function formatHint(format: string | undefined): string | undefined {
  switch (format) {
    case 'cin': return '8 digits and a letter, e.g. 91234567A';
    case 'npi': return '10 digits';
    case 'ssn': return '9 digits';
    case 'zip': return '5 digits';
    case 'icd10': return 'e.g. Z59.00';
    case 'hcpcs': return 'e.g. G9008';
    case 'ein': return '9 digits';
    default: return undefined;
  }
}
