import { Stopped } from './Stopped';
import { dialOf } from '../lib/phone-note';
import { useMarkInError } from './EnteredInError';
import { AfterOutage } from './AfterOutage';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Modal, Skeleton, Tabs } from 'antd';
import { Meet } from '../modules/crm/Meet';
import { AppliedSetup } from './AppliedSetup';
import { DataTable } from './DataTable';
import { Fragment, useState, type ReactNode, useEffect } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { setPageTitle } from '../lib/title';
import { api, ApiError, isMissing } from '../lib/api';
import { formatDate, formatDateTime, nearDays, zoned } from '../lib/format';
import { useEvent } from '../modules/calendar/api';
import { Face } from '../ui/Face';
import { useSize } from '../ui/size';
import { SYSTEM_FIELDS, useMeta } from '../lib/meta';
import { usePreference } from '../lib/preference';
import { belongsTo } from '../lib/belongs';
import { sortOf } from '../lib/trail';
import { useSeen } from '../lib/recent';
import { useDeleteRecord, useRecord, useRecords } from '../lib/records';
import { restore, useUndo } from '../lib/undo';
import type { FieldDef, FilterSet, ObjectDef, RecordRow } from '../lib/types';
import { Icon } from '../ui/Icon';
import { Columns, Count, Facts, Head, MoreActions, Nothing, Page, Panel, Side } from '../ui/Page';
import { extrasFor, layoutFor, relatedScopeFor, tabAsked, useRelatedNarrowed, useTabsLeftOut, type RecordHead } from '../modules/registry';
import { ChartPaper } from '../modules/clinical/ChartPaper';
import { useSendForReview } from './SendForReview';
import { useSensitiveTags } from './SensitiveTags';
import { ActivityTimeline } from './ActivityTimeline';
import { useWholeTabs } from '../ui/whole-tabs';
import { ChangeOwner } from './ChangeOwner';
import { Changes, type HistoryEntry } from './Changes';
import { FieldValue, recordPath } from './FieldValue';
import { RecordFiles } from '../modules/documents/files/RecordFiles';
import { ObjectListPage } from './ObjectListPage';
import { StagePath } from './StagePath';
import { isFilled, RecordDetails, Stamps } from './RecordDetails';
import { RecordForm } from './RecordForm';
import { OrRestricted } from '../modules/security/RestrictedRecords';
import { TabParts } from './TabParts';
import { placeAsked, Places, type Place } from './Places';
import { memberAddress } from '../lib/member-places';


export const listPath = (def: ObjectDef) => def.route ?? `/o/${def.key}`;

/** Every recorded change to one record: who, when, which field, from what to what. For screens with their own layout. */
export function RecordHistory({ object, id }: { object: string; id: string }) {
  const { meta } = useMeta();
  const def = meta?.objects.find((o) => o.key === object);
  return def ? <><HistoryTab def={def} id={id} /><AppliedSetup object={object} id={id} /></> : null;
}

const ACTION: Record<string, string> = { create: 'Created', update: 'Changed', delete: 'Deleted', restore: 'Restored', activity: 'Activity added', export: 'Exported', sign: 'Signed', submit: 'Submitted' };
/** Content that only the record's own screen shows. */
const OWN_SCREEN: Record<string, { to: (id: string) => string; label: string }> = { form_response: { to: (id) => `/forms/responses/${id}`, label: 'Open the form' } };
function HistoryTab({ def, id }: { def: ObjectDef; id: string }) {
  const { data, isLoading, refetch } = useQuery({ queryKey: ['history', def.key, id], queryFn: () => api<{ entries: HistoryEntry[] }>(`/api/o/${def.key}/${id}/history`) }); const own = OWN_SCREEN[def.key];
  if (isLoading) return <Skeleton active />;
  if (!data) return <Nothing title="The history could not load" action={<Button onClick={() => void refetch()}>Try again</Button>} />;
  if (!data.entries.length) return <Nothing title="No changes yet" />;
  return (
    <DataTable<HistoryEntry> className="ss-history" opens={null} size="small" rowKey="id" dataSource={data.entries} pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }}
      columns={[
        { title: 'Date and user', key: 'at', render: (_, e) => <span className="hs-when"><span className="ss-keep">{formatDateTime(e.at)}</span><small>{e.user_name ?? 'System'}</small></span> },
        { title: 'Change', key: 'change', className: 'ls-keep', render: (_, e) => <>{(e.summary || !e.lines.length || e.action !== 'update') && <span>{e.summary ?? ACTION[e.action] ?? 'Changed'}</span>}{e.lines.length > 0 && <Changes lines={e.lines} link={own && <Link to={own.to(id)}>{own.label}</Link>} />}{e.reason && <div className="ss-quiet">Reason: {e.reason}</div>}</> },
      ]} />
  );
}

export interface RecordPageExtras { tabs?: Array<{ key: string; label: ReactNode; children: ReactNode; ownWork?: boolean }>; actions?: ReactNode; banner?: ReactNode; head?: RecordHead; side?: ReactNode }

