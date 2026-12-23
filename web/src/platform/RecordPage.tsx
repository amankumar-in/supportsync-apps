import { useQuery } from '@tanstack/react-query';
import { App, Badge, Button, Collapse, Descriptions, Dropdown, Empty, Result, Skeleton, Tabs, Tag, Tooltip, Typography } from 'antd';
import { DataTable } from './DataTable';
import { Fragment, useState, type ReactNode, useEffect } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import { setPageTitle } from '../lib/title';
import { api, ApiError } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { SYSTEM_FIELDS, useMeta } from '../lib/meta';
import { inPipeline } from '../lib/pipeline';
import { useDeleteRecord, useRecord, useSaveRecord } from '../lib/records';
import type { FieldDef, ObjectDef, RecordRow } from '../lib/types';
import { Icon } from '../ui/Icon';
import { Columns, Facts, Head, MoreActions, Side, Stages } from '../ui/Page';
import { extrasFor, layoutFor, type RecordHead } from '../modules/registry';
import { ActivityTimeline } from './ActivityTimeline';
import { FieldValue } from './FieldValue';
import { RecordFiles } from '../modules/documents/files/RecordFiles';
import { ObjectListPage } from './ObjectListPage';
import { RecordForm } from './RecordForm';

interface HistoryEntry { id: number; at: string; user_name: string | null; action: string; summary: string | null; reason: string | null; changes: Record<string, { from: unknown; to: unknown }> | null }

export const listPath = (def: ObjectDef) => def.route ?? `/o/${def.key}`;

/** Every recorded change to one record: who, when, which field, from what to what. For screens with their own layout. */
export function RecordHistory({ object, id }: { object: string; id: string }) {
  const { meta } = useMeta();
  const def = meta?.objects.find((o) => o.key === object);
  return def ? <HistoryTab def={def} id={id} /> : null;
}

function HistoryTab({ def, id }: { def: ObjectDef; id: string }) {
  const { option, personName } = useMeta();
  const { data, isLoading } = useQuery({ queryKey: ['history', def.key, id], queryFn: () => api<{ entries: HistoryEntry[] }>(`/api/o/${def.key}/${id}/history`) });
  const show = (field: FieldDef | undefined, value: unknown): string => {
    if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) return 'Empty';
    if (!field) return String(value);
    if (field.type === 'picklist') return option(field.picklist, value)?.label ?? String(value);
    if (field.type === 'multipicklist') return (value as string[]).map((v) => option(field.picklist, v)?.label ?? v).join(', ');
    if (field.type === 'user') return personName(value);
    if (field.type === 'boolean') return value ? 'Yes' : 'No';
    if (field.type === 'lookup') return 'Record';
    return Array.isArray(value) ? value.join(', ') : String(value);
  };
  const actionLabel: Record<string, string> = { create: 'Created', update: 'Updated', delete: 'Deleted', restore: 'Restored', activity: 'Timeline entry', export: 'Exported' };
  if (isLoading) return <Skeleton active />;
  const rows = (data?.entries ?? []).flatMap((entry) => {
    const changes = Object.entries(entry.changes ?? {});
    if (!changes.length) return [{ key: `${entry.id}`, entry, field: null as string | null, from: '', to: '' }];
    return changes.map(([key, change]) => {
      const field = def.fields.find((f) => f.key === key) ?? SYSTEM_FIELDS[key];
      return { key: `${entry.id}-${key}`, entry, field: field?.label ?? key, from: show(field, change.from), to: show(field, change.to) };
    });
  });
  return (
    <DataTable opens={null}
      size="small" rowKey="key" dataSource={rows} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No changes yet" /> }}
      columns={[
        { title: 'Date and time', width: 190, render: (_, row) => formatDateTime(row.entry.at) },
        { title: 'User', width: 170, render: (_, row) => row.entry.user_name ?? 'System' },
        { title: 'Action', width: 130, render: (_, row) => <Tag>{actionLabel[row.entry.action] ?? row.entry.action}</Tag> },
        { title: 'Field', dataIndex: 'field', render: (value: string | null, row) => value ?? row.entry.summary ?? '' },
        { title: 'From', dataIndex: 'from', render: (v: string) => <Typography.Text type="secondary">{v}</Typography.Text> },
        { title: 'To', dataIndex: 'to' },
      ]}
    />
  );
}

