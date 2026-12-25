// The page every foster care item shares: back arrow, type, name, status, the next step as the one primary button, the parts of
// the item on the left, and its dates, people and steps on the right. The same shape as a compliance case.
import { useRecordOffers } from '../../platform/RecordOffers';
import { MoreActions } from '../../ui/Page';
import { Stopped } from '../../platform/Stopped';
import { DownOutlined, EditOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Col, Descriptions, Dropdown, Row, Skeleton, Tabs, Tag, Timeline, Typography, type MenuProps, type TabsProps } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { RecordBack } from '../../platform/RecordBack';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { setPageTitle } from '../../lib/title';
import type { FieldDef, ObjectDef, RecordRow } from '../../lib/types';
import { FieldValue } from '../../platform/FieldValue';
import { RecordForm } from '../../platform/RecordForm';
import { RecordHistory } from '../../platform/RecordPage';
import { StepDialog, type Dialog } from '../compliance/StepDialog';
import type { OpenStep, StepLine } from '../compliance/types';
import { RecordFiles } from '../documents/files/RecordFiles';
import type { Detail, Kind } from './types';
import { OrRestricted } from '../../modules/security/RestrictedRecords';

export function StatusTag({ list, value }: { list: string; value: unknown }) {
  const { option } = useMeta(); const o = option(list, value); if (!value) return null;
  return <Tag color={!o?.color || o.color === 'default' ? undefined : o.color}>{o?.label ?? String(value)}</Tag>;
}
const empty = (v: unknown) => v === null || v === undefined || v === '' || v === false || (Array.isArray(v) && !v.length);

/** The record's own sections, leaving out what is empty. */
export function Facts({ def, record, more = [] }: { def: ObjectDef; record: RecordRow; more?: Array<{ label: string; fields: string[] }> }) {
  const field = (k: string): FieldDef | undefined => def.fields.find((f) => f.key === k);
  return <>{[...def.sections.map((s) => ({ label: s.label, fields: s.fields })), ...more].map((s) => {
    const fields = s.fields.map(field).filter((f): f is FieldDef => Boolean(f) && !empty(record[f!.key])); if (!fields.length) return null;
    return <section key={s.label} className="cp-part"><Typography.Title level={5}>{s.label}</Typography.Title><Descriptions size="small" layout="vertical" colon={false} column={{ xs: 1, sm: 2 }} items={fields.map((f) => ({ key: f.key, label: f.label, span: f.type === 'textarea' ? 'filled' as const : 1, children: <FieldValue field={f} record={record} /> }))} /></section>;
  })}</>;
}