export function RecordPage(props: { object?: string; extras?: (record: RecordRow, def: ObjectDef) => RecordPageExtras }) {
  const params = useParams(); const [asked] = useSearchParams();
  // The general address of a record that has a page of its own leads there, also from a notice or an old bookmark. Its audit trail and files open in a panel on that page; ?record=1 keeps the general page for old links.
  const plain = Boolean(params.object && params.id) && !['record', 'edit', 'tab', 'field'].some((k) => asked.has(k));
  if (plain && !recordPath(params.object!, params.id!).startsWith('/o/')) return <Navigate to={recordPath(params.object!, params.id!)} replace />;
  // A staff member's page is addressed by their account.
  if (plain && params.object === 'staff_profile') return <StaffPageOf id={params.id!}><RecordPageInner {...props} /></StaffPageOf>;
  // A case opens on its member, on the Case tab: one page for the person. Its own record (all fields, workflow, program) opens from there (?record=1).
  if (plain && params.object === 'episode') return <MemberCaseOf id={params.id!}><RecordPageInner {...props} /></MemberCaseOf>;
  // An appointment has one screen: its panel in the calendar, on its day.
  if (plain && params.object === 'calendar_event') return <AppointmentOf id={params.id!}><RecordPageInner {...props} /></AppointmentOf>;
  // A conversation has one screen: the Inbox, where its messages are.
  if (plain && params.object === 'conversation') return <ConversationOf id={params.id!}><RecordPageInner {...props} /></ConversationOf>;
  // A task has one screen: its panel in Tasks (Asana's single task pane), not a record page.
  if ((props.object ?? params.object) === 'task' && params.id) return <Navigate to={`/tasks?task=${params.id}`} replace />;
  // Incoming referrals open on the referral page (research CM-S04).
  if ((props.object ?? params.object) === 'county_authorization' && params.id) return <Navigate to={`/county-referrals/${params.id}`} replace />;
  if ((props.object ?? params.object) === 'referral' && params.id) return <Navigate to={`/referrals/${params.id}`} replace />;
  if ((props.object ?? params.object) === 'referral_out' && params.id) return <Navigate to={`/referrals-out/${params.id}`} replace />;
  if ((props.object ?? params.object) === 'resource' && params.id) return <Navigate to={`/directory/${params.id}`} replace />;
  if ((props.object ?? params.object) === 'resource_share' && params.id) return <Navigate to={`/directory/shared/${params.id}`} replace />;
  // A document opens in the Documents workspace, on its details.
  if ((props.object ?? params.object) === 'document' && params.id) return <Navigate to={`/documents?view=all&doc=${params.id}`} replace />;
  // An appointment opens on its visit page.
  // A plan form opens on the form itself.
  if ((props.object ?? params.object) === 'plan_form' && params.id) return <Navigate to={`/plan-forms/${params.id}`} replace />;
  const own = CASE_PAGES[(props.object ?? params.object) ?? ''];
  if (own && params.id) return <Navigate to={`${own}/${params.id}`} replace />;
  return <RecordPageInner {...props} />;
}
/** Reads which account a staff profile is for and goes to that person's page. A profile without one stays on the general page. */
function StaffPageOf({ id, children }: { id: string; children: ReactNode }) {
  const record = useRecord('staff_profile', id);
  if (!record.isFetched) return null;
  const user = record.data?.user_id;
  return user ? <Navigate to={`/workforce/staff/${String(user)}`} replace /> : <>{children}</>;
}
/** Goes to the calendar with the appointment open. What cannot be loaded stays here and says why. */
function AppointmentOf({ id, children }: { id: string; children: ReactNode }) {
  // The calendar's own question: it knows one date of a repeating appointment, and it answers only what its panel can show.
  const asked = useEvent(id);
  if (!asked.isFetched) return <Page><Skeleton active /></Page>;
  const event = asked.data?.event;
  return event ? <Navigate to={`/calendar?date=${zoned(event.start_at).format('YYYY-MM-DD')}&event=${encodeURIComponent(id)}`} replace /> : <>{children}</>;
}
/** Goes to the conversation in the Inbox. Who has no Inbox, or may not open it, stays on the record's own page. */
function ConversationOf({ id, children }: { id: string; children: ReactNode }) {
  const { can } = useMeta(); const inbox = can('conversation.view') && can('module.messaging'); const asked = useRecord('conversation', inbox ? id : undefined);
  if (inbox && !asked.isFetched) return <Page><Skeleton active /></Page>;
  return inbox && asked.data ? <Navigate to={`/inbox?c=${id}`} replace /> : <>{children}</>;
}
/** Goes to the member of a case. Who may not open the member, or a case without one, stays on the case's own page. */
function MemberCaseOf({ id, children }: { id: string; children: ReactNode }) {
  const { can } = useMeta(); const record = useRecord('episode', id); const memberId = record.data?.member_id ? String(record.data.member_id) : undefined; const member = useRecord('member', can('member.view') ? memberId : undefined);
  // Asked once: a refused question is asked again by the page below, which must not take that page away again.
  if (!record.isFetched || (memberId && can('member.view') && !member.isFetched)) return <Page><Skeleton active /></Page>;
  return member.data ? <Navigate to={`/o/member/${memberId}?tab=case&case=${id}`} replace /> : <>{children}</>;
}
/** Compliance and foster care items open on their case page. */
const CASE_PAGES: Record<string, string> = { corrective_plan: '/compliance/plans', chart_audit: '/compliance/audits', transition_event: '/clinical/hospital-follow-ups', pregnancy: '/clinical/pregnancies', coverage_change: '/eligibility/changes', grievance: '/compliance/grievances', incident_report: '/compliance/incidents', privacy_incident: '/compliance/privacy', records_request: '/compliance/records', legal_hold: '/compliance/holds', retention_rule: '/compliance/retention', med_order: '/medications/orders', med_supply: '/medications/stored', clinical_order: '/orders', foster_home: '/foster-care/homes', foster_request: '/foster-care/requests', foster_placement: '/foster-care/placements', foster_statement: '/foster-care/statements' };

