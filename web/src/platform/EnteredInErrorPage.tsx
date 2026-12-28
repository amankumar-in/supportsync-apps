// One record that was marked as entered in error, only to read: who marked it, when and why, what it said, and its papers. Nothing on it can be changed.
// Precedent: Epic, where a document marked as erroneous still opens from its list with the mark above it.
import { useQuery } from '@tanstack/react-query';
import { Skeleton } from 'antd';
import { Link, Navigate, useParams } from 'react-router';
import type { ReactNode } from 'react';
import { act } from '../lib/act';
import { formatDateTime } from '../lib/format';
import { belongsTo } from '../lib/belongs';
import { useMeta } from '../lib/meta';
import { useWayBack } from '../lib/way-back';
import type { RecordRow } from '../lib/types';
import { Rows } from '../ui/Cards';
import { Columns, Facts, Head, Nothing, Notice, Page, Panel, Status } from '../ui/Page';
import { ERROR_TYPES } from './EnteredInError';
import { FieldValue, recordPath } from './FieldValue';
import { isFilled, sectionsOf } from './RecordDetails';
import { Stopped } from './Stopped';

interface Shown { record: RecordRow | null; papers: Array<{ id: string; name: string; kind: string | null; number: string | null }> }
const useShown = (object: string, id: string | undefined, on: boolean) => useQuery({ queryKey: ['in-error', object, id], enabled: on && Boolean(id), retry: false, queryFn: () => act<Shown>('show_entered_in_error', { object, record_id: id }) });
const KIND: Record<string, string> = { signed: 'Signed copy', record_copy: 'Fixed copy', paper_signature: 'Signed on paper' };
const pathOf = (object: string, id: string) => `/entered-in-error/${object}/${id}`;

export function EnteredInErrorPage() {
  const { object = '', id = '' } = useParams(); const { object: defOf, can } = useMeta(); const def = defOf(object); const q = useShown(object, id, ERROR_TYPES.includes(object));
  const back = useWayBack(belongsTo(q.data?.record, can, object) ?? { to: recordPath(object, '').replace(/\/$/, ''), label: def?.plural ?? 'Records' });
  if (!def || !ERROR_TYPES.includes(object)) return <Stopped kind="missing" />;
  if (q.isLoading) return <Page><Skeleton active paragraph={{ rows: 8 }} /></Page>;
  if (q.error) return <Stopped error={q.error} title={`${def.label} not found`} onRetry={() => void q.refetch()} />;
  if (!q.data?.record) return <Navigate to={recordPath(object, id)} replace />;
  const { record, papers } = q.data; const labels = (record._labels ?? {}) as Record<string, string | null>; const about = labels.member_id ?? labels.organization_id; const member = typeof record.member_id === 'string' ? record.member_id : null;
  // Its status and stage no longer say anything true: “Active” beside “Entered in error” would mislead.
  const sections = sectionsOf(def, record, can).map((s) => ({ ...s, fields: s.fields.filter((f) => isFilled(record, f) && !f.key.startsWith('error_') && f.key !== def.stageField && f.key !== 'status' && f.ref !== 'document' && f.ref !== 'signature_request') })).filter((s) => s.fields.length);
  return (
    <Page cards>
      <Head title={String(record._name ?? def.label)} tab={`${def.label} entered in error`} status={<Status tone="bad">Entered in error</Status>} back={back}
        about={<span className="pg-who">{about && (member ? <Link to={`/o/member/${member}`}>{about}</Link> : <span>{about}</span>)}<span>{[def.label, record.number].filter(Boolean).join(' ')}</span></span>} />
      <Notice of={[{ tone: 'warn', title: `Marked by ${String(record.error_by_name ?? '')} on ${formatDateTime(String(record.error_at))}`, why: String(record.error_reason ?? '') }]} />
      <Columns side={<Panel title="Papers">{papers.length ? <Rows items={papers.map((p) => ({ key: p.id, icon: 'file', tone: 'none', title: p.name, note: KIND[p.kind ?? ''] ?? 'File', to: recordPath('document', p.id) }))} /> : <Nothing title="It has no papers." />}</Panel>}>
        {sections.map((s) => <Panel key={s.key} title={s.label}><Facts items={s.fields.map((f) => [f.label, <FieldValue key={f.key} field={f} record={record} />])} /></Panel>)}
      </Columns>
    </Page>
  );
}

/** Around the "not found" of a record: one that was entered in error leads to the page where it is read. */
export function OrInError({ object, id, children }: { object: string; id: string | undefined; children: ReactNode }) {
  const mayBe = ERROR_TYPES.includes(object) && Boolean(id); const q = useShown(object, id, mayBe);
  if (mayBe && q.isLoading) return <Page><Skeleton active /></Page>;
  return q.data?.record ? <Navigate to={pathOf(object, id!)} replace /> : <>{children}</>;
}
