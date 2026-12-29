import { showRecordPanel } from './record-panels';
import { lazy, Suspense } from 'react';
import { Presence } from './Presence';
import { cinNote } from '../lib/cin';
import { dialOf, phoneNotes } from '../lib/phone-note';
import { Dial } from './Dial';
import { Stars } from './Stars';
import { ListNames } from './ListInput';
import { Structure } from './Structure';
import { LockOutlined } from '@ant-design/icons';
import { Avatar, Tag, Tooltip, Typography } from 'antd';
import { Link } from 'react-router';
import { formatDate, formatDateTime, formatDecimals, formatMinutes, formatMoney, formatNumber, formatPhone, formatTime, initials, timesWhole } from '../lib/format';
import { useChosen } from '../lib/lookup';
import { useMeta } from '../lib/meta';
import { zoneName } from '../modules/calendar/time';
import type { FieldDef, RecordRow } from '../lib/types';

const RichText = lazy(() => import('../lib/richtext').then((m) => ({ default: m.RichTextView })));
/** The words of a formatted text, for a line of a list. */
const plainOf = (html: string): string => new DOMParser().parseFromString(html.replace(/<(\/(p|li|h\d|div)|br\s*\/?)>/gi, '$& '), 'text/html').body.textContent?.replace(/\s+/g, ' ').trim() ?? '';

/** The name of a linked record that the answer did not name: asked for, never a word for its type. */
function RecordName({ object, id }: { object: string; id: string }) { return <>{useChosen(object, [id]).get(id) ?? '…'}</>; }

/** The one page where a record is read and worked on. A type that is not named here has the general record page (RecordPage). Every link, list and search leads
 * through `recordPath`, so that nobody lands on a second page for the same thing. */
const PAGES: Record<string, string> = {
  referral: '/referrals', referral_out: '/referrals-out', plan_form: '/plan-forms', resource: '/directory', resource_share: '/directory/shared',
  note: '/notes', group_session: '/notes/groups', care_plan: '/care-plans', care_plan_set: '/care-plans/templates', form_response: '/forms/responses', form_definition: '/setup/forms',
  document_template: '/documents/templates', signature_request: '/documents/signing', legacy_record: '/documents/prior-system', outside_record: '/clinical/outside-records',
  message_template: '/messages/templates', broadcast: '/messages/broadcasts', member_group: '/member-groups', prescription: '/prescriptions',
  exchange_file: '/exchange/files', exchange_profile: '/exchange/setup', exchange_connection: '/exchange/connections',
  grant: '/funding/grants', payment_batch: '/billing/payment-batches', report_release: '/reports/releases',
};
/** A record that is read and worked on inside its list, opened by a word in the address. "All fields and files" there leads to the general page (`?record=1`). */
const OPENED_IN: Record<string, (id: string) => string> = { eligibility_batch: (id) => `/eligibility?batch=${id}`, booking_page: (id) => `/calendar/booking-pages?page=${id}` };
export const recordPath = (object: string, id: string) => OPENED_IN[object]?.(id) ?? `${PAGES[object] ?? `/o/${object}`}/${id}`;
/** In the "More actions" of such a page: its audit trail, in a side panel on the page itself (RecordPanels.tsx). */
export const historyItem = (object: string, id: string) => ({ key: 'record', label: 'Audit trail', onClick: () => showRecordPanel({ what: 'history', object, id }) });
/** Beside it where the record's own page does not show its files. */
export const filesItem = (object: string, id: string) => ({ key: 'record-files', label: 'Files', onClick: () => showRecordPanel({ what: 'files', object, id }) });

export const STANDS = /status|stage|state$|outcome|decision|result/;
/** A worked-out field whose words are the values of a list: each is shown as that value, with its mark. */
const VALUES_OF: Record<string, string> = { case_stages: 'episode_stage' };