function RecordPageInner({ object: objectProp, extras }: { object?: string; extras?: (record: RecordRow, def: ObjectDef) => RecordPageExtras }) {
  const params = useParams();
  const object = objectProp ?? params.object!;
  const id = params.id!;
  const [searchParams, setSearchParams] = useSearchParams();
  // Without a tab in the address a record opens on its first tab, where the next step stands. Only coming back to the same record opens the tab used last.
  // An old name of a tab, or a place inside one (workflow steps: …#authorization), opens the tab that holds it now.
  const [kept, keep] = usePreference<string>(`tab:${object}`); const named = tabAsked(object, searchParams.get('tab'), useLocation().hash, searchParams.get('group')); const placedLayout = Boolean(layoutFor(object)?.some((g) => g.icon)); /* A record with places opens on its first one, also when it is opened again: the way up from a place leads there. */ const [lastId, lastTab, lastSub] = named || placedLayout ? [] : (kept ?? '').split('|'); const same = lastId === id;
  const tabKey = named ?? ((same && lastTab) || null); const sub = tabAsked(object, searchParams.get('sub'), '', null) ?? ((same && lastSub) || null);
  const { object: getObject, can } = useMeta();
  const navigate = useNavigate();
  const { message, modal } = App.useApp(); const undo = useUndo();
  const def = getObject(object);
  const { data: record, isLoading, error, refetch } = useRecord(object, id); useSeen(object, record?.id);
  const sendFor = useSendForReview(object, record?.id); const sensitive = useSensitiveTags(object, record ? { id, memberId: record.member_id, tags: record.sensitive_tags } : null, !def?.addOnly);
  const remove = useDeleteRecord(object);
  const goBack = useNavigate(); const inError = useMarkInError(object, id, () => goBack(def ? listPath(def) : '/'));
  // ?edit=1 opens the form straight away (workflow steps link here to record what the step needs).
  // The address decides: a link to ?edit=1 opens the form even when the page is already showing, and closing or saving
  // takes edit=1 out of the address, so a reload does not open it again.
  const editOpen = searchParams.get('edit') === '1';
  const setEditOpen = (open: boolean) => { const next = new URLSearchParams(searchParams); if (open) next.set('edit', '1'); else { next.delete('edit'); next.delete('field'); } setSearchParams(next, { replace: true }); };
  const [cloneOpen, setCloneOpen] = useState(false); const [correcting, setCorrecting] = useState(false); const [chartPaper, setChartPaper] = useState(false); const [ownerOpen, setOwnerOpen] = useState(false); const [info, setInfo] = useState(false);
  // Who may not change a record asks the care manager of its member to (the task form, filled in).
  const aboutId = object === 'member' ? id : typeof record?.member_id === 'string' ? record.member_id : undefined;
  const about = useRecord('member', aboutId && object !== 'member' && can('member.view') ? aboutId : undefined).data;
  const leftOut = useTabsLeftOut(object, record); const narrowedNow = useRelatedNarrowed(object, id);
  const phone = useSize() === 'phone';
  const main = useMainContact(def, id);
  const counts = useQuery({ queryKey: ['related-counts', object, id], queryFn: () => api<{ counts: Record<string, number> }>(`/api/o/${object}/${id}/related-counts`), enabled: Boolean(def?.related?.length) && Boolean(record) });

  const kind = def?.label; const number = record?.number ? String(record.number) : '';
  useEffect(() => { if (kind) { setPageTitle([kind, number].filter(Boolean).join(' ')); sortOf(`/o/${object}/${id}`, kind); } }, [kind, number, object, id]);

  if (!def) return <Stopped kind="missing" />;
  if (isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 10 }} /></div>;
  if (error || !record) {
    const status = error instanceof ApiError ? error.status : 500;
    return (
      <OrRestricted object={object} id={id} status={error}><Stopped
        error={error} title={status === 403 ? `You do not have access to this ${def.label.toLowerCase()}` : isMissing(error) ? `${def.label} not found` : undefined}
        onRetry={() => void refetch()} to={{ path: listPath(def), label: def.plural }}
      /></OrRestricted>
    );
  }

  const canEdit = can(`${object}.edit`) && !def.addOnly;
  const manager = (object === 'member' ? record : about)?.care_manager_id as string | undefined; const mayAsk = !canEdit && !def.addOnly && Boolean(aboutId) && can('task.create') && can('task.view');
  const wrong = def.fields.find((f) => f.key === searchParams.get('field'))?.label;
  const canDelete = can(`${object}.delete`) && !def.addOnly && !def.neverDeleted;
  const parts = [...extrasFor(object).map((fn) => fn(record, def, can)), ...(extras ? [extras(record, def)] : [])];
  const extra: RecordPageExtras = {
    actions: parts.some((p) => p.actions) ? parts.map((p, i) => <Fragment key={i}>{p.actions}</Fragment>) : undefined,
    banner: parts.some((p) => p.banner) ? parts.map((p, i) => <Fragment key={i}>{p.banner}</Fragment>) : undefined,
    side: parts.some((p) => p.side) ? parts.map((p, i) => <Fragment key={i}>{p.side}</Fragment>) : undefined,
    tabs: parts.flatMap((p) => p.tabs ?? []),
    head: parts.find((p) => p.head)?.head,
  };
  const own = extra.head;
  const highlightFields = def.listColumns.map((k) => def.fields.find((f) => f.key === k) ?? SYSTEM_FIELDS[k]).filter((f): f is FieldDef => Boolean(f) && f!.key !== def.nameField && !(def.nameTemplate ?? '').includes(`{${f!.key}}`) && f!.key !== def.stageField && !(own && ['date_of_birth', 'status', ...(own.shown ?? [])].includes(f!.key)) && isFilled(record, f!)).slice(0, 5);
  const cloneDefaults = Object.fromEntries(def.fields.filter((f) => !f.readOnly && !f.unique && f.type !== 'autonumber' && !record._masked?.includes(f.key)).map((f) => [f.key, record[f.key]]).filter(([, v]) => v !== null && v !== undefined));

  // A record known only by its number is headed by the member it is about; the program and the number stand under the name.
  const labels = record._labels as Record<string, string | null> | undefined; const person = object !== 'member' && number && record._name === number ? labels?.member_id : null;
  const layout = layoutFor(object); const leads = Boolean(layout?.some((g) => g.lead));
  // A general record (Folk on desktop, Attio on a phone): its facts in a narrow column that stays, the work around it in the wide part. A page that leads its own first tab (a member) keeps its own order.
  const placed = placedLayout; const whole = !leads && !placed;
  const typeField = whole ? def.fields.find((f) => f.key === 'type' && f.type === 'picklist' && isFilled(record, f)) : undefined; const statusField = whole ? def.fields.find((f) => f.key === 'status' && f.type === 'picklist' && f.key !== def.stageField && isFilled(record, f)) : undefined;
  const inHead = [def.nameField, ...(own ? own.shown ?? [] : [typeField?.key, statusField?.key])].filter((k): k is string => Boolean(k));
  const detailsOpen = layout ? [tabKey, sub].includes('details') || (!sub && layout.find((g) => g.key === (tabKey ?? layout[0]?.key))?.tabs[0] === 'details') : !tabKey || tabKey === 'details';
  const confirmDelete = () => modal.confirm({
    title: `Delete ${String(record._name || `this ${def.label.toLowerCase()}`)}?`, content: `The ${def.label.toLowerCase()} leaves every list. You can undo this for ten minutes; after that an administrator can restore it.`, okText: 'Delete',
    onOk: async () => {
      try { await remove.mutateAsync(id); undo(`${def.label} deleted`, () => restore(object, id), 'Restored'); navigate(listPath(def)); }
      catch (e) { message.error(e instanceof Error ? e.message : 'Could not delete.'); }
    },
  });

  const memberId = object === 'member' ? id : typeof record.member_id === 'string' ? record.member_id : null;
  const memberLabel = object === 'member' ? String(record._name ?? '') : String((record._labels as Record<string, string | null> | undefined)?.member_id ?? '');
  const inherited = (other: { fields: Array<{ key: string }> }): Record<string, string> => (memberId && other.fields.some((f) => f.key === 'member_id') ? { member_id: memberId } : {});
  const inheritedLabels = (other: { fields: Array<{ key: string }> }): Record<string, string> => (memberId && other.fields.some((f) => f.key === 'member_id') ? { member_id: memberLabel } : {});
  const Scope = relatedScopeFor(object);
  const relatedTabs = (def.related ?? []).filter((rel) => can(`${rel.object}.view`) && getObject(rel.object)).map((rel) => {
    const other = getObject(rel.object)!;
    const count = narrowedNow && other.fields.some((f) => f.key === 'episode_id') ? undefined : counts.data?.counts[`${rel.object}.${rel.field}`];
    const list = (more?: { within: FilterSet[]; defaults: Record<string, unknown> }) => <ObjectListPage key={JSON.stringify(more?.within ?? [])} object={rel.object} embedded noCreate={STARTED_IN_HEAD[object]?.includes(rel.object)} called={rel.object === 'calendar_event' && rel.label === 'Meetings' ? { items: 'meetings', add: 'Schedule meeting' } : undefined} meetings={rel.label === 'Meetings'} fixedFilters={[{ field: rel.field, op: 'eq', value: id }]} fixedWithin={more?.within} defaults={{ [rel.field]: id, ...inherited(other), ...more?.defaults }} defaultLabels={{ [rel.field]: String(record._name ?? ''), ...inheritedLabels(other) }} />;
    return {
      key: `rel-${rel.object}-${rel.field}`,
      label: <span>{rel.label ?? other.plural}{count ? <Count n={count} /> : null}</span>,
      // A record made from here also gets this record's member (for example a form started from an episode), so nobody re-picks them.
      // Documents get the file browser (upload, preview, versions), scoped to this record.
      children: rel.object === 'document'
        ? <RecordFiles object={object} id={id} label={String(record._name ?? def.label)} />
        : Scope ? <Scope recordId={id} other={other}>{(more) => list(more)}</Scope> : list(),
    };
  });

  // Any record about a person, a partner or money can hold files, the way Salesforce records have Files.
  const filesTab = can('document.view') && ['care', 'crm', 'billing', 'clinical'].includes(def.group ?? '') && !['document', 'member'].includes(object) && !(def.related ?? []).some((rel) => rel.object === 'document') && !def.hidden && !def.addOnly;

  // On a tab with work of its own, nobody comes to edit the record: Edit stands in the menu there.
  const toMenu = Boolean(extra.tabs?.find((t) => t.key === tabKey)?.ownWork);
  const setTab = (tab: string | null, sub: string | null) => { keep(`${id}|${tab ?? ''}|${sub ?? ''}`); const next = new URLSearchParams(searchParams); if (!tab || tab === 'details') next.delete('tab'); else next.set('tab', tab); if (sub) next.set('sub', sub); else next.delete('sub'); setSearchParams(next, { replace: true }); };
  const tabKeys = [...(extra.tabs ?? []), ...relatedTabs].map((t) => t.key).filter((k) => !layout || layout.some((g) => g.tabs.includes(k)));
  // A record with nothing around it (a service code) is its facts, in a width a person reads.
  const bare = whole && !relatedTabs.length && !extra.tabs?.length;
  // On a phone the tabs stand right under the name (Attio): what is late or next leads, the facts follow it, then the lists and what happened.
  const facts = <RecordDetails key={id} def={def} record={record} said={inHead} canEdit={canEdit} onOwner={() => setOwnerOpen(true)} beside />;
  const items: TabItem[] = [
    whole
      ? { key: 'details', label: 'Overview', children: <><ActivityTimeline object={object} id={id} canAdd={false} only="planned" />{phone && <>{facts}{own?.facts}{extra.side}</>}<Around def={def} id={id} of={String(record._name ?? '')} counts={counts.data?.counts} tabs={tabKeys} onTab={(key) => setTab(key, null)} /><ActivityTimeline object={object} id={id} canAdd={canEdit} frame="panel" only="past" /></> }
      : { key: 'details', label: 'Details', children: <RecordDetails key={id} def={def} record={record} said={own?.filledOnly ? own.shown : undefined} canEdit={canEdit} onOwner={() => setOwnerOpen(true)} /> },
    ...(extra.tabs ?? []).filter((t) => !leftOut.includes(String(t.key))),
    ...relatedTabs.filter((t) => !leftOut.includes(t.key)),
    ...(filesTab ? [{ key: 'files', label: 'Files', children: <RecordFiles object={object} id={id} label={String(record._name ?? def.label)} /> }] : []),
    { key: 'history', label: 'History', children: <RecordHistory object={def.key} id={id} /> },
  ];
  if (placed) items.push({ key: 'activity', label: 'Activity and comments', children: <ActivityTimeline object={object} id={id} canAdd={canEdit} frame="panel" /> });
  // A tab of the page's own that lists a kind of record carries its count, like the general ones.
  items.forEach((item, at) => { const kind = Object.keys(OWN_TAB).find((k) => OWN_TAB[k] === item.key); const rel = kind ? def.related?.find((r) => r.object === kind) : undefined; const n = rel ? counts.data?.counts[`${rel.object}.${rel.field}`] : 0; if (n) items[at] = { ...item, label: <span>{item.label}<Count n={n} /></span> }; });
  // Under the name: the ways to reach this person or place that work for it, never a dead one.
  const filled = (type: string) => def.fields.find((f) => f.type === type && !/fax/.test(f.key) && typeof record[f.key] === 'string' && record[f.key] && !record._masked?.includes(f.key));
  // A record about a member is not somebody to reach: the face and the ways to call belong to the member, who is named under the title.
  const reachable = !def.fields.some((f) => f.key === 'member_id') && def.fields.some((f) => f.type === 'phone' || f.type === 'email');
  const whose = object !== 'member' && !person && aboutId && labels?.member_id ? <span><Link to={`/o/member/${aboutId}`}>{labels.member_id}</Link></span> : null; const callField = filled('phone'); const mailField = filled('email');
  // A message begins with a person: on an organization it goes to its main contact, and without one there is no button.
  const isPerson = def.fields.some((f) => f.key === 'last_name');
  const talk = items.some((i) => i.key === 'messages') && isPerson ? () => setTab('messages', null) : !isPerson && main && can('conversation.view') ? () => navigate(`/o/contact/${main.id}?tab=messages`) : null;
  // Somebody who asked not to be contacted keeps the buttons in sight, blocked, with the reason.
  const asked = record.do_not_contact === true ? 'Asked not to be contacted' : null;
  const noMail = asked ?? (record.email_opt_out === true ? 'Asked not to be emailed' : null); const noVoicemail = !asked && record.ok_voicemail === false && Boolean(callField);
  // A person or place without a phone number or an email says so here, with the way to add it: nobody looks for it among the empty fields.
  const firstOf = (type: string) => def.fields.find((f) => f.type === type && !/fax/.test(f.key) && !record._masked?.includes(f.key));
  const lacksField = (!callField && firstOf('phone')?.key) || (!mailField && firstOf('email')?.key) || null;
  const lacks = !whole || !reachable ? null : !callField && firstOf('phone') && !mailField && firstOf('email') ? 'No phone or email' : !callField && firstOf('phone') ? 'No phone' : !mailField && firstOf('email') ? 'No email' : null;
  const reach = whole && (callField || mailField || talk || lacks || MEETS.includes(object)) ? (
    <span className="rc-reach">
      {callField && <Button shape="circle" disabled={Boolean(asked)} href={asked ? undefined : `tel:${String(dialOf(record).safe ? dialOf(record).dial : record[callField.key]).replace(/[^\d+]/g, '')}`} icon={<Icon name="phone" />} aria-label={asked ? `Call: ${asked}` : dialOf(record).safe ? 'Call the safe number' : 'Call'} title={asked ?? (dialOf(record).safe ? 'Call the safe number' : 'Call')} />}
      {mailField && <Button shape="circle" disabled={Boolean(noMail)} href={noMail ? undefined : `mailto:${String(record[mailField.key])}`} icon={<Icon name="mail" />} aria-label={noMail ? `Email: ${noMail}` : 'Email'} title={noMail ?? 'Email'} />}
      {talk && <Button shape="circle" disabled={Boolean(asked)} onClick={talk} icon={<Icon name="chat" />} aria-label={asked ? `Message: ${asked}` : !isPerson && main ? `Message ${String(main._name ?? '')}` : 'Message'} title={asked ?? (!isPerson && main ? `Message ${String(main._name ?? '')}` : 'Message')} />}
      {MEETS.includes(object) && <Meet object={object} recordId={id} onDone={() => undefined}>{(more, pick) => (more.length > 0 ? <Button shape="round" disabled={Boolean(asked)} onClick={() => pick('meeting')} icon={<Icon name="calendar" />} aria-label={asked ? `Schedule meeting: ${asked}` : undefined} title={asked ?? undefined}>Schedule meeting</Button> : null)}</Meet>}
      {lacks && <span className="rc-lacks">{lacks}{canEdit && <> <Link to={`?edit=1&field=${lacksField}`} replace>Add</Link></>}</span>}
      {(asked || noMail || noVoicemail) && <span className="rc-asked">{asked ?? [noVoicemail && 'No voicemail', noMail].filter(Boolean).join(', ')}</span>}
    </span>
  ) : null;
  // What is looked at seldom (history, who opened the record) opens from the menu of the head and has no tab until it is open.
  const seldom = (layout ?? []).filter((g) => g.menu).flatMap((g) => g.tabs.filter((k) => items.some((i) => i.key === k)).map((k) => ({ key: `tab-${k}`, icon: <Icon name="list" />, label: g.labels?.[k] ?? items.find((i) => i.key === k)!.label, onClick: () => setTab(g.key, k) })));
  const places: Place[] = placed ? layout!.map((g) => ({ ...g, items: g.tabs.map((k) => items.find((i) => i.key === k)).filter((i): i is TabItem => Boolean(i)).map((i) => (g.labels?.[i.key] ? { ...i, label: g.labels[i.key] } : i)) })).filter((g) => g.items.length) : [];
  const stands = placed ? placeAsked(places, tabKey, sub) : null; const nameNow = own?.title || String(record._name ?? ''); const listAbove = { to: listPath(def), label: def.plural }; const home = { to: `/o/${object}/${id}`, label: nameNow };
  // Up from a part to its place, from the place to the overview, from there to the list.
  const back = !stands ? belongsTo(record, can, object) ?? listAbove : stands.alone ? { to: object === 'member' ? memberAddress(id, stands.place.key as Parameters<typeof memberAddress>[1]) : `/o/${object}/${id}?tab=${stands.place.key}`, label: stands.place.label, above: [listAbove, home] } : stands.place !== places[0] ? { ...home, above: [listAbove] } : { ...listAbove, above: [] };
  return (
    <div className={placed ? 'ss-page pg-open pg-cards rc-placed' : `ss-page ss-record pg-open${whole ? ' rc-whole' : ''}${bare ? ' is-bare' : ''}`}>
      {inError.dialog}
      <Head stay={placed}
        back={back} title={own?.title || person || record._name || 'Untitled'} photo={own?.photo ?? (whole && reachable ? <Face name={String(record._name ?? '')} size="head" /> : undefined)} status={own?.status ?? <>{statusField && !(whole && phone) && <FieldValue field={statusField} record={record} />}<AfterOutage object={object} record={record} /></>}
        about={own ? <>{own.about}{reach}</> : (person ? [labels?.program_id, `${def.label} ${number}`].filter(Boolean).join(', ') : number && !String(record._name ?? '').includes(number) ? <>{whose}<span>{`${def.label} ${number}`}</span></> : <>{whose}{whole && phone && statusField && <span><FieldValue field={statusField} record={record} /></span>}{typeField ? <span><FieldValue field={typeField} record={record} plain /></span> : <span>{def.label}</span>}{whole && <MainContact def={def} id={id} />}{reach}</>)}
        actions={(
          <>
            <MoreActions
              folded={own && <>{own.folded}{extra.actions}</>}
              items={[
                ...(mayAsk && searchParams.get('edit') !== '1' ? [{ key: 'correct', icon: <Icon name="edit" />, label: 'Ask for a correction', onClick: () => setCorrecting(true) }] : []),
                ...((own || toMenu) && canEdit ? [{ key: 'edit', icon: <Icon name="edit" />, label: 'Edit', onClick: () => setEditOpen(true) }] : []),
                ...(can(`${object}.create`) && !def?.noClone && !def.kept && !own?.without?.includes('clone') ? [{ key: 'clone', icon: <Icon name="copy" />, label: 'Clone', onClick: () => setCloneOpen(true) }] : []),
                ...(object === 'member' && can('feature.print') ? [{ key: 'face-sheet', icon: <Icon name="print" />, label: 'Face sheet', onClick: () => navigate(`/o/member/${id}/face-sheet`) }, { key: 'chart-paper', icon: <Icon name="print" />, label: 'Print chart', onClick: () => setChartPaper(true) }] : []),
                ...(canEdit ? [{ key: 'owner', icon: <Icon name="swap" />, label: 'Change owner', onClick: () => setOwnerOpen(true) }] : []),
                ...(can(`${object}.print`) ? [{ key: 'print', icon: <Icon name="print" />, label: 'Print', onClick: () => navigate(`/o/${object}/${id}/print`) }] : []),
                ...(whole ? [{ key: 'info', icon: <Icon name="list" />, label: 'Record information', onClick: () => setInfo(true) }] : []),
                ...seldom, ...sensitive.items, ...sendFor.items, ...inError.items, ...(can('feature.print') ? [{ key: 'activity', icon: <Icon name="print" />, label: 'Print activity', onClick: () => navigate(`/o/${object}/${id}/activity-print`) }] : []),
                ...(canDelete && !own?.without?.includes('delete') ? [{ type: 'divider' as const }, { key: 'delete', icon: <Icon name="trash" />, danger: true, label: 'Delete', onClick: confirmDelete }] : []),
              ]}
            >
              {!own && extra.actions}
            </MoreActions>
            {own ? own.buttons : canEdit && !toMenu && /* A tool of the record, not its step: quiet, with its sign (ui/Actions.tsx). */ <Button icon={<Icon name="edit" />} onClick={() => setEditOpen(true)}>Edit</Button>}
            {mayAsk && searchParams.get('edit') === '1' && <Button onClick={() => setCorrecting(true)}>Ask for a correction</Button>}
          </>
        )}
      />
      {extra.banner && <div className="rc-notices">{extra.banner}</div>}
      {placed ? <Places object={object} record={record} places={places} tab={tabKey} sub={sub} name={nameNow} side={<>{own?.facts}{extra.side}</>} /> :
      <Columns side={whole ? (phone ? null : <>{facts}{own?.facts}{extra.side}</>) : (
        <>
          {/* A fact stands once: the Details tab already lists these. */}
          {highlightFields.length > 0 && (Boolean(layout) || !detailsOpen) && <Side title="Key facts"><Facts items={highlightFields.map((field) => [field.label, <FieldValue key={field.key} field={field} record={record} compact />])} />{own?.facts}</Side>}
          {extra.side}
          {!leads && <ActivityTimeline object={object} id={id} canAdd={canEdit} frame="side" allTo={own?.story ? `?tab=${own.story}` : undefined} />}
        </>
      )}>
        {def.stageField && !own?.without?.includes('stages') && <StagePath def={def} record={record} canEdit={canEdit} note={own?.stageNote} />}
        <GroupedTabs record={record} object={object} tabKey={tabKey} subKey={sub} onChange={setTab} items={items} after={leads ? <ActivityTimeline object={object} id={id} canAdd={canEdit} frame="panel" /> : undefined} />
      </Columns>}
      <Modal title="Record information" open={info} onCancel={() => setInfo(false)} footer={null}><Stamps record={record} /></Modal>
      {sensitive.dialog}{sendFor.dialog}{chartPaper && <ChartPaper memberId={record.id} onClose={() => setChartPaper(false)} />}<ChangeOwner def={def} record={record} open={ownerOpen} onClose={() => setOwnerOpen(false)} />
      <RecordForm object={object} open={editOpen && canEdit} focus={searchParams.get('field')} record={record} onClose={() => setEditOpen(false)} />
      {mayAsk && <RecordForm object="task" open={correcting} title="Ask for a correction" focus="subject" onClose={() => setCorrecting(false)}
        defaults={{ member_id: aboutId, assignee_id: manager, subject: wrong ? `Correct the ${wrong.toLowerCase()} on the ${def.label.toLowerCase()} record: ` : `Correct the ${def.label.toLowerCase()} record: ` }} onSaved={() => setCorrecting(false)} />}
      <RecordForm object={object} open={cloneOpen} defaults={cloneDefaults} defaultLabels={record._labels} title={`Clone ${def.label.toLowerCase()}`} onClose={() => setCloneOpen(false)} onSaved={(saved) => navigate(`/o/${object}/${saved.id}`)} />
    </div>
  );
}

