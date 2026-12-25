import { Stopped } from './Stopped';
import { AfterOutage } from './AfterOutage';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Modal, Skeleton, Tabs } from 'antd';
import { Meet } from '../modules/crm/Meet';
import { AppliedSetup } from './AppliedSetup';
import { DataTable } from './DataTable';
import { Fragment, useState, type ReactNode, useEffect } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { setPageTitle } from '../lib/title';
import { api, ApiError } from '../lib/api';
import { formatDate, formatDateTime, nearDays } from '../lib/format';
import { Face } from '../ui/Face';
import { useSize } from '../ui/size';
import { SYSTEM_FIELDS, useMeta } from '../lib/meta';
import { belongsTo } from '../lib/belongs';
import { sortOf } from '../lib/trail';
import { useSeen } from '../lib/recent';
import { useDeleteRecord, useRecord, useRecords } from '../lib/records';
import { restore, useUndo } from '../lib/undo';
import type { FieldDef, ObjectDef, RecordRow } from '../lib/types';
import { Icon } from '../ui/Icon';
import { Columns, Count, Facts, Head, MoreActions, Nothing, Panel, Side } from '../ui/Page';
import { extrasFor, layoutFor, tabAsked, type RecordHead } from '../modules/registry';
import { ChartPaper } from '../modules/clinical/ChartPaper';
import { useSendForReview } from './SendForReview';
import { useSensitiveTags } from './SensitiveTags';
import { ActivityTimeline } from './ActivityTimeline';
import { useWholeTabs } from '../ui/whole-tabs';
import { ChangeOwner } from './ChangeOwner';
import { Changes, type HistoryEntry } from './Changes';
import { FieldValue } from './FieldValue';
import { RecordFiles } from '../modules/documents/files/RecordFiles';
import { ObjectListPage } from './ObjectListPage';
import { StagePath } from './StagePath';
import { isFilled, RecordDetails, Stamps } from './RecordDetails';
import { RecordForm } from './RecordForm';
import { OrRestricted } from '../modules/security/RestrictedRecords';
import { TabParts } from './TabParts';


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
  const params = useParams();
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
  if ((props.object ?? params.object) === 'calendar_event' && params.id && !new URLSearchParams(window.location.search).has('tab')) return <Navigate to={`/appointments/${params.id}`} replace />;
  // A plan form opens on the form itself.
  if ((props.object ?? params.object) === 'plan_form' && params.id) return <Navigate to={`/plan-forms/${params.id}`} replace />;
  const own = CASE_PAGES[(props.object ?? params.object) ?? ''];
  if (own && params.id) return <Navigate to={`${own}/${params.id}`} replace />;
  return <RecordPageInner {...props} />;
}
/** Compliance and foster care items open on their case page. */
const CASE_PAGES: Record<string, string> = { corrective_plan: '/compliance/plans', chart_audit: '/compliance/audits', transition_event: '/clinical/hospital-follow-ups', pregnancy: '/clinical/pregnancies', coverage_change: '/eligibility/changes', grievance: '/compliance/grievances', incident_report: '/compliance/incidents', privacy_incident: '/compliance/privacy', records_request: '/compliance/records', legal_hold: '/compliance/holds', retention_rule: '/compliance/retention', med_order: '/medications/orders', med_supply: '/medications/stored', clinical_order: '/orders', foster_home: '/foster-care/homes', foster_request: '/foster-care/requests', foster_placement: '/foster-care/placements', foster_statement: '/foster-care/statements' };