/** The stage shown as a path across the top; clicking a step moves the record there. */
function StagePath({ def, record, canEdit }: { def: ObjectDef; record: RecordRow; canEdit: boolean }) {
  const { picklist } = useMeta();
  const { message, modal } = App.useApp();
  const save = useSaveRecord(def.key);
  const field = def.fields.find((f) => f.key === def.stageField);
  if (!field || field.readOnly) return null;
  const options = (picklist(field.picklist)?.options ?? []).filter((o) => (o.active !== false && inPipeline(o, record.pipeline)) || o.value === record[field.key]);
  const open = options.filter((o) => !o.closed);
  const closed = options.filter((o) => o.closed);
  const isClosed = closed.some((o) => o.value === record[field.key]);
  const move = (value: string, label: string) => {
    if (!canEdit || value === record[field.key]) return;
    modal.confirm({
      title: `Change ${field.label.toLowerCase()} to “${label}”?`, okText: 'Change',
      onOk: async () => {
        try { await save.mutateAsync({ id: record.id, values: { [field.key]: value, _version: record.updated_at } }); message.success(`${field.label} changed to ${label}`); }
        catch (e) { message.error(e instanceof Error ? e.message : 'Could not change.'); }
      },
    });
  };
  const steps = isClosed ? [...open, closed.find((o) => o.value === record[field.key])!] : [...open, ...(closed.length ? [{ value: '__closed', label: closed.length === 1 ? closed[0]!.label : 'Closed' }] : [])];
  const currentIndex = isClosed ? steps.length - 1 : Math.max(0, open.findIndex((o) => o.value === record[field.key]));
  return (
    <Stages
      label={field.label} at={isClosed ? steps.length : currentIndex}
      items={steps.map((step) => ({
        key: step.value,
        label: step.value === '__closed' && closed.length > 1 && canEdit
          ? <Dropdown trigger={['click']} menu={{ items: closed.map((o) => ({ key: o.value, label: o.label, onClick: () => move(o.value, o.label) })) }}><button type="button" className="pg-stage-more">{step.label}<Icon name="down" size={12} /></button></Dropdown>
          : step.label,
        onPick: canEdit && step.value !== '__closed' && step.value !== record[field.key] ? () => move(step.value, step.label) : undefined,
      }))}
    />
  );
}

function Details({ def, record, said }: { def: ObjectDef; record: RecordRow; said?: string[] }) {
  const [all, setAll] = useState(false); const blank = (field: FieldDef) => { const v = record[field.key]; return v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length); };
  const visible = (field: FieldDef) => !field.visibleWhen || field.visibleWhen.in.includes(record[field.visibleWhen.field]) || (record[field.key] !== null && record[field.key] !== undefined);
  const whole = def.sections
    .map((s) => ({ ...s, fields: s.fields.map((k) => def.fields.find((f) => f.key === k) ?? SYSTEM_FIELDS[k]).filter((f): f is FieldDef => Boolean(f) && visible(f!)) }))
    .filter((s) => s.fields.length);
  const left = said ? whole.map((s) => ({ ...s, fields: s.fields.filter((f) => !said.includes(f.key)) })) : whole; const empty = said ? left.reduce((n, s) => n + s.fields.filter(blank).length, 0) : 0;
  const sections = (said && !all ? left.map((s) => ({ ...s, fields: s.fields.filter((f) => !blank(f)) })) : left).filter((s) => s.fields.length);
  return (
    <><Collapse
      ghost className="ss-details"
      defaultActiveKey={sections.filter((s) => !s.collapsed).map((s) => s.key)}
      items={sections.map((section) => ({
        key: section.key,
        label: <Typography.Text strong>{section.label}</Typography.Text>,
        children: (
          <Descriptions
            size="small" layout="vertical" colon={false}
            column={{ xs: 1, sm: section.columns === 1 ? 1 : 2, lg: section.columns ?? 2, xl: section.columns ?? 2 }}
            items={section.fields.map((field) => ({
              key: field.key,
              label: field.help ? <Tooltip title={field.help}><span className="ss-help-label">{field.label}</span></Tooltip> : field.label,
              span: (field.type === 'textarea' || field.type === 'richtext' || field.type === 'json') ? 'filled' : 1,
              children: <FieldValue field={field} record={record} />,
            }))}
          />
        ),
      }))}
    />{empty > 0 && <Button type="text" onClick={() => setAll(!all)}>{all ? 'Hide empty fields' : `Show ${empty} empty ${empty === 1 ? 'field' : 'fields'}`}</Button>}</>
  );
}