/** Lists on a record whose records are started with the button in the record's head, the one way to do it (a member's outreach attempt is Log contact). */
const STARTED_IN_HEAD: Record<string, string[]> = { member: ['outreach_attempt'] };

type TabItem = { key: string; label: ReactNode; children: ReactNode };

/** The parts of one tab, under each other: each a panel with its name, the first one open, the others one press away (Salesforce's related lists; a second row of tabs hid
 *  where one was and made a phone scroll sideways twice). A link that names a part (?sub=) opens that one. */
function Parts({ items, at, onChange, closed }: { items: TabItem[]; at: string | null; onChange: (key: string | null) => void; closed?: boolean }) {
  const [open, setOpen] = useState<string[]>(at ? [at] : closed ? [] : [items[0]!.key]);
  useEffect(() => { if (at) setOpen((was) => (was.includes(at) ? was : [...was, at])); }, [at]);
  return (
    <div className="rc-parts">
      {items.map((i) => {
        const on = open.includes(i.key);
        return (
          <section key={i.key} id={`part-${i.key}`} className={`pg-panel rc-part${on ? ' is-open' : ''}`}>
            <h2><button type="button" aria-expanded={on} onClick={() => { setOpen(on ? open.filter((k) => k !== i.key) : [...open, i.key]); if (!on) onChange(i.key === items[0]!.key ? null : i.key); }}><span>{i.label}</span><Icon name={on ? 'up' : 'down'} size={12} /></button></h2>
            {on && <div className="pg-panel-body">{i.children}</div>}
          </section>
        );
      })}
    </div>
  );
}
const pane = (children: ReactNode) => <div className="pg-panel rc-pane"><div className="pg-panel-body">{children}</div></div>;