function RecordPageInner({ object: objectProp, extras, own: stay }: { object?: string; extras?: (record: RecordRow, def: ObjectDef) => RecordPageExtras; /** Shown here whatever it is: the page that leads elsewhere has already decided. */ own?: boolean }) {
  const params = useParams();
  const object = objectProp ?? params.object!;
  const id = params.id!;
  const [searchParams, setSearchParams] = useSearchParams();
  // A record opens on its first tab, every time: the tab used last week on another record is not where this one begins.
  const sub = tabAsked(object, searchParams.get('sub'), '', null); const tabKey = tabAsked(object, searchParams.get('tab'), useLocation().hash, searchParams.get('group'));
  const { object: getObject, can } = useMeta();
  const navigate = useNavigate();
  const { message, modal } = App.useApp(); const undo = useUndo();
  const def = getObject(object);
  const { data: record, isLoading, error, refetch } = useRecord(object, id); useSeen(object, record?.id);
  const sendFor = useSendForReview(object, record?.id); const sensitive = useSensitiveTags(object, record ? { id, memberId: record.member_id, tags: record.sensitive_tags } : null, !def?.addOnly);
  const remove = useDeleteRecord(object);
  // ?edit=1 opens the form straight away (workflow steps link here to record what the step needs).
  // The address decides: a link to ?edit=1 opens the form even when the page is already showing, and closing or saving
  // takes edit=1 out of the address, so a reload does not open it again.
  const editOpen = searchParams.get('edit') === '1';
  const setEditOpen = (open: boolean) => { const next = new URLSearchParams(searchParams); if (open) next.set('edit', '1'); else { next.delete('edit'); next.delete('field'); } setSearchParams(next, { replace: true }); };
  const phone = useSize() === 'phone';
  const main = useMainContact(def, id);
  const [cloneOpen, setCloneOpen] = useState(false); const [chartPaper, setChartPaper] = useState(false); const [ownerOpen, setOwnerOpen] = useState(false); const [info, setInfo] = useState(false);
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

  // A member's open case is part of the member's page: one person, one page. Its old address leads there, with the part that was asked for.
  if (!stay && object === 'episode' && record.member_id && ['referral', 'outreach', 'enrolled', 'closing'].includes(String(record.stage ?? '')) && can('member.view')) return <CaseOnMember episode={record} asked={tabKey} edit={editOpen} />;
  const canEdit = can(`${object}.edit`) && !def.addOnly;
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
  const whole = !leads;
  const typeField = whole ? def.fields.find((f) => f.key === 'type' && f.type === 'picklist' && isFilled(record, f)) : undefined; const statusField = whole ? def.fields.find((f) => f.key === 'status' && f.type === 'picklist' && f.key !== def.stageField && isFilled(record, f)) : undefined;
  const inHead = [def.nameField, ...(own ? own.shown ?? [] : [typeField?.key, statusField?.key])].filter((k): k is string => Boolean(k));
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
  const relatedTabs = (def.related ?? []).filter((rel) => can(`${rel.object}.view`) && getObject(rel.object)).map((rel) => {
    const other = getObject(rel.object)!;
    const count = counts.data?.counts[`${rel.object}.${rel.field}`];
    return {
      key: `rel-${rel.object}-${rel.field}`,
      label: <span>{rel.label ?? other.plural}{count ? <Count n={count} /> : null}</span>,
      // A record made from here also gets this record's member (for example a form started from an episode), so nobody re-picks them.
      // Documents get the file browser (upload, preview, versions), scoped to this record.
      children: rel.object === 'document'
        ? <RecordFiles object={object} id={id} label={String(record._name ?? def.label)} />
        : <ObjectListPage object={rel.object} embedded fixedFilters={[{ field: rel.field, op: 'eq', value: id }]} called={rel.object === 'calendar_event' && rel.label === 'Meetings' ? { items: 'meetings', add: 'Schedule meeting' } : undefined} defaults={{ [rel.field]: id, ...inherited(other) }} defaultLabels={{ [rel.field]: String(record._name ?? ''), ...inheritedLabels(other) }} />,
    };
  });

  // Any record about a person, a partner or money can hold files, the way Salesforce records have Files.
  const filesTab = can('document.view') && ['care', 'crm', 'billing', 'clinical'].includes(def.group ?? '') && !['document', 'member'].includes(object) && !(def.related ?? []).some((rel) => rel.object === 'document') && !def.hidden && !def.addOnly;

  // On a tab with work of its own, nobody comes to edit the record: Edit stands in the menu there.
  const toMenu = Boolean(extra.tabs?.find((t) => t.key === tabKey)?.ownWork);
  const setTab = (tab: string | null, sub: string | null) => { const next = new URLSearchParams(searchParams); if (!tab || tab === 'details') next.delete('tab'); else next.set('tab', tab); if (sub) next.set('sub', sub); else next.delete('sub'); setSearchParams(next, { replace: true }); };
  const tabKeys = [...(extra.tabs ?? []), ...relatedTabs].map((t) => t.key).filter((k) => !layout || layout.some((g) => g.tabs.includes(k)));
  // A record with nothing around it (a service code) is its facts, in a width a person reads.
  const bare = whole && !relatedTabs.length && !extra.tabs?.length;
  // On a phone the tabs stand right under the name (Attio): what is late or next leads, the facts follow it, then the lists and what happened.
  const facts = <RecordDetails key={id} def={def} record={record} said={inHead} canEdit={canEdit} onOwner={() => setOwnerOpen(true)} beside />;
  const items: TabItem[] = [
    whole
      ? { key: 'details', label: 'Overview', children: <><ActivityTimeline object={object} id={id} canAdd={false} only="planned" />{phone && <>{facts}{own?.facts}{extra.side}</>}<Around def={def} id={id} of={String(record._name ?? '')} counts={counts.data?.counts} tabs={tabKeys} onTab={(key) => setTab(key, null)} /><ActivityTimeline object={object} id={id} canAdd={canEdit} frame="panel" only="past" /></> }
      : { key: 'details', label: 'Details', children: <RecordDetails key={id} def={def} record={record} said={own?.filledOnly ? own.shown : undefined} canEdit={canEdit} onOwner={() => setOwnerOpen(true)} /> },
    ...(extra.tabs ?? []),
    ...relatedTabs,
    ...(filesTab ? [{ key: 'files', label: 'Files', children: <RecordFiles object={object} id={id} label={String(record._name ?? def.label)} /> }] : []),
    { key: 'history', label: 'History', children: <RecordHistory object={def.key} id={id} /> },
  ];
  // A tab of the page's own that lists a kind of record carries its count, like the general ones.
  items.forEach((item, at) => { const kind = Object.keys(OWN_TAB).find((k) => OWN_TAB[k] === item.key); const rel = kind ? def.related?.find((r) => r.object === kind) : undefined; const n = rel ? counts.data?.counts[`${rel.object}.${rel.field}`] : 0; if (n) items[at] = { ...item, label: <span>{item.label}<Count n={n} /></span> }; });
  // Under the name: the ways to reach this person or place that work for it, never a dead one.
  const filled = (type: string) => def.fields.find((f) => f.type === type && !/fax/.test(f.key) && typeof record[f.key] === 'string' && record[f.key] && !record._masked?.includes(f.key));
  const reachable = def.fields.some((f) => f.type === 'phone' || f.type === 'email'); const callField = filled('phone'); const mailField = filled('email');
  // A message begins with a person: on an organization it goes to its main contact, and without one there is no button.
  const isPerson = def.fields.some((f) => f.key === 'last_name');
  const talk = items.some((i) => i.key === 'messages') && isPerson ? () => setTab('messages', null) : !isPerson && main && can('conversation.view') ? () => navigate(`/o/contact/${main.id}?tab=messages`) : null;
  // Somebody who asked not to be contacted keeps the buttons in sight, blocked, with the reason.
  const asked = record.do_not_contact === true ? 'Asked not to be contacted' : null;
  const noMail = asked ?? (record.email_opt_out === true ? 'Asked not to be emailed' : null); const noVoicemail = !asked && record.ok_voicemail === false && Boolean(callField);
  const reach = whole && (callField || mailField || talk || MEETS.includes(object)) ? (
    <span className="rc-reach">
      {callField && <Button shape="circle" disabled={Boolean(asked)} href={asked ? undefined : `tel:${String(record[callField.key]).replace(/[^\d+]/g, '')}`} icon={<Icon name="phone" />} aria-label={asked ? `Call: ${asked}` : 'Call'} title={asked ?? 'Call'} />}
      {mailField && <Button shape="circle" disabled={Boolean(noMail)} href={noMail ? undefined : `mailto:${String(record[mailField.key])}`} icon={<Icon name="mail" />} aria-label={noMail ? `Email: ${noMail}` : 'Email'} title={noMail ?? 'Email'} />}
      {talk && <Button shape="circle" disabled={Boolean(asked)} onClick={talk} icon={<Icon name="chat" />} aria-label={asked ? `Message: ${asked}` : !isPerson && main ? `Message ${String(main._name ?? '')}` : 'Message'} title={asked ?? (!isPerson && main ? `Message ${String(main._name ?? '')}` : 'Message')} />}
      {MEETS.includes(object) && <Meet object={object} recordId={id} onDone={() => undefined}>{(more, pick) => (more.length > 0 ? <Button shape="circle" disabled={Boolean(asked)} onClick={() => pick('meeting')} icon={<Icon name="calendar" />} aria-label={asked ? `Schedule meeting: ${asked}` : 'Schedule meeting'} title={asked ?? 'Schedule meeting'} /> : null)}</Meet>}
      {(asked || noMail || noVoicemail) && <span className="rc-asked">{asked ?? [noVoicemail && 'No voicemail', noMail].filter(Boolean).join(', ')}</span>}
    </span>
  ) : null;
  // What is looked at seldom (history, who opened the record) opens from the menu of the head and has no tab until it is open.
  const seldom = (layout ?? []).filter((g) => g.menu).flatMap((g) => g.tabs.filter((k) => items.some((i) => i.key === k)).map((k) => ({ key: `tab-${k}`, icon: <Icon name="list" />, label: g.labels?.[k] ?? items.find((i) => i.key === k)!.label, onClick: () => setTab(g.key, k) })));
  return (
    <div className={`ss-page ss-record pg-open${whole ? ' rc-whole' : ''}${bare ? ' is-bare' : ''}`}>
      <Head
        back={belongsTo(record, can, object) ?? { to: listPath(def), label: def.plural }} title={own?.title || person || record._name || 'Untitled'} photo={own?.photo ?? (whole && reachable ? <Face name={String(record._name ?? '')} size="head" /> : undefined)} status={own?.status ?? <>{statusField && !(whole && phone) && <FieldValue field={statusField} record={record} />}<AfterOutage object={object} record={record} /></>}
        about={own ? <>{own.about}{reach}</> : (person ? [labels?.program_id, `${def.label} ${number}`].filter(Boolean).join(', ') : number && !String(record._name ?? '').includes(number) ? `${def.label} ${number}` : <>{whole && phone && statusField && <span><FieldValue field={statusField} record={record} /></span>}{typeField ? <span><FieldValue field={typeField} record={record} plain /></span> : <span>{def.label}</span>}{whole && <MainContact def={def} id={id} />}{reach}</>)}
        actions={(
          <>
            <MoreActions
              folded={own && <>{own.folded}{extra.actions}</>}
              items={[
                ...((own || toMenu) && canEdit ? [{ key: 'edit', icon: <Icon name="edit" />, label: 'Edit', onClick: () => setEditOpen(true) }] : []),
                ...(can(`${object}.create`) && !def?.noClone && !def.kept && !own?.without?.includes('clone') ? [{ key: 'clone', icon: <Icon name="copy" />, label: 'Clone', onClick: () => setCloneOpen(true) }] : []),
                ...(object === 'member' && can('feature.print') ? [{ key: 'face-sheet', icon: <Icon name="print" />, label: 'Face sheet', onClick: () => navigate(`/o/member/${id}/face-sheet`) }, { key: 'chart-paper', icon: <Icon name="print" />, label: 'Print chart', onClick: () => setChartPaper(true) }] : []),
                ...(canEdit ? [{ key: 'owner', icon: <Icon name="swap" />, label: 'Change owner', onClick: () => setOwnerOpen(true) }] : []),
                ...(can(`${object}.print`) ? [{ key: 'print', icon: <Icon name="print" />, label: 'Print', onClick: () => navigate(`/o/${object}/${id}/print`) }] : []),
                ...(whole ? [{ key: 'info', icon: <Icon name="list" />, label: 'Record information', onClick: () => setInfo(true) }] : []),
                ...seldom, ...sensitive.items, ...sendFor.items, ...(can('feature.print') ? [{ key: 'activity', icon: <Icon name="print" />, label: 'Print activity', onClick: () => navigate(`/o/${object}/${id}/activity-print`) }] : []),
                ...(canDelete && !own?.without?.includes('delete') ? [{ type: 'divider' as const }, { key: 'delete', icon: <Icon name="trash" />, danger: true, label: 'Delete', onClick: confirmDelete }] : []),
              ]}
            >
              {!own && extra.actions}
            </MoreActions>
            {own ? own.buttons : canEdit && !toMenu && <Button type="primary" onClick={() => setEditOpen(true)}>Edit</Button>}
          </>
        )}
      />
      {extra.banner && <div className="rc-notices">{extra.banner}</div>}
      <Columns side={whole ? (phone ? null : <>{facts}{own?.facts}{extra.side}</>) : (
        <>
          {/* A fact stands once: the Details tab already lists these. */}
          {highlightFields.length > 0 && (Boolean(layout) || !detailsOpen) && <Side title="Key facts"><Facts items={highlightFields.map((field) => [field.label, <FieldValue key={field.key} field={field} record={record} compact />])} />{own?.facts}</Side>}
          {extra.side}
          {!leads && <ActivityTimeline object={object} id={id} canAdd={canEdit} frame="side" />}
        </>
      )}>
        {def.stageField && !own?.without?.includes('stages') && <StagePath def={def} record={record} canEdit={canEdit} note={own?.stageNote} />}
        <GroupedTabs record={record} object={object} tabKey={tabKey} subKey={sub} onChange={setTab} items={items} after={leads ? <ActivityTimeline object={object} id={id} canAdd={canEdit} frame="panel" /> : undefined} />
      </Columns>
      <Modal title="Record information" open={info} onCancel={() => setInfo(false)} footer={null}><Stamps record={record} /></Modal>
      {sensitive.dialog}{sendFor.dialog}{chartPaper && <ChartPaper memberId={record.id} onClose={() => setChartPaper(false)} />}<ChangeOwner def={def} record={record} open={ownerOpen} onClose={() => setOwnerOpen(false)} />
      <RecordForm object={object} open={editOpen} focus={searchParams.get('field')} record={record} onClose={() => setEditOpen(false)} />
      <RecordForm object={object} open={cloneOpen} defaults={cloneDefaults} defaultLabels={record._labels} title={`Clone ${def.label.toLowerCase()}`} onClose={() => setCloneOpen(false)} onSaved={(saved) => navigate(`/o/${object}/${saved.id}`)} />
    </div>
  );
}

/** Where an open case is shown: on its member, if it is the case that page shows; an earlier or second case keeps this page. */
function CaseOnMember({ episode, asked, edit }: { episode: RecordRow; asked: string | null; edit: boolean }) {
  const shown = useQuery({ queryKey: ['case', String(episode.member_id)], queryFn: () => api<{ episode: { id: string } | null }>(`/api/members/${String(episode.member_id)}/case`) });
  if (shown.isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 10 }} /></div>;
  if (shown.data?.episode?.id !== episode.id) return <RecordPageInner object="episode" own />;
  const part = asked && !['details'].includes(asked) ? (['workflow', 'program'].includes(asked) ? `case-${asked}` : asked) : edit ? 'case-details' : null;
  return <Navigate to={`/o/member/${String(episode.member_id)}${part ? `?sub=${part}` : ''}${edit ? `${part ? '&' : '?'}case-edit=1` : ''}`} replace />;
}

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
