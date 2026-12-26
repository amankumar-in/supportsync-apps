import { Stopped } from './Stopped';
import { useMarkInError } from './EnteredInError';
import { AfterOutage } from './AfterOutage';
import { useQuery } from '@tanstack/react-query';
import { App, Badge, Button, Collapse, Select, Skeleton, Tabs } from 'antd';
import { AppliedSetup } from './AppliedSetup';
import { DataTable } from './DataTable';
import { Fragment, useState, type ReactNode, useEffect } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { setPageTitle } from '../lib/title';
import { api, ApiError } from '../lib/api';
import { formatDateTime, zoned } from '../lib/format';
import { useEvent } from '../modules/calendar/api';
import { SYSTEM_FIELDS, useMeta } from '../lib/meta';
import { belongsTo } from '../lib/belongs';
import { usePreference } from '../lib/preference';
import { sortOf } from '../lib/trail';
import { useSeen } from '../lib/recent';
import { useDeleteRecord, useRecord } from '../lib/records';
import { restore, useUndo } from '../lib/undo';
import type { FieldDef, FilterSet, ObjectDef, RecordRow } from '../lib/types';
import { Icon } from '../ui/Icon';
import { useSize } from '../ui/size';
import { Columns, Facts, Head, MoreActions, Nothing, Page, Side } from '../ui/Page';
import { extrasFor, layoutFor, relatedScopeFor, useRelatedNarrowed, useTabsLeftOut, type RecordHead } from '../modules/registry';
import { ChartPaper } from '../modules/clinical/ChartPaper';
import { useSendForReview } from './SendForReview';
import { useSensitiveTags } from './SensitiveTags';
import { ActivityTimeline } from './ActivityTimeline';
import { ChangeOwner } from './ChangeOwner';
import { Changes, type HistoryEntry } from './Changes';
import { FieldValue, recordPath } from './FieldValue';
import { RecordFiles } from '../modules/documents/files/RecordFiles';
import { ObjectListPage } from './ObjectListPage';
import { StagePath } from './StagePath';
import { isFilled, RecordDetails } from './RecordDetails';
import { RecordForm } from './RecordForm';
import { OrRestricted } from '../modules/security/RestrictedRecords';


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
    <DataTable<HistoryEntry> opens={null} size="small" rowKey="id" dataSource={data.entries} pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }}
      columns={[
        { title: 'Date and time', key: 'at', render: (_, e) => <span className="ss-keep">{formatDateTime(e.at)}</span> },
        { title: 'User', key: 'user', render: (_, e) => e.user_name ?? 'System' },
        { title: 'Change', key: 'change', render: (_, e) => <>{(e.summary || !e.lines.length || e.action !== 'update') && <span>{e.summary ?? ACTION[e.action] ?? 'Changed'}</span>}{e.lines.length > 0 && <Changes lines={e.lines} link={own && <Link to={own.to(id)}>{own.label}</Link>} />}{e.reason && <div className="ss-quiet">Reason: {e.reason}</div>}</> },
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
  const [kept, keep] = usePreference<string>(`tab:${object}`); const asked = searchParams.get('tab'); const [lastId, lastTab, lastSub] = asked ? [] : (kept ?? '').split('|'); const same = lastId === id;
  // A link to a part of the Case tab (workflow steps: …#authorization) opens that tab, not the one used last.
  const { hash } = useLocation(); const anchored = hash === '#authorization' || hash === '#plan-forms' ? 'case' : null;
  const tabKey = asked ?? anchored ?? ((same && lastTab) || null); const sub = searchParams.get('sub') ?? ((same && lastSub) || null);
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
  const [cloneOpen, setCloneOpen] = useState(false); const [correcting, setCorrecting] = useState(false); const [chartPaper, setChartPaper] = useState(false); const [ownerOpen, setOwnerOpen] = useState(false);
  // Who may not change a record asks the care manager of its member to (the task form, filled in).
  const aboutId = object === 'member' ? id : typeof record?.member_id === 'string' ? record.member_id : undefined;
  const about = useRecord('member', aboutId && object !== 'member' && can('member.view') ? aboutId : undefined).data;
  const leftOut = useTabsLeftOut(object, record); const narrowedNow = useRelatedNarrowed(object, id);
  const counts = useQuery({ queryKey: ['related-counts', object, id], queryFn: () => api<{ counts: Record<string, number> }>(`/api/o/${object}/${id}/related-counts`), enabled: Boolean(def?.related?.length) && Boolean(record) });

  const kind = def?.label; const number = record?.number ? String(record.number) : '';
  useEffect(() => { if (kind) { setPageTitle([kind, number].filter(Boolean).join(' ')); sortOf(`/o/${object}/${id}`, kind); } }, [kind, number, object, id]);

  if (!def) return <Stopped kind="missing" />;
  if (isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 10 }} /></div>;
  if (error || !record) {
    const status = error instanceof ApiError ? error.status : 500;
    return (
      <OrRestricted object={object} id={id} status={error}><Stopped
        error={error} title={status === 403 ? `You do not have access to this ${def.label.toLowerCase()}` : status === 404 ? `${def.label} not found` : undefined}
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
  const layout = layoutFor(object);
  const detailsOpen = layout ? [tabKey, sub].includes('details') || (!sub && layout.find((g) => g.key === (tabKey ?? layout[0]?.key))?.tabs[0] === 'details') : !tabKey || tabKey === 'details';
  const confirmDelete = () => modal.confirm({
    title: `Delete ${String(record._name || `this ${def.label.toLowerCase()}`)}?`, content: `The ${def.label.toLowerCase()} leaves every list. You can undo this for ten minutes; after that an administrator can restore it.`, okText: 'Delete', okButtonProps: { danger: true },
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
    const list = (more?: { within: FilterSet[]; defaults: Record<string, unknown> }) => <ObjectListPage key={JSON.stringify(more?.within ?? [])} object={rel.object} embedded noCreate={STARTED_IN_HEAD[object]?.includes(rel.object)} meetings={rel.label === 'Meetings'} fixedFilters={[{ field: rel.field, op: 'eq', value: id }]} fixedWithin={more?.within} defaults={{ [rel.field]: id, ...inherited(other), ...more?.defaults }} defaultLabels={{ [rel.field]: String(record._name ?? ''), ...inheritedLabels(other) }} />;
    return {
      key: `rel-${rel.object}-${rel.field}`,
      label: <span>{rel.label ?? other.plural} {count ? <Badge count={count} color="var(--ant-color-text-quaternary)" size="small" /> : null}</span>,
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
  return (
    <div className="ss-page ss-record">
      {inError.dialog}
      <Head
        back={belongsTo(record, can, object) ?? { to: listPath(def), label: def.plural }} title={person || record._name || 'Untitled'} photo={own?.photo} status={own?.status ?? <AfterOutage object={object} record={record} />}
        about={own?.about ?? (person ? [labels?.program_id, `${def.label} ${number}`].filter(Boolean).join(', ') : number && !String(record._name ?? '').includes(number) ? `${def.label} ${number}` : def.label)}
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
                ...sensitive.items, ...sendFor.items, ...inError.items, ...(can('feature.print') ? [{ key: 'activity', icon: <Icon name="print" />, label: 'Print activity', onClick: () => navigate(`/o/${object}/${id}/activity-print`) }] : []),
                ...(canDelete && !own?.without?.includes('delete') ? [{ type: 'divider' as const }, { key: 'delete', icon: <Icon name="trash" />, danger: true, label: 'Delete', onClick: confirmDelete }] : []),
              ]}
            >
              {!own && extra.actions}
            </MoreActions>
            {own ? own.buttons : canEdit && !toMenu && <Button type="primary" onClick={() => setEditOpen(true)}>Edit</Button>}
            {mayAsk && searchParams.get('edit') === '1' && <Button onClick={() => setCorrecting(true)}>Ask for a correction</Button>}
          </>
        )}
      />
      {extra.banner && <div className="rc-notices">{extra.banner}</div>}
      <Columns side={(
        <>
          {/* A fact stands once: the Details tab already lists these. */}
          {highlightFields.length > 0 && !detailsOpen && <Side title="Key facts"><Facts items={highlightFields.map((field) => [field.label, <FieldValue key={field.key} field={field} record={record} compact />])} />{own?.facts}</Side>}
          {extra.side}
          <Side title="Activity"><ActivityTimeline object={object} id={id} canAdd={canEdit} allTo={own?.story ? `?tab=${own.story}` : undefined} /></Side>
        </>
      )}>
        {def.stageField && !own?.without?.includes('stages') && <StagePath def={def} record={record} canEdit={canEdit} />}
        <GroupedTabs
          object={object} tabKey={tabKey} subKey={sub}
          onChange={(tab, sub) => { keep(`${id}|${tab ?? ''}|${sub ?? ''}`); const next = new URLSearchParams(searchParams); if (!tab || tab === 'details') next.delete('tab'); else next.set('tab', tab); if (sub) next.set('sub', sub); else next.delete('sub'); setSearchParams(next, { replace: true }); }}
          items={[
            { key: 'details', label: 'Details', children: <RecordDetails key={id} def={def} record={record} said={own?.filledOnly ? own.shown : undefined} canEdit={canEdit} onOwner={() => setOwnerOpen(true)} /> },
            ...(extra.tabs ?? []).filter((t) => !leftOut.includes(String(t.key))),
            ...relatedTabs.filter((t) => !leftOut.includes(t.key)),
            ...(filesTab ? [{ key: 'files', label: 'Files', children: <RecordFiles object={object} id={id} label={String(record._name ?? def.label)} /> }] : []),
            { key: 'history', label: 'History', children: <RecordHistory object={def.key} id={id} /> },
          ]}
        />
      </Columns>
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

/** Plain tabs, or (when the record type has a layout) a few top-level groups with their own sub-tabs. Old links that
 *  name a single tab (?tab=chart-notes) open the group that holds it. */
/** The parts of one tab: all of them in sight by name, one open. A phone has them in one list. */
function SubTabs({ items, at, onChange }: { items: TabItem[]; at: string; onChange: (key: string) => void }) {
  if (useSize() === 'phone') return <><Select className="ss-full rd-sub" value={at} onChange={onChange} options={items.map((i) => ({ value: i.key, label: i.label }))} aria-label="Section" />{items.find((i) => i.key === at)?.children}</>;
  // One row of tabs on the page: the parts of a tab stand under each other by name, and the one that is open shows its content.
  return <Collapse accordion ghost className="rd-parts" activeKey={at} onChange={(key) => { const k = [key].flat()[0]; if (k) onChange(String(k)); }} items={items.map((i) => ({ key: i.key, label: i.label, children: i.children }))} destroyOnHidden />;
}

function GroupedTabs({ object, tabKey, subKey, onChange, items }: { object: string; tabKey: string | null; subKey: string | null; onChange: (tab: string | null, sub: string | null) => void; items: TabItem[] }) {
  const groups = layoutFor(object);
  if (!groups) return <Tabs activeKey={items.some((i) => i.key === tabKey) ? tabKey! : 'details'} onChange={(key) => onChange(key, null)} items={items} />;
  const byKey = new Map(items.map((i) => [i.key, i]));
  const filled = groups.map((g) => ({ ...g, items: g.tabs.map((k) => byKey.get(k)).filter((i): i is TabItem => Boolean(i)).map((i) => (g.labels?.[i.key] ? { ...i, label: g.labels[i.key] } : i)) })).filter((g) => g.items.length);
  const holding = (key: string | null) => filled.find((g) => g.key === key) ?? filled.find((g) => g.items.some((i) => i.key === key));
  const group = holding(tabKey) ?? filled[0]!;
  const sub = group.items.find((i) => i.key === (subKey ?? (group.key !== tabKey ? tabKey : null))) ?? group.items[0]!;
  return (
    <Tabs
      activeKey={group.key}
      onChange={(key) => onChange(key === filled[0]!.key ? null : key, null)}
      items={filled.map((g) => ({
        // A group that is one tab keeps that tab's own label, with its count.
        key: g.key, label: g.items.length === 1 && g.items[0]!.key === g.key ? g.items[0]!.label : g.label,
        children: g.items.length === 1 ? g.items[0]!.children : (
          <SubTabs at={g.key === group.key ? sub.key : g.items[0]!.key} onChange={(key) => onChange(g.key === filled[0]!.key ? null : g.key, key === g.items[0]!.key ? null : key)} items={g.items} />
        ),
      }))}
    />
  );
}