/** One row of tabs. A record type with a layout has a few groups; a group with several parts shows them under each other (Parts). Old links that name a single part (?tab=chart-notes) open the group that holds it. */
/** What stands around a record, as short lists with their counts: the newest three of each kind, and the way to all of them. A kind with nothing takes no room. */
function Around({ def, id, of, counts, tabs, onTab }: { def: ObjectDef; id: string; of: string; counts?: Record<string, number>; tabs: string[]; onTab: (key: string) => void }) {
  const { can, object: getObject } = useMeta(); const [adding, setAdding] = useState<{ object: string; field: string } | null>(null);
  const first = ['contact', 'referral_out', 'referral', 'partner_agreement'];
  const n = (rel: { object: string; field: string }) => counts?.[`${rel.object}.${rel.field}`] ?? 0;
  // People and what was sent there are named also while there are none, for whoever may add one: an empty page then says what to do next.
  const offered = (rel: { object: string }) => first.indexOf(rel.object) > -1 && first.indexOf(rel.object) < 2 && can(`${rel.object}.create`);
  const add = (rel: { object: string; field: string }) => (can(`${rel.object}.create`) ? <Button size="small" onClick={() => setAdding(rel)}>Add {getObject(rel.object)!.label.toLowerCase().split(' ').pop()}</Button> : undefined);
  const kinds = [...(def.related ?? [])].sort((a, b) => (first.indexOf(a.object) + 1 || 9) - (first.indexOf(b.object) + 1 || 9)).filter((rel) => rel.object !== 'document' && rel.object !== 'task' && rel.object !== 'calendar_event' && can(`${rel.object}.view`) && getObject(rel.object) && (n(rel) > 0 || (counts && offered(rel))));
  if (!kinds.length) return null;
  return (
    <div className="rc-around">
      {kinds.map((rel) => { const other = getObject(rel.object)!; const title = rel.label ?? other.plural; const key = [`rel-${rel.object}-${rel.field}`, OWN_TAB[rel.object] ?? ''].find((k) => tabs.includes(k));
        return n(rel) > 0
          ? <AroundList key={`${rel.object}.${rel.field}`} rel={rel} id={id} of={of} n={n(rel)} add={add(rel)} onAll={key ? () => onTab(key) : undefined} />
          : <Panel key={`${rel.object}.${rel.field}`} title={title} extra={add(rel)}><p className="rc-none">No {title.toLowerCase()} yet</p></Panel>; })}
      {adding && <RecordForm object={adding.object} open defaults={{ [adding.field]: id }} defaultLabels={{ [adding.field]: of }} onClose={() => setAdding(null)} />}
    </div>
  );
}
/** The page's own tab that lists a kind of record, where it has one. */
const OWN_TAB: Record<string, string> = { contact: 'people', referral_out: 'referrals', partner_agreement: 'agreements' };
const SHORT = 3;
/** Record types from which a meeting is scheduled: the round button beside Call and Email, and a line under Log activity. */
const MEETS = ['lead', 'contact', 'organization', 'opportunity'];
function AroundList({ rel, id, of, n, onAll, add }: { add?: ReactNode; rel: { object: string; field: string; label?: string }; id: string; /** The name of the record itself, which a line does not repeat. */ of: string; n: number; onAll?: () => void }) {
  const { object: getObject } = useMeta(); const other = getObject(rel.object)!;
  const { data } = useRecords(rel.object, { filters: [{ field: rel.field, op: 'eq', value: id }], pageSize: SHORT });
  const rows = data?.records ?? []; const tells = (r: RecordRow, f: FieldDef) => isFilled(r, f) && String(r[f.key]) !== of;
  // The facts beside the name stand in the same places in every line: the first columns of its list that say something here.
  const facts = other.listColumns.map((k) => other.fields.find((f) => f.key === k)).filter((f): f is FieldDef => Boolean(f) && f!.key !== other.nameField && f!.key !== rel.field && f!.type !== 'user' && !['first_name', 'last_name', 'number'].includes(f!.key) && !(other.nameTemplate ?? '').includes(`{${f!.key}}`)).filter((f) => rows.filter((r) => tells(r, f)).length * 2 > rows.length).slice(0, 3);
  return (
    <Panel title={rel.label ?? other.plural} count={n} extra={<>{onAll && n > SHORT ? <Button type="link" onClick={onAll}>All {n}</Button> : null}{add}</>}>
      <ul className={`rc-short is-${facts.length + 1}${facts.some((f) => f.type === 'email') ? ' has-long' : ''}`}>{rows.map((r) => (
        <li key={r.id}><Link to={`/o/${rel.object}/${r.id}`}>{String(r._name ?? other.label).replace(/^[A-Z]{1,5}-\d+:? (?=\S)/, '').split(of).join('').trim() || other.label}</Link>{facts.map((f) => <span key={f.key}>{tells(r, f) ? f.type === 'date' ? nearDays(formatDate(String(r[f.key]))) : <FieldValue field={f} record={r} compact /> : null}</span>)}</li>
      ))}</ul>
    </Panel>
  );
}
/** Who to ask for there: the contact marked as the main one, or the only one. */
function useMainContact(def: ObjectDef | undefined, id: string) {
  const { can } = useMeta(); const rel = (def?.related ?? []).find((r) => r.object === 'contact'); const may = Boolean(rel) && can('contact.view');
  const { data } = useRecords(may ? 'contact' : '__none__', { filters: [{ field: rel?.field ?? 'id', op: 'eq', value: id }], pageSize: SHORT });
  const rows = may ? data?.records ?? [] : []; const main = rows.find((r) => r.is_primary === true) ?? (rows.length === 1 && data?.total === 1 ? rows[0] : undefined);
  return main;
}
function MainContact({ def, id }: { def: ObjectDef; id: string }) {
  const main = useMainContact(def, id);
  if (!main) return null;
  return <span><Link to={`/o/contact/${main.id}`}>{String(main._name ?? '')}</Link>{typeof main.job_title === 'string' && main.job_title ? `, ${main.job_title}` : ''}</span>;
}
function GroupedTabs({ record, object, tabKey, subKey, onChange, items, after }: { record: RecordRow; object: string; tabKey: string | null; subKey: string | null; onChange: (tab: string | null, sub: string | null) => void; items: TabItem[]; /** What happened, under a page that leads its tab: there it is part of the story, not a column beside it. */ after?: ReactNode }) {
  const groups = layoutFor(object); useWholeTabs('.rc-tabs');
  if (!groups) return <Tabs className="rc-tabs" activeKey={items.some((i) => i.key === tabKey) ? tabKey! : 'details'} onChange={(key) => onChange(key, null)} items={items.map((i) => ({ ...i, children: pane(i.children) }))} destroyOnHidden />;
  const byKey = new Map(items.map((i) => [i.key, i]));
  const all = groups.map((g) => ({ ...g, items: g.tabs.map((k) => byKey.get(k)).filter((i): i is TabItem => Boolean(i)).map((i) => (g.labels?.[i.key] ? { ...i, label: g.labels[i.key] } : i)) })).filter((g) => g.items.length);
  const holding = (key: string | null) => all.find((g) => g.key === key) ?? all.find((g) => g.items.some((i) => i.key === key));
  // A link that names only a part (?sub=) arrives in the tab that holds the part, wherever it stands now.
  const named = holding(tabKey); const group = (subKey && !named?.items.some((i) => i.key === subKey) ? all.find((g) => g.items.some((i) => i.key === subKey)) : undefined) ?? named ?? all[0]!; const filled = all.filter((g) => !g.menu || g.key === group.key);
  const sub = subKey ?? (group.key !== tabKey ? tabKey : null);
  return (
    <Tabs
      className="rc-tabs" activeKey={group.key} destroyOnHidden
      onChange={(key) => onChange(key === filled[0]!.key ? null : key, null)}
      items={filled.map((g) => ({
        // A group that is one tab keeps that tab's own label, with its count.
        key: g.key, label: g.items.length === 1 && g.items[0]!.key === g.key ? g.items[0]!.label : g.label,
        children: g.items.length === 1 ? pane(g.items[0]!.children) : g.lead ? <>{g.items[0]!.children}{after}<Parts key={g.key} closed at={g.key === group.key && g.items.slice(1).some((i) => i.key === sub) ? sub : null} onChange={(key) => onChange(g.key === filled[0]!.key ? null : g.key, key)} items={g.items.slice(1)} /></> : g.open ? <TabParts key={g.key} object={object} record={record} group={g} items={g.items} at={g.key === group.key && g.items.some((i) => i.key === sub) ? sub : null} lead={g.key === filled[0]!.key} /> : <Parts key={g.key} at={g.key === group.key && g.items.some((i) => i.key === sub) ? sub : null} onChange={(key) => onChange(g.key === filled[0]!.key ? null : g.key, key)} items={g.items} />,
      }))}
    />
  );
}