interface Parts { title?: ReactNode; tabs: NonNullable<TabsProps['items']>; side: ReactNode; banner?: ReactNode; actions?: MenuProps['items']; more?: Array<{ label: string; fields: string[] }>; noEdit?: boolean; files?: boolean }
/** Another area that works its items the same way says where its items are read, where their steps go and what its home is called. */
interface Base { record: RecordRow; steps: OpenStep[]; can_edit?: boolean }
export interface Area { path: (id: string) => string; home: string; homeName: string }
const FOSTER = (object: string): Area & { step: (id: string, key: string) => string } => ({ path: (id) => `/api/foster/case/${object}/${id}`, step: (id, key) => `/api/foster/case/${object}/${id}/${key}`, home: '/foster-care', homeName: 'foster care' });
export function CaseFrame<D extends Base = Detail>({ object, back, area, children }: { object: Kind | (string & {}); back: string; area?: Area; children: (d: D, step: (key: string) => ReactNode) => Parts }) {
  const { id: pageId } = useParams(); const offers = useRecordOffers(object, pageId);
  const { id } = useParams(); const navigate = useNavigate(); const client = useQueryClient(); const { message } = App.useApp(); const [params, setParams] = useSearchParams();
  const { object: getObject, option } = useMeta(); const def = getObject(object);
  const [dialog, setDialog] = useState<Dialog | null>(null); const [editing, setEditing] = useState(false);
  const from = area ? { ...area, step: (x: string, step: string) => `${area.path(x)}/steps/${step}` } : FOSTER(object); const key = [area ? 'case' : 'foster', 'case', object, id];
  const q = useQuery({ queryKey: key, queryFn: () => api<D>(from.path(id!)), enabled: Boolean(id && def) });
  const d = q.data; const r = d?.record; const number = r?.number ? String(r.number) : '';
  useEffect(() => { if (def) setPageTitle([def.label, number].filter(Boolean).join(' ')); }, [def, number]);
  if (def && q.isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 10 }} /></div>;
  if (!def || !d || !r) return <OrRestricted object={object} id={id} status={q.error}><Stopped error={q.error ?? undefined} kind={q.error ? undefined : 'missing'} onRetry={() => void q.refetch()} to={{ path: from.home, label: from.homeName }} /></OrRestricted>;

  const start = (step: OpenStep) => setDialog({ ...step, run: async (values) => {
    const done = await api<{ go?: string | null; detail?: D | null }>(from.step(id!, step.key), { json: values });
    if (done.detail) client.setQueryData(key, done.detail);
    void message.success(`${step.label}: saved`); if (done.go) navigate(done.go);
  } });
  const main = d.steps.find((s) => s.primary && !s.danger); const others = d.steps.filter((s) => s !== main); 
  /** A step's own button, for the part of the page it belongs to. Nothing when the step is not open. */
  const button = (k: string) => { const s = d.steps.find((x) => x.key === k); return s && s !== main ? <Button size="small" onClick={() => start(s)}>{s.label}</Button> : null; };
  const parts = children(d, button);
  const status = def.fields.find((f) => f.key === 'status'); const closed = Boolean(option(status?.picklist, r.status)?.closed);
  const lines = [...((r.steps as StepLine[] | null) ?? [])].reverse();
  const menu: MenuProps['items'] = [...(d.can_edit && !closed && !parts.noEdit ? [{ key: 'edit', icon: <EditOutlined />, label: 'Edit', onClick: () => setEditing(true) }] : []), ...(parts.actions ?? []), ...others.map((s) => ({ key: s.key, label: s.label, danger: s.danger, onClick: () => start(s) }))];
  const items = [...parts.tabs, { key: 'details', label: 'Details', children: <Facts def={def} record={r} more={parts.more} /> }, ...(parts.files === false ? [] : [{ key: 'files', label: 'Files', children: <RecordFiles object={object} id={r.id} label={number} /> }]), { key: 'history', label: 'History', children: <RecordHistory object={object} id={r.id} /> }];
  const tab = items.some((i) => i.key === params.get('tab')) ? params.get('tab')! : items[0]!.key;
  return (
    <div className="ss-page ss-record">
      <header className="ss-record-head">
        <div className="ss-record-title">
          <RecordBack object={object} record={r} to={back} label={def.plural} />
          <div>
            <Typography.Title level={1} className="ss-page-title">{parts.title ?? number} <StatusTag list={status?.picklist ?? ''} value={r.status} /></Typography.Title>
            <Typography.Text type="secondary" className="ss-record-kind">{def.label}{parts.title ? ` ${number}` : ''}</Typography.Text>
          </div>
        </div>
        <div className="ss-record-actions">
          {offers.menu && <MoreActions items={[]} folded={offers.menu} />}
          {menu.length > 0 && <Dropdown trigger={['click']} menu={{ items: menu }}><Button>More <DownOutlined /></Button></Dropdown>}
          {main && <Button type="primary" onClick={() => start(main)}>{main.label}</Button>}
        </div>
      </header>
      {parts.banner}
      {offers.banner}
      <Row gutter={[16, 16]}>
        <Col xs={24} xl={16}><Card className="ss-record-card"><Tabs activeKey={tab} onChange={(k) => setParams({ tab: k }, { replace: true })} destroyOnHidden items={items} /></Card></Col>
        <Col xs={24} xl={8}>
          <Card className="ss-record-card" title="Dates and people"><dl className="cp-side">{parts.side}</dl></Card>
          <Card className="ss-record-card ss-gap-top" title="Steps">
            {lines.length === 0 ? <Typography.Text type="secondary">No steps recorded</Typography.Text> : <Timeline items={lines.map((l) => ({ key: l.at, content: <><strong>{l.label}</strong><div><Typography.Text type="secondary">{l.by_name}, {formatDateTime(l.at)}</Typography.Text></div>{l.note && <div className="ss-longtext">{l.note}</div>}</> }))} />}
          </Card>
        </Col>
      </Row>
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}
      <RecordForm object={object} open={editing} record={r} onClose={() => setEditing(false)} />
    </div>
  );
}

/** One line of the side panel. Nothing is shown for an empty value. */
export function Side({ label, children }: { label: string; children: ReactNode }) { return children === null || children === undefined || children === '' ? null : <div><dt>{label}</dt><dd>{children}</dd></div>; }