/** Shows one field of a record the way a person would read it. `compact` is for table cells. */
/** `plain`: how it stands is said in words only, because another column of the list carries the mark. */
export function FieldValue({ field, record, compact, plain }: { field: FieldDef; record: RecordRow; compact?: boolean; plain?: boolean }) {
  const { option, picklist, personName, can } = useMeta();
  const value = record[field.key];
  if (record._masked?.includes(field.key)) {
    if (field.apart) return <span className="ss-masked"><LockOutlined /> Confidential</span>;
    return <Tooltip title="Hidden for your role"><span className="ss-masked"><LockOutlined /> {String(value)}</span></Tooltip>;
  }
  if (value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) return <span className="ss-empty">—</span>;

  const values = VALUES_OF[field.key];
  if (values && typeof value === 'string' && !plain) {
    const options = picklist(values)?.options ?? [];
    return <span className="ss-tags">{value.split(', ').map((word) => { const opt = options.find((o) => o.label === word || o.value === word.toLowerCase()); return <Tag key={word} color={opt?.color && opt.color !== 'default' ? opt.color : undefined} variant="filled">{opt?.label ?? word}</Tag>; })}</span>;
  }

  // A stored zone (America/Los_Angeles) reads by its name.
  if (/time_zone$/.test(field.key)) return <>{zoneName(String(value))}</>;

  switch (field.type) {
    case 'picklist': {
      // Where the agency has its own name for the value, that is the one people read.
      const own = field.ownIn && !record._masked?.includes(field.ownIn.field) ? record[field.ownIn.field] : null;
      const opt = (own ? option(field.ownIn!.list, own) : undefined) ?? option(field.picklist, value);
      // The server may say a range more exactly to who may see it (a partner's referral count).
      const said = record?._labels?.[field.key]; if (said) return <>{said}</>;
      // A mark is only for how something stands and can move on (a status, a stage, a decision). Every other choice (a county, a US state, a count, a normal priority) is plain words.
      if (plain || value === 'normal' || !STANDS.test(field.key) || field.picklist === 'us_state') return <>{opt?.label ?? String(value)}</>;
      return <Tag color={opt?.color && opt.color !== 'default' ? opt.color : undefined} variant="filled">{opt?.label ?? String(value)}</Tag>;
    }
    case 'multipicklist':
      return <>{(value as string[]).map((v) => option(field.picklist, v)?.label ?? v).join(', ')}</>;
    case 'tags':
      return <span className="ss-tags">{(value as string[]).map((v) => <Tag key={v}>{v}</Tag>)}</span>;
    case 'lookup': {
      const label = record._labels?.[field.key] ?? (field.ref ? <RecordName object={field.ref} id={String(value)} /> : 'Restricted');
      return field.ref && can(`${field.ref}.view`) ? <Link to={recordPath(field.ref, String(value))} onClick={(e) => e.stopPropagation()}>{label}</Link> : <>{label}</>;
    }
    case 'user': {
      const name = record._labels?.[field.key] ?? personName(value);
      return <span className="ss-person"><Presence userId={String(value)}><Avatar size={compact ? 20 : 24} className="ss-avatar">{initials(name)}</Avatar></Presence><span>{name}</span></span>;
    }
    case 'date': return <span className="ss-keep">{formatDate(value)}</span>;
    case 'datetime': return <span className="ss-keep">{formatDateTime(value)}</span>;
    case 'time': return <>{formatTime(value)}</>;
    case 'currency': return <span className="ss-num">{formatMoney(value)}</span>;
    case 'number':
      if (field.display === 'rating') return <Stars disabled count={field.max ?? 5} value={Number(value)} className="ss-rating" />;
      if (field.display === 'duration') return <span className="ss-num">{formatMinutes(value)}</span>;
      return <span className="ss-num">{field.decimals !== undefined ? formatDecimals(value, field.decimals) : formatNumber(value)}</span>;
    case 'percent': return <span className="ss-num">{field.decimals !== undefined ? formatDecimals(value, field.decimals) : formatNumber(value)}%</span>;
    // Yes and No are words, without a mark: a mark is for a status that moves.
    case 'boolean': return <>{value ? 'Yes' : 'No'}</>;
    case 'email': return <a href={`mailto:${String(value)}`} onClick={(e) => e.stopPropagation()}>{String(value).split('@')[0]}<wbr />{String(value).includes('@') ? `@${String(value).split('@').slice(1).join('@')}` : ''}</a>;
    case 'phone': {
      if (/fax/.test(field.key)) return <span className="ss-keep">{formatPhone(value)}</span>;
      // A member with a safe number: the other number is read, never pressed, and the safe one is offered beside it (lib/phone-note.ts, `dialOf`).
      if (field.key === 'phone' && dialOf(record).safe) return <Dial of={record} id={record.id} />;
      if (field.key === 'phone_alt' && dialOf(record).safe) return <span className="ss-keep">{formatPhone(value)}</span>;
      // A record page asks how the call went as soon as its own number is dialed (ActivityTimeline).
      const link = <a href={`tel:${String(value)}`} data-dial={record.id} onClick={(e) => e.stopPropagation()}>{formatPhone(value)}</a>;
      const notes = phoneNotes(record, field.key);
      return notes.length ? <span>{link} <span className="ss-phone-note">{notes.join(', ')}</span></span> : link;
    }
    case 'url': return <a href={String(value)} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()}>{String(value).replace(/^https?:\/\//, '')}</a>;
    case 'richtext':
      if (field.custom) return compact ? <Typography.Text ellipsis className="ss-cell-text">{plainOf(String(value))}</Typography.Text> : <Suspense fallback={<div className="ss-longtext">{plainOf(String(value))}</div>}><RichText html={String(value)} /></Suspense>;
      return compact ? <Typography.Text ellipsis className="ss-cell-text">{String(value)}</Typography.Text> : <div className="ss-longtext">{String(value)}</div>;
    case 'textarea':
      if (field.display === 'address' && compact) return <Typography.Text ellipsis className="ss-cell-text">{String(value).replace(/\n/g, ', ')}</Typography.Text>;
      return compact ? <Typography.Text ellipsis className="ss-cell-text">{String(value)}</Typography.Text> : <div className="ss-longtext">{String(value)}</div>;
    case 'json':
      if (field.listOf) return <ListNames listOf={field.listOf} value={value} />;
      // Files or items kept with a name are read as names.
      if (Array.isArray(value) && value.length > 0 && value.every((x) => typeof (x as { name?: unknown } | null)?.name === 'string')) return <>{(value as Array<{ name: string }>).map((x) => x.name).join(', ')}</>;
      return <Structure value={value} compact={compact} />;
    default:
      // A value the software set from a code (for example the author's role) is shown as words.
      if (field.format === 'cin' && cinNote(value)) return <span>{String(value)} <span className="ss-field-note">{cinNote(value)}</span></span>;
      if (record?._labels?.[field.key]) return <>{record._labels[field.key]}</>;
      if (field.readOnly && typeof value === 'string' && /^[a-z]+(_[a-z]+)*$/.test(value)) return <>{value[0]!.toUpperCase() + value.slice(1).replace(/_/g, ' ')}</>;
      // Directions end with the time of a dose: they take a second line and are never cut.
      return compact && field.key !== 'directions' ? <Typography.Text ellipsis className="ss-cell-text">{String(value)}</Typography.Text> : <>{field.key === 'directions' ? timesWhole(value) : String(value)}</>;
  }
}