export interface RecordPageExtras { tabs?: Array<{ key: string; label: ReactNode; children: ReactNode; ownWork?: boolean }>; actions?: ReactNode; banner?: ReactNode; head?: RecordHead }

export function RecordPage(props: { object?: string; extras?: (record: RecordRow, def: ObjectDef) => RecordPageExtras }) {
  const params = useParams();
  // A task has one screen: its panel in Tasks (Asana's single task pane), not a record page.
  if ((props.object ?? params.object) === 'task' && params.id) return <Navigate to={`/tasks?task=${params.id}`} replace />;
  // Incoming referrals open on the referral page (research CM-S04).
  if ((props.object ?? params.object) === 'county_authorization' && params.id) return <Navigate to={`/county-referrals/${params.id}`} replace />;
  if ((props.object ?? params.object) === 'referral' && params.id) return <Navigate to={`/referrals/${params.id}`} replace />;
  // A document opens in the Documents workspace, on its details.
  if ((props.object ?? params.object) === 'document' && params.id) return <Navigate to={`/documents?view=all&doc=${params.id}`} replace />;
  // A plan form opens on the form itself.
  if ((props.object ?? params.object) === 'plan_form' && params.id) return <Navigate to={`/plan-forms/${params.id}`} replace />;
  const own = CASE_PAGES[(props.object ?? params.object) ?? ''];
  if (own && params.id) return <Navigate to={`${own}/${params.id}`} replace />;
  return <RecordPageInner {...props} />;
}
/** Compliance and foster care items open on their case page. */
const CASE_PAGES: Record<string, string> = { transition_event: '/clinical/hospital-follow-ups', pregnancy: '/clinical/pregnancies', coverage_change: '/eligibility/changes', grievance: '/compliance/grievances', incident_report: '/compliance/incidents', privacy_incident: '/compliance/privacy', records_request: '/compliance/records', med_order: '/medications/orders', med_supply: '/medications/stored', clinical_order: '/orders', foster_home: '/foster-care/homes', foster_request: '/foster-care/requests', foster_placement: '/foster-care/placements', foster_statement: '/foster-care/statements' };

function RecordPageInner({ object: objectProp, extras }: { object?: string; extras?: (record: RecordRow, def: ObjectDef) => RecordPageExtras }) {
  const params = useParams();
  const object = objectProp ?? params.object!;
  const id = params.id!;
  const [searchParams, setSearchParams] = useSearchParams();
  const tabKey = searchParams.get('tab');
  const { object: getObject, can } = useMeta();
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const def = getObject(object);
  const { data: record, isLoading, error } = useRecord(object, id);
  const remove = useDeleteRecord(object);
  // ?edit=1 opens the form straight away (workflow steps link here to record what the step needs).
  // The address decides: a link to ?edit=1 opens the form even when the page is already showing, and closing or saving
  // takes edit=1 out of the address, so a reload does not open it again.
  const editOpen = searchParams.get('edit') === '1';
  const setEditOpen = (open: boolean) => { const next = new URLSearchParams(searchParams); if (open) next.set('edit', '1'); else { next.delete('edit'); next.delete('field'); } setSearchParams(next, { replace: true }); };
  const [cloneOpen, setCloneOpen] = useState(false);
  const counts = useQuery({ queryKey: ['related-counts', object, id], queryFn: () => api<{ counts: Record<string, number> }>(`/api/o/${object}/${id}/related-counts`), enabled: Boolean(def?.related?.length) && Boolean(record) });

  const kind = def?.label; const number = record?.number ? String(record.number) : '';
  useEffect(() => { if (kind) setPageTitle([kind, number].filter(Boolean).join(' ')); }, [kind, number]);

  if (!def) return <Result status="404" title="Record type not found" extra={<Link to="/"><Button type="primary">Home</Button></Link>} />;
  if (isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 10 }} /></div>;
  if (error || !record) {
    const status = error instanceof ApiError ? error.status : 500;
    return (
      <Result
        status={status === 403 ? '403' : status === 404 ? '404' : 'warning'}
        title={status === 403 ? `No access to this ${def.label.toLowerCase()}` : status === 404 ? `${def.label} not found` : 'Could not load record'}
        subTitle={status === 404 ? undefined : error instanceof Error ? error.message : undefined}
        extra={<Link to={listPath(def)}><Button type="primary">Back to {def.plural.toLowerCase()}</Button></Link>}
      />
    );
  }

  const canEdit = can(`${object}.edit`);
  const canDelete = can(`${object}.delete`);
  const parts = [...extrasFor(object).map((fn) => fn(record, def, can)), ...(extras ? [extras(record, def)] : [])];
  const extra: RecordPageExtras = {
    actions: parts.some((p) => p.actions) ? parts.map((p, i) => <Fragment key={i}>{p.actions}</Fragment>) : undefined,
    banner: parts.some((p) => p.banner) ? parts.map((p, i) => <Fragment key={i}>{p.banner}</Fragment>) : undefined,
    tabs: parts.flatMap((p) => p.tabs ?? []),
    head: parts.find((p) => p.head)?.head,
  };
  const own = extra.head;
  const highlightFields = def.listColumns.map((k) => def.fields.find((f) => f.key === k) ?? SYSTEM_FIELDS[k]).filter((f): f is FieldDef => Boolean(f) && f!.key !== def.nameField && !(def.nameTemplate ?? '').includes(`{${f!.key}}`) && f!.key !== def.stageField && !(own && ['date_of_birth', 'status', ...(own.shown ?? [])].includes(f!.key))).slice(0, 5);
  const cloneDefaults = Object.fromEntries(def.fields.filter((f) => !f.readOnly && !f.unique && f.type !== 'autonumber' && !record._masked?.includes(f.key)).map((f) => [f.key, record[f.key]]).filter(([, v]) => v !== null && v !== undefined));

  const sub = searchParams.get('sub'); const layout = layoutFor(object);
  const detailsOpen = layout ? [tabKey, sub].includes('details') || (!sub && layout.find((g) => g.key === (tabKey ?? layout[0]?.key))?.tabs[0] === 'details') : !tabKey || tabKey === 'details';
  const confirmDelete = () => modal.confirm({
    title: `Delete this ${def.label.toLowerCase()}?`, content: 'An administrator can restore it.', okText: 'Delete', okButtonProps: { danger: true },
    onOk: async () => {
      try { await remove.mutateAsync(id); message.success(`${def.label} deleted`); navigate(listPath(def)); }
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
      label: <span>{rel.label ?? other.plural} {count ? <Badge count={count} color="var(--ant-color-text-quaternary)" size="small" /> : null}</span>,
      // A record made from here also gets this record's member (for example a form started from an episode), so nobody re-picks them.
      // Documents get the file browser (upload, preview, versions), scoped to this record.
      children: rel.object === 'document'
        ? <RecordFiles object={object} id={id} label={String(record._name ?? def.label)} />
        : <ObjectListPage object={rel.object} embedded fixedFilters={[{ field: rel.field, op: 'eq', value: id }]} defaults={{ [rel.field]: id, ...inherited(other) }} defaultLabels={{ [rel.field]: String(record._name ?? ''), ...inheritedLabels(other) }} />,
    };
  });

  // Any record about a person, a partner or money can hold files, the way Salesforce records have Files.
  const filesTab = can('document.view') && ['care', 'crm', 'billing', 'clinical'].includes(def.group ?? '') && !['document', 'member'].includes(object) && !(def.related ?? []).some((rel) => rel.object === 'document') && !def.hidden;

  // On a tab with work of its own, nobody comes to edit the record: Edit stands in the menu there.
  const toMenu = Boolean(extra.tabs?.find((t) => t.key === tabKey)?.ownWork);
  return (
    <div className="ss-page ss-record">
      <Head
        back={{ to: listPath(def), label: def.plural }} title={record._name || 'Untitled'} photo={own?.photo} status={own?.status}
        about={own?.about ?? (number && number !== record._name ? `${def.label} ${number}` : def.label)}
        actions={(
          <>
            <MoreActions
              folded={own && <>{own.folded}{extra.actions}</>}
              items={[
                ...((own || toMenu) && canEdit ? [{ key: 'edit', icon: <Icon name="edit" />, label: 'Edit', onClick: () => setEditOpen(true) }] : []),
                ...(can(`${object}.create`) && !def?.noClone && !own?.without?.includes('clone') ? [{ key: 'clone', icon: <Icon name="copy" />, label: 'Clone', onClick: () => setCloneOpen(true) }] : []),
                ...(object === 'member' ? [{ key: 'face-sheet', icon: <Icon name="print" />, label: 'Face sheet', onClick: () => navigate(`/o/member/${id}/face-sheet`) }] : []),
                { key: 'activity', icon: <Icon name="print" />, label: 'Print activity', onClick: () => navigate(`/o/${object}/${id}/activity-print`) },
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
      <Columns side={(
        <>
          {/* A fact stands once: the Details tab already lists these. */}
          {highlightFields.length > 0 && !detailsOpen && <Side title="Key facts"><Facts items={highlightFields.map((field) => [field.label, <FieldValue key={field.key} field={field} record={record} compact />])} />{own?.facts}</Side>}
          <Side title="Activity"><ActivityTimeline object={object} id={id} canAdd={canEdit} /></Side>
        </>
      )}>
        {def.stageField && !own?.without?.includes('stages') && <StagePath def={def} record={record} canEdit={canEdit} />}
        <GroupedTabs
          object={object} tabKey={tabKey} subKey={searchParams.get('sub')}
          onChange={(tab, sub) => { const next = new URLSearchParams(searchParams); if (!tab || tab === 'details') next.delete('tab'); else next.set('tab', tab); if (sub) next.set('sub', sub); else next.delete('sub'); setSearchParams(next, { replace: true }); }}
          items={[
            { key: 'details', label: 'Details', children: <Details key={id} def={def} record={record} said={own?.filledOnly ? own.shown ?? [] : undefined} /> },
            ...(extra.tabs ?? []),
            ...relatedTabs,
            ...(filesTab ? [{ key: 'files', label: 'Files', children: <RecordFiles object={object} id={id} label={String(record._name ?? def.label)} /> }] : []),
            { key: 'history', label: 'History', children: <HistoryTab def={def} id={id} /> },
          ]}
        />
      </Columns>
      <RecordForm object={object} open={editOpen} focus={searchParams.get('field')} record={record} onClose={() => setEditOpen(false)} />
      <RecordForm object={object} open={cloneOpen} defaults={cloneDefaults} defaultLabels={record._labels} title={`Clone ${def.label.toLowerCase()}`} onClose={() => setCloneOpen(false)} onSaved={(saved) => navigate(`/o/${object}/${saved.id}`)} />
    </div>
  );
}

type TabItem = { key: string; label: ReactNode; children: ReactNode };

/** Plain tabs, or (when the record type has a layout) a few top-level groups with their own sub-tabs. Old links that
 *  name a single tab (?tab=chart-notes) open the group that holds it. */
function GroupedTabs({ object, tabKey, subKey, onChange, items }: { object: string; tabKey: string | null; subKey: string | null; onChange: (tab: string | null, sub: string | null) => void; items: TabItem[] }) {
  const groups = layoutFor(object);
  if (!groups) return <Tabs activeKey={tabKey ?? 'details'} onChange={(key) => onChange(key, null)} items={items} />;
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
        key: g.key, label: g.label,
        children: g.items.length === 1 ? g.items[0]!.children : (
          <Tabs size="small" type="card" className="ss-subtabs" activeKey={g.key === group.key ? sub.key : g.items[0]!.key} onChange={(key) => onChange(g.key === filled[0]!.key ? null : g.key, key === g.items[0]!.key ? null : key)} items={g.items} destroyOnHidden />
        ),
      }))}
    />
  );
}
